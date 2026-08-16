/**
 * RONDA 3 — Cliente real de Pizarra: Canvas 2D + WebSocket, con eco local
 * optimista (RF-04 del README seccion 8: "el objeto aparece antes de
 * confirmar el servidor"). Vanilla JS, sin build step, para poder servirlo
 * directo desde el servidor http (ver docs/DECISIONES.md).
 *
 * RONDA 4 — se completa el flujo de uso real:
 *  - RF-02: se agregan flechas y texto libre (ya eran 4/6 tipos, ahora 6/6).
 *  - RF-03: presence real (lista de participantes con nombre y color).
 *  - RF-06: herramienta "seleccionar" con lazo, arrastre de objetos
 *    existentes (individuales o en grupo).
 *  - Reto 1 conectado de verdad: el arrastre coalesce por frame y se manda
 *    por el canal 'op-lote' (ver src/core/coalesce.ts, ahora usado en el
 *    servidor tambien para este canal).
 *  - Reto 2 reforzado: mientras el socket esta cerrado, las operaciones
 *    locales se encolan (antes se perdian en silencio) y se reconcilian
 *    contra el snapshot fresco al reconectar (misma regla LWW que el nucleo).
 */
(function () {
  'use strict';

  const params = new URLSearchParams(location.search);
  let codigo = params.get('codigo');
  const participanteId = crypto.randomUUID();
  const color = '#' + Math.floor(Math.random() * 0xffffff).toString(16).padStart(6, '0');
  const nombre = (prompt('Tu nombre para la sala:', 'Invitado-' + participanteId.slice(0, 4)) || 'Invitado').slice(0, 24);

  /** @type {Map<string, object>} */
  const objetos = new Map();
  let siguienteVersionLocal = 1;
  let socket = null;
  let herramienta = 'trazo';
  let arrastrando = null;

  // --- Reto 2 reforzado: cola de operaciones generadas mientras no hay socket abierto. ---
  /** @type {object[]} */
  const colaSinConfirmar = [];

  // --- Reto 1 conectado: coalescencia por objeto + envio por lotes limitado. ---
  const LIMITE_MSG_POR_SEGUNDO = 30;
  /** @type {Map<string, object>} operaciones pendientes de enviar, la ultima por id gana */
  const pendientesDeEnvio = new Map();

  function coalescerOperaciones(ops) {
    const porId = new Map();
    for (const op of ops) {
      const id = op.tipo === 'upsert' ? op.objeto.id : op.id;
      porId.set(id, op);
    }
    return [...porId.values()];
  }

  function loteizarParaEnvio(ops, limite) {
    const coalescidas = coalescerOperaciones(ops);
    const lotes = [];
    for (let i = 0; i < coalescidas.length; i += limite) lotes.push(coalescidas.slice(i, i + limite));
    return lotes;
  }

  // Vacia lo pendiente cada ~40ms (25 lotes/seg como mucho, bajo el limite de 30 msg/seg/participante).
  setInterval(() => {
    if (pendientesDeEnvio.size === 0) return;
    const lotes = loteizarParaEnvio([...pendientesDeEnvio.values()], LIMITE_MSG_POR_SEGUNDO);
    pendientesDeEnvio.clear();
    for (const lote of lotes) enviar({ canal: 'op-lote', payload: lote });
  }, 40);

  const canvas = document.getElementById('lienzo');
  const ctx = canvas.getContext('2d');

  function redimensionar() {
    canvas.width = window.innerWidth;
    canvas.height = window.innerHeight - 60;
    dibujar();
  }
  window.addEventListener('resize', redimensionar);

  // RONDA 6 — optimizacion: antes, cada uno de los ~14 puntos de la app que
  // llamaban a dibujar() repintaba el canvas COMPLETO de forma sincrona e
  // inmediata. Con eco local + eventos de puntero durante un arrastre, eso
  // puede disparar varios repintados completos dentro del mismo frame de
  // pantalla, cuando el navegador solo va a mostrar el ULTIMO de todos
  // modos (los anteriores se descartan sin haberse visto nunca). Coalescer
  // en un solo repintado por frame via requestAnimationFrame no cambia el
  // resultado visual final (siempre se pinta el estado mas reciente), solo
  // el numero de veces que se pinta.
  let redibujadoPendiente = false;
  // Contador de repintados reales, expuesto solo para el test de Playwright
  // que verifica la coalescencia (RONDA 6) — no se usa en la app en si.
  window.__contadorRepintados = 0;

  function dibujar() {
    if (redibujadoPendiente) return;
    redibujadoPendiente = true;
    requestAnimationFrame(dibujarReal);
  }

  // Hooks solo para el test de coalescencia (RONDA 6, tests/unit/repintado.test.ts) — no se usan en la app en si.
  window.dibujarParaTest = dibujar;
  window.__cantidadObjetosParaTest = () => objetos.size;

  function dibujarReal() {
    redibujadoPendiente = false;
    window.__contadorRepintados++;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    for (const obj of objetos.values()) {
      dibujarObjeto(obj);
    }
    for (const id of seleccion) {
      const obj = objetos.get(id);
      if (obj) dibujarSeleccion(obj);
    }
    if (lazo) {
      ctx.save();
      ctx.strokeStyle = '#2563eb';
      ctx.setLineDash([4, 3]);
      ctx.strokeRect(Math.min(lazo.x0, lazo.x1), Math.min(lazo.y0, lazo.y1), Math.abs(lazo.x1 - lazo.x0), Math.abs(lazo.y1 - lazo.y0));
      ctx.restore();
    }
  }

  function dibujarSeleccion(obj) {
    const b = bbox(obj);
    ctx.save();
    ctx.strokeStyle = '#2563eb';
    ctx.setLineDash([5, 4]);
    ctx.lineWidth = 1.5;
    ctx.strokeRect(b.x - 4, b.y - 4, b.w + 8, b.h + 8);
    ctx.restore();
  }

  function dibujarObjeto(obj) {
    const p = obj.props || {};
    ctx.fillStyle = p.color || '#333';
    ctx.strokeStyle = p.color || '#333';
    ctx.lineWidth = 2;
    switch (obj.tipo) {
      case 'nota':
        ctx.fillStyle = p.color || '#fde047';
        ctx.fillRect(p.x, p.y, p.w || 140, p.h || 100);
        ctx.fillStyle = '#111';
        ctx.font = '13px sans-serif';
        wrapText(p.texto || '', p.x + 8, p.y + 20, (p.w || 140) - 16);
        break;
      case 'rect':
        ctx.strokeRect(p.x, p.y, p.w || 100, p.h || 60);
        break;
      case 'elipse':
        ctx.beginPath();
        ctx.ellipse(p.x + (p.w || 60) / 2, p.y + (p.h || 40) / 2, Math.abs(p.w || 60) / 2, Math.abs(p.h || 40) / 2, 0, 0, Math.PI * 2);
        ctx.stroke();
        break;
      case 'trazo':
        if (Array.isArray(p.puntos) && p.puntos.length > 1) {
          ctx.beginPath();
          ctx.moveTo(p.puntos[0][0], p.puntos[0][1]);
          for (const [x, y] of p.puntos.slice(1)) ctx.lineTo(x, y);
          ctx.stroke();
        }
        break;
      case 'flecha':
        dibujarFlecha(p.x1, p.y1, p.x2, p.y2, p.color || '#333');
        break;
      case 'texto':
        ctx.fillStyle = p.color || '#111';
        ctx.font = (p.tam || 16) + 'px sans-serif';
        ctx.fillText(p.texto || '', p.x, p.y);
        break;
    }
  }

  function dibujarFlecha(x1, y1, x2, y2, colorTrazo) {
    ctx.strokeStyle = colorTrazo;
    ctx.fillStyle = colorTrazo;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();
    const angulo = Math.atan2(y2 - y1, x2 - x1);
    const largo = 12;
    ctx.beginPath();
    ctx.moveTo(x2, y2);
    ctx.lineTo(x2 - largo * Math.cos(angulo - Math.PI / 6), y2 - largo * Math.sin(angulo - Math.PI / 6));
    ctx.lineTo(x2 - largo * Math.cos(angulo + Math.PI / 6), y2 - largo * Math.sin(angulo + Math.PI / 6));
    ctx.closePath();
    ctx.fill();
  }

  function wrapText(texto, x, y, maxAncho) {
    const palabras = texto.split(' ');
    let linea = '';
    let yy = y;
    for (const palabra of palabras) {
      const prueba = linea + palabra + ' ';
      if (ctx.measureText(prueba).width > maxAncho && linea) {
        ctx.fillText(linea, x, yy);
        linea = palabra + ' ';
        yy += 16;
      } else {
        linea = prueba;
      }
    }
    ctx.fillText(linea, x, yy);
  }

  // --- RF-06: caja envolvente por tipo, usada para hit-test, lazo y el marco de seleccion. ---
  function bbox(obj) {
    const p = obj.props || {};
    switch (obj.tipo) {
      case 'nota':
      case 'rect':
      case 'elipse':
        return { x: Math.min(p.x, p.x + (p.w || 0)), y: Math.min(p.y, p.y + (p.h || 0)), w: Math.abs(p.w || (obj.tipo === 'nota' ? 140 : 60)), h: Math.abs(p.h || (obj.tipo === 'nota' ? 100 : 40)) };
      case 'texto': {
        ctx.font = (p.tam || 16) + 'px sans-serif';
        const ancho = Math.max(20, ctx.measureText(p.texto || '').width);
        return { x: p.x, y: p.y - 16, w: ancho, h: 20 };
      }
      case 'flecha':
        return { x: Math.min(p.x1, p.x2), y: Math.min(p.y1, p.y2), w: Math.abs(p.x2 - p.x1) || 4, h: Math.abs(p.y2 - p.y1) || 4 };
      case 'trazo': {
        const puntos = p.puntos || [[0, 0]];
        const xs = puntos.map((pt) => pt[0]);
        const ys = puntos.map((pt) => pt[1]);
        return { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs) || 2, h: Math.max(...ys) - Math.min(...ys) || 2 };
      }
      default:
        return { x: 0, y: 0, w: 0, h: 0 };
    }
  }

  function rectanguloIntersecta(a, b) {
    return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
  }

  function puntoEnRect(x, y, b) {
    return x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h;
  }

  /** Objeto de mas arriba (ultimo insertado) cuya caja contiene el punto. */
  function objetoEn(x, y) {
    const lista = [...objetos.values()];
    for (let i = lista.length - 1; i >= 0; i--) {
      if (puntoEnRect(x, y, bbox(lista[i]))) return lista[i];
    }
    return null;
  }

  function moverObjeto(obj, dx, dy) {
    const p = obj.props;
    if (obj.tipo === 'trazo') {
      p.puntos = p.puntos.map(([x, y]) => [x + dx, y + dy]);
    } else if (obj.tipo === 'flecha') {
      p.x1 += dx; p.y1 += dy; p.x2 += dx; p.y2 += dy;
    } else {
      p.x += dx; p.y += dy;
    }
  }

  /** Aplica una operacion con la misma regla LWW que el servidor (ver src/core/objects.ts). */
  function aplicarLocal(op) {
    if (op.tipo === 'upsert') {
      const actual = objetos.get(op.objeto.id);
      if (actual && actual.version >= op.objeto.version) return false;
      objetos.set(op.objeto.id, op.objeto);
    } else if (op.tipo === 'delete') {
      const actual = objetos.get(op.id);
      if (actual && actual.version >= op.version) return false;
      objetos.delete(op.id);
    }
    return true;
  }

  function enviar(mensaje) {
    if (socket && socket.readyState === WebSocket.OPEN) {
      socket.send(JSON.stringify(mensaje));
    } else if (mensaje.canal === 'op') {
      // Reto 2 reforzado: sin conexion, no se descarta — se encola para reenviar al reconectar.
      colaSinConfirmar.push(mensaje.payload);
    }
  }

  /** Crea y aplica localmente de inmediato (eco optimista), y recien despues avisa al servidor. */
  function crearObjetoLocal(tipo, props) {
    const objeto = {
      id: crypto.randomUUID(),
      tipo,
      props,
      zIndex: 0,
      version: siguienteVersionLocal++,
      updatedBy: participanteId,
      updatedAt: new Date().toISOString(),
    };
    const op = { tipo: 'upsert', objeto };
    aplicarLocal(op); // eco local: se ve antes de que el servidor confirme
    dibujar();
    enviar({ canal: 'op', payload: op });
    return objeto;
  }

  /** Sube version y reenvia un objeto ya existente (usado por el arrastre). Coalescido, no inmediato. */
  function actualizarObjetoLocal(obj) {
    obj.version = siguienteVersionLocal++;
    obj.updatedBy = participanteId;
    obj.updatedAt = new Date().toISOString();
    const op = { tipo: 'upsert', objeto: obj };
    if (socket && socket.readyState === WebSocket.OPEN) {
      pendientesDeEnvio.set(obj.id, op); // se manda coalescido en el proximo tick del interval
    } else {
      colaSinConfirmar.push(obj);
    }
  }

  async function conectar() {
    if (!codigo) {
      const res = await fetch('/api/rooms', { method: 'POST' });
      const sala = await res.json();
      codigo = sala.codigo;
      history.replaceState(null, '', '?codigo=' + codigo);
    }

    const snapshot = await (await fetch('/api/rooms/' + codigo + '/snapshot')).json();
    for (const obj of snapshot) {
      // Reto 2: reconciliar snapshot fresco del servidor con lo que quedo sin confirmar
      // localmente durante el corte — misma regla LWW, sin logica especial de reconexion.
      const pendiente = objetos.get(obj.id);
      objetos.set(obj.id, obj);
      if (pendiente && pendiente.version > obj.version) objetos.set(obj.id, pendiente);
    }
    // Reaplica lo encolado mientras no habia socket (pueden ser objetos nuevos que el snapshot no trae).
    const pendientesReenviar = colaSinConfirmar.splice(0, colaSinConfirmar.length);
    for (const objPendiente of pendientesReenviar) {
      const actual = objetos.get(objPendiente.id);
      if (!actual || objPendiente.version > actual.version) objetos.set(objPendiente.id, objPendiente);
    }
    dibujar();

    const wsUrl = location.origin.replace(/^http/, 'ws') + '/?codigo=' + codigo;
    socket = new WebSocket(wsUrl);

    socket.addEventListener('message', (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.canal === 'op') {
        if (aplicarLocal(msg.payload)) dibujar();
      } else if (msg.canal === 'op-lote') {
        let cambio = false;
        for (const op of msg.payload) if (aplicarLocal(op)) cambio = true;
        if (cambio) dibujar();
      } else if (msg.canal === 'voto-conteo') {
        mostrarConteo(msg.payload);
      } else if (msg.canal === 'timer-estado') {
        mostrarTimer(msg.payload.segundosRestantes, msg.payload.pausado);
      } else if (msg.canal === 'presence-lista') {
        mostrarParticipantes(msg.payload);
      }
    });

    socket.addEventListener('open', () => {
      document.getElementById('estado').textContent = 'conectado a ' + codigo;
      enviar({ canal: 'presence', payload: { participante: participanteId, nombre, color, accion: 'join' } });
      // Reenvia lo que quedo sin confirmar durante el corte (Reto 2 reforzado).
      for (const objPendiente of pendientesReenviar) {
        enviar({ canal: 'op', payload: { tipo: 'upsert', objeto: objPendiente } });
      }
    });
    socket.addEventListener('close', () => {
      document.getElementById('estado').textContent = 'desconectado — reintentando...';
      setTimeout(conectar, 2000);
    });
  }

  function mostrarConteo(conteo) {
    const el = document.getElementById('conteo');
    el.textContent = conteo.map((c) => c.objetoId.slice(0, 6) + ': ' + c.total).join(' | ');
  }

  function mostrarTimer(segundos, pausado) {
    const texto = Math.floor(segundos / 60) + ':' + String(segundos % 60).padStart(2, '0');
    document.getElementById('timer').textContent = texto + (pausado ? ' (pausado)' : '');
  }

  function mostrarParticipantes(lista) {
    const el = document.getElementById('participantes');
    el.innerHTML = '';
    for (const p of lista) {
      const span = document.createElement('span');
      span.textContent = '● ' + p.nombre;
      span.style.color = p.color;
      span.style.marginRight = '.5rem';
      el.appendChild(span);
    }
  }

  // --- interaccion del mouse ---
  let trazoActual = null;
  /** @type {Set<string>} objetos seleccionados con la herramienta "seleccionar" */
  const seleccion = new Set();
  let arrastrandoSeleccion = null; // {x, y} punto anterior del mouse mientras se arrastra la seleccion
  let lazo = null; // {x0,y0,x1,y1} mientras se dibuja un lazo

  canvas.addEventListener('pointerdown', (ev) => {
    const x = ev.offsetX, y = ev.offsetY;
    if (herramienta === 'trazo') {
      trazoActual = { puntos: [[x, y]] };
    } else if (herramienta === 'nota') {
      crearObjetoLocal('nota', { x, y, w: 140, h: 100, color: '#fde047', texto: prompt('Texto de la nota:') || '' });
    } else if (herramienta === 'rect') {
      arrastrando = { tipo: 'rect', x, y };
    } else if (herramienta === 'elipse') {
      arrastrando = { tipo: 'elipse', x, y };
    } else if (herramienta === 'flecha') {
      arrastrando = { tipo: 'flecha', x, y };
    } else if (herramienta === 'texto') {
      const texto = prompt('Texto:');
      if (texto) crearObjetoLocal('texto', { x, y, texto, color, tam: 16 });
    } else if (herramienta === 'seleccionar') {
      const hit = objetoEn(x, y);
      if (hit) {
        if (!seleccion.has(hit.id)) {
          seleccion.clear();
          seleccion.add(hit.id);
        }
        arrastrandoSeleccion = { x, y };
      } else {
        seleccion.clear();
        lazo = { x0: x, y0: y, x1: x, y1: y };
      }
      dibujar();
    } else if (herramienta === 'votar') {
      // RONDA 5: votar el objeto bajo el cursor, no siempre "el ultimo
      // creado" -- reusa el mismo hit-testing que ya usaba "seleccionar".
      const hit = objetoEn(x, y);
      if (hit) enviar({ canal: 'voto', payload: { objetoId: hit.id, participanteId, peso: 1 } });
    }
  });

  canvas.addEventListener('pointermove', (ev) => {
    const x = ev.offsetX, y = ev.offsetY;
    if (trazoActual) {
      trazoActual.puntos.push([x, y]);
      dibujar();
      dibujarObjeto({ tipo: 'trazo', props: { ...trazoActual, color } });
    } else if (arrastrando) {
      dibujar();
      const w = x - arrastrando.x, h = y - arrastrando.y;
      if (arrastrando.tipo === 'flecha') {
        dibujarObjeto({ tipo: 'flecha', props: { x1: arrastrando.x, y1: arrastrando.y, x2: x, y2: y, color } });
      } else {
        dibujarObjeto({ tipo: arrastrando.tipo, props: { x: arrastrando.x, y: arrastrando.y, w, h, color } });
      }
    } else if (arrastrandoSeleccion) {
      const dx = x - arrastrandoSeleccion.x, dy = y - arrastrandoSeleccion.y;
      for (const id of seleccion) {
        const obj = objetos.get(id);
        if (!obj) continue;
        moverObjeto(obj, dx, dy);
        actualizarObjetoLocal(obj);
      }
      arrastrandoSeleccion = { x, y };
      dibujar();
    } else if (lazo) {
      lazo.x1 = x; lazo.y1 = y;
      dibujar();
    }
  });

  canvas.addEventListener('pointerup', (ev) => {
    const x = ev.offsetX, y = ev.offsetY;
    if (trazoActual && trazoActual.puntos.length > 1) {
      crearObjetoLocal('trazo', { ...trazoActual, color });
    }
    trazoActual = null;
    if (arrastrando) {
      if (arrastrando.tipo === 'flecha') {
        crearObjetoLocal('flecha', { x1: arrastrando.x, y1: arrastrando.y, x2: x, y2: y, color });
      } else {
        const w = x - arrastrando.x, h = y - arrastrando.y;
        crearObjetoLocal(arrastrando.tipo, { x: arrastrando.x, y: arrastrando.y, w, h, color });
      }
      arrastrando = null;
    }
    arrastrandoSeleccion = null;
    if (lazo) {
      const cajaLazo = { x: Math.min(lazo.x0, lazo.x1), y: Math.min(lazo.y0, lazo.y1), w: Math.abs(lazo.x1 - lazo.x0), h: Math.abs(lazo.y1 - lazo.y0) };
      for (const obj of objetos.values()) {
        if (rectanguloIntersecta(cajaLazo, bbox(obj))) seleccion.add(obj.id);
      }
      lazo = null;
      dibujar();
    }
  });

  document.querySelectorAll('[data-herramienta]').forEach((btn) => {
    btn.addEventListener('click', () => {
      herramienta = btn.dataset.herramienta;
      if (herramienta !== 'seleccionar') { seleccion.clear(); dibujar(); }
      document.querySelectorAll('[data-herramienta]').forEach((b) => b.classList.toggle('activa', b === btn));
    });
  });

  document.getElementById('eliminar').addEventListener('click', () => {
    if (seleccion.size === 0) return;
    for (const id of seleccion) {
      const obj = objetos.get(id);
      if (!obj) continue;
      const version = siguienteVersionLocal++;
      const op = { tipo: 'delete', id, version };
      aplicarLocal(op);
      enviar({ canal: 'op', payload: op });
    }
    seleccion.clear();
    dibujar();
  });

  document.getElementById('iniciar-timer').addEventListener('click', () => {
    enviar({ canal: 'timer-start', payload: { duracionSeg: 300 } });
  });
  document.getElementById('pausar-timer').addEventListener('click', () => {
    enviar({ canal: 'timer-pausar', payload: {} });
  });
  document.getElementById('reanudar-timer').addEventListener('click', () => {
    enviar({ canal: 'timer-reanudar', payload: {} });
  });

  document.getElementById('exportar-json').addEventListener('click', () => {
    const blob = new Blob([JSON.stringify([...objetos.values()], null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'pizarra-' + codigo + '.json';
    a.click();
  });

  document.getElementById('exportar-png').addEventListener('click', () => {
    const a = document.createElement('a');
    a.href = canvas.toDataURL('image/png');
    a.download = 'pizarra-' + codigo + '.png';
    a.click();
  });

  redimensionar();
  conectar();
})();
