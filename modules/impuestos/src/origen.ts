import { normalizeConcept } from "@nodo/core";
import type { Tx } from "@nodo/db";
import type { Faltante, LineaDeIngreso } from "./calculos.ts";
import type { Datos, Fuente, Reg } from "./leer.ts";

// Lo que Impuestos junta del año sin copiarlo: lee de Finanzas (ingresos con su procedencia o categoría, aportaciones de retiro
// deducibles, UMA) y de Trabajo (recibos de nómina) con el permiso de quien mira, y nunca escribe allá. Un módulo no importa de
// otro: se lee por la base, y la seguridad por filas decide qué se ve. Un área que quien mira no puede leer simplemente no existe.

export interface SinAsignar {
  tipo: "procedencia";
  valor: string;
  total: number;
  n: number;
}
export interface Origen {
  finanzas: { area: string; nombre: string } | null;
  trabajo: { area: string; nombre: string } | null;
  lineas: LineaDeIngreso[];
  /** Ingresos de Finanzas del ejercicio que ninguna fuente reclama, por procedencia: lo que falta asignar. */
  sin_asignar: SinAsignar[];
  retiro: { monto: number; n: number } | null;
  uma_de_finanzas: number | null;
  faltan: Faltante[];
  avisos: string[];
}

const TOPE = 20_000;
const norm = (v: unknown) => normalizeConcept(typeof v === "string" ? v : "");

export async function areaDe(tx: Tx, modulo: "finanzas" | "trabajo", elegida: string | null, requerida: boolean, faltan: Faltante[]): Promise<{ area: string; nombre: string } | null> {
  const { rows } = await tx.query("select id, name from areas where module = $1 and not archived order by created_at, id", [modulo]);
  if (elegida) {
    const r = rows.find((x) => x.id === elegida);
    if (r) return { area: r.id, nombre: r.name };
    if (requerida) faltan.push({ que: `leer el área de ${modulo === "finanzas" ? "Finanzas" : "Trabajo"} que dice tu perfil (no existe o no la puedes ver)`, como: "«definir_perfil» con «area_finanzas» o «area_trabajo» de un área que sí veas" });
    return null;
  }
  if (rows.length === 1) return { area: rows[0].id, nombre: rows[0].name };
  if (requerida) faltan.push({ que: rows.length ? `elegir de cuál área de ${modulo === "finanzas" ? "Finanzas" : "Trabajo"} se lee (hay ${rows.length})` : `un área de ${modulo === "finanzas" ? "Finanzas" : "Trabajo"} que puedas leer`, como: rows.length ? "«definir_perfil» con «area_finanzas» o «area_trabajo»" : "da acceso de lectura a esa área, o quita las fuentes que la usan" });
  return null;
}

export async function coleccionesDeOtro(tx: Tx, area: string, modulo: string, claves: string[]): Promise<Record<string, string>> {
  const { rows } = await tx.query("select key, id from collections where area_id = $1 and owner_module = $2 and not archived and key = any($3)", [area, modulo, claves]);
  return Object.fromEntries(rows.map((r) => [r.key as string, r.id as string]));
}

const vacia = (f: Reg<Fuente>, etiqueta: string, de: "trabajo" | "finanzas"): LineaDeIngreso => ({ fuente: f.id, etiqueta, de, regimen: f.d.regimen, bruto: 0, gravado: 0, exento: 0, retenido: 0, n: 0, sin_desglose: 0 });

/** Junta del ejercicio lo que dicen Trabajo y Finanzas, según las fuentes que la persona asignó a un régimen. */
export async function leerOrigen(tx: Tx, datos: Pick<Datos, "fuentes" | "tipos" | "perfiles">, ejercicio: number, elegidas: { finanzas: string | null; trabajo: string | null }): Promise<Origen> {
  const faltan: Faltante[] = [];
  const avisos: string[] = [];
  const desde = `${ejercicio}-01-01`;
  const hasta = `${ejercicio}-12-31`;
  const deNomina = datos.fuentes.filter((f) => f.d.tipo === "nomina");
  const deFinanzas = datos.fuentes.filter((f) => f.d.tipo !== "nomina");
  const quiereRetiro = datos.tipos.some((t) => t.d.desde_finanzas === "aportaciones_retiro");
  const finanzas = await areaDe(tx, "finanzas", elegidas.finanzas, deFinanzas.length > 0 || quiereRetiro, faltan);
  const trabajo = await areaDe(tx, "trabajo", elegidas.trabajo, deNomina.length > 0, faltan);
  const lineas: LineaDeIngreso[] = [];
  const excluidos = new Set<string>();

  // ---- Trabajo: los recibos del ejercicio (por fecha de pago), cada uno con su gravado, su exento y el ISR que retuvo
  if (trabajo && deNomina.length) {
    const cols = await coleccionesDeOtro(tx, trabajo.area, "trabajo", ["recibos", "conceptos", "tipos_de_concepto", "empleos"]);
    if (!cols.recibos || !cols.conceptos) faltan.push({ que: "que el área de Trabajo tenga la nómina activada", como: "«ampliar_area» o «actualizar_area» en Trabajo" });
    else {
      const { rows: recibos } = await tx.query("select id, data from records where collection_id = $1 and not archived and data->>'fecha_pago' between $2 and $3 order by data->>'fecha_pago', id limit $4", [cols.recibos, desde, hasta, TOPE + 1]);
      if (recibos.length > TOPE) faltan.push({ que: "menos de 20 000 recibos en el ejercicio", como: "revisa la nómina de Trabajo" });
      const { rows: conceptos } = recibos.length ? await tx.query("select data from records where collection_id = $1 and not archived and data->>'recibo' = any($2::text[])", [cols.conceptos, recibos.map((r) => r.id)]) : { rows: [] };
      const { rows: tipos } = cols.tipos_de_concepto ? await tx.query("select data from records where collection_id = $1 and not archived", [cols.tipos_de_concepto]) : { rows: [] };
      const grupoDeTipo = new Map(tipos.map((t) => [`${t.data.clase}|${t.data.clave}`, t.data.grupo as string | undefined]));
      const nombres = new Map<string, string>();
      if (cols.empleos) for (const e of (await tx.query("select id, data->>'nombre' as nombre from records where collection_id = $1 and not archived", [cols.empleos])).rows) nombres.set(e.id, e.nombre ?? "");
      const porRecibo = new Map<string, { gravado: number; exento: number; isr: number; percepciones: number; lineas: { concepto: string; gravado: number; exento: number }[] }>();
      for (const c of conceptos) {
        const x = porRecibo.get(c.data.recibo) ?? { gravado: 0, exento: 0, isr: 0, percepciones: 0, lineas: [] };
        if (c.data.clase === "percepcion") {
          x.lineas.push({ concepto: String(c.data.concepto ?? "Otros"), gravado: c.data.gravado ?? 0, exento: c.data.exento ?? 0 });
          x.gravado += c.data.gravado ?? 0;
          x.exento += c.data.exento ?? 0;
          x.percepciones++;
        } else if (c.data.clase === "deduccion" && (c.data.grupo ?? grupoDeTipo.get(`${c.data.clase}|${c.data.tipo}`)) === "isr") x.isr += c.data.importe ?? 0;
        porRecibo.set(c.data.recibo, x);
      }
      // cada recibo va a la fuente de su empleo; una fuente sin empleo toma lo que ninguna específica reclamó
      const porNombre = new Map<string, Reg<Fuente>>();
      let general: Reg<Fuente> | undefined;
      for (const f of deNomina) {
        if (f.d.valor) porNombre.set(norm(f.d.valor), f);
        else general = f;
      }
      const acum = new Map<string, LineaDeIngreso>();
      let otraMoneda = 0;
      for (const r of recibos) {
        if ((r.data.moneda ?? "MXN") !== "MXN") {
          otraMoneda++;
          continue;
        }
        const empleo = nombres.get(r.data.empleo) ?? "";
        const f = porNombre.get(norm(empleo)) ?? general;
        if (!f) continue;
        const l = acum.get(f.id) ?? vacia(f, f.d.valor ? `Nómina de ${f.d.valor}` : "Nómina", "trabajo");
        const x = porRecibo.get(r.id) ?? { gravado: 0, exento: 0, isr: 0, percepciones: 0, lineas: [] };
        l.n++;
        const fecha = String(r.data.fecha_pago ?? "");
        if (fecha && fecha > (l.ultima_fecha ?? "")) l.ultima_fecha = fecha;
        l.conceptos ??= [];
        for (const p of x.lineas) {
          const k = l.conceptos.find((y) => norm(y.concepto) === norm(p.concepto));
          if (k) (k.n++, (k.gravado += p.gravado), (k.exento += p.exento));
          else l.conceptos.push({ concepto: p.concepto, n: 1, gravado: p.gravado, exento: p.exento });
        }
        l.bruto += r.data.total_percepciones ?? 0;
        l.gravado += x.gravado;
        l.exento += x.exento;
        l.retenido += x.isr;
        if (x.gravado + x.exento === 0 && (r.data.total_percepciones ?? 0) > 0) l.sin_desglose++;
        if (typeof r.data.ingreso_finanzas === "string") excluidos.add(r.data.ingreso_finanzas);
        acum.set(f.id, l);
      }
      if (otraMoneda) avisos.push(`${otraMoneda} ${otraMoneda === 1 ? "recibo de nómina está en otra moneda y no se cuenta" : "recibos de nómina están en otra moneda y no se cuentan"}`);
      for (const f of deNomina) lineas.push(acum.get(f.id) ?? vacia(f, f.d.valor ? `Nómina de ${f.d.valor}` : "Nómina", "trabajo"));
      if (general && porNombre.size === 0 && nombres.size > 1) avisos.push("la nómina de todos tus empleos va a un solo régimen: si no es así, asigna cada empleo por su nombre");
    }
  }

  // ---- Finanzas: ingresos del ejercicio por procedencia o categoría, retiro deducible y UMA
  let sin_asignar: SinAsignar[] = [];
  let retiro: Origen["retiro"] = null;
  let umaDeFinanzas: number | null = null;
  if (finanzas) {
    const cols = await coleccionesDeOtro(tx, finanzas.area, "finanzas", ["movimientos", "categorias", "aportaciones_retiro", "umas"]);
    if (cols.movimientos) {
      const { rows: movs } = await tx.query("select id, data from records where collection_id = $1 and not archived and data->>'clase' = 'ingreso' and data->>'fecha' between $2 and $3 order by data->>'fecha', id limit $4", [cols.movimientos, desde, hasta, TOPE + 1]);
      if (movs.length > TOPE) faltan.push({ que: "menos de 20 000 ingresos en el ejercicio", como: "revisa los ingresos de Finanzas" });
      const categorias = new Map<string, string>();
      if (cols.categorias) for (const c of (await tx.query("select id, data->>'nombre' as nombre from records where collection_id = $1 and not archived", [cols.categorias])).rows) categorias.set(c.id, c.nombre ?? "");
      const porProcedencia = deFinanzas.filter((f) => f.d.tipo === "procedencia");
      const porCategoria = deFinanzas.filter((f) => f.d.tipo === "categoria");
      const acum = new Map<string, LineaDeIngreso>();
      const libres = new Map<string, SinAsignar>();
      let otraMoneda = 0;
      let enNomina = 0;
      let dobles = 0;
      for (const m of movs) {
        if ((m.data.moneda ?? "MXN") !== "MXN") {
          otraMoneda++;
          continue;
        }
        const procedencia = norm(m.data.procedencia);
        const categoria = norm(categorias.get(m.data.categoria));
        const delProcedencia = porProcedencia.find((f) => norm(f.d.valor) === procedencia && procedencia !== "");
        const delCategoria = porCategoria.find((f) => norm(f.d.valor) === categoria && categoria !== "");
        if (delProcedencia && delCategoria && delProcedencia.d.regimen !== delCategoria.d.regimen) dobles++;
        const f = delProcedencia ?? delCategoria;
        const importe = typeof m.data.importe === "number" ? m.data.importe : 0;
        // un depósito que ya cuenta como recibo de nómina no se cuenta otra vez, ni queda como sin asignar
        if (excluidos.has(m.id)) {
          enNomina++;
          continue;
        }
        if (!f) {
          const texto = String(m.data.procedencia ?? "").trim() || "Sin procedencia";
          const l = libres.get(norm(texto)) ?? { tipo: "procedencia" as const, valor: texto, total: 0, n: 0 };
          l.total += importe;
          l.n++;
          libres.set(norm(texto), l);
          continue;
        }
        const l = acum.get(f.id) ?? vacia(f, etiquetaDeFinanzas(f.d.tipo, f.d.valor), "finanzas");
        const bruto = typeof m.data.bruto === "number" && m.data.bruto > 0 ? m.data.bruto : importe;
        l.n++;
        if (typeof m.data.fecha === "string" && m.data.fecha > (l.ultima_fecha ?? "")) l.ultima_fecha = m.data.fecha;
        l.bruto += bruto;
        l.gravado += bruto;
        l.retenido += typeof m.data.retencion === "number" ? m.data.retencion : 0;
        acum.set(f.id, l);
      }
      for (const f of deFinanzas) lineas.push(acum.get(f.id) ?? vacia(f, etiquetaDeFinanzas(f.d.tipo, f.d.valor), "finanzas"));
      sin_asignar = [...libres.values()].sort((a, b) => b.total - a.total).slice(0, 20);
      if (otraMoneda) avisos.push(`${otraMoneda} ${otraMoneda === 1 ? "ingreso de Finanzas está en otra moneda y no se cuenta" : "ingresos de Finanzas están en otra moneda y no se cuentan"}`);
      if (enNomina) avisos.push(`${enNomina} ${enNomina === 1 ? "depósito de Finanzas ya cuenta como recibo de nómina de Trabajo y no se suma otra vez" : "depósitos de Finanzas ya cuentan como recibos de nómina de Trabajo y no se suman otra vez"}`);
      if (dobles) avisos.push(`${dobles} ${dobles === 1 ? "ingreso de Finanzas cae en dos fuentes de distinto régimen: se cuenta" : "ingresos de Finanzas caen en dos fuentes de distinto régimen: se cuentan"} en la de su procedencia`);
    } else if (deFinanzas.length) faltan.push({ que: "que el área de Finanzas tenga movimientos", como: "usa un área de Finanzas del módulo" });

    if (cols.aportaciones_retiro) {
      const { rows } = await tx.query("select data from records where collection_id = $1 and not archived and data->>'deducible' = 'true' and (data->>'ejercicio')::int = $2", [cols.aportaciones_retiro, ejercicio]);
      const mxn = rows.filter((r) => (r.data.moneda ?? "MXN") === "MXN");
      if (mxn.length < rows.length) avisos.push(`${rows.length - mxn.length} aportación(es) de retiro en otra moneda no se cuentan`);
      retiro = { monto: mxn.reduce((a, r) => a + (r.data.monto ?? 0), 0), n: mxn.length };
    }
    if (cols.umas) {
      const { rows } = await tx.query("select data from records where collection_id = $1 and not archived and (data->>'ejercicio')::int = $2 limit 1", [cols.umas, ejercicio]);
      umaDeFinanzas = typeof rows[0]?.data.valor_anual === "number" ? rows[0].data.valor_anual : null;
    }
  }
  return { finanzas, trabajo, lineas, sin_asignar, retiro, uma_de_finanzas: umaDeFinanzas, faltan, avisos };
}

const PROCEDENCIAS: Record<string, string> = { rendimiento: "Intereses de tus cuentas", ganado: "Ingresos aparte", familia: "Dinero de familia" };
/** Cómo se llama en pantalla una fuente que lee Finanzas: corta y sin jerga. */
function etiquetaDeFinanzas(tipo: string | null | undefined, valor: string | null | undefined): string {
  if (tipo === "procedencia") return PROCEDENCIAS[valor ?? ""] ?? `Ingresos «${valor}»`;
  return `Categoría «${valor}»`;
}
