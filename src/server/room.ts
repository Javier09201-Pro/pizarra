import type { ObjetoPizarra, Operacion } from '../core/objects.js';
import { aplicarOperacion } from '../core/objects.js';
import type { Db } from '../adapters/db.js';

/**
 * Estado en memoria de una sala (fuente de verdad para el render, README
 * seccion 8, punto 2). Se persiste por lotes cada 2s, no en cada operacion.
 */
export class Room {
  private estado = new Map<string, ObjetoPizarra>();
  private sucio = false;

  constructor(
    private readonly db: Db,
    private readonly roomId: string,
  ) {
    const filas = db
      .prepare('select id, tipo, props, z_index, version, updated_by, updated_at from objects where room_id = ?')
      .all(roomId) as { id: string; tipo: ObjetoPizarra['tipo']; props: string; z_index: number; version: number; updated_by: string; updated_at: string }[];
    for (const f of filas) {
      this.estado.set(f.id, {
        id: f.id,
        tipo: f.tipo,
        props: JSON.parse(f.props),
        zIndex: f.z_index,
        version: f.version,
        updatedBy: f.updated_by,
        updatedAt: f.updated_at,
      });
    }
  }

  /** Aplica una operacion entrante; devuelve si se aplico (para reenviarla o no al resto). */
  aplicar(op: Operacion): boolean {
    const { estado, aplicada } = aplicarOperacion(this.estado, op);
    this.estado = estado;
    if (aplicada) this.sucio = true;
    return aplicada;
  }

  snapshot(): ObjetoPizarra[] {
    return [...this.estado.values()];
  }

  /** Persiste el estado actual si hubo cambios desde el ultimo flush. */
  flush(): void {
    if (!this.sucio) return;
    const upsert = this.db.prepare(
      `insert into objects (id, room_id, tipo, props, z_index, version, updated_by, updated_at)
       values (@id, @room_id, @tipo, @props, @z_index, @version, @updated_by, @updated_at)
       on conflict(room_id, id) do update set
         tipo=excluded.tipo, props=excluded.props, z_index=excluded.z_index,
         version=excluded.version, updated_by=excluded.updated_by, updated_at=excluded.updated_at`,
    );
    const tx = this.db.transaction((objetos: ObjetoPizarra[]) => {
      for (const o of objetos) {
        upsert.run({
          id: o.id,
          room_id: this.roomId,
          tipo: o.tipo,
          props: JSON.stringify(o.props),
          z_index: o.zIndex,
          version: o.version,
          updated_by: o.updatedBy,
          updated_at: o.updatedAt,
        });
      }
    });
    tx(this.snapshot());
    this.sucio = false;
  }
}
