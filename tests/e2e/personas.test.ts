import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Page } from "playwright-core";
import { AHORA, ESCRITORIO, TELEFONO, captura, revisarPantalla } from "./auto-datos.ts";
import { type Entorno, accion, levantar, registrarse, usuarioNuevo } from "./entorno.ts";

let entorno: Entorno;
before(async () => {
  entorno = await levantar({ ahora: AHORA });
});
after(() => entorno?.parar());

const NOMBRES = ["Marta", "Beto", "Ceci", "Diego", "Elena", "Fer", "Gabo", "Hilda", "Iván", "Jimena", "Karla", "Luis", "Mónica", "Nico", "Óscar", "Paty", "Quique", "Rosa", "Santiago", "María de los Ángeles Fernández de la Garza Villarreal"];

async function entrar(page: Page, gente = 0): Promise<string[]> {
  await registrarse(page, usuarioNuevo("personas"));
  await page.waitForURL("**/");
  const ids: string[] = [];
  for (let i = 0; i < gente; i++) {
    const r = await accion<{ persona: { id: string } }>(page, "personas.guardar_persona", {
      nombre: NOMBRES[i],
      relacion: i % 3 === 0 ? "Tu hermana de la prepa y de toda la vida" : i % 3 === 1 ? "Del trabajo" : null,
      circulo: i % 5,
      ...(i % 4 === 0 ? { cumple: { mes: 1, dia: 1 + (i % 28), anio: 1990 + (i % 10) } } : {}),
    });
    ids.push(r.persona.id);
    if (i % 2 === 0) await accion(page, "personas.hablamos", { persona: r.persona.id, nota: "me contó de su mudanza", fecha: i % 4 === 0 ? "2026-12-20" : "2026-05-01" });
  }
  return ids;
}

for (const esquema of ["claro", "oscuro"] as const) {
  test(`vacía, con una y con veinte personas, a 1280 y a 390, en ${esquema}: nada se sale y se ve bien`, { timeout: 120_000 }, async () => {
    for (const [nombre, vista, telefono] of [["1280", ESCRITORIO, false], ["390", TELEFONO, true]] as const) {
      const contexto = await entorno.contexto({ ...vista, colorScheme: esquema === "oscuro" ? "dark" : "light" });
      const page = await contexto.newPage();
      const errores: string[] = [];
      page.on("pageerror", (e) => errores.push(e.message));
      await entrar(page);
      await page.goto("/personas");
      await page.getByRole("heading", { name: "Las personas que te importan" }).waitFor();
      assert.deepEqual(await revisarPantalla(page, { telefono }), [], "vacía");
      await captura(page, `personas-vacia-${nombre}-${esquema}`);
      // con una
      const una = await accion<{ persona: { id: string } }>(page, "personas.guardar_persona", { nombre: "Marta", relacion: "Tu hermana", circulo: 0, cumple: { mes: 12, dia: 28, anio: 1990 } });
      await page.goto("/personas");
      await page.getByRole("heading", { name: "Para saludar" }).waitFor();
      assert.deepEqual(await revisarPantalla(page, { telefono }), [], "con una");
      await captura(page, `personas-una-${nombre}-${esquema}`);
      await page.goto(`/personas/${una.persona.id}`);
      await page.getByRole("heading", { name: "Marta", level: 1 }).waitFor();
      await accion(page, "personas.anotar_recuerdo", { persona: una.persona.id, tipo: "familia", texto: "Sus hijos: Leo y Mía" });
      await accion(page, "personas.anotar_recuerdo", { persona: una.persona.id, tipo: "no_come", texto: "Nada con camarón" });
      await accion(page, "personas.hablamos", { persona: una.persona.id, nota: "me contó de su mudanza" });
      await page.reload();
      await page.getByText("Sus hijos: Leo y Mía").waitFor();
      assert.deepEqual(await revisarPantalla(page, { telefono }), [], "ficha");
      await captura(page, `personas-ficha-${nombre}-${esquema}`);
      await contexto.close();
      assert.deepEqual(errores, []);
    }
  });

  test(`con veinte personas y nombres largos, a 1280 y a 390, en ${esquema}`, { timeout: 120_000 }, async () => {
    for (const [nombre, vista, telefono] of [["1280", ESCRITORIO, false], ["390", TELEFONO, true]] as const) {
      const contexto = await entorno.contexto({ ...vista, colorScheme: esquema === "oscuro" ? "dark" : "light" });
      const page = await contexto.newPage();
      const ids = await entrar(page, 20);
      await accion(page, "personas.anotar_recuerdo", { persona: ids[19], tipo: "gusta", texto: "Los domingos de caldo de pollo con mucho limón y tortillas hechas a mano" });
      await page.goto("/personas");
      await page.getByRole("heading", { name: "Tu gente" }).waitFor();
      assert.equal(await page.locator(".pe-punto").count(), 20, "veinte puntos en las órbitas");
      assert.deepEqual(await revisarPantalla(page, { telefono }), [], "veinte");
      await captura(page, `personas-veinte-${nombre}-${esquema}`);
      await page.goto(`/personas/${ids[19]}`);
      await page.getByRole("heading", { level: 1 }).waitFor();
      assert.deepEqual(await revisarPantalla(page, { telefono }), [], "ficha larga");
      await captura(page, `personas-nombre-largo-${nombre}-${esquema}`);
      await contexto.close();
    }
  });
}

test("un toque en «Hablamos» lo anota, deja poner una línea de qué y se puede deshacer", { timeout: 60_000 }, async () => {
  const contexto = await entorno.contexto({ ...TELEFONO });
  const page = await contexto.newPage();
  await entrar(page);
  await page.goto("/personas");
  await page.getByRole("button", { name: "Añadir persona" }).first().click();
  await page.getByLabel("Nombre").fill("Marta");
  await page.getByLabel("Quién es (opcional)").fill("Tu hermana");
  await page.getByText("Cada semana").click();
  await page.getByRole("button", { name: "Añadir", exact: true }).click();
  await page.getByRole("heading", { name: "Marta", level: 1 }).waitFor();
  await page.getByRole("button", { name: "Hablamos" }).click();
  await page.getByRole("heading", { name: "Hablaste con Marta" }).waitFor();
  await page.getByLabel("¿De qué hablaron? (opcional)").fill("de su mudanza");
  await page.getByRole("button", { name: "Listo" }).click();
  await page.getByText("«de su mudanza»").waitFor();
  const r = await accion<{ charlas: { nota: string | null }[]; persona: { dias: number; frase: string } }>(page, "personas.ver_persona", { persona: page.url().split("/").pop() });
  assert.deepEqual([r.charlas.length, r.charlas[0]!.nota, r.persona.dias], [1, "de su mudanza", 0]);
  // un toque, sin escribir nada, y deshacer
  await page.getByRole("button", { name: "Hablamos" }).click();
  await page.getByRole("heading", { name: "Hablaste con Marta" }).waitFor();
  await page.getByRole("button", { name: "Cancelar" }).click();
  await page.getByRole("button", { name: "Deshacer" }).click();
  await page.waitForTimeout(400);
  const despues = await accion<{ charlas: unknown[] }>(page, "personas.ver_persona", { persona: page.url().split("/").pop() });
  assert.equal(despues.charlas.length, 1);
  await contexto.close();
});

test("la privacidad se abre y se cierra desde la hoja, y las llaves lo notan", { timeout: 60_000 }, async () => {
  const contexto = await entorno.contexto({ ...ESCRITORIO });
  const page = await contexto.newPage();
  await entrar(page);
  await page.goto("/personas");
  await page.getByRole("button", { name: "Privacidad" }).click();
  const casilla = page.getByLabel("Abrir a mis llaves y conexiones");
  assert.equal(await casilla.isChecked(), false);
  await captura(page, "personas-privacidad-1280-claro");
  await casilla.check();
  await page.getByRole("button", { name: "Guardar" }).click();
  await page.getByText("Tus llaves y conexiones ya pueden ver Personas").waitFor();
  assert.equal((await accion<{ abierta_a_llaves: boolean }>(page, "personas.ver_personas", {})).abierta_a_llaves, true);
  await page.getByRole("button", { name: "Privacidad" }).click();
  assert.equal(await page.getByLabel("Abrir a mis llaves y conexiones").isChecked(), true);
  await contexto.close();
});

test("quien ya está en «Para regalar» se liga desde su ficha, sin copiarla", { timeout: 60_000 }, async () => {
  const contexto = await entorno.contexto({ ...ESCRITORIO });
  const page = await contexto.newPage();
  await entrar(page);
  const id = (await accion<{ persona: { id: string } }>(page, "personas.guardar_persona", { nombre: "Marta", relacion: "Tu hermana", circulo: 0 })).persona.id;
  await accion(page, "nucleo.guardar_persona_de_regalos", { nombre: "Marta", relacion: "Tu hermana", fechas: [{ tipo: "cumple", mes: 1, dia: 6, anio: 1995 }] });
  await page.goto(`/personas/${id}`);
  await page.getByRole("button", { name: "Ligar con…" }).click();
  await page.getByRole("heading", { name: "Ligar a Marta" }).waitFor();
  await page.getByRole("button", { name: "Ligar", exact: true }).click();
  await page.getByText("Para regalar", { exact: true }).first().waitFor();
  await page.getByText("La fecha viene de «Para regalar».").waitFor();
  await captura(page, "personas-ligada-1280-claro");
  assert.equal((await accion<{ personas: unknown[] }>(page, "nucleo.leer_regalos", {})).personas.length, 1);
  await contexto.close();
});
