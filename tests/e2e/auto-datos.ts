import { readFileSync } from "node:fs";
import type { BrowserContext, Page } from "playwright-core";
import { accion, espacioPersonal } from "./entorno.ts";
import { fotoDePrueba } from "./fotos-de-prueba.ts";

// Autos inventados para las pruebas de las pantallas de Auto. El reloj de las acciones se fija en AHORA: «este mes» es diciembre de 2026.

export const AHORA = () => new Date("2026-12-22T18:00:00Z");
export const CAPTURAS = process.env.CAPTURAS ?? "";
export const TELEFONO = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 } as const;
export const ESCRITORIO = { viewport: { width: 1280, height: 860 }, deviceScaleFactor: 1 } as const;
export const ANCHO = { viewport: { width: 1840, height: 1000 }, deviceScaleFactor: 1 } as const;
export const TEMAS = ["claro", "oscuro"] as const;
export const VISTAS = [
  { nombre: "390", opciones: TELEFONO },
  { nombre: "1280", opciones: ESCRITORIO },
] as const;

/** Una foto para «foto propia»: la que se indique en FOTO_AUTO (nunca viaja en el repositorio) o un degradado hecho aquí. */
export const fotoDelAuto = (): { buffer: Buffer; mimeType: string; name: string } => {
  const ruta = process.env.FOTO_AUTO;
  return ruta ? { buffer: readFileSync(ruta), mimeType: "image/jpeg", name: "mi-auto.jpg" } : { buffer: fotoDePrueba([210, 150, 80], [40, 70, 120], 1800, 1100), mimeType: "image/png", name: "mi-auto.png" };
};

export async function crearArea(page: Page, nombre = "Auto"): Promise<string> {
  const { area } = await accion<{ area: string }>(page, "auto.crear_auto", { espacio: await espacioPersonal(page), nombre, motivo: "mis autos" });
  return area;
}

type Dato = Record<string, unknown>;
const definir = (page: Page, area: string, d: Dato) => accion(page, "auto.definir_auto", { area, moneda: "MXN", motivo: "mi auto", ...d });
const carga = (page: Page, area: string, auto: string, d: Dato) => accion(page, "auto.anotar_carga", { area, auto, motivo: "carga", ...d });

export const NORVIA = { nombre: "Norvia Alba", marca: "Norvia", variante: "Confort 2.0", anio: 2021, tipo: "Sedán", motor: "Gasolina", color: "Azul", tanque_l: 50, desde: "2021-03-01", placa: { numero: "NDO-20-21", franja: "VALLE", fondo: "Blanco", color_franja: "Vino", posicion: "Arriba" } };
export const MONTEAL = { nombre: "Monteal Cumbre", marca: "Monteal", variante: "Híbrida E", anio: 2024, tipo: "SUV", motor: "Híbrido enchufable", color: "Arena", tanque_l: 45, bateria_kwh: 12.5, consumo_ref: 20, tarifa_luz: "3.00", desde: "2024-04-10", placa: { numero: "NDO-30-24", franja: "SIERRA", fondo: "Crema", color_franja: "Verde", posicion: "Arriba" } };
export const LUMEA = { nombre: "Lumea Brisa", marca: "Lumea", variante: "Largo alcance", anio: 2025, tipo: "Hatchback", motor: "Eléctrico", color: "Naranja", bateria_kwh: 60, consumo_ref: 15, tarifa_luz: "3.00", desde: "2025-02-01", placa: { numero: "NDO-40-25", franja: "COSTA", fondo: "Blanco", color_franja: "Amarillo", posicion: "Abajo" } };
export const COBRE = { nombre: "Cobre Roja", marca: "Cobre", variante: "Doble cabina", anio: 2022, tipo: "Pickup", motor: "Diésel", color: "Rojo", tanque_l: 80, placa: { numero: "NDO-50-22", franja: "MESETA", fondo: "Amarillo", color_franja: "Negro", posicion: "Arriba" } };
export const FARO = { nombre: "Faro Blanca", marca: "Faro", variante: "Familiar", anio: 2023, tipo: "Van", motor: "Híbrido", color: "Blanco", tanque_l: 55, placa: { numero: "NDO-60-23", franja: "BAHÍA", fondo: "Azul claro", color_franja: "Azul", posicion: "Sin franja" } };
export const RAYO = { nombre: "Rayo Negra", marca: "Rayo", variante: "Ciudad 300", anio: 2020, tipo: "Moto", motor: "Gasolina", color: "Negro", tanque_l: 14, placa: { numero: "NDO-70-20", franja: "LLANO", fondo: "Verde claro", color_franja: "Verde", posicion: "Arriba" } };

/** Los tres autos del diseño: gasolina, híbrido enchufable y eléctrico, con cargas, servicios, trámites y un gasto. */
export async function sembrarTres(page: Page, area: string): Promise<void> {
  for (const d of [NORVIA, MONTEAL, LUMEA]) await definir(page, area, d);
  await carga(page, area, "Norvia Alba", { energia: "Gasolina", fecha: "2026-12-02", cantidad: 30, costo: "720.00", km: 30250, lleno: true });
  await carga(page, area, "Norvia Alba", { energia: "Gasolina", fecha: "2026-12-12", cantidad: 30, costo: "720.00", km: 30700, lleno: true });
  await carga(page, area, "Norvia Alba", { energia: "Gasolina", fecha: "2026-12-20", cantidad: 20, costo: "480.00", km: 31000, lleno: true });
  await carga(page, area, "Monteal Cumbre", { energia: "Gasolina", fecha: "2026-12-03", cantidad: 20, costo: "480.00", km: 31250, lleno: true });
  await carga(page, area, "Monteal Cumbre", { energia: "Carga en casa", fecha: "2026-12-13", bateria_ini: 15, bateria_fin: 95, km: 31400, km_bateria: 40 });
  await carga(page, area, "Monteal Cumbre", { energia: "Carga en casa", fecha: "2026-12-08", bateria_ini: 30, bateria_fin: 95, km: 31300, km_bateria: 40 });
  await carga(page, area, "Monteal Cumbre", { energia: "Gasolina", fecha: "2026-12-15", cantidad: 25, costo: "600.00", km: 31650, lleno: true });
  await carga(page, area, "Monteal Cumbre", { energia: "Carga pública", fecha: "2026-12-18", cantidad: 20, costo: "180.00", km: 31900, minutos: 40, lugar: "Plaza Norte", km_bateria: 150 });
  await carga(page, area, "Monteal Cumbre", { energia: "Carga en casa", fecha: "2026-12-20", bateria_ini: 15, bateria_fin: 95, km: 32000, km_bateria: 100 });
  await carga(page, area, "Lumea Brisa", { energia: "Carga pública", fecha: "2026-12-05", cantidad: 30, costo: "270.00", km: 8000, bateria_ini: 20, bateria_fin: 80 });
  await carga(page, area, "Lumea Brisa", { energia: "Carga en casa", fecha: "2026-12-14", cantidad: 36, km: 8240, bateria_ini: 20, bateria_fin: 80 });
  await carga(page, area, "Lumea Brisa", { energia: "Carga en casa", fecha: "2026-12-21", cantidad: 30, km: 8480, bateria_ini: 30, bateria_fin: 80 });
  await accion(page, "auto.anotar_gasto_auto", { area, auto: "Monteal Cumbre", que: "Lavado", costo: "120.00", fecha: "2026-12-10", motivo: "lavado" });
  const tramite = (auto: string, d: Dato) => accion(page, "auto.definir_tramite", { area, auto, motivo: "trámite", ...d });
  const servicio = (auto: string, d: Dato) => accion(page, "auto.definir_servicio", { area, auto, motivo: "servicio", ...d });
  await tramite("Norvia Alba", { tipo: "Verificación", vence: "2026-12-31", quien: "Centro de verificación" });
  await servicio("Norvia Alba", { que: "Servicio de los 50,000 km", cada_km: 50000, ultimo_km: 0, ultimo_fecha: "2021-03-01" });
  await tramite("Monteal Cumbre", { tipo: "Seguro", vence: "2027-01-15", costo: "12000.00", quien: "Seguros Faro" });
  await tramite("Monteal Cumbre", { tipo: "Verificación", estado: "No le toca", vence: "2032-01-01", nota: "Lo anotaste tú" });
  await tramite("Monteal Cumbre", { tipo: "Tenencia", vence: "2026-03-31", costo: "2000.00" });
  await accion(page, "auto.cumplir_tramite", { area, auto: "Monteal Cumbre", tramite: "Tenencia", fecha: "2026-03-05", siguiente_vence: "2027-03-31", motivo: "pagada" });
  await servicio("Monteal Cumbre", { que: "Rotar llantas", cada_km: 10000, ultimo_km: 23000, ultimo_fecha: "2026-01-10" });
  await servicio("Monteal Cumbre", { que: "Líquido de frenos", cada_meses: 24, ultimo_fecha: "2025-02-10" });
  await servicio("Monteal Cumbre", { que: "Aceite y filtros", cada_km: 10000, ultimo_km: 25000, ultimo_fecha: "2026-03-01" });
  await tramite("Lumea Brisa", { tipo: "Seguro", vence: "2027-04-01" });
  await servicio("Lumea Brisa", { que: "Rotar llantas", cada_km: 10000, ultimo_km: 0, ultimo_fecha: "2025-02-01" });
}

/** Los cinco motores, con sus siluetas: gasolina (moto), diésel (pickup), híbrido (van), enchufable (SUV) y eléctrico (hatchback). */
export async function sembrarCinco(page: Page, area: string): Promise<void> {
  for (const d of [RAYO, COBRE, FARO, MONTEAL, LUMEA]) await definir(page, area, d);
  await carga(page, area, "Rayo Negra", { energia: "Gasolina", fecha: "2026-12-04", cantidad: 8, costo: "190.00", km: 12000, lleno: true });
  await carga(page, area, "Rayo Negra", { energia: "Gasolina", fecha: "2026-12-18", cantidad: 8, costo: "190.00", km: 12400, lleno: true });
  await carga(page, area, "Cobre Roja", { energia: "Diésel", fecha: "2026-12-06", cantidad: 60, costo: "1500.00", km: 50000, lleno: true });
  await carga(page, area, "Cobre Roja", { energia: "Diésel", fecha: "2026-12-19", cantidad: 62, costo: "1550.00", km: 50620, lleno: true });
  await carga(page, area, "Faro Blanca", { energia: "Gasolina", fecha: "2026-12-07", cantidad: 40, costo: "960.00", km: 20000, lleno: true });
  await carga(page, area, "Faro Blanca", { energia: "Gasolina", fecha: "2026-12-17", cantidad: 38, costo: "912.00", km: 20600, lleno: true });
  await carga(page, area, "Monteal Cumbre", { energia: "Gasolina", fecha: "2026-12-03", cantidad: 20, costo: "480.00", km: 31250, lleno: true });
  await carga(page, area, "Monteal Cumbre", { energia: "Gasolina", fecha: "2026-12-15", cantidad: 25, costo: "600.00", km: 31650, lleno: true });
  await carga(page, area, "Monteal Cumbre", { energia: "Carga en casa", fecha: "2026-12-20", bateria_ini: 15, bateria_fin: 95, km: 32000, km_bateria: 100 });
  await carga(page, area, "Lumea Brisa", { energia: "Carga en casa", fecha: "2026-12-14", cantidad: 36, km: 8240, bateria_ini: 20, bateria_fin: 80 });
  await carga(page, area, "Lumea Brisa", { energia: "Carga en casa", fecha: "2026-12-21", cantidad: 30, km: 8480, bateria_ini: 30, bateria_fin: 80 });
}

/** Un auto suelto con foto propia, subida por el mismo camino que usa la pantalla. */
export async function ponerFoto(page: Page, auto: string): Promise<void> {
  const f = fotoDelAuto();
  const estado = await page.evaluate(
    async ([id, datos, tipo]) => {
      const bytes = Uint8Array.from(atob(datos as string), (c) => c.charCodeAt(0));
      const r = await fetch(`/api/ticket/${id}`, { method: "POST", credentials: "same-origin", headers: { "content-type": tipo as string }, body: bytes });
      return r.status;
    },
    [auto, f.buffer.toString("base64"), f.mimeType],
  );
  if (estado !== 204) throw new Error(`la foto no se guardó: ${estado}`);
}

export async function idDelAuto(page: Page, area: string, nombre: string): Promise<string> {
  const r = await accion<{ autos: { auto: string; nombre: string }[] }>(page, "auto.resumen_auto", { area, campos: ["autos"] });
  return r.autos.find((a) => a.nombre === nombre)!.auto;
}

/** Cosas que nunca deben pasar (los enlaces «estirados» —`.auto-enlace`— tienen por objetivo toda la tarjeta o el renglón, no su texto) en una pantalla: desborde horizontal y toques menores de 44 px en el teléfono. */
export async function revisarPantalla(page: Page, { telefono }: { telefono: boolean }): Promise<string[]> {
  return page.evaluate((movil) => {
    const faltas: string[] = [];
    const raiz = document.querySelector("dialog[open]") ?? document.getElementById("contenido") ?? document.body;
    if (document.documentElement.scrollWidth > innerWidth + 1) faltas.push(`desborda ${document.documentElement.scrollWidth} > ${innerWidth}`);
    for (const e of raiz.querySelectorAll<HTMLElement>("*")) {
      if (!e.checkVisibility() || e.closest("svg, .oculto-a-la-vista, .auto-recorte")) continue;
      const c = e.getBoundingClientRect();
      if (c.right > innerWidth + 1 && !e.closest(".auto-tipos")) faltas.push(`fuera ${e.className || e.tagName}`);
      if (movil && e.matches("button, a[href], input:not([type=hidden]):not([type=checkbox]):not([type=range]), select, summary") && c.height < 43.5 && !e.closest("svg") && !e.matches("a.atras, .auto-enlace, .auto-enlace-suave")) faltas.push(`toque ${Math.round(c.height)} «${(e.textContent || e.getAttribute("aria-label") || "").trim().slice(0, 24)}»`);
    }
    return [...new Set(faltas)];
  }, telefono);
}

export async function contextoYPagina(abrir: (o?: Parameters<import("playwright-core").Browser["newContext"]>[0]) => Promise<BrowserContext>, opciones: Parameters<import("playwright-core").Browser["newContext"]>[0]) {
  const contexto = await abrir(opciones);
  const page = await contexto.newPage();
  const errores: string[] = [];
  page.on("pageerror", (e) => errores.push(e.message));
  page.on("response", (r) => r.status() >= 400 && /\/acciones\//.test(r.url()) && r.status() !== 401 && errores.push(`${r.status()} ${r.url()}`));
  return { contexto, page, errores };
}

/** Una captura; en el teléfono la ventana crece hasta el contenido para que la barra de abajo quede al pie y no a media página. */
export async function captura(page: Page, nombre: string, opciones: { fullPage?: boolean } = {}): Promise<void> {
  if (!CAPTURAS) return;
  const completa = opciones.fullPage ?? true;
  const v = page.viewportSize();
  if (completa && v && v.width < 600) {
    await page.setViewportSize({ width: v.width, height: Math.max(v.height, await page.evaluate(() => document.documentElement.scrollHeight)) });
    await page.waitForTimeout(150);
    await page.screenshot({ path: `${CAPTURAS}/${nombre}.png` });
    await page.setViewportSize(v);
    return;
  }
  await page.screenshot({ path: `${CAPTURAS}/${nombre}.png`, fullPage: completa });
}
