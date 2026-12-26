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
      await page.getByRole("heading", { name: "Tus series y películas" }).waitFor();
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
  await page.getByRole("button", { name: "Jugar", exact: true }).click();
  await page.getByRole("button", { name: "Jugué" }).click();
  await page.getByRole("heading", { name: "Hades: ¿cuánto jugaste?" }).waitFor();
  await page.getByRole("button", { name: "90 min" }).click();
  await page.getByRole("button", { name: "Anotar" }).click();
  await page.getByText("90 minutos de «Hades» anotados").waitFor();
  const r = await accion<{ por_plataforma: { plataforma: string; costo_por_hora: string | null }[]; costo_por_hora: { pesos: string } | null }>(page, "ver.resumen_ver", { area: a });
  assert.equal(r.por_plataforma.find((p) => p.plataforma === "Steam")?.costo_por_hora, null, "sin cargo que coincida no se dice nada");
  assert.ok(r.costo_por_hora, "Netflix coincide con el cargo fijo");
  await page.getByRole("button", { name: "Ver", exact: true }).click();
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

const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");

test("ver y jugar van por separado: cada uno tiene su lista, su mes y su costo, y la elección se queda al recargar", { timeout: 90_000 }, async () => {
  const contexto = await entorno.contexto({ ...TELEFONO });
  const page = await contexto.newPage();
  await page.route("**/api/imagen/**", (r) => r.fulfill({ body: PNG, contentType: "image/png" }));
  const a = await area(page);
  await titulo(page, a, "Hades", "Juego", "Steam");
  await titulo(page, a, "Roma", "Película", "Netflix", "Quiero ver");
  await titulo(page, a, "Dark", "Serie", "Netflix");
  await accion(page, "ver.anotar_rato", { area: a, titulo: "Dark", minutos: 60, fecha: "2026-12-20", motivo });
  await accion(page, "ver.anotar_rato", { area: a, titulo: "Hades", minutos: 150, fecha: "2026-12-21", motivo });
  await page.goto(`/a/${a}`);
  const lista = page.locator(".v-lista .v-ficha-texto b");
  // al cambiar de Ver a Jugar la cifra rueda: su texto de verdad va en un span aparte
  const cifra = { innerText: () => page.locator(".losa-cifra .num").first().evaluate((n) => (n.querySelector(".oculto-a-la-vista") ?? n).textContent) };
  // abre en «Ver»: nada de juegos en la lista, el mes y la plataforma
  await page.getByRole("heading", { name: "Tus series y películas" }).waitFor();
  assert.deepEqual((await lista.allInnerTexts()).sort(), ["Dark", "Roma"]);
  assert.equal(await cifra.innerText(), "1");
  assert.equal(await page.getByRole("button", { name: "Todo", exact: true }).count(), 0);
  assert.equal(await page.locator(".v-plataformas").getByText("Steam", { exact: true }).count(), 0, "Steam es de jugar");
  await page.getByRole("button", { name: "Jugar", exact: true }).click();
  await page.getByRole("heading", { name: "Seguir jugando" }).waitFor();
  await page.locator(".v-lista h3").filter({ hasText: "Jugando" }).first().waitFor();
  assert.equal(await page.locator(".v-lista h3").filter({ hasText: /^Viendo/ }).count(), 0, "en juegos no dice «Viendo»");
  assert.deepEqual(await lista.allInnerTexts(), ["Hades"]);
  assert.equal(await page.locator(".v-tarjeta").count(), 1);
  assert.equal(await cifra.innerText(), "2.5");
  await page.getByText("Jugado este mes").waitFor();
  assert.equal(await page.locator(".v-plataformas").getByText("Netflix", { exact: true }).count(), 0, "Netflix es de ver");
  await page.locator(".v-plataformas").getByText("Steam", { exact: true }).waitFor();
  const alto = await page.getByRole("button", { name: "Jugar", exact: true }).evaluate((e) => e.getBoundingClientRect().height);
  assert.ok(alto >= 44, `el botón mide ${alto} px`);
  await page.reload();
  await page.getByRole("heading", { name: "Seguir jugando" }).waitFor();
  await page.getByRole("button", { name: "Ver", exact: true }).click();
  await page.getByRole("heading", { name: "Seguir viendo" }).waitFor();
  assert.deepEqual((await lista.allInnerTexts()).sort(), ["Dark", "Roma"]);
  assert.deepEqual(await revisarPantalla(page, { telefono: true }), []);
  await contexto.close();
});

test("las portadas se ven en tarjetas y rejilla: imagen si hay, carátula dibujada si no o si falla, filas parejas y se cambia desde la hoja", { timeout: 150_000 }, async () => {
  for (const esquema of ["claro", "oscuro"] as const) {
    for (const [nombre, vista, telefono] of [["390", TELEFONO, true], ["1280", ESCRITORIO, false]] as const) {
      const contexto = await entorno.contexto({ ...vista, colorScheme: esquema === "oscuro" ? "dark" : "light" });
      const page = await contexto.newPage();
      const errores: string[] = [];
      page.on("pageerror", (e) => errores.push(e.message));
      const a = await area(page);
      let roto = "";
      await page.route("**/api/imagen/**", (r) => (roto && r.request().url().includes(roto) ? r.fulfill({ status: 404, body: "" }) : r.fulfill({ body: PNG, contentType: "image/png" })));
      await page.route("https://img.prueba.test/**", (r) => r.fulfill({ body: PNG, contentType: "image/png" }));
      await page.route("**/api/v1/acciones/ver.buscar_titulo", (r) => r.fulfill({ json: { candidatos: [{ nombre: "Sin portada nueva", tipo: "Serie", anio: 2020, total_capitulos: 8, minutos_capitulo: 40, portada: "https://img.prueba.test/nueva.png", proximo: null, fuente: "TVmaze", enlace: null }], sin_respuesta: [] } }));
      const conPortada = (n: string, tipo: string, extra: Record<string, unknown> = {}) => accion(page, "ver.definir_titulo", { area: a, nombre: n, tipo, estado: "Viendo", portada: "https://img.prueba.test/p.png", motivo, ...extra });
      await conPortada("Dark", "Serie", { total_capitulos: 26 });
      await conPortada("Hades", "Juego", { plataforma: "Steam" });
      await conPortada("Otro juego roto", "Juego", { plataforma: "Steam" });
      await titulo(page, a, "Sin portada", "Película", "Netflix");
      await titulo(page, a, `${LARGO} 2`, "Serie", "Netflix", "Terminado");
      for (let i = 1; i <= 5; i++) await titulo(page, a, `Serie ${i}`, "Serie", "Netflix", "Quiero ver");
      for (const n of ["Dark", "Hades"]) await accion(page, "ver.anotar_rato", { area: a, titulo: n, minutos: 60, fecha: "2026-12-20", motivo });
      const res = await accion<{ titulos: { id: string; nombre: string }[] }>(page, "ver.resumen_ver", { area: a });
      roto = res.titulos.find((t) => t.nombre === "Otro juego roto")!.id;
      await page.goto(`/a/${a}`);
      await page.getByRole("heading", { name: "Tus series y películas" }).waitFor();
      // con portada: una imagen con su texto alternativo; sin ella: la carátula dibujada del mismo tamaño
      const dark = page.locator(".v-lista img[alt='Dark']");
      await dark.waitFor();
      await page.waitForFunction(() => [...document.querySelectorAll<HTMLImageElement>(".v-lista img")].every((i) => i.complete && i.naturalWidth > 0));
      assert.equal(await page.locator(".v-tarjeta img[alt='Dark']").count(), 1, "«Seguir viendo» también lleva la portada");
      const dibujo = page.locator(".v-lista .v-car-dibujo[aria-label='Sin portada']");
      assert.equal(await dibujo.count(), 1);
      const [a1, a2] = [await dark.evaluate((e) => e.parentElement!.getBoundingClientRect()), await dibujo.evaluate((e) => e.getBoundingClientRect())];
      assert.ok(Math.abs(a1.height - a2.height) < 1 && Math.abs(a1.width - a2.width) < 1, "la carátula dibujada mide lo mismo que la portada");
      assert.ok((await dark.getAttribute("loading")) === "lazy" && (await dark.getAttribute("width")) !== null);
      // las fichas de una misma fila miden lo mismo
      const filas = await page.locator(".v-rejilla").evaluateAll((gs) => gs.flatMap((g) => { const por = new Map<number, number[]>(); for (const li of g.children) { const c = li.getBoundingClientRect(); por.set(Math.round(c.top), [...(por.get(Math.round(c.top)) ?? []), Math.round(c.height)]); } return [...por.values()].filter((h) => Math.max(...h) - Math.min(...h) > 1); }));
      assert.deepEqual(filas, [], "filas parejas");
      assert.deepEqual(await revisarPantalla(page, { telefono }), [], "ver");
      await captura(page, `ver-portadas-ver-${nombre}-${esquema}`);
      await page.getByRole("button", { name: "Jugar", exact: true }).click();
      await page.getByRole("heading", { name: "Tus juegos" }).waitFor();
      assert.equal(await page.locator(".v-lista img[alt='Hades']").count(), 1);
      // una imagen que no carga se cambia por la carátula dibujada
      await page.locator(".v-lista .v-car-dibujo[aria-label='Otro juego roto']").waitFor();
      assert.equal(await page.locator(".v-lista img[alt='Otro juego roto']").count(), 0);
      assert.deepEqual(await revisarPantalla(page, { telefono }), [], "jugar");
      await captura(page, `ver-portadas-jugar-${nombre}-${esquema}`);
      if (esquema === "claro" && nombre === "390") {
        // la hoja: una dirección sin https se rechaza; una buena y una de la búsqueda se guardan
        await page.getByRole("button", { name: "Ver", exact: true }).click();
        await page.locator(".v-ficha", { hasText: "Sin portada" }).click();
        const hoja = page.getByRole("dialog", { name: "Sin portada" });
        await hoja.getByLabel("Portada (dirección https)").fill("http://inseguro.test/p.png");
        await hoja.getByRole("button", { name: "Guardar" }).click();
        await hoja.getByRole("alert").waitFor();
        await hoja.getByLabel("Portada (dirección https)").fill("");
        await hoja.getByRole("button", { name: "Buscar portada" }).click();
        await hoja.getByRole("list", { name: "Lo que encontré" }).getByRole("button", { name: /Sin portada nueva/ }).click();
        assert.equal(await hoja.getByLabel("Portada (dirección https)").inputValue(), "https://img.prueba.test/nueva.png");
        assert.deepEqual(await revisarPantalla(page, { telefono }), [], "hoja");
        await hoja.getByRole("button", { name: "Guardar" }).click();
        await page.locator(".v-lista img[alt='Sin portada']").waitFor();
        const r = await accion<{ titulos: { nombre: string; portada: string | null }[] }>(page, "ver.resumen_ver", { area: a });
        assert.equal(r.titulos.find((t) => t.nombre === "Sin portada")!.portada, "https://img.prueba.test/nueva.png");
      }
      await contexto.close();
      assert.deepEqual(errores, []);
    }
  }
});
