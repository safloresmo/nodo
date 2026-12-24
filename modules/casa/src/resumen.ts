import type { Summaries, SummarySource } from "@nodo/blocks";
import { centsToPesos } from "@nodo/core";
import { type PagoDeServicio, SERVICIOS, type Servicio, lecturaDeServicio, unidadPorOmision } from "./energia-calculos.ts";
import {
  type GastoCalc,
  type Pago,
  type Saldos,
  type Toca,
  type Turno,
  type VencimientoClasificado,
  agenda,
  clasificarVencimientos,
  cuadra,
  diasEntre,
  domingoDe,
  estadoDeQuehacer,
  urgenciaDeQuehacer,
  faltantes,
  frecuentes,
  totalEstimado,
  ultimosPrecios,
  hechosPorPersona,
  porCaducar,
  quienToca,
  saldos as calcularSaldos,
  sumarDias,
  transferencias,
} from "./calculos.ts";
import { type Datos, nombreDe } from "./leer.ts";

// Lo que la página muestra, ya calculado: es el mismo resumen para los bloques del tablero y para los agentes. Todo en
// centavos; las acciones lo pasan a pesos (`enPesos`). Quien mira (`yo`) decide qué es «lo tuyo».

export const dinero = (centavos: number, moneda = "MXN"): string => `${centavos < 0 ? "−" : ""}$${(Math.abs(centavos) / 100).toLocaleString("es-MX", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}${moneda === "MXN" ? "" : ` ${moneda}`}`;

export interface FilaDeQuehacer {
  quehacer: string;
  version: number;
  tarea: string;
  estado: string;
  /** Negativo: se pasó hace tantos días. */
  dias: number | null;
  proxima: string | null;
  persona: string | null;
  nombre: string | null;
  por: Toca["por"];
  ultima_vez: string | null;
  ultimo_por: string | null;
  cada_dias: number | null;
  /** Días desde la última vez; null si nunca se ha hecho. */
  dias_desde: number | null;
  /** Días desde la última vez entre cada cuánto toca; 1 o más: ya toca. */
  urgencia: number | null;
  /** Dónde se hace; null si no se dijo o el área aún no guarda el cuarto. */
  cuarto: string | null;
}
export interface SaldoDePersona {
  persona: string;
  nombre: string;
  saldo: number;
  ya_no_esta: boolean;
}
export interface PagoConNombres extends Pago {
  moneda: string;
  de_nombre: string;
  a_nombre: string;
}
export interface FilaDeCuidado {
  registro: string;
  version: number;
  concepto: string;
  fecha: string;
  dias: number;
  nivel: string;
  costo: number | null;
  ultimo_pago: number | null;
  pago_anterior: number | null;
  cada_meses: number | null;
  tipo: string | null;
  compra_el: string | null;
  garantia_meses: number | null;
  /** Luz, agua o gas, si el pago lo dice. */
  servicio?: string | null;
  unidad?: string | null;
}
export interface Resumen {
  hoy: string;
  yo: { persona: string; nombre: string };
  personas: { persona: string; nombre: string; nivel: string; estado: "acceso" | "invitada"; ausente: boolean }[];
  anotaciones_sin_cuenta: number;
  para_empezar: string[];
  /** Lo que ya está armado: quehaceres, despensa y vencimientos. */
  /** Pagos, mantenimiento y garantías, del más próximo al más lejano. */
  cuidados: { con_pagos: boolean; con_energia: boolean; con_garantias: boolean; pagos: FilaDeCuidado[]; pagados: { registro: string; concepto: string; fecha: string; monto: number }[]; mantenimiento: FilaDeCuidado[]; garantias: FilaDeCuidado[] };
  armar: { quehaceres: boolean; despensa: boolean; vencimientos: boolean; con_cuarto: boolean };
  /** Lo que te toca a ti, hoy o vencido. */
  te_toca: FilaDeQuehacer[];
  /** Lo que toca hoy o ya venció, de todos. */
  toca_hoy: FilaDeQuehacer[];
  quehaceres: FilaDeQuehacer[];
  semana: (Turno & { nombre: string | null })[];
  hechos_30_dias: { persona: string; nombre: string; hechos: number }[];
  /** «con_precio» y «con_foto» dicen si el área ya puede guardar precio y foto en el súper (si no, «actualizar_casa»), no si hay renglones que los tengan: eso lo cuentan «renglones_con_precio» y «renglones_con_foto». */
  super: { coleccion: string; version: number; lugares: string[]; lugares_propios: boolean; pendientes: { registro: string; version: number; cosa: string; cantidad: string | null; nota: string | null; lugar: string | null; precio: number | null; foto: boolean; foto_buscada: boolean; pidio: string }[]; comprados_recientes: number; comprados: { registro: string; version: number; cosa: string; cantidad: string | null; lugar: string | null; precio: number | null; foto: boolean }[]; frecuentes: string[]; con_precio: boolean; con_foto: boolean; renglones_con_precio: number; renglones_con_foto: number; total_estimado: number; sin_precio: number; total_comprado: number; ultimos_precios: { cosa: string; precio: number }[] };
  vence: (VencimientoClasificado & { version: number })[];
  vencidos: number;
  despensa: { falta: { registro: string; producto: string; cantidad: number; minimo: number | null }[]; todos: { registro: string; producto: string; cantidad: number; minimo: number | null; foto_de: { registro: string; version: number } | null }[]; caduca: { registro: string; producto: string; caduca: string; dias: number; nivel: string }[] };
  saldos: {
    moneda_principal: string;
    por_moneda: Record<string, { personas: SaldoDePersona[]; pagos: PagoConNombres[] }>;
    cuadra: boolean;
    /** Lo tuyo, dicho como lo dirías: «Beto te debe $300.00». */
    mios: { moneda: string; saldo: number; frase: string; lineas: string[] }[];
  };
  gastos_recientes: { gasto: string; fecha: string; concepto: string; pago: string; nombre: string; monto: number; moneda: string; partes: { persona: string; nombre: string; monto: number }[] }[];
}

/** Los gastos con sus partes, tal como los pide el cálculo de saldos. */
export function gastosConPartes(datos: Datos): (GastoCalc & { id: string; fecha: string; concepto: string })[] {
  return datos.gastos.map((g) => ({ id: g.id, fecha: g.d.fecha, concepto: g.d.concepto, pago: g.d.pago, monto: g.d.monto, moneda: g.d.moneda, partes: datos.partes.filter((p) => p.d.gasto === g.id).map((p) => ({ persona: p.d.persona, monto: p.d.monto })) }));
}

export const saldosDe = (datos: Datos): Saldos => calcularSaldos(gastosConPartes(datos), datos.liquidaciones.map((l) => ({ de: l.d.de, a: l.d.a, monto: l.d.monto, moneda: l.d.moneda })));

export function calcularResumen(datos: Datos, hoy: string, yo: string): Resumen {
  const ctx = { personas: datos.personas, ausencias: datos.ausencias.map((a) => a.d), hechos: datos.hechos.map((h) => h.d) };
  const nombre = (id: string | null) => nombreDe(datos, id);

  // quehaceres
  const activos = datos.quehaceres.filter((q) => !q.d.pausada && !(q.d.hecho && q.d.cada_dias === null));
  const fila = (q: (typeof datos.quehaceres)[number]): FilaDeQuehacer => {
    const e = estadoDeQuehacer(q.d, hoy);
    const dia = q.d.proxima && q.d.proxima > hoy ? q.d.proxima : hoy;
    const t = quienToca(q.d, dia, ctx);
    const u = urgenciaDeQuehacer(q.d, hoy);
    return { quehacer: q.id, version: q.version, tarea: q.d.tarea, estado: e.estado, dias: e.dias, proxima: q.d.proxima, persona: t.persona, nombre: t.persona ? nombre(t.persona) : null, por: t.por, ultima_vez: q.d.ultima_vez, ultimo_por: q.d.ultimo_por, cada_dias: q.d.cada_dias, dias_desde: u?.dias_desde ?? null, urgencia: u?.urgencia ?? null, cuarto: q.d.cuarto };
  };
  const todas = activos.map(fila).sort((a, b) => (a.dias ?? 9999) - (b.dias ?? 9999) || a.tarea.localeCompare(b.tarea, "es"));
  const tocaHoy = todas.filter((f) => f.estado === "vencido" || f.estado === "hoy");
  const finSemana = domingoDe(hoy);
  const semana = agenda(activos.map((q) => q.d), ctx, hoy, finSemana > hoy ? finSemana : sumarDias(hoy, 6)).map((t) => ({ ...t, nombre: t.persona ? nombre(t.persona) : null }));
  const por30 = hechosPorPersona(ctx.hechos, sumarDias(hoy, -30));
  const ids = new Set([...datos.personas.map((p) => p.id), ...Object.keys(por30)]);

  // súper
  const pendientes = datos.super.filter((s) => !s.d.comprado).sort((a, b) => (a.creado < b.creado ? 1 : -1));
  const estimado = totalEstimado(pendientes.map((p) => p.d));
  // la despensa usa la foto del renglón del súper que se llama igual (vivo o ya vaciado)
  const conFoto = [...datos.super.map((s) => ({ id: s.id, version: s.version, cosa: s.d.cosa, imagen: s.d.imagen })), ...datos.superArchivados].filter((s) => s.imagen);
  const fotoDe = (producto: string) => {
    const s = conFoto.find((x) => x.cosa.trim().toLowerCase() === producto.trim().toLowerCase());
    return s ? { registro: s.id, version: s.version } : null;
  };
  const haceUnaSemana = sumarDias(hoy, -7);

  // vencimientos y despensa
  const versiones = new Map(datos.vencimientos.map((v) => [v.id, v.version]));
  const vence = clasificarVencimientos(datos.vencimientos.map((v) => v.d), hoy).map((v) => ({ ...v, version: versiones.get(v.id) ?? 1 }));
  const existencias = datos.despensa.map((x) => x.d);

  // dinero entre personas
  const s = saldosDe(datos);
  const conPartes = gastosConPartes(datos);
  const monedas = Object.keys(s);
  const principal = monedas.includes("MXN") || !monedas.length ? "MXN" : monedas.map((m) => [m, conPartes.filter((g) => g.moneda === m).length] as const).sort((a, b) => b[1] - a[1])[0]![0];
  const vivos = new Set(datos.personas.map((p) => p.id));
  // quien solo lee no entra al reparto: aparece solo si algo la involucra
  const participa = new Set(datos.personas.filter((p) => p.estado !== "invitada" && p.nivel !== "leer").map((p) => p.id));
  const por_moneda: Resumen["saldos"]["por_moneda"] = {};
  for (const moneda of monedas) {
    const m = s[moneda]!;
    const personas = Object.entries(m)
      .filter(([id, c]) => c !== 0 || participa.has(id))
      .map(([persona, saldo]) => ({ persona, nombre: nombre(persona), saldo, ya_no_esta: !vivos.has(persona) }))
      .sort((a, b) => b.saldo - a.saldo || a.nombre.localeCompare(b.nombre, "es"));
    for (const p of datos.personas) if (p.estado !== "invitada" && p.nivel !== "leer" && !(p.id in m)) personas.push({ persona: p.id, nombre: p.nombre, saldo: 0, ya_no_esta: false });
    por_moneda[moneda] = { personas, pagos: transferencias(m).map((p) => ({ ...p, moneda, de_nombre: nombre(p.de), a_nombre: nombre(p.a) })) };
  }
  const mios = Object.entries(por_moneda).map(([moneda, x]) => {
    const saldo = s[moneda]![yo] ?? 0;
    const lineas = x.pagos.filter((p) => p.de === yo || p.a === yo).map((p) => (p.de === yo ? `Le debes ${dinero(p.monto, moneda)} a ${p.a_nombre}` : `${p.de_nombre} te debe ${dinero(p.monto, moneda)}`));
    return { moneda, saldo, frase: saldo === 0 ? "Estás a mano" : lineas.join(" y ") || (saldo > 0 ? `Te deben ${dinero(saldo, moneda)}` : `Debes ${dinero(-saldo, moneda)}`), lineas };
  });

  const para_empezar: string[] = [];
  if (datos.personas.filter((p) => p.estado !== "invitada").length < 2) para_empezar.push("Esta casa todavía es de una persona. Invita a alguien para compartir compras, turnos y gastos.");
  if (!datos.quehaceres.some((q) => !q.d.pausada)) para_empezar.push("Define los quehaceres, cada cuánto tocan y quiénes se turnan.");
  if (!datos.despensa.length) para_empezar.push("Anota los productos básicos de la despensa y su mínimo.");
  if (!datos.vencimientos.length) para_empezar.push("Anota el próximo servicio, pago fijo o vencimiento con su fecha de aviso.");
  if (!datos.gastos.length) para_empezar.push("Registra la primera compra compartida para calcular quién le debe a quién.");
  return {
    hoy,
    yo: { persona: yo, nombre: nombre(yo) },
    personas: datos.personas.map((p) => ({ persona: p.id, nombre: p.nombre, nivel: p.nivel, estado: p.estado ?? "acceso", ausente: ctx.ausencias.some((a) => a.persona === p.id && a.desde <= hoy && hoy <= a.hasta) })),
    anotaciones_sin_cuenta: datos.miembros.filter((m) => !m.d.persona).length,
    para_empezar,
    cuidados: (() => {
      const filas = clasificarVencimientos(datos.vencimientos.map((v) => v.d), hoy, 100_000).map((c) => {
        const v = datos.vencimientos.find((x) => x.id === c.id)!;
        return { registro: c.id, version: v.version, concepto: c.concepto, fecha: c.fecha, dias: c.dias, nivel: c.nivel, costo: c.costo, ultimo_pago: v.d.ultimo_pago ?? null, pago_anterior: v.d.pago_anterior ?? null, cada_meses: v.d.cada_meses, tipo: c.tipo, compra_el: v.d.compra_el ?? null, garantia_meses: v.d.garantia_meses ?? null, pago: v.d.pago === true, servicio: v.d.servicio ?? null, unidad: v.d.unidad ?? null };
      });
      const sin = ({ pago: _p, ...f }: (typeof filas)[number]) => f;
      return { con_pagos: datos.conPagos, con_energia: datos.conEnergia, con_garantias: datos.conGarantias, pagos: filas.filter((f) => f.pago).map(sin), pagados: datos.pagos.slice(-12).reverse().map((p) => ({ registro: p.id, concepto: p.d.concepto, fecha: p.d.fecha, monto: p.d.monto })), mantenimiento: filas.filter((f) => !f.pago && f.tipo === "Mantenimiento").map(sin), garantias: filas.filter((f) => !f.pago && f.tipo === "Garantía").map(sin) };
    })(),
    armar: { quehaceres: datos.quehaceres.some((q) => !q.d.pausada), despensa: datos.despensa.length > 0, vencimientos: datos.vencimientos.length > 0, con_cuarto: datos.conCuarto },
    te_toca: tocaHoy.filter((f) => f.persona === yo),
    toca_hoy: tocaHoy,
    // los más encima primero (semanal con 3 días de atraso antes que mensual con 3); los de «cuando haga falta» al final
    quehaceres: [...todas].sort((a, b) => (b.urgencia ?? -1) - (a.urgencia ?? -1)),
    semana,
    hechos_30_dias: [...ids].map((persona) => ({ persona, nombre: nombre(persona), hechos: por30[persona] ?? 0 })).sort((a, b) => b.hechos - a.hechos || a.nombre.localeCompare(b.nombre, "es")),
    super: { coleccion: datos.colecciones.super!, version: datos.versionSuper, lugares: datos.lugares, lugares_propios: datos.lugaresPropios, pendientes: pendientes.map((p) => ({ registro: p.id, version: p.version, cosa: p.d.cosa, cantidad: p.d.cantidad, nota: p.d.nota, lugar: p.d.lugar, precio: p.d.precio, foto: p.d.imagen !== null, foto_buscada: p.d.foto_buscada, pidio: nombre(p.por) })), comprados_recientes: datos.super.filter((x) => x.d.comprado && (x.d.comprado_el ?? "") >= haceUnaSemana).length, comprados: datos.super.filter((x) => x.d.comprado).sort((a, b) => ((b.d.comprado_el ?? "") < (a.d.comprado_el ?? "") ? -1 : 1)).slice(0, 40).map((x) => ({ registro: x.id, version: x.version, cosa: x.d.cosa, cantidad: x.d.cantidad, lugar: x.d.lugar, precio: x.d.precio, foto: x.d.imagen !== null })), frecuentes: frecuentes([...datos.super.map((x) => ({ cosa: x.d.cosa, comprado: x.d.comprado })), ...datos.superArchivados.map((x) => ({ cosa: x.cosa, comprado: true }))]), con_precio: datos.conPrecio, con_foto: datos.conFoto, renglones_con_precio: datos.super.filter((x) => x.d.precio !== null).length, renglones_con_foto: datos.super.filter((x) => x.d.imagen !== null).length, total_estimado: estimado.total, sin_precio: estimado.sin_precio, total_comprado: totalEstimado(datos.super.filter((x) => x.d.comprado).map((x) => x.d)).total, ultimos_precios: ultimosPrecios([...datos.super.filter((x) => x.d.comprado).map((x) => ({ cosa: x.d.cosa, precio: x.d.precio, comprado_el: x.d.comprado_el })), ...datos.superArchivados]) },
    vence,
    vencidos: vence.filter((v) => v.nivel === "vencido").length,
    despensa: {
      falta: faltantes(existencias).map((x) => ({ registro: x.id, producto: x.producto, cantidad: x.cantidad ?? 0, minimo: x.minimo })),
      todos: [...existencias].sort((a, b) => a.producto.localeCompare(b.producto, "es")).map((x) => ({ registro: x.id, producto: x.producto, cantidad: x.cantidad ?? 0, minimo: x.minimo, foto_de: fotoDe(x.producto) })),
      caduca: porCaducar(existencias, hoy).map((x) => ({ registro: x.id, producto: x.producto, caduca: x.caduca!, dias: x.dias, nivel: x.nivel })),
    },
    saldos: { moneda_principal: principal, por_moneda, cuadra: cuadra(s), mios },
    gastos_recientes: [...conPartes].sort((a, b) => (a.fecha < b.fecha ? 1 : a.fecha > b.fecha ? -1 : 0)).slice(0, 10).map((g) => ({ gasto: g.id, fecha: g.fecha, concepto: g.concepto, pago: g.pago, nombre: nombre(g.pago), monto: g.monto, moneda: g.moneda, partes: g.partes.map((p) => ({ ...p, nombre: nombre(p.persona) })) })),
  };
}

const DINERO = new Set(["saldo", "monto", "costo", "precio", "por_unidad", "ultimo_pago", "pago_anterior", "total_estimado", "total_comprado"]);
/** Los centavos de un resumen pasan a pesos exactos, como los reciben y devuelven las acciones. */
export function enPesos(valor: unknown, clave = ""): unknown {
  if (Array.isArray(valor)) return valor.map((v) => enPesos(v, clave));
  if (valor && typeof valor === "object") return Object.fromEntries(Object.entries(valor).map(([k, v]) => [k, enPesos(v, k)]));
  return DINERO.has(clave) && typeof valor === "number" ? centsToPesos(valor) : valor;
}

const columna = (campo: string, etiqueta: string, tipo: "texto" | "dinero" | "fecha" | "numero") => ({ campo, etiqueta, tipo });
type Fila = { registro: string; version: number; valores: Record<string, unknown> };
const tabla = (columnas: ReturnType<typeof columna>[], filas: Fila[]): SummarySource => ({ tabla: { columnas, filas } });
const cifra = (valor: number | null, formato: "dinero" | "numero" = "numero", moneda?: string): SummarySource => ({ cifra: { valor, formato, ...(moneda ? { moneda } : {}) } });

/** Lo que leen los bloques con «resumen»: cifras y tablas de este tablero, calculadas con las reglas de arriba. */
export function paraBloques(r: Resumen, datos: Datos): Summaries {
  const principal = r.saldos.por_moneda[r.saldos.moneda_principal];
  const mios = r.saldos.mios.find((m) => m.moneda === r.saldos.moneda_principal);
  const gastoDelMes = datos.gastos.filter((g) => g.d.moneda === r.saldos.moneda_principal && g.d.fecha.slice(0, 7) === r.hoy.slice(0, 7) && g.d.fecha <= r.hoy).reduce((a, g) => a + g.d.monto, 0);
  const serieDeGasto = (agrupar: "dia" | "mes"): SummarySource => {
    const por = new Map<string, number>();
    for (const g of datos.gastos) if (g.d.moneda === r.saldos.moneda_principal) por.set(agrupar === "dia" ? g.d.fecha : `${g.d.fecha.slice(0, 7)}-01`, (por.get(agrupar === "dia" ? g.d.fecha : `${g.d.fecha.slice(0, 7)}-01`) ?? 0) + g.d.monto);
    return { serie: { puntos: [...por].sort(([a], [b]) => (a < b ? -1 : 1)).map(([fecha, valor]) => ({ fecha, valor })), formato: "dinero", moneda: r.saldos.moneda_principal, nombre: "Gastos compartidos" } };
  };
  const filaDeQuehacer = (f: FilaDeQuehacer): Fila => ({ registro: f.quehacer, version: f.version, valores: { tarea: f.tarea, responsable: f.nombre ?? "Sin responsable", proxima: f.proxima, estado: f.estado } });
  const fuentes: Record<string, () => SummarySource> = {
    toca_hoy_n: () => cifra(r.te_toca.length),
    toca_hoy_todos_n: () => cifra(r.toca_hoy.length),
    vencidos_n: () => cifra(r.vencidos),
    falta_n: () => cifra(r.despensa.falta.length),
    por_comprar_n: () => cifra(r.super.pendientes.length),
    mi_saldo: () => cifra(mios?.saldo ?? 0, "dinero", r.saldos.moneda_principal),
    gastado_mes: () => cifra(gastoDelMes, "dinero", r.saldos.moneda_principal),
    gasto_dia: () => serieDeGasto("dia"),
    gasto_mensual: () => serieDeGasto("mes"),
    te_toca: () => tabla([columna("tarea", "Quehacer", "texto"), columna("proxima", "Toca el", "fecha")], r.te_toca.map((f) => ({ registro: f.quehacer, version: f.version, valores: { tarea: f.tarea, proxima: f.proxima ?? r.hoy } }))),
    quehaceres: () => tabla([columna("tarea", "Quehacer", "texto"), columna("responsable", "Le toca a", "texto"), columna("proxima", "Toca el", "fecha")], r.quehaceres.map(filaDeQuehacer)),
    turnos: () => tabla([columna("tarea", "Quehacer", "texto"), columna("responsable", "Le toca a", "texto"), columna("proxima", "Toca el", "fecha")], r.semana.map((t) => ({ registro: `${t.quehacer}:${t.fecha}`, version: 1, valores: { tarea: t.tarea, responsable: t.nombre ?? "Sin responsable", proxima: t.fecha } }))),
    // lo que el panel no muestra: pagos, mantenimiento y garantías tienen su tarjeta; aquí quedan seguros, contratos, trámites…
    vence_otros: () => {
      const mostrados = new Set([...r.cuidados.pagos, ...r.cuidados.mantenimiento, ...r.cuidados.garantias].map((f) => f.registro));
      return tabla([columna("concepto", "Qué vence", "texto"), columna("fecha", "Fecha", "fecha"), columna("costo", "Costo", "dinero")], r.vence.filter((v) => !mostrados.has(v.id)).map((v) => ({ registro: v.id, version: v.version, valores: { concepto: v.concepto, fecha: v.fecha, costo: v.costo, moneda: "MXN" } })));
    },
    vence: () => tabla([columna("concepto", "Qué vence", "texto"), columna("fecha", "Fecha", "fecha"), columna("costo", "Costo", "dinero")], r.vence.map((v) => ({ registro: v.id, version: v.version, valores: { concepto: v.concepto, fecha: v.fecha, costo: v.costo, moneda: "MXN" } }))),
    super: () => tabla([columna("cosa", "Producto", "texto"), columna("cantidad", "Cantidad", "texto"), columna("pidio", "Lo pidió", "texto")], r.super.pendientes.map((p) => ({ registro: p.registro, version: p.version, valores: { cosa: p.cosa, cantidad: p.cantidad ?? "", pidio: p.pidio } }))),
    despensa_falta: () => tabla([columna("producto", "Producto", "texto"), columna("cantidad", "Hay", "numero"), columna("minimo", "Mínimo", "numero")], r.despensa.falta.map((x) => ({ registro: x.registro, version: 1, valores: { producto: x.producto, cantidad: x.cantidad, minimo: x.minimo } }))),
    despensa_nivel: () => tabla([columna("producto", "Producto", "texto"), columna("cantidad", "Hay", "numero"), columna("minimo", "Mínimo", "numero")], datos.despensa.filter((x) => (x.d.minimo ?? 0) > 0).map((x) => ({ registro: x.id, version: x.version, valores: { producto: x.d.producto, cantidad: x.d.cantidad ?? 0, minimo: x.d.minimo } }))),
    caduca: () => tabla([columna("producto", "Producto", "texto"), columna("caduca", "Caduca", "fecha")], r.despensa.caduca.map((x) => ({ registro: x.registro, version: 1, valores: { producto: x.producto, caduca: x.caduca } }))),
    saldos: () => tabla([columna("nombre", "Persona", "texto"), columna("saldo", "Saldo", "dinero")], (principal?.personas ?? []).map((p) => ({ registro: p.persona, version: 1, valores: { nombre: p.ya_no_esta ? `${p.nombre} (ya no está)` : p.nombre, saldo: p.saldo, moneda: r.saldos.moneda_principal } }))),
    mis_pagos: () =>
      tabla(
        [columna("linea", "Qué toca", "texto"), columna("monto", "Monto", "dinero")],
        (principal?.pagos ?? []).filter((p) => p.de === r.yo.persona || p.a === r.yo.persona).map((p, i) => ({ registro: `${i}`, version: 1, valores: { linea: p.de === r.yo.persona ? `Le debes ${dinero(p.monto, p.moneda)} a ${p.a_nombre}` : `${p.de_nombre} te debe ${dinero(p.monto, p.moneda)}`, monto: p.monto, moneda: p.moneda } })),
      ),
    pagos: () => tabla([columna("quien", "Quién paga a quién", "texto"), columna("monto", "Monto", "dinero")], (principal?.pagos ?? []).map((p, i) => ({ registro: `${i}`, version: 1, valores: { quien: `${p.de === r.yo.persona ? "Tú" : p.de_nombre} → ${p.a === r.yo.persona ? "ti" : p.a_nombre}`, monto: p.monto, moneda: p.moneda } }))),
    gastos: () => tabla([columna("concepto", "Gasto", "texto"), columna("pago", "Pagó", "texto"), columna("monto", "Monto", "dinero")], r.gastos_recientes.filter((g) => g.moneda === r.saldos.moneda_principal).map((g) => ({ registro: g.gasto, version: 1, valores: { concepto: g.concepto, pago: g.pago === r.yo.persona ? "Tú" : g.nombre, monto: g.monto, moneda: g.moneda } }))),
    pagado: () => {
      const por = new Map<string, number>();
      for (const g of datos.gastos) if (g.d.moneda === r.saldos.moneda_principal) por.set(g.d.pago, (por.get(g.d.pago) ?? 0) + g.d.monto);
      return tabla([columna("nombre", "Persona", "texto"), columna("monto", "Pagó", "dinero")], [...por].sort((a, b) => b[1] - a[1]).map(([id, monto]) => ({ registro: id, version: 1, valores: { nombre: nombreDe(datos, id), monto, moneda: r.saldos.moneda_principal } })));
    },
    hechos: () => tabla([columna("nombre", "Persona", "texto"), columna("hechos", "Quehaceres hechos", "numero")], r.hechos_30_dias.filter((h) => h.hechos > 0).map((h) => ({ registro: h.persona, version: 1, valores: { nombre: h.nombre, hechos: h.hechos } }))),
  };
  return (clave) => {
    const f = fuentes[clave];
    if (!f) throw new Error(`Casa no tiene un resumen «${clave}»; los hay: ${Object.keys(fuentes).join(", ")}`);
    return f();
  };
}

/** Días que faltan para una fecha, dicho como lo dirías. */
export const cuandoEs = (fecha: string, hoy: string): string => {
  const d = diasEntre(hoy, fecha);
  return d === 0 ? "hoy" : d === 1 ? "mañana" : d === -1 ? "ayer" : d > 0 ? `en ${d} días` : `hace ${-d} días`;
};

/** Luz, agua y gas: lo pagado cada periodo con su consumo, y cómo cambió. Sin el campo en el área, «disponible» es false. */
export function energiaDeCasa(datos: Datos, hoy: string) {
  if (!datos.conEnergia) return { disponible: false, hoy, definidos: [], servicios: [], frase: null };
  const deVencimiento = new Map(datos.vencimientos.map((v) => [v.id, v.d.servicio ?? null]));
  const pagos = new Map<Servicio, PagoDeServicio[]>();
  for (const p of datos.pagos) {
    // shortcut: solo pesos; un recibo en otra moneda no se mezcla, cuando haga falta se compara aparte
    if (p.d.moneda !== "MXN") continue;
    const s = p.d.servicio ?? (p.d.vencimiento ? deVencimiento.get(p.d.vencimiento) : null);
    if (!s) continue;
    pagos.set(s, [...(pagos.get(s) ?? []), { fecha: p.d.fecha, monto: p.d.monto, consumo: p.d.consumo, unidad: p.d.unidad }]);
  }
  const servicios = SERVICIOS.flatMap((s) => {
    const defs = datos.vencimientos.filter((v) => v.d.servicio === s);
    const cada = defs.map((v) => v.d.cada_meses).filter((c): c is number => c !== null).sort((a, b) => a - b)[0] ?? null;
    const lista = pagos.get(s) ?? [];
    const l = lecturaDeServicio(s, lista, cada, hoy, defs.find((v) => v.d.unidad)?.d.unidad ?? lista.findLast((p) => p.unidad)?.unidad ?? null);
    return l ? [l] : [];
  });
  const definidos = datos.vencimientos.filter((v) => v.d.servicio).map((v) => ({ registro: v.id, concepto: v.d.concepto, servicio: v.d.servicio, unidad: v.d.unidad ?? unidadPorOmision(v.d.servicio!), cada_meses: v.d.cada_meses }));
  const reciente = servicios.reduce<(typeof servicios)[number] | undefined>((a, x) => (!a || x.ultimo.fecha > a.ultimo.fecha ? x : a), undefined);
  return { disponible: true, hoy, definidos, servicios, frase: reciente?.frase ?? null };
}

const ORDEN_MOMENTO: Record<string, number> = { desayuno: 0, comida: 1, cena: 2 };
/** Lo planeado de `desde` a `dias` días después (el primer día cuenta). */
export function menuDelRango(datos: Pick<Datos, "menu">, desde: string, dias: number) {
  const hasta = sumarDias(desde, dias - 1);
  return datos.menu
    .filter((m) => m.d.fecha >= desde && m.d.fecha <= hasta)
    .sort((a, b) => (a.d.fecha < b.d.fecha ? -1 : a.d.fecha > b.d.fecha ? 1 : (ORDEN_MOMENTO[a.d.momento] ?? 1) - (ORDEN_MOMENTO[b.d.momento] ?? 1) || a.id.localeCompare(b.id)))
    .map((m) => ({ registro: m.id, version: m.version, fecha: m.d.fecha, momento: m.d.momento, nombre: m.d.nombre, receta: m.d.receta, porciones: m.d.porciones }));
}
