import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { chromium, type Browser } from 'playwright';
import { abrirDb } from '../../src/adapters/db.js';
import { crearServidor } from '../../src/server/index.js';

/**
 * RONDA 5: la herramienta "Votar" reemplaza al viejo boton "Votar ultimo"
 * (que siempre votaba por el ultimo objeto creado, sin importar cual
 * quisiera votar la persona). Ahora es una herramienta mas: se elige
 * "Votar" y se hace clic sobre el objeto que se quiere votar, reusando el
 * mismo hit-testing que ya usaba "Seleccionar" (`objetoEn()`).
 *
 * Se prueba con un navegador real (Chromium via Playwright) porque es
 * exactamente la clase de bug que una prueba del nucleo (`votes.test.ts`)
 * no puede ver: `votes.ts` siempre soporto votar cualquier `objetoId`, el
 * problema estaba solo en que boton de la interfaz lo llamaba.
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

describe('votar con clic sobre un objeto (navegador real)', () => {
  it('crea dos rectangulos, vota el segundo con clic, y solo el segundo recibe el voto', async () => {
    const page = await browser.newPage();
    const erroresConsola: string[] = [];
    page.on('pageerror', (err) => erroresConsola.push(String(err)));

    await page.goto(base + '/');
    await page.waitForSelector('#barra button[data-herramienta="rect"]');

    // primer rectangulo, arriba a la izquierda
    await page.click('button[data-herramienta="rect"]');
    await page.mouse.move(60, 60);
    await page.mouse.down();
    await page.mouse.move(140, 140);
    await page.mouse.up();

    // segundo rectangulo, mas abajo a la derecha, sin solaparse con el primero
    await page.click('button[data-herramienta="rect"]');
    await page.mouse.move(300, 300);
    await page.mouse.down();
    await page.mouse.move(380, 380);
    await page.mouse.up();

    // votar la herramienta "votar", clic DENTRO del segundo rectangulo
    await page.click('button[data-herramienta="votar"]');
    await page.mouse.click(340, 340);

    await page.waitForFunction(() => (document.getElementById('conteo')?.textContent ?? '').includes(':'), {
      timeout: 5000,
    });
    const texto = await page.locator('#conteo').textContent();
    expect(texto).toMatch(/: 1/);

    // clic afuera de cualquier objeto: no debería agregar un voto nuevo
    await page.mouse.click(20, 400);
    await page.waitForTimeout(200);
    const textoTrasClicVacio = await page.locator('#conteo').textContent();
    expect(textoTrasClicVacio).toBe(texto);

    expect(erroresConsola).toEqual([]);
    await page.close();
  }, 20_000);

  it('ya no existe el boton viejo "Votar último" que ignoraba cual objeto se queria votar', async () => {
    const page = await browser.newPage();
    await page.goto(base + '/');
    const botonViejo = await page.locator('#votar').count();
    expect(botonViejo).toBe(0);
    await page.close();
  });
});
