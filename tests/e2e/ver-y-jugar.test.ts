import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Page } from "playwright-core";
import { AHORA, ESCRITORIO, TELEFONO, captura, revisarPantalla } from "./auto-datos.ts";
import { type Entorno, accion, espacioPersonal, levantar, registrarse, usuarioNuevo } from "./entorno.ts";

let entorno: Entorno;
before(async () => {
  entorno = await levantar({ ahora: AHORA });
});
after(() => entorno?.parar());

const motivo = "prueba";
const PLATAFORMAS = ["Netflix", "Prime Video", "Disney+", "Max", "Crunchyroll", "YouTube", "Steam", "PlayStation", "Nintendo", "Xbox"];
const LARGO = "Una serie con un título larguísimo que nunca cabe en una sola línea de la pantalla del teléfono, segunda temporada";

async function area(page: Page, conFinanzas = false): Promise<string> {
  await registrarse(page, usuarioNuevo("ver"));
  await page.waitForURL("**/");
  const espacio = await espacioPersonal(page);
  if (conFinanzas) {
    const f = await accion<{ area: string; colecciones: Record<string, string> }>(page, "finanzas.crear_finanzas", { espacio, nombre: "Finanzas", motivo });
    await accion(page, "nucleo.crear_registro", { coleccion: f.colecciones.recurrentes, datos: { nombre: "Netflix estándar", monto: "219.00", moneda: "MXN", frecuencia: "mensual", siguiente_fecha: "2027-01-05" }, unidad: "pesos", motivo });
  }
  return (await accion<{ area: string }>(page, "ver.crear_ver", { espacio, nombre: "Ver y jugar", motivo })).area;
}

const titulo = (page: Page, a: string, nombre: string, tipo: string, plataforma: string | null, estado = "Viendo") =>
  accion(page, "ver.definir_titulo", { area: a, nombre, tipo, ...(plataforma ? { plataforma } : {}), estado, motivo });

for (const esquema of ["claro", "oscuro"] as const) {
  test(`vacía, con uno y con veinte títulos, a 1280 y a 390, en ${esquema}: nada se sale y se ve bien`, { timeout: 180_000 }, async () => {
    for (const [nombre, vista, telefono] of [["1280", ESCRITORIO, false], ["390", TELEFONO, true]] as const) {
      const contexto = await entorno.contexto({ ...vista, colorScheme: esquema === "oscuro" ? "dark" : "light" });
      const page = await contexto.newPage();
      const errores: string[] = [];
      page.on("pageerror", (e) => errores.push(e.message));
      const a = await area(page, true);
      // vacía: una frase y el primer paso
      await page.goto(`/a/${a}`);
      await page.getByRole("heading", { name: "Aún no hay nada por ver o jugar" }).waitFor();
      await page.getByText("Aún no anotas nada que ver o jugar.").waitFor();
      assert.deepEqual(await revisarPantalla(page, { telefono }), [], "vacía");
      await captura(page, `ver-vacia-${nombre}-${esquema}`);
      // con uno: el toque sube el capítulo
      await titulo(page, a, "Dark", "Serie", "Netflix");
      await accion(page, "ver.anotar_rato", { area: a, titulo: "Dark", fecha: "2026-12-20", motivo });
      await page.goto(`/a/${a}`);
      await page.getByRole("heading", { name: "Seguir viendo" }).waitFor();
      assert.equal(await page.locator(".v-tarjeta").count(), 1);
      await page.getByRole("button", { name: "Vi un capítulo" }).click();
      await page.getByText("«Dark»: T1 · cap. 2").waitFor();
      assert.deepEqual(await revisarPantalla(page, { telefono }), [], "con uno");
      await captura(page, `ver-uno-${nombre}-${esquema}`);
      // con veinte: nombres largos, ratos en el mes y el costo de la plataforma que coincide con un cargo de Finanzas
      for (let i = 1; i <= 19; i++) {
        const tipo = i % 3 === 0 ? "Juego" : i % 3 === 1 ? "Serie" : "Película";
        const n = i % 4 === 0 ? `${LARGO} ${i}` : `Título número ${i}`;
        await titulo(page, a, n, tipo, PLATAFORMAS[i % PLATAFORMAS.length]!, i % 5 === 0 ? "Terminado" : i % 7 === 0 ? "En pausa" : i % 2 ? "Viendo" : "Quiero ver");
        if (i % 2) await accion(page, "ver.anotar_rato", { area: a, titulo: n, minutos: 30 + i * 5, fecha: `2026-12-${String(i).padStart(2, "0")}`, motivo });
      }
      await page.goto(`/a/${a}`);
      await page.getByRole("heading", { name: "Tus títulos" }).waitFor();
      assert.equal((await accion<{ titulos: unknown[] }>(page, "ver.resumen_ver", { area: a })).titulos.length, 20);
      await page.getByText(/la hora/).first().waitFor();
      assert.deepEqual(await revisarPantalla(page, { telefono }), [], "veinte");
      await captura(page, `ver-veinte-${nombre}-${esquema}`);
      await contexto.close();
      assert.deepEqual(errores, []);
    }
  });
}

test("un juego pide los minutos, la película se termina de un toque y el costo por hora sale de Finanzas", { timeout: 90_000 }, async () => {
  const contexto = await entorno.contexto({ ...TELEFONO });
  const page = await contexto.newPage();
  const a = await area(page, true);
  await titulo(page, a, "Hades", "Juego", "Steam");
  await titulo(page, a, "Roma", "Película", "Netflix");
  await titulo(page, a, "Dark", "Serie", "Netflix");
  for (const dia of ["2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04"]) await accion(page, "ver.anotar_rato", { area: a, titulo: "Dark", fecha: dia, motivo });
  await page.goto(`/a/${a}`);
  await page.getByRole("button", { name: "Jugué" }).click();
  await page.getByRole("heading", { name: "Hades: ¿cuánto jugaste?" }).waitFor();
  await page.getByRole("button", { name: "90 min" }).click();
  await page.getByRole("button", { name: "Anotar" }).click();
  await page.getByText("90 minutos de «Hades» anotados").waitFor();
  const r = await accion<{ por_plataforma: { plataforma: string; costo_por_hora: string | null }[]; costo_por_hora: { pesos: string } | null }>(page, "ver.resumen_ver", { area: a });
  assert.equal(r.por_plataforma.find((p) => p.plataforma === "Steam")?.costo_por_hora, null, "sin cargo que coincida no se dice nada");
  assert.ok(r.costo_por_hora, "Netflix coincide con el cargo fijo");
  await page.getByRole("button", { name: "La vi" }).click();
  await page.getByText("Terminaste «Roma»").waitFor();
  await contexto.close();
});

test("se crea desde el teléfono con «Nueva área» y se cambia la lista de plataformas", { timeout: 90_000 }, async () => {
  const contexto = await entorno.contexto({ ...TELEFONO });
  const page = await contexto.newPage();
  await registrarse(page, usuarioNuevo("verfono"));
  await page.waitForURL("**/");
  await page.getByRole("button", { name: "Crear mi primera área" }).click();
  const ficha = page.getByRole("dialog", { name: "Nueva área" });
  await ficha.getByRole("radio", { name: "Ver y jugar" }).check();
  await ficha.getByRole("button", { name: "Crear área", exact: true }).click();
  await page.waitForURL(/\/a\/[^/]+$/);
  await page.getByRole("heading", { name: "Aún no hay nada por ver o jugar" }).waitFor();
  // un título nuevo desde la hoja
  await page.getByRole("button", { name: "Añadir el primero" }).click();
  await page.getByRole("textbox", { name: "Título" }).fill("Dark");
  await page.getByRole("combobox", { name: "Plataforma" }).selectOption("Netflix");
  await page.getByRole("button", { name: "Añadir", exact: true }).click();
  await page.getByText("«Dark» quedó anotado").waitFor();
  // sus plataformas son suyas: añade una y sale en la lista del título
  await accion(page, "ver.anotar_rato", { area: (await page.url()).split("/a/")[1]!, titulo: "Dark", fecha: "2026-12-20", motivo });
  await page.reload();
  await page.getByRole("button", { name: "Tus plataformas" }).click();
  await page.getByLabel("Otra plataforma").fill("Mubi");
  await page.getByRole("button", { name: "Añadir plataforma" }).click();
  await page.getByRole("button", { name: "Guardar plataformas" }).click();
  await page.getByText("Plataformas guardadas").waitFor();
  await page.getByRole("button", { name: "Añadir título" }).click();
  assert.ok((await page.getByRole("combobox", { name: "Plataforma" }).locator("option").allInnerTexts()).includes("Mubi"));
  await contexto.close();
});

test("un título con lo que trae la búsqueda: capítulos en total y próximo capítulo se ven en su tarjeta, sin salirse en el teléfono", async () => {
  const contexto = await entorno.contexto({ ...TELEFONO });
  const page = await contexto.newPage();
  const a = await area(page);
  await accion(page, "ver.definir_titulo", { area: a, nombre: "Dark", tipo: "Serie", estado: "Viendo", total_capitulos: 26, proximo: "2099-01-05", portada: "https://static.tvmaze.com/uploads/images/medium_portrait/401/1003345.jpg", motivo });
  await accion(page, "ver.anotar_rato", { area: a, titulo: "Dark", fecha: "2026-12-20", motivo });
  await page.goto(`/a/${a}`);
  await page.getByText(/de 26/).first().waitFor();
  await page.getByText("próximo capítulo 2099-01-05").first().waitFor();
  assert.deepEqual(await revisarPantalla(page, { telefono: true }), []);
  // la hoja de búsqueda está al añadir, no al editar
  await page.getByRole("button", { name: "Añadir título" }).click();
  await page.getByLabel("Buscar serie o anime").waitFor();
  await contexto.close();
});

test("el buscador de títulos muestra lo que hay mientras escribes, sin el nombre completo ni pulsar Buscar", async () => {
  const contexto = await entorno.contexto({ ...TELEFONO });
  const page = await contexto.newPage();
  const a = await area(page);
  // las fuentes de fuera no se llaman en la prueba: la respuesta depende de lo escrito
  const pedidas: string[] = [];
  await page.route("**/api/v1/acciones/ver.buscar_titulo", async (ruta) => {
    const q = JSON.parse(ruta.request().postData() ?? "{}").consulta as string;
    pedidas.push(q);
    const candidatos = /lain/i.test(q) || /serial/i.test(q) ? [{ nombre: "Serial Experiments Lain", tipo: "Serie", anio: 1998, total_capitulos: 13, minutos_capitulo: 24, portada: null, proximo: null, fuente: "TVmaze", enlace: null }] : [];
    await ruta.fulfill({ json: { candidatos, sin_respuesta: [] } });
  });
  await page.goto(`/a/${a}`);
  await page.getByRole("button", { name: "Añadir título" }).click();
  const busca = page.getByLabel("Buscar serie o anime");
  await busca.pressSequentially("serial la", { delay: 40 });
  await page.getByRole("list", { name: "Lo que encontré" }).getByText("Serial Experiments Lain").waitFor();
  assert.ok(pedidas.length <= 2, `no pregunta en cada tecla: ${pedidas.join(" | ")}`);
  await page.getByRole("button", { name: /Serial Experiments Lain/ }).click();
  assert.equal(await page.getByLabel("Título", { exact: true }).inputValue(), "Serial Experiments Lain");
  await contexto.close();
});

test("los juegos y lo que se ve van por separado, y la elección se queda al recargar", { timeout: 90_000 }, async () => {
  const contexto = await entorno.contexto({ ...TELEFONO });
  const page = await contexto.newPage();
  const a = await area(page);
  await titulo(page, a, "Hades", "Juego", "Steam");
  await titulo(page, a, "Roma", "Película", "Netflix", "Quiero ver");
  await titulo(page, a, "Dark", "Serie", "Netflix");
  await page.goto(`/a/${a}`);
  const lista = page.locator(".v-lista .v-renglon b");
  await page.getByRole("heading", { name: "Tus títulos" }).waitFor();
  assert.deepEqual((await lista.allInnerTexts()).sort(), ["Dark", "Hades", "Roma"]);
  await page.getByRole("button", { name: "Juegos", exact: true }).click();
  await page.getByRole("heading", { name: "Seguir jugando" }).waitFor();
  assert.deepEqual(await lista.allInnerTexts(), ["Hades"]);
  assert.equal(await page.locator(".v-tarjeta").count(), 1);
  const alto = await page.getByRole("button", { name: "Juegos", exact: true }).evaluate((e) => e.getBoundingClientRect().height);
  assert.ok(alto >= 44, `el botón mide ${alto} px`);
  await page.reload();
  await page.getByRole("heading", { name: "Seguir jugando" }).waitFor();
  await page.getByRole("button", { name: "Series y películas" }).click();
  await page.getByRole("heading", { name: "Seguir viendo" }).waitFor();
  assert.deepEqual((await lista.allInnerTexts()).sort(), ["Dark", "Roma"]);
  if (process.env.CAPTURAS) await page.screenshot({ path: `${process.env.CAPTURAS}/ver-cat.png`, fullPage: true });
  assert.deepEqual(await revisarPantalla(page, { telefono: true }), []);
  await contexto.close();
});
