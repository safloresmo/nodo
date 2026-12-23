import type { Summaries, SummarySource } from "@nodo/blocks";
import { centsToPesos } from "@nodo/core";
import { type Edad, type Plato, cuandoDice, diasHasta, edadDe, kilos, platoDe } from "./calculos.ts";
import type { AlimentoD, CuidadoD, Datos, MascotaD, Reg } from "./leer.ts";

// Lo que la página muestra, ya calculado: el mismo resumen para los bloques del tablero, para la web y para quien lo pide por la API.
// Todo en centavos; las acciones lo pasan a pesos (`enPesos`).

export const dinero = (centavos: number): string => `$${(centavos / 100).toLocaleString("es-MX", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
/** Con el alimento por debajo de estos días, entra en «lo que toca». */
export const DIAS_DE_AVISO_DE_ALIMENTO = 7;

export interface Toca {
  id: string;
  mascota: string;
  mascota_nombre: string;
  tipo: "cuidado" | "alimento";
  que: string;
  texto: string;
  fecha: string;
  dias: number;
  cuando: string;
  costo: number | null;
  frase: string;
}

export interface AlimentoR extends Plato {
  id: string;
  nombre: string;
  costal_kg: number;
  gramos_dia: number;
  abierto: string;
  costo: number | null;
}

export interface MascotaR {
  id: string;
  version: number;
  nombre: string;
  especie: string;
  raza: string | null;
  sexo: string | null;
  color: string | null;
  foto: string | null;
  activa: boolean;
  edad: Edad | null;
  edad_aproximada: boolean;
  peso: { kilos: number; fecha: string; cambio: number | null } | null;
  alimento: AlimentoR | null;
  toca: Toca[];
  frase: string;
  costo_anio: number;
}

export interface Resumen {
  hoy: string;
  mascotas: MascotaR[];
  archivadas: MascotaR[];
  lo_que_toca: Toca[];
  costo_anio: number;
  anio: number;
}

const textoDe = (c: Pick<CuidadoD, "que" | "nombre">): string => (c.nombre ? `${c.que} · ${c.nombre}` : c.que);

/** El alimento vigente de una mascota: el costal que se abrió más tarde. */
export function costalActual(datos: Datos, mascota: string): Reg<AlimentoD> | null {
  return datos.alimento.filter((a) => a.d.mascota === mascota).sort((a, b) => (a.d.abierto < b.d.abierto ? 1 : a.d.abierto > b.d.abierto ? -1 : a.id < b.id ? 1 : -1))[0] ?? null;
}

/** Lo que le toca a una mascota: sus cuidados pendientes y su alimento si está por acabarse. Ordenado por días. */
export function tocaDe(datos: Datos, m: Reg<MascotaD>, hoy: string): Toca[] {
  const nombre = m.d.nombre;
  const salida: Toca[] = [];
  for (const c of datos.cuidados) {
    if (c.d.mascota !== m.id || c.d.fecha !== null || c.d.siguiente === null) continue;
    const dias = diasHasta(hoy, c.d.siguiente);
    const que = c.d.que.toLowerCase();
    const frase = dias < 0 ? `A ${nombre} le tocaba ${que} ${dias === -1 ? "ayer" : `hace ${-dias} días`}` : `A ${nombre} le toca ${que} ${cuandoDice(dias, c.d.siguiente)}`;
    salida.push({ id: c.id, mascota: m.id, mascota_nombre: nombre, tipo: "cuidado", que: c.d.que, texto: textoDe(c.d), fecha: c.d.siguiente, dias, cuando: cuandoDice(dias, c.d.siguiente), costo: c.d.costo, frase });
  }
  const costal = costalActual(datos, m.id);
  if (costal) {
    const p = platoDe(costal.d, hoy);
    if (p.quedan <= DIAS_DE_AVISO_DE_ALIMENTO) {
      const dias = diasHasta(hoy, p.se_acaba);
      const cuando = p.quedan === 0 ? "ya se acabó" : cuandoDice(dias, p.se_acaba);
      salida.push({ id: costal.id, mascota: m.id, mascota_nombre: nombre, tipo: "alimento", que: "Alimento", texto: `Alimento · ${costal.d.nombre}`, fecha: p.se_acaba, dias, cuando, costo: costal.d.costo, frase: p.quedan === 0 ? `A ${nombre} ya se le acabó el alimento` : `A ${nombre} se le acaba el alimento ${cuando}` });
    }
  }
  return salida.sort((a, b) => a.dias - b.dias || (a.tipo < b.tipo ? -1 : 1));
}

/** Lo gastado en el año de `hoy`: cuidados hechos y costales abiertos. */
export function costoDelAnio(datos: Datos, hoy: string, mascota?: string): { cuidados: number; alimento: number; total: number } {
  const anio = hoy.slice(0, 4);
  const mio = (m: string) => mascota === undefined || m === mascota;
  const cuidados = datos.cuidados.filter((c) => mio(c.d.mascota) && c.d.fecha?.startsWith(anio)).reduce((s, c) => s + (c.d.costo ?? 0), 0);
  const alimento = datos.alimento.filter((a) => mio(a.d.mascota) && a.d.abierto.startsWith(anio)).reduce((s, a) => s + (a.d.costo ?? 0), 0);
  return { cuidados, alimento, total: cuidados + alimento };
}

export function pesosDe(datos: Datos, mascota: string) {
  return datos.pesos.filter((p) => p.d.mascota === mascota).sort((a, b) => (a.d.fecha < b.d.fecha ? -1 : a.d.fecha > b.d.fecha ? 1 : a.id < b.id ? -1 : 1));
}

function mascotaR(datos: Datos, m: Reg<MascotaD>, hoy: string): MascotaR {
  const toca = tocaDe(datos, m, hoy);
  const ps = pesosDe(datos, m.id);
  const ultimo = ps.at(-1);
  const anterior = ps.at(-2);
  const costal = costalActual(datos, m.id);
  const hayAlgo = datos.cuidados.some((c) => c.d.mascota === m.id) || costal !== null || ps.length > 0;
  return {
    id: m.id,
    version: m.version,
    nombre: m.d.nombre,
    especie: m.d.especie,
    raza: m.d.raza,
    sexo: m.d.sexo,
    color: m.d.color,
    foto: m.d.foto,
    activa: m.d.activa,
    edad: edadDe(m.d.nacimiento, hoy),
    edad_aproximada: m.d.aproximada,
    peso: ultimo ? { kilos: ultimo.d.kilos, fecha: ultimo.d.fecha, cambio: anterior ? kilos(ultimo.d.kilos - anterior.d.kilos) : null } : null,
    alimento: costal ? { id: costal.id, nombre: costal.d.nombre, costal_kg: costal.d.costal_kg, gramos_dia: costal.d.gramos_dia, abierto: costal.d.abierto, costo: costal.d.costo, ...platoDe(costal.d, hoy) } : null,
    toca,
    frase: toca[0]?.frase ?? (hayAlgo ? `${m.d.nombre} está al día` : `Todavía no anotas nada de ${m.d.nombre}`),
    costo_anio: costoDelAnio(datos, hoy, m.id).total,
  };
}

export function calcularResumen(datos: Datos, hoy: string): Resumen {
  const todas = [...datos.mascotas].sort((a, b) => a.d.nombre.localeCompare(b.d.nombre, "es") || (a.id < b.id ? -1 : 1)).map((m) => mascotaR(datos, m, hoy));
  const mascotas = todas.filter((m) => m.activa);
  return {
    hoy,
    mascotas,
    archivadas: todas.filter((m) => !m.activa),
    lo_que_toca: mascotas.flatMap((m) => m.toca).sort((a, b) => a.dias - b.dias || (a.mascota_nombre < b.mascota_nombre ? -1 : 1)),
    costo_anio: costoDelAnio(datos, hoy).total,
    anio: Number(hoy.slice(0, 4)),
  };
}

export interface Ficha extends MascotaR {
  nacimiento: string | null;
  chip: string | null;
  nota: string | null;
  cartilla: { id: string; que: string; texto: string; fecha: string; costo: number | null; quien: string | null; nota: string | null }[];
  pesos: { fecha: string; kilos: number }[];
  costales: AlimentoR[];
  gastado_anio: { cuidados: number; alimento: number; total: number };
}

export function calcularFicha(datos: Datos, m: Reg<MascotaD>, hoy: string, recientes = 30): Ficha {
  const base = mascotaR(datos, m, hoy);
  const hechos = datos.cuidados.filter((c) => c.d.mascota === m.id && c.d.fecha !== null).sort((a, b) => (a.d.fecha! < b.d.fecha! ? 1 : a.d.fecha! > b.d.fecha! ? -1 : a.id < b.id ? 1 : -1));
  const costales = datos.alimento.filter((a) => a.d.mascota === m.id).sort((a, b) => (a.d.abierto < b.d.abierto ? 1 : -1)).map((a) => ({ id: a.id, nombre: a.d.nombre, costal_kg: a.d.costal_kg, gramos_dia: a.d.gramos_dia, abierto: a.d.abierto, costo: a.d.costo, ...platoDe(a.d, hoy) }));
  return {
    ...base,
    nacimiento: m.d.nacimiento,
    chip: m.d.chip,
    nota: m.d.nota,
    cartilla: hechos.slice(0, recientes).map((c) => ({ id: c.id, que: c.d.que, texto: textoDe(c.d), fecha: c.d.fecha!, costo: c.d.costo, quien: c.d.quien, nota: c.d.nota })),
    pesos: pesosDe(datos, m.id).slice(-recientes).map((p) => ({ fecha: p.d.fecha, kilos: p.d.kilos })),
    costales,
    gastado_anio: costoDelAnio(datos, hoy, m.id),
  };
}

const DINERO = new Set(["costo", "costo_anio", "cuidados", "alimento", "total"]);
/** Pasa a pesos los campos de dinero (centavos adentro, pesos afuera). */
export function enPesos(valor: unknown, clave = ""): unknown {
  if (Array.isArray(valor)) return valor.map((v) => enPesos(v, clave));
  if (valor && typeof valor === "object") return Object.fromEntries(Object.entries(valor).map(([k, v]) => [k, enPesos(v, k)]));
  return DINERO.has(clave) && typeof valor === "number" ? centsToPesos(valor) : valor;
}

// ---------- lo que leen los bloques con «resumen» ----------

const cifra = (valor: number | null, formato: "dinero" | "numero" = "numero"): SummarySource => ({ cifra: { valor, formato, ...(formato === "dinero" ? { moneda: "MXN" } : {}) } });
const columna = (campo: string, etiqueta: string, tipo: "texto" | "dinero" | "fecha" | "numero") => ({ campo, etiqueta, tipo });

export function paraBloques(r: Resumen): Summaries {
  const fuentes: Record<string, () => SummarySource> = {
    mascotas_n: () => cifra(r.mascotas.length),
    toca_n: () => cifra(r.lo_que_toca.length),
    costo_anio: () => cifra(r.costo_anio, "dinero"),
    lo_que_toca: () => ({ tabla: { columnas: [columna("texto", "Qué", "texto"), columna("mascota", "Mascota", "texto"), columna("cuando", "Cuándo", "texto")], filas: r.lo_que_toca.map((t) => ({ registro: t.id, version: 1, valores: { texto: t.texto, mascota: t.mascota_nombre, cuando: t.cuando } })) } }),
    alimento: () => ({ tabla: { columnas: [columna("mascota", "Mascota", "texto"), columna("dias", "Días que le quedan", "numero")], filas: r.mascotas.filter((m) => m.alimento).map((m) => ({ registro: m.alimento!.id, version: 1, valores: { mascota: m.nombre, dias: m.alimento!.quedan } })) } }),
  };
  return (clave) => {
    const f = fuentes[clave];
    if (!f) throw new Error(`Mascotas no tiene un resumen «${clave}»; los hay: ${Object.keys(fuentes).join(", ")}`);
    return f();
  };
}
