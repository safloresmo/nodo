import { DomainError } from "@nodo/core";
import { type Pool, type WidgetLink, withActor } from "@nodo/db";
import { type Registry, runAction } from "@nodo/plugin-sdk";

// Los widgets de Nodo (los siete del iPhone): el servidor calcula lo mínimo que cada uno pinta y solo manda lo que la persona dejó ver.
// Lo que no se debe mostrar no viaja: sin la casilla de importes no hay ni una cantidad de dinero en el JSON, sin la de medicinas ningún
// nombre de medicina, y con `?p=bloqueo` (la pantalla de bloqueo) ninguna de las dos, digan lo que digan las casillas.
// Las formas del dibujo (la tira de días, los puntos de las tomas) van como fracciones o conteos: no dicen cuánto es.

export const WIDGET_NODO_VERSION = 2;
export type Pantalla = "inicio" | "bloqueo";
const MAX_FOTO = 700 * 1024;

type Estado = "ok" | "vacio" | "sin_acceso" | "error";
export interface WidgetNodo {
  v: typeof WIDGET_NODO_VERSION;
  clase: string;
  nombre: string;
  estado: Estado;
  actualizado: string;
  refrescar_seg: number;
  /** Ruta de la web que abre el toque. */
  abrir: string | null;
  /** Lo que el servidor dejó fuera por privacidad: el guion lo dice («Importes ocultos»), no lo adivina. */
  oculto: { importes: boolean; medicinas: boolean };
  /** Con estado «vacio»: qué decir. */
  mensaje: { titulo: string; detalle: string } | null;
  foto: boolean;
  datos: Record<string, unknown> | null;
  /** Solo en «Según la hora»: `clase` es la que eligió por la hora y el guion la dibuja como esa. */
  segun_hora?: true;
}

interface Actor {
  userId: string;
  keyId?: string;
}
/** Lo que hace falta para calcular un widget: el enlace de verdad, o la vista previa de la persona (sin llave). */
export type Origen = Pick<WidgetLink, "userId" | "nombre" | "clase" | "areaId" | "conImportes" | "conMedicinas"> & { keyId: string | null };
interface Ctx {
  pool: Pool;
  registry: Registry;
  actor: Actor;
  w: Origen;
  importes: boolean;
  medicinas: boolean;
  zona: string;
  ahora: Date;
}

const MESES = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];
const MESES_LARGOS = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
const SEMANA = ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"];
const SEMANA_CORTA = ["dom", "lun", "mar", "mié", "jue", "vie", "sáb"];

const sumar = (iso: string, n: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const dow = (iso: string) => new Date(`${iso}T00:00:00Z`).getUTCDay();
const entre = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);
const recortar = (t: unknown, n: number) => {
  const s = String(t ?? "").replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, " ").replace(/\s+/g, " ").trim();
  return s.length <= n ? s : `${s.slice(0, n - 1).trimEnd()}…`;
};
const dinero = (n: number, moneda = "MXN") => new Intl.NumberFormat("es-MX", { style: "currency", currency: moneda, maximumFractionDigits: Number.isInteger(n) ? 0 : 2 }).format(n);

function reloj(zona: string, ahora: Date) {
  const f = (o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-GB", { timeZone: zona, ...o }).format(ahora);
  const hoy = new Intl.DateTimeFormat("en-CA", { timeZone: zona }).format(ahora);
  const hora = f({ hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  return { hoy, hora, minutos: Number(hora.slice(0, 2)) * 60 + Number(hora.slice(3)) };
}

/** El instante en que son `hora` de `dia` en `zona`. */
function instante(dia: string, hora: string, zona: string): Date {
  const adivina = Date.parse(`${dia}T${hora}:00Z`);
  const parte = (t: number) => {
    const p = Object.fromEntries(new Intl.DateTimeFormat("en-GB", { timeZone: zona, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" }).formatToParts(new Date(t)).map((x) => [x.type, x.value]));
    return Date.parse(`${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:${p.second}Z`);
  };
  return new Date(adivina - (parte(adivina) - adivina));
}

const accion = (c: Ctx, nombre: string, entrada: Record<string, unknown>) => runAction(c.pool, c.registry, c.actor, nombre, entrada) as Promise<Record<string, any>>;

type Parcial = Pick<WidgetNodo, "estado" | "mensaje" | "datos"> & Partial<Pick<WidgetNodo, "refrescar_seg" | "abrir" | "foto" | "clase" | "segun_hora">>;
const vacio = (titulo: string, detalle: string, abrir: string | null = null): Parcial => ({ estado: "vacio", mensaje: { titulo, detalle }, datos: null, abrir });

// ---- Puedes gastar --------------------------------------------------------------------------------------------------------------

/** El dinero libre día por día (como la tira de Finanzas): cae con cada pago y el último día es la cifra de arriba. */
function tira(base: number, restas: { fecha: string | null; monto: number }[], hoy: string): number[] {
  const sinFecha = restas.filter((r) => !r.fecha).reduce((a, r) => a + r.monto, 0);
  const conFecha = restas.filter((r) => r.fecha);
  const ultimo = conFecha.reduce((a, r) => (r.fecha! > a ? r.fecha! : a), hoy);
  const n = Math.min(Math.max(0, entre(hoy, ultimo)), 45);
  let queda = base - sinFecha;
  return Array.from({ length: n + 1 }, (_, i) => {
    const fecha = sumar(hoy, i);
    queda -= conFecha.filter((r) => (i === n ? r.fecha! >= fecha : r.fecha === fecha) || (i === 0 && r.fecha! < fecha)).reduce((a, r) => a + r.monto, 0);
    return queda;
  });
}

/** Hasta `max` barras: si hay más días se toman repartidos, siempre con el primero y el último. */
function muestrear<T>(xs: T[], max: number): T[] {
  if (xs.length <= max) return xs;
  return Array.from({ length: max }, (_, i) => xs[Math.round((i * (xs.length - 1)) / (max - 1))]!);
}

async function puedes(c: Ctx): Promise<Parcial> {
  const abrir = `/a/${c.w.areaId}`;
  const r = await accion(c, "finanzas.resumen", { area: c.w.areaId, campos: ["puedes_gastar"] });
  const hoy: string = r.hoy ?? reloj(c.zona, c.ahora).hoy;
  // las acciones dan el dinero en pesos como texto («450.00»)
  const crudo = r.puedes_gastar as { disponible: string; puedes: string; por_dia: string | null; proximo_ingreso: { fecha: string } | null; restas: { fecha: string | null; monto: string }[] } | null;
  const p = crudo && { proximo_ingreso: crudo.proximo_ingreso, disponible: Number(crudo.disponible), puedes: Number(crudo.puedes), por_dia: crudo.por_dia === null ? null : Number(crudo.por_dia), restas: crudo.restas.map((x) => ({ fecha: x.fecha, monto: Number(x.monto) })) };
  if (!p) return vacio("Aún no hay cuentas de diario", "Anota tu efectivo o tu cuenta de débito en Finanzas.", abrir);
  if (!p.proximo_ingreso) return vacio("Falta saber cuándo cobras", "Tócalo para anotar tu próximo ingreso.", abrir);
  const dias = tira(p.disponible, p.restas, hoy);
  const mayor = Math.max(...dias, p.disponible, 1);
  const menor = Math.min(...dias, 0);
  const forma = muestrear(dias, 14).map((v) => Math.round(((v - menor) / Math.max(mayor - menor, 1)) * 100) / 100);
  const hastaDia = entre(hoy, p.proximo_ingreso.fecha);
  const f = p.proximo_ingreso.fecha;
  return {
    estado: "ok",
    mensaje: null,
    abrir,
    refrescar_seg: 1800,
    datos: {
      negativo: p.puedes < 0,
      sin_margen: p.por_dia === null || p.por_dia <= 0,
      dias_al_pago: hastaDia,
      hasta_texto: `${SEMANA[dow(f)]} ${Number(f.slice(8))}`,
      forma,
      ...(c.importes ? { por_dia: p.por_dia === null ? null : dinero(Math.floor(p.por_dia)), total: dinero(Math.trunc(p.puedes)) } : {}),
    },
  };
}

// ---- Próximos pagos -------------------------------------------------------------------------------------------------------------

async function pagos(c: Ctx): Promise<Parcial> {
  const abrir = `/a/${c.w.areaId}/vence`;
  const r = await accion(c, "finanzas.resumen", { area: c.w.areaId, campos: ["vence"] });
  const hoy: string = r.hoy ?? reloj(c.zona, c.ahora).hoy;
  const v = (r.vence as { concepto: string; fecha: string; monto: string | null; moneda?: string | null; vencido?: boolean }[]).filter((x) => x.fecha).map((x) => ({ ...x, monto: x.monto === null || x.monto === undefined ? null : Number(x.monto) })).sort((a, b) => a.fecha.localeCompare(b.fecha));
  if (!v.length) return vacio("Nada por pagar en 30 días", "Lo que anotes en Finanzas sale aquí.", abrir);
  const limite = sumar(hoy, 6);
  const semana = v.filter((x) => x.fecha <= limite);
  const monedas = new Set(semana.map((x) => x.moneda ?? "MXN"));
  const renglon = (x: (typeof v)[number]) => ({
    dia: Number(x.fecha.slice(8)),
    mes: MESES[Number(x.fecha.slice(5, 7)) - 1],
    fecha: x.fecha,
    concepto: recortar(x.concepto, 40),
    vencido: x.vencido === true || x.fecha < hoy,
    ...(c.importes && x.monto !== null ? { monto: dinero(x.monto, x.moneda ?? "MXN") } : {}),
  });
  return {
    estado: "ok",
    mensaje: null,
    abrir,
    refrescar_seg: 3600,
    datos: {
      n_semana: semana.length,
      n: v.length,
      pagos: v.slice(0, 8).map(renglon),
      ...(c.importes && monedas.size === 1 && semana.length ? { total_semana: dinero(semana.reduce((a, x) => a + (x.monto ?? 0), 0), [...monedas][0]) } : {}),
    },
  };
}

// ---- Sigue tu toma --------------------------------------------------------------------------------------------------------------

const COLORES_DE_PASTILLA: Record<string, string> = { Blanco: "#F4F5F6", Azul: "#2F6FB0", Rosa: "#E7A9B6", Ámbar: "#E5A32E", Verde: "#5E9A6B", Rojo: "#B8423A" };

async function toma(c: Ctx): Promise<Parcial> {
  const abrir = `/a/${c.w.areaId}/medicinas`;
  const r = await accion(c, "salud.resumen_medicinas", { area: c.w.areaId });
  const aspecto = new Map((r.medicinas as { registro: string; forma?: string | null; color?: string | null }[]).map((m) => [m.registro, m]));
  const hoy = (r.tomas_hoy ?? []) as { medicina: string; nombre: string; hora: string; estado: "pendiente" | "tomada" | "omitida"; cantidad: number }[];
  if (!r.disponible || !aspecto.size || !hoy.length) return vacio("Sin tomas para hoy", "Las medicinas que anotes en Salud salen aquí.", abrir);
  const { minutos, hoy: dia } = reloj(c.zona, c.ahora);
  const mostrarNombre = c.medicinas;
  const tomas = hoy.map((t) => {
    const a = aspecto.get(t.medicina);
    return { hora: t.hora, estado: t.estado, piezas: Math.min(Math.round(t.cantidad) || 1, 4), forma: recortar(a?.forma ?? "", 20) || null, color: COLORES_DE_PASTILLA[a?.color ?? ""] ?? COLORES_DE_PASTILLA.Blanco, ...(mostrarNombre ? { nombre: recortar(t.nombre, 40) } : {}) };
  });
  const pendientes = tomas.filter((t) => t.estado === "pendiente");
  const siguiente = pendientes[0] ?? null;
  const horas = [...new Set(tomas.map((t) => t.hora))];
  const hechas = horas.filter((h) => tomas.filter((t) => t.hora === h).every((t) => t.estado !== "pendiente")).length;
  // se refresca a la hora de la siguiente toma (o en 15 minutos si ya pasó), y no antes de un minuto
  const cuando = siguiente ? Math.round((instante(dia, siguiente.hora, c.zona).getTime() - c.ahora.getTime()) / 1000) : 6 * 3600;
  return {
    estado: "ok",
    mensaje: null,
    abrir,
    refrescar_seg: Math.min(Math.max(cuando > 0 ? cuando : 900, 60), 6 * 3600),
    datos: {
      tomas: tomas.slice(0, 12),
      siguiente: siguiente ? { hora: siguiente.hora, tarde: Number(siguiente.hora.slice(0, 2)) * 60 + Number(siguiente.hora.slice(3)) < minutos } : null,
      horas: horas.length,
      hechas,
      listo: !siguiente,
    },
  };
}

// ---- Súper ----------------------------------------------------------------------------------------------------------------------

async function superDeCasa(c: Ctx): Promise<Parcial> {
  const abrir = `/a/${c.w.areaId}`;
  const r = await accion(c, "casa.resumen_casa", { area: c.w.areaId, campos: ["super"] });
  const pendientes = (r.super?.pendientes ?? []) as { cosa: string; cantidad: string | null }[];
  if (!pendientes.length) return vacio("Todo comprado", "La lista está vacía.", abrir);
  return { estado: "ok", mensaje: null, abrir, refrescar_seg: 900, datos: { n: pendientes.length, cosas: pendientes.slice(0, 9).map((p) => ({ cosa: recortar(p.cosa, 40), cantidad: p.cantidad ? recortar(p.cantidad, 14) : null })) } };
}

// ---- Hoy comes ------------------------------------------------------------------------------------------------------------------

const MOMENTOS: Record<string, string> = { desayuno: "Hoy desayunas", comida: "Hoy comes", cena: "Hoy cenas" };

async function menu(c: Ctx) {
  const r = await accion(c, "casa.resumen_casa", { area: c.w.areaId, campos: ["menu"], menu_dias: 5 });
  return { disponible: r.menu_disponible !== false, hoy: r.hoy as string, menu: (r.menu ?? []) as { fecha: string; momento: string; nombre: string; receta: string | null }[] };
}

async function comida(c: Ctx): Promise<Parcial> {
  const abrir = `/a/${c.w.areaId}`;
  const m = await menu(c);
  if (!m.disponible || !m.menu.length) return vacio("Sin menú todavía", "Lo que planees en Casa sale aquí.", abrir);
  const hoyMenu = m.menu.filter((x) => x.fecha === m.hoy);
  const orden = ["desayuno", "comida", "cena"];
  const principal = hoyMenu.sort((a, b) => orden.indexOf(a.momento) - orden.indexOf(b.momento))[hoyMenu.length > 1 ? 1 : 0] ?? null;
  const despues = m.menu.filter((x) => x.fecha > m.hoy && x.momento === (principal?.momento ?? "comida")).slice(0, 3);
  if (!principal && !despues.length) return vacio("Nada planeado", "Planea tus comidas en Casa.", abrir);
  const foto = principal?.receta ? true : false;
  return {
    estado: "ok",
    mensaje: null,
    abrir,
    refrescar_seg: 3600,
    foto,
    datos: {
      hoy: principal ? { titulo: MOMENTOS[principal.momento] ?? "Hoy comes", nombre: recortar(principal.nombre, 50) } : null,
      despues: despues.map((x) => ({ dia: SEMANA_CORTA[dow(x.fecha)], nombre: recortar(x.nombre, 40) })),
    },
  };
}

// ---- Tu auto --------------------------------------------------------------------------------------------------------------------

const COLORES_DE_AUTO: Record<string, string> = { Arena: "#C9B79C", Blanco: "#F1F2F3", Plata: "#B8BEC4", Grafito: "#4A5058", Negro: "#1F2226", Rojo: "#B8423A", Naranja: "#D9772B", Azul: "#2F6FB0", Verde: "#4F8A62" };

async function autos(c: Ctx) {
  const r = await accion(c, "auto.resumen_auto", { area: c.w.areaId, campos: ["autos", "lo_que_sigue"] });
  return { autos: (r.autos ?? []) as { auto: string; nombre: string; tipo: string | null; color: string | null; con_foto: boolean; motor: string }[], sigue: (r.lo_que_sigue ?? []) as { auto: string; texto: string; fecha: string | null; dias: number | null; faltan_km: number | null; vencido: boolean }[] };
}

async function auto(c: Ctx): Promise<Parcial> {
  const abrir = `/a/${c.w.areaId}`;
  const { autos: as, sigue } = await autos(c);
  const a = as[0];
  if (!a) return vacio("Aún no hay un auto", "Anota el tuyo en Auto.", abrir);
  const s = sigue.find((x) => x.auto === a.auto) ?? sigue[0] ?? null;
  return {
    estado: "ok",
    mensaje: null,
    abrir,
    refrescar_seg: 3600,
    foto: a.con_foto,
    datos: {
      nombre: recortar(a.nombre, 30),
      tipo: (a.tipo ?? "Sedán").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase(),
      color: COLORES_DE_AUTO[a.color ?? ""] ?? COLORES_DE_AUTO.Azul,
      siguiente: s ? { texto: recortar(s.texto, 40), dias: s.dias, vencido: s.vencido, faltan_km: s.faltan_km } : null,
    },
  };
}

// ---- Tu día ---------------------------------------------------------------------------------------------------------------------

// Lo que se enseña de «Hoy»: lo que tiene hora y lo que queda por hacer. Nada con cifras ni nombres de medicinas sin permiso.
const DE_MEDICINAS = new Set(["toma", "surtir", "caduca_botiquin"]);
const NO_SE_ENSENA = new Set(["racha", "nota_del_dia", "amigos", "conexion"]);
/** Sin la casilla de importes solo pasa lo que no habla de dinero por su tipo; los textos de otros tipos a veces traen cifras («Llevas $24,645.00…»). */
const SIN_DINERO = new Set(["trabajo_turno", "cita", "proyecto_tarea", "proyecto_hito", "proyecto_dormido", "casa_turno", "casa_vence", "casa_super", "viajes_parada", "viajes_salida", "viajes_documento", "mascota_cuidado", "mascota_alimento", "vence", "trabajo_pago"]);
const CIFRA_DE_DINERO = /[$€£]|\b(?:MXN|USD|EUR)\b|\d[\d,]*\.\d{2}\b/i;

/** ¿Va este renglón de «Hoy» en el widget, con estas casillas? */
export function esMostrable(r: { tipo: string; texto: string; detalle?: string }, importes: boolean, medicinas: boolean): boolean {
  if (NO_SE_ENSENA.has(r.tipo)) return false;
  if (!medicinas && DE_MEDICINAS.has(r.tipo)) return false;
  if (importes) return true;
  return SIN_DINERO.has(r.tipo) && !CIFRA_DE_DINERO.test(`${r.texto} ${r.detalle ?? ""}`);
}

async function dia(c: Ctx): Promise<Parcial> {
  const r = await accion(c, "nucleo.hoy", {});
  const hoy: string = r.fecha;
  const renglones = (r.renglones as { tipo: string; texto: string; detalle?: string; hora?: string; fecha: string; urgencia: string; monto?: string; ir: string; area: string }[]).filter((x) => esMostrable(x, c.importes, c.medicinas));
  const eventos = renglones.filter((x) => x.hora && x.fecha === hoy).sort((a, b) => a.hora!.localeCompare(b.hora!));
  const resto = renglones.filter((x) => !(x.hora && x.fecha === hoy));
  const pieza = (x: (typeof renglones)[number]) => ({ texto: recortar(x.texto, 50), ...(x.detalle ? { detalle: recortar(x.detalle, 40) } : {}), ...(c.importes && x.monto ? { monto: recortar(x.monto, 20) } : {}) });
  const f = new Date(`${hoy}T00:00:00Z`);
  const datos = {
    semana: SEMANA[f.getUTCDay()]!.replace(/^./, (l) => l.toUpperCase()),
    dia: f.getUTCDate(),
    mes: MESES_LARGOS[f.getUTCMonth()],
    eventos: eventos.slice(0, 6).map((x) => ({ hora: x.hora, ...pieza(x) })),
    pendientes: resto.slice(0, 6).map(pieza),
    por_hacer: resto.length,
    mas: Math.max(0, eventos.length - 6),
  };
  if (!eventos.length && !resto.length) return { ...vacio("Día libre", "No tienes nada pendiente hoy."), datos };
  // al día siguiente de cada evento cambia el widget: se refresca cuando empieza el próximo
  const { hora } = reloj(c.zona, c.ahora);
  const proximo = eventos.find((x) => x.hora! > hora);
  const seg = proximo ? Math.round((instante(hoy, proximo.hora!, c.zona).getTime() - c.ahora.getTime()) / 1000) : 3600;
  return { estado: "ok", mensaje: null, abrir: "/", refrescar_seg: Math.min(Math.max(seg, 120), 3600), datos };
}

// ---- Según la hora --------------------------------------------------------------------------------------------------------------

// Cada franja da sus opciones en orden: la primera que tenga algo que decir es la que se dibuja; «dia» siempre cierra la lista.
const FRANJAS_DE_HORA = [5, 11, 16, 21];
const DE_MODULO: Record<string, string> = { toma: "salud", comida: "casa", super: "casa", pagos: "finanzas" };

/** Los segundos hasta el siguiente cambio de franja en la hora local de la persona, entre 15 y 60 minutos. */
function hastaLaFranja(c: Ctx): number {
  const { hoy, minutos } = reloj(c.zona, c.ahora);
  const h = FRANJAS_DE_HORA.find((x) => x * 60 > minutos);
  const siguiente = instante(h === undefined ? sumar(hoy, 1) : hoy, `${String(h ?? FRANJAS_DE_HORA[0]).padStart(2, "0")}:00`, c.zona);
  return Math.min(Math.max(Math.round((siguiente.getTime() - c.ahora.getTime()) / 1000), 900), 3600);
}

async function segunHora(c: Ctx): Promise<Parcial> {
  const h = Math.floor(reloj(c.zona, c.ahora).minutos / 60);
  const opciones = h >= 5 && h < 11 ? ["toma", "dia"] : h >= 11 && h < 16 ? ["comida", "dia"] : h >= 16 && h < 21 ? ["super", "pagos", "dia"] : ["dia"];
  const areas = ((await accion(c, "nucleo.listar_areas", {})).areas ?? []) as { area: string; modulo: string }[];
  for (const clase of opciones) {
    const modulo = DE_MODULO[clase];
    const area = modulo ? areas.find((a) => a.modulo === modulo)?.area : c.w.areaId;
    if (modulo && !area) continue;
    let p: Parcial;
    try {
      p = await CLASES[clase]!({ ...c, w: { ...c.w, clase, areaId: area ?? c.w.areaId } });
    } catch (error) {
      if (clase !== "dia" && error instanceof DomainError && (error.code === "no_existe" || error.code === "sin_permiso")) continue;
      throw error;
    }
    // «pagos» solo vale si algo vence en los próximos 7 días
    const nada = p.estado !== "ok" || (clase === "pagos" && !((p.datos?.n_semana as number) > 0));
    if (clase === "dia" || !nada) return { ...p, clase, segun_hora: true, refrescar_seg: hastaLaFranja(c) };
  }
  throw new DomainError("invalido", "sin opciones");
}

// ---- la entrada -----------------------------------------------------------------------------------------------------------------

const CLASES: Record<string, (c: Ctx) => Promise<Parcial>> = { puedes, dia, toma, pagos, super: superDeCasa, comida, auto, segun_hora: segunHora };

export async function calcularWidgetNodo(pool: Pool, registry: Registry, w: Origen, pantalla: Pantalla, ahora = new Date()): Promise<WidgetNodo> {
  const actor: Actor = { userId: w.userId, ...(w.keyId ? { keyId: w.keyId } : {}) };
  const inicio = pantalla === "inicio";
  const base: Omit<WidgetNodo, "estado" | "mensaje" | "datos" | "abrir" | "refrescar_seg" | "foto"> = {
    v: WIDGET_NODO_VERSION,
    clase: w.clase ?? "",
    nombre: w.nombre,
    actualizado: ahora.toISOString(),
    oculto: { importes: !(inicio && w.conImportes), medicinas: !(inicio && w.conMedicinas) },
  };
  const falla = (estado: "sin_acceso" | "error"): WidgetNodo => ({ ...base, estado, mensaje: null, datos: null, abrir: null, refrescar_seg: 900, foto: false });
  const hacer = w.clase ? CLASES[w.clase] : undefined;
  if (!hacer) return falla("error");
  try {
    const zona: string = (await withActor(pool, actor, (tx) => tx.query("select timezone from profiles where user_id = app.user_id()"))).rows[0]?.timezone ?? "UTC";
    const p = await hacer({ pool, registry, actor, w, importes: !base.oculto.importes, medicinas: !base.oculto.medicinas, zona, ahora });
    return { ...base, refrescar_seg: 900, abrir: null, foto: false, ...p };
  } catch (error) {
    // la persona perdió el área: el widget solo dice que no hay acceso, sin decir por qué
    if (error instanceof DomainError && (error.code === "no_existe" || error.code === "sin_permiso")) return falla("sin_acceso");
    return falla("error");
  }
}

/** La foto de este widget (el platillo de hoy o el auto), si la hay y es pequeña; nada más que esa. */
export async function fotoDeWidgetNodo(pool: Pool, registry: Registry, w: Origen): Promise<{ tipo: string; huella: string; datos: Buffer } | null> {
  if (w.clase !== "comida" && w.clase !== "auto" && w.clase !== "segun_hora") return null;
  const actor: Actor = { userId: w.userId, ...(w.keyId ? { keyId: w.keyId } : {}) };
  const zona = (await withActor(pool, actor, (tx) => tx.query("select timezone from profiles where user_id = app.user_id()"))).rows[0]?.timezone ?? "UTC";
  let c: Ctx = { pool, registry, actor, w, importes: false, medicinas: false, zona, ahora: new Date() };
  try {
    // «Según la hora» solo trae foto cuando eligió «comida»: la de la primera área de Casa
    if (w.clase === "segun_hora") {
      const casa = ((await accion(c, "nucleo.listar_areas", {})).areas as { area: string; modulo: string }[]).find((a) => a.modulo === "casa")?.area;
      if (!casa) return null;
      c = { ...c, w: { ...w, clase: "comida", areaId: casa } };
    }
    const filas = await (async () => {
      if (c.w.clase === "comida") {
        const m = await menu(c);
        const receta = m.menu.filter((x) => x.fecha === m.hoy).find((x) => x.receta)?.receta;
        return receta ? (await withActor(pool, actor, (tx) => tx.query("select * from app.receta_foto($1)", [receta]))).rows : [];
      }
      const a = (await autos(c)).autos[0];
      if (!a?.con_foto) return [];
      const t = (await withActor(pool, actor, (tx) => tx.query("select * from app.ticket_de($1)", [a.auto]))).rows;
      return t.length ? t : (await withActor(pool, actor, (tx) => tx.query("select * from app.imagen_de($1, 'foto')", [a.auto]))).rows;
    })();
    const f = filas[0];
    if (!f || (f.datos as Buffer).length > MAX_FOTO) return null;
    return { tipo: f.tipo, huella: f.huella, datos: f.datos };
  } catch (error) {
    if (error instanceof DomainError) return null;
    throw error;
  }
}

/** ¿Sigue la persona viendo al menos un área de las que lee este widget? Se mira en cada lectura: perder el acceso se nota al momento, no al caducar la caché. */
export async function conAcceso(pool: Pool, w: WidgetLink): Promise<boolean> {
  const actor = { userId: w.userId, keyId: w.keyId };
  return (await withActor(pool, actor, (tx) => tx.query("select exists (select 1 from areas where app.can(id, 'read')) as ok"))).rows[0]?.ok === true;
}
