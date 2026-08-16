# Pizarra

> Lienzo colaborativo en tiempo real para retrospectivas y diagramas rapidos

![estado](https://img.shields.io/badge/estado-funcional%20con%20pendientes-yellow) ![licencia](https://img.shields.io/badge/licencia-MIT-blue) ![stack](https://img.shields.io/badge/stack-Node%20%2B%20WebSocket%20%2B%20SQLite-black) ![CI](https://github.com/<usuario>/02-pizarra/actions/workflows/ci.yml/badge.svg)

> **Estado real de esta build:** las secciones 1-12 de abajo son el **plan/spec original** con el
> que arrancó el proyecto (por eso piden Next.js + Supabase) — se dejan intactas porque los `RF-XX`
> que definen son los identificadores que usan los commits y `updater.md`. Lo que **realmente se
> construyó y corre hoy** (servidor Node con `ws` + SQLite local, sin Supabase — ver por qué en
> `docs/DECISIONES.md`) está en **[`updater.md`](./updater.md)**: qué RF quedaron `hecho`/`parcial`,
> los 49 tests reales, y la deuda técnica declarada. Para correrlo de verdad, saltá a la sección
> **13-bis** más abajo — los comandos de Supabase del plan original no aplican.

**Acción única de este proyecto:** Colaborar y dibujar de forma sincrónica en un espacio compartido.
Ningún otro de los 18 proyectos cumple esta función. Antes de añadir cualquier idea nueva,
compruébala contra la matriz de acciones del `README.md` de la raíz.

| Dato | Valor |
| --- | --- |
| Tipo | Aplicación web full stack (SaaS) |
| Stack | Next.js 15 + TypeScript + Supabase Realtime (broadcast y presence) + Canvas 2D + Zustand + Tailwind |
| Dificultad | Alta |
| Esfuerzo estimado | 94 h efectivas (3 semanas a tiempo parcial) |
| Perfil que demuestra | aplicaciones en tiempo real, sincronización de estado y render en canvas |
| Monetización | Gratis para salas efimeras; pago por historial ilimitado, plantillas y espacios de equipo. |

---

## 1. El problema

Las herramientas de pizarra colaborativa son pesadas, exigen cuenta para cada invitado y guardan todo en servidores ajenos. Para una retrospectiva de 40 minutos con cinco personas eso es fricción pura.

## 2. La solución

Pizarra crea una sala con un enlace: quien entra dibuja, escribe notas y vota en tiempo real, con cursores en vivo y sin registro obligatorio. El estado se sincroniza por canales de Supabase Realtime y se persiste comprimido para poder reabrir la sesión.

## 3. Por qué destaca en un portafolio

El foco está en la sincronización: resolución de conflictos por objeto con reloj lógico, throttling de eventos a 30 por segundo y reconciliación al reconectar. Es el proyecto que demuestra que entiendes estado distribuido en el cliente.

**Frase para la publicación de LinkedIn:**

> Un lienzo colaborativo en tiempo real hecho con Supabase Realtime: cursores en vivo, resolución de conflictos por objeto y 60 fps con canvas por capas.

**Demo de 60 segundos** (esto es lo que grabas en GIF para el README, en este orden):

1. Abrir la sala en dos navegadores lado a lado
2. Escribir una nota en uno y verla aparecer en el otro con el cursor del autor
3. Cortar la red de uno, seguir editando y reconectar mostrando la reconciliación
4. Votar y exportar el resultado a PNG

---

## 4. Requisitos funcionales del MVP

Cada requisito tiene identificador. Se usan en los commits
(`feat(RF-03): ...`) y en la tabla de cierre del `updater.md`. Si algo no tiene RF, no entra en la 1.0.

| ID | Requisito |
| --- | --- |
| **RF-01** | Salas por enlace con código corto, sin registro para invitados y rol opcional de solo lectura |
| **RF-02** | Objetos: notas adhesivas, texto libre, trazo a mano alzada, flechas, rectangulos y elipses |
| **RF-03** | Cursores y nombres de participantes en vivo mediante presence |
| **RF-04** | Votación por puntos con límite por participante y conteo automático |
| **RF-05** | Temporizador de retrospectiva visible para toda la sala |
| **RF-06** | Agrupación y arrastre múltiple con selección por lazo |
| **RF-07** | Exportar la pizarra a PNG y a JSON reimportable |

## 5. Métricas de aceptación (verificables, no opinables)

1. 60 fps con 500 objetos en pantalla en un portátil de gama media
2. Latencia de eco local por debajo de 16 ms (el objeto aparece antes de confirmar el servidor)
3. Reconexión completa tras 30 s sin red sin perder operaciones locales
4. Máximo 30 mensajes por segundo y por participante en el canal

Un requisito no está terminado porque «se ve bien»: está terminado cuando estas cifras se cumplen
y existe una forma de medirlas. Anota los valores reales obtenidos en `docs/MEDICIONES.md`.

## 6. Modelo de datos y contratos

```sql
create table rooms (
  id        uuid primary key default gen_random_uuid(),
  codigo    text not null unique,                  -- 8 caracteres, alfabeto sin ambigüedades
  titulo    text not null default 'Pizarra',
  owner_id  uuid references auth.users(id),
  expira_en timestamptz not null default now() + interval '30 days',
  config    jsonb not null default '{}'
);
create table objects (
  id         uuid primary key,                     -- generado en el cliente para eco inmediato
  room_id    uuid not null references rooms(id) on delete cascade,
  tipo       text not null check (tipo in ('nota','texto','trazo','flecha','rect','elipse')),
  props      jsonb not null,                       -- x, y, w, h, color, texto, puntos
  z_index    int not null default 0,
  version    int not null default 1,               -- reloj lógico por objeto
  updated_by text,
  updated_at timestamptz not null default now()
);
create index on objects (room_id, updated_at desc);
create table participants (
  id uuid primary key, room_id uuid references rooms(id) on delete cascade,
  nombre text, color text, rol text check (rol in ('editor','lector')), last_seen timestamptz
);
create table votes (
  object_id uuid references objects(id) on delete cascade,
  participant_id uuid, peso int not null default 1,
  primary key (object_id, participant_id)
);
```

## 7. Interfaz pública (API, CLI o comandos)

```text
canal realtime: room:{codigo}
  broadcast 'op'       -> {tipo:'upsert'|'delete', objeto, version}
  broadcast 'cursor'   -> {participante, x, y}   (throttle 30 Hz, sin persistir)
  presence 'join/leave'-> {participante, nombre, color}
GET  /api/rooms/:codigo/snapshot -> estado completo para reconexión
POST /api/rooms                  -> {titulo} -> {codigo, url}
POST /api/rooms/:codigo/flush    -> persistencia por lotes (interno, cada 2 s)
```

## 8. Arquitectura

1. Canal Realtime por sala: broadcast para operaciones y presence para participantes
2. Estado local en Zustand como fuente de verdad para el render; el servidor persiste por lotes cada 2 segundos
3. Resolución de conflictos last-write-wins por objeto con versión incremental, no por documento completo
4. Render en Canvas 2D con capas separadas (estática, activa, cursores) para evitar repintados completos

## 9. Retos de ingeniería

1. Throttling y coalescencia de eventos de arrastre para no saturar el canal
2. Reconciliación al reconectar: pedir snapshot y aplicar operaciones pendientes en orden
3. Rendimiento con más de 500 objetos: culling por viewport y dirty rects

Estos son el núcleo del proyecto. Cada uno debe terminar con: implementación, una prueba que lo
demuestre y un párrafo en el README explicando la solución. Es exactamente lo que distingue un
repositorio senior de uno de tutorial.

## 10. Riesgos conocidos y mitigación

| ID | Riesgo | Mitigación |
| --- | --- | --- |
| R-01 | Saturación del canal al arrastrar | coalescencia de eventos y envío por frame, no por evento |
| R-02 | Conflicto de edición simultánea | last-write-wins por objeto y versión, nunca por documento completo |
| R-03 | Salas abandonadas acumulando datos | expiración a 30 días y borrado en cascada |

## 11. Errores que no se cometen en este proyecto

- No persistir cada movimiento del ratón: los cursores son efímeros
- No re-renderizar todo el canvas en cada cambio: capas separadas y rectángulos sucios
- No confiar en el reloj del cliente para ordenar operaciones

## 12. Estructura del repositorio

```text
02-pizarra/
|-- .github/
|   `-- workflows/ci.yml            # lint + typecheck + tests + build en cada push
|-- public/                          # estaticos, og-image.png, favicon
|-- src/
|   |-- app/                         # App Router (Next.js 15)
|   |   |-- (marketing)/page.tsx     # landing publica del proyecto
|   |   |-- (app)/dashboard/         # zona autenticada
|   |   |-- api/                     # route handlers
|   |   `-- layout.tsx
|   |-- components/
|   |   |-- ui/                      # primitivos reutilizables
|   |   `-- features/                # componentes por dominio
|   |-- lib/
|   |   |-- supabase/                # clientes server y browser
|   |   |-- validation/              # esquemas Zod compartidos
|   |   `-- utils/
|   |-- server/                      # logica de negocio pura (sin React)
|   `-- types/
|-- supabase/
|   |-- migrations/                  # SQL versionado, una migracion por cambio
|   |-- functions/                   # Edge Functions
|   `-- seed.sql
|-- tests/
|   |-- unit/
|   `-- e2e/                         # Playwright
|-- docs/
|   |-- ARQUITECTURA.md
|   |-- DECISIONES.md                # ADR cortos numerados
|   `-- capturas/
|-- .env.example
|-- README.md
|-- updater.md
|-- LICENSE
`-- package.json
```

## 13. Puesta en marcha (plan original — no aplica, ver 13-bis)

```bash
git clone https://github.com/<usuario>/02-pizarra.git && cd 02-pizarra
cp .env.example .env.local        # completa las claves de Supabase y Stripe
npm install
npx supabase start                # base local con Docker
npx supabase db reset             # aplica migraciones y seed
npm run dev                       # http://localhost:3000
```

## 13-bis. Puesta en marcha real (lo que corre hoy)

Sin Supabase ni Docker — SQLite local (`pizarra.db`), creado automáticamente:

```bash
git clone https://github.com/<usuario>/02-pizarra.git && cd 02-pizarra
npm install
npm run dev                       # servidor HTTP+WS en :3100 (configurable con PORT)
npm test                          # 49 tests — núcleo + integración real con clientes ws y Chromium
npm run typecheck
```

Abrí `http://localhost:3100` en el navegador para el cliente Canvas real (Canvas 2D + WebSocket,
sin build step, servido directo desde `public/`).

Flujo mínimo de extremo a extremo (ver `updater.md` sección 3 para el detalle completo):

```bash
curl -X POST localhost:3100/api/rooms
# -> {"id":"...","codigo":"abc12345"}

curl localhost:3100/api/rooms/abc12345/snapshot
# -> estado completo de la sala (objetos, para reconexión)
```

Para entrar a una sala con el cliente real: `http://localhost:3100/?codigo=abc12345`.

## 14. Roadmap posterior a la 1.0

1. Migrar a CRDT real con Yjs para edición concurrente sin perdidas
2. Modo offline con cola de operaciones y sincronización posterior
3. Plantillas listas (retro 4L, matriz de impacto, mapa de historias)
4. Comentarios hilados por objeto y menciones
5. Exportar a PDF y a Markdown estructurado
6. Permisos por rol y salas privadas con contraseña

Nada de esta lista entra antes de que los RF de la sección 4 estén cerrados.

## 15. Definición de terminado

- [ ] RF-01 a RF-07 implementados y probados a mano
- [ ] Las 4 métricas de la sección 5 medidas y anotadas en `docs/MEDICIONES.md`
- [ ] Los 3 retos de la sección 9 resueltos, con una prueba cada uno
- [ ] Cobertura superior al 70 % sobre la lógica de dominio (no sobre la interfaz)
- [ ] README con GIF de la demo de 60 segundos y el reto técnico explicado
- [ ] CI en verde: formato, lint, tipos, pruebas y build
- [ ] `.env.example` completo y sin secretos en el historial de git
- [ ] Demo pública accesible o binario descargable
- [ ] `updater.md` completado con honestidad, incluida la deuda técnica
- [ ] Repositorio con descripción, topics, licencia MIT y release `v1.0.0`

## 16. Licencia

MIT. Ver `LICENSE`.

---

*Proyecto 02-pizarra del portafolio de 18. Índice completo en `../../README.md`.*
