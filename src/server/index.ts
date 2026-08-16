import { createServer } from 'node:http';
import { randomUUID, randomBytes } from 'node:crypto';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { dirname, join, extname, sep } from 'node:path';
import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { WebSocketServer, type WebSocket } from 'ws';
import { abrirDb } from '../adapters/db.js';
import { Room } from './room.js';
import type { Operacion } from '../core/objects.js';
import { UrnaVotos } from '../core/votes.js';
import { iniciarTemporizador, pausarTemporizador, reanudarTemporizador, segundosRestantes, type EstadoTemporizador } from '../core/timer.js';
import { coalescerOperaciones, loteizarParaEnvio } from '../core/coalesce.js';
import { validarMensaje } from '../core/messageSchema.js';
import { LimitadorTasa } from '../core/rateLimit.js';

/**
 * Stand-in local de "canal realtime: room:{codigo}" de Supabase Realtime
 * (README seccion 7), implementado con ws. Mismos tres tipos de mensaje:
 * broadcast 'op', broadcast 'cursor' (no persistido) y presence join/leave.
 * RONDA 2: se agregan los canales 'voto' (RF-04) y 'timer' (RF-05).
 * RONDA 4: presence real (lista de participantes por sala, RF-03), canal
 * 'op-lote' para el drag coalescido (Reto 1 conectado a un cliente real) y
 * pausa/reanudacion del temporizador expuestas por WS.
 */

type MensajeEntrante =
  | { canal: 'op'; payload: Operacion }
  | { canal: 'op-lote'; payload: Operacion[] }
  | { canal: 'cursor'; payload: { participante: string; x: number; y: number } }
  | { canal: 'presence'; payload: { participante: string; nombre: string; color: string; accion: 'join' | 'leave' } }
  | { canal: 'voto'; payload: { objetoId: string; participanteId: string; peso: number } }
  | { canal: 'timer-start'; payload: { duracionSeg: number } }
  | { canal: 'timer-pausar'; payload: Record<string, never> }
  | { canal: 'timer-reanudar'; payload: Record<string, never> };

const PUBLIC_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'public');
const TIPOS_MIME: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json' };

// RONDA 3 — sirve el cliente Canvas 2D real (public/index.html + client.js).
async function servirEstatico(url: string, res: import('node:http').ServerResponse): Promise<boolean> {
  const ruta = url === '/' ? '/index.html' : url;
  const archivo = join(PUBLIC_DIR, ruta);
  // SEGURIDAD.md #4 — `startsWith(PUBLIC_DIR)` a secas dejaría pasar un
  // directorio hermano con el mismo prefijo (p. ej. "public-secret"). Se
  // exige que lo que sigue al prefijo sea exactamente el separador de ruta
  // (o nada, si son el mismo directorio).
  const dentroDePublic = archivo === PUBLIC_DIR || archivo.startsWith(PUBLIC_DIR + sep);
  if (!dentroDePublic || !existsSync(archivo)) return false;
  const contenido = await readFile(archivo);
  res.writeHead(200, { 'content-type': TIPOS_MIME[extname(archivo)] ?? 'application/octet-stream' });
  res.end(contenido);
  return true;
}

export interface LimitadoresPizarra {
  crearSala: LimitadorTasa;
  conexionWs: LimitadorTasa;
}

export function crearServidor(
  db: ReturnType<typeof abrirDb>,
  limitadores: LimitadoresPizarra = {
    // SEGURIDAD.md #3 — 20 salas nuevas/hora por IP: generoso para uso real, corta la creación en bucle.
    crearSala: new LimitadorTasa(20, 60 * 60_000),
    // 30 conexiones WS/min por IP: una sesión real abre unas pocas pestañas, no cientos.
    conexionWs: new LimitadorTasa(30, 60_000),
  },
) {
  const httpServer = createServer((req, res) => {
    if (req.method === 'GET' && !req.url?.startsWith('/api/')) {
      servirEstatico(req.url ?? '/', res).then((servido) => {
        if (!servido) {
          res.writeHead(404);
          res.end();
        }
      });
      return;
    }
    if (req.url?.startsWith('/api/rooms') && req.method === 'POST') {
      const ip = req.socket.remoteAddress ?? 'desconocida';
      if (!limitadores.crearSala.intentar(ip)) {
        res.writeHead(429, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: 'demasiadas salas creadas en poco tiempo, intenta más tarde' }));
        return;
      }
      const id = randomUUID();
      // SEGURIDAD.md #3 — reparación: el codigo de 8 hex (32 bits, ~4.29
      // mil millones de combinaciones) era recorrible a fuerza bruta contra
      // el servidor real. 16 bytes aleatorios en base64url (128 bits) hacen
      // que adivinar un codigo sea computacionalmente inviable, igual que
      // el owner_token de 19-velo / status_codigo de 03-mirador.
      const codigo = randomBytes(16).toString('base64url');
      db.prepare(
        `insert into rooms (id, codigo, titulo, expira_en) values (?, ?, 'Pizarra', ?)`,
      ).run(id, codigo, new Date(Date.now() + 30 * 24 * 3600 * 1000).toISOString());
      res.writeHead(201, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ id, codigo }));
      return;
    }
    const snapshotMatch = req.url?.match(/^\/api\/rooms\/([^/]+)\/snapshot$/);
    if (snapshotMatch && req.method === 'GET') {
      const codigo = snapshotMatch[1]!;
      const room = db.prepare('select id from rooms where codigo = ?').get(codigo) as { id: string } | undefined;
      if (!room) {
        res.writeHead(404);
        res.end();
        return;
      }
      const r = obtenerRoom(room.id);
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(r.snapshot()));
      return;
    }
    res.writeHead(404);
    res.end();
  });

  const rooms = new Map<string, Room>();
  function obtenerRoom(roomId: string): Room {
    let r = rooms.get(roomId);
    if (!r) {
      r = new Room(db, roomId);
      rooms.set(roomId, r);
    }
    return r;
  }

  // SEGURIDAD.md #2 — sin maxPayload, `ws` acepta hasta 100 MiB por mensaje
  // (su valor por defecto). 1 MiB es de sobra para el mayor mensaje legitimo
  // (un op-lote de 200 operaciones ya validadas por messageSchema.ts) y
  // corta de raiz cualquier intento de agotar memoria/ancho de banda con un
  // solo frame gigante, antes incluso de intentar parsear el JSON.
  const wss = new WebSocketServer({ server: httpServer, maxPayload: 1_000_000 });
  const socketsPorSala = new Map<string, Set<WebSocket>>();
  const urnasPorSala = new Map<string, UrnaVotos>();
  const timersPorSala = new Map<string, EstadoTemporizador>();
  // RONDA 4 — RF-03: presence real. Por sala, id de participante -> nombre/color.
  const participantesPorSala = new Map<string, Map<string, { nombre: string; color: string }>>();
  // Que participante dueño cada socket, para poder limpiarlo en 'close' sin que el cliente avise.
  const participanteDeSocket = new WeakMap<WebSocket, string>();
  const LIMITE_PUNTOS_POR_PARTICIPANTE = 5;

  // SEGURIDAD.md #3 — el throttling de `client.js` (`setInterval(..., 40)`,
  // ~25 mensajes/seg de cursor) es solo del lado del cliente: un atacante
  // que hable el protocolo WebSocket directamente lo ignora sin esfuerzo.
  // 60 mensajes/seg por socket da margen de sobra sobre el uso real (cursor
  // + operaciones normales) y sigue cortando un flood de miles/seg.
  const limitadorMensajesPorSocket = new Map<WebSocket, LimitadorTasa>();

  function broadcastATodos(roomId: string, mensaje: unknown): void {
    for (const s of socketsPorSala.get(roomId) ?? []) {
      if (s.readyState === s.OPEN) s.send(JSON.stringify(mensaje));
    }
  }

  function difundirPresencia(roomId: string): void {
    const lista = [...(participantesPorSala.get(roomId) ?? new Map()).entries()].map(([id, v]) => ({ id, ...v }));
    broadcastATodos(roomId, { canal: 'presence-lista', payload: lista });
  }

  wss.on('connection', (socket, req) => {
    // SEGURIDAD.md #3 — handshake sin límite: cualquiera podía abrir
    // conexiones WS ilimitadas contra el servidor.
    const ip = req.socket.remoteAddress ?? 'desconocida';
    if (!limitadores.conexionWs.intentar(ip)) {
      socket.close(1008, 'demasiadas conexiones en poco tiempo');
      return;
    }

    const codigo = new URL(req.url ?? '', 'http://x').searchParams.get('codigo');
    const roomRow = codigo ? (db.prepare('select id from rooms where codigo = ?').get(codigo) as { id: string } | undefined) : undefined;
    if (!roomRow) {
      socket.close();
      return;
    }
    const roomId = roomRow.id;
    const room = obtenerRoom(roomId);
    if (!socketsPorSala.has(roomId)) socketsPorSala.set(roomId, new Set());
    socketsPorSala.get(roomId)!.add(socket);
    limitadorMensajesPorSocket.set(socket, new LimitadorTasa(60, 1000));

    // Sin este listener, un frame que excede maxPayload (SEGURIDAD.md #2)
    // hace que `ws` emita 'error' en el socket antes de cerrarlo; sin nadie
    // escuchando, Node lo trata como excepcion no capturada y tumba el
    // proceso entero — un solo cliente abusivo no deberia poder hacer eso.
    socket.on('error', () => {
      socketsPorSala.get(roomId)?.delete(socket);
      limitadorMensajesPorSocket.delete(socket);
    });

    socket.on('message', (raw) => {
      // SEGURIDAD.md #3 — sin esto, un socket ya conectado podía mandar
      // mensajes sin ningún límite de tasa (el throttle de 40ms de
      // client.js es solo del lado del cliente).
      if (!limitadorMensajesPorSocket.get(socket)!.intentar('_')) return;

      let datos: unknown;
      try {
        datos = JSON.parse(raw.toString());
      } catch {
        return;
      }
      // SEGURIDAD.md #1 — antes se aceptaba `datos` con una simple aserción
      // de tipo (`as MensajeEntrante`), sin validacion real: un `props.texto`
      // de varios MB pasaba tal cual, se reenviaba a toda la sala y se
      // persistia sin limite. `validarMensaje` aplica esquemas zod con
      // limites de longitud/tamaño; cualquier mensaje que no calce se
      // descarta en silencio (mismo comportamiento que un JSON malformado).
      const msg = validarMensaje(datos) as MensajeEntrante | null;
      if (!msg) return;
      if (msg.canal === 'op') {
        const aplicada = room.aplicar(msg.payload);
        if (!aplicada) return; // operacion vieja: no se reenvia (evita tormentas)
      }

      // RONDA 4 — Reto 1 conectado a un cliente real: lote coalescido de
      // operaciones de arrastre (README seccion 9, reto 1). Se aplican todas
      // con la misma regla LWW y se reenvian juntas en un solo mensaje, en
      // vez de una por objeto, respetando el limite de mensajes/seg.
      if (msg.canal === 'op-lote') {
        const lotes = loteizarParaEnvio(coalescerOperaciones(msg.payload));
        for (const lote of lotes) {
          const aplicadas = lote.filter((op) => room.aplicar(op));
          if (aplicadas.length === 0) continue;
          for (const otro of socketsPorSala.get(roomId)!) {
            if (otro !== socket && otro.readyState === otro.OPEN) {
              otro.send(JSON.stringify({ canal: 'op-lote', payload: aplicadas }));
            }
          }
        }
        return;
      }

      // RONDA 4 — RF-03: presence real (no solo reenvio, se guarda quien esta conectado).
      if (msg.canal === 'presence') {
        if (!participantesPorSala.has(roomId)) participantesPorSala.set(roomId, new Map());
        const mapa = participantesPorSala.get(roomId)!;
        if (msg.payload.accion === 'leave') {
          mapa.delete(msg.payload.participante);
        } else {
          mapa.set(msg.payload.participante, { nombre: msg.payload.nombre, color: msg.payload.color });
          participanteDeSocket.set(socket, msg.payload.participante);
        }
        difundirPresencia(roomId);
        return;
      }

      // RONDA 2 — RF-04: votacion; el conteo se recalcula en el servidor y se difunde a todos.
      if (msg.canal === 'voto') {
        if (!urnasPorSala.has(roomId)) urnasPorSala.set(roomId, new UrnaVotos(LIMITE_PUNTOS_POR_PARTICIPANTE));
        try {
          urnasPorSala.get(roomId)!.votar(msg.payload.objetoId, msg.payload.participanteId, msg.payload.peso);
          broadcastATodos(roomId, { canal: 'voto-conteo', payload: urnasPorSala.get(roomId)!.conteo() });
        } catch (err) {
          if (socket.readyState === socket.OPEN) socket.send(JSON.stringify({ canal: 'voto-error', payload: String(err) }));
        }
        return;
      }

      // RONDA 2 — RF-05: temporizador de retrospectiva visible para toda la sala.
      if (msg.canal === 'timer-start') {
        const estado = iniciarTemporizador(msg.payload.duracionSeg);
        timersPorSala.set(roomId, estado);
        broadcastATodos(roomId, { canal: 'timer-estado', payload: { segundosRestantes: segundosRestantes(estado), pausado: false } });
        return;
      }

      // RONDA 4 — pausa/reanudacion, antes solo cubiertas por el nucleo (timer.ts) sin exponer por WS.
      if (msg.canal === 'timer-pausar' || msg.canal === 'timer-reanudar') {
        const actual = timersPorSala.get(roomId);
        if (!actual) return;
        const estado = msg.canal === 'timer-pausar' ? pausarTemporizador(actual) : reanudarTemporizador(actual);
        timersPorSala.set(roomId, estado);
        broadcastATodos(roomId, { canal: 'timer-estado', payload: { segundosRestantes: segundosRestantes(estado), pausado: Boolean(estado.pausadoEnMs) } });
        return;
      }

      // Reenviar a todos menos al emisor (broadcast, incluye 'cursor' sin persistir).
      for (const otro of socketsPorSala.get(roomId)!) {
        if (otro !== socket && otro.readyState === otro.OPEN) {
          otro.send(JSON.stringify(msg));
        }
      }
    });

    socket.on('close', () => {
      socketsPorSala.get(roomId)?.delete(socket);
      limitadorMensajesPorSocket.delete(socket);
      const participanteId = participanteDeSocket.get(socket);
      if (participanteId && participantesPorSala.get(roomId)?.delete(participanteId)) {
        difundirPresencia(roomId);
      }
    });
  });

  // Persistencia por lotes cada 2s (README seccion 8, punto 2).
  const flushInterval = setInterval(() => {
    for (const room of rooms.values()) room.flush();
  }, 2000);

  return { httpServer, wss, close: () => clearInterval(flushInterval) };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const db = abrirDb(process.env.PIZARRA_DB ?? 'pizarra.db');
  const { httpServer } = crearServidor(db);
  const port = Number(process.env.PORT ?? 3100);
  httpServer.listen(port, () => console.log(`Pizarra escuchando en :${port}`));
}
