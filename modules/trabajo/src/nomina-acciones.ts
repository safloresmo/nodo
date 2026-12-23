import { DESDE_DE_SIEMPRE, DomainError } from "@nodo/core";
import { type Tx, applyChange } from "@nodo/db";
import { type ActionDef, camposDeDinero, defineAction } from "@nodo/plugin-sdk";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { alta, area, bloquear, cambia, centavos, delArea, empleoRef, fecha, id, instante, motivo, pesos } from "./comun.ts";
import { GRUPOS_DE_CONCEPTO, TIPOS_DE_NOMINA } from "./esquema.ts";
import { extraerRecibo } from "./importar-xml.ts";
import { type ClaseDeConcepto, type Datos, type GrupoDeConcepto, type Reg, ahoraDe, empleoDe } from "./leer.ts";
import { PERIODICIDAD_SAT, type ReciboResumen, calcularNomina, nominaEnPesos, periodoDeClaveSat } from "./nomina.ts";

// Las acciones de la nómina: registrar y corregir un recibo (capturado o leído de su XML), ligarlo al depósito de Finanzas y leer
// lo que suman. Nodo guarda lo que dice el recibo y no calcula impuestos ni cuotas. Los conceptos de un recibo y sus totales se
// escriben juntos en una operación (un lote que «deshacer_carga» revierte) y la base comprueba que cuadren.

const AVISO_FISCAL = "Muestra lo que dicen tus recibos; no calcula impuestos y no es asesoría fiscal.";
const monto = z.union([z.string(), z.number()]).describe("En pesos: 120.50 o «$1,234.56».");
const tipo = z.string().trim().min(1).max(10).describe("La clave del catálogo del SAT (por ejemplo «001» sueldo, «002» ISR en una deducción); mira «tipos_de_concepto».");
const grupo = z.enum(GRUPOS_DE_CONCEPTO).describe("Cómo se suma en las cuentas: isr, seguridad_social, ahorro, retiro, vivienda, prestamo u otros. Sin él, el del tipo en tu catálogo.");
const comunes = { concepto: z.string().trim().min(1).max(200).optional().describe("Como lo dice el recibo; sin él, el nombre del tipo."), clave: z.string().trim().min(1).max(40).optional().describe("La clave interna del empleador, si la trae."), grupo: grupo.optional() };
const percepcion = z.strictObject({ tipo, ...comunes, gravado: monto.optional(), exento: monto.optional(), importe: monto.optional().describe("Si no distingues gravado y exento: todo se toma como gravado. Con uno de los dos, el otro es lo que falte.") });
const sencilla = z.strictObject({ tipo, ...comunes, importe: monto });
const paraFinanzasEntrada = z.strictObject({ area: id.describe("El área de Finanzas donde se registraría el depósito."), cuenta: z.string().trim().min(1).max(120).optional().describe("La cuenta donde cayó, si ya la sabes.") });

interface Linea {
  clase: ClaseDeConcepto;
  tipo: string;
  clave: string | null;
  concepto: string;
  grupo: GrupoDeConcepto | null;
  gravado: number | null;
  exento: number | null;
  importe: number;
}
interface Cabecera {
  periodo_desde: string;
  periodo_hasta: string;
  fecha_pago: string;
  dias_pagados: number | null;
  tipo_nomina: (typeof TIPOS_DE_NOMINA)[number];
  folio_fiscal: string | null;
  periodicidad: string | null;
  salario_base_cotizacion: number | null;
  salario_diario_integrado: number | null;
  nota: string | null;
  origen: "capturado" | "importado";
}

const requerirNomina = (datos: Datos) => {
  if (!datos.partes.nomina) throw new DomainError("invalido", "esa área no tiene la parte de nómina: quien la administra la activa con «activar_parte» (parte «nomina»)");
};
const UUID = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;

/** Una línea del recibo, ya en centavos: el nombre llano y el grupo del tipo salen del catálogo del área si la línea no los dice. */
function lineaDe(datos: Datos, clase: ClaseDeConcepto, l: { tipo: string; concepto?: string | undefined; clave?: string | undefined; grupo?: GrupoDeConcepto | undefined; gravado?: unknown; exento?: unknown; importe?: unknown }, avisos: string[]): Linea {
  const t = datos.tipos.find((x) => x.d.clase === clase && x.d.clave === l.tipo);
  if (!t) avisos.push(`el tipo «${l.tipo}» no está en tu catálogo de ${clase === "percepcion" ? "percepciones" : clase === "deduccion" ? "deducciones" : "otros pagos"}: se guardó igual, y puedes añadirlo en «tipos_de_concepto»`);
  const concepto = l.concepto ?? t?.d.nombre ?? l.tipo;
  const base = { clase, tipo: l.tipo, clave: l.clave ?? null, concepto, grupo: l.grupo ?? t?.d.grupo ?? null };
  if (clase !== "percepcion") return { ...base, gravado: null, exento: null, importe: centavos(l.importe, `importe de «${concepto}»`, true) };
  const g = l.gravado !== undefined ? centavos(l.gravado, `gravado de «${concepto}»`, true) : null;
  const e = l.exento !== undefined ? centavos(l.exento, `exento de «${concepto}»`, true) : null;
  const i = l.importe !== undefined ? centavos(l.importe, `importe de «${concepto}»`, true) : null;
  if (g === null && e === null) {
    if (i === null) throw new DomainError("invalido", `«${concepto}» necesita su importe, o lo gravado y lo exento`);
    avisos.push(`«${concepto}» no distingue gravado y exento: se tomó todo como gravado`);
    return { ...base, gravado: i, exento: 0, importe: i };
  }
  const gravado = g ?? (i !== null ? i - (e ?? 0) : 0);
  const exento = e ?? (i !== null ? i - gravado : 0);
  if (gravado < 0 || exento < 0 || (i !== null && i !== gravado + exento)) throw new DomainError("invalido", `en «${concepto}», lo gravado más lo exento debe sumar el importe`);
  return { ...base, gravado, exento, importe: gravado + exento };
}

const total = (lineas: Linea[], clase: ClaseDeConcepto) => lineas.filter((l) => l.clase === clase).reduce((a, l) => a + l.importe, 0);
const totales = (lineas: Linea[]) => {
  const p = total(lineas, "percepcion");
  const d = total(lineas, "deduccion");
  const o = total(lineas, "otro_pago");
  if (p + o - d < 0) throw new DomainError("invalido", "las deducciones pasan de lo percibido: el neto no puede ser negativo; revisa los importes");
  return { total_percepciones: p, total_deducciones: d, total_otros_pagos: o, neto: p + o - d };
};
const enRecibo = (c: Cabecera, t: ReturnType<typeof totales>, empleo: string, moneda: string) => ({ empleo, ...c, ...t, moneda });

/** El recibo que ya está: el mismo folio fiscal, o el mismo empleo, periodo y tipo de nómina. */
function repetidoDe(datos: Datos, empleo: string, c: Pick<Cabecera, "periodo_desde" | "periodo_hasta" | "tipo_nomina" | "folio_fiscal">, salvo?: string): Reg<Datos["recibos"][number]["d"]> | undefined {
  return datos.recibos.find((r) => r.id !== salvo && ((c.folio_fiscal !== null && r.d.folio_fiscal === c.folio_fiscal) || (r.d.empleo === empleo && r.d.periodo_desde === c.periodo_desde && r.d.periodo_hasta === c.periodo_hasta && r.d.tipo_nomina === c.tipo_nomina)));
}
const yaEsta = (r: { id: string }) => new DomainError("invalido", `ese recibo ya está registrado (${r.id}): corrígelo con «corregir_recibo»`, { recibo: r.id });

async function escribirConceptos(tx: Tx, datos: Datos, recibo: string, moneda: string, lineas: Linea[], razon: string, lote: string) {
  for (const l of lineas) {
    await alta(tx, datos, "conceptos", { recibo, clase: l.clase, tipo: l.tipo, concepto: l.concepto, importe: l.importe, moneda, ...(l.clave ? { clave: l.clave } : {}), ...(l.grupo ? { grupo: l.grupo } : {}), ...(l.clase === "percepcion" ? { gravado: l.gravado, exento: l.exento } : {}) }, razon, { lote });
  }
}

/** Lo que Finanzas necesita para recibir el depósito del recibo; la huella hace que repetirlo no lo duplique y deja ligarlo después. */
function paraFinanzas(recibo: string, empleo: string, c: Pick<Cabecera, "fecha_pago" | "periodo_desde" | "periodo_hasta">, neto: number, destino: z.infer<typeof paraFinanzasEntrada>) {
  const entrada: Record<string, unknown> = { area: destino.area, ...(destino.cuenta ? { cuenta: destino.cuenta } : {}), monto: pesos(neto), concepto: `Nómina de ${empleo} (${c.periodo_desde} al ${c.periodo_hasta})`, clase: "ingreso", fecha: c.fecha_pago, huella: `trabajo|recibo|${recibo}`, origen: "manual" };
  return { accion: "finanzas.registrar_movimiento" as const, entrada, faltan: [...(destino.cuenta ? [] : ["cuenta"]), "motivo"], despues: "Con el movimiento registrado, «ligar_recibo» lo une a este recibo (lo encuentra por su huella). Si quieres que cuente como ingreso ganado, «corregir_movimiento» con procedencia «ganado»." };
}

const salidaDeRecibo = z.object({
  recibo: id,
  version: z.number().int(),
  repetido: z.boolean().describe("true si ya estaba (misma huella): no se escribió nada."),
  empleo: z.string(),
  periodo_desde: z.string(),
  periodo_hasta: z.string(),
  fecha_pago: z.string(),
  bruto: z.string(),
  descuentos: z.string(),
  isr_retenido: z.string(),
  seguridad_social: z.string(),
  ahorro: z.string(),
  otros_pagos: z.string(),
  neto: z.string(),
  conceptos: z.number().int(),
  avisos: z.array(z.string()),
  lote: id,
  para_finanzas: z.object({ accion: z.literal("finanzas.registrar_movimiento"), entrada: z.record(z.string(), z.unknown()), faltan: z.array(z.string()), despues: z.string() }).nullable(),
  prueba: z.literal(true).optional(),
});

function respuesta(recibo: { id: string; version: number; repetido: boolean }, nombreDeEmpleo: string, c: Cabecera, lineas: Linea[], avisos: string[], lote: string, finanzas: ReturnType<typeof paraFinanzas> | null): z.input<typeof salidaDeRecibo> {
  const t = totales(lineas);
  const por = (g: GrupoDeConcepto) => lineas.filter((l) => l.clase === "deduccion" && (l.grupo ?? "otros") === g).reduce((a, l) => a + l.importe, 0);
  return { recibo: recibo.id, version: recibo.version, repetido: recibo.repetido, empleo: nombreDeEmpleo, periodo_desde: c.periodo_desde, periodo_hasta: c.periodo_hasta, fecha_pago: c.fecha_pago, bruto: pesos(t.total_percepciones), descuentos: pesos(t.total_deducciones), isr_retenido: pesos(por("isr")), seguridad_social: pesos(por("seguridad_social")), ahorro: pesos(por("ahorro")), otros_pagos: pesos(t.total_otros_pagos), neto: pesos(t.neto), conceptos: lineas.length, avisos, lote, para_finanzas: finanzas };
}

/** Lo que un recibo dice del fondo de ahorro cuando el fondo no tiene fecha de inicio, o una línea que parece ser de él y no está en el grupo «ahorro». */
function avisosDelFondo(datos: Datos, empleo: string, pago: string, lineas: Linea[], avisos: string[]): void {
  const propias = datos.fondos.filter((f) => f.d.empleo === empleo);
  const conAhorro = lineas.some((l) => l.clase === "deduccion" && l.grupo === "ahorro");
  if (conAhorro && propias.length > 0 && propias.every((f) => f.d.desde === DESDE_DE_SIEMPRE)) avisos.push(`este recibo trae ahorro y el fondo de ahorro no tiene fecha de inicio: pregunta «¿ya empezó tu fondo de ahorro?» y, si sí, actívalo con «definir_fondo_de_ahorro» y «desde»: «${pago}»`);
  for (const l of lineas) if (l.clase === "deduccion" && l.grupo !== "ahorro" && /ahorro/i.test(l.concepto)) avisos.push(`«${l.concepto}» parece el fondo de ahorro pero no está en el grupo «ahorro», así que no cuenta en él: pregunta si es el fondo de la persona y, si sí, «corregir_recibo» con las mismas deducciones y «grupo»: «ahorro» en esa línea`);
}

/** El camino común de capturar y de importar: revisa duplicados, escribe el recibo y todas sus líneas, y arma la respuesta. */
async function guardar(ctx: { tx: Tx }, datos: Datos, emp: Reg<{ nombre: string; moneda: string }>, c: Cabecera, lineas: Linea[], avisos: string[], razon: string, huellaDelUsuario: string | undefined, destino: z.infer<typeof paraFinanzasEntrada> | undefined) {
  if (!lineas.length) throw new DomainError("invalido", "un recibo lleva al menos una percepción, una deducción o un otro pago");
  const t = totales(lineas);
  const lote = randomUUID();
  avisosDelFondo(datos, emp.id, c.fecha_pago, lineas, avisos);
  // reintentar con la misma huella no es un error: responde el recibo que ya se escribió
  if (huellaDelUsuario) {
    const { rows } = await ctx.tx.query("select id, version from records where collection_id = $1 and fingerprint = $2 and not archived", [datos.colecciones.recibos, `recibo|${huellaDelUsuario}`]);
    if (rows[0]) return respuesta({ id: rows[0].id, version: rows[0].version, repetido: true }, emp.d.nombre, c, lineas, avisos, lote, destino ? paraFinanzas(rows[0].id, emp.d.nombre, c, t.neto, destino) : null);
  }
  const previo = repetidoDe(datos, emp.id, c);
  if (previo) throw yaEsta(previo);
  const hecho = await alta(ctx.tx, datos, "recibos", enRecibo(c, t, emp.id, emp.d.moneda), razon, { huella: huellaDelUsuario ? `recibo|${huellaDelUsuario}` : undefined, lote });
  if (!hecho.repeated) await escribirConceptos(ctx.tx, datos, hecho.recordId, emp.d.moneda, lineas, razon, lote);
  return respuesta({ id: hecho.recordId, version: hecho.record.version, repetido: hecho.repeated }, emp.d.nombre, c, lineas, avisos, lote, destino ? paraFinanzas(hecho.recordId, emp.d.nombre, c, t.neto, destino) : null);
}

const cabeceraComun = {
  periodo_desde: fecha.describe("El primer día del periodo que paga el recibo."),
  periodo_hasta: fecha.describe("El último día del periodo que paga el recibo."),
  fecha_pago: fecha.describe("El día en que se pagó."),
  dias_pagados: z.number().positive().max(400).optional().describe("Los días pagados (NumDiasPagados del recibo), si los trae."),
  tipo_nomina: z.enum(TIPOS_DE_NOMINA).default("ordinaria").describe("«extraordinaria» para aguinaldo, finiquito o reparto de utilidades."),
  periodicidad: z.string().trim().max(3).optional().describe("La clave de periodicidad del SAT que trae el recibo (02 semanal, 03 catorcenal, 04 quincenal, 05 mensual)."),
  salario_base_cotizacion: monto.optional().describe("El salario base de cotización, si el recibo lo trae."),
  salario_diario_integrado: monto.optional().describe("El salario diario integrado, si el recibo lo trae."),
  nota: z.string().trim().max(500).optional(),
};

const dineroOpcional = (v: unknown, que: string): number | null => (v === undefined || v === null ? null : centavos(v, que, true));

export const accionesDeNomina: ActionDef[] = [
  defineAction({
    id: "trabajo.registrar_recibo",
    descripcion:
      "Registra un recibo de nómina con todas sus líneas en una sola operación (todo o nada): el periodo que paga, la fecha de pago, sus percepciones (con lo gravado y lo exento de cada una), sus deducciones (ISR, IMSS, ahorro…) y sus otros pagos. Los totales y el neto los calcula Nodo de las líneas (neto = percepciones + otros pagos − deducciones); si mandas «neto» y no cuadra, no se guarda. Nodo registra lo que dice el recibo: no calcula impuestos ni cuotas. No repite un recibo (mismo folio fiscal, o mismo empleo, periodo y tipo de nómina). Con «para_finanzas» (el área de Finanzas) devuelve cómo registrar el depósito como ingreso, sin hacerlo. «deshacer_carga» con su «lote» lo revierte.",
    permiso: "datos",
    prueba: true,
    entrada: z.strictObject({
      area,
      empleo: empleoRef,
      ...cabeceraComun,
      folio_fiscal: z.string().regex(UUID, "el folio fiscal es un UUID").optional().describe("El UUID del timbre fiscal, si el recibo lo trae: evita registrarlo dos veces."),
      percepciones: z.array(percepcion).max(60).default([]),
      deducciones: z.array(sencilla).max(60).default([]),
      otros_pagos: z.array(sencilla).max(30).default([]),
      neto: monto.optional().describe("Lo que dice el recibo que te pagaron: si se manda, debe cuadrar con las líneas."),
      para_finanzas: paraFinanzasEntrada.optional(),
      huella: z.string().min(1).max(200).optional().describe("Repetir la llamada con la misma huella no duplica el recibo."),
      motivo,
      ...camposDeDinero,
    }),
    salida: salidaDeRecibo,
    area: delArea,
    ejemplo: (e) => ({ area: e.area, periodo_desde: "2026-12-07", periodo_hasta: "2026-12-13", fecha_pago: "2026-12-18", percepciones: [{ tipo: "001", concepto: "Sueldo", gravado: "1500.00" }], deducciones: [{ tipo: "002", importe: "100.00" }], motivo: "ejemplo" }),
    async ejecutar(ctx, e) {
      const { datos } = await ahoraDe(ctx.tx, e.area);
      requerirNomina(datos);
      const emp = empleoDe(datos, e.empleo);
      if (e.periodo_hasta < e.periodo_desde) throw new DomainError("invalido", "el periodo termina antes de empezar");
      const avisos: string[] = [];
      const lineas = [...e.percepciones.map((l) => lineaDe(datos, "percepcion", l, avisos)), ...e.deducciones.map((l) => lineaDe(datos, "deduccion", l, avisos)), ...e.otros_pagos.map((l) => lineaDe(datos, "otro_pago", l, avisos))];
      const t = totales(lineas);
      if (e.neto !== undefined && centavos(e.neto, "neto", true) !== t.neto) throw new DomainError("invalido", `el neto que mandas (${pesos(centavos(e.neto, "neto", true))}) no es percepciones más otros pagos menos deducciones (${pesos(t.neto)}): revisa las líneas`);
      if (e.periodicidad && periodoDeClaveSat(e.periodicidad) === null) avisos.push(`la periodicidad «${e.periodicidad}» no es de las que Trabajo conoce (02, 03, 04 o 05)`);
      else if (e.periodicidad && periodoDeClaveSat(e.periodicidad) !== (emp.d.periodo ?? "Semanal")) avisos.push(`el recibo dice pago ${periodoDeClaveSat(e.periodicidad)!.toLowerCase()} y el empleo dice ${(emp.d.periodo ?? "sin periodo").toLowerCase()}: si cambió, ajústalo con «definir_empleo»`);
      const c: Cabecera = { periodo_desde: e.periodo_desde, periodo_hasta: e.periodo_hasta, fecha_pago: e.fecha_pago, dias_pagados: e.dias_pagados ?? null, tipo_nomina: e.tipo_nomina, folio_fiscal: e.folio_fiscal?.toLowerCase() ?? null, periodicidad: e.periodicidad ?? null, salario_base_cotizacion: dineroOpcional(e.salario_base_cotizacion, "salario_base_cotizacion"), salario_diario_integrado: dineroOpcional(e.salario_diario_integrado, "salario_diario_integrado"), nota: e.nota ?? null, origen: "capturado" };
      return guardar(ctx, datos, emp, c, lineas, avisos, e.motivo, e.huella, e.para_finanzas);
    },
  }),

  defineAction({
    id: "trabajo.importar_recibo_xml",
    descripcion:
      "Registra un recibo de nómina a partir del XML timbrado (CFDI con el complemento de nómina 1.2) que manda el empleador: manda su texto en «xml». Lee el periodo, la fecha de pago, los días pagados, el UUID del timbre, el salario base de cotización y el diario integrado, y cada percepción (con gravado y exento), deducción y otro pago; no guarda la CURP, el RFC ni el número de seguro social. Lo valida a la defensiva: tamaño máximo de 1 MB, sin DTD ni entidades, sin red; un nodo desconocido se ignora; lo opcional que falta se dice en «avisos»; si los totales del recibo no cuadran con sus líneas se rechaza. No repite un recibo. Con «prueba» solo ensaya. «deshacer_carga» con su «lote» lo revierte.",
    permiso: "datos",
    prueba: true,
    entrada: z.strictObject({
      area,
      empleo: empleoRef,
      xml: z.string().min(20).max(1_000_000).describe("El texto del XML del recibo, tal cual."),
      para_finanzas: paraFinanzasEntrada.optional(),
      motivo,
      ...camposDeDinero,
    }),
    salida: salidaDeRecibo,
    area: delArea,
    ejemplo: (e) => ({ area: e.area, xml: "<cfdi:Comprobante xmlns:cfdi=\"http://www.sat.gob.mx/cfd/4\" Version=\"4.0\"/>", motivo: "ejemplo" }),
    async ejecutar(ctx, e) {
      const { datos } = await ahoraDe(ctx.tx, e.area);
      requerirNomina(datos);
      const emp = empleoDe(datos, e.empleo);
      const r = extraerRecibo(e.xml);
      if (r.moneda !== emp.d.moneda) throw new DomainError("invalido", `el recibo está en ${r.moneda} y el empleo «${emp.d.nombre}» en ${emp.d.moneda}`);
      const avisos = [...r.avisos];
      const lineas = r.lineas.map((l) => lineaDe(datos, l.clase, { tipo: l.tipo, concepto: l.concepto, ...(l.clave ? { clave: l.clave } : {}), ...(l.clase === "percepcion" ? { gravado: pesos(l.gravado ?? 0), exento: pesos(l.exento ?? 0) } : { importe: pesos(l.importe) }) }, avisos));
      if (r.periodicidad && periodoDeClaveSat(r.periodicidad) !== null && periodoDeClaveSat(r.periodicidad) !== (emp.d.periodo ?? "Semanal")) avisos.push(`el recibo dice pago ${periodoDeClaveSat(r.periodicidad)!.toLowerCase()} y el empleo dice ${(emp.d.periodo ?? "sin periodo").toLowerCase()}: si cambió, ajústalo con «definir_empleo»`);
      const c: Cabecera = { periodo_desde: r.periodo_desde, periodo_hasta: r.periodo_hasta, fecha_pago: r.fecha_pago, dias_pagados: r.dias_pagados, tipo_nomina: r.tipo_nomina, folio_fiscal: r.folio_fiscal, periodicidad: r.periodicidad, salario_base_cotizacion: r.salario_base_cotizacion, salario_diario_integrado: r.salario_diario_integrado, nota: null, origen: "importado" };
      const t = totales(lineas);
      if (t.neto !== r.neto) throw new DomainError("invalido", "el neto del recibo no coincide con sus líneas tras leerlo: no se guardó");
      return guardar(ctx, datos, emp, c, lineas, avisos, e.motivo, undefined, e.para_finanzas);
    },
  }),

  defineAction({
    id: "trabajo.corregir_recibo",
    descripcion:
      "Corrige un recibo ya registrado: sus fechas, los días pagados, el folio fiscal, los salarios, la nota y, si mandas «percepciones», «deducciones» u «otros_pagos», esas líneas COMPLETAS en lugar de las que había (las demás clases se quedan). Los totales y el neto se recalculan de las líneas y todo cuadra o no se guarda. Con «anular»: true archiva el recibo con sus líneas (nada se borra). Manda «version» (la que leíste) para no pisar un cambio ajeno. «deshacer_carga» con su «lote» lo revierte.",
    permiso: "datos",
    prueba: true,
    entrada: z.strictObject({
      area,
      recibo: id,
      version: z.number().int().optional().describe("La versión que leíste: si cambió, responde «conflicto»."),
      periodo_desde: fecha.optional(),
      periodo_hasta: fecha.optional(),
      fecha_pago: fecha.optional(),
      dias_pagados: z.number().positive().max(400).nullable().optional(),
      tipo_nomina: z.enum(TIPOS_DE_NOMINA).optional(),
      folio_fiscal: z.string().regex(UUID, "el folio fiscal es un UUID").nullable().optional(),
      periodicidad: z.string().trim().max(3).nullable().optional(),
      salario_base_cotizacion: monto.nullable().optional(),
      salario_diario_integrado: monto.nullable().optional(),
      nota: z.string().trim().max(500).nullable().optional(),
      percepciones: z.array(percepcion).max(60).optional(),
      deducciones: z.array(sencilla).max(60).optional(),
      otros_pagos: z.array(sencilla).max(30).optional(),
      anular: z.literal(true).optional().describe("Archiva el recibo y sus líneas."),
      motivo,
      ...camposDeDinero,
    }),
    salida: salidaDeRecibo,
    area: delArea,
    ejemplo: (e) => ({ area: e.area, recibo: e.registro, nota: "ejemplo", motivo: "ejemplo" }),
    async ejecutar(ctx, e) {
      const { datos } = await ahoraDe(ctx.tx, e.area);
      requerirNomina(datos);
      const r = datos.recibos.find((x) => x.id === e.recibo);
      if (!r) throw new DomainError("no_existe", "no hay un recibo con ese id en esta área");
      if (e.version !== undefined && e.version !== r.version) throw new DomainError("conflicto", "el recibo cambió desde que lo leíste: vuelve a leerlo");
      const emp = datos.empleos.find((x) => x.id === r.d.empleo);
      if (!emp) throw new DomainError("invalido", "el empleo de ese recibo ya no está");
      await bloquear(ctx.tx, r.id);
      const lote = randomUUID();
      const viejas = datos.conceptos.filter((c) => c.d.recibo === r.id);
      const avisos: string[] = [];
      const comoLinea = (c: Reg<Datos["conceptos"][number]["d"]>): Linea => ({ clase: c.d.clase, tipo: c.d.tipo, clave: c.d.clave, concepto: c.d.concepto, grupo: c.d.grupo, gravado: c.d.gravado, exento: c.d.exento, importe: c.d.importe });

      if (e.anular) {
        for (const c of viejas) await applyChange(ctx.tx, { collectionId: datos.colecciones.conceptos!, recordId: c.id, change: { kind: "archive", version: c.version }, reason: e.motivo, batch: lote });
        await applyChange(ctx.tx, { collectionId: datos.colecciones.recibos!, recordId: r.id, change: { kind: "archive", version: r.version }, reason: e.motivo, batch: lote });
        const vistas = viejas.map(comoLinea);
        const cab: Cabecera = { ...r.d, origen: r.d.origen };
        return respuesta({ id: r.id, version: r.version + 1, repetido: false }, emp.d.nombre, cab, vistas, ["el recibo quedó archivado con sus líneas"], lote, null);
      }

      const nuevas: Partial<Record<"percepciones" | "deducciones" | "otros_pagos", Linea[]>> = {};
      if (e.percepciones) nuevas.percepciones = e.percepciones.map((l) => lineaDe(datos, "percepcion", l, avisos));
      if (e.deducciones) nuevas.deducciones = e.deducciones.map((l) => lineaDe(datos, "deduccion", l, avisos));
      if (e.otros_pagos) nuevas.otros_pagos = e.otros_pagos.map((l) => lineaDe(datos, "otro_pago", l, avisos));
      const reemplaza = (clase: ClaseDeConcepto) => ({ percepcion: nuevas.percepciones, deduccion: nuevas.deducciones, otro_pago: nuevas.otros_pagos })[clase] !== undefined;
      const quedan = viejas.filter((c) => !reemplaza(c.d.clase));
      const lineas = [...quedan.map(comoLinea), ...(nuevas.percepciones ?? []), ...(nuevas.deducciones ?? []), ...(nuevas.otros_pagos ?? [])];
      const t = totales(lineas);

      const cab: Cabecera = {
        periodo_desde: e.periodo_desde ?? r.d.periodo_desde,
        periodo_hasta: e.periodo_hasta ?? r.d.periodo_hasta,
        fecha_pago: e.fecha_pago ?? r.d.fecha_pago,
        dias_pagados: e.dias_pagados === undefined ? r.d.dias_pagados : e.dias_pagados,
        tipo_nomina: e.tipo_nomina ?? r.d.tipo_nomina,
        folio_fiscal: e.folio_fiscal === undefined ? r.d.folio_fiscal : (e.folio_fiscal?.toLowerCase() ?? null),
        periodicidad: e.periodicidad === undefined ? r.d.periodicidad : e.periodicidad,
        salario_base_cotizacion: e.salario_base_cotizacion === undefined ? r.d.salario_base_cotizacion : dineroOpcional(e.salario_base_cotizacion, "salario_base_cotizacion"),
        salario_diario_integrado: e.salario_diario_integrado === undefined ? r.d.salario_diario_integrado : dineroOpcional(e.salario_diario_integrado, "salario_diario_integrado"),
        nota: e.nota === undefined ? r.d.nota : e.nota,
        origen: r.d.origen,
      };
      if (cab.periodo_hasta < cab.periodo_desde) throw new DomainError("invalido", "el periodo termina antes de empezar");
      const otro = repetidoDe(datos, r.d.empleo, cab, r.id);
      if (otro) throw yaEsta(otro);
      const tocaLineas = Object.keys(nuevas).length > 0;
      const sinCambio = !tocaLineas && (Object.keys(cab) as (keyof Cabecera)[]).every((k) => cab[k] === (r.d as unknown as Record<string, unknown>)[k]);
      if (sinCambio) throw new DomainError("invalido", "no mandaste nada que cambiar");

      for (const c of viejas.filter((x) => reemplaza(x.d.clase))) await applyChange(ctx.tx, { collectionId: datos.colecciones.conceptos!, recordId: c.id, change: { kind: "archive", version: c.version }, reason: e.motivo, batch: lote });
      const hecho = await cambia(ctx.tx, datos, "recibos", r, { ...cab, ...t }, e.motivo, lote);
      await escribirConceptos(ctx.tx, datos, r.id, r.d.moneda, [...(nuevas.percepciones ?? []), ...(nuevas.deducciones ?? []), ...(nuevas.otros_pagos ?? [])], e.motivo, lote);
      return respuesta({ id: r.id, version: hecho.record.version, repetido: false }, emp.d.nombre, cab, lineas, avisos, lote, null);
    },
  }),

  defineAction({
    id: "trabajo.ligar_recibo",
    descripcion:
      "Une un recibo con el ingreso de Finanzas que es su depósito neto, sin crear ni mover dinero: Trabajo y Finanzas no se enlazan solos y esto solo apunta de un lado. Manda «finanzas» (el área) y, si ya lo sabes, «movimiento»; sin él se busca el que se registró con la huella que dejó «para_finanzas». Compara el importe del ingreso con el neto del recibo y dice la diferencia, si cuadran y a cuántos días de la fecha de pago cayó; si no cuadran lo une igual y lo avisa. Con «quitar»: true deshace el enlace. Hace falta poder leer esa área de Finanzas. «deshacer_carga» con su «lote» lo revierte.",
    permiso: "datos",
    prueba: true,
    entrada: z.strictObject({
      area,
      recibo: id,
      finanzas: id.describe("El área de Finanzas donde está el ingreso."),
      movimiento: id.optional().describe("El movimiento de ingreso; sin él, el que lleva la huella del recibo."),
      quitar: z.literal(true).optional(),
      motivo,
      ...camposDeDinero,
    }),
    salida: z.object({
      recibo: id,
      movimiento: id.nullable(),
      neto: z.string(),
      importe: z.string().nullable(),
      diferencia: z.string().nullable().describe("Lo depositado menos el neto del recibo."),
      cuadra: z.boolean().nullable(),
      dias_de_diferencia: z.number().int().nullable().describe("Cuántos días después de la fecha de pago cayó (negativo, antes)."),
      avisos: z.array(z.string()),
      lote: id,
      prueba: z.literal(true).optional(),
    }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, recibo: e.registro, finanzas: e.area, motivo: "ejemplo" }),
    async ejecutar(ctx, e) {
      const { datos } = await ahoraDe(ctx.tx, e.area);
      requerirNomina(datos);
      const r = datos.recibos.find((x) => x.id === e.recibo);
      if (!r) throw new DomainError("no_existe", "no hay un recibo con ese id en esta área");
      await bloquear(ctx.tx, r.id);
      const lote = randomUUID();
      if (e.quitar) {
        if (r.d.ingreso_finanzas === null) throw new DomainError("invalido", "ese recibo no está ligado a ningún ingreso");
        await cambia(ctx.tx, datos, "recibos", r, { ingreso_finanzas: null }, e.motivo, lote);
        return { recibo: r.id, movimiento: null, neto: pesos(r.d.neto), importe: null, diferencia: null, cuadra: null, dias_de_diferencia: null, avisos: ["el enlace con Finanzas se quitó; el ingreso allá no se tocó"], lote };
      }
      const buscado = e.movimiento ? await ctx.tx.query("select r.id, r.data from records r join collections c on c.id = r.collection_id where r.id = $1 and r.area_id = $2 and c.key = 'movimientos' and c.owner_module = 'finanzas' and not r.archived", [e.movimiento, e.finanzas]) : await ctx.tx.query("select r.id, r.data from records r join collections c on c.id = r.collection_id where r.area_id = $1 and c.key = 'movimientos' and c.owner_module = 'finanzas' and not r.archived and r.fingerprint = $2", [e.finanzas, `trabajo|recibo|${r.id}`]);
      const m = buscado.rows[0] as { id: string; data: Record<string, unknown> } | undefined;
      if (!m) throw new DomainError("no_existe", e.movimiento ? "no veo ese movimiento en esa área de Finanzas (¿es de otra área, está archivado o tu llave no tiene acceso a Finanzas?)" : "no hay en esa área de Finanzas un ingreso con la huella de este recibo: regístralo con «para_finanzas» o manda «movimiento»");
      if (m.data.clase !== "ingreso") throw new DomainError("invalido", `ese movimiento es de clase «${String(m.data.clase)}», no un ingreso`);
      if (m.data.moneda !== r.d.moneda) throw new DomainError("invalido", `el ingreso es en ${String(m.data.moneda)} y el recibo en ${r.d.moneda}`);
      const otro = datos.recibos.find((x) => x.id !== r.id && x.d.ingreso_finanzas === m.id);
      if (otro) throw new DomainError("invalido", `ese ingreso ya está ligado a otro recibo (${otro.id})`);
      const importe = Number(m.data.importe);
      const diferencia = importe - r.d.neto;
      const dias = Math.round((Date.parse(`${String(m.data.fecha)}T00:00:00Z`) - Date.parse(`${r.d.fecha_pago}T00:00:00Z`)) / 86_400_000);
      const avisos: string[] = [];
      if (diferencia !== 0) avisos.push(`el ingreso (${pesos(importe)}) no es el neto del recibo (${pesos(r.d.neto)}): difieren ${pesos(Math.abs(diferencia))}. Se ligó igual; revisa si fue un depósito parcial, otro descuento o el ingreso equivocado`);
      if (Math.abs(dias) > 7) avisos.push(`el ingreso cayó ${Math.abs(dias)} días ${dias > 0 ? "después" : "antes"} de la fecha de pago del recibo`);
      await cambia(ctx.tx, datos, "recibos", r, { ingreso_finanzas: m.id }, e.motivo, lote);
      return { recibo: r.id, movimiento: m.id, neto: pesos(r.d.neto), importe: pesos(importe), diferencia: pesos(diferencia), cuadra: diferencia === 0, dias_de_diferencia: dias, avisos, lote };
    },
  }),

  defineAction({
    id: "trabajo.nomina",
    descripcion:
      "Lo que dicen tus recibos de nómina, sumado: por empleo y por año (el de la fecha de pago, como el ejercicio) el bruto, lo gravado y lo exento, el ISR retenido, las cuotas de seguridad social, el ahorro, los otros descuentos, los otros pagos y el neto; cada recibo del año con su desglose (con «detalle», sus conceptos), los promedios por recibo, el acumulado de cada año (el ISR retenido que verá Impuestos), el próximo pago esperado, los recibos que faltan (periodos ya pagados sin recibo) y, contra los turnos del periodo, las horas, lo estimado y la diferencia con el recibo. Un recibo ligado a Finanzas dice si su depósito cuadra. Nodo no calcula impuestos: muestra lo que trae el recibo y no es asesoría fiscal.",
    permiso: "leer",
    entrada: z.strictObject({ area, empleo: empleoRef, anio: z.number().int().min(2000).max(2100).optional().describe("El año de la fecha de pago; por omisión, el de hoy."), detalle: z.boolean().default(false).describe("Con true, cada recibo trae sus conceptos."), ahora: instante.optional().describe("Ver las cuentas como si ahora fuera este instante (UTC).") }),
    salida: z.record(z.string(), z.unknown()),
    area: delArea,
    ejemplo: (e) => ({ area: e.area }),
    async ejecutar(ctx, e) {
      const { datos, ms, hoy } = await ahoraDe(ctx.tx, e.area, e.ahora);
      requerirNomina(datos);
      const emp = e.empleo ? empleoDe(datos, e.empleo) : undefined;
      const empleos = calcularNomina(datos, hoy, ms, { ...(emp ? { empleo: emp.id } : {}), ...(e.anio ? { anio: e.anio } : {}) });
      const ligados = [...new Set(empleos.flatMap((n) => n.por_periodo.map((r) => r.ingreso_finanzas)).filter((x): x is string => x !== null))];
      const vistos = new Map<string, { importe: number; moneda: string }>();
      if (ligados.length) {
        const { rows } = await ctx.tx.query("select r.id, r.data from records r join collections c on c.id = r.collection_id where r.id = any($1::uuid[]) and c.key = 'movimientos' and c.owner_module = 'finanzas' and not r.archived", [ligados]);
        for (const r of rows) vistos.set(r.id as string, { importe: Number(r.data.importe), moneda: String(r.data.moneda) });
      }
      const conFinanzas = (r: ReciboResumen) => {
        const visto = r.ingreso_finanzas ? vistos.get(r.ingreso_finanzas) : undefined;
        const { conceptos, ...sin } = r;
        return { ...(e.detalle ? r : sin), finanzas: r.ingreso_finanzas === null ? null : visto ? { movimiento: r.ingreso_finanzas, importe: visto.importe, diferencia: visto.importe - r.neto, cuadra: visto.importe === r.neto } : { movimiento: r.ingreso_finanzas, visible: false } };
      };
      const salida = { hoy, estimado: true, aviso: AVISO_FISCAL, periodicidades_sat: PERIODICIDAD_SAT, empleos: empleos.map((n) => ({ ...n, por_periodo: n.por_periodo.map(conFinanzas) })) };
      return nominaEnPesos(salida) as Record<string, unknown>;
    },
  }),
];
