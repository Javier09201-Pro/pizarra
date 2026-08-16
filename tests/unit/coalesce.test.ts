import { describe, expect, it } from 'vitest';
import { coalescerOperaciones, loteizarParaEnvio, LIMITE_MSG_POR_SEGUNDO } from '../../src/core/coalesce.js';
import type { ObjetoPizarra, Operacion } from '../../src/core/objects.js';

function op(id: string, version: number): Operacion {
  const objeto: ObjetoPizarra = { id, tipo: 'trazo', props: {}, zIndex: 0, version, updatedBy: 'u', updatedAt: '' };
  return { tipo: 'upsert', objeto };
}

describe('coalescerOperaciones', () => {
  it('colapsa 100 movimientos del mismo objeto a una sola operacion (la ultima)', () => {
    const ops = Array.from({ length: 100 }, (_, i) => op('trazo-1', i + 1));
    const resultado = coalescerOperaciones(ops);
    expect(resultado).toHaveLength(1);
    expect(resultado[0]).toMatchObject({ objeto: { version: 100 } });
  });

  it('conserva operaciones de objetos distintos', () => {
    const ops = [op('a', 1), op('b', 1), op('a', 2)];
    const resultado = coalescerOperaciones(ops);
    expect(resultado).toHaveLength(2);
  });
});

describe('loteizarParaEnvio', () => {
  it('respeta el limite de mensajes por segundo (RF: max 30/s por participante)', () => {
    const ops = Array.from({ length: 75 }, (_, i) => op(`obj-${i}`, 1));
    const lotes = loteizarParaEnvio(ops);
    expect(lotes.length).toBe(3); // 75 / 30 = 2.5 -> 3 lotes
    for (const lote of lotes) {
      expect(lote.length).toBeLessThanOrEqual(LIMITE_MSG_POR_SEGUNDO);
    }
  });
});
