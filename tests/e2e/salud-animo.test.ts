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
const NIVELES = [4, 3, 5, 4, 4, 3, 4, 2, 3, 4, 5, 4, 3, 2, 4, 5, 4, 3, 1, 4, 3, 5, 4, 3, 2, 4, 4, 3, 5, 4];
const NOTA = "Dormí mal y me dolió la cabeza";

const sumar = (fecha: string, n: number) => new Date(Date.parse(`${fecha}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const desborde = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - innerWidth);

async function persona(page: Page, prefijo: string, datos: boolean) {
  await registrarse(page, usuarioNuevo(prefijo));
  await page.getByRole("heading", { name: "Inicio" }).waitFor();
  const s = await accion<{ area: string; colecciones: Record<string, string> }>(page, "salud.crear_salud", { espacio: await espacioPersonal(page), motivo: "mi salud" });
  const hoy = (await accion<{ hoy: string }>(page, "salud.ver_animo", { area: s.area })).hoy;
  if (datos) {
    const sint: Record<string, string> = {};
    for (const nombre of ["Dolor de cabeza", "Cansancio", "Dolor de espalda"]) sint[nombre] = (await accion<{ sintoma: string }>(page, "salud.elegir_sintoma", { area: s.area, nombre, motivo: "prueba" })).sintoma;
    for (let i = 0; i < 30; i++) {
      const fecha = sumar(hoy, i - 29);
      const k = 29 - i;
      await accion(page, "salud.anotar_animo", { area: s.area, fecha, animo: NIVELES[i], ...(i === 29 ? { nota: NOTA } : {}), motivo: "prueba" });
      const cabeza = k % 3 === 0 ? 1 + (k % 3) + (k % 2) : k % 7 === 1 ? 1 : 0;
      await accion(page, "salud.anotar_sintomas", { area: s.area, fecha, sintomas: [{ sintoma: sint["Dolor de cabeza"], fuerza: Math.min(3, cabeza) }, { sintoma: sint.Cansancio, fuerza: k % 5 === 0 ? 2 : k % 4 === 0 ? 1 : 0 }, { sintoma: sint["Dolor de espalda"], fuerza: k % 10 === 0 ? 1 : 0 }], motivo: "prueba" });
      await accion(page, "nucleo.crear_registro", { coleccion: s.colecciones.metricas, datos: { fecha, sueno_min: k % 3 === 0 ? 330 : 450, origen: "manual" }, motivo: "prueba" });
    }
  }
  return { ...s, hoy };
}

for (const [pantalla, opciones] of [["390", MOVIL], ["1280", ESCRITORIO]] as const) {
  for (const [esquema, tema] of [["light", "claro"], ["dark", "oscuro"]] as const) {
    test(`Cómo te sientes a ${pantalla} px (${tema}): anotar, síntomas, mes, coincidencias y resumen`, async () => {
      const contexto = await entorno.contexto({ ...opciones, colorScheme: esquema });
      const page = await contexto.newPage();
      const errores: string[] = [];
      page.on("pageerror", (e) => errores.push(e.message));
      const { area } = await persona(page, `animo${pantalla === "390" ? "movil" : "escr"}${tema}`, true);

      // la entrada está en Hoy de Salud
      await page.goto(`/a/${area}/salud/hoy`);
      await page.getByRole("link", { name: /Cómo te sientes/ }).click();
      await page.waitForURL(`**/a/${area}/salud/animo`);
      await page.getByRole("heading", { name: "Cómo te sientes", level: 1 }).waitFor();
      // la línea de apoyo siempre está a la vista, con su número
      await page.getByText(/Línea de la Vida atiende gratis las 24 horas/).waitFor();
      assert.equal(await page.getByRole("link", { name: "800 911 2000" }).getAttribute("href"), "tel:8009112000");

      // hoy está anotado «Bien» con su nota; cada sol tiene su nombre y la elegida está marcada
      const escala = page.getByRole("group", { name: "Cómo te sientes hoy" });
      assert.equal(await escala.getByRole("button", { pressed: true }).innerText(), "Bien");
      assert.equal(await page.getByLabel("Una nota, si quieres").inputValue(), NOTA);
      await escala.getByRole("button", { name: "Muy bien" }).click();
      await escala.getByRole("button", { name: "Muy bien", pressed: true }).waitFor();
      await page.getByRole("heading", { name: "Muy bien", level: undefined }).first().waitFor().catch(() => undefined);

      // un síntoma: tocar la fuerza la marca
      const cabeza = page.getByRole("group", { name: "Dolor de cabeza", exact: true }).first();
      await cabeza.getByRole("button", { name: "Fuerte" }).click();
      await cabeza.getByRole("button", { name: "Fuerte", pressed: true }).waitFor();

      // el mes: un sol por día anotado, cada uno con su nombre, y la tabla accesible
      const mes = page.getByRole("group", { name: /Ánimo de 30 días/ });
      await mes.waitFor();
      assert.equal(await mes.getByRole("img").count(), 30);
      await page.getByText("Ver el mes como tabla").click();
      assert.equal(await page.locator(".mes-tabla tbody tr").count(), 30);
      await page.getByRole("columnheader", { name: "Dolor de cabeza" }).waitFor();
      await page.getByText("Ver el mes como tabla").click();

      // lo que coincide: cuentas con los dos lados, sin causas
      await page.getByRole("heading", { name: "Lo que coincide" }).waitFor();
      const tarjeta = page.locator(".coincide").filter({ has: page.getByRole("heading", { name: "Dolor de cabeza y poco sueño" }) });
      await tarjeta.waitFor();
      await tarjeta.getByText("Dormiste menos de 6 horas").waitFor();
      await tarjeta.getByText("Los demás días").waitFor();
      assert.ok(!/\bpor\b|provoca|causa por/i.test(await tarjeta.innerText()));

      await page.waitForTimeout(300);
      assert.equal(await desborde(page), 0);
      if (CAPTURAS) await page.screenshot({ path: `${CAPTURAS}/animo-hoy-${pantalla}-${esquema}.png`, fullPage: true });

      if (pantalla === "390") {
        for (const b of await page.locator(".animo-pagina button:visible, .animo-pagina a.boton:visible").all()) {
          const caja = (await b.boundingBox())!;
          assert.ok(caja.height >= 43.5, `un botón mide ${caja.height} px: ${await b.innerText()}`);
        }
        // un síntoma por renglón, con su nombre
        for (const n of ["Dolor de cabeza", "Cansancio", "Dolor de espalda"]) await page.locator(".mes-nombre", { hasText: n }).waitFor();
      }

      // corregir un día pasado y borrarlo de verdad
      await page.getByRole("button", { name: "Anotar otro día" }).click();
      const ayer = sumar((await accion<{ hoy: string }>(page, "salud.ver_animo", { area })).hoy, -2);
      await page.locator(".animo-otro-dia input").fill(ayer);
      await page.getByText(/Estás corrigiendo el/).waitFor();
      await page.getByRole("button", { name: "Quitar este día" }).click();
      await page.getByRole("button", { name: "Sí, borrar este día" }).click();
      await page.getByText("Estás corrigiendo el").waitFor();
      await page.waitForFunction(() => !document.body.innerText.includes("Quitar este día"));
      await page.getByRole("button", { name: "Volver a hoy" }).click();

      // el recordatorio empieza apagado
      const recordatorio = page.getByRole("button", { name: /Recordarme anotar el día/ });
      assert.equal(await recordatorio.getAttribute("aria-pressed"), "false");

      // ocultar datos tapa todo menos la línea de apoyo
      await page.getByRole("button", { name: "Ocultar datos sensibles" }).click();
      await page.getByRole("heading", { name: "Tienes los datos ocultos" }).waitFor();
      assert.equal(await page.getByText(NOTA).count(), 0);
      await page.getByText(/Línea de la Vida/).waitFor();
      await page.getByRole("button", { name: /Mostrar datos|Ocultar datos/ }).click();
      await page.getByRole("heading", { name: "Tienes los datos ocultos" }).waitFor({ state: "detached" });

      // el resumen para tu cita: ánimo y coincidencias apagados hasta que se encienden; la nota solo si se elige
      await page.goto(`/a/${area}/resumen-cita?dias=30`);
      await page.getByRole("heading", { name: "Resumen para tu cita", level: 1 }).waitFor();
      const animo = page.getByRole("button", { name: /Incluir cómo te sentiste/ });
      const coincide = page.getByRole("button", { name: /Incluir las coincidencias/ });
      assert.deepEqual([await animo.getAttribute("aria-pressed"), await coincide.getAttribute("aria-pressed")], ["false", "false"]);
      assert.equal(await page.getByRole("heading", { name: "Ánimo", exact: true }).count(), 0);
      await animo.click();
      await page.getByRole("heading", { name: "Ánimo", exact: true }).waitFor();
      assert.equal(await page.getByText(NOTA).count(), 0, "la nota no entra sin elegirla");
      await coincide.click();
      await page.getByRole("heading", { name: "Lo que coincide" }).waitFor();
      await page.getByRole("button", { name: /Incluir mis notas/ }).click();
      await page.getByText(NOTA).waitFor();
      await page.waitForTimeout(300);
      assert.equal(await desborde(page), 0);
      if (CAPTURAS) await page.screenshot({ path: `${CAPTURAS}/animo-resumen-${pantalla}-${esquema}.png`, fullPage: true });
      assert.deepEqual(errores, []);
      await contexto.close();
    });
  }
}

test("Cómo te sientes: primer día, un día sin anotar se ve vacío y se elige y se quita un síntoma", async () => {
  const contexto = await entorno.contexto({ ...MOVIL, colorScheme: "light" });
  const page = await contexto.newPage();
  const { area } = await persona(page, "animovacio", false);
  await page.goto(`/a/${area}/salud/animo`);
  await page.getByRole("heading", { name: "Cómo te sientes", level: 1 }).waitFor();
  await page.getByText("Elige los que quieres seguir").waitFor();
  await page.getByText("Aún no hay días anotados en este mes. Un día sin anotar se ve vacío, no mal.").waitFor();
  await page.getByText("Todavía no alcanza para comparar.").waitFor();
  await page.getByText(/Línea de la Vida atiende gratis las 24 horas/).waitFor();
  assert.equal(await page.getByRole("group", { name: "Cómo te sientes hoy" }).getByRole("button", { pressed: true }).count(), 0);
  if (CAPTURAS) await page.screenshot({ path: `${CAPTURAS}/animo-vacio-390-light.png`, fullPage: true });

  await page.getByRole("button", { name: "Elegir síntomas" }).click();
  await page.getByRole("button", { name: "+ Cansancio" }).click();
  const g = page.getByRole("group", { name: "Cansancio", exact: true });
  await g.waitFor();
  // sin anotar no hay nada marcado; tocar «Leve» lo marca
  assert.equal(await g.getByRole("button", { pressed: true }).count(), 0);
  await g.getByRole("button", { name: "Leve" }).click();
  await g.getByRole("button", { name: "Leve", pressed: true }).waitFor();
  await page.getByRole("button", { name: "Dejar de seguir Cansancio" }).click();
  await g.waitFor({ state: "detached" });
  // su historia se conserva y vuelve al elegirlo otra vez
  await page.getByRole("button", { name: "+ Cansancio" }).click();
  await page.getByRole("group", { name: "Cansancio", exact: true }).getByRole("button", { name: "Leve", pressed: true }).waitFor();
  await contexto.close();
});
