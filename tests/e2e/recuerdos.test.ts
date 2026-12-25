import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Page } from "playwright-core";
import { AHORA, ESCRITORIO, TELEFONO, captura, revisarPantalla } from "./auto-datos.ts";
import { type Entorno, accion, espacioPersonal, levantar, registrarse, usuarioNuevo } from "./entorno.ts";
import { fotoDePrueba } from "./fotos-de-prueba.ts";

let entorno: Entorno;
before(async () => {
  entorno = await levantar({ ahora: AHORA });
});
after(() => entorno?.parar());

const LARGO = "Hoy fue uno de esos días largos en que pasaron muchas cosas buenas: desayunamos con mi abuela, me enseñó su receta de mole con todos sus secretos y después caminamos por el mercado hasta que se hizo de noche y nos cayó la lluvia.";

async function entrar(page: Page): Promise<void> {
  await registrarse(page, usuarioNuevo("recuerdos"));
  await page.waitForURL("**/");
}

/** Un viaje en curso y un entrenamiento el 22 de diciembre, para que el día se complete solo. */
async function sembrarOtras(page: Page): Promise<void> {
  const espacio = await espacioPersonal(page);
  const viajes = (await accion<{ area: string }>(page, "viajes.crear_viajes", { espacio, nombre: "Viajes", motivo: "prueba" })).area;
  const salud = (await accion<{ area: string }>(page, "salud.crear_salud", { espacio, nombre: "Salud", motivo: "prueba" })).area;
  await accion(page, "viajes.definir_viaje", { area: viajes, destino: "Oaxaca", salida: "2026-12-20", regreso: "2026-12-24", estado: "En curso", moneda: "MXN", motivo: "prueba" });
  await accion(page, "salud.registrar_entreno", { area: salud, fecha: "2026-12-22", actividad: "Correr", minutos: 40, motivo: "prueba" });
}

for (const esquema of ["claro", "oscuro"] as const) {
  test(`vacía, con uno y con veinte días, a 1280 y a 390, en ${esquema}: nada se sale y se ve bien`, { timeout: 150_000 }, async () => {
    for (const [nombre, vista, telefono] of [["1280", ESCRITORIO, false], ["390", TELEFONO, true]] as const) {
      const contexto = await entorno.contexto({ ...vista, colorScheme: esquema === "oscuro" ? "dark" : "light" });
      const page = await contexto.newPage();
      const errores: string[] = [];
      page.on("pageerror", (e) => errores.push(e.message));
      await entrar(page);
      await page.goto("/recuerdos");
      await page.getByRole("heading", { name: "Una línea al día, cuando quieras" }).waitFor();
      assert.deepEqual(await revisarPantalla(page, { telefono }), [], "vacía");
      if (process.env.CAPTURAS) await captura(page, `recuerdos-vacia-${nombre}-${esquema}`);
      // con uno: lo de un día como hoy, arriba de todo
      await accion(page, "recuerdos.anotar_dia", { texto: "Comimos con mi abuela", fecha: "2025-12-22" });
      await page.goto("/recuerdos");
      await page.getByRole("heading", { name: "Un día como hoy escribiste algo" }).waitFor();
      await page.getByText("Hace 1 año").waitFor();
      assert.deepEqual(await revisarPantalla(page, { telefono }), [], "con uno");
      if (process.env.CAPTURAS) await captura(page, `recuerdos-uno-${nombre}-${esquema}`);
      // con veinte, textos largos y lo de otras áreas
      await sembrarOtras(page);
      for (let d = 1; d <= 20; d++) await accion(page, "recuerdos.anotar_dia", { texto: d % 5 === 0 ? LARGO : `Un día cualquiera, el ${d}`, fecha: `2026-12-${String(d).padStart(2, "0")}` });
      await accion(page, "recuerdos.anotar_dia", { texto: LARGO, fecha: "2024-12-22" });
      await page.goto("/recuerdos");
      await page.getByRole("heading", { name: /Un día como hoy escribiste algo en 2 años/ }).waitFor();
      assert.equal(await page.locator(".re-dia.lleno").count(), 20, "veinte días con punto");
      assert.equal(await page.locator(".re-dia.otras").count(), 4, "lo de otras áreas en los días sin línea: del 21 al 24");
      assert.deepEqual(await revisarPantalla(page, { telefono }), [], "veinte");
      // el calendario cambia de mes (sin pasar del actual) y un día abre su hoja
      assert.equal(await page.getByRole("button", { name: "Mes siguiente" }).isDisabled(), true, "no hay mes futuro");
      await page.getByRole("button", { name: "Mes anterior" }).click();
      await page.getByRole("table", { name: "noviembre 2026" }).waitFor();
      await page.getByRole("button", { name: "Mes siguiente" }).click();
      await page.getByRole("table", { name: "diciembre 2026" }).waitFor();
      await page.getByRole("button", { name: /^3 de diciembre/ }).click();
      await page.getByRole("heading", { name: "3 de diciembre de 2026" }).waitFor();
      if (process.env.CAPTURAS) await captura(page, `recuerdos-veinte-${nombre}-${esquema}`);
      await contexto.close();
      assert.deepEqual(errores, []);
    }
  });
}

test("escribir hoy desde la hoja, con foto, y ver el día completarse solo con otras áreas", { timeout: 90_000 }, async () => {
  const contexto = await entorno.contexto({ ...TELEFONO });
  const page = await contexto.newPage();
  await entrar(page);
  await sembrarOtras(page);
  await page.goto("/recuerdos");
  await page.getByRole("button", { name: "Escribir hoy" }).click();
  await page.getByRole("heading", { name: "22 de diciembre de 2026" }).waitFor();
  await page.getByText("Entrenaste: Correr, 40 min").waitFor();
  await page.getByText("Estabas de viaje: Oaxaca").waitFor();
  await page.getByLabel("¿Qué pasó este día?").fill("Corrí y luego comimos pozole");
  const foto = fotoDePrueba([200, 120, 60], [30, 60, 110], 1200, 800);
  await page.getByLabel("Elegir una foto").setInputFiles({ name: "dia.png", mimeType: "image/png", buffer: foto });
  await page.getByAltText("Tu foto nueva").waitFor();
  if (process.env.CAPTURAS) await captura(page, "recuerdos-hoja-390-claro", { fullPage: false });
  await page.getByRole("button", { name: "Guardar" }).click();
  await page.getByText("Guardado", { exact: true }).waitFor();
  const dia = await accion<{ recuerdo: { texto: string; foto: boolean } }>(page, "recuerdos.ver_dia", { dia: "2026-12-22" });
  assert.deepEqual([dia.recuerdo.texto, dia.recuerdo.foto], ["Corrí y luego comimos pozole", true]);
  await page.getByText("Hoy:").waitFor();
  // el mismo día se corrige: no hay dos
  await page.getByRole("button", { name: "Cambiar la de hoy" }).click();
  await page.getByLabel("¿Qué pasó este día?").fill("Corrí y comimos pozole");
  await page.getByRole("button", { name: "Guardar" }).click();
  await page.getByText("Guardado", { exact: true }).waitFor();
  assert.equal((await accion<{ escritos: number }>(page, "recuerdos.ver_recuerdos", {})).escritos, 1);
  await contexto.close();
});

test("la privacidad se abre y se cierra desde la hoja y el recordatorio arranca apagado", { timeout: 60_000 }, async () => {
  const contexto = await entorno.contexto({ ...ESCRITORIO });
  const page = await contexto.newPage();
  await entrar(page);
  await page.goto("/recuerdos");
  await page.getByRole("button", { name: "Privacidad" }).click();
  const llaves = page.getByLabel("Abrir a mis llaves y conexiones");
  const noche = page.getByLabel("Recordarme en la noche");
  assert.deepEqual([await llaves.isChecked(), await noche.isChecked()], [false, false]);
  if (process.env.CAPTURAS) await captura(page, "recuerdos-privacidad-1280-claro", { fullPage: false });
  await llaves.check();
  await noche.check();
  await page.getByRole("button", { name: "Guardar" }).click();
  await page.getByText("Tus llaves y conexiones ya pueden ver Recuerdos").waitFor();
  const r = await accion<{ abierta_a_llaves: boolean; recordatorio: boolean }>(page, "recuerdos.ver_recuerdos", {});
  assert.deepEqual([r.abierta_a_llaves, r.recordatorio], [true, true]);
  await contexto.close();
});
