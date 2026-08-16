/** RONDA 2 — RF-04: votacion por puntos con limite por participante y conteo automatico. */
export interface Voto {
  objetoId: string;
  participanteId: string;
  peso: number;
}

export class UrnaVotos {
  private votos: Voto[] = [];

  constructor(private readonly limitePorParticipante: number) {}

  private puntosUsados(participanteId: string): number {
    return this.votos.filter((v) => v.participanteId === participanteId).reduce((acc, v) => acc + v.peso, 0);
  }

  /** Vota por un objeto; lanza si excede el limite de puntos del participante. Un voto repetido al mismo objeto lo reemplaza (no lo duplica). */
  votar(objetoId: string, participanteId: string, peso: number): void {
    const yaVotado = this.votos.find((v) => v.objetoId === objetoId && v.participanteId === participanteId);
    const usadosSinEsteVoto = this.puntosUsados(participanteId) - (yaVotado?.peso ?? 0);
    if (usadosSinEsteVoto + peso > this.limitePorParticipante) {
      throw new Error(`limite de ${this.limitePorParticipante} puntos excedido para el participante`);
    }
    if (yaVotado) yaVotado.peso = peso;
    else this.votos.push({ objetoId, participanteId, peso });
  }

  quitarVoto(objetoId: string, participanteId: string): void {
    this.votos = this.votos.filter((v) => !(v.objetoId === objetoId && v.participanteId === participanteId));
  }

  /** Conteo automatico: total de puntos por objeto, ordenado de mayor a menor. */
  conteo(): { objetoId: string; total: number }[] {
    const totales = new Map<string, number>();
    for (const v of this.votos) totales.set(v.objetoId, (totales.get(v.objetoId) ?? 0) + v.peso);
    return [...totales.entries()].sort((a, b) => b[1] - a[1]).map(([objetoId, total]) => ({ objetoId, total }));
  }

  puntosDisponibles(participanteId: string): number {
    return this.limitePorParticipante - this.puntosUsados(participanteId);
  }
}
