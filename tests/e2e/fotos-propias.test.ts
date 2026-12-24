import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { AHORA, TELEFONO } from "./auto-datos.ts";
import { type Entorno, accion, espacioPersonal, levantar, registrarse, usuarioNuevo } from "./entorno.ts";
import { fotoDePrueba } from "./fotos-de-prueba.ts";

let entorno: Entorno;
before(async () => {
  entorno = await levantar({ ahora: AHORA });
});
after(() => entorno?.parar());

const foto = { name: "foto.png", mimeType: "image/png", buffer: fotoDePrueba([180, 140, 90], [240, 220, 180], 640, 480) };
const sePinta = (img: import("playwright-core").Locator) => img.evaluate((e) => (e as HTMLImageElement).complete && (e as HTMLImageElement).naturalWidth > 0);

test("subir la foto propia de una mascota desde el teléfono: sale en la ficha y en la portada", { timeout: 90_000 }, async () => {
  const contexto = await entorno.contexto({ ...TELEFONO });
  const page = await contexto.newPage();
  const errores: string[] = [];
  page.on("pageerror", (e) => errores.push(e.message));
  await registrarse(page, usuarioNuevo("fotomascota"));
  await page.waitForURL("**/");
  const { area } = await accion<{ area: string }>(page, "mascotas.crear_mascotas", { espacio: await espacioPersonal(page), nombre: "Mascotas", motivo: "prueba" });
  await accion(page, "mascotas.definir_mascota", { area, nombre: "Luna", especie: "Gato", color: "Arena", motivo: "prueba" });
  await page.goto(`/a/${area}`);
  await page.getByRole("link", { name: "Luna" }).click();
  await page.getByRole("heading", { name: "Luna" }).waitFor();
  assert.equal(await page.locator('img[alt="Foto de Luna"]').count(), 0, "sin foto, su dibujo");
  await page.getByRole("button", { name: "Editar" }).first().click();
  await page.locator('input[type="file"]').setInputFiles(foto);
  await page.getByRole("img", { name: "Vista previa de la foto" }).waitFor();
  await page.getByRole("button", { name: "Guardar" }).click();
  const grande = page.locator('img[alt="Foto de Luna"]');
  await grande.waitFor();
  await page.waitForFunction(() => { const i = document.querySelector('img[alt="Foto de Luna"]') as HTMLImageElement | null; return !!i && i.complete && i.naturalWidth > 0; });
  assert.ok(await sePinta(grande));
  await page.goto(`/a/${area}`);
  await page.locator('img[alt="Foto de Luna"]').first().waitFor();
  assert.deepEqual(errores, []);
  await contexto.close();
});

test("subir la foto de la caja de una medicina que ya existe", { timeout: 90_000 }, async () => {
  const contexto = await entorno.contexto({ ...TELEFONO });
  const page = await contexto.newPage();
  await registrarse(page, usuarioNuevo("fotomedicina"));
  await page.getByRole("heading", { name: "Inicio" }).waitFor();
  const s = await accion<{ area: string; colecciones: Record<string, string> }>(page, "salud.crear_salud", { espacio: await espacioPersonal(page), motivo: "mi salud" });
  await accion(page, "nucleo.crear_registro", { coleccion: s.colecciones.medicinas, datos: { nombre: "Alergol 10 mg", forma: "Redonda", color: "Blanco", trae: 10, quedan: 10, por_toma: 1, horarios: ["08:00|Al despertar"], avisar_dias: 5, activa: true }, motivo: "prueba" });
  await page.goto(`/a/${s.area}/salud/medicinas`);
  await page.getByRole("button", { name: "Editar Alergol 10 mg" }).click();
  const ficha = page.getByRole("dialog");
  await ficha.getByRole("button", { name: "Foto de la caja" }).click();
  await ficha.locator('input[type="file"]').setInputFiles(foto);
  await ficha.getByRole("button", { name: "Listo" }).click();
  await ficha.getByRole("button", { name: "Guardar medicina" }).click();
  const caja = page.locator("img.caja-foto").first();
  await caja.waitFor();
  await page.waitForFunction(() => { const i = document.querySelector("img.caja-foto") as HTMLImageElement | null; return !!i && i.complete && i.naturalWidth > 0; });
  await contexto.close();
});

test("subir la foto principal de una planta y la de un deseo", { timeout: 90_000 }, async () => {
  const contexto = await entorno.contexto({ ...TELEFONO });
  const page = await contexto.newPage();
  await registrarse(page, usuarioNuevo("fotoplanta"));
  await page.getByRole("heading", { name: "Inicio" }).waitFor();
  const espacio = await espacioPersonal(page);
  const casa = (await accion<{ area: string }>(page, "casa.crear_casa", { espacio, nombre: "Casa", motivo: "prueba" })).area;
  const planta = await accion<{ planta: string }>(page, "casa.anadir_planta", { area: casa, nombre: "Pothos", tipo: "colgante", cuarto: "Sala", motivo: "prueba" });
  await page.goto(`/a/${casa}/casa/plantas/${planta.planta}`);
  await page.getByRole("heading", { name: "Pothos" }).waitFor();
  await page.locator('input[type="file"]').first().setInputFiles(foto);
  await page.waitForFunction(() => { const i = document.querySelector("img.pl-foto-principal") as HTMLImageElement | null; return !!i && i.complete && i.naturalWidth > 0; });

  const deseos = (await accion<{ area: string }>(page, "deseados.crear_deseados", { espacio, nombre: "Por comprar", motivo: "prueba" })).area;
  await accion(page, "deseados.desear", { area: deseos, cosa: "Audífonos", precio: "2500.00", prioridad: "Alta", motivo: "prueba" });
  await page.goto(`/a/${deseos}`);
  await page.getByRole("button", { name: "Poner foto: Audífonos" }).click();
  await page.locator('input[type="file"]').setInputFiles(foto);
  await page.getByRole("button", { name: "Guardar foto" }).click();
  await page.waitForFunction(() => { const i = document.querySelector("img.des-foto-propia") as HTMLImageElement | null; return !!i && i.complete && i.naturalWidth > 0; });
  await contexto.close();
});
