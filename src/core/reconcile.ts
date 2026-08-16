import type { ObjetoPizarra, Operacion } from './objects.js';
import { aplicarOperaciones } from './objects.js';

/**
 * Reto 2: reconciliacion al reconectar. Al recuperar la conexion, el
 * cliente pide un snapshot del servidor y reaplica sus operaciones locales
 * pendientes (las que se generaron mientras estaba desconectado) encima,
 * en el orden en que se crearon. Como aplicarOperaciones ya respeta LWW por
 * version, una operacion local vieja frente a un cambio remoto mas nuevo se
 * descarta automaticamente: no hay perdida de datos remotos por reconectar.
 */
export function reconciliar(
  snapshotServidor: ReadonlyMap<string, ObjetoPizarra>,
  operacionesLocalesPendientes: Operacion[],
): Map<string, ObjetoPizarra> {
  return aplicarOperaciones(snapshotServidor, operacionesLocalesPendientes);
}
