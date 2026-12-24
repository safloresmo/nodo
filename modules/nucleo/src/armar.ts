import { randomUUID } from "node:crypto";
import { coleccionesDelTablero, collectionsOf, revisarTableroConEsquemas } from "@nodo/blocks";
import { DomainError, type FieldDef, type Problema, type Schema, invalidoCon, orderedFields, problemasDeEsquema, todayIn, validateRecord } from "@nodo/core";
import { type Tx, createArea } from "@nodo/db";
import { type ActionDef, defineAction, ensayo } from "@nodo/plugin-sdk";
import type { PlantillaColeccion, PlantillaTablero } from "@nodo/plugin-sdk";
import { z } from "zod";
import { areaRef, id, motivo } from "./comun.ts";
import { type Armado, ESQUEMA_NOTAS, MARCA, type Previas, colocar, resolverValor } from "./plantillas/aplicar.ts";
import { resolverClaves } from "./revision.ts";

// Armar un área completa de una sola vez a partir de una definición: colecciones, tableros, notas y registros, todo por
// clave. Reusa el mecanismo de las plantillas (plantillas/aplicar.ts) y se ensaya antes con «prueba».

export const TOPES_DE_DEFINICION = { caracteres: 262_144, colecciones: 20, tableros: 20, notas: 50, ejemplosPorColeccion: 100, registrosPorColeccion: 200, filas: 1000 } as const;
const PARTES = ["colecciones", "tableros", "notas", "ejemplos", "registros"];
const KEY = /^[a-z][a-z0-9_]*$/;
const esObjeto = (v: unknown): v is Record<string, any> => v !== null && typeof v === "object" && !Array.isArray(v);
const humanizar = (clave: string) => clave.replace(/_+/g, " ").trim().replace(/^./, (c) => c.toUpperCase());

/**
 * Todo lo que está mal en una definición de área, con su ruta y su arreglo. `previas` son las colecciones vivas que el área ya tiene (con su
 * esquema) y `usadas` todas sus claves, archivadas incluidas: lo nuevo no puede repetirlas. Sin problemas, devuelve lo que `colocar` aplica.
 */
export function problemasDeDefinicion(crudo: unknown, previas: Map<string, Schema>, usadas: Set<string>): { problemas: Problema[]; armado: Armado | null } {
  const problemas: Problema[] = [];
  const p = (donde: string, mensaje: string, arreglo: string) => void problemas.push({ donde, mensaje, arreglo });
  const terminar = (): { problemas: Problema[]; armado: Armado | null } => ({ problemas, armado: null });

  const tamano = JSON.stringify(crudo)?.length ?? 0;
  if (tamano > TOPES_DE_DEFINICION.caracteres) {
    p("definicion", `la definición pesa ${tamano} caracteres y el tope es ${TOPES_DE_DEFINICION.caracteres}`, "divídela: arma lo esencial con «armar_area» o «ampliar_area» y lo demás con «crear_coleccion», «crear_tablero» y «crear_registros»");
    return terminar();
  }
  if (!esObjeto(crudo)) {
    p("definicion", "la definición debe ser un objeto", `manda { "colecciones": { ... }, "tableros": [ ... ] }; mira guia(tema: "armar")`);
    return terminar();
  }
  for (const k of Object.keys(crudo)) if (!PARTES.includes(k)) p(k, `la definición no tiene «${k}»`, `las partes son: ${PARTES.join(", ")}`);
  if (PARTES.every((k) => crudo[k] === undefined)) p("definicion", "la definición no trae nada que armar", `añade «colecciones» y/o «tableros»; mira guia(tema: "armar")`);

  // colecciones nuevas
  const colecciones: Record<string, PlantillaColeccion> = {};
  const esquemas = new Map<string, Schema>(previas);
  esquemas.set("notas", previas.get("notas") ?? ESQUEMA_NOTAS);
  const entrada = crudo.colecciones ?? {};
  if (!esObjeto(entrada)) p("colecciones", "«colecciones» debe ser un objeto: una entrada por clave de colección", `escribe "colecciones": { "vehiculos": { "campos": { ... } } }`);
  const claves = esObjeto(entrada) ? Object.keys(entrada) : [];
  if (claves.length > TOPES_DE_DEFINICION.colecciones) p("colecciones", `una definición admite hasta ${TOPES_DE_DEFINICION.colecciones} colecciones y mandaste ${claves.length}`, "arma las más importantes y añade el resto después con «crear_coleccion»");
  const buenas = new Set<string>();
  for (const clave of claves.slice(0, TOPES_DE_DEFINICION.colecciones + 1)) {
    const en = `colecciones.${clave}`;
    const c = (entrada as Record<string, unknown>)[clave];
    if (!KEY.test(clave)) p(en, `la clave de colección «${clave}» no vale: usa minúsculas, números y guion bajo, empezando con letra`, `renómbrala, por ejemplo «${clave.toLowerCase().replace(/[^a-z0-9_]+/g, "_").replace(/^[^a-z]+/, "") || "coleccion"}»`);
    else if (clave === "notas") p(en, "«notas» ya existe en toda área", "usa otra clave");
    else if (usadas.has(clave)) p(en, `ya hay una colección «${clave}» en el área (quizá archivada)`, "usa otra clave, o cambia la que existe con «cambiar_coleccion» o devuélvela con «restaurar_coleccion»");
    if (!esObjeto(c)) {
      p(en, "cada colección debe ser un objeto con «campos»", `escribe "${clave}": { "nombre": "…", "campos": { "nombre": { "tipo": "texto" } } }`);
      continue;
    }
    for (const k of Object.keys(c)) if (!["nombre", "para", "campos"].includes(k)) p(`${en}.${k}`, `la colección no tiene «${k}»`, "las partes de una colección son: nombre, para, campos");
    if (c.nombre !== undefined && (typeof c.nombre !== "string" || !c.nombre.trim() || c.nombre.length > 80)) p(`${en}.nombre`, "«nombre» debe ser un texto de 1 a 80 caracteres", `escribe "nombre": "${humanizar(clave)}" o quítalo`);
    if (c.para !== undefined && typeof c.para !== "string") p(`${en}.para`, "«para» debe ser un texto", "escribe una frase corta de para qué sirve, o quítalo");
    if (!esObjeto(c.campos)) {
      p(`${en}.campos`, "«campos» debe ser un objeto: una entrada por clave de campo", `escribe "campos": { "nombre": { "tipo": "texto", "etiqueta": "Nombre" } }`);
      continue;
    }
    // la etiqueta es lo que se muestra: sin ella, la clave con otro aspecto
    const campos = Object.fromEntries(Object.entries(c.campos).map(([k, d]) => [k, esObjeto(d) && d.etiqueta === undefined ? { ...d, etiqueta: humanizar(k) } : d]));
    const esquema = { campos, orden: Object.keys(campos) };
    const delEsquema = problemasDeEsquema(esquema);
    for (const pr of delEsquema) problemas.push({ ...pr, donde: `${en}.${pr.donde}` });
    if (delEsquema.length === 0 && KEY.test(clave)) {
      buenas.add(clave);
      esquemas.set(clave, esquema as Schema);
      colecciones[clave] = { nombre: typeof c.nombre === "string" && c.nombre.trim() ? c.nombre.trim() : humanizar(clave), para: typeof c.para === "string" && c.para.trim() ? c.para.trim() : humanizar(clave), campos: campos as Record<string, FieldDef> };
    }
  }
  // una relación apunta a una colección que existe: de la definición, ya del área, o ella misma
  for (const clave of buenas) {
    for (const [k, d] of Object.entries(colecciones[clave]!.campos)) {
      if (d.tipo !== "relacion" || d.coleccion === clave || buenas.has(d.coleccion ?? "") || previas.has(d.coleccion ?? "")) continue;
      p(`colecciones.${clave}.campos.${k}.coleccion`, `el campo «${clave}.${k}» apunta a «${d.coleccion}», que no existe`, `usa la clave de otra colección (${[...buenas, ...previas.keys()].filter((x) => x !== clave).join(", ") || "añade esa colección a la definición"})`);
    }
  }

  // tableros: los bloques nombran colecciones por su clave, nunca por id
  const tableros: PlantillaTablero[] = [];
  const tablerosIn = crudo.tableros ?? [];
  if (!Array.isArray(tablerosIn)) p("tableros", "«tableros» debe ser una lista", `escribe "tableros": [ { "nombre": "Inicio", "bloques": [ ... ] } ]`);
  else {
    if (tablerosIn.length > TOPES_DE_DEFINICION.tableros) p("tableros", `una definición admite hasta ${TOPES_DE_DEFINICION.tableros} tableros y mandaste ${tablerosIn.length}`, "arma los más importantes y añade el resto después con «crear_tablero»");
    const porId = new Map<string, Schema>();
    const idDe = new Map<string, { id: string }>();
    for (const [clave, schema] of esquemas) {
      if (clave !== "notas" && !buenas.has(clave) && !previas.has(clave)) continue;
      const falso = randomUUID();
      idDe.set(clave, { id: falso });
      porId.set(falso, schema);
    }
    const vistos = new Set<string>();
    tablerosIn.slice(0, TOPES_DE_DEFINICION.tableros + 1).forEach((t, n) => {
      const en = `tableros[${n}]`;
      if (!esObjeto(t)) return p(en, "cada tablero debe ser un objeto con «nombre» y «bloques»", `escribe { "nombre": "Inicio", "bloques": [ ... ] }`);
      for (const k of Object.keys(t)) if (!["nombre", "para", "bloques", "orden_movil"].includes(k)) p(`${en}.${k}`, `el tablero no tiene «${k}»`, "las partes de un tablero son: nombre, para, bloques, orden_movil");
      if (typeof t.nombre !== "string" || !t.nombre.trim() || t.nombre.length > 80) return p(`${en}.nombre`, "falta «nombre»: un texto de 1 a 80 caracteres", `escribe "nombre": "Mi tablero"`);
      if (vistos.has(t.nombre)) p(`${en}.nombre`, `el tablero «${t.nombre}» está repetido`, "dale otro nombre a uno de los dos");
      vistos.add(t.nombre);
      const def = { bloques: t.bloques, ...(t.orden_movil !== undefined ? { orden_movil: t.orden_movil } : {}) };
      const { def: conIds, problemas: deClaves } = resolverClaves(def, idDe, true);
      const r = revisarTableroConEsquemas(conIds, (c) => porId.get(c));
      const dichos = new Set(deClaves.map((x) => x.donde));
      for (const pr of [...deClaves, ...r.problemas.filter((x) => !dichos.has(x.donde))]) problemas.push({ ...pr, donde: `${en}.${pr.donde}` });
      for (const [i, b] of (r.tablero?.bloques ?? []).entries()) if (collectionsOf(b).length === 0) p(`${en}.bloques[${i}]`, `el bloque «${b.id}» no lee ninguna colección`, "indica «coleccion» con la clave de una colección");
      if (r.tablero) {
        try {
          coleccionesDelTablero(r.tablero.bloques);
        } catch (error) {
          p(`${en}.bloques`, error instanceof DomainError ? error.message : "el tablero lee demasiadas colecciones", "reparte sus bloques en otro tablero");
        }
      }
      if (Array.isArray(t.bloques)) tableros.push({ nombre: t.nombre, para: typeof t.para === "string" && t.para.trim() ? t.para : t.nombre, bloques: t.bloques as PlantillaTablero["bloques"], ...(Array.isArray(t.orden_movil) ? { orden_movil: t.orden_movil as string[] } : {}) });
    });
  }

  // notas del área
  const notas: NonNullable<Armado["notas"]> = [];
  if (crudo.notas !== undefined) {
    if (!Array.isArray(crudo.notas)) p("notas", "«notas» debe ser una lista", `escribe "notas": [ { "clase": "observacion", "texto": "…" } ]`);
    else {
      if (crudo.notas.length > TOPES_DE_DEFINICION.notas) p("notas", `una definición admite hasta ${TOPES_DE_DEFINICION.notas} notas y mandaste ${crudo.notas.length}`, "deja las que de verdad ayudan a quien llegue después");
      crudo.notas.slice(0, TOPES_DE_DEFINICION.notas + 1).forEach((n: unknown, i: number) => {
        const en = `notas[${i}]`;
        if (!esObjeto(n)) return p(en, "cada nota debe ser un objeto con «clase» y «texto»", `escribe { "clase": "observacion", "texto": "…" }`);
        for (const k of Object.keys(n)) if (!["clase", "texto", "vence"].includes(k)) p(`${en}.${k}`, `la nota no tiene «${k}»`, "las partes de una nota son: clase, texto, vence");
        if (n.clase === "regla") p(`${en}.clase`, "las reglas las escribe solo una persona, a mano, en las notas del área", `usa "observacion", "pendiente" o "propuesta"`);
        else if (!["observacion", "pendiente", "propuesta"].includes(n.clase)) p(`${en}.clase`, `la clase de nota «${String(n.clase)}» no existe`, `usa "observacion", "pendiente" o "propuesta"`);
        if (typeof n.texto !== "string" || !n.texto.trim() || n.texto.length > 2000) p(`${en}.texto`, "el texto debe ser de 1 a 2000 caracteres", "escribe lo que hay que saber, en pocas palabras");
        if (n.vence !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(String(n.vence))) p(`${en}.vence`, "«vence» debe ser una fecha AAAA-MM-DD", `escribe "vence": "2027-01-31" o quítala`);
        if (["observacion", "pendiente", "propuesta"].includes(n.clase) && typeof n.texto === "string" && n.texto.trim()) notas.push({ clase: n.clase, texto: n.texto, ...(n.vence ? { vence: String(n.vence) } : {}) });
      });
    }
  }

  // registros: los «ejemplos» llevan la marca (ejemplo); los «registros» son datos propios, sin marca. Se validan en el orden en que se crean.
  const partes = { ejemplos: {} as Record<string, Record<string, unknown>[]>, registros: {} as Record<string, Record<string, unknown>[]> };
  const entradas: Record<"ejemplos" | "registros", Record<string, unknown>> = { ejemplos: {}, registros: {} };
  let filas = 0;
  for (const parte of ["ejemplos", "registros"] as const) {
    const bruto = crudo[parte];
    if (bruto === undefined) continue;
    if (!esObjeto(bruto)) {
      p(parte, `«${parte}» debe ser un objeto: una lista de registros por clave de colección`, `escribe "${parte}": { "vehiculos": [ { "nombre": "Mi coche (ejemplo)" } ] }`);
      continue;
    }
    entradas[parte] = bruto;
    for (const clave of Object.keys(bruto)) if (!buenas.has(clave)) p(`${parte}.${clave}`, `«${clave}» no es una colección nueva de esta definición: los registros solo se cargan en las que la definición crea`, "usa «crear_registros» para cargar en colecciones que ya existen");
  }
  const creados = new Map<string, string[]>();
  for (const clave of buenas) {
    for (const parte of ["ejemplos", "registros"] as const) {
      const lista = entradas[parte][clave];
      if (lista === undefined) continue;
      const en = `${parte}.${clave}`;
      const tope = parte === "ejemplos" ? TOPES_DE_DEFINICION.ejemplosPorColeccion : TOPES_DE_DEFINICION.registrosPorColeccion;
      if (!Array.isArray(lista)) {
        p(en, "debe ser una lista de registros", `escribe "${clave}": [ { ... } ]`);
        continue;
      }
      if (lista.length > tope) p(en, `se admiten hasta ${tope} filas por colección y mandaste ${lista.length}`, "carga el resto con «crear_registros», 500 por llamada");
      lista.slice(0, tope + 1).forEach((fila, i) => {
        const donde = `${en}[${i}]`;
        if (!esObjeto(fila)) return p(donde, "cada registro debe ser un objeto de campos", `escribe { "campo": valor, … } con las claves de «${clave}»`);
        if (++filas > TOPES_DE_DEFINICION.filas) return;
        let datos: Record<string, unknown>;
        try {
          datos = Object.fromEntries(Object.entries(fila).map(([k, v]) => [k, resolverValor(v, "2026-01-15", creados, donde)]));
        } catch (error) {
          p(donde, error instanceof DomainError ? error.message : "referencia inválida", "una relación se escribe «@clave:n» (n desde 0) y apunta a un registro que se crea antes");
          return;
        }
        const r = validateRecord(esquemas.get(clave)!, datos, { create: true, unit: "centavos" });
        if (!r.ok) for (const e of r.errors) p(e.key ? `${donde}.${e.key}` : donde, e.message, "corrige el valor según el tipo del campo; mira guia(tema: \"campos\")");
        if (parte === "ejemplos" && !Object.values(fila).some((v) => typeof v === "string" && v.includes(MARCA))) p(donde, `un ejemplo debe llevar la marca «${MARCA}» en algún texto`, `añade "${MARCA}" a un texto, por ejemplo "Aceite ${MARCA}"`);
        creados.set(clave, [...(creados.get(clave) ?? []), randomUUID()]);
        partes[parte][clave] = [...(partes[parte][clave] ?? []), fila];
      });
    }
  }
  if (filas > TOPES_DE_DEFINICION.filas) p("registros", `una definición admite hasta ${TOPES_DE_DEFINICION.filas} registros en total y mandaste ${filas}`, "carga el resto con «crear_registros», 500 por llamada");

  if (problemas.length) return terminar();
  return {
    problemas,
    armado: {
      id: "armado",
      nombre: "",
      descripcion: "",
      modulo: "libre",
      colecciones,
      tableros,
      notas,
      ...(Object.keys(partes.ejemplos).length ? { ejemplos: partes.ejemplos } : {}),
      ...(Object.keys(partes.registros).length ? { registros: partes.registros } : {}),
    },
  };
}

const definicionDeArea = z
  .record(z.string(), z.unknown())
  .describe(
    "La definición: { colecciones?: { clave: { nombre?, para?, campos: { clave: { tipo, etiqueta?, … } } } }, tableros?: [{ nombre, bloques: [{ id, tipo, ancho?, opciones }] }], notas?: [{ clase, texto }], ejemplos?: { clave: [registros con «(ejemplo)»] }, registros?: { clave: [registros] } }. Las colecciones se nombran por su clave, también en los bloques y en las relaciones. «guia» con el tema «armar» trae un ejemplo completo.",
  );
const conRegistros = z.boolean().default(false).describe("Crear también los registros de «ejemplos» y «registros» de la definición; sin esto no se crea ninguno.");
const salidaArmado = z.object({
  area: id,
  nombre: z.string(),
  version: z.number().int(),
  colecciones: z.record(z.string(), id).describe("Clave de cada colección creada y su id."),
  tableros: z.array(z.object({ tablero: id, nombre: z.string() })),
  notas: z.number().int(),
  registros: z.number().int(),
  lote: id.describe("Todo el armado comparte este lote: «deshacer_carga» lo archiva entero (el área la archiva solo su persona)."),
});

const zonaDe = async (tx: Tx): Promise<string> => (await tx.query("select timezone from profiles where user_id = app.user_id()")).rows[0]?.timezone ?? "UTC";

const EJEMPLO_DE_DEFINICION = {
  colecciones: {
    vehiculos: { nombre: "Vehículos", campos: { nombre: { tipo: "texto", requerido: true }, placas: { tipo: "texto" } } },
    servicios: { nombre: "Servicios", campos: { vehiculo: { tipo: "relacion", coleccion: "vehiculos" }, fecha: { tipo: "fecha", requerido: true }, costo: { tipo: "dinero", moneda: "MXN" } } },
  },
  tableros: [{ nombre: "Inicio", bloques: [{ id: "gasto", tipo: "cifra", opciones: { coleccion: "servicios", operacion: "suma", campo: "costo", titulo: "Gastado" } }] }],
};

/** Crea un área nueva con todo lo que trae la definición; la comparten armar_area y la instalación de una plantilla compartida. */
export async function armarArea(tx: Tx, e: { espacio: string; nombre: string; definicion: unknown; conRegistros: boolean; motivo: string }) {
  const { problemas, armado: plan } = problemasDeDefinicion(e.definicion, new Map(), new Set());
  if (problemas.length || !plan) throw invalidoCon(problemas);
  const lote = randomUUID();
  const area = await createArea(tx, { workspaceId: e.espacio, name: e.nombre, module: "libre", reason: e.motivo, batch: lote });
  const r = await colocar(tx, area.id, { ...plan, nombre: e.nombre, descripcion: e.nombre }, new Map(), { motivo: e.motivo, ejemplos: e.conRegistros, hoy: todayIn(new Date(), await zonaDe(tx)), lote });
  return { area: area.id, nombre: area.snapshot.name, version: area.snapshot.version, colecciones: r.colecciones, tableros: r.tableros, notas: r.notas, registros: r.ejemplos, lote, renglon: area.ledgerId };
}

export const armado: ActionDef[] = [
  defineAction({
    id: "nucleo.armar_area",
    descripcion: "Arma un área nueva completa en un solo paso atómico a partir de una definición: colecciones (con relaciones), tableros, notas y, si lo pides, registros. Con «prueba» valida todo y dice qué crearía sin escribir nada. Exige que tu persona administre el espacio y que esta llave tenga el permiso «crear áreas en este espacio» (apagado por omisión). Los problemas vienen juntos en «detalle.errores».",
    permiso: "definicion",
    prueba: true,
    entrada: z.strictObject({ espacio: id, nombre: z.string().trim().min(1).max(80), definicion: definicionDeArea, con_registros: conRegistros, motivo, ...ensayo }),
    salida: salidaArmado.extend({ renglon: id }),
    espacio: async (_, e) => e.espacio,
    creaAreas: true,
    ejemplo: (e) => ({ espacio: e.espacio, nombre: "Coche", definicion: EJEMPLO_DE_DEFINICION, motivo: "ejemplo" }),
    ejecutar: ({ tx }, e) => armarArea(tx, { espacio: e.espacio, nombre: e.nombre, definicion: e.definicion, conRegistros: e.con_registros, motivo: e.motivo }),
  }),

  defineAction({
    id: "nucleo.ampliar_area",
    descripcion: "Añade a un área que ya existe, en un solo paso atómico, lo que trae una definición: colecciones nuevas (con relaciones, también a las que el área ya tiene), tableros, notas y, si lo pides, registros. No cambia ni quita nada de lo que hay. Con «prueba» valida todo y dice qué añadiría sin escribir nada. Los problemas vienen juntos en «detalle.errores».",
    permiso: "definicion",
    prueba: true,
    entrada: z.strictObject({ area: areaRef, definicion: definicionDeArea, con_registros: conRegistros, motivo, ...ensayo }),
    salida: salidaArmado,
    area: async ({ tx }, e) => (await tx.query("select id from areas where id = $1 and not archived", [e.area])).rows[0]?.id ?? null,
    ejemplo: (e) => ({ area: e.area, definicion: EJEMPLO_DE_DEFINICION, motivo: "ejemplo" }),
    async ejecutar({ tx }, e) {
      const existentes = (await tx.query("select id, key, schema, archived from collections where area_id = $1", [e.area])).rows as { id: string; key: string; schema: Schema; archived: boolean }[];
      const vivas = existentes.filter((c) => !c.archived);
      const { problemas, armado: plan } = problemasDeDefinicion(e.definicion, new Map(vivas.map((c) => [c.key, c.schema])), new Set(existentes.map((c) => c.key)));
      if (problemas.length || !plan) throw invalidoCon(problemas);
      const area = (await tx.query("select name, version from areas where id = $1", [e.area])).rows[0] as { name: string; version: number };
      const lote = randomUUID();
      const previas: Previas = new Map(vivas.map((c) => [c.key, { id: c.id, schema: c.schema }]));
      const r = await colocar(tx, e.area, { ...plan, nombre: area.name, descripcion: area.name }, previas, { motivo: e.motivo, ejemplos: e.con_registros, hoy: todayIn(new Date(), await zonaDe(tx)), lote });
      return { area: e.area, nombre: area.name, version: area.version, colecciones: r.colecciones, tableros: r.tableros, notas: r.notas, registros: r.ejemplos, lote };
    },
  }),

  defineAction({
    id: "nucleo.exportar_area",
    descripcion: "Guarda un área como plantilla: devuelve su definición (colecciones, relaciones y tableros por clave, sin un solo id) lista para «armar_area» en otro espacio. Sin registros salvo que pidas «con_registros» (hasta 200 por colección). No lleva las notas ni lo que es de un módulo, y dice en «avisos» lo que dejó fuera.",
    permiso: "leer",
    entrada: z.strictObject({ area: areaRef, con_registros: z.boolean().default(false).describe("Incluir los registros vivos (hasta 200 por colección) como «registros» de la definición.") }),
    salida: z.object({ nombre: z.string(), definicion: z.record(z.string(), z.unknown()), registros: z.number().int(), avisos: z.array(z.string()).describe("Lo que no pudo viajar y por qué.") }),
    area: async ({ tx }, e) => (await tx.query("select id from areas where id = $1", [e.area])).rows[0]?.id ?? null,
    ejemplo: (e) => ({ area: e.area }),
    async ejecutar({ tx }, e) {
      return exportar(tx, e.area, e.con_registros);
    },
  }),
];

/** Las colecciones primero las que no dependen de otras: una relación puede nombrar a una anterior. */
function ordenar<T extends { key: string; schema: Schema }>(cols: T[]): T[] {
  const claves = new Set(cols.map((c) => c.key));
  const fuera: T[] = [];
  const quedan = [...cols];
  const depende = (c: T) => Object.values(c.schema.campos).filter((d) => d.tipo === "relacion" && d.coleccion !== c.key && claves.has(d.coleccion ?? "")).map((d) => d.coleccion!);
  while (quedan.length) {
    const i = quedan.findIndex((c) => depende(c).every((t) => fuera.some((f) => f.key === t) || !quedan.some((q) => q.key === t)));
    fuera.push(...quedan.splice(i < 0 ? 0 : i, 1));
  }
  return fuera;
}

export async function exportar(tx: Tx, areaId: string, conRegistros: boolean) {
  const avisos: string[] = [];
  const area = (await tx.query("select name from areas where id = $1", [areaId])).rows[0] as { name: string };
  const todas = (await tx.query("select id, key, name, schema, owner_module from collections where area_id = $1 and not archived order by id", [areaId])).rows as { id: string; key: string; name: string; schema: Schema; owner_module: string | null }[];
  for (const c of todas.filter((x) => x.owner_module)) avisos.push(`la colección «${c.key}» es del módulo «${c.owner_module}» y no viaja`);
  const exportables = ordenar(todas.filter((c) => !c.owner_module && c.key !== "notas"));
  const claveDe = new Map(todas.map((c) => [c.id, c.key]));
  const viajan = new Set(exportables.map((c) => c.key));

  const colecciones: Record<string, unknown> = {};
  for (const c of exportables) {
    const campos: Record<string, FieldDef> = {};
    for (const [k, d] of Object.entries(orderedFields(c.schema))) {
      if (d.tipo === "relacion" && !viajan.has(d.coleccion ?? "")) avisos.push(`el campo «${c.key}.${k}» apunta a «${d.coleccion}», que no viaja: se dejó fuera`);
      else campos[k] = d;
    }
    colecciones[c.key] = { nombre: c.name, campos };
  }

  const tableros: unknown[] = [];
  for (const t of (await tx.query("select name, definition from dashboards where area_id = $1 and visible order by id", [areaId])).rows as { name: string; definition: { bloques: { id: string; tipo: string; ancho?: number; plegado?: boolean; opciones: Record<string, any> }[]; orden_movil?: string[] } }[]) {
    const bloques: unknown[] = [];
    for (const b of t.definition.bloques) {
      const o = structuredClone(b.opciones);
      const sub = b.tipo === "tira" ? ((o.cifras ?? []) as Record<string, any>[]) : [o];
      const todosLeen = sub.every((x) => !x.resumen && claveDe.has(x.coleccion) && (viajan.has(claveDe.get(x.coleccion)!) || claveDe.get(x.coleccion) === "notas"));
      if (!todosLeen) {
        avisos.push(`el bloque «${b.id}» del tablero «${t.name}» lee otra área, un resumen de módulo o algo que no viaja: se dejó fuera`);
        continue;
      }
      for (const x of sub) x.coleccion = claveDe.get(x.coleccion);
      bloques.push({ id: b.id, tipo: b.tipo, ...(b.ancho !== undefined ? { ancho: b.ancho } : {}), ...(b.plegado ? { plegado: true } : {}), opciones: o });
    }
    if (bloques.length === 0) {
      avisos.push(`el tablero «${t.name}» se quedó sin bloques que viajen: no se incluyó`);
      continue;
    }
    const ids = new Set((bloques as { id: string }[]).map((b) => b.id));
    tableros.push({ nombre: t.name, bloques, ...(t.definition.orden_movil ? { orden_movil: t.definition.orden_movil.filter((x) => ids.has(x)) } : {}) });
  }

  const registros: Record<string, Record<string, unknown>[]> = {};
  let total = 0;
  if (conRegistros) {
    const indices = new Map<string, Map<string, number>>();
    let peso = 0;
    for (const c of exportables) {
      const { rows } = await tx.query("select id, data from records where collection_id = $1 and not archived order by id limit $2", [c.id, TOPES_DE_DEFINICION.registrosPorColeccion]);
      const propios = new Map<string, number>();
      const filas: Record<string, unknown>[] = [];
      for (const r of rows) {
        if (total >= TOPES_DE_DEFINICION.filas || peso > 200_000) {
          avisos.push(`se detuvo la copia de registros en «${c.key}»: la definición llegó a su tope de tamaño`);
          break;
        }
        const fila: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(r.data as Record<string, unknown>)) {
          const d = c.schema.campos[k];
          if (d?.tipo !== "relacion") fila[k] = v;
          else {
            const n = typeof v === "string" ? (d.coleccion === c.key ? propios : indices.get(d.coleccion ?? ""))?.get(v) : undefined;
            if (n !== undefined) fila[k] = `@${d.coleccion}:${n}`;
            else if (v != null) avisos.push(`un registro de «${c.key}» apuntaba a otro que no viaja: se dejó sin «${k}»`);
          }
        }
        propios.set(r.id, filas.length);
        filas.push(fila);
        total++;
        peso += JSON.stringify(fila).length;
      }
      indices.set(c.key, propios);
      if (filas.length) registros[c.key] = filas;
    }
  }
  return { nombre: area.name, definicion: { colecciones, ...(tableros.length ? { tableros } : {}), ...(total ? { registros } : {}) }, registros: total, avisos: [...new Set(avisos)] };
}
