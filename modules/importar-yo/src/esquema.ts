import { type FieldDef, type Schema, validateCollectionSchema, validateRecord } from "@nodo/core";
import type { Aviso, ColeccionYo, RegistroYo } from "./tipos.ts";

// Esquemas y registros de «yo» al modelo de Nodo. Lo que no cabe exacto se conserva (texto, etiqueta, campo
// oculto) y se avisa; nunca se descarta un dato.

export const MONEDAS = ["MXN", "USD"];
const TOPE_CAMPOS = 60;
// el esquema que toda área de Nodo trae para «notas» (migración 0006)
export const ESQUEMA_NOTAS: Schema = {
  campos: {
    clase: { tipo: "texto", etiqueta: "Clase", requerido: true, opciones: ["regla", "observacion", "pendiente", "propuesta"] },
    texto: { tipo: "texto", etiqueta: "Nota", requerido: true },
    vence: { tipo: "fecha", etiqueta: "Vence" },
  },
  orden: ["clase", "texto", "vence"],
};

/** Clave de Nodo: minúsculas, números y «_». Los guiones de «yo» pasan a guion bajo. */
export const claveDe = (nombre: string): string => nombre.toLowerCase().replace(/-/g, "_");
export const nombreDe = (clave: string): string => {
  const t = clave.replace(/[_-]+/g, " ").trim();
  return t.charAt(0).toUpperCase() + t.slice(1);
};

export interface ColeccionTraducida {
  clave: string;
  nombre: string;
  esquema: Schema;
  /** Campo de «yo» → campo de Nodo (cambia solo si traía guion). */
  campos: Map<string, string>;
  registros: { ref: string; huella: string | null; datos: Record<string, unknown>; archivado: boolean }[];
  rechazados: { campo: string; n: number }[];
  archivadaEnYo: boolean;
  /** La colección «notas» ya existe en toda área nueva: no se crea, solo se llena. */
  existente: boolean;
}

const tipoDe = (v: unknown): FieldDef["tipo"] => (typeof v === "number" ? "numero" : typeof v === "boolean" ? "booleano" : "texto");

/**
 * Traduce una colección con sus registros. `donde` es «área.colección» para los avisos.
 * Valida cada registro con el validador de Nodo; el que no pasa se cuenta por campo en `rechazados`.
 */
export function traducirColeccion(area: string, c: ColeccionYo, avisos: Aviso[]): ColeccionTraducida {
  const donde = `${area}.${c.nombre}`;
  const aviso = (codigo: string, detalle?: string, en = donde) => avisos.push({ codigo, donde: en, ...(detalle ? { detalle } : {}) });
  const esNotas = c.nombre === "notas";
  const campos = new Map<string, string>();
  const usadas = new Set<string>();
  const nombreLibre = (yo: string) => {
    let k = claveDe(yo);
    for (let i = 2; usadas.has(k); i++) k = `${claveDe(yo)}_${i}`;
    usadas.add(k);
    campos.set(yo, k);
    return k;
  };

  const defs: Record<string, FieldDef> = {};
  if (esNotas) {
    for (const k of Object.keys(ESQUEMA_NOTAS.campos)) {
      usadas.add(k);
      campos.set(k, k);
    }
    Object.assign(defs, ESQUEMA_NOTAS.campos);
    for (const yo of Object.keys(c.esquema.campos)) if (!campos.has(yo)) aviso("campo_de_notas_sin_lugar", yo);
  } else {
    // primero los que otros campos nombran (moneda_en) no importa: se mapean después de nombrar todos
    for (const yo of Object.keys(c.esquema.campos)) nombreLibre(yo);
    for (const [yo, f] of Object.entries(c.esquema.campos)) {
      const clave = campos.get(yo)!;
      const en = `${donde}.${yo}`;
      const def: FieldDef = { tipo: "texto" };
      let etiqueta: string = typeof f.etiqueta === "string" && f.etiqueta.trim() ? f.etiqueta : nombreDe(yo);
      switch (f.tipo) {
        case "texto":
        case "numero":
        case "entero":
        case "booleano":
        case "fecha":
        case "lista":
        case "enlace":
          def.tipo = f.tipo;
          break;
        case "imagen":
          def.tipo = "enlace";
          aviso("tipo_aproximado", "imagen→enlace", en);
          break;
        case "fotos":
          def.tipo = "texto";
          aviso("tipo_aproximado", "fotos→texto (una dirección por renglón)", en);
          break;
        case "dinero": {
          const fija = typeof f.moneda === "string" ? f.moneda : null;
          const enOtro = typeof f.moneda_en === "string" ? f.moneda_en : null;
          const otras = enOtro ? c.registros.some((r) => r.datos[enOtro] != null && !MONEDAS.includes(String(r.datos[enOtro]))) : false;
          if ((fija && !MONEDAS.includes(fija)) || otras) {
            // Nodo solo maneja pesos y dólares: los centavos se guardan enteros y la moneda queda dicha en la etiqueta
            def.tipo = "entero";
            etiqueta = `${etiqueta} (centavos${fija ? ` ${fija}` : ""})`;
            aviso("moneda_no_soportada", fija ?? "moneda_en", en);
          } else {
            def.tipo = "dinero";
            if (fija) def.moneda = fija as "MXN" | "USD";
            else if (enOtro && campos.has(enOtro)) def.moneda_en = campos.get(enOtro)!;
          }
          break;
        }
        default:
          def.tipo = "texto";
          aviso("tipo_desconocido", String(f.tipo), en);
      }
      if (typeof f.unidad === "string") {
        etiqueta = `${etiqueta} (${f.unidad})`;
        aviso("unidad_en_etiqueta", undefined, en);
      }
      def.etiqueta = etiqueta;
      if (f.requerido === true) def.requerido = true;
      if (f.alta === true) def.alta = true;
      if (Array.isArray(f.opciones) && def.tipo === "texto") def.opciones = f.opciones;
      if (["numero", "entero", "dinero"].includes(def.tipo) || (f.tipo === "dinero" && def.tipo === "entero")) {
        if (typeof f.minimo === "number") def.minimo = f.minimo;
        if (typeof f.maximo === "number") def.maximo = f.maximo;
      }
      if (f.privado === true) aviso("campo_privado", undefined, en);
      if (f.pesos === true || f.renglones === true) aviso("lista_con_formato", f.pesos ? "pesos" : "renglones", en);
      defs[clave] = def;
    }
    // un dato fuera del esquema (un campo que «yo» ya quitó) queda en un campo oculto
    const extras = new Map<string, FieldDef["tipo"]>();
    for (const r of c.registros) for (const [k, v] of Object.entries(r.datos)) if (!campos.has(k) && v != null && !extras.has(k)) extras.set(k, tipoDe(v));
    for (const [yo, tipo] of extras) {
      if (Object.keys(defs).length >= TOPE_CAMPOS) {
        aviso("campo_fuera_de_esquema_perdido", yo);
        continue;
      }
      defs[nombreLibre(yo)] = { tipo, etiqueta: nombreDe(yo), oculto: true };
      aviso("campo_fuera_de_esquema", yo);
    }
  }

  const traducir = (r: RegistroYo): Record<string, unknown> => {
    const d: Record<string, unknown> = {};
    for (const [yo, v] of Object.entries(r.datos)) {
      const k = campos.get(yo);
      if (!k || v == null) continue;
      d[k] = c.esquema.campos[yo]?.tipo === "fotos" && Array.isArray(v) ? v.join("\n") : v;
    }
    if (esNotas && d.clase !== undefined && !ESQUEMA_NOTAS.campos.clase!.opciones!.includes(String(d.clase))) {
      d.clase = "observacion";
      aviso("clase_de_nota_cambiada", undefined, donde);
    } else if (esNotas && d.clase === "regla") {
      // las reglas las escribe una persona de forma expresa: un archivo ajeno solo propone
      d.clase = "propuesta";
      aviso("regla_importada_como_propuesta", undefined, donde);
    }
    return d;
  };
  const filas = c.registros.map((r) => ({ r, datos: traducir(r) }));

  // un registro viejo puede no traer lo que el esquema hoy pide: se afloja el campo (se avisa) en vez de perder el registro
  let esquema = (esNotas ? ESQUEMA_NOTAS : { campos: defs, orden: Object.keys(defs) }) as Schema;
  const aflojados = new Set<string>();
  if (!esNotas) {
    for (const f of filas) {
      const v = validateRecord(esquema, f.datos, { create: true, unit: "centavos" });
      if (!v.ok) for (const e of v.errors) if (e.message.startsWith("falta el campo") && !aflojados.has(e.key)) aflojados.add(e.key);
    }
    for (const k of aflojados) {
      const { requerido: _r, alta: _a, ...resto } = defs[k]!;
      defs[k] = resto;
      aviso("campo_aflojado", undefined, `${donde}.${k}`);
    }
    esquema = validateCollectionSchema({ campos: defs, orden: Object.keys(defs) });
  }

  const rechazos = new Map<string, number>();
  const registros: ColeccionTraducida["registros"] = [];
  for (const { r, datos } of filas) {
    const v = validateRecord(esquema, datos, { create: true, unit: "centavos" });
    if (v.ok) registros.push({ ref: r.id, huella: r.huella, datos: v.data, archivado: r.archivado });
    else for (const e of v.errors) rechazos.set(e.key, (rechazos.get(e.key) ?? 0) + 1);
  }
  if (c.archivada) aviso("coleccion_archivada_en_yo", "queda viva: archívala desde la web");
  return { clave: esNotas ? "notas" : claveDe(c.nombre), nombre: esNotas ? "Notas" : nombreDe(c.nombre), esquema, campos, registros, rechazados: [...rechazos].map(([campo, n]) => ({ campo, n })), archivadaEnYo: c.archivada, existente: esNotas };
}
