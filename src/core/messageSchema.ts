import { z } from 'zod';

/**
 * Reparacion de SEGURIDAD.md #1/#2: hasta ahora, cualquier mensaje de
 * WebSocket se aceptaba con `JSON.parse(raw.toString())` y una aserción de
 * tipo de TypeScript (`as MensajeEntrante`), sin ninguna validacion en
 * tiempo de ejecucion. Un objeto `props.texto` de decenas de MB se aceptaba,
 * se reenviaba a toda la sala y se persistia sin limite.
 *
 * Estos esquemas validan CADA mensaje entrante antes de procesarlo. Los
 * limites de longitud son generosos para el uso real de una pizarra
 * colaborativa (notas de texto, no archivos) pero acotados: nada de
 * megabytes en un campo de texto de una nota.
 */
const MAX_TEXTO = 5_000; // una nota/comentario razonable, no un documento
const MAX_STRING_CORTO = 200; // ids, nombres, colores

const idSchema = z.string().min(1).max(MAX_STRING_CORTO);
const stringCortoSchema = z.string().max(MAX_STRING_CORTO);

const propsSchema = z
  .object({
    x: z.number().finite().optional(),
    y: z.number().finite().optional(),
    w: z.number().finite().optional(),
    h: z.number().finite().optional(),
    x1: z.number().finite().optional(),
    y1: z.number().finite().optional(),
    x2: z.number().finite().optional(),
    y2: z.number().finite().optional(),
    color: stringCortoSchema.optional(),
    texto: z.string().max(MAX_TEXTO).optional(),
    puntos: z.array(z.number().finite()).max(4_000).optional(), // trazos: muchos puntos, pero acotado
  })
  .passthrough(); // otros campos de props se dejan pasar tal cual (no son texto libre grande), pero los conocidos arriba SI se acotan

const objetoSchema = z.object({
  id: idSchema,
  tipo: z.enum(['nota', 'texto', 'trazo', 'flecha', 'rect', 'elipse']),
  props: propsSchema,
  zIndex: z.number().finite(),
  version: z.number().finite(),
  updatedBy: stringCortoSchema,
  updatedAt: z.string().max(MAX_STRING_CORTO),
});

const operacionSchema = z.union([
  z.object({ tipo: z.literal('upsert'), objeto: objetoSchema }),
  z.object({ tipo: z.literal('delete'), id: idSchema, version: z.number().finite() }),
]);

const mensajeSchema = z.union([
  z.object({ canal: z.literal('op'), payload: operacionSchema }),
  z.object({ canal: z.literal('op-lote'), payload: z.array(operacionSchema).max(200) }),
  z.object({
    canal: z.literal('cursor'),
    payload: z.object({ participante: idSchema, x: z.number().finite(), y: z.number().finite() }),
  }),
  z.object({
    canal: z.literal('presence'),
    payload: z.object({
      participante: idSchema,
      nombre: stringCortoSchema,
      color: stringCortoSchema,
      accion: z.enum(['join', 'leave']),
    }),
  }),
  z.object({
    canal: z.literal('voto'),
    payload: z.object({ objetoId: idSchema, participanteId: idSchema, peso: z.number().finite() }),
  }),
  z.object({ canal: z.literal('timer-start'), payload: z.object({ duracionSeg: z.number().finite().positive().max(24 * 3600) }) }),
  z.object({ canal: z.literal('timer-pausar'), payload: z.record(z.never()) }),
  z.object({ canal: z.literal('timer-reanudar'), payload: z.record(z.never()) }),
]);

export type MensajeValidado = z.infer<typeof mensajeSchema>;

/** Valida un mensaje crudo ya parseado de JSON. Devuelve `null` si no pasa el esquema (mensaje descartado silenciosamente, mismo comportamiento que un JSON malformado). */
export function validarMensaje(datos: unknown): MensajeValidado | null {
  const resultado = mensajeSchema.safeParse(datos);
  return resultado.success ? resultado.data : null;
}
