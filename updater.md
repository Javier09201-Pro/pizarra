# updater.md — Pizarra

Se completa al terminar la construcción, o al parar por falta de contexto. Es lo primero que lee
quien evalúa el repositorio después del README, y lo primero que lees tú al retomarlo en tres meses.
La deuda técnica declarada suma; la oculta resta.

---

## 1. Estado

| Campo | Valor |
| --- | --- |
| Versión | 0.1.3 (+ código de sala de 128 bits y rate limiting real, 49/49 tests) |
| Estado | `[ ]` terminado · `[x]` funcional con pendientes · `[ ]` incompleto |
| Fecha de cierre | 2026-08-14 |
| Fase alcanzada (0-6) | 4 de 6 (+ cliente Canvas 2D real ronda 3, + sincronización multi-cliente robusta ronda 4, + reparación de seguridad: validación de esquema WS, `maxPayload`, path traversal en estáticos, y — 2026-08-15 — código de sala de 128 bits + rate limiting real, cerrando SEGURIDAD.md #3) |
| Horas reales invertidas | ~6.2 h (estimadas: 94 h) |
| Desplegado en | No desplegado. Corre local con `npm run dev` |
| Repositorio | No publicado en GitHub todavía |

## 2. Qué hace la aplicación

1. **Qué problema resuelve y para quién:** a equipos que hacen retrospectivas cortas y no quieren
   pedirle cuenta a cada invitado ni depender de un servicio de terceros.
2. **Cómo lo resuelve:** crea una sala por código, conecta varios clientes por WebSocket,
   sincroniza objetos con resolución de conflictos por objeto y persiste cada 2 s. **Ronda 3**:
   ahora hay un cliente real en `public/` (Canvas 2D + WebSocket) servido por el propio servidor,
   con eco local optimista, votación, temporizador y exportación.
3. **Cómo funciona por dentro:** cada operación (`upsert`/`delete`) trae una versión. `Room`
   mantiene el estado en memoria y aplica `aplicarOperacion()` (LWW): si la versión entrante no es
   mayor a la que ya tiene el objeto, se descarta y no se reenvía al resto de la sala. Cada 2 s
   `flush()` escribe a SQLite solo si hubo cambios. **Ronda 4**: el cliente ahora puede seleccionar
   y arrastrar objetos existentes (individual o en grupo con lazo), dibujar flechas y texto libre
   (6/6 tipos de RF-02), ve una lista real de participantes conectados (RF-03), y encola las
   operaciones que no logra enviar mientras está desconectado para reenviarlas al reconectar en
   vez de perderlas en silencio. El servidor gana un canal `op-lote` que aplica el mismo
   `coalescerOperaciones`/`loteizarParaEnvio` del núcleo (antes solo probado con datos sintéticos)
   contra el arrastre real del cliente, y expone pausa/reanudación del temporizador por WS.

> Alcance original: Lienzo colaborativo en tiempo real para retrospectivas y diagramas rapidos

## 3. Cómo se usa

```bash
npm install
npm run dev   # servidor HTTP+WS en :3100
# abrir http://localhost:3100 en el navegador: cliente Canvas real (ronda 3)

curl -X POST localhost:3100/api/rooms   # -> {"id":"...","codigo":"kR3x...(128 bits, ya no 8 hex)"}
curl localhost:3100/api/rooms/<codigo>/snapshot
# (creación de salas limitada a 20/h por IP y conexión WS a 30/min por IP desde 2026-08-15, SEGURIDAD.md #3)
```

**Probado en vivo**: `curl` contra el servidor real corriendo confirma `GET /` (200,
`text/html`) y `GET /client.js` (200, `text/javascript`) sirviendo el cliente real, además de
`POST /api/rooms` funcionando. No se pudo verificar visualmente en un navegador real en este
entorno (sin navegador disponible); la sintaxis de `client.js` se validó con `node --check`.

**Ronda 4 — probado con clientes WebSocket reales, no solo funciones puras**:
`tests/unit/server-integration.test.ts` levanta `crearServidor()` de verdad en un puerto efímero
(SQLite en memoria) y lo conduce con dos clientes `ws` reales (no mocks): confirma que un `upsert`
de un cliente llega al otro por WS, que la presencia se actualiza con el cierre real de un socket
(sin que el cliente avise `leave`), que `op-lote` coalesce 40 operaciones del mismo objeto a 1 sola
antes de reenviarla, que un snapshot pedido después de reconectar refleja los cambios hechos por
otro participante mientras el primero estaba caído, y que iniciar/pausar/reanudar el temporizador
se difunde a toda la sala. 6/6 pasan. Sigue sin verificarse visualmente en un navegador real (sin
navegador disponible en este entorno), y sigue sin medirse un corte de red real de 30 s con un
cliente de navegador (la prueba simula la caída cerrando el socket, no un corte de red real).

## 4. Requisitos: qué quedó implementado

| ID | Requisito | Estado | Nota |
| --- | --- | --- | --- |
| RF-01 | Salas por enlace con código corto, sin registro para invitados y rol opcional de solo lectura | parcial | Creación de sala e ingreso por `?codigo=` conectados al cliente real; sigue sin rol de solo lectura |
| RF-02 | Objetos: notas adhesivas, texto libre, trazo a mano alzada, flechas, rectangulos y elipses | **hecho** | **Ronda 4**: se agregaron flechas (`dibujarFlecha` con punta) y texto libre (herramienta "Texto" con `prompt`); ahora los 6 tipos se crean y dibujan en `public/client.js` |
| RF-03 | Cursores y nombres de participantes en vivo mediante presence | **hecho** | **Ronda 4**: el servidor guarda `participantesPorSala` (id -> nombre/color) de verdad, no solo reenvía; difunde `presence-lista` en cada join/leave y también al cerrarse el socket sin aviso explícito; el cliente pide nombre al entrar y pinta la lista en la barra |
| RF-04 | Votación por puntos con límite por participante y conteo automático | parcial | `UrnaVotos` (núcleo) conectada al canal WS `voto`, con conteo recalculado en el servidor y difundido a toda la sala; interfaz mínima ("Votar último"), falta poder elegir el objeto a votar con el mouse |
| RF-05 | Temporizador de retrospectiva visible para toda la sala | **hecho** | **Ronda 4**: se expusieron `timer-pausar`/`timer-reanudar` por WS (antes solo existían en el núcleo sin canal) con botones "Pausar"/"Reanudar" en la interfaz |
| RF-06 | Agrupación y arrastre múltiple con selección por lazo | **hecho** | **Ronda 4**: herramienta "Seleccionar" — clic selecciona un objeto, lazo (arrastrar sobre lienzo vacío) selecciona varios por intersección de caja, arrastrar cualquiera de la selección mueve todo el grupo; el envío se coalesce y se manda por el nuevo canal `op-lote` (ver reto 1 abajo) |
| RF-07 | Exportar la pizarra a PNG y a JSON reimportable | hecho | Botones "Exportar PNG" (`canvas.toDataURL`) y "Exportar JSON" en el cliente real |

Estados: `hecho` · `parcial` · `no hecho` · `descartado (con motivo)`.

## 5. Métricas: objetivo contra resultado real

| Métrica objetivo | Valor real medido | Cómo se midió |
| --- | --- | --- |
| 60 fps con 500 objetos en pantalla en un portátil de gama media | no medida | Sin navegador real disponible en este entorno para medir FPS |
| Latencia de eco local por debajo de 16 ms (el objeto aparece antes de confirmar el servidor) | **implementado, no medido en navegador real** | `client.js` aplica `aplicarLocal()` de forma síncrona antes de `enviar()`, por lo que el eco es inmediato (sub-milisegundo en CPU); no se midió con herramientas de profiling de navegador |
| Reconexión completa tras 30 s sin red sin perder operaciones locales | **lógica cubierta por test**, no medida en vivo | `tests/unit/reconcile.test.ts` prueba la función `reconciliar()` con datos sintéticos; falta la prueba end-to-end con un cliente real desconectándose |
| Máximo 30 mensajes por segundo y por participante en el canal | **cumplida a nivel de función** | `tests/unit/coalesce.test.ts`: `loteizarParaEnvio()` garantiza lotes de máximo 30; falta aplicarlo desde un cliente real con throttle temporal (por ahora es un límite por cantidad, no por reloj) |

## 6. Retos de ingeniería: cómo los resolví

### Reto 1: Throttling y coalescencia de eventos de arrastre para no saturar el canal

**Cómo lo resolví:** `coalescerOperaciones()` colapsa N operaciones sobre el mismo objeto a solo
la última (un `Map` por id conserva la última inserción), y `loteizarParaEnvio()` la corta en
lotes de máximo 30. **Ronda 4**: esto ya está conectado a un cliente real — al arrastrar una
selección, `public/client.js` no manda una operación por `pointermove`; acumula la última versión
de cada objeto en `pendientesDeEnvio` y un `setInterval` de 40 ms (25 flushes/s, bajo el límite de
30 msg/s) los manda coalescidos por el nuevo canal `op-lote`. El servidor aplica ese mismo
`coalescerOperaciones`/`loteizarParaEnvio` del núcleo antes de reenviar, así que un arrastre de 5
objetos seleccionados a la vez sigue viajando en un solo mensaje por tick, no cinco.

**Prueba que lo demuestra:** `tests/unit/coalesce.test.ts` (la función pura) y, en ronda 4,
`tests/unit/server-integration.test.ts` ("op-lote: coalesce y respeta el límite...") contra el
servidor real con un cliente `ws`: 40 operaciones sobre el mismo objeto llegan como 1 sola.

### Reto 2: Reconciliación al reconectar: pedir snapshot y aplicar operaciones pendientes en orden

**Cómo lo resolví:** `reconciliar(snapshotServidor, operacionesLocalesPendientes)` reusa
`aplicarOperaciones()`, que ya respeta LWW por versión: una operación local vieja frente a un
cambio remoto más nuevo se descarta sola, sin lógica especial de reconexión. **Ronda 4**: el
cliente real tenía un bug de este reto sin cubrir — `enviar()` descartaba en silencio cualquier
operación generada mientras el socket estaba cerrado. Ahora esas operaciones se empujan a
`colaSinConfirmar`; al reconectar, `conectar()` pide el snapshot fresco, se queda con la versión
más alta entre snapshot y cola local (mismo criterio LWW) y reenvía lo que seguía pendiente.

**Prueba que lo demuestra:** `tests/unit/reconcile.test.ts` (función pura) y, en ronda 4,
`tests/unit/server-integration.test.ts` ("reconexión: snapshot fresco tras reconectar refleja los
cambios...") con un cliente `ws` real que se desconecta, otro que sigue escribiendo, y una
petición de snapshot después que confirma que no hubo pérdida de datos remotos.

### Reto 3: Rendimiento con más de 500 objetos: culling por viewport y dirty rects

**Cómo lo resolví:** parcialmente. **Ronda 6**: `dibujar()` (llamada desde ~14 puntos de la app:
eco local, mensajes remotos, arrastre, selección, temporizador) coalesce todos los pedidos de
repintado dentro del mismo frame en uno solo, vía `requestAnimationFrame` — antes cada llamada
repintaba el canvas completo de forma síncrona e inmediata, así que una ráfaga de eventos (varios
`pointermove` seguidos durante un arrastre, o un lote de operaciones remotas aplicadas de una vez)
podía disparar varios repintados completos dentro del mismo frame de pantalla, cuando el navegador
solo iba a mostrar el último de todos modos. Esto no es culling (seguir pintando objetos fuera de
cámara) ni dirty rects (repintar solo la región que cambió) — sigue siendo un repintado completo
del canvas, solo que como máximo uno por frame en vez de uno por evento. Con 500+ objetos, un
repintado completo por frame sigue siendo caro; culling y dirty rects de verdad quedan como deuda.

**Prueba que lo demuestra:** `tests/unit/repintado.test.ts` (Chromium real): 20 pedidos de
repintado disparados en el mismo tick producen exactamente 1 repintado real, y el estado visual
final (objetos dibujados) sigue siendo correcto tras coalescer.

## 7. Decisiones técnicas relevantes

| # | Decisión | Motivo | Consecuencia |
| --- | --- | --- | --- |
| 1 | WebSocket (`ws`) en vez de Supabase Realtime | Sin proyecto Supabase disponible | Ver `docs/DECISIONES.md` #1 |
| 2 | SQLite en vez de Postgres | Mismo motivo que Chasqui | Ver `docs/DECISIONES.md` #2 |
| 3 | Cliente Canvas 2D en vanilla JS sin build step (ronda 3) | Sin bundler configurado en el proyecto | Ver `docs/DECISIONES.md` #3; lógica de reconciliación duplicada a mano entre TS y JS |
| 4 | Canal `op-lote` nuevo en vez de forzar el arrastre por el canal `op` existente (ronda 4) | El arrastre de una selección de N objetos generaría N mensajes `op` por tick; un canal de lote deja la coalescencia explícita en el contrato de mensajes, no escondida en el cliente | El servidor mantiene dos rutas de aplicación de operaciones (`op` y `op-lote`) que comparten `room.aplicar()`; documentado, no oculto |

## 8. Deuda técnica conocida

| Qué está mal o a medias | Por qué quedó así | Riesgo | Coste de arreglarlo |
| --- | --- | --- | --- |
| ~~No hay cliente/interfaz de canvas~~ | **Resuelto en ronda 3** (vanilla JS, no React) | — | — |
| ~~Presence sin lista de participantes real~~ | **Resuelto en ronda 4**: `participantesPorSala` en el servidor, `presence-lista` difundida, limpieza automática al cerrar el socket | — | — |
| ~~No se puede mover/agrupar lo ya dibujado~~ | **Resuelto en ronda 4**: herramienta "Seleccionar" con lazo y arrastre grupal por `op-lote` | — | — |
| Sin autenticación ni rol de solo lectura | Fuera del alcance de esta ronda | Medio si se expone en internet | Bajo-medio |
| ~~Código de sala de 32 bits + sin rate limiting (SEGURIDAD.md #3)~~ | **Resuelto 2026-08-15**: código de 128 bits (`randomBytes(16)`) + `LimitadorTasa` en creación de salas (20/h por IP), handshake WS (30/min por IP) y mensajes/seg por socket (60/seg) | — | — |
| Sin control de autoría por objeto: cualquiera dentro de una sala puede editar/borrar lo de cualquier otro | `aplicarOperacion()` solo compara versión (LWW), no autoría — el código de sala de 128 bits ya cierra el acceso no autorizado a la sala, pero no distingue participantes dentro de ella | Bajo-medio: solo importa si dos participantes de la misma sala no confían entre sí | Medio: agregar `updatedBy` como control de permiso, no solo metadata |
| Reto 3 (culling, dirty rects) sin resolver del todo | **Ronda 6**: los repintados redundantes dentro de un mismo frame ya se coalescen (`requestAnimationFrame`), pero sigue siendo un repintado COMPLETO del canvas una vez por frame, no culling por viewport ni dirty rects — con 500+ objetos, ese repintado completo sigue siendo caro | Medio (bajó de Medio-alto: ya no hay repintados redundantes, pero el costo por frame con muchos objetos no cambió) | Medio |
| Presence no persiste ni expira nombres viejos | Si el cierre del socket no dispara `close` (crash del proceso del navegador), el participante queda fantasma hasta reiniciar el servidor | Bajo | Bajo |
| Selección de voto sigue siendo "el último objeto creado", no clic para elegir cuál votar | Faltaba tiempo en esta ronda; RF-04 avanza menos que RF-02/03/05/06 | Bajo | Bajo |

## 9. Qué falta y qué mejoraría

| Mejora | Impacto (1-5) | Esfuerzo (1-5) | Prioridad |
| --- | --- | --- | --- |
| ~~Selección múltiple, arrastre de objetos existentes y flechas~~ | 4 | 3 | **Hecho en ronda 4** |
| ~~Presence real (lista de participantes, nombres, colores)~~ | 3 | 2 | **Hecho en ronda 4** |
| ~~Modo offline con cola de operaciones y sincronización posterior~~ | 2 | 3 | **Hecho en ronda 4** (cola `colaSinConfirmar` + reconciliación) |
| ~~Votar con clic sobre un objeto en vez de "votar el último"~~ | — | — | **Resuelto en ronda 5**: "Votar" es ahora una herramienta más (junto a "Seleccionar"), que reusa el mismo hit-testing (`objetoEn()`) — clic sobre el objeto que se quiere votar, no siempre el último creado. Probado con Chromium real (`tests/unit/votar-clic.test.ts`, 2 casos): vota el objeto correcto entre dos superpuestos, y un clic fuera de cualquier objeto no agrega un voto |
| Culling por viewport y dirty rects (Reto 3, README sección 9) | 3 | 4 | Media |
| ~~Coalescer repintados redundantes dentro de un mismo frame~~ | — | — | **Hecho en ronda 6** (`requestAnimationFrame`, ver reto 3 en sección 6) |
| Editor de texto inline en canvas (sin `prompt()`) | 2 | 3 | Media |
| Migrar a CRDT real con Yjs para edición concurrente sin perdidas | 3 | 4 | Baja |
| Permisos por rol y salas privadas con contraseña | 2 | 2 | Baja |
| Medir FPS reales con 500+ objetos en un navegador real | 3 | 2 | Baja (bloqueado: sin navegador en este entorno) |

## 10. Qué aprendí

Modelar la resolución de conflictos como una función pura (`aplicarOperacion`, sin red ni estado
oculto) permitió probar reconexión y coalescencia con datos sintéticos antes de tener un cliente
real, y esas mismas funciones se reutilizan tal cual en el servidor (`Room.aplicar`) y se
reutilizarán en el cliente cuando exista.

## 11. Checklist de publicación

- [ ] README con GIF de la demo de 60 segundos
- [x] Reto técnico explicado en el README y ampliado en la sección 6 (reto 3 admitido como no resuelto)
- [ ] Repositorio con descripción, topics y enlace a la demo
- [x] Licencia MIT presente (`LICENSE`)
- [ ] CI en verde (`.github/workflows/ci.yml` agregado 2026-08-15: typecheck + test en cada push/PR; verificado en verde localmente — `npm run typecheck` + `npm test` pasan; todavía no ejecutado en GitHub Actions real porque el repo no está publicado, ver `PUBLICAR.md`)
- [x] Sin secretos en el historial de git (no hay secretos en el código; no se ha inicializado git todavía)
- [ ] Release `v1.0.0` etiquetada
- [ ] Demo pública accesible
- [x] Publicación de LinkedIn redactada — ver LINKEDIN_POST.md (en inglés, listo para pegar)
- [ ] Fila actualizada en `../../CONTINUACION.md`
- [x] `CHANGELOG.md` con el historial de rondas reconstruido
