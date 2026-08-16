import { describe, expect, it, afterEach } from 'vitest';
import WebSocket from 'ws';
import { abrirDb } from '../../src/adapters/db.js';
import { crearServidor, type LimitadoresPizarra } from '../../src/server/index.js';
import { LimitadorTasa } from '../../src/core/rateLimit.js';

/**
 * SEGURIDAD.md #3 — reparación: código de sala de 32 bits + sin rate
 * limiting en ningún lado (creación de salas, handshake de WebSocket,
 * mensajes por segundo). Prueba de integración real: levanta el servidor
 * HTTP+WS de verdad con limitadores inyectados con máximos bajos, como en
 * 03-mirador/19-velo.
 */

let db: ReturnType<typeof abrirDb>;
let servidor: ReturnType<typeof crearServidor> | undefined;
let base: string;
let wsBase: string;

async function levantar(limitadores?: LimitadoresPizarra) {
  db = abrirDb(':memory:');
  servidor = limitadores ? crearServidor(db, limitadores) : crearServidor(db);
  await new Promise<void>((resolve) => servidor!.httpServer.listen(0, resolve));
  const address = servidor!.httpServer.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  base = `http://127.0.0.1:${port}`;
  wsBase = `ws://127.0.0.1:${port}`;
}

afterEach(async () => {
  if (!servidor) return;
  servidor.close();
  servidor.wss.close();
  await new Promise<void>((resolve) => servidor!.httpServer.close(() => resolve()));
  db.close();
  servidor = undefined;
});

function conectar(url: string): Promise<WebSocket> {
  return new Promise((resolve, reject) => {
    const s = new WebSocket(url);
    s.once('open', () => resolve(s));
    s.once('error', reject);
  });
}

describe('SEGURIDAD.md #3: código de sala no adivinable', () => {
  it('el código ya no es de 8 hex (32 bits) — es un token opaco largo, no recorrible a fuerza bruta', async () => {
    await levantar();
    const res = await fetch(base + '/api/rooms', { method: 'POST' });
    const { codigo } = (await res.json()) as { codigo: string };
    expect(codigo.length).toBeGreaterThan(16); // 16 bytes en base64url son ~22 caracteres
    expect(codigo).not.toMatch(/^[0-9a-f]{8}$/); // ya no es el slug hex viejo
  });

  it('dos salas creadas seguidas nunca comparten código', async () => {
    await levantar();
    const a = await (await fetch(base + '/api/rooms', { method: 'POST' })).json();
    const b = await (await fetch(base + '/api/rooms', { method: 'POST' })).json();
    expect(a.codigo).not.toBe(b.codigo);
  });
});

describe('SEGURIDAD.md #3: rate limiting real (reparado)', () => {
  it('un limitador de creación de salas inyectado con máximo bajo corta la petición en exceso (429)', async () => {
    await levantar({ crearSala: new LimitadorTasa(2, 60_000), conexionWs: new LimitadorTasa(100, 60_000) });
    const codigos: number[] = [];
    for (let i = 0; i < 3; i++) {
      const res = await fetch(base + '/api/rooms', { method: 'POST' });
      codigos.push(res.status);
    }
    expect(codigos).toEqual([201, 201, 429]);
  });

  it('un limitador de conexión WS inyectado con máximo bajo corta el handshake en exceso', async () => {
    await levantar({ crearSala: new LimitadorTasa(100, 60_000), conexionWs: new LimitadorTasa(2, 60_000) });
    const { codigo } = await (await fetch(base + '/api/rooms', { method: 'POST' })).json();

    const a = await conectar(wsBase + '/?codigo=' + codigo);
    const b = await conectar(wsBase + '/?codigo=' + codigo);
    expect(a.readyState).toBe(WebSocket.OPEN);
    expect(b.readyState).toBe(WebSocket.OPEN);

    // la 3ra conexion desde la "misma IP" (127.0.0.1, todas en el test) debe ser rechazada
    const c = await new Promise<WebSocket>((resolve, reject) => {
      const s = new WebSocket(wsBase + '/?codigo=' + codigo);
      s.once('open', () => resolve(s));
      s.once('error', reject);
    });
    const cierre = new Promise<number>((resolve) => c.once('close', (code) => resolve(code)));
    const code = await cierre;
    expect(code).toBe(1008);
    a.close();
    b.close();
  });

  it('un socket que manda mensajes por encima del límite deja de ser reenviado (el throttle ya no es solo cosmético del cliente)', async () => {
    // Limitador de mensajes por socket generoso en la creacion de sala/ws, pero el limite de
    // mensajes esta hardcodeado a 60/seg en crearServidor — se prueba mandando una rafaga que lo excede.
    await levantar();
    const { codigo } = await (await fetch(base + '/api/rooms', { method: 'POST' })).json();
    const a = await conectar(wsBase + '/?codigo=' + codigo);
    const b = await conectar(wsBase + '/?codigo=' + codigo);

    let mensajesRecibidos = 0;
    b.on('message', () => mensajesRecibidos++);

    // 100 mensajes 'cursor' en rafaga sincronica, muy por encima de 60/seg.
    for (let i = 0; i < 100; i++) {
      a.send(JSON.stringify({ canal: 'cursor', payload: { participante: 'a', x: i, y: i } }));
    }
    await new Promise((r) => setTimeout(r, 200));
    expect(mensajesRecibidos).toBeLessThan(100); // algunos se descartaron por el limitador
    expect(mensajesRecibidos).toBeGreaterThan(0); // pero no se cerro la conexion, solo se descartan los de mas
    a.close();
    b.close();
  });
});
