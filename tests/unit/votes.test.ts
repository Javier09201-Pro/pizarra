import { describe, expect, it } from 'vitest';
import { UrnaVotos } from '../../src/core/votes.js';

describe('UrnaVotos (RONDA 2, RF-04)', () => {
  it('cuenta votos por objeto, ordenado de mayor a menor', () => {
    const urna = new UrnaVotos(5);
    urna.votar('a', 'p1', 3);
    urna.votar('b', 'p1', 2);
    urna.votar('a', 'p2', 1);
    expect(urna.conteo()).toEqual([{ objetoId: 'a', total: 4 }, { objetoId: 'b', total: 2 }]);
  });

  it('rechaza un voto que excede el limite de puntos del participante', () => {
    const urna = new UrnaVotos(5);
    urna.votar('a', 'p1', 3);
    expect(() => urna.votar('b', 'p1', 3)).toThrow(/limite/);
  });

  it('revotar el mismo objeto reemplaza el peso, no lo suma', () => {
    const urna = new UrnaVotos(5);
    urna.votar('a', 'p1', 2);
    urna.votar('a', 'p1', 4);
    expect(urna.conteo()).toEqual([{ objetoId: 'a', total: 4 }]);
  });

  it('quitarVoto libera los puntos usados', () => {
    const urna = new UrnaVotos(5);
    urna.votar('a', 'p1', 5);
    expect(urna.puntosDisponibles('p1')).toBe(0);
    urna.quitarVoto('a', 'p1');
    expect(urna.puntosDisponibles('p1')).toBe(5);
  });

  it('cada participante tiene su propio limite independiente', () => {
    const urna = new UrnaVotos(3);
    urna.votar('a', 'p1', 3);
    urna.votar('a', 'p2', 3); // otro participante, mismo objeto: no deberia chocar con el limite de p1
    expect(urna.conteo()).toEqual([{ objetoId: 'a', total: 6 }]);
  });
});
