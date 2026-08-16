/**
 * Modelo de objetos de la pizarra y resolucion de conflictos.
 * Reto 2 (README seccion 9): last-write-wins POR OBJETO usando un reloj
 * logico (version incremental), nunca por documento completo.
 */

export type TipoObjeto = 'nota' | 'texto' | 'trazo' | 'flecha' | 'rect' | 'elipse';

export interface ObjetoPizarra {
  id: string;
  tipo: TipoObjeto;
  props: Record<string, unknown>;
  zIndex: number;
  version: number;
  updatedBy: string;
  updatedAt: string;
}

export type Operacion =
  | { tipo: 'upsert'; objeto: ObjetoPizarra }
  | { tipo: 'delete'; id: string; version: number };

function idDe(op: Operacion): string {
  return op.tipo === 'upsert' ? op.objeto.id : op.id;
}

function versionDe(op: Operacion): number {
  return op.tipo === 'upsert' ? op.objeto.version : op.version;
}

/**
 * Aplica una operacion contra el estado actual con la regla LWW: solo gana
 * si su version es estrictamente mayor a la que ya esta en el mapa.
 * No muta el mapa recibido.
 */
export function aplicarOperacion(
  estado: ReadonlyMap<string, ObjetoPizarra>,
  op: Operacion,
): { estado: Map<string, ObjetoPizarra>; aplicada: boolean } {
  const nuevo = new Map(estado);
  const id = idDe(op);
  const actual = nuevo.get(id);

  if (actual && actual.version >= versionDe(op)) {
    return { estado: nuevo, aplicada: false };
  }

  if (op.tipo === 'upsert') {
    nuevo.set(id, op.objeto);
  } else {
    nuevo.delete(id);
  }
  return { estado: nuevo, aplicada: true };
}

/** Aplica una lista de operaciones en orden, reutilizando aplicarOperacion. */
export function aplicarOperaciones(
  estadoInicial: ReadonlyMap<string, ObjetoPizarra>,
  ops: Operacion[],
): Map<string, ObjetoPizarra> {
  let estado = new Map(estadoInicial);
  for (const op of ops) {
    estado = aplicarOperacion(estado, op).estado;
  }
  return estado;
}
