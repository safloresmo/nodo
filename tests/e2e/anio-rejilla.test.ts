import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { type Entorno, levantar, registrarse, usuarioNuevo } from "./entorno.ts";

// La rejilla de «Tu año» con de 1 a 9 láminas de área (la respuesta se inventa): a 1280 y a 1840 ninguna fila queda a medias.
let entorno: Entorno;
before(async () => { entorno = await levantar(); });
after(() => entorno?.parar());

const MODULOS = ["finanzas", "salud", "casa", "trabajo", "proyectos", "deseados", "auto", "finanzas", "salud"];
const DIBUJOS = [
  { tipo: "casita", cuartos: [{ nombre: "Cocina", n: 12 }, { nombre: "Baño", n: 5 }, { nombre: "Sala", n: 3 }] },
  { tipo: "bolsas", meses: [0, 0, 1, 3, 2, 0, 6, 1, 0, 2, 4, 9] },
  { tipo: "banderas", items: [{ nombre: "Podcast del barrio", mes: 6 }, { nombre: "App de recetas", mes: 11 }] },
  { tipo: "tiras", meses: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12], dinero: false },
  { tipo: "camino", meses: [0, 0, 5, 10, 15, 20, 10, 0, 5, 5, 5, 5] },
  { tipo: "checador", meses: [0, 0, 0, 40, 82, 60, 0, 12, 9, 30, 55, 20] },
];
const lamina = (i: number) => ({
  area: `00000000-0000-4000-8000-00000000000${i}`,
  nombre: `Área ${i + 1}`,
  modulo: MODULOS[i]!,
  titulo: `Lámina ${i + 1}`,
  registros: 10 + i,
  frase: `Una frase de la lámina ${i + 1}.`,
  dibujo: DIBUJOS[i % DIBUJOS.length]!,
  meses: Array(12).fill(1),
  desde: i % 3,
  enlace: "/",
});

test("Tu año: con 1 a 9 láminas de área la rejilla de escritorio no deja huecos y a 390 nada se sale", async () => {
  const ctx = await entorno.contexto({ viewport: { width: 1280, height: 900 } });
  const page = await ctx.newPage();
  await registrarse(page, usuarioNuevo("rejilla"));
  await page.getByRole("heading", { name: "Inicio" }).waitFor();
  let n = 1;
  await page.route("**/api/v1/acciones/nucleo.anio", (r) => r.fulfill({ json: { anio: 2026, registros: 200, pocas: false, anterior: false, laminas: Array.from({ length: n }, (_, i) => lamina(i)) } }));
  for (n = 1; n <= 9; n++) {
    for (const ancho of [1280, 1840]) {
      await page.setViewportSize({ width: ancho, height: 900 });
      await page.goto("/anio");
      await page.locator("section.anio-lamina").first().waitFor();
      await page.waitForTimeout(400);
      const cajas = await page.locator(".anio-laminas > section").evaluateAll((e) => e.map((x) => { const r = x.getBoundingClientRect(); return { y: Math.round(r.y), w: r.width }; }));
      const contenedor = await page.locator(".anio-laminas").evaluate((e) => e.getBoundingClientRect().width);
      const filas = new Map<number, number>();
      for (const c of cajas) filas.set(c.y, (filas.get(c.y) ?? 0) + c.w);
      for (const [y, suma] of filas) assert.ok(suma > contenedor - 30, `${n} láminas a ${ancho}: la fila de y=${y} mide ${Math.round(suma)} de ${Math.round(contenedor)}`);
      assert.equal(cajas.length, n + 2);
    }
    if (n === 6 && process.env.CAPTURAS) {
      await page.setViewportSize({ width: 1280, height: 900 });
      await page.goto("/anio");
      await page.locator("section.anio-lamina").first().waitFor();
      await page.waitForTimeout(450);
      await page.screenshot({ path: `${process.env.CAPTURAS}/anio-variado-1280.png`, fullPage: true });
    }
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/anio");
    await page.locator("section.anio-lamina").first().waitFor();
    const ancho = await page.evaluate(() => ({ contenido: document.documentElement.scrollWidth, ventana: innerWidth }));
    assert.ok(ancho.contenido <= ancho.ventana, `${n} láminas a 390: desbordamiento ${ancho.contenido} > ${ancho.ventana}`);
  }
});
