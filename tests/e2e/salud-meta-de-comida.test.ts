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

/** Una persona con Salud: 14 días de comida a 2,050, 120 de peso bajando 0.2 kg por semana y la meta de 2,100 con 120, 270 y 60 g. */
async function persona(page: Page, prefijo: string, { datos = true, meta = true }: { datos?: boolean; meta?: boolean } = {}) {
  await registrarse(page, usuarioNuevo(prefijo));
  await page.getByRole("heading", { name: "Inicio" }).waitFor();
  const s = await accion<{ area: string; colecciones: Record<string, string> }>(page, "salud.crear_salud", { espacio: await espacioPersonal(page), motivo: "mi salud" });
  const hoy = (await accion<{ hoy: string }>(page, "salud.resumen_salud", { area: s.area, campos: ["peso"] })).hoy;
  const poner = async (clave: string, filas: object[]) => {
    for (let i = 0; i < filas.length; i += 40) await accion(page, "nucleo.crear_registros", { coleccion: s.colecciones[clave], registros: filas.slice(i, i + 40).map((d, j) => ({ datos: d, huella: `yo|${clave}|${i + j}` })), motivo: "prueba" });
  };
  if (datos) {
    await poner("comidas", Array.from({ length: 14 }, (_, i) => ({ fecha: mas(hoy, -(i + 1)), momento: "Comida", calorias: 2050 })));
    await poner("pesajes", Array.from({ length: 120 }, (_, i) => ({ fecha: mas(hoy, -(i + 1)), kilos: Math.round((80 + (0.2 / 7) * i) * 1000) / 1000, origen: "manual" })));
  }
  if (meta) await poner("metas", [["calorias", 2100], ["proteina", 120], ["carbohidratos", 270], ["grasa", 60]].map(([tipo, valor]) => ({ tipo, valor, desde: mas(hoy, -40) })));
  return { ...s, hoy };
}

const desborde = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
const ahora = (page: Page) => page.locator(".meta-de-comida .doce > .hoja").first().locator(".ahora");
const MAL_TONO = /felicit|bien hecho|excelente|peligro|riesgo|alarma|deber[ií]as|consulta a tu m[eé]dico/i;

/** La primera vez: elegir bajar 0.4 kg por semana y mínimo 1,800, en la hoja corta. */
async function elegirRitmo(page: Page) {
  await page.getByRole("button", { name: "Elegir mi ritmo" }).click();
  const hoja = page.getByRole("dialog");
  await hoja.getByRole("button", { name: "Bajar" }).waitFor();
  await hoja.getByLabel("Kilos por semana").fill("0.4");
  await hoja.getByLabel("Nunca menos de (kcal al día)").fill("1800");
  await hoja.getByRole("button", { name: "Guardar" }).click();
  await hoja.waitFor({ state: "detached" });
}

for (const [pantalla, opciones] of [["390", MOVIL], ["1280", ESCRITORIO]] as const) {
  for (const [esquema, tema] of [["light", "claro"], ["dark", "oscuro"]] as const) {
    test(`Tu meta de comida a ${pantalla} px (${tema}): elegir ritmo, la propuesta del diseño, aceptar y deshacer`, async () => {
      const contexto = await entorno.contexto({ ...opciones, colorScheme: esquema });
      const page = await contexto.newPage();
      const errores: string[] = [];
      page.on("pageerror", (e) => errores.push(e.message));
      const { area } = await persona(page, `metacom${pantalla === "390" ? "movil" : "escr"}${tema}`);

      // la entrada, desde Alimentación
      await page.goto(`/a/${area}/salud/alimentacion`);
      await page.getByRole("link", { name: "Tu meta de comida" }).click();
      await page.waitForURL(`**/a/${area}/salud/meta-de-comida`);
      await page.getByRole("heading", { name: "Tu meta de comida", level: 1 }).waitFor();

      // primera vez: sin ritmo no hay propuesta
      await page.getByText("elige el ritmo que quieres para tu peso").waitFor();
      assert.equal(await desborde(page), 0);
      if (CAPTURAS) await page.screenshot({ path: `${CAPTURAS}/meta-primera-vez-${pantalla}-${esquema}.png`, fullPage: true });
      await elegirRitmo(page);

      // la propuesta del diseño: 2,100 a 2,000, y los carbohidratos de 270 a 245
      await ahora(page).filter({ hasText: "2,000" }).waitFor();
      const hoja = page.locator(".meta-de-comida .doce > .hoja").first();
      assert.match(await hoja.innerText(), /2,100[\s\S]*2,000[\s\S]*kcal al día/);
      assert.match(await hoja.innerText(), /Bajas 0[.,]2 kg por semana y elegiste 0[.,]4\. Con 100 kcal menos al día te acercas a tu ritmo sin un cambio grande\./);
      assert.match(await hoja.innerText(), /Proteína\s+120 g\s+igual[\s\S]*Carbohidratos\s+245 g\s+antes 270 g[\s\S]*Grasas\s+60 g\s+igual/);
      const resto = await page.locator(".meta-de-comida").innerText();
      assert.match(resto, /Comiste 2,050 kcal al día en promedio\. Anotaste 14 de los últimos 14 días\./);
      assert.match(resto, /Tu peso\s+El ritmo que elegiste/);
      assert.match(resto, /Nunca menos de\s+1,800 kcal[\s\S]*Cambio máximo por semana\s+100 kcal[\s\S]*Días anotados para proponer\s+10 de 14/);
      assert.match(resto, /Es una cuenta hecha con lo que anotas, no una indicación médica\./);
      assert.doesNotMatch(resto, MAL_TONO);
      assert.equal(await page.locator(".meta-de-comida .grafica-peso").count(), 1);
      assert.equal(await desborde(page), 0);
      if (pantalla === "390") for (const b of [page.getByRole("button", { name: "Usar 2,000 desde hoy" }), page.getByRole("button", { name: "Dejar en 2,100" }), page.getByRole("button", { name: "Poner otra" }), page.getByRole("button", { name: "Cambiar", exact: true })]) assert.ok(((await b.boundingBox())?.height ?? 0) >= 43.5);
      // sin huecos entre tarjetas en escritorio: las cuatro llenan sus filas
      if (pantalla === "1280") {
        const cajas = await page.locator(".meta-de-comida .doce > .hoja").evaluateAll((l) => l.map((e) => e.getBoundingClientRect()).map((r) => ({ x: r.x, y: r.y, w: r.width, h: r.height })));
        assert.equal(cajas.length, 4);
        assert.ok(Math.abs(cajas[0]!.h - cajas[1]!.h) < 1 && Math.abs(cajas[2]!.h - cajas[3]!.h) < 1, "las tarjetas de una fila miden lo mismo");
        const huecoX = cajas[1]!.x - (cajas[0]!.x + cajas[0]!.w);
        const huecoY = cajas[2]!.y - (cajas[0]!.y + cajas[0]!.h);
        assert.ok(huecoX > 0 && Math.abs(huecoX - huecoY) < 1, `el hueco entre tarjetas es parejo: ${huecoX} y ${huecoY}`);
        assert.ok(Math.abs(cajas[1]!.x + cajas[1]!.w - (cajas[3]!.x + cajas[3]!.w)) < 1 && Math.abs(cajas[0]!.x - cajas[2]!.x) < 1);
      }
      if (CAPTURAS) await page.screenshot({ path: `${CAPTURAS}/meta-${pantalla}-${esquema}.png`, fullPage: true });

      // aceptar: queda dicho y es la meta de hoy
      await page.getByRole("button", { name: "Usar 2,000 desde hoy" }).click();
      await page.getByText("Listo: desde hoy son 2,000 kcal.").waitFor();
      assert.equal(await page.getByRole("button", { name: "Usar 2,000 desde hoy" }).count(), 0);
      if (CAPTURAS) await page.screenshot({ path: `${CAPTURAS}/meta-aceptada-${pantalla}-${esquema}.png`, fullPage: true });
      // al volver a abrirla, la decisión se muestra y no hay otra propuesta esta semana
      await page.reload();
      await page.getByText("Listo: desde hoy son 2,000 kcal.").waitFor();
      assert.equal(await page.getByRole("button", { name: "Dejar en 2,100" }).count(), 0);

      // deshacer: vuelve la propuesta
      await page.getByRole("button", { name: "Deshacer" }).click();
      await page.getByRole("button", { name: "Usar 2,000 desde hoy" }).waitFor();
      assert.match(await ahora(page).innerText(), /2,000/);
      assert.deepEqual(errores, []);
      await contexto.close();
    });
  }
}

test("Tu meta de comida: dejar igual, poner otra (respeta el mínimo), cambiar los límites y verlo en las semanas anteriores", async () => {
  const contexto = await entorno.contexto({ ...MOVIL, colorScheme: "light" });
  const page = await contexto.newPage();
  const { area } = await persona(page, "metaotra");
  await page.goto(`/a/${area}/salud/meta-de-comida`);
  await elegirRitmo(page);
  await ahora(page).filter({ hasText: "2,000" }).waitFor();

  // otra: menos que el mínimo no pasa
  await page.getByRole("button", { name: "Poner otra" }).click();
  const hoja = page.getByRole("dialog");
  await hoja.getByLabel("Calorías al día").fill("1700");
  await hoja.getByRole("button", { name: "Usar esta meta" }).click();
  await hoja.getByText("No puede ser menos que tu mínimo, 1,800 kcal.").waitFor();
  await hoja.getByLabel("Calorías al día").fill("1900");
  await hoja.getByRole("button", { name: "Usar esta meta" }).click();
  await page.getByText("Listo: desde hoy son 1,900 kcal.").waitFor();
  assert.match(await page.locator(".meta-de-comida").innerText(), /Nunca menos de\s+1,800 kcal/);

  // los límites se cambian aparte y se guardan
  await page.getByRole("button", { name: "Cambiar", exact: true }).click();
  const limites = page.getByRole("dialog");
  await limites.getByRole("button", { name: "Mantener" }).click();
  assert.equal(await limites.getByLabel("Kilos por semana").count(), 0);
  await limites.getByLabel("Nunca menos de (kcal al día)").fill("1499");
  await limites.getByRole("button", { name: "Guardar" }).click();
  await limites.getByText("Tu mínimo es un número entero de 1,500 kcal o más.").waitFor();
  await limites.getByLabel("Nunca menos de (kcal al día)").fill("1500");
  await limites.getByLabel("Cambio máximo por semana").selectOption("200");
  await limites.getByRole("button", { name: "Guardar" }).click();
  await limites.waitFor({ state: "detached" });
  await page.locator(".meta-de-comida .cuenta").getByText("Mantener", { exact: true }).waitFor();
  assert.match(await page.locator(".meta-de-comida").innerText(), /Nunca menos de\s+1,500 kcal[\s\S]*Cambio máximo por semana\s+200 kcal/);
  assert.equal(await desborde(page), 0);

  // dejar igual en otra persona
  const otro = await entorno.contexto({ ...MOVIL, colorScheme: "light" });
  const p2 = await otro.newPage();
  const b = await persona(p2, "metaigual");
  await p2.goto(`/a/${b.area}/salud/meta-de-comida`);
  await elegirRitmo(p2);
  await p2.getByRole("button", { name: "Dejar en 2,100" }).click();
  await p2.getByText("Sigues en 2,100. El ").waitFor();
  assert.match(await p2.locator(".respondido").innerText(), /vuelve a mirar\./);
  await contexto.close();
  await otro.close();
});

test("Tu meta de comida sin datos suficientes, sin meta o con lo anotado lejos de la meta: lo dice con calma y no propone", async () => {
  const contexto = await entorno.contexto({ ...MOVIL, colorScheme: "light" });
  const page = await contexto.newPage();
  const poca = await persona(page, "metapoca", { datos: false });
  await page.goto(`/a/${poca.area}/salud/meta-de-comida`);
  await elegirRitmo(page);
  await page.getByText("Todavía no hay propuesta para esta semana").waitFor();
  const t = await page.locator(".meta-de-comida").innerText();
  assert.match(t, /Comida: llevas 0 de 10 días/);
  assert.match(t, /Peso: hacen falta pesajes de 10 días o más, en 4 días distintos/);
  assert.doesNotMatch(t, MAL_TONO);
  assert.equal(await page.getByRole("button", { name: /Usar .* desde hoy/ }).count(), 0);
  if (CAPTURAS) await page.screenshot({ path: `${CAPTURAS}/meta-faltan-390.png`, fullPage: true });

  const sin = await entorno.contexto({ ...MOVIL, colorScheme: "light" });
  const p2 = await sin.newPage();
  const b = await persona(p2, "metasinmeta", { meta: false });
  await p2.goto(`/a/${b.area}/salud/meta-de-comida`);
  await p2.getByRole("button", { name: "Poner mi meta de calorías" }).waitFor();
  await p2.getByText("hace falta tu meta de calorías al día").waitFor();
  if (CAPTURAS) await p2.screenshot({ path: `${CAPTURAS}/meta-sin-meta-390.png`, fullPage: true });

  const lejos = await entorno.contexto({ ...MOVIL, colorScheme: "light" });
  const p3 = await lejos.newPage();
  const c = await persona(p3, "metalejos", { datos: false });
  await accion(p3, "nucleo.crear_registros", { coleccion: c.colecciones.comidas, registros: Array.from({ length: 14 }, (_, i) => ({ datos: { fecha: mas(c.hoy, -(i + 1)), momento: "Comida", calorias: 3200 }, huella: `lejos|${i}` })), motivo: "prueba" });
  await accion(p3, "nucleo.crear_registros", { coleccion: c.colecciones.pesajes, registros: Array.from({ length: 30 }, (_, i) => ({ datos: { fecha: mas(c.hoy, -(i + 1)), kilos: Math.round((80 + (0.2 / 7) * i) * 1000) / 1000, origen: "manual" }, huella: `lejos-p|${i}` })), motivo: "prueba" });
  await p3.goto(`/a/${c.area}/salud/meta-de-comida`);
  await elegirRitmo(p3);
  await p3.getByText("Lo que anotas y tu meta no coinciden").waitFor();
  assert.match(await p3.locator(".meta-de-comida").innerText(), /comiste 3,200 kcal al día en promedio y tu meta es de 2,100/);
  assert.equal(await p3.getByRole("button", { name: /Usar .* desde hoy/ }).count(), 0);
  if (CAPTURAS) await p3.screenshot({ path: `${CAPTURAS}/meta-no-coincide-390.png`, fullPage: true });
  await contexto.close();
  await sin.close();
  await lejos.close();
});

test("Tu meta de comida con los datos ocultos: el peso sale tapado en la gráfica y en la frase; otra cuenta no la abre", async () => {
  const contexto = await entorno.contexto({ ...MOVIL, colorScheme: "light" });
  const page = await contexto.newPage();
  const { area } = await persona(page, "metaoculto");
  await page.goto(`/a/${area}/salud/meta-de-comida`);
  await elegirRitmo(page);
  await ahora(page).filter({ hasText: "2,000" }).waitFor();
  await page.evaluate(() => localStorage.setItem("nodo.oculto", "1"));
  await page.reload();
  await ahora(page).filter({ hasText: "2,000" }).waitFor();
  await page.getByText("Tienes los datos ocultos").waitFor();
  const t = await page.locator(".meta-de-comida").innerText();
  assert.match(t, /•••••|oculto/);
  assert.doesNotMatch(t, /0[.,]2 kg|80[.,]\d|79[.,]\d/);
  assert.equal(await page.locator(".meta-de-comida .grafica-peso").count(), 0);
  assert.match(t, /2,000/);
  if (CAPTURAS) await page.screenshot({ path: `${CAPTURAS}/meta-oculto-390.png`, fullPage: true });

  const otro = await entorno.contexto(MOVIL);
  const ajena = await otro.newPage();
  await persona(ajena, "metaajena", { datos: false, meta: false });
  await ajena.goto(`/a/${area}/salud/meta-de-comida`);
  await ajena.getByText("Esta área no existe, no es de Salud o no tienes acceso a ella.").waitFor();
  await contexto.close();
  await otro.close();
});
