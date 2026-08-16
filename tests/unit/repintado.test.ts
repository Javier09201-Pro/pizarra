import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { chromium, type Browser } from 'playwright';
import { abrirDb } from '../../src/adapters/db.js';
import { crearServidor } from '../../src/server/index.js';

/**
 * RONDA 6 — optimizacion: `dibujar()` coalesce varios pedidos de repintado
 * dentro del mismo frame en uno solo (via requestAnimationFrame), en vez de
 * repintar el canvas completo de forma sincrona en cada uno de los ~14
 * puntos de la app que lo piden. Probado con Chromium real: dispara muchos
 * cambios de estado seguidos (sin esperar frame a frame) y verifica que
 * solo se ejecuto UN repintado real por frame, no uno por cambio — y que
 * el resultado visual final sigue siendo correcto (no se pierde ningun
 * cambio, solo se coalescen los repintados intermedios).
 */
let db: ReturnType<typeof abrirDb>;
let servidor: ReturnType<typeof crearServidor>;
let base: string;
let browser: Browser;

beforeAll(async () => {
  db = abrirDb(':memory:');
  servidor = crearServidor(db);
  await new Promise<void>((resolve) => servidor.httpServer.listen(0, resolve));
  const address = servidor.httpServer.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  base = `http://127.0.0.1:${port}`;
  browser = await chromium.launch();
}, 20_000);

afterAll(async () => {
  await browser?.close();
  servidor.close();
  servidor.wss.close();
  await new Promise<void>((resolve) => servidor.httpServer.close(() => resolve()));
  db.close();
});

describe('coalescencia de repintados via requestAnimationFrame (RONDA 6)', () => {
  it('varias llamadas a dibujar() en el mismo tick producen un solo repintado real', async () => {
    const page = await browser.newPage();
    await page.goto(base + '/');
    await page.waitForSelector('#barra button[data-herramienta="rect"]');

    // Espera a que el primer repintado (el del arranque de la app) ya haya ocurrido,
    // para no contarlo como parte de la rafaga que se dispara a continuacion.
    await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(resolve)));
    const antes = await page.evaluate(() => (window as any).__contadorRepintados);

    // Dispara 20 llamadas a dibujar() de forma sincrona, SIN ceder el hilo entre una y otra
    // (sin await entre medio): exactamente el escenario de varios pointermove seguidos
    // durante un arrastre, o varios cambios de estado que dependen unos de otros.
    await page.evaluate(() => {
      for (let i = 0; i < 20; i++) {
        (window as any).dibujarParaTest();
      }
    });

    await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(resolve)));
    const despues = await page.evaluate(() => (window as any).__contadorRepintados);

    expect(despues - antes).toBe(1); // 20 pedidos, 1 solo repintado real
    await page.close();
  }, 20_000);

  it('el resultado visual final sigue siendo correcto tras coalescer: dibujar dos rectangulos los deja ambos visibles', async () => {
    const page = await browser.newPage();
    const erroresConsola: string[] = [];
    page.on('pageerror', (err) => erroresConsola.push(String(err)));

    await page.goto(base + '/');
    await page.waitForSelector('#barra button[data-herramienta="rect"]');

    await page.click('button[data-herramienta="rect"]');
    await page.mouse.move(60, 60);
    await page.mouse.down();
    await page.mouse.move(140, 140);
    await page.mouse.up();

    await page.click('button[data-herramienta="rect"]');
    await page.mouse.move(300, 300);
    await page.mouse.down();
    await page.mouse.move(380, 380);
    await page.mouse.up();

    // Da tiempo a que el ultimo repintado coalescido (proximo frame) se ejecute.
    await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(resolve)));

    // Verifica el estado real de objetos (no solo pixeles): ambos rectangulos existen.
    const cantidadObjetos = await page.evaluate(() => (window as any).__cantidadObjetosParaTest());
    expect(cantidadObjetos).toBe(2);
    expect(erroresConsola).toEqual([]);
    await page.close();
  }, 20_000);
});
