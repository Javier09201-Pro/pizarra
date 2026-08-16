import { describe, expect, it } from 'vitest';
import { reconciliar } from '../../src/core/reconcile.js';
import type { ObjetoPizarra, Operacion } from '../../src/core/objects.js';

function nota(id: string, version: number, texto: string): ObjetoPizarra {
  return { id, tipo: 'nota', props: { texto }, zIndex: 0, version, updatedBy: 'u', updatedAt: '' };
}

describe('reconciliar', () => {
  it('reaplica operaciones locales pendientes encima del snapshot del servidor', () => {
    const snapshot = new Map([['a', nota('a', 3, 'servidor')]]);
    const pendientes: Operacion[] = [{ tipo: 'upsert', objeto: nota('b', 1, 'local-nueva') }];
    const resultado = reconciliar(snapshot, pendientes);
    expect(resultado.get('a')?.props.texto).toBe('servidor');
    expect(resultado.get('b')?.props.texto).toBe('local-nueva');
  });

  it('una operacion local vieja no pisa un cambio remoto mas nuevo (sin perdida de datos remotos)', () => {
    const snapshot = new Map([['a', nota('a', 10, 'remoto-nuevo')]]);
    const pendientes: Operacion[] = [{ tipo: 'upsert', objeto: nota('a', 2, 'local-vieja') }];
    const resultado = reconciliar(snapshot, pendientes);
    expect(resultado.get('a')?.props.texto).toBe('remoto-nuevo');
  });

  it('una operacion local mas nueva que el snapshot si se aplica', () => {
    const snapshot = new Map([['a', nota('a', 1, 'viejo')]]);
    const pendientes: Operacion[] = [{ tipo: 'upsert', objeto: nota('a', 2, 'local-nueva-de-verdad') }];
    const resultado = reconciliar(snapshot, pendientes);
    expect(resultado.get('a')?.props.texto).toBe('local-nueva-de-verdad');
  });
});
