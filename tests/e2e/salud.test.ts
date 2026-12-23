import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, test } from "node:test";
import { Llavero } from "@nodo/db";
import { catalogo, configurarConexiones } from "@nodo/nucleo";
import { type ConnectorDef, createConnectorRegistry, defineConnector } from "@nodo/plugin-sdk";
import type { Page } from "playwright-core";
import { type Entorno, accion, espacioPersonal, levantar, registrarse, usuarioNuevo } from "./entorno.ts";

// Un Hevy falso en 127.0.0.1: conectar y probar la llave no sale a internet.
const HOST = "api.hevy-falso.test";
let servicio: http.Server;
let entorno: Entorno;
before(async () => {
  servicio = http.createServer((req, res) => {
    req.resume();
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ workout_count: 2 }));
  });
  await new Promise<void>((r) => servicio.listen(0, "127.0.0.1", r));
  const puerto = (servicio.address() as AddressInfo).port;
  const hevy: ConnectorDef = defineConnector({ ...catalogo.get("hevy")!, base: () => `http://${HOST}:${puerto}`, dominios: [HOST] });
  configurarConexiones({
    llavero: Llavero.efimero(),
    registro: createConnectorRegistry([...[...catalogo.values()].filter((c) => c.id !== "hevy"), hevy]),
    red: { esquemas: ["http", "https"], puertos: [puerto, 443], direccionesPermitidas: ["127.0.0.1"], resolver: async () => [{ address: "127.0.0.1", family: 4 }], tiempoMs: 3000 },
  });
  entorno = await levantar();
});
after(async () => {
  await entorno?.parar();
  await new Promise((r) => servicio.close(r));
});

const MOVIL = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } as const;
const dia = (n: number) => new Intl.DateTimeFormat("en-CA").format(new Date(Date.now() + n * 86_400_000));

/** Nada más ancho que la pantalla, tampoco con un menú o una hoja abiertos. */
const desborde = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - innerWidth);

async function conTrabajador(page: Page) {
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
  await page.evaluate(async () => {
    for (let i = 0; i < 50 && !(await caches.keys()).some((k) => k.startsWith("nodo-cascaron-")); i++) await new Promise((r) => setTimeout(r, 100));
  });
}
const resumen = (page: Page, area: string, campos?: string[]) => accion(page, "salud.resumen_salud", { area, ...(campos ? { campos } : {}) });

/** Una persona con su área de Salud ya creada por la API. */
async function conSalud(page: Page, prefijo: string) {
  await registrarse(page, usuarioNuevo(prefijo));
  await page.getByRole("heading", { name: "Inicio" }).waitFor();
  const s = await accion(page, "salud.crear_salud", { espacio: await espacioPersonal(page), motivo: "mi salud" });
  return s as { area: string; colecciones: Record<string, string> };
}
const registros = async (page: Page, coleccion: string) => (await accion(page, "nucleo.leer_registros", { coleccion, limite: 100 })).registros as { datos: Record<string, any> }[];

test("crear Salud desde la plantilla, pesarse tres días y ver la tendencia, marcar hábitos y registrar un entrenamiento (teléfono)", async () => {
  const contexto = await entorno.contexto(MOVIL);
  const page = await contexto.newPage();
  const errores: string[] = [];
  page.on("pageerror", (e) => errores.push(e.message));
  await registrarse(page, usuarioNuevo("salud"));

  // la plantilla de Salud es la del módulo: dice lo que trae y abre la página «Hoy»
  await page.getByRole("button", { name: /^Salud/ }).click();
  const ficha = page.getByRole("dialog");
  await ficha.getByRole("region", { name: "Lo que trae Salud" }).getByText("Peso y medidas", { exact: true }).waitFor();
  await ficha.getByRole("button", { name: "Crear área" }).click();
  await page.waitForURL(/\/a\/[^/]+\/salud\/hoy$/);
  const area = page.url().split("/a/")[1]!.split("/")[0]!;
  await page.getByRole("heading", { level: 1, name: "Salud" }).waitFor();
  await page.getByRole("link", { name: "Entrenos", exact: true }).waitFor();
  await page.getByText("Aún no tienes hábitos").waitFor({ state: "attached" }).catch(() => {});
  await page.getByText(/Todavía no hay pesajes/).waitFor();

  // tres pesajes en nueve días, cada uno con su fecha, desde el botón de la página
  const pesarse = async (kilos: string, fecha: string) => {
    await page.getByRole("button", { name: "Pesarme" }).first().click();
    const hoja = page.getByRole("dialog", { name: "Pesarme" });
    await hoja.getByLabel("Peso (kg)").fill(kilos);
    await hoja.getByLabel("Fecha").fill(fecha);
    await hoja.getByRole("button", { name: "Guardar" }).click();
    await page.getByRole("dialog", { name: "Pesarme" }).waitFor({ state: "detached" });
  };
  await page.getByRole("link", { name: "Peso", exact: true }).click();
  await pesarse("80,5", dia(-8));
  await page.getByText(/Peso guardado: 80\.5 kg · aún sin tendencia/).waitFor();
  // con un solo pesaje se dice por qué no hay tendencia y no se pinta una línea
  await page.getByText("Todavía no hay tendencia").waitFor();
  assert.equal(await page.getByRole("region", { name: "Tu peso y su tendencia" }).count(), 0);
  await pesarse("80.0", dia(-4));
  await page.getByText("Todavía no hay tendencia").waitFor();
  await pesarse("79.5", dia(0));
  await page.getByText("Peso en tendencia").waitFor();
  await page.locator(".sal-dos-pesos").getByText("Tu último peso").waitFor();
  assert.equal(await page.getByText("Todavía no hay tendencia").count(), 0);
  const r = await resumen(page, area, ["peso"]);
  assert.equal(r.peso.estado, "ok");
  assert.equal(r.peso.puntos.length, 3);
  assert.ok(await desborde(page) <= 0, "la página de Peso no cabe en el teléfono");

  // hábitos: una casilla grande por hábito; se guardan los de hoy
  await page.getByRole("link", { name: "Hábitos", exact: true }).click();
  // sin marcas aún hay un renglón por hábito, además del botón de la cabecera que abre la hoja
  await page.getByRole("button", { name: "Marcar hoy" }).first().click();
  const habitos = page.getByRole("dialog", { name: "Hábitos de hoy" });
  const alto = await habitos.getByText("Tomé agua").evaluate((e) => e.closest("label")!.getBoundingClientRect().height);
  assert.ok(alto >= 44, `la casilla mide ${alto}px`);
  await habitos.getByLabel("Tomé agua").check({ force: true });
  await habitos.getByLabel("Me moví").check({ force: true });
  await habitos.getByRole("button", { name: "Guardar" }).click();
  await page.getByText("Hábitos de hoy: 2 de 4").waitFor();
  const h = (await resumen(page, area, ["habitos"])).habitos as { clave: string; marcado_hoy: boolean | null }[];
  assert.deepEqual(h.filter((x) => x.marcado_hoy).map((x) => x.clave).sort(), ["agua", "movimiento"]);
  // un hábito nuevo es una casilla nueva
  await page.getByRole("button", { name: "Añadir un hábito" }).click();
  await page.getByRole("dialog", { name: "Nuevo hábito" }).getByLabel("¿Qué quieres cumplir?").fill("Meditar 10 minutos");
  await page.getByRole("dialog", { name: "Nuevo hábito" }).getByRole("button", { name: "Guardar" }).click();
  await page.getByText("Meditar 10 minutos").first().waitFor();

  // entrenamiento con dos ejercicios desde el «+» (la captura rápida)
  await page.getByRole("button", { name: "Captura rápida" }).click();
  await page.getByRole("button", { name: "Registrar un entrenamiento" }).click();
  const e = page.getByRole("dialog", { name: "Entrenamiento" });
  await e.getByLabel("Nombre").first().fill("Sentadilla");
  await e.getByLabel("Kilos de la serie 1").fill("60");
  await e.getByLabel("Repeticiones de la serie 1").fill("8");
  await e.getByRole("button", { name: "Otra igual" }).click();
  assert.equal(await e.getByLabel("Kilos de la serie 2").inputValue(), "60");
  await e.getByRole("button", { name: "Añadir ejercicio" }).click();
  const segundo = e.getByRole("group", { name: "Ejercicio 2" });
  await segundo.getByLabel("Nombre").fill("Press banca");
  await segundo.getByLabel("Kilos de la serie 1").fill("40");
  await segundo.getByLabel("Repeticiones de la serie 1").fill("10");
  // controles de 44 px y campos de 16 px en el teléfono
  const medidas = await e.evaluate((d) => [...d.querySelectorAll("input:not([type=hidden]), select, button")].filter((x) => (x as HTMLElement).offsetParent).map((x) => ({ n: (x.getAttribute("aria-label") ?? x.textContent ?? "").slice(0, 24), h: x.getBoundingClientRect().height, f: Number.parseFloat(getComputedStyle(x).fontSize), t: x.tagName })));
  for (const m of medidas) {
    assert.ok(m.h >= 43.5, `«${m.n}» mide ${m.h}px`);
    if (m.t !== "BUTTON") assert.ok(m.f >= 16, `«${m.n}» tiene letra de ${m.f}px`);
  }
  assert.ok(await desborde(page) <= 0, "la hoja del entrenamiento no cabe");
  await e.getByRole("button", { name: "Guardar" }).click();
  await page.getByText(/Entrenamiento guardado: 2 ejercicios, 3 series/).waitFor();
  const ent = (await resumen(page, area, ["entrenamiento"])).entrenamiento;
  assert.equal(ent.esta_semana.sesiones, 1);
  assert.equal(ent.esta_semana.series, 3);
  // la próxima vez el ejercicio se reconoce y ofrece lo de la última vez
  await page.getByRole("button", { name: "Captura rápida" }).click();
  await page.getByRole("button", { name: "Registrar un entrenamiento" }).click();
  await page.getByRole("dialog", { name: "Entrenamiento" }).getByLabel("Nombre").first().fill("Sentadilla");
  await page.getByRole("button", { name: /^Como la última vez: 2 series/ }).click();
  assert.equal(await page.getByRole("dialog", { name: "Entrenamiento" }).getByLabel("Repeticiones de la serie 2").inputValue(), "8");
  await page.getByRole("dialog", { name: "Entrenamiento" }).getByRole("button", { name: "Cancelar" }).click();

  assert.deepEqual(errores, []);
  await contexto.close();
});

test("sin señal: pesarme y marcar hábitos quedan por enviar y al volver llegan una sola vez", async () => {
  const contexto = await entorno.contexto(MOVIL);
  const page = await contexto.newPage();
  const s = await conSalud(page, "salred");
  await page.goto("/");
  await conTrabajador(page);
  // con señal, para que queden guardados los hábitos que pide la hoja
  await page.getByRole("button", { name: "Captura rápida" }).click();
  await page.getByRole("button", { name: "Marcar hábitos de hoy" }).click();
  await page.getByRole("dialog", { name: "Hábitos de hoy" }).getByLabel("Tomé agua").waitFor({ state: "attached" });
  await page.getByRole("dialog", { name: "Hábitos de hoy" }).getByRole("button", { name: "Cancelar" }).click();

  await contexto.setOffline(true);
  await page.reload();
  await page.getByText(/Sin conexión · datos de hace/).waitFor();
  await page.getByRole("button", { name: "Captura rápida" }).click();
  await page.getByRole("button", { name: "Pesarme" }).click();
  const hoja = page.getByRole("dialog", { name: "Pesarme" });
  await hoja.getByLabel("Peso (kg)").fill("80.0");
  await hoja.getByRole("button", { name: "Guardar" }).click();
  await page.getByText("Sin conexión: el peso se enviará cuando vuelva la señal").waitFor();
  await page.getByText("Por enviar: 1").waitFor();

  await page.getByRole("button", { name: "Captura rápida" }).click();
  await page.getByRole("button", { name: "Marcar hábitos de hoy" }).click();
  const habitos = page.getByRole("dialog", { name: "Hábitos de hoy" });
  await habitos.getByLabel("Tomé agua").check({ force: true });
  await habitos.getByRole("button", { name: "Guardar" }).click();
  await page.getByText("Por enviar: 2").waitFor();

  // recargar sin señal no pierde nada, y al volver llega cada cosa una vez
  await page.reload();
  await page.getByText("Por enviar: 2").waitFor();
  await contexto.setOffline(false);
  await page.getByText(/Por enviar: \d/).waitFor({ state: "detached", timeout: 20_000 });
  const pesos = await registros(page, s.colecciones.pesajes!);
  assert.equal(pesos.length, 1);
  assert.equal(pesos[0]!.datos.kilos, 80);
  const dias = await registros(page, s.colecciones.habitos!);
  assert.equal(dias.length, 1);
  assert.equal(dias[0]!.datos.agua, true);
  await contexto.close();
});

test("traer desde otra área: se ensaya, dice lo que se convierte y lo que no, se aplica y se deshace", async () => {
  const contexto = await entorno.contexto(MOVIL);
  const page = await contexto.newPage();
  const s = await conSalud(page, "traer");
  const espacio = await espacioPersonal(page);
  // un área genérica inventada, como la que deja la importación de la aplicación anterior
  const vieja = await accion(page, "nucleo.crear_area", { espacio, nombre: "Mi salud vieja", modulo: "salud", motivo: "prueba" });
  const col = async (clave: string, campos: object) => (await accion(page, "nucleo.crear_coleccion", { area: vieja.area, clave, nombre: clave, campos, motivo: "prueba" })).coleccion as string;
  const pes = await col("pesajes", { fecha: { tipo: "fecha" }, peso: { tipo: "numero" } });
  const hab = await col("habitos", { dia: { tipo: "fecha" }, agua: { tipo: "booleano" }, meditar: { tipo: "booleano" } });
  const bit = await col("bitacora_diaria", { fecha: { tipo: "fecha" }, energia: { tipo: "entero" } });
  const poner = (coleccion: string, datos: object[]) => accion(page, "nucleo.crear_registros", { coleccion, registros: datos.map((d, i) => ({ datos: d, huella: `yo|${coleccion}|${i}` })), motivo: "prueba" });
  await poner(pes, [{ fecha: dia(-12), peso: 80 }, { fecha: dia(-6), peso: 79.5 }, { fecha: dia(-1), peso: 79 }]);
  await poner(hab, [{ dia: dia(-1), agua: true, meditar: true }]);
  await poner(bit, [{ fecha: dia(-1), energia: 4 }, { fecha: dia(-2), energia: 3 }]);

  await page.goto(`/a/${s.area}/salud/conexiones`);
  await page.getByRole("link", { name: "Traer datos desde otra área" }).click();
  const seccion = page.getByRole("region", { name: "Traer desde otra área" });
  await seccion.getByLabel("Traer desde").selectOption({ label: /Mi salud vieja/ as never }).catch(async () => seccion.getByLabel("Traer desde").selectOption({ index: 0 }));
  await seccion.getByRole("button", { name: "Revisar qué se traería" }).click();
  const informe = seccion.getByRole("region", { name: "Lo que se traería" });
  await informe.getByRole("row", { name: /Pesajes\s+3\s+0/ }).waitFor();
  await informe.getByText(/2 registros de «bitacora_diaria»: sin equivalente/).waitFor();
  await informe.getByText(/«meditar» no tiene casilla/).waitFor();
  // el ensayo no escribió nada
  assert.equal((await registros(page, s.colecciones.pesajes!)).length, 0);
  assert.ok(await desborde(page) <= 0);

  await informe.getByRole("button", { name: /^Traer 4 registros/ }).click();
  await page.getByText("Ya está aquí").waitFor();
  assert.equal((await registros(page, s.colecciones.pesajes!)).length, 3);
  assert.equal((await registros(page, s.colecciones.habitos!)).length, 1);

  await page.getByRole("button", { name: "Deshacer lo que se trajo" }).click();
  await page.getByText("Ya está aquí").waitFor({ state: "detached" });
  assert.equal((await registros(page, s.colecciones.pesajes!)).length, 0);
  await contexto.close();
});

test("Hevy se conecta con una llave desde el área, con su área de destino, y Withings y FatSecret no se ofrecen sin su aplicación", async () => {
  const contexto = await entorno.contexto(MOVIL);
  const page = await contexto.newPage();
  const s = await conSalud(page, "hevy");
  await page.goto(`/a/${s.area}/salud/conexiones`);
  await page.getByRole("heading", { name: "Hevy", exact: true }).waitFor();
  // sin su aplicación registrada y sin ser operador, Withings y FatSecret no se ofrecen
  assert.equal(await page.getByRole("heading", { name: "Withings", exact: true }).count(), 0);
  assert.equal(await page.getByRole("heading", { name: "FatSecret", exact: true }).count(), 0);
  assert.equal(await page.getByText("Todavía no disponible en este servidor").count(), 0);
  await page.getByRole("button", { name: "Conectar con una llave" }).click();
  const hoja = page.getByRole("dialog", { name: "Conectar Hevy" });
  assert.match(await hoja.getByLabel("Dónde guardar lo que traiga").innerText(), /Salud/);
  await hoja.getByLabel("Llave").fill("llave-de-prueba-hevy-123");
  await hoja.getByRole("button", { name: "Conectar y probar" }).click();
  await hoja.getByRole("button", { name: "Listo" }).waitFor();
  await hoja.getByRole("button", { name: "Listo" }).click();
  await page.getByText(/Aún no sincroniza/).waitFor();
  await page.getByRole("button", { name: "Sincronizar ahora" }).click();
  await page.getByText(/Se pidió la sincronización/).waitFor();
  const { conexiones } = await accion(page, "nucleo.listar_conexiones", {});
  assert.equal(conexiones.find((c: any) => c.conector === "hevy").area, s.area);
  await contexto.close();
});

test("un hábito de «3 veces por semana»: se elige al añadirlo, el anillo usa su meta y la hoja dice «N de 3 esta semana»", async () => {
  const contexto = await entorno.contexto(MOVIL);
  const page = await contexto.newPage();
  const { area } = await conSalud(page, "semanal");
  await page.goto(`${entorno.url}/a/${area}/salud/habitos`);
  await page.getByRole("button", { name: "Añadir un hábito" }).click();
  const nuevo = page.getByRole("dialog", { name: "Nuevo hábito" });
  await nuevo.getByLabel("¿Qué quieres cumplir?").fill("Leer");
  await nuevo.getByLabel("¿Cada cuánto?").selectOption({ label: "3 veces por semana" });
  await nuevo.getByRole("button", { name: "Guardar" }).click();
  await page.getByText("0 de 3 esta semana").waitFor();
  const leer = ((await resumen(page, area, ["habitos"])).habitos as { etiqueta: string; meta_semanal: number | null }[]).find((x) => x.etiqueta === "Leer");
  assert.equal(leer?.meta_semanal, 3);
  // la hoja de marcar lo dice con la cuenta de la semana, y al marcar sube
  await page.getByRole("button", { name: "Marcar hoy" }).first().click();
  const hoja = page.getByRole("dialog", { name: "Hábitos de hoy" });
  await hoja.getByText("0 de 3 esta semana").waitFor();
  await hoja.getByLabel("Leer").check({ force: true });
  await hoja.getByText("1 de 3 esta semana").waitFor();
  await hoja.getByRole("button", { name: "Guardar" }).click();
  await page.getByText("1 de 3 esta semana").first().waitFor();
  assert.ok(await desborde(page) <= 0, "la página de Hábitos no cabe en el teléfono");
  await contexto.close();
});
