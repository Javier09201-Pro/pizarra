import { describe, expect, it } from 'vitest';
import { aplicarOperacion, aplicarOperaciones, type ObjetoPizarra, type Operacion } from '../../src/core/objects.js';

function nota(id: string, version: number, texto: string): ObjetoPizarra {
  return { id, tipo: 'nota', props: { texto }, zIndex: 0, version, updatedBy: 'u1', updatedAt: new Date().toISOString() };
}

describe('aplicarOperacion (last-write-wins por objeto)', () => {
  it('aplica un upsert nuevo', () => {
    const { estado, aplicada } = aplicarOperacion(new Map(), { tipo: 'upsert', objeto: nota('a', 1, 'hola') });
    expect(aplicada).toBe(true);
    expect(estado.get('a')?.props.texto).toBe('hola');
  });

  it('descarta una version vieja que llega despues de una mas nueva', () => {
    const base = new Map([['a', nota('a', 5, 'nuevo')]]);
    const { estado, aplicada } = aplicarOperacion(base, { tipo: 'upsert', objeto: nota('a', 3, 'viejo') });
    expect(aplicada).toBe(false);
    expect(estado.get('a')?.props.texto).toBe('nuevo');
  });

  it('acepta una version mas nueva y reemplaza el objeto completo', () => {
    const base = new Map([['a', nota('a', 1, 'v1')]]);
    const { estado, aplicada } = aplicarOperacion(base, { tipo: 'upsert', objeto: nota('a', 2, 'v2') });
    expect(aplicada).toBe(true);
    expect(estado.get('a')?.props.texto).toBe('v2');
  });

  it('un delete con version mayor elimina el objeto', () => {
    const base = new Map([['a', nota('a', 1, 'v1')]]);
    const { estado, aplicada } = aplicarOperacion(base, { tipo: 'delete', id: 'a', version: 2 });
    expect(aplicada).toBe(true);
    expect(estado.has('a')).toBe(false);
  });

  it('no afecta el mapa original (inmutable)', () => {
    const base = new Map([['a', nota('a', 1, 'v1')]]);
    aplicarOperacion(base, { tipo: 'upsert', objeto: nota('a', 2, 'v2') });
    expect(base.get('a')?.version).toBe(1);
  });
});

describe('aplicarOperaciones', () => {
  it('procesa una secuencia respetando el orden y LWW', () => {
    const ops: Operacion[] = [
      { tipo: 'upsert', objeto: nota('a', 1, 'v1') },
      { tipo: 'upsert', objeto: nota('a', 2, 'v2') },
      { tipo: 'upsert', objeto: nota('a', 2, 'ignorada') }, // misma version, no gana
    ];
    const estado = aplicarOperaciones(new Map(), ops);
    expect(estado.get('a')?.props.texto).toBe('v2');
  });
});
