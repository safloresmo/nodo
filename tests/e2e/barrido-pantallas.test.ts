import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { after, before, test } from "node:test";
import type { Page } from "playwright-core";
import { revisarAFondo } from "./auto-datos.ts";
import { sembrarTodo, type Sembrado } from "./datos-ricos.ts";
import { type Entorno, accion, espacioPersonal, levantar, registrarse, usuarioNuevo } from "./entorno.ts";

// El barrido: cada ruta de la app y sus diálogos principales, en teléfono y escritorio, en claro y oscuro, buscando texto que se sale
// de su caja, cajas fuera de la ventana, botones encimados, toques chicos y poco contraste. Una guarda permanente.

/** Lo que se deja pasar a propósito: el patrón se busca en «ruta: falta»; cada uno dice por qué. */
const PERMITIDO: [RegExp, string][] = [
  [/span\.(cm|cal)-(num|texto)/, "los días de otro mes del calendario van atenuados a propósito"],
  [/texto rebasa span «(ene|feb|mar|abr|may|jun|jul|ago|sep|oct|nov|dic)»/, "el mes del mapa de calor invade unas columnas vacías: está lejos de la siguiente etiqueta"],
  [/span\.logo-inicial/, "la inicial va en el color propio de la marca del cobro, que no se puede cambiar"],
];

const FILTRO = process.env.BARRIDO_RUTAS ? new RegExp(process.env.BARRIDO_RUTAS) : null;
const CAPTURAS = process.env.BARRIDO_CAPTURAS ?? "";
const VISTAS = [
  { nombre: "390", ancho: 390, alto: 844, telefono: true },
  { nombre: "1280", ancho: 1280, alto: 800, telefono: false },
] as const;
// en GitHub solo el teléfono en claro (con sus diálogos): el barrido completo tarda unos 15 min; BARRIDO_COMPLETO=1 lo corre entero
const CORTO = Boolean(process.env.CI) && !process.env.BARRIDO_COMPLETO;

let entorno: Entorno;
let sembrado: Sembrado;
let page: Page;
const rutas: string[] = [];

before(async () => {
  entorno = await levantar();
  const contexto = await entorno.contexto({ viewport: { width: 390, height: 844 }, hasTouch: true });
  page = await contexto.newPage();
  await registrarse(page, usuarioNuevo("barrido"));
  await page.getByRole("heading", { name: "Inicio" }).waitFor();
  sembrado = await sembrarTodo(page);
  const espacio = sembrado.espacio;
  const motivo = "datos de muestra";
  // nombres largos, a propósito
  const largo = await accion<{ area: string }>(page, "nucleo.crear_area", { espacio, nombre: "Una área con un nombre larguísimo que no cabe en una sola línea del teléfono", motivo });
  await accion(page, "nucleo.crear_tablero", { area: largo.area, nombre: "Un tablero con un nombre también larguísimo para probar el desborde", definicion: { bloques: [] }, motivo });
  const auto = await accion<{ area: string }>(page, "auto.crear_auto", { espacio, nombre: "Auto", motivo });
  await accion(page, "auto.definir_auto", { area: auto.area, nombre: "Norvia Alba con un apodo largo de verdad", marca: "Norvia", anio: 2021, tipo: "Sedán", motor: "Gasolina", tanque_l: 50, moneda: "MXN", motivo });
  await accion(page, "auto.anotar_carga", { area: auto.area, auto: "Norvia Alba con un apodo largo de verdad", energia: "Gasolina", fecha: "2026-12-02", cantidad: 30, costo: "720.00", km: 30250, lleno: true, motivo });
  const mascotas = await accion<{ area: string }>(page, "mascotas.crear_mascotas", { espacio, nombre: "Mascotas", motivo });
  await accion(page, "mascotas.definir_mascota", { area: mascotas.area, nombre: "Firulais Segundo de la Casa", especie: "Perro", color: "Arena", nacimiento: "2023-04-12", motivo });
  const imp = await accion<{ area: string }>(page, "impuestos.crear_impuestos", { espacio, nombre: "Impuestos", motivo });
  const deseos = await accion<{ area: string }>(page, "deseados.crear_deseados", { espacio, nombre: "Por comprar", motivo });
  void deseos;
  const ver = await accion<{ area: string }>(page, "ver.crear_ver", { espacio, nombre: "Ver y jugar", motivo }).catch(() => null);
  const { areas } = await accion<{ areas: { area: string; modulo?: string; nombre: string }[] }>(page, "nucleo.listar_areas", {});

  rutas.push("/", "/semana", "/tu-dia", "/tu-dia/cierre", "/anio", "/espacios", `/espacios/${espacio}`, "/invitaciones", "/documentos", "/personas", "/recuerdos", "/compartir", "/apple-salud", "/siri");
  for (const s of ["", "/seguridad", "/datos"]) rutas.push(`/yo${s}`);
  for (const s of ["", "/asistentes", "/programacion", "/aplicaciones", "/asistentes/muse", "/asistentes/grok", "/programacion/claude-code", "/widgets", "/enlaces", "/homeassistant", "/webhooks", "/extensiones", "/servicios", "/api", "/llaves", "/autorizar"]) rutas.push(`/integraciones${s}`);
  for (const a of areas) {
    const base = `/a/${a.area}`;
    rutas.push(base, `${base}/notas`, `${base}/colecciones`);
    const { tableros } = await accion<{ tableros: { tablero: string }[] }>(page, "nucleo.listar_tableros", { area: a.area });
    for (const t of tableros) rutas.push(`${base}/${t.tablero}`);
    if (a.modulo === "finanzas") for (const p of ["vence", "mes", "tarjeta", "movimientos", "resumen-cita", ...["inversiones", "deudas", "ingresos", "suscripciones", "proyecciones", "rendimientos", "tandas", "amigos", "semanas", "costos", "telefono"].map((p) => `finanzas/${p}`)]) rutas.push(`${base}/${p}`);
    if (a.modulo === "salud") for (const p of ["meta-de-comida", "animo", "medicinas", "gastos", "botiquin", "hoy", "peso", "entrenos", "alimentacion", "habitos", "agenda", "conexiones"]) rutas.push(`${base}/salud/${p}`);
    if (a.modulo === "casa") for (const p of ["cuartos", "plantas", "inventario"]) rutas.push(`${base}/casa/${p}`);
    if (a.modulo === "trabajo") for (const p of ["fondo", "toca", "toca/utilidades", "toca/si-te-vas"]) rutas.push(`${base}/trabajo/${p}`);
    if (a.modulo === "recetario") rutas.push(`${base}/recetario`);
  }
  void imp; void ver; void auto; void mascotas;
  // fichas de viaje, auto y mascota por su nombre
  const viaje = await accion<{ viajes?: { viaje: string }[] }>(page, "viajes.resumen_viajes", { area: sembrado.areas.viajes, campos: ["viajes"] }).catch(() => ({}) as { viajes?: { viaje: string }[] });
  for (const v of viaje.viajes ?? []) rutas.push(`/a/${sembrado.areas.viajes}/viajes/${v.viaje}`);
  const autos = await accion<{ autos?: { auto: string }[] }>(page, "auto.resumen_auto", { area: auto.area, campos: ["autos"] });
  for (const x of autos.autos ?? []) rutas.push(`/a/${auto.area}/auto/${x.auto}`);
  const masc = await accion<{ mascotas?: { mascota: string }[] }>(page, "mascotas.resumen_mascotas", { area: mascotas.area, campos: ["mascotas"] }).catch(() => ({}) as { mascotas?: { mascota: string }[] });
  for (const x of masc.mascotas ?? []) rutas.push(`/a/${mascotas.area}/mascota/${x.mascota}`);
});
after(() => entorno?.parar());

/** Abre, uno por uno, los botones que suelen abrir un diálogo o menú, revisa y cierra. */
async function conDialogos(vista: (typeof VISTAS)[number], ruta: string, nombre: string, informe: Map<string, string[]>): Promise<void> {
  const nombres = await page.locator("main button, main summary").evaluateAll((bs) =>
    bs.filter((b) => (b as HTMLElement).checkVisibility() && /^(Nuev|Añadir|Anotar|Crear|Agregar|Editar|Administrar|\+|Más opciones|Compartir|Invitar|Conectar)/.test((b.textContent || b.getAttribute("aria-label") || "").trim()))
      .slice(0, 5)
      .map((b) => (b.textContent || b.getAttribute("aria-label") || "").trim()),
  );
  for (const n of new Set(nombres)) {
    await page.goto(ruta);
    await page.getByText(/^Cargando/).waitFor({ state: "hidden", timeout: 4000 }).catch(() => {});
    const boton = page.locator("main button, main summary").filter({ hasText: n }).or(page.locator(`main [aria-label="${n}"]`)).first();
    if (!(await boton.isVisible().catch(() => false))) continue;
    await boton.click({ timeout: 2000 }).catch(() => {});
    await page.waitForTimeout(250);
    const abierto = (await page.locator("dialog[open]").count()) > 0 || (await page.locator("details[open] > summary").count()) > 0;
    if (!abierto) continue;
    const faltas = await revisarAFondo(page, { telefono: vista.telefono });
    if (faltas.length) await anotar(informe, `${nombre} ▸ «${n}»`, faltas);
    await page.keyboard.press("Escape");
  }
}

async function anotar(informe: Map<string, string[]>, donde: string, faltas: string[]) {
  const buenas = faltas.filter((f) => !PERMITIDO.some(([re]) => re.test(`${donde}: ${f}`)));
  if (!buenas.length) return;
  informe.set(donde, buenas);
  if (CAPTURAS) {
    mkdirSync(CAPTURAS, { recursive: true });
    const v = page.viewportSize()!;
    await page.screenshot({ path: `${CAPTURAS}/${donde.replace(/[^a-z0-9]+/gi, "_").slice(0, 120)}.png`, fullPage: v.width > 600 }).catch(() => {});
  }
}

test("ninguna pantalla desborda, encima botones ni pierde contraste", { timeout: 1_800_000 }, async () => {
  const informe = new Map<string, string[]>();
  let pantallas = 0;
  for (const vista of CORTO ? VISTAS.filter((v) => v.ancho < 600) : VISTAS) {
    await page.setViewportSize({ width: vista.ancho, height: vista.alto });
    for (const tema of CORTO ? (["claro"] as const) : (["claro", "oscuro"] as const)) {
      await page.emulateMedia({ colorScheme: tema === "oscuro" ? "dark" : "light", reducedMotion: "reduce" });
      for (const ruta of rutas.filter((r) => !FILTRO || FILTRO.test(r))) {
        await page.goto(ruta);
        await page.getByText(/^Cargando/).waitFor({ state: "hidden", timeout: 4000 }).catch(() => {});
        await page.waitForTimeout(150);
        await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => {}))));
        const donde = `${vista.nombre} ${tema} ${ruta.replace(/[0-9a-f]{8}-[0-9a-f-]{27}/g, "·")}`;
        pantallas++;
        const faltas = await revisarAFondo(page, { telefono: vista.telefono });
        if (faltas.length) await anotar(informe, donde, faltas);
        // los diálogos se revisan una vez por vista y tema en rutas con botones de alta
        if (tema === "claro") await conDialogos(vista, ruta, donde, informe);
      }
    }
  }
  console.log(`barrido: ${rutas.length} rutas, ${pantallas} pantallas`);
  for (const [donde, faltas] of informe) console.log(`\n${donde}\n  - ${faltas.slice(0, 12).join("\n  - ")}`);
  assert.equal(informe.size, 0, `${informe.size} pantallas con problemas`);
});
