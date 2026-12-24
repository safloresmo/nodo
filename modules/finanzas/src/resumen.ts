import { centsToPesos, resolverMarca } from "@nodo/core";
import type { Summaries, SummarySource } from "@nodo/blocks";
import { DE_INVERSION, type EstadoDeCuenta, type Vence, aPesos, apoyoDelMes, estadoDeCuenta, gastoPorCategoria, ingresoDelMes, loQueVence, mesDe, proximoPago, saldos, sumarDias, tipoDeCambioVigente, valorDeCuenta } from "./calculos.ts";
import { cuentaPorNombreDeTarjeta, tarjetaDeNota } from "./aviso-telefono.ts";
import type { Datos } from "./leer.ts";
import { type CargosRepetidos, cargosRepetidos } from "./cargos-repetidos.ts";
import { type CostoDeFijos, costoDeFijos } from "./costo-de-fijos.ts";
import { type Suscripcion, suscripciones } from "./suscripciones.ts";
import { apartadoMensual } from "./planeacion.ts";
import { type LecturaDePlan, lecturaDePlan } from "./plan-de-gasto.ts";
import { type PuedesGastar, puedesGastar } from "./puedes-gastar.ts";
import { restosPorCuenta } from "./amigos-datos.ts";
import { cuentasDeTanda, pagosPendientesDeTandas } from "./tandas-datos.ts";
import { type RendimientoDeCuenta, rendimientosDelArea } from "./rendimientos.ts";
import { type LecturaDeRetiro, deTerceros, lecturaDeRetiro } from "./retiro.ts";
import { type AgruparIngreso, type Punto, deudasPorCuenta, dineroPorDia, evolucionDeInversiones, flujoProyectado, gastoDeSiempre, gastoPorDia, gastoPorMes, ingresoPorDia, ingresoPorFuente, ingresoPorMes, inversionesPorCuenta, pagosDeDeudaPorMes, patrimonioPorSemana, proximosMovimientos, rendimientoPorCuenta, saldoPorSemana, totalesDeInversiones, usoDeCredito } from "./series.ts";

// El resumen: lo que la página y el agente leen, calculado de los movimientos en cada lectura.
// Los saldos nunca se guardan. Todo en centavos; la acción lo convierte a pesos al responder.

const DISPONIBLES = ["efectivo", "corriente", "ahorro"];
const DEUDAS = ["credito", "prestamo"];
const ORDEN = ["efectivo", "corriente", "ahorro", "inversion", "retiro", "credito", "prestamo"];

export interface Totales {
  disponible: number;
  /** Inversiones y retiro a su último valor capturado (sin valor, lo aportado). */
  inversiones: number;
  deuda: number;
  a_favor: number;
  /** Lo que tienes: disponible, inversiones y saldos a favor. El patrimonio neto es tienes menos deuda. */
  tienes: number;
  neto: number;
  gasto_mes: number;
  ingreso_mes: number;
}

export interface Resumen {
  hoy: string;
  mes: string;
  cuentas: { cuenta: string; version: number; nombre: string; clase: string; moneda: string; saldo: number; valor: number; terminaciones: string[] | null; logo: string | null; logo_confirmado: boolean; tanda?: true }[];
  por_moneda: Record<string, Totales>;
  total_en_pesos: { disponible: number; inversiones: number; tienes: number; deuda: number; neto: number; tipo_cambio: number; fecha: string } | null;
  categorias: { categoria: string | null; nombre: string; gasto_mes: number; tope_mensual: number | null; restante: number | null }[];
  categorias_disponibles: { categoria: string; nombre: string; tipo: string | null }[];
  tarjetas: { cuenta: string; nombre: string; moneda: string; saldo: number; limite: number | null; dia_corte: number; dia_pago: number; proximo_pago: string; estado_de_cuenta: EstadoDeCuenta; estimado: true; logo: string | null; logo_confirmado: boolean }[];
  vence: (Vence & { version: number; logo: string | null; logo_confirmado: boolean })[];
  metas: { meta: string; nombre: string; moneda: string; guardado: number; objetivo: number | null; limite: string | null; avance: number | null; aparta_al_mes: number | null; nota: string | null }[];
  por_confirmar: { pago: string; version: number; concepto: string; fecha: string | null; monto: number | null; moneda: string | null; terminacion: string | null; cuenta_sugerida: string | null }[];
  /** Lo que rinden las cuentas con condiciones: siempre estimado, nunca guardado. */
  rendimientos: RendimientoDeCuenta[];
  /** Las cuentas de retiro (Afore, PPR): lo aportado, el valor y lo deducible contra el tope. Siempre estimado. */
  retiro: LecturaDeRetiro;
  /** Lo que puedes gastar hasta tu próximo ingreso (o fin de mes), con cada renglón que se restó; null si no se pudo calcular. */
  puedes_gastar: PuedesGastar | null;
  /** Cargos que se repiten cada mes sin ser cargo fijo, y cargos fijos que subieron de precio. Solo sugerencias. */
  cargos_repetidos: CargosRepetidos;
  /** Lo que cuestan al mes y al año los cargos fijos activos, una cifra por moneda. */
  costo_de_fijos: CostoDeFijos;
  /** Los cargos fijos vigentes con su equivalente al mes y al año y sus próximos doce meses. */
  suscripciones: Suscripcion[];
  /** El plan para tu dinero que se eligió (o ninguno) y su lectura del mes, en pesos. */
  plan: LecturaDePlan;
}

/** El logotipo de un registro: el que la persona guardó o, si no, el que sugiere su nombre; `logo_confirmado` dice cuál de los dos es. */
export const logoDe = (guardada: string | null | undefined, ...textos: (string | null | undefined)[]) => {
  const m = resolverMarca(guardada, ...textos);
  return { logo: m?.clave ?? null, logo_confirmado: m?.confirmada ?? false };
};

const vacio = (): Totales => ({ disponible: 0, inversiones: 0, deuda: 0, a_favor: 0, tienes: 0, neto: 0, gasto_mes: 0, ingreso_mes: 0 });

export function calcularResumen(datos: Datos, hoy: string): Resumen {
  const mes = mesDe(hoy);
  const movimientos = datos.movimientos.map((m) => m.d);
  const saldo = saldos(movimientos);
  const deTanda = cuentasDeTanda(datos);
  const cuentas = [...datos.cuentas]
    .sort((a, b) => ORDEN.indexOf(a.d.clase) - ORDEN.indexOf(b.d.clase) || (a.d.nombre < b.d.nombre ? -1 : 1))
    .map((c) => {
      const s = saldo.get(c.id) ?? 0;
      return { cuenta: c.id, version: c.version, nombre: c.d.nombre, clase: c.d.clase, moneda: c.d.moneda, saldo: s, valor: valorDeCuenta(c.d.clase, s + deTerceros(datos, c.id, hoy), datos.valuaciones.filter((v) => v.d.cuenta === c.id).map((v) => v.d), hoy), terminaciones: c.d.terminaciones, ...logoDe(c.d.marca, c.d.nombre, c.d.banco), ...(deTanda.has(c.id) ? { tanda: true as const } : {}) };
    });

  const por_moneda: Record<string, Totales> = {};
  // lo que una cuenta entre amigos lleva y no se explica con lo que se debe (un «te deben» que nadie debe) no es patrimonio hasta que se cuadre
  const restos = restosPorCuenta(datos);
  for (const c of cuentas) {
    const t = (por_moneda[c.moneda] ??= vacio());
    if (DISPONIBLES.includes(c.clase)) t.disponible += c.saldo;
    if (DE_INVERSION.includes(c.clase)) t.inversiones += c.valor;
    if (DEUDAS.includes(c.clase)) {
      const s = c.saldo - (restos.get(c.cuenta) ?? 0);
      if (s < 0) t.deuda -= s;
      else t.a_favor += s;
    }
  }
  // el patrimonio no cuenta dos veces: las metas son dinero apartado dentro de una cuenta y las compras a meses ya están completas en su tarjeta
  for (const t of Object.values(por_moneda)) {
    t.tienes = t.disponible + t.inversiones + t.a_favor;
    t.neto = t.tienes - t.deuda;
  }
  for (const moneda of Object.keys(por_moneda)) {
    por_moneda[moneda]!.gasto_mes = [...gastoPorCategoria(movimientos, mes, moneda, hoy).values()].reduce((a, b) => a + b, 0);
    por_moneda[moneda]!.ingreso_mes = ingresoDelMes(movimientos, mes, moneda, hoy);
  }

  // un total consolidado en pesos solo si hay un tipo de cambio de hace 3 días o menos
  const tipos = [
    ...datos.tipos_de_cambio.filter((t) => t.d.moneda === "USD" && t.d.pesos).map((t) => ({ fecha: t.d.fecha, pesos: t.d.pesos! })),
    ...movimientos.filter((m) => m.tipo_cambio && (m.clase === "traspaso" || m.clase === "pago_tarjeta")).map((m) => ({ fecha: m.fecha, pesos: m.tipo_cambio! })),
  ];
  const tc = por_moneda.USD ? tipoDeCambioVigente(tipos, hoy) : undefined;
  const fechaTc = tc === undefined ? "" : tipos.filter((t) => t.pesos === tc).map((t) => t.fecha).sort().at(-1)!;
  const total_en_pesos = tc === undefined ? null : (() => {
    const mxn = por_moneda.MXN ?? vacio();
    const usd = por_moneda.USD!;
    const tienes = mxn.tienes + aPesos(usd.tienes, tc);
    const deuda = mxn.deuda + aPesos(usd.deuda, tc);
    return { disponible: mxn.disponible + aPesos(usd.disponible, tc), inversiones: mxn.inversiones + aPesos(usd.inversiones, tc), tienes, deuda, neto: tienes - deuda, tipo_cambio: tc, fecha: fechaTc };
  })();

  const gastos = gastoPorCategoria(movimientos, mes, "MXN", hoy);
  const categorias = [
    ...datos.categorias.filter((c) => !c.d.oculta || gastos.has(c.id)).map((c) => ({ categoria: c.id as string | null, nombre: c.d.nombre, gasto_mes: gastos.get(c.id) ?? 0, tope_mensual: c.d.tope_mensual })),
    ...(gastos.has(null) ? [{ categoria: null, nombre: "Sin categoría", gasto_mes: gastos.get(null)!, tope_mensual: null }] : []),
  ]
    .map((c) => ({ ...c, restante: c.tope_mensual === null ? null : c.tope_mensual - c.gasto_mes }))
    .filter((c) => c.gasto_mes !== 0 || c.tope_mensual !== null)
    .sort((a, b) => b.gasto_mes - a.gasto_mes || (a.nombre < b.nombre ? -1 : 1));

  const tarjetas = datos.cuentas
    .filter((c) => c.d.clase === "credito" && c.d.dia_corte && c.d.dia_pago)
    .map((c) => {
      const pago = proximoPago(c.d.dia_pago!, hoy);
      const delaTarjeta = movimientos.filter((m) => m.cuenta === c.id);
      const cuotas = datos.cuotas.filter((q) => q.d.cuenta === c.id).map((q) => q.d);
      return { cuenta: c.id, nombre: c.d.nombre, moneda: c.d.moneda, saldo: saldo.get(c.id) ?? 0, limite: c.d.limite, dia_corte: c.d.dia_corte!, dia_pago: c.d.dia_pago!, proximo_pago: pago, estado_de_cuenta: estadoDeCuenta({ dia_corte: c.d.dia_corte!, dia_pago: c.d.dia_pago! }, pago, delaTarjeta, cuotas, saldo.get(c.id) ?? 0, hoy), estimado: true as const, ...logoDe(c.d.marca, c.d.nombre, c.d.banco) };
    });

  const versiones = new Map([...datos.cuotas, ...datos.recurrentes].map((r) => [r.id, r.version]));
  const venceSinTandas = loQueVence(
    datos.cuotas.map((q) => ({ registro: q.id, fecha: q.d.fecha, monto: q.d.monto, moneda: q.d.moneda, concepto: q.d.concepto ?? "Cuota" })),
    datos.recurrentes.map((r) => ({ registro: r.id, nombre: r.d.nombre, siguiente_fecha: r.d.siguiente_fecha, monto: r.d.monto, moneda: r.d.moneda, estado: r.d.estado, termina: r.d.termina })),
    hoy,
    30,
  ).map((v) => {
    // un cargo fijo lleva el logotipo de su marca; una cuota, el de su tarjeta
    const cargo = datos.recurrentes.find((r) => r.id === v.registro)?.d;
    const tarjeta = datos.cuentas.find((c) => c.id === datos.cuotas.find((q) => q.id === v.registro)?.d.cuenta)?.d;
    return { ...v, version: versiones.get(v.registro) ?? 1, ...(cargo?.termina ? { termina: cargo.termina } : {}), ...(cargo ? logoDe(cargo.marca, cargo.nombre) : logoDe(tarjeta?.marca, tarjeta?.nombre, tarjeta?.banco)) };
  });

  // lo que falta por poner de tus tandas es un pago como cualquiera: «Lo que vence» lo lista, pero se anota desde Tandas, no con «Registrar»
  const vence = [
    ...venceSinTandas,
    ...pagosPendientesDeTandas(datos, hoy, sumarDias(hoy, 30)).map((p) => ({ tipo: "tanda" as const, fecha: p.fecha, concepto: `Tanda ${p.nombre}`, monto: p.resta, moneda: "MXN" as string | null, registro: p.tanda, vencido: false, version: 1, ...logoDe(null) })),
  ].sort((x, y) => (x.fecha < y.fecha ? -1 : x.fecha > y.fecha ? 1 : x.concepto < y.concepto ? -1 : 1));

  const guardado = new Map<string, number>();
  for (const a of datos.aportes) guardado.set(a.d.meta, (guardado.get(a.d.meta) ?? 0) + a.d.monto);
  const metas = datos.metas.map((m) => {
    const g = guardado.get(m.id) ?? 0;
    const ap = apartadoMensual({ objetivo: m.d.objetivo, limite: m.d.limite, guardado: g, moneda: m.d.moneda }, hoy);
    return { meta: m.id, nombre: m.d.nombre, moneda: m.d.moneda, guardado: g, objetivo: m.d.objetivo, limite: m.d.limite, avance: m.d.objetivo ? Math.floor((g * 100) / m.d.objetivo) : null, aparta_al_mes: ap?.aparta_al_mes ?? null, nota: ap?.nota ?? null };
  });

  const sugerida = (terminacion: string | null, nota: string | null | undefined) => {
    const hay = terminacion ? datos.cuentas.filter((c) => c.d.terminaciones?.includes(terminacion)) : [];
    return hay.length === 1 ? hay[0]!.d.nombre : (cuentaPorNombreDeTarjeta(datos.cuentas, tarjetaDeNota(nota))?.d.nombre ?? null);
  };
  const por_confirmar = datos.por_confirmar.map((p) => ({ pago: p.id, version: p.version, concepto: p.d.concepto, fecha: p.d.fecha, monto: p.d.monto, moneda: p.d.moneda, terminacion: p.d.terminacion, cuenta_sugerida: sugerida(p.d.terminacion, p.d.nota) }));

  const repetidos = cargosRepetidos(datos, hoy);
  return {
    hoy, mes, cuentas, por_moneda, total_en_pesos, categorias,
    categorias_disponibles: datos.categorias.filter((c) => !c.d.oculta).map((c) => ({ categoria: c.id, nombre: c.d.nombre, tipo: c.d.tipo })),
    tarjetas, vence, metas, por_confirmar,
    rendimientos: rendimientosDelArea(datos, hoy),
    retiro: lecturaDeRetiro(datos, hoy),
    puedes_gastar: puedesGastar(datos, hoy),
    cargos_repetidos: repetidos,
    costo_de_fijos: costoDeFijos(datos, hoy),
    suscripciones: suscripciones(datos, hoy, repetidos.subieron),
    plan: lecturaDePlan(datos, hoy),
  };
}

/** Los centavos de un resumen pasan a pesos exactos, como los reciben y devuelven las acciones. */
const DINERO = new Set(["saldo", "valor", "disponible", "inversiones", "tienes", "deuda", "a_favor", "neto", "gasto_mes", "ingreso_mes", "apoyo_mes", "tope_mensual", "restante", "monto", "objetivo", "guardado", "a_pagar", "cuotas", "cargos", "pagos", "limite", "bruto", "retencion", "queda", "aportado", "tope", "tope_aportacion", "exento_hasta", "hasta", "diferencia", "saldo_que_rinde", "todo", "propio", "terceros", "obligatoria", "patronal", "gobierno", "rendimiento", "base", "importe", "uma", "anterior", "despues_del_corte", "ahorro", "inicial", "puedes", "por_dia", "faltarian", "total_mes", "al_mes", "al_anio", "en_12_meses", "antes", "ahora", "meta", "llevas", "recibido", "esperado", "traspasos", "sin_categoria", "compras_con_credito", "bajo", "apartar", "aparta_al_mes", "apartado", "falta", "importe", "ahorro_previsto", "topes", "por_asignar", "mes_pasado", "gasto", "sin_sobre", "pago_minimo", "extra", "pago", "pago_extra", "intereses", "intereses_ahorrados"]);
export function enPesos(valor: unknown, clave = "", dinero: ReadonlySet<string> = DINERO): unknown {
  if (Array.isArray(valor)) return valor.map((v) => enPesos(v, clave, dinero));
  if (valor && typeof valor === "object") return Object.fromEntries(Object.entries(valor).map(([k, v]) => [k, enPesos(v, k, dinero)]));
  return dinero.has(clave) && typeof valor === "number" ? centsToPesos(valor) : valor;
}

const MESES = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];
const fechaTexto = (iso: string) => `${Number(iso.slice(8))} ${MESES[Number(iso.slice(5, 7)) - 1]} ${iso.slice(0, 4)}`;
const pesosTexto = (n: number) => `$${n.toFixed(2)}`;

const columna = (campo: string, etiqueta: string, tipo: "texto" | "dinero" | "fecha" | "numero") => ({ campo, etiqueta, tipo });

/** Lo que leen los bloques con «resumen»: las cifras en pesos de la moneda base y las tablas del tablero. */
export function paraBloques(r: Resumen, datos?: Datos, area?: string): Summaries {
  const mxn = r.por_moneda.MXN ?? vacio();
  // las series se calculan de los movimientos, no del resumen: sin los datos del área no hay serie
  const necesita = (): Datos => {
    if (!datos) throw new Error("este resumen necesita los datos del área");
    return datos;
  };
  const serie = (puntos: Punto[], nombre?: string): SummarySource => ({ serie: { puntos, formato: "dinero", moneda: "MXN", ...(nombre ? { nombre } : {}) } });
  const tabla = <T extends Record<string, unknown>>(columnas: ReturnType<typeof columna>[], filas: T[], clave: (f: T) => string, nota?: string): Extract<SummarySource, { tabla: unknown }> => ({ tabla: { columnas, filas: filas.map((f) => ({ registro: clave(f), version: 1, valores: { ...f, moneda: "MXN" } })), ...(nota ? { nota } : {}) } });
  // el supuesto se dice con su cifra: así quien mira sabe de dónde sale y si le parece justa
  const gastoSupuesto = () => {
    const g = gastoDeSiempre(necesita(), r.hoy);
    return g ? ` y tu gasto de siempre: unos $${(Math.round((g.al_dia * 365) / 12 / 10_000) * 100).toLocaleString("en-US")} al mes, según tus últimos ${g.dias} días.` : ". Todavía no resta comida ni compras: falta historial para estimarlas.";
  };
  const cifra = (valor: number, nota?: string, meta?: number): SummarySource => ({ cifra: { valor, formato: "dinero", moneda: "MXN", ...(nota ? { nota } : {}), ...(meta !== undefined ? { meta } : {}) } });
  // el patrimonio en pesos: con dólares, a su tipo de cambio guardado (y dice de cuándo); sin tipo de cambio reciente no se inventa uno
  const base = r.total_en_pesos ?? mxn;
  const notaDolares = !r.por_moneda.USD ? undefined : r.total_en_pesos ? `Incluye tus dólares a ${pesosTexto(r.total_en_pesos.tipo_cambio)} por dólar, del ${fechaTexto(r.total_en_pesos.fecha)}.` : "No incluye tus cuentas en dólares: no hay un tipo de cambio reciente.";
  const partes = (clases: string[]) => r.cuentas.filter((c) => c.moneda === "MXN" && clases.includes(c.clase)).reduce((a, c) => a + c.valor, 0);
  const fuentesDeIngreso = (por: AgruparIngreso) => {
    const nombres = new Map(necesita().categorias.map((c) => [c.id, c.d.nombre]));
    const de = (dias: number) => tabla([columna("fuente", "Fuente", "texto"), columna("monto", "Entró", "dinero")], ingresoPorFuente(necesita().movimientos.map((m) => m.d), r.hoy, por, nombres, dias), (f) => f.fuente).tabla;
    return { tabla: { ...de(90), periodos: [7, 30, 60, 90].map((dias) => ({ etiqueta: `${dias} días`, filas: de(dias).filas })) } };
  };
  const filasDeVence = (lista: Resumen["vence"]) => lista.map((v) => ({ registro: v.registro, version: v.version, valores: { concepto: v.concepto, fecha: v.fecha, monto: v.monto, moneda: v.moneda ?? "MXN", vencido: v.vencido, logo: v.logo } }));
  const retiroMxn = r.retiro.cuentas.filter((c) => c.moneda === "MXN");
  const enPesosMxn = r.rendimientos.filter((x) => x.moneda === "MXN");
  const rinde = (de: (x: RendimientoDeCuenta) => number) => enPesosMxn.reduce((a, x) => a + de(x), 0);
  // lo que crece, por parte; null cuando esa parte aún no tiene nada anotado (no se dice cero)
  const partesQueCrecen = () => {
    const invs = inversionesPorCuenta(necesita(), r.hoy, true);
    const t = totalesDeInversiones(necesita(), r.hoy, true);
    const conValor = retiroMxn.filter((c) => c.valor !== null);
    return {
      tasa: enPesosMxn.length ? { valor: rinde((x) => x.saldo_que_rinde), ganado: rinde((x) => x.anio.neto) } : null,
      inversion: invs.length ? { valor: t.valor, ganado: t.rendimiento } : null,
      retiro: conValor.length ? { valor: conValor.reduce((a, c) => a + c.valor!, 0), ganado: conValor.reduce((a, c) => a + (c.rendimiento ?? 0), 0) } : null,
    };
  };
  const fuentes: Record<string, () => SummarySource> = {
    rendimiento_dia: () => cifra(rinde((x) => x.dia.neto), "Estimado, después de retención."),
    rendimiento_mes: () => cifra(rinde((x) => x.mes.neto), "Estimado por la tasa de tus cuentas, después de retención, del día 1 a hoy. Impuestos suma lo que de verdad se registró (en bruto)."),
    rendimiento_anio: () => cifra(rinde((x) => x.anio.neto), "Estimado, después de retención, del 1 de enero a hoy."),
    rendimiento_diferencia: () => cifra(enPesosMxn.reduce((a, x) => a + (x.periodos[0]?.diferencia ?? 0), 0), "Real menos estimado del último periodo registrado de cada cuenta."),
    rendimientos_cuentas: () => tabla([columna("nombre", "Cuenta", "texto"), columna("tasa_neta", "Tasa neta %", "numero"), columna("mes", "Este mes", "dinero"), columna("al_mes", "Al mes con el saldo de hoy", "dinero"), columna("anio", "Este año", "dinero"), columna("tope_queda", "Falta del tope", "dinero")], enPesosMxn.map((x) => ({ nombre: x.nombre, tasa_neta: x.tasa_neta, mes: x.mes.neto, al_mes: x.dia.neto * new Date(Date.UTC(Number(r.hoy.slice(0, 4)), Number(r.hoy.slice(5, 7)), 0)).getUTCDate(), anio: x.anio.neto, tope_queda: x.tope?.queda ?? null })), (f) => f.nombre),
    rendimientos_periodos: () =>
      tabla(
        [columna("nombre", "Cuenta y periodo", "texto"), columna("real", "Real", "dinero"), columna("estimado", "Estimado", "dinero"), columna("diferencia", "Diferencia", "dinero")],
        enPesosMxn.flatMap((x) => x.periodos.map((p) => ({ nombre: `${x.nombre}, ${fechaTexto(p.desde)} al ${fechaTexto(p.hasta)}`, real: p.real.neto, estimado: p.estimado.neto, diferencia: p.diferencia }))),
        (f) => f.nombre,
      ),
    retiro_valor: () => cifra(retiroMxn.reduce((a, c) => a + (c.valor ?? 0), 0), "Lo que anotaste de tu estado de cuenta; sin valor, no cuenta."),
    retiro_aportado: () => cifra(retiroMxn.reduce((a, c) => a + c.aportado.todo, 0), "Propio y de terceros."),
    retiro_rendimiento: () => cifra(retiroMxn.reduce((a, c) => a + (c.rendimiento ?? 0), 0), "Valor menos aportado, de las cuentas con valor."),
    retiro_cuentas: () =>
      tabla(
        [columna("nombre", "Cuenta", "texto"), columna("valor", "Vale", "dinero"), columna("rendimiento", "Rendimiento", "dinero"), columna("retiro_desde", "Retiro sin penalización", "fecha")],
        retiroMxn.map((c) => ({ nombre: c.nombre, valor: c.valor, rendimiento: c.rendimiento, retiro_desde: c.retiro_desde?.fecha ?? null })),
        (f) => f.nombre,
      ),
    retiro_deducibles: () =>
      tabla(
        [columna("nombre", "Régimen", "texto"), columna("aportado", "Aportado deducible", "dinero"), columna("tope", "Tope (estimado)", "dinero"), columna("queda", "Queda", "dinero")],
        r.retiro.deducibles.map((d) => ({ nombre: `${d.nombre} ${r.retiro.ejercicio}`, aportado: d.aportado, tope: d.tope.tope, queda: d.queda })),
        (f) => f.nombre,
      ),
    disponible: () => cifra(mxn.disponible),
    deuda: () => cifra(mxn.deuda),
    neto: () => cifra(mxn.neto),
    patrimonio: () => cifra(base.neto, notaDolares),
    patrimonio_tienes: () => cifra(base.tienes, "Cuentas, ahorro, inversiones y retiro."),
    patrimonio_debes: () => cifra(base.deuda, "Tarjetas y préstamos.", base.tienes),
    patrimonio_disponible: () => cifra(base.disponible),
    // lo líquido (sin inversiones ni retiro) menos lo que se debe: lo que de verdad queda libre
    patrimonio_libre: () => {
      const libre = base.disponible - base.deuda;
      return cifra(libre, libre < 0 ? "Debes más de lo que tienes en cuentas y ahorro." : "Efectivo, cuentas y ahorro, menos lo que debes.", base.tienes);
    },
    patrimonio_serie: () => serie(patrimonioPorSemana(necesita(), r.hoy, r.total_en_pesos?.tipo_cambio)),
    patrimonio_partes: () =>
      tabla(
        [columna("nombre", "Concepto", "texto"), columna("monto", "Monto", "dinero")],
        [
          { nombre: "En cuentas", monto: partes(["efectivo", "corriente"]) },
          { nombre: "Ahorro", monto: partes(["ahorro"]) },
          { nombre: "Inversiones", monto: partes(["inversion", "retiro"]) },
          { nombre: "Tarjetas", monto: partes(["credito"]) },
          { nombre: "Préstamos", monto: partes(["prestamo"]) },
        ].filter((f) => f.monto !== 0),
        (f) => f.nombre,
      ),
    gasto_mes: () => cifra(mxn.gasto_mes),
    ingreso_mes: () => cifra(mxn.ingreso_mes, "Sin el apoyo familiar ni los regalos, que van aparte."),
    apoyo_mes: () => cifra(apoyoDelMes(necesita().movimientos.map((m) => m.d), r.mes, "MXN", r.hoy), "Apoyo familiar y regalos del mes: entran a tu cuenta pero no son ingreso propio."),
    saldos: () => ({ tabla: { columnas: [columna("nombre", "Cuenta", "texto"), columna("clase", "Clase", "texto"), columna("saldo", "Saldo", "dinero")], filas: r.cuentas.filter((c) => !c.tanda).map((c) => ({ registro: c.cuenta, version: c.version, valores: { nombre: c.nombre, clase: c.clase, saldo: DE_INVERSION.includes(c.clase) ? c.valor : c.saldo, moneda: c.moneda, logo: c.logo } })) } }),
    vence_30: () => ({ tabla: { columnas: [columna("concepto", "Concepto", "texto"), columna("fecha", "Fecha", "fecha"), columna("monto", "Monto", "dinero")], filas: filasDeVence(r.vence) } }),
    vence_7: () => ({ tabla: { columnas: [columna("concepto", "Concepto", "texto"), columna("fecha", "Fecha", "fecha"), columna("monto", "Monto", "dinero")], filas: filasDeVence(r.vence.filter((v) => v.fecha <= sumarDias(r.hoy, 7))) } }),
    categorias: () => ({ tabla: { columnas: [columna("nombre", "Categoría", "texto"), columna("gasto_mes", "Gastado", "dinero"), columna("tope_mensual", "Tope", "dinero"), columna("restante", "Queda", "dinero")], filas: r.categorias.map((c) => ({ registro: c.categoria ?? "sin", version: 1, valores: { ...c, moneda: "MXN", ...(area ? { enlace: `/a/${area}/movimientos?periodo=mes&categoria=${encodeURIComponent(c.categoria ?? "sin categoría")}` } : {}) } })) } }),
    saldo_serie: () => serie(saldoPorSemana(necesita().cuentas.map((c) => ({ id: c.id, clase: c.d.clase, moneda: c.d.moneda })), necesita().movimientos.map((m) => m.d), r.hoy)),
    gasto_dia: () => serie(gastoPorDia(necesita().movimientos.map((m) => m.d), sumarDias(r.hoy, -182), r.hoy)),
    gasto_mensual: () => serie(gastoPorMes(necesita().movimientos.map((m) => m.d), r.hoy)),
    saldo_proyectado: () => {
      const s = serie(dineroPorDia(necesita(), r.hoy, 185)) as Extract<SummarySource, { serie: unknown }>;
      return { serie: { ...s.serie, nota: `Todo tu dinero, con tu ahorro. Sube con tus ingresos fijos y baja con tus pagos de deudas, tus cargos fijos${gastoSupuesto()}` } };
    },
    flujo: () => {
      const g = gastoDeSiempre(necesita(), r.hoy);
      const siempre = g ? ` y lo que sueles gastar (unos $${(Math.round((g.al_dia * 365) / 12 / 10_000) * 100).toLocaleString("en-US")} al mes, según tus últimos ${g.dias} días)` : "";
      const nota = `Lo que te queda cada mes es lo que te entra fijo (tus ingresos recurrentes) menos lo que te sale fijo: pagos de tarjetas y préstamos, cargos fijos${siempre}. Si sale en negativo, ese mes te falta.${g ? "" : " Todavía no cuenta comida ni compras: falta historial para estimarlas."}`;
      return tabla([columna("mes", "Mes", "texto"), columna("entradas", "Te entra", "dinero"), columna("salidas", "Te sale", "dinero"), columna("neto", "Te queda", "dinero")], flujoProyectado(necesita(), r.hoy), (f) => f.mes, nota);
    },
    deudas: () => {
      const lista = deudasPorCuenta(necesita());
      const total = lista.reduce((a, d) => a + d.deuda, 0);
      return tabla([columna("nombre", "Deuda", "texto"), columna("deuda", "Debes", "dinero"), columna("total", "De todo lo que debes", "dinero")], lista.map((d) => ({ ...d, total })), (f) => f.nombre);
    },
    inversiones: () => tabla([columna("nombre", "Inversión", "texto"), columna("valor", "Vale", "dinero")], inversionesPorCuenta(necesita(), r.hoy), (f) => f.nombre),
    ingreso_dia: () => serie(ingresoPorDia(necesita().movimientos.map((m) => m.d), sumarDias(r.hoy, -182), r.hoy)),
    ingreso_mensual: () => serie(ingresoPorMes(necesita().movimientos.map((m) => m.d), r.hoy)),
    // el mismo ingreso con nombres distintos sale en varias rebanadas por concepto; por categoría o por procedencia, en una
    ingreso_fuentes: () => fuentesDeIngreso("concepto"),
    ingreso_categorias: () => fuentesDeIngreso("categoria"),
    ingreso_procedencias: () => fuentesDeIngreso("procedencia"),
    pagos_deuda: () => tabla([columna("mes", "Mes", "texto"), columna("pagos", "Pagos", "dinero")], pagosDeDeudaPorMes(necesita(), r.hoy), (f) => f.mes),
    uso_credito: () => tabla([columna("nombre", "Tarjeta", "texto"), columna("usado", "Usado", "dinero"), columna("limite", "Límite", "dinero")], usoDeCredito(necesita()), (f) => f.nombre),
    minimo_previsto: () => {
      const dias = dineroPorDia(necesita(), r.hoy);
      const m = dias.length ? dias.reduce((a, x) => (x.valor < a.valor ? x : a)) : null;
      return m ? cifra(m.valor, `Lo menos que tendrías en total en los próximos 60 días, ya con tus pagos hechos: ${m.fecha === r.hoy ? "es lo de hoy" : `sería el ${fechaTexto(m.fecha)}`}.`) : cifra(0);
    },
    proximos: () => ({ tabla: { columnas: [columna("concepto", "Concepto", "texto"), columna("fecha", "Fecha", "fecha"), columna("monto", "Monto", "dinero")], filas: proximosMovimientos(necesita(), r.hoy).map((m, i) => ({ registro: `${i}`, version: 1, valores: { ...m, moneda: "MXN", logo: r.cuentas.find((c) => c.logo && m.concepto.includes(c.nombre))?.logo ?? logoDe(null, m.concepto).logo } })) } }),
    inversion_aportado: () => cifra(totalesDeInversiones(necesita(), r.hoy).aportado),
    inversion_valor: () => cifra(totalesDeInversiones(necesita(), r.hoy).valor),
    inversion_rendimiento: () => cifra(totalesDeInversiones(necesita(), r.hoy).rendimiento),
    inversion_rendimiento_pct: () => ({ cifra: { valor: totalesDeInversiones(necesita(), r.hoy).porcentaje, formato: "porcentaje" } }),
    inversion_valor_serie: () => serie(evolucionDeInversiones(necesita(), r.hoy).valor, "Vale"),
    inversion_aportado_serie: () => serie(evolucionDeInversiones(necesita(), r.hoy).aportado, "Aportado"),
    inversion_rendimientos: () => tabla([columna("nombre", "Inversión", "texto"), columna("rendimiento", "Rendimiento", "dinero")], rendimientoPorCuenta(necesita(), r.hoy), (f) => f.nombre),
    // el tablero «Inversiones» junta tres cosas: lo que rinde con tasa, las inversiones (sin el retiro ni las cuentas con tasa) y el retiro
    inversion_solo_aportado: () => cifra(totalesDeInversiones(necesita(), r.hoy, true).aportado),
    inversion_solo_valor: () => cifra(totalesDeInversiones(necesita(), r.hoy, true).valor),
    inversion_solo_rendimiento: () => cifra(totalesDeInversiones(necesita(), r.hoy, true).rendimiento, "Valor anotado menos lo aportado."),
    inversion_solo_rendimiento_pct: () => ({ cifra: { valor: totalesDeInversiones(necesita(), r.hoy, true).porcentaje, formato: "porcentaje", nota: "Lo ganado entre lo aportado." } }),
    inversion_solo_valor_serie: () => serie(evolucionDeInversiones(necesita(), r.hoy, 12, true).valor, "Vale"),
    inversion_solo_aportado_serie: () => serie(evolucionDeInversiones(necesita(), r.hoy, 12, true).aportado, "Aportado"),
    inversion_solo_rendimientos: () => tabla([columna("nombre", "Inversión", "texto"), columna("rendimiento", "Rendimiento", "dinero")], rendimientoPorCuenta(necesita(), r.hoy, true), (f) => f.nombre),
    inversiones_solo: () => tabla([columna("nombre", "Inversión", "texto"), columna("valor", "Vale", "dinero")], inversionesPorCuenta(necesita(), r.hoy, true), (f) => f.nombre),
    creciendo_tasa: () => ({ cifra: { valor: partesQueCrecen().tasa?.valor ?? null, formato: "dinero", moneda: "MXN", nota: partesQueCrecen().tasa ? "Lo que hoy rinde con tasa." : "Sin cuentas con tasa." } }),
    creciendo_inversion: () => ({ cifra: { valor: partesQueCrecen().inversion?.valor ?? null, formato: "dinero", moneda: "MXN", nota: partesQueCrecen().inversion ? "Lo que valen hoy." : "Sin inversiones." } }),
    creciendo_retiro: () => ({ cifra: { valor: partesQueCrecen().retiro?.valor ?? null, formato: "dinero", moneda: "MXN", nota: partesQueCrecen().retiro ? "Lo que anotaste de tu estado de cuenta." : "Sin valor anotado." } }),
    creciendo_valor: () => {
      const p = partesQueCrecen();
      return cifra([p.tasa, p.inversion, p.retiro].reduce((a, x) => a + (x?.valor ?? 0), 0), "Estimado: lo que rinde con tasa, lo que valen tus inversiones y tu retiro, sin contar lo que no has anotado.");
    },
    creciendo_ganado: () => {
      const p = partesQueCrecen();
      const hay = [p.tasa, p.inversion, p.retiro].filter((x) => x !== null);
      return { cifra: { valor: hay.length ? hay.reduce((a, x) => a + x!.ganado, 0) : null, formato: "dinero", moneda: "MXN", nota: "Estimado: el interés de este año de lo que rinde con tasa, más el valor anotado menos lo aportado en inversiones y retiro." } };
    },
    // solo la moneda base: sumar metas de monedas distintas en un solo avance no significa nada
    metas: () => ({ tabla: { columnas: [columna("nombre", "Meta", "texto"), columna("guardado", "Guardado", "dinero"), columna("objetivo", "Objetivo", "dinero"), columna("avance", "Avance %", "numero")], filas: r.metas.filter((m) => m.moneda === "MXN").map((m) => ({ registro: m.meta, version: 1, valores: { ...m, nota_de_avance: m.nota } })) } }),
  };
  return (clave) => {
    const f = fuentes[clave];
    if (!f) throw new Error(`Finanzas no tiene un resumen «${clave}»; los hay: ${Object.keys(fuentes).join(", ")}`);
    return f();
  };
}
