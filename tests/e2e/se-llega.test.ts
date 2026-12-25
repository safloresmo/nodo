import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Page } from "playwright-core";
import { type Entorno, accion, espacioPersonal, levantar, registrarse, usuarioNuevo } from "./entorno.ts";

// Una persona que no conoce la app: en un teléfono, desde Inicio, con solo lo que se ve (enlaces y menús de un toque),
// y a lo más tres toques. Cada ruta importante de la app debe estar al alcance; si no, la prueba las lista.
let entorno: Entorno;
let hora = "19";
before(async () => {
  // el Inicio ofrece «Planea tu día» por la mañana y «Cierra tu día» desde las 18:00: la prueba vive la tarde y luego la mañana
  const hoy = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Mexico_City" }).format(new Date());
  entorno = await levantar({ ahora: () => new Date(`${hoy}T${hora}:00:00-06:00`) });
});
after(() => entorno?.parar());

const TOQUES = 3;
const motivo = "prueba";
const ID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g;

/** Las áreas de la persona y un par de registros para que existan las fichas. */
async function sembrar(page: Page) {
  const espacio = await espacioPersonal(page);
  const areas: Record<string, string> = {};
  for (const [clave, id, extra] of [["finanzas", "finanzas.crear_finanzas", {}], ["trabajo", "trabajo.crear_trabajo", { partes: ["turnos", "tareas", "nomina"] }], ["salud", "salud.crear_salud", {}], ["casa", "casa.crear_casa", {}], ["proyectos", "proyectos.crear_proyectos", {}], ["deseados", "deseados.crear_deseados", {}], ["impuestos", "impuestos.crear_impuestos", {}], ["ver", "ver.crear_ver", {}], ["auto", "auto.crear_auto", {}], ["viajes", "viajes.crear_viajes", {}], ["mascotas", "mascotas.crear_mascotas", {}], ["estudio", "estudio.crear_estudio", {}], ["recetario", "recetario.agregar_recetario", { sinNombre: true }]] as const) {
    const r = await accion<{ area: string }>(page, id, { espacio, ...("sinNombre" in extra ? {} : { nombre: clave[0]!.toUpperCase() + clave.slice(1), motivo }), ...("partes" in extra ? extra : {}) });
    areas[clave] = r.area;
  }
  await accion(page, "auto.definir_auto", { area: areas.auto, nombre: "Norvia", marca: "Norvia", anio: 2021, tipo: "Sedán", motor: "Gasolina", moneda: "MXN", motivo });
  await accion(page, "trabajo.definir_empleo", { area: areas.trabajo, nombre: "Taller", moneda: "MXN", periodo_pago: "Semanal", motivo });
  await accion(page, "ver.definir_titulo", { area: areas.ver, nombre: "Dark", tipo: "Serie", plataforma: "Netflix", estado: "Viendo", motivo });
  await accion(page, "mascotas.definir_mascota", { area: areas.mascotas, nombre: "Luna", especie: "Perro", motivo });
  await accion(page, "estudio.definir_libro", { area: areas.estudio, titulo: "Pedro Páramo", autor: "Juan Rulfo", paginas: 144, estado: "Leyendo", motivo });
  await accion(page, "viajes.definir_viaje", { area: areas.viajes, destino: "Oaxaca", salida: "2027-02-10", regreso: "2027-02-15", moneda: "MXN", motivo });
  await accion(page, "nucleo.guardar_documento", { tipo: "ine", vence: "2030-01-01" });
  await accion(page, "personas.guardar_persona", { nombre: "Marta", circulo: 1 });
  await accion(page, "casa.anadir_cosa", { area: areas.casa, nombre: "Cafetera", cuarto: "Cocina", motivo });
  await accion(page, "casa.anadir_planta", { area: areas.casa, nombre: "Pothos", tipo: "colgante", cuarto: "Sala", motivo });
  return areas;
}

/** Las rutas que una persona espera poder abrir. Cada una es un patrón sobre la dirección (los ids se escriben :id). */
function importantes(a: Record<string, string>): [string, string][] {
  const en = (clave: string, ...resto: string[]): [string, string][] => resto.map((r) => [`${clave}${r ? ` ${r}` : ""}`, `/a/${a[clave]}${r ? `/${r}` : ""}`]);
  return [
    ["Cierra tu día", "/tu-dia/cierre"], ["Tu semana", "/semana"], ["Tu año", "/anio"],
    ["Yo", "/yo"], ["Yo: seguridad", "/yo/seguridad"], ["Yo: mis datos", "/yo/datos"],
    ["Documentos", "/documentos"], ["Un documento", "/documentos/:id"], ["Personas", "/personas"], ["Una persona", "/personas/:id"], ["Recuerdos", "/recuerdos"], ["Espacios", "/espacios"],
    ["Integraciones", "/integraciones"], ...["asistentes", "programacion", "widgets", "enlaces", "webhooks", "homeassistant", "extensiones", "servicios", "api", "llaves"].map((x): [string, string] => [`Integraciones: ${x}`, `/integraciones/${x}`]),
    ...en("finanzas", "", "movimientos", "vence", "mes", "tarjeta", "notas", ...["proyecciones", "deudas", "ingresos", "suscripciones", "inversiones", "rendimientos", "tandas", "amigos", "semanas", "telefono"].map((x) => `finanzas/${x}`)),
    ...en("trabajo", "", "trabajo/toca", "notas"),
    ...en("salud", "", ...["hoy", "peso", "entrenos", "alimentacion", "habitos", "agenda", "meta-de-comida", "animo", "medicinas", "botiquin"].map((x) => `salud/${x}`), "resumen-cita", "notas"),
    ...en("casa", "", "casa/inventario", "casa/inventario/:id", "casa/plantas", "casa/plantas/:id", "notas"),
    ...en("proyectos", "", "notas"), ...en("deseados", "", "regalar", "notas"), ...en("impuestos", ""),
    ...en("auto", "", "auto/:id"), ...en("viajes", "", "viajes/:id"), ...en("mascotas", "", "mascota/:id"), ...en("estudio", ""), ...en("ver", ""),
    ...en("recetario", "", "recetario/recetas", "recetario/mias", "recetario/crear"),
  ];
}

const plantilla = (ruta: string) => ruta.replace(/[#?].*$/, "").replace(/\/$/, "").replace(ID, ":id") || "/";
/** La llave de una página al explorar: su forma, con el id del área conservado (cada área tiene sus propios enlaces). */
const llave = (ruta: string) => {
  const sinId = ruta.replace(/[#?].*$/, "").replace(/\/$/, "") || "/";
  const m = /^\/a\/([^/]+)(.*)$/.exec(sinId);
  return m ? `/a/${m[1]}${(m[2] ?? "").replace(ID, ":id")}` : sinId.replace(ID, ":id");
};

test("desde Inicio, a 390 y con toques, cada ruta importante se alcanza en tres toques o menos", { timeout: 120_000 }, async (t) => {
  const contexto = await entorno.contexto({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, colorScheme: "dark" });
  const page = await contexto.newPage();
  await registrarse(page, usuarioNuevo("llega"));
  await page.waitForURL("**/");
  const areas = await sembrar(page);

  /** Los enlaces que una persona ve ahora: con caja, no ocultos y dentro del ancho de la pantalla. */
  const visibles = () =>
    page.evaluate(() => [...document.querySelectorAll<HTMLAnchorElement>("a[href^='/']")]
      .filter((a) => { const r = a.getBoundingClientRect(); return r.width > 0 && r.height > 0 && a.checkVisibility() && r.right > 0 && r.left < innerWidth && !a.closest("[inert]"); })
      .map((a) => a.getAttribute("href")!));
  /** Un toque a un menú (resumen de «más opciones», botones que despliegan) y los enlaces que aparecen. */
  const desplegables = async () => {
    const nuevos: string[] = [];
    const botones = page.locator("summary, button[aria-expanded='false'], button[aria-haspopup]");
    for (let i = 0, n = Math.min(await botones.count(), 10); i < n; i++) {
      const b = botones.nth(i);
      if (!(await b.isVisible())) continue;
      const antes = new Set(await visibles());
      await b.click({ timeout: 1500 }).catch(() => {});
      nuevos.push(...(await visibles()).filter((h) => !antes.has(h)));
      await page.keyboard.press("Escape");
    }
    return nuevos;
  };

  const toques = new Map<string, { n: number; via: string }>([["/", { n: 0, via: "Inicio" }]]);
  const vistas = new Set<string>();
  let frontera = ["/"];
  for (let n = 0; n < TOQUES; n++) {
    const siguiente: string[] = [];
    for (const ruta of frontera) {
      if (!vistas.has(llave(ruta))) {
        vistas.add(llave(ruta));
        await page.goto(ruta);
        await page.locator("#contenido, main").first().waitFor();
        await page.waitForFunction(() => !document.querySelector(".cargando")).catch(() => {});
        // el renglón del día llega con su propia lectura: en una máquina lenta no está a los 150 ms
        if (ruta === "/") await page.locator("a[href='/tu-dia/cierre']").first().waitFor({ timeout: 10_000 });
        await page.waitForTimeout(150);
        const enlaces = [...(await visibles()), ...(n < TOQUES - 1 ? await desplegables() : [])];
        for (const h of enlaces) {
          const k = llave(h);
          if (/^\/(api|e\/|c\/|entrar|registro)/.test(k) || toques.has(k)) continue;
          toques.set(k, { n: n + 1, via: `${toques.get(llave(ruta))!.via} > ${h}` });
          siguiente.push(h);
        }
      }
    }
    frontera = siguiente;
  }

  const alcanzadas = new Set([...toques.keys()].map(plantilla));
  const faltan = importantes(areas).filter(([, ruta]) => !alcanzadas.has(plantilla(ruta)));
  t.diagnostic(`páginas exploradas: ${vistas.size}; rutas alcanzadas: ${alcanzadas.size}`);
  assert.deepEqual(faltan.map(([nombre, ruta]) => `${nombre} (${ruta.replace(ID, ":id")})`), [], `no se alcanzan en ${TOQUES} toques desde Inicio`);

  // por la mañana, desde Inicio y a un toque, se planea el día
  hora = "09";
  await page.goto("/");
  await page.getByRole("link", { name: "Planea tu día" }).click();
  await page.getByRole("heading", { name: "Planea tu día", level: 1 }).waitFor();
  await contexto.close();
});
