import { randomUUID } from "node:crypto";
import { DomainError, normalizeConcept } from "@nodo/core";
import type { Tx } from "@nodo/db";
import type { ActionContext } from "@nodo/plugin-sdk";
import { DIAS, aInstante, diaDeLaSemana } from "./calculos.ts";
import { alta } from "./comun.ts";
import { ESTADOS_DE_PROYECTO, ESTADOS_DE_TAREA, TIPOS_DE_AUSENCIA, TIPOS_DE_FESTIVO } from "./esquema.ts";
import { ahoraDe, registroDe } from "./leer.ts";

// Venir desde lo importado: convierte un área genérica (la de la plantilla de Trabajo de oficina o la que dejó la importación
// de la aplicación anterior) en lo del módulo, dentro de un área de Trabajo. No toca el origen: así el área vieja queda como
// estaba hasta que la persona la archive. Cada registro lleva su huella de origen, así que repetirla no duplica nada, y lo que
// la base rechaza (un turno que se encima, uno del futuro) se cuenta con su regla y no frena lo demás. Todo cae en un solo lote
// que `deshacer_carga` archiva. Lo que no tiene equivalente se dice, no se pierde en silencio.

interface Fila {
  id: string;
  data: Record<string, unknown>;
  fingerprint: string | null;
}
type Hecho = { coleccion: string; datos: Record<string, unknown>; huella: string; despues?: (id: string) => void };
type Omitido = { omitir: string };

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const txt = (v: unknown): string | null => (typeof v === "string" && v.trim() !== "" ? v.trim() : null);
const fechaDe = (v: unknown): string | null => (typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null);
const enLista = <T extends string>(v: unknown, lista: readonly T[]): T | null => (lista as readonly string[]).includes(v as string) ? (v as T) : null;

/** «lunes a sábado» o «lunes, miércoles y viernes» como los números de día (domingo es 0); sin días que se entiendan, todos. */
export function diasDeTexto(texto: unknown): number[] {
  const nombres = DIAS.map((d) => normalizeConcept(d));
  const w = nombres.join("|");
  const dias = new Set<number>();
  for (const m of normalizeConcept(typeof texto === "string" ? texto : "").matchAll(new RegExp(`(${w})(?:\\s+a(?:l)?\\s+(${w}))?`, "g"))) {
    const de = nombres.indexOf(m[1]!);
    const hasta = m[2] ? nombres.indexOf(m[2]) : de;
    for (let d = de; ; d = (d + 1) % 7) {
      dias.add(d);
      if (d === hasta) break;
    }
  }
  return dias.size ? [...dias].sort() : [0, 1, 2, 3, 4, 5, 6];
}
/** «22:30» o «7:05» como HH:MM; null si no se entiende. */
export function horaDeTexto(v: unknown): string | null {
  const m = /^(\d{1,2}):(\d{2})/.exec(typeof v === "string" ? v.trim() : "");
  return m && Number(m[1]) < 24 && Number(m[2]) < 60 ? `${m[1]!.padStart(2, "0")}:${m[2]}` : null;
}

const TIPO_DE_AUSENCIA: Record<string, (typeof TIPOS_DE_AUSENCIA)[number]> = { "Defunción de familiar": "Permiso", Matrimonio: "Permiso", Paternidad: "Permiso", Lactancia: "Permiso", Falta: "Otro" };
const TIPO_DE_FESTIVO: Record<string, (typeof TIPOS_DE_FESTIVO)[number]> = { "Paro de planta": "De la empresa" };

/** Las colecciones de un área genérica, con sus registros vivos, por clave. */
async function leerOrigen(tx: Tx, origen: string): Promise<Map<string, Fila[]>> {
  const { rows } = await tx.query("select c.key, r.id, r.data, r.fingerprint from records r join collections c on c.id = r.collection_id where c.area_id = $1 and not c.archived and not r.archived and c.owner_module is null order by r.id limit 50001", [origen]);
  if (rows.length > 50_000) throw new DomainError("limite", "el área de origen tiene más de 50 000 registros: tráela por partes");
  const por = new Map<string, Fila[]>();
  for (const r of rows) (por.get(r.key) ?? por.set(r.key, []).get(r.key)!).push({ id: r.id, data: r.data, fingerprint: r.fingerprint });
  return por;
}

export async function trasladarDeArea(ctx: ActionContext, e: { area: string; origen: string; empleo?: string | undefined; zona?: string | undefined; motivo: string }) {
  const { tx } = ctx;
  if (e.origen === e.area) throw new DomainError("invalido", "el origen y el destino son la misma área");
  if (!(await tx.query("select app.can($1, 'read') as ok", [e.origen])).rows[0]?.ok) throw new DomainError("no_existe", "esa área de origen no existe o no la puedes ver");
  if ((await tx.query("select 1 from collections where area_id = $1 and owner_module = 'trabajo' limit 1", [e.origen])).rowCount) throw new DomainError("invalido", "el origen ya es un área de Trabajo: no hay nada que convertir");
  const { datos: destino } = await ahoraDe(tx, e.area);
  const zona = e.zona ?? destino.zona;
  const origen = await leerOrigen(tx, e.origen);
  const lote = randomUUID();

  const traidos: Record<string, { nuevos: number; repetidos: number }> = {};
  const omitidos = new Map<string, number>();
  const avisos: string[] = [];
  const omitir = (coleccion: string, motivo: string) => omitidos.set(`${coleccion}\u0000${motivo}`, (omitidos.get(`${coleccion}\u0000${motivo}`) ?? 0) + 1);

  /** Escribe uno por su puerta; si la base o el validador lo rechazan, lo cuenta y sigue (un punto de guardado lo deshace solo a él). */
  async function escribir(deColeccion: string, h: Hecho): Promise<void> {
    await tx.query("savepoint trabajo_traer");
    try {
      const r = await alta(tx, destino, h.coleccion, h.datos, e.motivo, { huella: h.huella, lote });
      const t = (traidos[h.coleccion] ??= { nuevos: 0, repetidos: 0 });
      if (r.repeated) t.repetidos++;
      else t.nuevos++;
      h.despues?.(r.recordId);
      await tx.query("release savepoint trabajo_traer");
    } catch (error) {
      await tx.query("rollback to savepoint trabajo_traer");
      if (!(error instanceof DomainError) || error.code === "sin_permiso") throw error;
      // el mensaje sin cifras: dice qué regla fue, no qué valor tenía el dato
      omitir(deColeccion, error.message.replace(/[0-9][0-9.,:T-]*/g, "#").slice(0, 140));
    }
  }
  async function convertir(clave: string, hacer: (f: Fila) => Hecho | Hecho[] | Omitido | null): Promise<void> {
    for (const f of origen.get(clave) ?? []) {
      const r = hacer(f);
      if (r === null) continue;
      if ("omitir" in r) {
        omitir(clave, r.omitir);
        continue;
      }
      for (const h of Array.isArray(r) ? r : [r]) await escribir(clave, h);
    }
  }
  const huella = (f: Fila, extra = "") => `trabajo|${f.fingerprint ?? f.id}${extra}`;

  const haceTurnos = ["turnos", "bitacora", "ausencias", "dias_inhabiles"].some((k) => origen.has(k));
  const haceTareas = ["pendientes", "tareas", "proyectos"].some((k) => origen.has(k));
  if (haceTareas && !destino.partes.tareas) avisos.push("el destino no tiene la parte de tareas: actívala con «activar_parte» y vuelve a traer los pendientes, tareas y proyectos");
  if (haceTurnos && !destino.partes.turnos) avisos.push("el destino no tiene la parte de turnos: actívala con «activar_parte» y vuelve a traer los turnos, la bitácora y los días libres");

  // el empleo al que van los turnos: el que se pide, el único que ya hay o uno nuevo con el nombre del área de origen
  let empleo: { id: string; moneda: string } | null = null;
  const empleoNuevo: { id: string | null } = { id: null };
  if (destino.partes.turnos && haceTurnos) {
    const pedido = e.empleo ? registroDe(destino.empleos, e.empleo, (d) => d.nombre, "un empleo") : destino.empleos.length === 1 ? destino.empleos[0]! : null;
    if (pedido) empleo = { id: pedido.id, moneda: pedido.d.moneda };
    else if (destino.empleos.length > 1) throw new DomainError("invalido", `el destino tiene varios empleos (${destino.empleos.map((x) => x.d.nombre).join(", ")}): di a cuál se traen los turnos en «empleo»`);
    else {
      const nombre = String((await tx.query("select name from areas where id = $1", [e.origen])).rows[0]?.name ?? "Trabajo");
      const ingreso = (origen.get("datos") ?? []).map((f) => f.data).find((d) => normalizeConcept(String(d.dato ?? "")) === "fecha de ingreso" && fechaDe(d.fecha));
      await escribir("(empleo)", { coleccion: "empleos", datos: { nombre, moneda: "MXN", ingreso: ingreso ? fechaDe(ingreso.fecha) : null }, huella: `trabajo|empleo|${e.origen}`, despues: (id) => { empleoNuevo.id = id; } });
      if (empleoNuevo.id) {
        empleo = { id: empleoNuevo.id, moneda: "MXN" };
        avisos.push(`se creó el empleo «${nombre}» en MXN: ajusta su periodo de pago con «definir_empleo» y fija su tarifa con «definir_tarifa»`);
      }
    }
  }
  const conEmpleo = empleo;

  // horarios: los turnos de la aplicación anterior eran patrones (días, entrada y salida), no turnos trabajados
  const patrones: { dias: number[]; entrada: string; desde: string | null; hasta: string | null }[] = [];
  await convertir("turnos", (f) => {
    if (!conEmpleo) return null;
    const d = f.data;
    const entrada = horaDeTexto(d.entrada);
    const salida = horaDeTexto(d.salida);
    if (!entrada || !salida || entrada === salida) return { omitir: "sin entrada o salida que se entiendan" };
    const dias = diasDeTexto(d.dias);
    patrones.push({ dias, entrada, desde: fechaDe(d.desde), hasta: fechaDe(d.hasta) });
    return { coleccion: "horarios", datos: { empleo: conEmpleo.id, nombre: txt(d.nombre) ?? "Horario", dias: dias.map((n) => DIAS[n]), entrada, salida, desde: fechaDe(d.desde), hasta: fechaDe(d.hasta) }, huella: huella(f) };
  });

  // la bitácora de horas: cada día pasa a un turno trabajado; sin hora de entrada, se toma la del horario de ese día o las 08:00
  await convertir("bitacora", (f) => {
    if (!conEmpleo) return null;
    const d = f.data;
    const dia = fechaDe(d.fecha);
    const horas = (num(d.horas) ?? 0) + (num(d.horas_extra) ?? 0);
    if (!dia) return { omitir: "sin fecha" };
    if (horas <= 0) return { omitir: "sin horas" };
    const comida = Math.max(0, Math.round(num(d.comida) ?? 0));
    const minutos = Math.round(horas * 60) + comida;
    if (minutos > 1440) return { omitir: "más de 24 horas en un día" };
    const patron = patrones.find((p) => p.dias.includes(diaDeLaSemana(dia)) && (!p.desde || p.desde <= dia) && (!p.hasta || dia <= p.hasta));
    const entrada = aInstante(dia, patron?.entrada ?? "08:00", zona);
    const salida = new Date(Date.parse(entrada) + minutos * 60_000).toISOString().replace(/\.\d{3}Z$/, "Z");
    return { coleccion: "turnos", datos: { empleo: conEmpleo.id, fecha: dia, entrada, salida, descanso_min: comida, estado: "Trabajado", moneda: conEmpleo.moneda, hora_estimada: true, origen: "importado", nota: txt(d.resumen) }, huella: huella(f) };
  });

  await convertir("ausencias", (f) => {
    if (!destino.partes.turnos) return null;
    const d = f.data;
    const desde = fechaDe(d.desde);
    if (!desde) return { omitir: "sin fecha" };
    const tipo = enLista(d.tipo, TIPOS_DE_AUSENCIA) ?? TIPO_DE_AUSENCIA[String(d.tipo)] ?? "Otro";
    const dias = num(d.dias);
    return { coleccion: "ausencias", datos: { empleo: null, tipo, desde, hasta: fechaDe(d.hasta) ?? desde, dias: dias !== null && dias >= 1 ? Math.round(dias) : null, goce: typeof d.goce === "boolean" ? d.goce : null, estado: enLista(d.estado, ["Solicitada", "Aprobada", "Tomada", "Rechazada"] as const), notas: txt(d.notas) }, huella: huella(f) };
  });

  await convertir("dias_inhabiles", (f) => {
    if (!destino.partes.turnos) return null;
    const d = f.data;
    const dia = fechaDe(d.fecha);
    const nombre = txt(d.nombre);
    if (!dia || !nombre) return { omitir: "sin fecha o sin nombre" };
    return { coleccion: "festivos", datos: { empleo: null, fecha: dia, nombre, tipo: enLista(d.tipo, TIPOS_DE_FESTIVO) ?? TIPO_DE_FESTIVO[String(d.tipo)] ?? null, medio_dia: d.duracion === "Medio día" }, huella: huella(f) };
  });

  if (destino.partes.tareas) {
    // proyectos y tareas de la plantilla de oficina; las tareas apuntan al proyecto por su id de origen
    const proyectoPorOrigen = new Map<string, string>();
    const proyectoPorNombre = new Map(destino.proyectos.map((p) => [normalizeConcept(p.d.nombre), p.id]));
    await convertir("proyectos", (f) => {
      const nombre = txt(f.data.nombre);
      if (!nombre) return { omitir: "sin nombre" };
      return { coleccion: "proyectos", datos: { nombre, cliente: txt(f.data.cliente), estado: enLista(f.data.estado, ESTADOS_DE_PROYECTO) ?? "Planeado", entrega: fechaDe(f.data.entrega) }, huella: huella(f), despues: (id) => { proyectoPorOrigen.set(f.id, id); proyectoPorNombre.set(normalizeConcept(nombre), id); } };
    });
    await convertir("tareas", (f) => {
      const tarea = txt(f.data.tarea);
      if (!tarea) return { omitir: "sin nombre" };
      const proyecto = typeof f.data.proyecto === "string" ? (proyectoPorOrigen.get(f.data.proyecto) ?? null) : null;
      return { coleccion: "tareas", datos: { tarea, proyecto, estado: enLista(f.data.estado, ESTADOS_DE_TAREA) ?? "Por hacer", prioridad: enLista(f.data.prioridad, ["Alta", "Media", "Baja"] as const), vence: fechaDe(f.data.vence) }, huella: huella(f) };
    });
    // los pendientes de las dos versiones: «tarea», «estado» y «limite» (de la aplicación anterior) o «pendiente», «para» y «hecho» (de la plantilla)
    for (const f of origen.get("pendientes") ?? []) {
      const d = f.data;
      const tarea = txt(d.tarea) ?? txt(d.pendiente);
      if (!tarea) {
        omitir("pendientes", "sin nombre");
        continue;
      }
      const hecha = d.hecho === true || d.estado === "Hecho" || d.estado === "Hecha";
      const nombreProyecto = txt(d.proyecto);
      let proyecto = nombreProyecto ? (proyectoPorNombre.get(normalizeConcept(nombreProyecto)) ?? null) : null;
      if (nombreProyecto && !proyecto) {
        await escribir("pendientes", { coleccion: "proyectos", datos: { nombre: nombreProyecto, estado: "En curso" }, huella: `trabajo|proyecto|${e.origen}|${normalizeConcept(nombreProyecto)}`, despues: (id) => { proyecto = id; proyectoPorNombre.set(normalizeConcept(nombreProyecto), id); } });
      }
      await escribir("pendientes", { coleccion: "tareas", datos: { tarea, proyecto, estado: hecha ? "Hecha" : (enLista(d.estado, ESTADOS_DE_TAREA) ?? "Por hacer"), prioridad: enLista(d.prioridad, ["Alta", "Media", "Baja"] as const), vence: fechaDe(d.limite) ?? fechaDe(d.para), nota: txt(d.notas) }, huella: huella(f) });
    }
  }

  // lo que el módulo no tiene: se dice, no se pierde en silencio
  const sabidas = new Set(["turnos", "bitacora", "ausencias", "dias_inhabiles", "pendientes", "tareas", "proyectos", "notas", "datos"]);
  for (const [clave, filas] of origen) if (!sabidas.has(clave)) for (let i = 0; i < filas.length; i++) omitir(clave, "sin equivalente en el módulo de Trabajo");
  if (origen.has("notas")) avisos.push("las notas del área de origen no se traen: cópialas a mano las que quieras");
  if (origen.has("datos")) avisos.push("los datos sueltos del área de origen (puesto, pago, reglas) no se traen, salvo la fecha de ingreso si se creó el empleo");
  if ((origen.get("bitacora") ?? []).length) avisos.push("las horas de la bitácora llegan como turnos con hora estimada: no traían hora de entrada, y los recargos de noche o de domingo dependen de ella");
  const hechos = Object.values(traidos).reduce((a, t) => a + t.nuevos + t.repetidos, 0);
  if (conEmpleo && !destino.tarifas.some((t) => t.d.empleo === conEmpleo.id) && hechos > 0) avisos.push("el empleo no tiene tarifa por hora: las horas cuentan pero lo ganado sale en cero hasta que la fijes con «definir_tarifa»");

  return {
    lotes: [lote],
    traidos,
    omitidos: [...omitidos].map(([k, n]) => ({ coleccion: k.split("\u0000")[0]!, motivo: k.split("\u0000")[1]!, n })),
    avisos,
  };
}

