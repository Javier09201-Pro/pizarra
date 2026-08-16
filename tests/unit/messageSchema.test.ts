import { describe, expect, it } from 'vitest';
import { validarMensaje } from '../../src/core/messageSchema.js';

/**
 * SEGURIDAD.md #1 — antes cualquier objeto JSON con forma parecida a un
 * MensajeEntrante se aceptaba (solo una aserción de tipo de TypeScript, sin
 * chequeo real). Estos tests prueban el esquema de validacion en aislamiento:
 * mensajes legitimos pasan, mensajes abusivos (textos gigantes, lotes
 * gigantes, canales desconocidos, formas invalidas) se rechazan.
 */
describe('validarMensaje', () => {
  it('acepta un mensaje "op" legitimo', () => {
    const msg = {
      canal: 'op',
      payload: {
        tipo: 'upsert',
        objeto: { id: 'o1', tipo: 'nota', props: { texto: 'hola' }, zIndex: 0, version: 1, updatedBy: 'a', updatedAt: new Date().toISOString() },
      },
    };
    expect(validarMensaje(msg)).not.toBeNull();
  });

  it('rechaza un "op" cuyo props.texto excede el limite (antes: se aceptaba y reenviaba sin limite)', () => {
    const textoGigante = 'A'.repeat(6_000); // > MAX_TEXTO (5000)
    const msg = {
      canal: 'op',
      payload: {
        tipo: 'upsert',
        objeto: { id: 'o1', tipo: 'nota', props: { texto: textoGigante }, zIndex: 0, version: 1, updatedBy: 'a', updatedAt: new Date().toISOString() },
      },
    };
    expect(validarMensaje(msg)).toBeNull();
  });

  it('acepta un props.texto justo en el limite y rechaza uno un caracter mas alla', () => {
    const base = (n: number) => ({
      canal: 'op' as const,
      payload: {
        tipo: 'upsert' as const,
        objeto: { id: 'o1', tipo: 'nota' as const, props: { texto: 'A'.repeat(n) }, zIndex: 0, version: 1, updatedBy: 'a', updatedAt: new Date().toISOString() },
      },
    });
    expect(validarMensaje(base(5_000))).not.toBeNull();
    expect(validarMensaje(base(5_001))).toBeNull();
  });

  it('rechaza un op-lote con mas de 200 operaciones', () => {
    const objetoBase = { tipo: 'rect', props: { x: 0, y: 0 }, zIndex: 0, updatedBy: 'a', updatedAt: new Date().toISOString() };
    const lote = Array.from({ length: 201 }, (_, i) => ({ tipo: 'upsert', objeto: { ...objetoBase, id: `o${i}`, version: i + 1 } }));
    expect(validarMensaje({ canal: 'op-lote', payload: lote })).toBeNull();
  });

  it('acepta un op-lote de exactamente 200 operaciones', () => {
    const objetoBase = { tipo: 'rect', props: { x: 0, y: 0 }, zIndex: 0, updatedBy: 'a', updatedAt: new Date().toISOString() };
    const lote = Array.from({ length: 200 }, (_, i) => ({ tipo: 'upsert', objeto: { ...objetoBase, id: `o${i}`, version: i + 1 } }));
    expect(validarMensaje({ canal: 'op-lote', payload: lote })).not.toBeNull();
  });

  it('rechaza un canal desconocido', () => {
    expect(validarMensaje({ canal: 'ejecutar-comando', payload: { cmd: 'rm -rf /' } })).toBeNull();
  });

  it('rechaza mensajes con forma invalida (no objeto, arreglo suelto, null)', () => {
    expect(validarMensaje('texto plano')).toBeNull();
    expect(validarMensaje(null)).toBeNull();
    expect(validarMensaje([1, 2, 3])).toBeNull();
    expect(validarMensaje({})).toBeNull();
  });

  it('acepta cursor, presence, voto y timer-* legitimos', () => {
    expect(validarMensaje({ canal: 'cursor', payload: { participante: 'p1', x: 1, y: 2 } })).not.toBeNull();
    expect(validarMensaje({ canal: 'presence', payload: { participante: 'p1', nombre: 'Ana', color: '#111', accion: 'join' } })).not.toBeNull();
    expect(validarMensaje({ canal: 'voto', payload: { objetoId: 'o1', participanteId: 'p1', peso: 1 } })).not.toBeNull();
    expect(validarMensaje({ canal: 'timer-start', payload: { duracionSeg: 300 } })).not.toBeNull();
    expect(validarMensaje({ canal: 'timer-pausar', payload: {} })).not.toBeNull();
  });

  it('rechaza un trazo (puntos) con mas del limite permitido', () => {
    const puntosGigante = Array.from({ length: 5_000 }, (_, i) => i); // > 4000
    const msg = {
      canal: 'op',
      payload: {
        tipo: 'upsert',
        objeto: { id: 'o1', tipo: 'trazo', props: { puntos: puntosGigante }, zIndex: 0, version: 1, updatedBy: 'a', updatedAt: new Date().toISOString() },
      },
    };
    expect(validarMensaje(msg)).toBeNull();
  });
});
