/** RONDA 2 — RF-05: temporizador de retrospectiva visible para toda la sala. */
export interface EstadoTemporizador {
  iniciadoEnMs: number;
  duracionSeg: number;
  pausadoEnMs?: number;
}

export function iniciarTemporizador(duracionSeg: number, ahoraMs: number = Date.now()): EstadoTemporizador {
  return { iniciadoEnMs: ahoraMs, duracionSeg };
}

export function pausarTemporizador(estado: EstadoTemporizador, ahoraMs: number = Date.now()): EstadoTemporizador {
  if (estado.pausadoEnMs) return estado; // ya pausado, no acumula pausas
  return { ...estado, pausadoEnMs: ahoraMs };
}

export function reanudarTemporizador(estado: EstadoTemporizador, ahoraMs: number = Date.now()): EstadoTemporizador {
  if (!estado.pausadoEnMs) return estado;
  const pausaDuroMs = ahoraMs - estado.pausadoEnMs;
  return { iniciadoEnMs: estado.iniciadoEnMs + pausaDuroMs, duracionSeg: estado.duracionSeg };
}

/** Segundos restantes, nunca negativo. Si esta pausado, se congela en el valor de la pausa. */
export function segundosRestantes(estado: EstadoTemporizador, ahoraMs: number = Date.now()): number {
  const referenciaMs = estado.pausadoEnMs ?? ahoraMs;
  const transcurridoSeg = (referenciaMs - estado.iniciadoEnMs) / 1000;
  return Math.max(0, Math.round(estado.duracionSeg - transcurridoSeg));
}

export function terminado(estado: EstadoTemporizador, ahoraMs: number = Date.now()): boolean {
  return segundosRestantes(estado, ahoraMs) === 0;
}
