import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Page } from "playwright-core";
import { AHORA, ESCRITORIO, TELEFONO, captura, contextoYPagina, revisarPantalla as revisar } from "./auto-datos.ts";
import { type Entorno, accion, espacioPersonal, levantar, registrarse, usuarioNuevo } from "./entorno.ts";
import { fotoDePrueba } from "./fotos-de-prueba.ts";

// Las plantas de Casa a 390 y 1280 px, en claro y oscuro: sin plantas, con una (añadirla, regarla preguntando por la tierra), con
// veinte de todos los tipos y de nombres largos, y su ficha con la foto del antes y el ahora. Con CAPTURAS=<carpeta> guarda las capturas.

let entorno: Entorno;
before(async () => {
  entorno = await levantar({ ahora: AHORA });
});
after(() => entorno?.parar());

const motivo = "prueba";
// la tira de pestañas de un área se desliza de lado a propósito: es lo único que se deja pasar
const revisarPantalla = async (page: Page, o: { telefono: boolean }) => (await revisar(page, o)).filter((f) => f !== "fuera A");
const TIPOS = ["suculenta", "cactus", "colgante", "hoja_grande", "hierba", "flor", "arbol"] as const;
const dia = (n: number) => new Date(Date.UTC(2026, 11, 22 + n)).toISOString().slice(0, 10);
const VISTAS = [["390", TELEFONO], ["1280", ESCRITORIO]] as const;
const TEMAS = ["claro", "oscuro"] as const;

async function casa(page: Page): Promise<string> {
  await registrarse(page, usuarioNuevo("plantas"));
  await page.waitForURL("**/");
  return (await accion<{ area: string }>(page, "casa.crear_casa", { espacio: await espacioPersonal(page), nombre: "Casa", motivo })).area;
}
const nombresLargos = ["Monstera deliciosa de la ventana grande de la sala", "Suculenta", "Pothos", "Cactus barril de oro", "Albahaca de la cocina que siempre se me olvida regar", "Rosal", "Limonero"];

test("sin plantas: la casa ofrece la entrada y la página invita a añadir la primera", async () => {
  for (const [vista, opciones] of VISTAS) {
    for (const tema of TEMAS) {
      const { contexto, page, errores } = await contextoYPagina((o) => entorno.contexto(o), { ...opciones, colorScheme: tema === "oscuro" ? "dark" : "light" });
      const a = await casa(page);
      await page.goto(`/a/${a}`);
      await page.getByRole("link", { name: /Abrir las plantas/ }).waitFor();
      assert.deepEqual(await revisarPantalla(page, { telefono: vista === "390" }), []);
      await captura(page, `plantas/casa-sin-plantas-${vista}-${tema}`);
      await page.getByRole("link", { name: /Abrir las plantas/ }).click();
      await page.getByText("Todavía no hay plantas").first().waitFor();
      assert.deepEqual(await revisarPantalla(page, { telefono: vista === "390" }), []);
      await captura(page, `plantas/vacia-${vista}-${tema}`);
      assert.deepEqual(errores, []);
      await contexto.close();
    }
  }
});

test("una planta: se añade con días sugeridos, se riega preguntando por la tierra y el riego se ajusta", async () => {
  for (const [vista, opciones] of VISTAS) {
    const { contexto, page, errores } = await contextoYPagina((o) => entorno.contexto(o), { ...opciones, colorScheme: vista === "390" ? "dark" : "light" });
    const a = await casa(page);
    await page.goto(`/a/${a}/casa/plantas`);
    await page.getByRole("button", { name: "Añadir la primera" }).click();
    const dialogo = page.getByRole("dialog");
    await dialogo.getByLabel("Cómo se llama").fill("Pothos de la ventana");
    await dialogo.getByLabel("De qué tipo es (para su dibujo)").selectOption("colgante");
    await dialogo.getByLabel("Cuarto").selectOption("Sala");
    await dialogo.getByLabel("La última vez que la regaste").fill("2026-12-22");
    await dialogo.getByText(/Si lo dejas vacío empieza con 7: es solo una sugerencia/).waitFor();
    assert.deepEqual(await revisarPantalla(page, { telefono: vista === "390" }), []);
    await captura(page, `plantas/anadir-${vista}`, { fullPage: false });
    await dialogo.getByRole("button", { name: "Añadir" }).click();
    await page.getByRole("heading", { name: "Pothos de la ventana" }).waitFor();
    await page.getByText("Toca en 7 días").first().waitFor();
    await page.getByText("La sugerencia para este tipo").waitFor();
    await captura(page, `plantas/una-ficha-${vista}`);
    await page.getByRole("button", { name: "Regar", exact: true }).click();
    await page.getByText("¿Cómo estaba la tierra?").waitFor();
    assert.deepEqual(await revisarPantalla(page, { telefono: vista === "390" }), []);
    await captura(page, `plantas/regar-${vista}`, { fullPage: false });
    await page.getByRole("button", { name: /Seca/ }).click();
    await page.getByText("Toca en 6 días").first().waitFor();
    await page.getByText(/Se riega\s*cada 6 días/).waitFor();
    assert.equal(await page.getByText("La sugerencia para este tipo").count(), 0, "ya no es la sugerencia");
    assert.deepEqual(errores, []);
    await contexto.close();
  }
});

test("veinte plantas de todos los tipos, nombres largos, las que tocan y las caídas, agrupadas por cuarto", async () => {
  for (const [vista, opciones] of VISTAS) {
    for (const tema of TEMAS) {
      const { contexto, page, errores } = await contextoYPagina((o) => entorno.contexto(o), { ...opciones, colorScheme: tema === "oscuro" ? "dark" : "light" });
      const a = await casa(page);
      const cuartos = ["Sala", "Cocina", "Baño", "Patio", "Recámara"];
      for (let i = 0; i < 20; i++) {
        const nombre = i < nombresLargos.length ? nombresLargos[i]! : `Planta ${i + 1}`;
        // las primeras se pasaron de su día (caídas), las siguientes tocan hoy y el resto va al corriente
        const ultimo = i < 4 ? dia(-30) : i < 9 ? dia(-8) : dia(-1);
        await accion(page, "casa.anadir_planta", { area: a, nombre, tipo: TIPOS[i % 7], cuarto: cuartos[i % 5], ultimo_riego: ultimo, motivo });
      }
      await page.goto(`/a/${a}/casa/plantas`);
      await page.getByText(/20 plantas, \d+ tocan regarse/).waitFor();
      assert.equal(await page.locator(".pl-tarjeta").count(), 20);
      assert.deepEqual(await revisarPantalla(page, { telefono: vista === "390" }), []);
      await captura(page, `plantas/veinte-${vista}-${tema}`);
      // la casa de hoy dice qué plantas tocan y la casita lo dice en cada cuarto
      await page.goto(`/a/${a}`);
      await page.getByRole("button", { name: "Ver las plantas" }).or(page.getByRole("link", { name: "Ver las plantas" })).first().waitFor();
      assert.deepEqual(await revisarPantalla(page, { telefono: vista === "390" }), []);
      assert.match(await page.locator(".casa-mapa").innerText(), /planta/);
      await captura(page, `plantas/casa-hoy-${vista}-${tema}`);
      assert.deepEqual(errores, []);
      await contexto.close();
    }
  }
});

test("la ficha guarda la foto del antes y la del ahora, y la historia dice quién regó y cómo estaba la tierra", async () => {
  for (const [vista, opciones] of VISTAS) {
    const { contexto, page, errores } = await contextoYPagina((o) => entorno.contexto(o), { ...opciones, colorScheme: vista === "390" ? "light" : "dark" });
    const a = await casa(page);
    const p = await accion<{ planta: string }>(page, "casa.anadir_planta", { area: a, nombre: "Helecho", tipo: "hoja_grande", cuarto: "Baño", ultimo_riego: dia(-10), abono_cada_dias: 30, motivo });
    await accion(page, "casa.regar_planta", { area: a, planta: p.planta, tierra: "humeda", motivo });
    await accion(page, "casa.abonar_planta", { area: a, planta: p.planta, motivo });
    await accion(page, "casa.trasplantar_planta", { area: a, planta: p.planta, motivo });
    const subir = async (fecha: string, colores: [[number, number, number], [number, number, number]]) => {
      const f = await accion<{ cuidado: string }>(page, "casa.anotar_foto_de_planta", { area: a, planta: p.planta, fecha, motivo });
      const bytes = [...fotoDePrueba(colores[0], colores[1], 320, 400)];
      const estado = await page.evaluate(async ([id, b]) => (await fetch(`/api/ticket/${id}`, { method: "POST", credentials: "same-origin", headers: { "content-type": "image/png" }, body: new Uint8Array(b as number[]) })).status, [f.cuidado, bytes] as const);
      assert.equal(estado, 204);
    };
    await subir(dia(-60), [[190, 210, 150], [60, 110, 70]]);
    await subir(dia(0), [[120, 190, 120], [20, 80, 50]]);
    await page.goto(`/a/${a}/casa/plantas/${p.planta}`);
    await page.getByText(/^Antes ·/).waitFor();
    await page.getByText(/^Ahora ·/).waitFor();
    await page.getByText("Riego, tierra húmeda").waitFor();
    await page.getByText("Abono", { exact: true }).first().waitFor();
    assert.deepEqual(await revisarPantalla(page, { telefono: vista === "390" }), []);
    assert.equal(await page.locator(".pl-par img").evaluateAll((l) => l.every((i) => (i as HTMLImageElement).complete && (i as HTMLImageElement).naturalWidth > 0)), true, "las dos fotos cargan");
    await captura(page, `plantas/ficha-fotos-${vista}`);
    assert.deepEqual(errores, []);
    await contexto.close();
  }
});

test("«Voy a salir» pide a otra persona de la casa para regar y lo dice con claridad si no hay", async () => {
  const { contexto, page, errores } = await contextoYPagina((o) => entorno.contexto(o), { ...TELEFONO, colorScheme: "light" });
  const a = await casa(page);
  await accion(page, "casa.anadir_planta", { area: a, nombre: "Pothos", tipo: "colgante", cuarto: "Sala", motivo });
  await page.goto(`/a/${a}/casa/plantas`);
  await page.getByRole("button", { name: "Voy a salir" }).click();
  await page.getByText("Aún no hay otra persona con acceso a esta casa.").waitFor();
  assert.deepEqual(await revisarPantalla(page, { telefono: true }), []);
  await captura(page, "plantas/voy-a-salir-390", { fullPage: false });
  assert.deepEqual(errores, []);
  await contexto.close();
});
