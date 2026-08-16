import Database from 'better-sqlite3';

/**
 * Igual que en Chasqui: el esquema Postgres del README (seccion 6) se
 * adapta a SQLite local por falta de credenciales de Supabase.
 * Ver docs/DECISIONES.md.
 */
export function abrirDb(archivo = ':memory:') {
  const db = new Database(archivo);
  db.exec(`
    create table if not exists rooms (
      id text primary key,
      codigo text not null unique,
      titulo text not null default 'Pizarra',
      expira_en text not null,
      config text not null default '{}'
    );
    create table if not exists objects (
      id text not null,
      room_id text not null references rooms(id) on delete cascade,
      tipo text not null,
      props text not null,
      z_index integer not null default 0,
      version integer not null default 1,
      updated_by text,
      updated_at text not null,
      primary key (room_id, id)
    );
    create index if not exists idx_objects_room on objects (room_id, updated_at desc);
  `);
  return db;
}

export type Db = ReturnType<typeof abrirDb>;
