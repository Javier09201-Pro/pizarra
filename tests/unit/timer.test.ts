import { describe, expect, it } from 'vitest';
import { iniciarTemporizador, pausarTemporizador, reanudarTemporizador, segundosRestantes, terminado } from '../../src/core/timer.js';

describe('temporizador (RONDA 2, RF-05)', () => {
  it('cuenta regresiva desde la duracion inicial', () => {
    const t0 = 1_000_000;
    const estado = iniciarTemporizador(600, t0);
    expect(segundosRestantes(estado, t0 + 100_000)).toBe(500);
  });

  it('nunca baja de 0', () => {
    const t0 = 1_000_000;
    const estado = iniciarTemporizador(60, t0);
    expect(segundosRestantes(estado, t0 + 200_000)).toBe(0);
    expect(terminado(estado, t0 + 200_000)).toBe(true);
  });

  it('pausar congela el tiempo restante', () => {
    const t0 = 1_000_000;
    let estado = iniciarTemporizador(600, t0);
    estado = pausarTemporizador(estado, t0 + 100_000); // quedan 500s
    expect(segundosRestantes(estado, t0 + 500_000)).toBe(500); // sigue en 500 aunque pase mas tiempo
  });

  it('reanudar despues de pausar continua desde donde quedo, sin perder el tiempo transcurrido en pausa', () => {
    const t0 = 1_000_000;
    let estado = iniciarTemporizador(600, t0);
    estado = pausarTemporizador(estado, t0 + 100_000); // quedan 500s
    estado = reanudarTemporizador(estado, t0 + 300_000); // 200s de pausa
    expect(segundosRestantes(estado, t0 + 300_000)).toBe(500); // justo al reanudar, siguen 500s
    expect(segundosRestantes(estado, t0 + 350_000)).toBe(450); // 50s despues de reanudar
  });
});
