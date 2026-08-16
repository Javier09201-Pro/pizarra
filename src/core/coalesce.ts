import type { Operacion } from './objects.js';

/**
 * Reto 1: throttling y coalescencia de eventos de arrastre para no saturar
 * el canal (RF-03, R-01). En vez de enviar una operacion por cada
 * movimiento del mouse, se agrupan por objeto dentro de una ventana y solo
 * se conserva la ultima version de cada uno, respetando un limite de
 * mensajes por segundo (RF de la seccion 5: max 30 msg/s por participante).
 */

export const LIMITE_MSG_POR_SEGUNDO = 30;

export function coalescerOperaciones(ops: Operacion[]): Operacion[] {
  const porId = new Map<string, Operacion>();
  for (const op of ops) {
    const id = op.tipo === 'upsert' ? op.objeto.id : op.id;
    porId.set(id, op); // la ultima gana; el orden de Map preserva insercion
  }
  return [...porId.values()];
}

/**
 * Divide una lista de operaciones coalescidas en lotes que respetan el
 * limite de mensajes por segundo, para un envio por frame en vez de por evento.
 */
export function loteizarParaEnvio(ops: Operacion[], limite = LIMITE_MSG_POR_SEGUNDO): Operacion[][] {
  const coalescidas = coalescerOperaciones(ops);
  const lotes: Operacion[][] = [];
  for (let i = 0; i < coalescidas.length; i += limite) {
    lotes.push(coalescidas.slice(i, i + limite));
  }
  return lotes;
}
