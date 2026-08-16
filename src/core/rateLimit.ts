/**
 * Limitador de tasa de ventana deslizante, en memoria, por clave (IP o
 * socket). SEGURIDAD.md #3 — reparación: sin esto, no había ningún límite
 * ni en la creación de salas, ni en el handshake de WebSocket, ni en los
 * mensajes por segundo que un socket podía enviar (el throttling de
 * `client.js` es solo del lado del cliente — un atacante que hable el
 * protocolo directamente lo ignora). Mismo patrón que `LimitadorTasa` de
 * 19-velo/16-turno/03-mirador, sin dependencias del dominio.
 */
export class LimitadorTasa {
  private readonly intentos = new Map<string, number[]>();

  constructor(
    private readonly maximo: number,
    private readonly ventanaMs: number,
  ) {}

  /** `true` si la clave todavía tiene cupo dentro de la ventana; registra el intento. */
  intentar(clave: string, ahoraMs: number = Date.now()): boolean {
    const historial = (this.intentos.get(clave) ?? []).filter((t) => ahoraMs - t < this.ventanaMs);
    if (historial.length >= this.maximo) {
      this.intentos.set(clave, historial);
      return false;
    }
    historial.push(ahoraMs);
    this.intentos.set(clave, historial);
    return true;
  }

  restantes(clave: string, ahoraMs: number = Date.now()): number {
    const historial = (this.intentos.get(clave) ?? []).filter((t) => ahoraMs - t < this.ventanaMs);
    return Math.max(0, this.maximo - historial.length);
  }

  /** Libera la clave (usado al cerrar un socket, para no acumular memoria indefinidamente). */
  olvidar(clave: string): void {
    this.intentos.delete(clave);
  }
}
