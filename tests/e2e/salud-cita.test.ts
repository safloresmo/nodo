import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Page } from "playwright-core";
import { type Entorno, accion, espacioPersonal, levantar, registrarse, usuarioNuevo } from "./entorno.ts";

let entorno: Entorno;
before(async () => {
  entorno = await levantar();
});
after(() => entorno?.parar());

const CAPTURAS = process.env.CAPTURAS;
const MOVIL = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } as const;
const ESCRITORIO = { viewport: { width: 1280, height: 900 } } as const;
const mas = (f: string, n: number) => new Date(Date.parse(`${f}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

/** Una persona con Salud y lo anotado a su manera: tres pesajes en 90 días (uno más viejo), entrenos, un hábito, sueño, pulso y dos citas. */
async function persona(page: Page, prefijo: string, conDatos = true) {
  const usuario = usuarioNuevo(prefijo);
  await registrarse(page, usuario);
  await page.getByRole("heading", { name: "Inicio" }).waitFor();
  const s = await accion<{ area: string; colecciones: Record<string, string> }>(page, "salud.crear_salud", { espacio: await espacioPersonal(page), motivo: "mi salud" });
  const hoy = (await accion<{ hoy: string }>(page, "salud.resumen_salud", { area: s.area, campos: ["peso"] })).hoy;
  if (conDatos) {
    const poner = (clave: string, filas: object[]) => accion(page, "nucleo.crear_registros", { coleccion: s.colecciones[clave], registros: filas.map((d, i) => ({ datos: d, huella: `yo|${clave}|${i}` })), motivo: "prueba" });
    await poner("pesajes", [-120, -80, -40, -2].map((n, i) => ({ fecha: mas(hoy, n), kilos: [85, 82, 80.5, 79.5][i], origen: "manual" })));
    await poner("entrenos", [-30, -29, -10, -9].map((n) => ({ fecha: mas(hoy, n), actividad: "Pierna", tipo: "Fuerza", origen: "manual" })));
    await poner("habitos", [-5, -4, -3, -2].map((n, i) => ({ dia: mas(hoy, n), agua: i < 3 })));
    await poner("metricas", [-3, -2].map((n, i) => ({ fecha: mas(hoy, n), sueno_min: [420, 480][i], pulso_reposo: [58, 64][i], origen: "manual" })));
    await poner("agenda", [{ fecha: mas(hoy, -20), que: "Revisión de rutina", tipo: "Cita médica", hecho: true }, { fecha: mas(hoy, 10), que: "Cardiólogo", tipo: "Cita médica", hecho: false }]);
  }
  return { ...s, hoy, usuario };
}

const seccion = (page: Page, titulo: string) => page.locator("section.sal-seccion", { has: page.getByRole("heading", { name: titulo, exact: true }) });
const desborde = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - innerWidth);

for (const [pantalla, opciones] of [["390", MOVIL], ["1280", ESCRITORIO]] as const) {
  for (const [esquema, tema] of [["light", "claro"], ["dark", "oscuro"]] as const) {
    test(`Resumen para tu cita a ${pantalla} px (${tema}): lo anotado, los periodos y la impresión`, async () => {
      const contexto = await entorno.contexto({ ...opciones, colorScheme: esquema });
      const page = await contexto.newPage();
      const errores: string[] = [];
      page.on("pageerror", (e) => errores.push(e.message));
      const { area, usuario } = await persona(page, `cita${pantalla === "390" ? "movil" : "escr"}${tema}`);
      await page.addInitScript(() => {
        (window as any).imprimio = 0;
        window.print = () => void ((window as any).imprimio += 1);
      });

      // la entrada está junto a la agenda
      await page.goto(`/a/${area}/salud/agenda`);
      await page.getByRole("link", { name: "Resumen para tu cita" }).waitFor();
      assert.equal(await desborde(page), 0);
      if (CAPTURAS) await page.screenshot({ path: `${CAPTURAS}/cita-entrada-${pantalla}-${esquema}.png` });
      await page.getByRole("link", { name: "Resumen para tu cita" }).click();
      await page.waitForURL(`**/a/${area}/resumen-cita`);
      await page.getByRole("heading", { name: "Resumen para tu cita", level: 1 }).waitFor();

      // 90 días por omisión: los tres pesajes de dentro (el de hace 120 días no cuenta)
      const peso = seccion(page, "Peso");
      await peso.getByText("3 registros").waitFor();
      assert.match(await peso.innerText(), /82[.,]0[\s\S]*79[.,]5[\s\S]*−2[.,]5/);
      await peso.locator(".plano").waitFor();
      await seccion(page, "Entrenamientos").getByText("4", { exact: true }).first().waitFor();
      const habitos = seccion(page, "Hábitos");
      await habitos.getByText("3 de 6 días").waitFor();
      await habitos.getByText("4 registros").waitFor();
      const medidas = await seccion(page, "Medidas").innerText();
      assert.match(medidas, /Sueño por noche\s+Promedio 7[.,]5 · mínimo 7 · máximo 8 h\s+2 registros/);
      assert.match(medidas, /Pulso en reposo\s+Promedio 61 · mínimo 58 · máximo 64/);
      const citas = await seccion(page, "Citas").innerText();
      assert.match(citas, /Próxima: Cardiólogo/);
      assert.match(citas, /Revisión de rutina/);
      await page.getByText("Son datos anotados por la persona, no una valoración médica.").waitFor();
      const texto = await page.locator(".rc-pagina").innerText();
      assert.doesNotMatch(texto, /normal|diagn|riesgo|recomend|deberías/i);
      assert.equal(await desborde(page), 0);
      if (pantalla === "390") {
        for (const b of [page.getByRole("button", { name: "Imprimir o guardar en PDF" }), page.getByRole("button", { name: "30 días" })]) assert.ok(((await b.boundingBox())?.height ?? 0) >= 43.5);
      }
      if (CAPTURAS) await page.screenshot({ path: `${CAPTURAS}/cita-${pantalla}-${esquema}.png`, fullPage: true });

      // 30 días: un solo pesaje, sin gráfica ni cambio, y el periodo queda en la dirección
      await page.getByRole("button", { name: "30 días" }).click();
      await page.waitForURL("**?dias=30");
      await peso.getByText("1 registro", { exact: true }).waitFor();
      assert.equal(await peso.locator(".plano").count(), 0);
      assert.doesNotMatch(await peso.innerText(), /Cambio/);
      // hace 30 días queda fuera del periodo de 30
      await seccion(page, "Entrenamientos").getByText("3", { exact: true }).first().waitFor();
      await page.goto(`/a/${area}/resumen-cita?dias=180`);
      await seccion(page, "Peso").getByText("4 registros").waitFor();

      // el botón imprime
      await page.getByRole("button", { name: "Imprimir o guardar en PDF" }).click();
      assert.equal(await page.evaluate(() => (window as any).imprimio), 1);

      // en impresión: sin menú, barra ni botones; fondo blanco; sin el nombre de usuario; con la fecha y el periodo
      await page.emulateMedia({ media: "print" });
      const visible = (css: string) => page.locator(css).first().isVisible();
      assert.equal(await visible(".barra-superior"), false);
      assert.equal(await visible(".abajo"), false);
      assert.equal(await visible(".rc-controles"), false);
      assert.equal(await visible(".atras"), false);
      const colores = await page.evaluate(() => [getComputedStyle(document.body).backgroundColor, getComputedStyle(document.querySelector(".rc-pagina .sal-seccion")!).backgroundColor, getComputedStyle(document.querySelector(".rc-pagina h1")!).color]);
      assert.deepEqual(colores, ["rgb(255, 255, 255)", "rgb(255, 255, 255)", "rgb(0, 0, 0)"]);
      const impreso = await page.locator("body").innerText();
      assert.ok(!impreso.includes(usuario), "el nombre de usuario no se imprime");
      assert.match(impreso, /Resumen para tu cita/);
      assert.match(impreso, /Del .* al .* \(180 días\)\. Hoy es /);
      assert.doesNotMatch(impreso, /Imprimir o guardar|Saltar al contenido/);
      if (CAPTURAS) await page.screenshot({ path: `${CAPTURAS}/cita-impresion-${pantalla}-${esquema}.png`, fullPage: true });
      assert.deepEqual(errores, []);
      await contexto.close();
    });
  }
}

test("Resumen para tu cita con los datos ocultos: el peso sale tapado y lo dice, también al imprimir", async () => {
  const contexto = await entorno.contexto({ ...MOVIL, colorScheme: "light" });
  const page = await contexto.newPage();
  const { area } = await persona(page, "citaoculto");
  await page.addInitScript(() => localStorage.setItem("nodo.oculto", "1"));
  await page.goto(`/a/${area}/resumen-cita`);
  await page.getByText("Tienes los datos ocultos", { exact: false }).waitFor();
  const peso = seccion(page, "Peso");
  await peso.getByText("3 registros").waitFor();
  const t = await peso.innerText();
  assert.doesNotMatch(t, /82[.,]0|79[.,]5|2[.,]5/);
  assert.match(t, /•••••/);
  assert.equal(await peso.locator(".plano").count(), 0);
  await page.emulateMedia({ media: "print" });
  assert.doesNotMatch(await page.locator("body").innerText(), /82[.,]0|79[.,]5/);
  if (CAPTURAS) await page.screenshot({ path: `${CAPTURAS}/cita-oculto-390.png`, fullPage: true });
  await contexto.close();
});

test("Resumen para tu cita sin nada anotado lo dice; otra cuenta no lo abre", async () => {
  const contexto = await entorno.contexto({ ...MOVIL, colorScheme: "light" });
  const page = await contexto.newPage();
  const { area } = await persona(page, "citavacia", false);
  await page.goto(`/a/${area}/resumen-cita`);
  await page.getByText("Nada anotado en este periodo").waitFor();
  await page.getByText("Son datos anotados por la persona, no una valoración médica.").waitFor();
  assert.equal(await page.locator("section.sal-seccion").count(), 0);
  if (CAPTURAS) await page.screenshot({ path: `${CAPTURAS}/cita-vacia-390.png`, fullPage: true });

  const otro = await entorno.contexto(MOVIL);
  const ajena = await otro.newPage();
  await persona(ajena, "citaajena", false);
  await ajena.goto(`/a/${area}/resumen-cita`);
  await ajena.getByText("Esta área no existe, no es de Salud o no tienes acceso a ella.").waitFor();
  await contexto.close();
  await otro.close();
});
