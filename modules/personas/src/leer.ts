import { type Tx, hoyDe } from "@nodo/db";
import { type Contacto, type Cumple, NOMBRE_DE_RECUERDO, type TipoDeRecuerdo, CIRCULOS, contacto, proximoCumple } from "./calculos.ts";

export { hoyDe };

export interface FilaPersona {
  id: string;
  name: string;
  relation: string | null;
  circle: number;
  birth_month: number | null;
  birth_day: number | null;
  birth_year: number | null;
  tone: number;
  version: number;
  desde: string;
}

export const COLUMNAS = "p.id, p.name, p.relation, p.circle, p.birth_month, p.birth_day, p.birth_year, p.tone, p.version, to_char(p.created_at at time zone coalesce((select timezone from profiles where user_id = p.user_id), 'UTC'), 'YYYY-MM-DD') as desde";

export interface Recuerdo {
  id: string;
  tipo: TipoDeRecuerdo;
  etiqueta: string;
  texto: string;
}
export interface Ultima {
  fecha: string;
  nota: string | null;
}

/** Lo que se sabe de cada persona sin tocar otros módulos: sus charlas más recientes, sus recuerdos y a qué cosas está ligada. */
export interface Extras {
  ultima: Map<string, Ultima>;
  recuerdos: Map<string, Recuerdo[]>;
  ligas: Map<string, string[]>;
}

export async function leerExtras(tx: Tx, ids: string[], conLigas: boolean): Promise<Extras> {
  const extras: Extras = { ultima: new Map(), recuerdos: new Map(), ligas: new Map() };
  if (!ids.length) return extras;
  const [charlas, notas, ligas] = await Promise.all([
    tx.query("select distinct on (person_id) person_id, to_char(on_day, 'YYYY-MM-DD') as dia, note from people_talks where person_id = any ($1) order by person_id, on_day desc, created_at desc, id desc", [ids]),
    tx.query("select id, person_id, kind, body from people_notes where person_id = any ($1) order by created_at, id", [ids]),
    conLigas ? tx.query("select person_id, kind from people_links where person_id = any ($1) order by kind", [ids]) : Promise.resolve({ rows: [] as { person_id: string; kind: string }[] }),
  ]);
  for (const r of charlas.rows) extras.ultima.set(r.person_id, { fecha: r.dia, nota: r.note });
  for (const r of notas.rows) {
    const lista = extras.recuerdos.get(r.person_id) ?? [];
    lista.push({ id: r.id, tipo: r.kind, etiqueta: NOMBRE_DE_RECUERDO[r.kind as TipoDeRecuerdo], texto: r.body });
    extras.recuerdos.set(r.person_id, lista);
  }
  for (const r of ligas.rows) extras.ligas.set(r.person_id, [...(extras.ligas.get(r.person_id) ?? []), r.kind]);
  return extras;
}

export interface Persona extends Contacto {
  id: string;
  version: number;
  nombre: string;
  relacion: string | null;
  circulo: number;
  circulo_nombre: string;
  tono: number;
  cumple: (Cumple & { de: "propio" | "regalos" }) | null;
  ultima: Ultima | null;
  recuerdos: Recuerdo[];
  ligas: string[];
}

/** La persona armada para la pantalla. `cumpleLigado` es el de «Para regalar» cuando está ligada y aquí no se escribió uno. */
export function armar(p: FilaPersona, extras: Extras, hoy: string, cumpleLigado?: { mes: number; dia: number; anio: number | null }): Persona {
  const propio = proximoCumple(p.birth_month, p.birth_day, p.birth_year, hoy);
  const ajeno = !propio && cumpleLigado ? proximoCumple(cumpleLigado.mes, cumpleLigado.dia, cumpleLigado.anio, hoy) : null;
  const ultima = extras.ultima.get(p.id) ?? null;
  return {
    id: p.id,
    version: p.version,
    nombre: p.name,
    relacion: p.relation,
    circulo: p.circle,
    circulo_nombre: CIRCULOS[p.circle]!.nombre,
    tono: p.tone,
    cumple: propio ? { ...propio, de: "propio" } : ajeno ? { ...ajeno, de: "regalos" } : null,
    ultima,
    recuerdos: extras.recuerdos.get(p.id) ?? [],
    ligas: extras.ligas.get(p.id) ?? [],
    ...contacto(p.circle, ultima?.fecha ?? null, p.desde, hoy),
  };
}

export async function leerFilas(tx: Tx, ids?: string[]): Promise<FilaPersona[]> {
  const { rows } = await tx.query(`select ${COLUMNAS} from people p where not p.archived and ($1::uuid[] is null or p.id = any ($1)) order by p.created_at, p.id`, [ids ?? null]);
  return rows;
}
