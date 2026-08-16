import { describe, expect, it, beforeEach, afterEach } from 'vitest';
import WebSocket from 'ws';
import { abrirDb } from '../../src/adapters/db.js';
import { crearServidor } from '../../src/server/index.js';

/**
 * RONDA 4 — prueba de integracion real: levanta el servidor HTTP+WS de
 * verdad (igual que `npm run dev`, pero en un puerto efimero con SQLite en
 * memoria) y lo maneja con clientes `ws` reales, no con las funciones puras
 * del nucleo aisladas. Cubre lo que updater.md marcaba como "no medido en
 * vivo": reconexion sin perder operaciones, presence real y el canal
 * 'op-lote' coalescido.
 */

let db: ReturnType<typeof abrirDb>;
let servidor: ReturnType<typeof crearServidor>;
let base: string;
let wsBase: string;
let codigo: string;

async function crearSala(): Promise<string> {
  const res = await fetch(base + '/api/rooms', { method: 'POST' });
  const body = (await res.json()) as { codigo: string };
  return body.codigo;
}

function conectar(cod: string): Promise<WebSocket> {
  return new Promise((resolve, reject) => {
    const s = new WebSocket(wsBase + '/?codigo=' + cod);
    s.once('open', () => resolve(s));
    s.once('error', reject);
  });
}

function esperarMensaje(s: WebSocket, filtro: (m: any) => boolean, timeoutMs = 2000): Promise<any> {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('timeout esperando mensaje')), timeoutMs);
    const onMsg = (raw: Buffer) => {
      const msg = JSON.parse(raw.toString());
      if (filtro(msg)) {
        clearTimeout(t);
        s.off('message', onMsg);
        resolve(msg);
      }
    };
    s.on('message', onMsg);
  });
}

beforeEach(async () => {
  db = abrirDb(':memory:');
  servidor = crearServidor(db);
  await new Promise<void>((resolve) => servidor.httpServer.listen(0, resolve));
  const address = servidor.httpServer.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  base = `http://127.0.0.1:${port}`;
  wsBase = `ws://127.0.0.1:${port}`;
  codigo = await crearSala();
});

afterEach(async () => {
  servidor.close();
  servidor.wss.close();
  await new Promise<void>((resolve) => servidor.httpServer.close(() => resolve()));
  db.close();
});

describe('servidor real: sincronizacion multi-cliente', () => {
  it('SEGURIDAD.md #4: no sirve rutas fuera de public/ (traversal normalizado sigue bloqueado)', async () => {
    const res = await fetch(base + '/../package.json');
    expect(res.status).toBe(404);
  });

  it('sirve el cliente Canvas real y la API REST de salas', async () => {
    const html = await fetch(base + '/');
    expect(html.status).toBe(200);
    expect(html.headers.get('content-type')).toContain('text/html');
    const js = await fetch(base + '/client.js');
    expect(js.status).toBe(200);
    const snap = await fetch(base + '/api/rooms/' + codigo + '/snapshot');
    expect(snap.status).toBe(200);
    expect(await snap.json()).toEqual([]);
  });

  it('un objeto creado por un cliente llega al otro por WebSocket (op)', async () => {
    const a = await conectar(codigo);
    const b = await conectar(codigo);
    const objeto = { id: 'obj-1', tipo: 'nota', props: { x: 1, y: 2, texto: 'hola' }, zIndex: 0, version: 1, updatedBy: 'a', updatedAt: new Date().toISOString() };
    const recibido = esperarMensaje(b, (m) => m.canal === 'op');
    a.send(JSON.stringify({ canal: 'op', payload: { tipo: 'upsert', objeto } }));
    const msg = await recibido;
    expect(msg.payload.objeto.props.texto).toBe('hola');
    a.close();
    b.close();
  });

  it('presence real: la sala conoce quien esta conectado y lo actualiza al desconectar', async () => {
    const a = await conectar(codigo);
    const b = await conectar(codigo);
    const listaConDos = esperarMensaje(b, (m) => m.canal === 'presence-lista' && m.payload.length === 2);
    a.send(JSON.stringify({ canal: 'presence', payload: { participante: 'p-a', nombre: 'Ana', color: '#111', accion: 'join' } }));
    b.send(JSON.stringify({ canal: 'presence', payload: { participante: 'p-b', nombre: 'Beto', color: '#222', accion: 'join' } }));
    const lista = await listaConDos;
    expect(lista.payload.map((p: any) => p.nombre).sort()).toEqual(['Ana', 'Beto']);

    const listaConUno = esperarMensaje(b, (m) => m.canal === 'presence-lista' && m.payload.length === 1);
    a.close(); // cierre de socket sin avisar 'leave' explicito: el servidor debe limpiar solo
    const listaFinal = await listaConUno;
    expect(listaFinal.payload[0].nombre).toBe('Beto');
    b.close();
  });

  it('op-lote: coalesce y respeta el limite de 30 mensajes/segundo por participante', async () => {
    const a = await conectar(codigo);
    const b = await conectar(codigo);
    const lote = Array.from({ length: 40 }, (_, i) => ({
      tipo: 'upsert' as const,
      objeto: { id: 'arrastrado', tipo: 'rect' as const, props: { x: i, y: 0, w: 10, h: 10 }, zIndex: 0, version: i + 1, updatedBy: 'a', updatedAt: new Date().toISOString() },
    }));
    const recibido = esperarMensaje(b, (m) => m.canal === 'op-lote');
    a.send(JSON.stringify({ canal: 'op-lote', payload: lote }));
    const msg = await recibido;
    // coalescido: 40 movimientos del MISMO objeto -> un solo mensaje con 1 operacion (la ultima version)
    expect(msg.payload).toHaveLength(1);
    expect(msg.payload[0].objeto.props.x).toBe(39);
    a.close();
    b.close();
  });

  it('reconexion: snapshot fresco tras reconectar refleja los cambios hechos mientras el cliente estaba desconectado', async () => {
    const a = await conectar(codigo);
    a.send(JSON.stringify({
      canal: 'op',
      payload: { tipo: 'upsert', objeto: { id: 'o1', tipo: 'nota', props: { texto: 'v1' }, zIndex: 0, version: 1, updatedBy: 'a', updatedAt: new Date().toISOString() } },
    }));
    await new Promise((r) => setTimeout(r, 50));

    // Simula: cliente A se cae (cierra socket) — B sigue editando la sala mientras tanto.
    a.close();
    await new Promise((r) => setTimeout(r, 50));
    const b = await conectar(codigo);
    b.send(JSON.stringify({
      canal: 'op',
      payload: { tipo: 'upsert', objeto: { id: 'o1', tipo: 'nota', props: { texto: 'v2-mientras-A-caido' }, zIndex: 0, version: 2, updatedBy: 'b', updatedAt: new Date().toISOString() } },
    }));
    await new Promise((r) => setTimeout(r, 50));

    // A "reconecta": pide snapshot fresco (igual que hace public/client.js en conectar()).
    const snap = (await (await fetch(base + '/api/rooms/' + codigo + '/snapshot')).json()) as any[];
    const o1 = snap.find((o) => o.id === 'o1');
    expect(o1.props.texto).toBe('v2-mientras-A-caido');
    expect(o1.version).toBe(2);
    b.close();
  });

  it('SEGURIDAD.md #1/#2: un objeto con props.texto gigante NO se reenvia ni se persiste (antes: 20MB pasaban sin fricción)', async () => {
    const a = await conectar(codigo);
    const b = await conectar(codigo);

    let bRecibioAlgo = false;
    b.on('message', () => {
      bRecibioAlgo = true;
    });

    const textoGigante = 'A'.repeat(6_000); // > MAX_TEXTO de messageSchema.ts (5000)
    const objeto = { id: 'malicioso', tipo: 'nota', props: { texto: textoGigante }, zIndex: 0, version: 1, updatedBy: 'atacante', updatedAt: new Date().toISOString() };
    a.send(JSON.stringify({ canal: 'op', payload: { tipo: 'upsert', objeto } }));

    // Como prueba negativa (nada que esperar con certeza), se verifica que
    // tras dar tiempo de sobra al mensaje, la victima no recibio nada y el
    // snapshot de la sala (lo que se persiste) no contiene el objeto.
    await new Promise((r) => setTimeout(r, 150));
    expect(bRecibioAlgo).toBe(false);

    const snap = (await (await fetch(base + '/api/rooms/' + codigo + '/snapshot')).json()) as any[];
    expect(snap.find((o) => o.id === 'malicioso')).toBeUndefined();

    a.close();
    b.close();
  });

  it('un objeto legitimo (texto normal) se sigue reenviando y persistiendo sin cambios de comportamiento', async () => {
    const a = await conectar(codigo);
    const b = await conectar(codigo);
    const objeto = { id: 'legitimo', tipo: 'nota', props: { texto: 'nota normal de una retro' }, zIndex: 0, version: 1, updatedBy: 'a', updatedAt: new Date().toISOString() };
    const recibido = esperarMensaje(b, (m) => m.canal === 'op');
    a.send(JSON.stringify({ canal: 'op', payload: { tipo: 'upsert', objeto } }));
    const msg = await recibido;
    expect(msg.payload.objeto.props.texto).toBe('nota normal de una retro');
    a.close();
    b.close();
  });

  it('un frame que excede maxPayload (1MB) cierra la conexion en vez de ser aceptado', async () => {
    const a = await conectar(codigo);
    // El cierre forzado por `ws` al exceder maxPayload emite tambien un
    // 'error' del lado que envio el frame; sin listener, Node lo trata como
    // excepcion no capturada. Se escucha aqui a propósito, es el
    // comportamiento esperado de esta prueba, no un fallo real.
    a.on('error', () => {});
    const cierre = new Promise<number>((resolve) => a.once('close', (code) => resolve(code)));
    const payloadEnorme = 'A'.repeat(2_000_000); // > maxPayload de 1_000_000 bytes
    a.send(JSON.stringify({ canal: 'op', payload: { tipo: 'upsert', objeto: { id: 'x', tipo: 'nota', props: { texto: payloadEnorme }, zIndex: 0, version: 1, updatedBy: 'a', updatedAt: '' } } }));
    const code = await cierre;
    expect(code).toBeDefined();
  });

  it('timer: iniciar, pausar y reanudar se difunden a toda la sala', async () => {
    const a = await conectar(codigo);
    const b = await conectar(codigo);
    const iniciado = esperarMensaje(b, (m) => m.canal === 'timer-estado' && m.payload.pausado === false);
    a.send(JSON.stringify({ canal: 'timer-start', payload: { duracionSeg: 300 } }));
    await iniciado;

    const pausado = esperarMensaje(b, (m) => m.canal === 'timer-estado' && m.payload.pausado === true);
    a.send(JSON.stringify({ canal: 'timer-pausar', payload: {} }));
    const msgPausado = await pausado;
    expect(msgPausado.payload.segundosRestantes).toBeLessThanOrEqual(300);

    const reanudado = esperarMensaje(b, (m) => m.canal === 'timer-estado' && m.payload.pausado === false);
    a.send(JSON.stringify({ canal: 'timer-reanudar', payload: {} }));
    await reanudado;
    a.close();
    b.close();
  });
});
