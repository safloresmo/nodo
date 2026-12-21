import { isCalendarDate, normalizeConcept, pesosToCents, redondeoMitad } from "@nodo/core";
import type { ClaseMovimiento } from "./calculos.ts";
import { type Frecuencia, mesesDespues, siguienteFecha, sumarDias } from "./calculos.ts";
import { colecciones as DEL_MODULO } from "./esquema.ts";

// El mapeo puro de la exportación de «yo» a lo que se escribe en Finanzas. Sin base ni archivos: recibe las
// filas ya leídas y devuelve el plan de altas más el reporte. Sigue lo que hacía «yo» (src/pagos.js y
// public/finanzas.js): las cuentas, tarjetas y deudas se nombran por texto; el saldo de una cuenta es su campo
// «saldo» y el de una tarjeta, el «restante» de su deuda; un traspaso es un solo registro con «cuenta» y
// «destino»; un pago de tarjeta lleva la categoría «pago_deuda» y en «destino» el nombre de la deuda.
// Las advertencias nombran el id de «yo», nunca un concepto ni una cifra.

export interface FilaYo {
  id: string;
  datos: Record<string, any>;
  archivado: boolean;
  huella?: string | null | undefined;
}
export interface RenglonYo {
  id: string;
  /** El registro de «yo» al que se refiere; null si el renglón es de una colección, un tablero o el área. */
  registro: string | null;
  cuando: string;
  autor: string;
  accion: string;
  tipo: string;
  antes: unknown;
  despues: unknown;
  motivo: string | null;
}
export interface ExportacionYo {
  /** Día de la exportación, AAAA-MM-DD: fecha de los saldos de apertura de lo que no tiene movimientos. */
  fecha: string;
  colecciones: Record<string, FilaYo[]>;
  /** El esquema de cada colección de «yo», para las que llegan como colecciones genéricas. */
  esquemas?: Record<string, unknown> | undefined;
  libro: RenglonYo[];
}

type Clase = "efectivo" | "corriente" | "ahorro" | "inversion" | "retiro" | "credito" | "prestamo";
type Moneda = "MXN" | "USD";
export interface CuentaPlan {
  ref: string;
  nombre: string;
  clase: Clase;
  moneda: Moneda;
  datos: Record<string, unknown>;
  /** Archivada en «yo», sin saldo ni movimientos vivos: se escribe archivada. */
  archivada: boolean;
  /** El saldo que «yo» mostraba y que debe tener en Nodo al terminar, en centavos. */
  esperado: number;
  /** La cuenta de la que salió su último pago: las proyecciones saben de dónde se paga. */
  paga_con: string | null;
}
export interface MovimientoPlan {
  ref: string;
  huella: string;
  cuenta: string;
  fecha: string;
  importe: number;
  moneda: Moneda;
  concepto: string;
  clase: ClaseMovimiento;
  categoria: string | null;
  /** Une los lados de un traspaso o pago: el id del registro de «yo». */
  operacion: string | null;
  tipo_cambio: number | null;
  extra: Record<string, unknown>;
  archivado: boolean;
}
export interface FilaPlan {
  ref: string;
  datos: Record<string, unknown>;
  archivado: boolean;
}
export interface Plan {
  categorias: (FilaPlan & { creada: boolean })[];
  cuentas: CuentaPlan[];
  aperturas: MovimientoPlan[];
  movimientos: MovimientoPlan[];
  cuotas: { ref: string; cuenta: string; fecha: string; monto: number; moneda: Moneda; concepto: string }[];
  metas: (FilaPlan & { guardado: number; cuenta: string | null })[];
  recurrentes: (FilaPlan & { cuenta: string | null; categoria: string | null })[];
  /** La nómina y los cargos fijos de tipo «ingreso» de «yo». */
  ingresos: (FilaPlan & { cuenta: string | null; categoria: string | null })[];
  /** El valor que «yo» tenía anotado de cada inversión. */
  valuaciones: { ref: string; cuenta: string; fecha: string; valor: number; moneda: Moneda }[];
  porConfirmar: FilaPlan[];
  notas: FilaPlan[];
  /** Colecciones de «yo» sin lógica en esta fase: llegan tal cual, con su esquema. */
  genericas: { clave: string; nombre: string; esquema: unknown; registros: FilaPlan[] }[];
  libro: RenglonYo[];
  reporte: {
    aperturas: { cuenta: string; saldo_en_yo: number; suma_de_movimientos: number; apertura: number }[];
    categorias_creadas: string[];
    advertencias: string[];
  };
}

// las colecciones con correspondencia propia; las demás de Finanzas llegan como genéricas
const PROPIAS = new Set(["cuentas", "tarjetas", "deudas", "movimientos", "categorias", "pagos_deuda", "metas", "recurrentes", "por_confirmar", "notas", "nomina", "inversiones"]);
const CLASES: readonly string[] = ["efectivo", "corriente", "ahorro", "inversion", "retiro"];

// la clave de una categoría como la comparaba «yo»: sin acentos ni mayúsculas y los nombres viejos unidos a los de hoy
const SINONIMOS: Record<string, string> = { otros: "gasto", traspaso: "transferencia_interna", intereses: "rendimientos", interes: "rendimientos" };
export const claveCategoria = (c: unknown): string => {
  const k = String(c ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").trim().toLowerCase().replace(/\s+/g, "_");
  return SINONIMOS[k] ?? k;
};
// en «yo» no eran categorías: el valor por omisión de un gasto o un ingreso, o la clase del movimiento
const NINGUNA = new Set(["", "gasto", "ingreso", "sin_categoria", "transferencia_interna", "pago_deuda", "saldo_inicial"]);
// las que «yo» traía de fábrica y valían sin estar en su catálogo
const DE_YO: Record<string, string> = { comida: "Comida", super: "Súper", transporte: "Transporte", salud: "Salud", casa: "Casa", ocio: "Ocio", ropa: "Ropa", compra: "Compras", suscripcion: "Suscripciones", sueldo: "Sueldo", rendimientos: "Rendimientos", prestamo: "Préstamo", saldo_casa: "Saldo casa", ppr: "PPR", ahorro_voluntario: "Ahorro voluntario" };
const DE_INGRESO = new Set(["sueldo", "rendimientos"]);
// lo que llegó en un traspaso entre monedas: «yo» lo escribía al final del concepto
// acotada: un concepto ajeno con miles de comas no la vuelve cuadrática
const LLEGAN = /\(llegan [^\d]{0,12}([\d,]{1,20}\.\d\d), TC ([\d.]{1,12})\)$/;

const entero = (v: unknown): number | null => (typeof v === "number" && Number.isSafeInteger(v) ? v : null);
const numero = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const texto = (v: unknown): string | null => (typeof v === "string" && v.trim() !== "" ? v.trim() : null);
const fechaO = (v: unknown): string | null => (typeof v === "string" && isCalendarDate(v) ? v : null);
const dia = (v: unknown): number | null => (Number.isInteger(v) && (v as number) >= 1 && (v as number) <= 31 ? (v as number) : null);
const monedaDe = (v: unknown): Moneda | null => {
  const m = String(v ?? "MXN").trim().toUpperCase();
  return m === "MXN" || m === "USD" ? m : null;
};
const clave = (t: unknown) => normalizeConcept(String(t ?? ""));
const terminaciones = (v: unknown): string[] | null => {
  const t = (Array.isArray(v) ? v : [v]).flatMap((x) => String(x ?? "").match(/\d{4}/g) ?? []);
  return t.length ? t.slice(0, 12) : null;
};
const nombreDeClave = (k: string) => {
  const s = k.replace(/_/g, " ");
  return s.charAt(0).toUpperCase() + s.slice(1);
};
// el texto nombra a la cuenta como palabra entera, no como parte de otra
const nombra = (t: unknown, nombre: string) => new RegExp(`(^|[^\\p{L}\\p{N}])${nombre.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}($|[^\\p{L}\\p{N}])`, "u").test(clave(t));
const sinNulos = (o: Record<string, unknown>) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== null && v !== undefined));

// la nómina de «yo»: cuántas veces cabe cada periodo en un mes, y cómo suma cada clase al depósito
const AL_MES: Record<string, number> = { dia: 26, semana: 52 / 12, quincena: 2, mes: 1, año: 1 / 12 };
const SIGNO: Record<string, number> = { sueldo: 1, descuento: -1, ahorro: -1, bono: 1 };
const FRECUENCIA_DE_NOMINA: Record<string, Frecuencia | undefined> = { semana: "semanal", quincena: "quincenal", mes: "mensual", año: "anual" };

/** La primera fecha de pago desde `desde`: el día de pago de un sueldo mensual, el 15 y el último de uno quincenal; null si no se puede saber. */
function siguientePago(frecuencia: Frecuencia, diaPago: string | null, desde: string): string | null {
  if (frecuencia === "mensual") {
    const d = /^\d{1,2}$/.test(diaPago ?? "") ? Number(diaPago) : 0;
    if (d < 1 || d > 31) return null;
    const esteMes = mesesDespues(desde, 0, d);
    return esteMes >= desde ? esteMes : mesesDespues(desde, 1, d);
  }
  if (frecuencia === "quincenal") {
    const quince = mesesDespues(desde, 0, 15);
    if (quince >= desde) return quince;
    const ultimo = sumarDias(mesesDespues(desde, 1, 1), -1);
    return ultimo >= desde ? ultimo : mesesDespues(desde, 1, 15);
  }
  return null;
}
/** La próxima vez desde `desde` que cae el día y el mes de `fecha`. */
function proximoAnual(fecha: string, desde: string): string {
  const anios = Number(desde.slice(0, 4)) - Number(fecha.slice(0, 4));
  const f = mesesDespues(fecha, 12 * anios);
  return f >= desde ? f : mesesDespues(fecha, 12 * (anios + 1));
}

export function planDeImportacion(exp: ExportacionYo): Plan {
  const col = (k: string) => exp.colecciones[k] ?? [];
  const advertencias: string[] = [];
  const avisa = (m: string) => advertencias.push(m);

  // categorías: el catálogo de «yo»; las de fábrica que se usan y las que están fuera de todo se crean al usarse
  const categorias: Plan["categorias"] = col("categorias").map((f) => {
    const k = claveCategoria(f.datos.clave) || claveCategoria(f.datos.nombre);
    return { ref: f.id, archivado: f.archivado, creada: false, datos: { nombre: texto(f.datos.nombre) ?? nombreDeClave(k), clave: k || null, grupo: texto(f.datos.grupo), tipo: f.datos.tipo === "ingreso" ? "ingreso" : "gasto", necesidad: typeof f.datos.necesidad === "boolean" ? f.datos.necesidad : null, oculta: typeof f.datos.oculta === "boolean" ? f.datos.oculta : null, orden: entero(f.datos.orden) } };
  });
  const porClave = new Map(categorias.filter((c) => !c.archivado).map((c) => [String(c.datos.clave), c.ref]));
  const categoriasFuera: string[] = [];
  const categoriaRef = (v: unknown): string | null => {
    const k = claveCategoria(v);
    if (NINGUNA.has(k)) return null;
    const hay = porClave.get(k);
    if (hay) return hay;
    const ref = `categoria:${k}`;
    categorias.push({ ref, archivado: false, creada: true, datos: { nombre: DE_YO[k] ?? nombreDeClave(k), clave: k, tipo: DE_INGRESO.has(k) ? "ingreso" : "gasto" } });
    if (!DE_YO[k]) categoriasFuera.push(k);
    porClave.set(k, ref);
    return ref;
  };

  // cuentas: las propias; cada tarjeta con su deuda (la que nombra en «deuda», o la del mismo nombre) es una cuenta
  // de crédito; las deudas sin tarjeta son préstamos. El saldo que «yo» mostraba: «saldo» o −«restante».
  const deudas = col("deudas");
  const cuentas: CuentaPlan[] = [];
  const moneda = (f: FilaYo, v: unknown): Moneda => {
    const m = monedaDe(v);
    if (!m) avisa(`${f.id} está en una moneda que Nodo no maneja: se toma como pesos y no cuadrará`);
    return m ?? "MXN";
  };
  for (const f of col("cuentas")) {
    const d = f.datos;
    const clase = (CLASES.includes(d.tipo) ? d.tipo : "corriente") as Clase;
    if (!CLASES.includes(d.tipo)) avisa(`la cuenta ${f.id} es de tipo «${String(d.tipo)}»: se importa como corriente`);
    if (entero(d.saldo) === null) avisa(`la cuenta ${f.id} no tiene saldo en «yo»: se toma como cero`);
    const m = moneda(f, d.moneda);
    cuentas.push({ ref: f.id, nombre: texto(d.nombre) ?? f.id, clase, moneda: m, archivada: f.archivado, esperado: entero(d.saldo) ?? 0, paga_con: null, datos: sinNulos({ nombre: texto(d.nombre) ?? f.id, clase, moneda: m, banco: texto(d.banco), terminaciones: terminaciones(d.terminaciones), tasa: numero(d.tasa), retencion: numero(d.retencion), base_dias: entero(d.base_dias), tope: entero(d.tope), tasa_excedente: numero(d.tasa_excedente), tasa_hasta: fechaO(d.tasa_hasta), tope_deposito: typeof d.tope_deposito === "boolean" ? d.tope_deposito : null, capitaliza: texto(d.capitaliza), saldo_al: fechaO(d.saldo_al), nota: texto(d.nota) }) });
  }
  const usadas = new Set<string>();
  for (const f of col("tarjetas")) {
    const t = f.datos;
    const deuda = deudas.find((x) => clave(x.datos.nombre) === clave(t.deuda ?? t.nombre));
    if (deuda) usadas.add(deuda.id);
    const dd = deuda?.datos ?? {};
    const m = moneda(f, dd.moneda);
    const estado = texto(t.estado);
    cuentas.push({ ref: f.id, nombre: texto(t.nombre) ?? f.id, clase: "credito", moneda: m, archivada: f.archivado, esperado: 0 - (entero(dd.restante) ?? 0), paga_con: null, datos: sinNulos({ nombre: texto(t.nombre) ?? f.id, clase: "credito", moneda: m, banco: texto(t.banco), terminaciones: terminaciones(t.terminaciones), dia_corte: dia(t.dia_corte) ?? dia(dd.dia_corte), dia_pago: dia(t.dia_pago) ?? dia(dd.dia_pago), limite: entero(t.limite), tasa: numero(dd.tasa), red: texto(t.red), acreedor: texto(dd.acreedor), principal: entero(dd.principal), pago_minimo: entero(dd.pago_minimo), tope_personal: entero(t.tope_personal), msi_futuros: entero(t.msi_futuros), nota: estado && estado !== "activa" ? `En «yo»: ${estado.replace(/_/g, " ")}` : null }) });
    if (!deuda && estado === "activa") avisa(`la tarjeta ${f.id} no tiene deuda en «yo»: empieza en cero`);
  }
  for (const f of deudas.filter((x) => !usadas.has(x.id))) {
    const d = f.datos;
    const m = moneda(f, d.moneda);
    cuentas.push({ ref: f.id, nombre: texto(d.nombre) ?? f.id, clase: "prestamo", moneda: m, archivada: f.archivado, esperado: 0 - (entero(d.restante) ?? 0), paga_con: null, datos: sinNulos({ nombre: texto(d.nombre) ?? f.id, clase: "prestamo", moneda: m, dia_corte: dia(d.dia_corte), dia_pago: dia(d.dia_pago), tasa: numero(d.tasa), acreedor: texto(d.acreedor), principal: entero(d.principal), pago_minimo: entero(d.pago_minimo) }) });
  }
  // inversiones y retiro: cada una es una cuenta cuyo saldo es lo aportado; lo que valían se anota aparte, con su fecha
  const valores: { ref: string; cuenta: string; fecha: string; valor: number; moneda: Moneda }[] = [];
  for (const f of col("inversiones")) {
    const d = f.datos;
    const clase: Clase = /afore|ppr/i.test(String(d.tipo ?? "")) ? "retiro" : "inversion";
    const m = moneda(f, d.moneda);
    const valor = entero(d.valor);
    let aportado = entero(d.aportado);
    if (aportado === null) {
      aportado = valor !== null && valor > 0 ? valor : 0;
      if (aportado > 0) avisa(`la inversión ${f.id} no dice cuánto se aportó: se toma su valor como lo aportado`);
    }
    if (d.aporte) avisa(`la inversión ${f.id} tiene una aportación automática en «yo»: no se importa; las aportaciones se registran con un traspaso`);
    const tipo = texto(d.tipo);
    cuentas.push({ ref: f.id, nombre: texto(d.nombre) ?? f.id, clase, moneda: m, archivada: f.archivado, esperado: aportado, paga_con: null, datos: sinNulos({ nombre: texto(d.nombre) ?? f.id, clase, moneda: m, rendimiento: numero(d.rendimiento), nota: [texto(d.nota), tipo ? `En «yo»: ${tipo}` : null].filter(Boolean).join(" · ") || null }) });
    if (valor !== null && valor >= 0) valores.push({ ref: `valor:${f.id}`, cuenta: f.id, fecha: fechaO(d.valor_al) ?? exp.fecha, valor, moneda: m });
  }
  // por nombre, como «yo»: primero las cuentas, luego las tarjetas (por su nombre o el de su deuda), luego los préstamos;
  // lo vivo gana a lo archivado
  const porNombre = new Map<string, CuentaPlan>();
  const nombres = (c: CuentaPlan): string[] => {
    const f = col("tarjetas").find((t) => t.id === c.ref);
    return [c.nombre, ...(f?.datos.deuda ? [f.datos.deuda] : [])];
  };
  const orden = (c: CuentaPlan) => (c.archivada ? 0 : 3) + (c.clase === "prestamo" ? 0 : c.clase === "credito" ? 1 : 2);
  for (const c of [...cuentas].sort((a, b) => orden(a) - orden(b))) for (const n of nombres(c)) porNombre.set(clave(n), c);
  const cuentaDe = (n: unknown) => (texto(n) ? porNombre.get(clave(n)) : undefined);

  // movimientos
  const movimientos: MovimientoPlan[] = [];
  for (const f of col("movimientos")) {
    const d = f.datos;
    const monto = entero(d.monto);
    const fecha = fechaO(d.fecha);
    const cuenta = cuentaDe(d.cuenta);
    if (!monto || monto <= 0 || !fecha || !cuenta) {
      avisa(`el movimiento ${f.id} no trae ${!cuenta ? "una cuenta que exista" : !fecha ? "fecha" : "un monto"}: se omite`);
      continue;
    }
    if ((monedaDe(d.moneda) ?? "?") !== cuenta.moneda) {
      avisa(`el movimiento ${f.id} no está en la moneda de su cuenta: se omite`);
      continue;
    }
    const o = texto(d.origen);
    const extra = sinNulos({ procedencia: texto(d.procedencia), etiqueta: texto(d.etiqueta), bruto: entero(d.bruto), retencion: entero(d.retencion), imss: entero(d.imss), cfdi: texto(d.uuid), unico: typeof d.unico === "boolean" ? d.unico : null, origen: o === "telefono" ? "telefono" : o?.startsWith("recurrente") ? "recurrente" : "yo", nota: o && !/^(telefono|recurrente|meses|pagos_deuda|cobros)(:|$)/.test(o) ? o : null });
    const base = { fecha, concepto: texto(d.concepto) ?? "Sin concepto", archivado: f.archivado, extra, tipo_cambio: null };
    if (o?.startsWith("meses:")) avisa(`el movimiento ${f.id} es una compra a meses: entra como un cargo por el total y sus mensualidades siguen en los pagos pendientes`);

    // traspaso: sale de «cuenta» y llega a «destino», como lo mostraba la página aunque diga «entrada»;
    // pago de tarjeta: categoría «pago_deuda» con el nombre de la deuda en «destino» o, si no lo trae, en el concepto
    const pago = d.traspaso !== true && claveCategoria(d.categoria) === "pago_deuda";
    if (d.traspaso === true || pago) {
      let destino = cuentaDe(d.destino);
      if (pago && !texto(d.destino)) {
        const nombradas = new Set([...porNombre].filter(([n, c]) => (c.clase === "credito" || c.clase === "prestamo") && nombra(d.concepto, n)).map(([, c]) => c));
        destino = nombradas.size === 1 ? [...nombradas][0] : undefined;
        if (destino) avisa(`el pago ${f.id} no dice a qué tarjeta va: se toma la que nombra su concepto`);
      }
      if (!destino || destino === cuenta) {
        // sin la otra cuenta no hay dos lados: queda de un solo lado como ajuste, que no es gasto ni ingreso
        const entra = d.traspaso === true && d.sentido === "entrada";
        avisa(`el ${pago ? "pago" : "traspaso"} ${f.id} no dice ${pago ? "a qué tarjeta va" : "la otra cuenta"}: queda como ajuste de un solo lado`);
        const nota = [extra.nota, "En «yo» no decía la otra cuenta"].filter(Boolean).join(" · ");
        movimientos.push({ ...base, extra: { ...extra, nota }, ref: f.id, huella: `yo|${f.id}`, cuenta: cuenta.ref, moneda: cuenta.moneda, importe: entra ? monto : -monto, clase: "ajuste", categoria: null, operacion: null });
        continue;
      }
      if (d.traspaso === true && d.sentido === "entrada") avisa(`el traspaso ${f.id} dice «entrada»: se toma como salida de su cuenta hacia su destino, como lo mostraba «yo»`);
      let llega = monto;
      let tipo_cambio: number | null = null;
      if (destino.moneda !== cuenta.moneda) {
        const m = LLEGAN.exec(String(d.concepto ?? "").slice(-100));
        if (!m || !((pesosToCents(m[1]) ?? 0) > 0)) {
          avisa(`el traspaso ${f.id} es entre monedas y su concepto no dice cuánto llegó: se omite`);
          continue;
        }
        llega = pesosToCents(m[1]) ?? monto;
        // los montos mandan (la base exige que el tipo de cambio salga de ellos); el del concepto solo se contrasta
        const [pesos, dolares] = cuenta.moneda === "MXN" ? [monto, llega] : [llega, monto];
        tipo_cambio = pesos / dolares;
        if (Math.abs(Number(m[2]) - tipo_cambio) / tipo_cambio > 0.01) avisa(`el traspaso ${f.id} dice un tipo de cambio que no corresponde a sus montos: se usa el de los montos`);
      }
      const clase = destino.clase === "credito" || destino.clase === "prestamo" ? "pago_tarjeta" : "traspaso";
      movimientos.push({ ...base, ref: f.id, huella: `yo|${f.id}`, cuenta: cuenta.ref, moneda: cuenta.moneda, importe: -monto, clase, categoria: null, operacion: f.id, tipo_cambio });
      movimientos.push({ ...base, ref: `${f.id}|2`, huella: `yo|${f.id}|2`, cuenta: destino.ref, moneda: destino.moneda, importe: llega, clase, categoria: null, operacion: f.id, tipo_cambio });
      continue;
    }
    if (d.sentido !== "entrada" && d.sentido !== "salida") {
      avisa(`el movimiento ${f.id} no dice si entra o sale (en «yo» no movía nada): se omite`);
      continue;
    }
    const entra = d.sentido === "entrada";
    const deuda = cuenta.clase === "credito" || cuenta.clase === "prestamo";
    const clase: ClaseMovimiento = claveCategoria(d.categoria) === "saldo_inicial" ? "saldo_inicial" : !entra ? "gasto" : deuda || d.procedencia === "reembolso" ? "reembolso" : "ingreso";
    movimientos.push({ ...base, ref: f.id, huella: `yo|${f.id}`, cuenta: cuenta.ref, moneda: cuenta.moneda, importe: entra ? monto : -monto, clase, categoria: clase === "saldo_inicial" ? null : categoriaRef(d.categoria), operacion: null });
  }

  // de dónde se paga cada tarjeta o préstamo: la cuenta de la que salió su último pago
  for (const c of cuentas.filter((x) => (x.clase === "credito" || x.clase === "prestamo") && !x.archivada)) {
    const ultimo = movimientos.filter((m) => m.clase === "pago_tarjeta" && m.cuenta === c.ref && m.importe > 0 && !m.archivado).sort((a, b) => (a.fecha < b.fecha ? 1 : a.fecha > b.fecha ? -1 : a.ref < b.ref ? 1 : -1))[0];
    const lado = ultimo && movimientos.find((m) => m.operacion === ultimo.operacion && m.importe < 0);
    const origen = lado && cuentas.find((x) => x.ref === lado.cuenta);
    if (origen && !origen.archivada && ["efectivo", "corriente", "ahorro"].includes(origen.clase)) c.paga_con = origen.ref;
  }

  // saldo de apertura: lo que falta para que la suma de los movimientos vivos dé el saldo de «yo»
  const aperturas: MovimientoPlan[] = [];
  const reporteApertura: Plan["reporte"]["aperturas"] = [];
  for (const c of cuentas) {
    const propios = movimientos.filter((m) => m.cuenta === c.ref && !m.archivado);
    const suma = propios.reduce((a, m) => a + m.importe, 0);
    const apertura = c.esperado - suma;
    if (apertura === 0) continue;
    const primero = propios.map((m) => m.fecha).sort()[0];
    aperturas.push({ ref: `inicial:${c.ref}`, huella: `yo|inicial|${c.ref}`, cuenta: c.ref, fecha: primero ? sumarDias(primero, -1) : exp.fecha, importe: apertura, moneda: c.moneda, concepto: "Saldo de apertura", clase: "saldo_inicial", categoria: null, operacion: null, tipo_cambio: null, extra: { origen: "yo" }, archivado: false });
    reporteApertura.push({ cuenta: c.nombre, saldo_en_yo: c.esperado, suma_de_movimientos: suma, apertura });
  }

  // lo que falta pagar de cada tarjeta o préstamo: sus pagos pendientes vivos son cuotas sin compra
  const cuotas: Plan["cuotas"] = [];
  for (const f of col("pagos_deuda")) {
    if (f.archivado || f.datos.estado === "pagado") continue;
    const cuenta = cuentaDe(f.datos.deuda);
    const monto = entero(f.datos.monto);
    const fecha = fechaO(f.datos.fecha);
    if (!cuenta || !monto || monto <= 0 || !fecha) {
      avisa(`el pago pendiente ${f.id} no trae ${!cuenta ? "una deuda que exista" : !fecha ? "fecha" : "un monto"}: se omite`);
      continue;
    }
    cuotas.push({ ref: f.id, cuenta: cuenta.ref, fecha, monto, moneda: cuenta.moneda, concepto: texto(f.datos.etiqueta) ?? texto(f.datos.nota) ?? `Pago de ${cuenta.nombre}` });
  }

  const ref = (n: unknown) => cuentaDe(n)?.ref ?? null;
  const ESTADOS: Record<string, string> = { activa: "activo", activo: "activo", pausada: "pausado", pausado: "pausado", cancelada: "cancelado", cancelado: "cancelado" };
  const recurrentes: Plan["recurrentes"] = [];
  const ingresos: Plan["ingresos"] = [];
  for (const f of col("recurrentes")) {
    const d = f.datos;
    const tipo = texto(d.tipo) ?? "gasto";
    if (!fechaO(d.siguiente_fecha)) avisa(`el cargo fijo ${f.id} no trae su siguiente fecha: se pone la de la exportación`);
    const comun = { nombre: texto(d.nombre) ?? f.id, monto: entero(d.monto), moneda: monedaDe(d.moneda), frecuencia: texto(d.frecuencia), dia: dia(d.dia), siguiente_fecha: fechaO(d.siguiente_fecha) ?? exp.fecha, estado: ESTADOS[String(d.estado ?? "activa")] ?? "activo" };
    if (tipo === "ingreso") ingresos.push({ ref: f.id, archivado: f.archivado, cuenta: ref(d.cuenta), categoria: categoriaRef(d.categoria), datos: sinNulos({ ...comun, clase: "otro" }) });
    else if (tipo === "gasto") recurrentes.push({ ref: f.id, archivado: f.archivado, cuenta: ref(d.cuenta), categoria: categoriaRef(d.categoria), datos: sinNulos({ ...comun, como_cancelar: texto(d.como_cancelar) }) });
    else avisa(`el cargo fijo ${f.id} es un ${tipo} de «yo»: en Nodo un traspaso se registra con «registrar_traspaso» y no se importa como cargo fijo`);
  }

  // la nómina: el sueldo vigente es un ingreso recurrente por lo que cae en cada pago (el neto de su recibo o, si no, el
  // sueldo menos descuentos y ahorro más bonos, llevado al periodo del sueldo); el aguinaldo y la prima son ingresos anuales
  const nomina = col("nomina").filter((f) => !f.archivado && (entero(f.datos.monto) ?? 0) > 0 && (!fechaO(f.datos.desde) || fechaO(f.datos.desde)! <= exp.fecha));
  const alMes = (f: FilaYo) => AL_MES[texto(f.datos.cada) ?? "mes"];
  const estadoNomina = (f: FilaYo) => (f.datos.estado === "confirmado" || f.datos.estado === "recibido" ? "activo" : "estimado");
  const sueldo = nomina.filter((f) => (texto(f.datos.clase) ?? "sueldo") === "sueldo" && alMes(f) !== undefined).at(-1);
  if (sueldo) {
    const d = sueldo.datos;
    const periodo = alMes(sueldo)!;
    const mes = nomina.filter((f) => alMes(f) !== undefined).reduce((t, f) => t + (SIGNO[texto(f.datos.clase) ?? "sueldo"] ?? 0) * entero(f.datos.monto)! * alMes(f)!, 0);
    const neto = entero(d.neto_esperado) && entero(d.neto_esperado)! > 0 ? entero(d.neto_esperado)! : redondeoMitad(mes / periodo);
    const frecuencia = FRECUENCIA_DE_NOMINA[texto(d.cada) ?? "mes"];
    if (neto <= 0 || !frecuencia) avisa(`el sueldo ${sueldo.id} no se pudo llevar a un ingreso recurrente (${neto <= 0 ? "su neto sale en cero" : "se paga por día"}): se omite`);
    else {
      const siguiente = siguientePago(frecuencia, texto(d.dia_pago), exp.fecha);
      if (!siguiente) avisa(`el sueldo ${sueldo.id} no dice qué día se paga: queda con la fecha de la exportación; ponle su siguiente fecha`);
      ingresos.push({ ref: sueldo.id, archivado: false, cuenta: ref(d.cuenta), categoria: categoriaRef("sueldo"), datos: sinNulos({ nombre: texto(d.concepto) ?? "Sueldo", clase: "sueldo", monto: neto, moneda: "MXN", frecuencia, dia: /^\d{1,2}$/.test(texto(d.dia_pago) ?? "") && frecuencia === "mensual" ? dia(Number(d.dia_pago)) : null, siguiente_fecha: siguiente ?? exp.fecha, estado: estadoNomina(sueldo), bruto: entero(d.bruto), retencion: entero(d.isr), imss: entero(d.imss) }) });
    }
  }
  for (const f of nomina) {
    const clase = texto(f.datos.clase) ?? "sueldo";
    if (clase === "anual") {
      const base = fechaO(f.datos.fecha);
      if (!base) avisa(`el pago anual ${f.id} no dice su fecha: queda con la fecha de la exportación; ponle su siguiente fecha`);
      ingresos.push({ ref: f.id, archivado: false, cuenta: ref(f.datos.cuenta), categoria: categoriaRef("sueldo"), datos: sinNulos({ nombre: texto(f.datos.concepto) ?? "Pago anual", clase: "aguinaldo", monto: entero(f.datos.monto), moneda: "MXN", frecuencia: "anual", siguiente_fecha: base ? proximoAnual(base, exp.fecha) : exp.fecha, estado: estadoNomina(f) }) });
    } else if (clase === "vales" || clase === "eventual") avisa(`el concepto de nómina ${f.id} es de clase «${clase}»: no es un ingreso a una cuenta y no se importa`);
    else if (f !== sueldo && !["descuento", "ahorro", "bono", "sueldo"].includes(clase)) avisa(`el concepto de nómina ${f.id} es de clase «${clase}»: no se importa`);
    else if (f !== sueldo && clase === "sueldo") avisa(`el sueldo ${f.id} es anterior al vigente: queda en el historial de «yo»`);
  }

  const metas = col("metas").map((f) => ({ ref: f.id, archivado: f.archivado, guardado: entero(f.datos.guardado) ?? 0, cuenta: ref(f.datos.cuenta), datos: sinNulos({ nombre: texto(f.datos.nombre) ?? f.id, objetivo: entero(f.datos.objetivo), moneda: monedaDe(f.datos.moneda) ?? "MXN", limite: fechaO(f.datos.limite) }) }));

  // una cuenta archivada en «yo» se escribe archivada solo si queda en cero y nada vivo la apunta
  for (const c of cuentas.filter((x) => x.archivada)) {
    const usada = [...movimientos.filter((m) => !m.archivado), ...cuotas, ...recurrentes.filter((r) => !r.archivado), ...ingresos.filter((r) => !r.archivado), ...metas.filter((m) => !m.archivado)].some((x) => x.cuenta === c.ref) || cuentas.some((x) => !x.archivada && x.paga_con === c.ref);
    if (c.esperado !== 0 || usada) {
      c.archivada = false;
      avisa(`la cuenta ${c.ref} está archivada en «yo» pero tiene saldo o algo vivo la usa: se deja viva`);
    }
  }

  const genericas: Plan["genericas"] = [];
  for (const [k, filas] of Object.entries(exp.colecciones)) {
    if (PROPIAS.has(k) || filas.length === 0) continue;
    if (Object.hasOwn(DEL_MODULO, k)) {
      avisa(`la colección «${k}» lleva la clave de una colección propia de Finanzas y no es de «yo»: no se importa`);
      continue;
    }
    if (!exp.esquemas?.[k]) {
      avisa(`la colección «${k}» llega sin esquema: no se importa`);
      continue;
    }
    genericas.push({ clave: k, nombre: nombreDeClave(k), esquema: exp.esquemas[k], registros: filas.map((f) => ({ ref: f.id, datos: f.datos, archivado: f.archivado })) });
  }

  // las reglas las escribe una persona de forma expresa: lo que viene en un archivo solo propone
  let reglas = 0;
  const notas = col("notas").map((f) => {
    const clase = texto(f.datos.clase) ?? "observacion";
    if (clase === "pendiente" || clase === "observacion" || clase === "propuesta") return { ref: f.id, archivado: f.archivado, datos: { clase, texto: texto(f.datos.texto) ?? "" } };
    reglas++;
    return { ref: f.id, archivado: f.archivado, datos: { clase: "propuesta", texto: texto(f.datos.texto) ?? "" } };
  });
  if (reglas) avisa(`${reglas} notas venían como «regla» o con otra clase: entran como «propuesta», porque solo una persona escribe las reglas; apruébalas o corrígelas en Notas`);

  return {
    categorias,
    cuentas,
    aperturas,
    movimientos,
    cuotas,
    metas,
    recurrentes,
    ingresos,
    valuaciones: valores.filter((v) => !cuentas.find((c) => c.ref === v.cuenta)?.archivada),
    porConfirmar: col("por_confirmar").map((f) => ({ ref: f.id, archivado: f.archivado, datos: sinNulos({ concepto: texto(f.datos.concepto) ?? "Sin concepto", fecha: fechaO(f.datos.fecha), monto: entero(f.datos.monto), moneda: monedaDe(f.datos.moneda), origen: f.huella?.startsWith("pago|") ? "telefono" : "yo", nota: texto(f.datos.nota) }) })),
    notas,
    genericas,
    libro: exp.libro,
    reporte: { aperturas: reporteApertura, categorias_creadas: categorias.filter((c) => c.creada).map((c) => String(c.datos.nombre)), advertencias: [...advertencias, ...(categoriasFuera.length ? [`categorías usadas fuera del catálogo de «yo», creadas al importar: ${categoriasFuera.length}`] : [])] },
  };
}
