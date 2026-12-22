import { randomUUID } from "node:crypto";
import { DomainError, normalizeConcept } from "@nodo/core";
import { applyChange, newFriendLinkToken } from "@nodo/db";
import { type ActionContext, camposDeDinero, defineAction } from "@nodo/plugin-sdk";
import { z } from "zod";
import { DIVISIONES, type EntradaDeParte, MAX_PERSONAS, dividir, movibleDePago } from "./amigos.ts";
import { type GrupoLeido, gruposDelArea, liquidacionDe, tuParte } from "./amigos-datos.ts";
import { alta, area, centavos, centavosOCero, delArea, fecha, huella, id, monto, motivo, movimiento, pesos, saldoAhora } from "./comun.ts";
import { type Cuenta, type Datos, type Reg, categoriaDe, cuentaDe, hoyDe, leer, requerir, resolver } from "./leer.ts";
import { enPesos } from "./resumen.ts";

// Cuentas entre amigos: un viaje, una cena o un depa con gente que no tiene cuenta en Nodo. Las reglas del dinero están en amigos.ts: tus cuentas solo se
// mueven por lo que anotas en tus movimientos y siempre contra la cuenta del grupo, así que nada de esto es ingreso ni cambia el patrimonio salvo tu parte
// de cada gasto. Cada acción responde su `lote`: con él, «deshacer_operacion» la deshace entera.

type DosLados = (
  ctx: ActionContext,
  e: { area: string; de: string; destino: string; monto: string | number; fecha?: string | undefined; concepto?: string | undefined; huella?: string | undefined; motivo: string },
  clase: "traspaso",
) => Promise<{ operacion: string; repetido: boolean; movimientos: { movimiento: string; version: number; cuenta: string; importe: string }[]; saldos: { cuenta: string; nombre: string; saldo: string }[] }>;

const grupoRef = z.string().trim().min(1).describe("El nombre de la cuenta entre amigos o su id.");
const personaRef = z.string().trim().min(1).max(60).describe("El nombre de la persona (sin importar mayúsculas ni acentos) o su id. «yo» o «tú» es quien lleva la cuenta.");
const cuentaRef = z.string().trim().min(1).describe("El nombre de tu cuenta (sin importar mayúsculas ni acentos) o su id.");
const nombreDePersona = z.string().trim().min(1).max(30);

const DINERO = new Set(["total", "monto", "mi_parte", "puse", "puso", "le_tocaba", "saldo", "saldo_cuenta", "tu_parte", "pedido", "compartido", "movido", "pagado", "recibido", "falta", "debe", "le_deben", "sin_cuadrar", "resto_antes", "resto_despues"]);
const aPesos = (v: unknown) => enPesos(v, "", DINERO);

const es = (texto: string, ...opciones: string[]) => opciones.includes(normalizeConcept(texto));

function persona(g: GrupoLeido, texto: string) {
  if (es(texto, "yo", "tu", "tú") && !g.personas.some((p) => normalizeConcept(p.d.nombre) === normalizeConcept(texto))) return g.tu;
  return resolver(g.personas, texto, (d) => d.nombre, "una persona del grupo");
}

function grupoDe(datos: Datos, texto: string): GrupoLeido {
  requerir(datos, "grupos");
  const r = resolver(datos.grupos ?? [], texto, (d) => d.nombre, "una cuenta entre amigos");
  return gruposDelArea(datos).find((x) => x.id === r.id)!;
}

/** El gasto de un grupo por su id. */
function gastoDe(g: GrupoLeido, gasto: string) {
  const x = g.gastos.find((y) => y.id === gasto);
  if (!x) throw new DomainError("no_existe", "ese gasto no es de esta cuenta o ya se quitó");
  return x;
}

const camposDeEntrada = {
  prueba: camposDeDinero.prueba,
  confirmacion: camposDeDinero.confirmacion,
};

const salidaDeAmigos = z.object({ lote: id.describe("Con este id se deshace entero: «deshacer_operacion» con «lote»."), repetido: z.boolean().describe("true si ya estaba hecho y no se escribió nada.") }).catchall(z.unknown());

// ---------------------------------------------------------------- lo que se decide antes de escribir

const EntradaDeGasto = z.object({
  concepto: z.string().trim().min(1).max(60).describe("Qué fue: «Súper», «Casa en la playa»."),
  monto: monto.describe("Lo que costó en total, con la propina, en pesos."),
  fecha: fecha.optional(),
  pago: personaRef.optional().describe("Quién pagó. Sin él, tú."),
  division: z.enum(DIVISIONES).describe("«igual» entre quienes entran, «partes» (cada quien lleva cierto número de partes) o «consumo» (cada quien lo que pidió; lo que sobra, la propina y lo compartido, se reparte en proporción a lo pedido)."),
  entre: z.array(personaRef).min(1).max(MAX_PERSONAS).optional().describe("Solo «igual»: quiénes entran. Sin él, todo el grupo."),
  partes: z.array(z.strictObject({ persona: personaRef, partes: z.number().int().min(1).max(100) })).min(1).max(MAX_PERSONAS).optional().describe("Solo «partes»: quiénes entran y cuántas partes lleva cada quien."),
  pedidos: z.array(z.strictObject({ persona: personaRef, monto: z.union([z.string(), z.number()]).describe("Lo que pidió, en pesos; 0 si solo comparte.") })).min(1).max(MAX_PERSONAS).optional().describe("Solo «consumo»: lo que pidió cada quien."),
  anotar: z.boolean().optional().describe("Si se anota en tus movimientos (lo normal). false: el gasto solo queda en la cuenta del grupo y ninguna cuenta tuya se mueve."),
  cuenta: cuentaRef.optional().describe("Si pagaste tú y lo anotas: de qué cuenta tuya salió."),
  categoria: z.string().trim().min(1).optional().describe("La categoría de tu parte, si la anotas."),
});

type DatosDeGasto = z.infer<typeof EntradaDeGasto>;

function repartoDe(g: GrupoLeido, e: DatosDeGasto, total: number) {
  const enOrden = (ids: Set<string>) => g.personas.filter((p) => ids.has(p.id));
  if (e.division === "igual") {
    if (e.partes || e.pedidos) throw new DomainError("invalido", "«igual» solo lleva «entre»");
    const ids = new Set((e.entre ?? g.personas.map((p) => p.d.nombre)).map((t) => persona(g, t).id));
    return dividir("igual", total, enOrden(ids).map((p) => ({ persona: p.id })));
  }
  if (e.division === "partes") {
    if (!e.partes) throw new DomainError("invalido", "«partes» lleva «partes»: quiénes entran y cuántas partes lleva cada quien");
    const u = new Map(e.partes.map((x) => [persona(g, x.persona).id, x.partes]));
    if (u.size !== e.partes.length) throw new DomainError("invalido", "una persona sale dos veces en «partes»");
    return dividir("partes", total, enOrden(new Set(u.keys())).map((p): EntradaDeParte => ({ persona: p.id, unidades: u.get(p.id)! })));
  }
  if (!e.pedidos) throw new DomainError("invalido", "«consumo» lleva «pedidos»: lo que pidió cada quien");
  const ped = new Map<string, number>();
  for (const x of e.pedidos) {
    const p = persona(g, x.persona);
    if (ped.has(p.id)) throw new DomainError("invalido", `«${p.d.nombre}» sale dos veces en «pedidos»`);
    ped.set(p.id, centavosOCero(x.monto));
  }
  try {
    return dividir("consumo", total, enOrden(new Set(ped.keys())).map((p): EntradaDeParte => ({ persona: p.id, pedido: ped.get(p.id)! })));
  } catch (error) {
    throw new DomainError("invalido", (error as Error).message);
  }
}

function planearGasto(datos: Datos, g: GrupoLeido, e: DatosDeGasto, hoy: string, anterior?: GrupoLeido["gastos"][number]) {
  const total = centavos(e.monto);
  let reparto;
  try {
    reparto = repartoDe(g, e, total);
  } catch (error) {
    if (error instanceof DomainError) throw error;
    throw new DomainError("invalido", (error as Error).message);
  }
  const pagador = e.pago ? persona(g, e.pago) : g.tu;
  const miParte = reparto.find((p) => p.persona === g.tu.id)?.monto ?? 0;
  const anotar = e.anotar ?? true;
  const yoPago = pagador.id === g.tu.id;
  // lo que sale de tu cuenta: todo lo que pagaste; lo que sobra de tu parte son «te deben»
  const banco = anotar && yoPago ? (e.cuenta ? cuentaDe(datos, e.cuenta) : anterior?.d.cuenta_pago ? datos.cuentas.find((c) => c.id === anterior.d.cuenta_pago) : undefined) : undefined;
  if (anotar && yoPago && !banco) throw new DomainError("invalido", "elige la cuenta de la que pagaste con «cuenta», o manda «anotar»: false para dejarlo solo en la cuenta del grupo");
  if (banco && (banco.id === g.d.cuenta || banco.d.moneda !== "MXN")) throw new DomainError("invalido", "elige una cuenta tuya en pesos");
  const categoria = e.categoria ? categoriaDe(datos, e.categoria) : undefined;
  const compartido = e.division === "consumo" ? total - reparto.reduce((a, p) => a + (p.pedido ?? 0), 0) : null;
  return { total, reparto, pagador, miParte, anotar, yoPago, banco, categoria, compartido, fecha: e.fecha ?? hoy, mueve: banco ? total : 0 };
}

type PlanDeGasto = ReturnType<typeof planearGasto>;

function movimientosDe(g: GrupoLeido, x: GrupoLeido["gastos"][number] | { d: { mov_gasto?: string | null; mov_banco?: string | null; mov_grupo?: string | null } }) {
  return [x.d.mov_gasto, x.d.mov_banco, x.d.mov_grupo].filter((m): m is string => Boolean(m));
}

async function archivar(ctx: ActionContext, datos: Datos, clave: string, r: { id: string; version: number }, razon: string, lote: string) {
  await applyChange(ctx.tx, { collectionId: datos.colecciones[clave]!, recordId: r.id, change: { kind: "archive", version: r.version }, reason: razon, batch: lote });
}

/** Un traspaso de dos lados escrito dentro de un lote que ya existe (para varias correcciones en un solo lote). */
async function traspasoEnLote(ctx: ActionContext, datos: Datos, o: { de: Reg<Cuenta>; a: Reg<Cuenta>; monto: number; fecha: string; concepto: string; motivo: string; lote: string }) {
  const operacion = randomUUID();
  const uno = await alta(ctx.tx, datos, "movimientos", movimiento(o.de, { fecha: o.fecha, importe: -o.monto, concepto: o.concepto, clase: "traspaso", operacion }), o.motivo, { lote: o.lote });
  const dos = await alta(ctx.tx, datos, "movimientos", movimiento(o.a, { fecha: o.fecha, importe: o.monto, concepto: o.concepto, clase: "traspaso", operacion }), o.motivo, { lote: o.lote });
  return { operacion, movimientos: [{ movimiento: uno.recordId, version: uno.record.version, cuenta: o.de.id, importe: pesos(-o.monto) }, { movimiento: dos.recordId, version: dos.record.version, cuenta: o.a.id, importe: pesos(o.monto) }] };
}

/** Archiva los movimientos de un gasto o un pago con su lote; los que ya no están vivos se saltan. */
async function archivarMovimientos(ctx: ActionContext, datos: Datos, ids: string[], razon: string, lote: string) {
  for (const m of datos.movimientos.filter((x) => ids.includes(x.id))) await archivar(ctx, datos, "movimientos", m, razon, lote);
}

/** Escribe un gasto: sus movimientos (si se anota), el gasto y sus partes, todo en un lote. Si `anterior`, lo reemplaza en el mismo lote. */
async function escribirGasto(ctx: ActionContext, dosLados: DosLados, datos: Datos, g: GrupoLeido, e: DatosDeGasto & { huella?: string | undefined; motivo: string; area: string }, p: PlanDeGasto, anterior?: GrupoLeido["gastos"][number], forzar?: string) {
  const concepto = `${e.concepto} (${g.d.nombre})`;
  let lote: string;
  let mov_banco: string | null = null;
  let mov_grupo: string | null = null;
  let mov_gasto: string | null = null;
  let movimientos: { movimiento: string; version: number; cuenta: string; importe: string }[] = [];
  if (p.banco) {
    const m = forzar
      ? { repetido: false, operacion: forzar, movimientos: (await traspasoEnLote(ctx, datos, { de: p.banco, a: datos.cuentas.find((c) => c.id === g.d.cuenta)!, monto: p.total, fecha: p.fecha, concepto: `${concepto}: lo que pagaste`, motivo: e.motivo, lote: forzar })).movimientos }
      : await dosLados(ctx, { area: e.area, de: p.banco.id, destino: g.d.cuenta, monto: pesos(p.total), fecha: p.fecha, concepto: `${concepto}: lo que pagaste`, huella: e.huella ? `${e.huella}|m` : undefined, motivo: e.motivo }, "traspaso");
    if (m.repetido) return { repetido: true as const, lote: m.operacion };
    lote = m.operacion;
    movimientos = m.movimientos;
    mov_banco = m.movimientos[0]!.movimiento;
    mov_grupo = m.movimientos[1]!.movimiento;
  } else {
    lote = forzar ?? randomUUID();
  }
  if (p.anotar && p.miParte > 0) {
    const cuenta = datos.cuentas.find((c) => c.id === g.d.cuenta)!;
    const hecho = await alta(ctx.tx, datos, "movimientos", movimiento(cuenta, { fecha: p.fecha, importe: -p.miParte, concepto: `${concepto}: tu parte`, clase: "gasto", categoria: p.categoria?.id ?? null }), e.motivo, { lote });
    mov_gasto = hecho.recordId;
    movimientos.push({ movimiento: hecho.recordId, version: hecho.record.version, cuenta: cuenta.id, importe: pesos(-p.miParte) });
  }
  const dato = {
    grupo: g.id, concepto: e.concepto, monto: p.total, fecha: p.fecha, pago: p.pagador.id, division: e.division, compartido: p.compartido,
    anotado: p.anotar, categoria: p.categoria?.id ?? null, cuenta_pago: p.banco?.id ?? null, lote, mov_gasto, mov_banco, mov_grupo,
  };
  let gastoId: string;
  if (anterior) {
    // el gasto sigue siendo el mismo registro: lo anterior (partes y movimientos) se archiva en este mismo lote y deshacer lo devuelve todo
    const antes = anterior;
    for (const x of antes.partes) await archivar(ctx, datos, "grupo_partes", x, e.motivo, lote);
    await archivarMovimientos(ctx, datos, movimientosDe(g, antes), e.motivo, lote);
    await applyChange(ctx.tx, { collectionId: datos.colecciones.grupo_gastos!, recordId: antes.id, change: { kind: "update", patch: dato, version: antes.version }, reason: e.motivo, unit: "centavos", batch: lote });
    gastoId = antes.id;
  } else {
    const hecho = await alta(ctx.tx, datos, "grupo_gastos", dato, e.motivo, { huella: p.banco ? undefined : e.huella, lote });
    if (hecho.repeated) return { repetido: true as const, lote };
    gastoId = hecho.recordId;
  }
  for (const x of p.reparto) await alta(ctx.tx, datos, "grupo_partes", { grupo: g.id, gasto: gastoId, persona: x.persona, monto: x.monto, unidades: x.unidades, pedido: x.pedido }, e.motivo, { lote });
  return { repetido: false as const, lote, gasto: gastoId, movimientos };
}

async function revisarEnlaces(ctx: ActionContext, grupo: string): Promise<void> {
  await ctx.tx.query("select app.friend_settle_check($1)", [grupo]);
}

// ---------------------------------------------------------------- pagos entre personas del grupo

interface EntradaDePago { area: string; grupo: string; de: string; a: string; monto?: string | number | undefined; fecha?: string | undefined; anotar?: boolean | undefined; cuenta?: string | undefined; huella?: string | undefined; motivo: string }

function planearPago(datos: Datos, g: GrupoLeido, e: Omit<EntradaDePago, "area" | "grupo" | "motivo" | "huella">, hoy: string) {
  const de = persona(g, e.de);
  const a = persona(g, e.a);
  if (de.id === a.id) throw new DomainError("invalido", "nadie se paga a sí mismo");
  const debe = Math.max(0, -(g.saldos.get(de.id) ?? 0));
  const leDeben = Math.max(0, g.saldos.get(a.id) ?? 0);
  const propuesto = liquidacionDe(g).find((t) => t.de === de.id && t.a === a.id)?.monto;
  const cents = e.monto === undefined ? propuesto : centavos(e.monto);
  if (cents === undefined) throw new DomainError("invalido", `«${de.d.nombre}» no le debe nada a «${a.d.nombre}» en el reparto más corto: manda «monto» si quieres anotar otro pago`);
  if (cents > debe) throw new DomainError("invalido", debe === 0 ? `«${de.d.nombre}» no debe nada` : `«${de.d.nombre}» solo debe ${pesos(debe)} pesos`);
  if (cents > leDeben) throw new DomainError("invalido", leDeben === 0 ? `a «${a.d.nombre}» no le deben nada` : `a «${a.d.nombre}» solo le deben ${pesos(leDeben)} pesos`);
  const anotar = e.anotar ?? true;
  const yoPago = de.id === g.tu.id;
  const yoCobro = a.id === g.tu.id;
  // lo que se mueve en tus cuentas nunca pasa de lo que la cuenta del grupo lleva en ese sentido; el resto se marca sin movimiento
  const movido = anotar && (yoPago || yoCobro) ? movibleDePago(g.saldo_cuenta, yoPago, cents) : 0;
  const banco = movido > 0 ? (e.cuenta ? cuentaDe(datos, e.cuenta) : undefined) : undefined;
  if (movido > 0 && !banco) throw new DomainError("invalido", "elige la cuenta con «cuenta», o manda «anotar»: false para dejarlo solo en la cuenta del grupo");
  if (banco && (banco.id === g.d.cuenta || banco.d.moneda !== "MXN")) throw new DomainError("invalido", "elige una cuenta tuya en pesos");
  return { de, a, cents, anotar, yoPago, movido, banco, fecha: e.fecha ?? hoy };
}

async function escribirPago(ctx: ActionContext, dosLados: DosLados, datos: Datos, g: GrupoLeido, e: Pick<EntradaDePago, "area" | "huella" | "motivo">, p: ReturnType<typeof planearPago>) {
  let lote: string;
  let movimientos: { movimiento: string; version: number; cuenta: string; importe: string }[] = [];
  let mov_banco: string | null = null;
  let mov_grupo: string | null = null;
  if (p.banco) {
    const m = await dosLados(ctx, {
      area: e.area, de: p.yoPago ? p.banco.id : g.d.cuenta, destino: p.yoPago ? g.d.cuenta : p.banco.id, monto: pesos(p.movido), fecha: p.fecha,
      concepto: p.yoPago ? `Pago a ${p.a.d.nombre} (${g.d.nombre})` : `${p.de.d.nombre} te pagó (${g.d.nombre})`, huella: e.huella ? `${e.huella}|m` : undefined, motivo: e.motivo,
    }, "traspaso");
    if (m.repetido) return { repetido: true as const, lote: m.operacion };
    lote = m.operacion;
    movimientos = m.movimientos;
    const lado = (cuenta: string) => m.movimientos.find((x) => x.cuenta === cuenta)!.movimiento;
    mov_banco = lado(p.banco.id);
    mov_grupo = lado(g.d.cuenta);
  } else {
    lote = randomUUID();
  }
  const hecho = await alta(ctx.tx, datos, "grupo_pagos", { grupo: g.id, de: p.de.id, a: p.a.id, monto: p.cents, fecha: p.fecha, anotado: p.anotar, movido: p.movido, cuenta_pago: p.banco?.id ?? null, lote, mov_banco, mov_grupo }, e.motivo, { huella: p.banco ? undefined : e.huella, lote });
  if (hecho.repeated) return { repetido: true as const, lote };
  return { repetido: false as const, lote, pago: hecho.recordId, movimientos };
}

// ---------------------------------------------------------------- lectura

async function avisosPendientes(ctx: ActionContext, g: GrupoLeido) {
  const { rows } = await ctx.tx.query("select id, from_n, to_n, amount, created_at from friend_notices where group_id = $1 order by created_at", [g.id]);
  return rows.map((r) => ({ aviso: r.id as string, de: g.personas.find((p) => p.d.numero === r.from_n)?.id ?? null, a: g.personas.find((p) => p.d.numero === r.to_n)?.id ?? null, monto: Number(r.amount), creado: (r.created_at as Date).toISOString() }));
}

async function enlaceDe(ctx: ActionContext, g: GrupoLeido) {
  const { rows } = await ctx.tx.query("select prefix, notices, opens, last_used_at, settled_at, created_at from friend_links where group_id = $1 and revoked_at is null order by created_at desc limit 1", [g.id]);
  const r = rows[0];
  if (!r) return { activo: false as const };
  const mano = r.settled_at as Date | null;
  return { activo: true as const, prefijo: r.prefix as string, avisos: r.notices as boolean, aperturas: r.opens as number, ultima_apertura: (r.last_used_at as Date | null)?.toISOString() ?? null, a_mano_desde: mano ? mano.toISOString() : null, deja_de_abrir: mano ? new Date(mano.getTime() + 30 * 86_400_000).toISOString() : null };
}

async function vista(ctx: ActionContext, g: GrupoLeido, hoy: string) {
  const nombre = (pid: string | null) => g.personas.find((p) => p.id === pid)?.d.nombre ?? null;
  const total = g.gastos.reduce((a, x) => a + x.d.monto, 0);
  const miParte = g.gastos.reduce((a, x) => a + tuParte(g, x), 0);
  const puse = g.gastos.filter((x) => x.d.pago === g.tu.id).reduce((a, x) => a + x.d.monto, 0);
  const fila = (p: GrupoLeido["personas"][number]) => {
    const puso = g.gastos.filter((x) => x.d.pago === p.id).reduce((a, x) => a + x.d.monto, 0);
    const toca = g.gastos.reduce((a, x) => a + (x.partes.find((y) => y.persona === p.id)?.monto ?? 0), 0);
    const pagado = g.pagos.filter((x) => x.d.de === p.id).reduce((a, x) => a + x.d.monto, 0);
    const recibido = g.pagos.filter((x) => x.d.a === p.id).reduce((a, x) => a + x.d.monto, 0);
    return { persona: p.id, nombre: p.d.nombre, numero: p.d.numero, tuyo: p.id === g.tu.id, puso, le_tocaba: toca, pagado, recibido, saldo: g.saldos.get(p.id) ?? 0 };
  };
  return {
    grupo: g.id,
    version: g.version,
    nombre: g.d.nombre,
    desde: g.d.desde ?? null,
    hasta: g.d.hasta ?? null,
    nota: g.d.nota ?? null,
    cuenta_del_grupo: g.d.cuenta,
    hoy,
    total,
    mi_parte: miParte,
    puse,
    saldo: g.saldos.get(g.tu.id) ?? 0,
    saldo_cuenta: g.saldo_cuenta,
    sin_cuadrar: g.resto,
    a_mano: g.gastos.length > 0 && [...g.saldos.values()].every((s) => s === 0),
    personas: g.personas.map(fila),
    liquidacion: liquidacionDe(g).map((t) => ({ de: t.de, de_nombre: nombre(t.de), a: t.a, a_nombre: nombre(t.a), monto: t.monto })),
    pagos_gasto_por_gasto: g.gasto_por_gasto,
    gastos: g.gastos.map((x) => ({
      gasto: x.id, version: x.version, concepto: x.d.concepto, monto: x.d.monto, fecha: x.d.fecha, division: x.d.division, pago: x.d.pago, pago_nombre: nombre(x.d.pago),
      tu_parte: tuParte(g, x), compartido: x.d.compartido ?? null, anotado: Boolean(x.d.anotado), cuenta_pago: x.d.cuenta_pago ?? null, categoria: x.d.categoria ?? null, lote: x.d.lote ?? null,
      partes: x.partes.map((y) => ({ persona: y.persona, nombre: nombre(y.persona), monto: y.monto, unidades: y.unidades, pedido: y.pedido })),
    })),
    pagos: g.pagos.map((x) => ({ pago: x.id, version: x.version, de: x.d.de, de_nombre: nombre(x.d.de), a: x.d.a, a_nombre: nombre(x.d.a), monto: x.d.monto, fecha: x.d.fecha, anotado: Boolean(x.d.anotado), movido: x.d.movido ?? 0, lote: x.d.lote ?? null })),
    avisos: (await avisosPendientes(ctx, g)).map((a) => ({ ...a, de_nombre: nombre(a.de), a_nombre: nombre(a.a) })),
    enlace: await enlaceDe(ctx, g),
  };
}

// ---------------------------------------------------------------- acciones

export const accionesDeAmigos = (dosLados: DosLados) => [
  defineAction({
    id: "finanzas.ver_cuentas_de_amigos",
    descripcion:
      "Lee las cuentas entre amigos del área (un viaje, una cena, un depa con gente que no usa Nodo): para cada una, quién puso y a quién le toca qué, quién le paga a quién con los menos pagos posibles, los gastos con tu parte, los pagos hechos, los avisos de «ya pagué» por confirmar y si hay enlace para compartir. Con «grupo», solo esa.",
    permiso: "leer",
    entrada: z.strictObject({ area, grupo: grupoRef.optional(), hoy: fecha.optional().describe("Verlo como si hoy fuera esta fecha.") }),
    salida: z.object({ hoy: z.string(), cuentas: z.array(z.record(z.string(), z.unknown())), area_al_dia: z.boolean().describe("false si el área es anterior a esta función y hay que activarla con «actualizar_area».") }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area }),
    async ejecutar(ctx, e) {
      const datos = await leer(ctx.tx, e.area);
      const hoy = e.hoy ?? (await hoyDe(ctx.tx));
      const alDia = Boolean(datos.colecciones.grupos && datos.colecciones.grupo_personas && datos.colecciones.grupo_gastos && datos.colecciones.grupo_partes && datos.colecciones.grupo_pagos);
      const todos = gruposDelArea(datos);
      const elegidos = e.grupo ? [grupoDe(datos, e.grupo)] : todos;
      const cuentas = [];
      for (const g of elegidos) cuentas.push(aPesos(await vista(ctx, g, hoy)) as Record<string, unknown>);
      return { hoy, area_al_dia: alDia, cuentas };
    },
  }),

  defineAction({
    id: "finanzas.crear_cuenta_de_amigos",
    descripcion:
      "Abre una cuenta entre amigos: un viaje, una cena o un depa compartido con gente que no tiene cuenta en Nodo. «tu_nombre» es cómo te verán los demás; «amigos» son los otros, en orden. Crea la cuenta del grupo (clase préstamo), donde solo vive lo que anotes en tus movimientos. Se deshace con «deshacer_operacion» y el «lote».",
    permiso: "datos",
    prueba: true,
    sobre: "grupos",
    entrada: z.strictObject({
      area,
      nombre: z.string().trim().min(1).max(40).describe("Cómo se llama: «Fin de semana en la playa»."),
      tu_nombre: nombreDePersona.describe("Cómo te verán los demás en el enlace: tu nombre de pila."),
      amigos: z.array(nombreDePersona).min(1).max(MAX_PERSONAS - 1).describe("Los demás, en el orden en que salen."),
      desde: fecha.optional(),
      hasta: fecha.optional(),
      nota: z.string().trim().max(500).optional(),
      huella,
      motivo,
      ...camposDeEntrada,
    }),
    salida: salidaDeAmigos,
    area: delArea,
    ejemplo: (e) => ({ area: e.area, nombre: "Fin de semana en la playa", tu_nombre: "Mariana", amigos: ["Bruno", "Celia", "Diego"], motivo: "ejemplo" }),
    async ejecutar(ctx, e) {
      const datos = await leer(ctx.tx, e.area);
      requerir(datos, "grupos");
      if ((datos.grupos ?? []).some((g) => normalizeConcept(g.d.nombre) === normalizeConcept(e.nombre))) throw new DomainError("repetido", `ya tienes una cuenta entre amigos que se llama «${e.nombre}»`);
      const nombres = [e.tu_nombre, ...e.amigos];
      if (new Set(nombres.map(normalizeConcept)).size !== nombres.length) throw new DomainError("invalido", "dos personas no pueden llamarse igual");
      if (e.desde && e.hasta && e.hasta < e.desde) throw new DomainError("invalido", "no puede terminar antes de empezar");
      const lote = randomUUID();
      const usados = new Set(datos.cuentas.map((c) => normalizeConcept(c.d.nombre)));
      let nombreDeCuenta = `Amigos ${e.nombre}`;
      for (let k = 2; usados.has(normalizeConcept(nombreDeCuenta)); k++) nombreDeCuenta = `Amigos ${e.nombre} (${k})`;
      const cuenta = await alta(ctx.tx, datos, "cuentas", { nombre: nombreDeCuenta, clase: "prestamo", moneda: "MXN", nota: "Cuenta del grupo: lo que anotas de un viaje o una cena compartida, sin contar como ingreso." }, e.motivo, { lote });
      const g = await alta(ctx.tx, datos, "grupos", { nombre: e.nombre, desde: e.desde ?? null, hasta: e.hasta ?? null, nota: e.nota ?? null, cuenta: cuenta.recordId }, e.motivo, { huella: e.huella, lote });
      if (g.repeated) throw new DomainError("repetido", "esa cuenta ya se anotó con esa huella");
      for (const [k, nombre] of nombres.entries()) await alta(ctx.tx, datos, "grupo_personas", { grupo: g.recordId, nombre, numero: k + 1, tuyo: k === 0 }, e.motivo, { lote });
      return { lote, repetido: false, grupo: g.recordId, cuenta_del_grupo: cuenta.recordId, nombre_de_la_cuenta: nombreDeCuenta };
    },
  }),

  defineAction({
    id: "finanzas.cambiar_cuenta_de_amigos",
    descripcion: "Cambia el nombre, las fechas o la nota de una cuenta entre amigos, cómo se llama alguien, o añade personas al final. Solo se quita a quien va al final de la lista y no entra en ningún gasto ni pago. Se deshace con «deshacer_operacion» y el «lote».",
    permiso: "datos",
    prueba: true,
    sobre: "grupos",
    entrada: z.strictObject({
      area,
      grupo: grupoRef,
      nombre: z.string().trim().min(1).max(40).optional(),
      desde: fecha.nullable().optional(),
      hasta: fecha.nullable().optional(),
      nota: z.string().trim().max(500).nullable().optional(),
      nombres: z.array(z.strictObject({ persona: personaRef, nombre: nombreDePersona })).max(MAX_PERSONAS).optional().describe("Quién cambia de nombre y cómo se llama ahora."),
      agregar: z.array(nombreDePersona).max(MAX_PERSONAS).optional().describe("Personas nuevas, al final de la lista."),
      quitar: personaRef.optional().describe("La última persona de la lista, si no entra en ningún gasto ni pago."),
      motivo,
      ...camposDeEntrada,
    }),
    salida: salidaDeAmigos,
    area: delArea,
    ejemplo: (e) => ({ area: e.area, grupo: "Fin de semana en la playa", agregar: ["Elena"], motivo: "ejemplo" }),
    async ejecutar(ctx, e) {
      const datos = await leer(ctx.tx, e.area);
      const g = grupoDe(datos, e.grupo);
      const lote = randomUUID();
      const patch: Record<string, unknown> = {};
      if (e.nombre !== undefined && e.nombre !== g.d.nombre) {
        if ((datos.grupos ?? []).some((x) => x.id !== g.id && normalizeConcept(x.d.nombre) === normalizeConcept(e.nombre!))) throw new DomainError("repetido", `ya tienes una cuenta entre amigos que se llama «${e.nombre}»`);
        patch.nombre = e.nombre;
      }
      for (const k of ["desde", "hasta", "nota"] as const) if (e[k] !== undefined) patch[k] = e[k];
      if (Object.keys(patch).length) await applyChange(ctx.tx, { collectionId: datos.colecciones.grupos!, recordId: g.id, change: { kind: "update", patch, version: g.version }, reason: e.motivo, batch: lote });
      const nuevos = new Map<string, string>();
      for (const n of e.nombres ?? []) nuevos.set(persona(g, n.persona).id, n.nombre);
      for (const [pid, nombre] of nuevos) {
        const p = g.personas.find((x) => x.id === pid)!;
        // un nombre que otra persona ya lleva solo se libera si esa persona también cambia
        if (p.d.nombre !== nombre) await applyChange(ctx.tx, { collectionId: datos.colecciones.grupo_personas!, recordId: p.id, change: { kind: "update", patch: { nombre }, version: p.version }, reason: e.motivo, batch: lote });
      }
      if (e.quitar !== undefined) {
        const p = persona(g, e.quitar);
        if (p.id === g.tu.id) throw new DomainError("invalido", "no puedes quitarte a ti");
        if (p.d.numero !== g.personas.length) throw new DomainError("invalido", "solo se quita a quien va al final de la lista");
        if (g.gastos.some((x) => x.d.pago === p.id || x.partes.some((y) => y.persona === p.id)) || g.pagos.some((x) => x.d.de === p.id || x.d.a === p.id)) throw new DomainError("invalido", `«${p.d.nombre}» ya entra en un gasto o un pago: quítalo de ahí antes`);
        await archivar(ctx, datos, "grupo_personas", p, e.motivo, lote);
      }
      const quedan = g.personas.length - (e.quitar !== undefined ? 1 : 0);
      for (const [k, nombre] of (e.agregar ?? []).entries()) await alta(ctx.tx, datos, "grupo_personas", { grupo: g.id, nombre, numero: quedan + k + 1, tuyo: false }, e.motivo, { lote });
      return { lote, repetido: false, grupo: g.id, cambios: Object.keys(patch) };
    },
  }),

  defineAction({
    id: "finanzas.anotar_gasto_de_amigos",
    descripcion:
      "Anota un gasto de una cuenta entre amigos: qué fue, cuánto, quién pagó y cómo se divide (por igual, por partes o por consumo; la suma de las partes es siempre el total y el centavo que sobra va al primero de la lista). En tu gasto del mes cuenta solo TU parte. Si lo anotas en tus movimientos: pagaste tú, sale lo que pagaste de «cuenta» y lo que no es tuyo queda como dinero que te deben; pagó otra persona, tu parte es gasto tuyo y queda como deuda. Con «anotar»: false solo queda en la cuenta del grupo y ninguna cuenta tuya se mueve. Se deshace con «deshacer_operacion» y el «lote».",
    permiso: "datos",
    prueba: true,
    sobre: "grupos",
    confirmar: { monto: async (e, ctx) => { const datos = await leer(ctx.tx, (e as { area: string }).area); const g = grupoDe(datos, (e as { grupo: string }).grupo); return planearGasto(datos, g, e as DatosDeGasto, "2000-01-01").mueve; } },
    entrada: z.strictObject({ area, grupo: grupoRef, ...EntradaDeGasto.shape, huella, motivo, ...camposDeEntrada }),
    salida: salidaDeAmigos,
    area: delArea,
    ejemplo: (e) => ({ area: e.area, grupo: "Fin de semana en la playa", concepto: "Súper", monto: "2000", division: "igual" as const, pago: "Celia", motivo: "ejemplo" }),
    async ejecutar(ctx, e) {
      const datos = await leer(ctx.tx, e.area);
      const g = grupoDe(datos, e.grupo);
      const p = planearGasto(datos, g, e, await hoyDe(ctx.tx));
      const r = await escribirGasto(ctx, dosLados, datos, g, e, p);
      if (r.repetido) return { lote: r.lote, repetido: true };
      await revisarEnlaces(ctx, g.id);
      return { lote: r.lote, repetido: false, grupo: g.id, gasto: r.gasto, total: pesos(p.total), tu_parte: pesos(p.miParte), partes: p.reparto.map((x) => ({ persona: x.persona, nombre: g.personas.find((y) => y.id === x.persona)!.d.nombre, monto: pesos(x.monto) })), movimientos: r.movimientos };
    },
  }),

  defineAction({
    id: "finanzas.cambiar_gasto_de_amigos",
    descripcion: "Corrige un gasto de una cuenta entre amigos: lo mandado reemplaza lo anotado (concepto, monto, quién pagó, cómo se divide, si se anota). Sus movimientos se rehacen en el mismo lote. Se deshace con «deshacer_operacion» y el «lote» y todo vuelve a como estaba.",
    permiso: "datos",
    prueba: true,
    sobre: "grupos",
    confirmar: { monto: async (e, ctx) => { const x = e as DatosDeGasto & { area: string; grupo: string; gasto: string }; const datos = await leer(ctx.tx, x.area); const g = grupoDe(datos, x.grupo); const a = gastoDe(g, x.gasto); return planearGasto(datos, g, mezclar(g, a, x), "2000-01-01", a).mueve; } },
    entrada: z.strictObject({ area, grupo: grupoRef, gasto: id, ...EntradaDeGasto.partial().shape, huella, motivo, ...camposDeEntrada }),
    salida: salidaDeAmigos,
    area: delArea,
    ejemplo: (e) => ({ area: e.area, grupo: "Fin de semana en la playa", gasto: e.registro, monto: "2100", motivo: "ejemplo" }),
    async ejecutar(ctx, e) {
      const datos = await leer(ctx.tx, e.area);
      const g = grupoDe(datos, e.grupo);
      const anterior = gastoDe(g, e.gasto);
      const p = planearGasto(datos, g, mezclar(g, anterior, e), await hoyDe(ctx.tx), anterior);
      const r = await escribirGasto(ctx, dosLados, datos, g, { ...mezclar(g, anterior, e), huella: e.huella, motivo: e.motivo, area: e.area }, p, anterior);
      if (r.repetido) return { lote: r.lote, repetido: true };
      await revisarEnlaces(ctx, g.id);
      return { lote: r.lote, repetido: false, grupo: g.id, gasto: r.gasto, total: pesos(p.total), tu_parte: pesos(p.miParte), movimientos: r.movimientos };
    },
  }),

  defineAction({
    id: "finanzas.quitar_gasto_de_amigos",
    descripcion: "Quita un gasto de una cuenta entre amigos con sus movimientos, si los había. No borra nada: se deshace con «deshacer_operacion» y el «lote».",
    permiso: "datos",
    prueba: true,
    sobre: "grupos",
    entrada: z.strictObject({ area, grupo: grupoRef, gasto: id, motivo, ...camposDeEntrada }),
    salida: salidaDeAmigos,
    area: delArea,
    ejemplo: (e) => ({ area: e.area, grupo: "Fin de semana en la playa", gasto: e.registro, motivo: "ejemplo" }),
    async ejecutar(ctx, e) {
      const datos = await leer(ctx.tx, e.area);
      const g = grupoDe(datos, e.grupo);
      const x = gastoDe(g, e.gasto);
      const lote = randomUUID();
      await archivarMovimientos(ctx, datos, movimientosDe(g, x), e.motivo, lote);
      for (const y of x.partes) await archivar(ctx, datos, "grupo_partes", y, e.motivo, lote);
      await archivar(ctx, datos, "grupo_gastos", x, e.motivo, lote);
      await revisarEnlaces(ctx, g.id);
      return { lote, repetido: false, grupo: g.id, gasto: x.id };
    },
  }),

  defineAction({
    id: "finanzas.anotar_pago_de_amigos",
    descripcion:
      "Anota que una persona le pagó a otra de la cuenta entre amigos (sin «monto», lo que le toca en el reparto más corto): baja lo que falta. No es gasto ni ingreso y el patrimonio no cambia. Si el pago es tuyo o a ti y lo anotas, se mueve tu cuenta contra la cuenta del grupo, pero solo hasta lo que esa cuenta llevaba anotado; lo demás se marca sin movimiento. Nadie paga más de lo que debe ni a nadie le pagan más de lo que le deben. Se deshace con «deshacer_operacion» y el «lote».",
    permiso: "datos",
    prueba: true,
    sobre: "grupos",
    confirmar: { monto: async (e, ctx) => { const x = e as EntradaDePago; const datos = await leer(ctx.tx, x.area); const g = grupoDe(datos, x.grupo); return planearPago(datos, g, x, "2000-01-01").movido; } },
    entrada: z.strictObject({
      area,
      grupo: grupoRef,
      de: personaRef.describe("Quién paga."),
      a: personaRef.describe("A quién."),
      monto: monto.optional().describe("Sin él, lo que le toca pagar en el reparto más corto."),
      fecha: fecha.optional(),
      anotar: z.boolean().optional().describe("Si se anota en tus movimientos cuando el pago es tuyo o a ti (lo normal)."),
      cuenta: cuentaRef.optional().describe("La cuenta tuya que se mueve."),
      huella,
      motivo,
      ...camposDeEntrada,
    }),
    salida: salidaDeAmigos,
    area: delArea,
    ejemplo: (e) => ({ area: e.area, grupo: "Fin de semana en la playa", de: "Diego", a: "yo", anotar: false, motivo: "ejemplo" }),
    async ejecutar(ctx, e) {
      const datos = await leer(ctx.tx, e.area);
      const g = grupoDe(datos, e.grupo);
      const p = planearPago(datos, g, e, await hoyDe(ctx.tx));
      const r = await escribirPago(ctx, dosLados, datos, g, e, p);
      if (r.repetido) return { lote: r.lote, repetido: true };
      await revisarEnlaces(ctx, g.id);
      return { lote: r.lote, repetido: false, grupo: g.id, pago: r.pago, monto: pesos(p.cents), movido: pesos(p.movido), movimientos: r.movimientos };
    },
  }),

  defineAction({
    id: "finanzas.quitar_pago_de_amigos",
    descripcion: "Quita un pago anotado entre las personas de una cuenta entre amigos, con su movimiento si lo hubo. Lo que faltaba por pagar vuelve. Se deshace con «deshacer_operacion» y el «lote».",
    permiso: "datos",
    prueba: true,
    sobre: "grupos",
    entrada: z.strictObject({ area, grupo: grupoRef, pago: id, motivo, ...camposDeEntrada }),
    salida: salidaDeAmigos,
    area: delArea,
    ejemplo: (e) => ({ area: e.area, grupo: "Fin de semana en la playa", pago: e.registro, motivo: "ejemplo" }),
    async ejecutar(ctx, e) {
      const datos = await leer(ctx.tx, e.area);
      const g = grupoDe(datos, e.grupo);
      const x = g.pagos.find((y) => y.id === e.pago);
      if (!x) throw new DomainError("no_existe", "ese pago no es de esta cuenta o ya se quitó");
      const lote = randomUUID();
      await archivarMovimientos(ctx, datos, movimientosDe(g, x), e.motivo, lote);
      await archivar(ctx, datos, "grupo_pagos", x, e.motivo, lote);
      await revisarEnlaces(ctx, g.id);
      return { lote, repetido: false, grupo: g.id, pago: x.id };
    },
  }),

  defineAction({
    id: "finanzas.confirmar_aviso_de_amigos",
    descripcion:
      "Confirma un aviso de «ya le pagué» que dejó alguien con el enlace de la cuenta: anota el pago (lo que avisó, sin pasar de lo que de verdad falta) y quita el aviso. Hasta que lo confirmas, ningún saldo cambia. Funciona como «anotar_pago_de_amigos» en lo del movimiento. Se deshace con «deshacer_operacion» y el «lote».",
    permiso: "datos",
    prueba: true,
    sobre: "grupos",
    confirmar: { monto: async (e, ctx) => { const x = e as { area: string; grupo: string; aviso: string; anotar?: boolean; cuenta?: string }; const datos = await leer(ctx.tx, x.area); const g = grupoDe(datos, x.grupo); const a = await avisoDe(ctx, g, x.aviso); try { return planearPago(datos, g, { de: a.de, a: a.a, monto: pesos(a.monto), anotar: x.anotar, cuenta: x.cuenta }, "2000-01-01").movido; } catch { return 0; } } },
    entrada: z.strictObject({ area, grupo: grupoRef, aviso: id, fecha: fecha.optional(), anotar: z.boolean().optional(), cuenta: cuentaRef.optional(), huella, motivo, ...camposDeEntrada }),
    salida: salidaDeAmigos,
    area: delArea,
    ejemplo: (e) => ({ area: e.area, grupo: "Fin de semana en la playa", aviso: e.registro, anotar: false, motivo: "ejemplo" }),
    async ejecutar(ctx, e) {
      const datos = await leer(ctx.tx, e.area);
      const g = grupoDe(datos, e.grupo);
      const a = await avisoDe(ctx, g, e.aviso);
      const hoy = await hoyDe(ctx.tx);
      const debe = Math.max(0, -(g.saldos.get(a.de) ?? 0));
      const leDeben = Math.max(0, g.saldos.get(a.a) ?? 0);
      const falta = Math.min(a.monto, debe, leDeben);
      if (falta <= 0) {
        // no se lanza un error: eso desharía el borrado y el aviso se quedaría para siempre
        await ctx.tx.query("delete from friend_notices where id = $1", [e.aviso]);
        return { lote: randomUUID(), repetido: true, ya_no_hacia_falta: true, grupo: g.id, mensaje: "Ya no faltaba nada de ese pago: el aviso se quitó." };
      }
      const p = planearPago(datos, g, { de: a.de, a: a.a, monto: pesos(falta), fecha: e.fecha, anotar: e.anotar, cuenta: e.cuenta }, hoy);
      const r = await escribirPago(ctx, dosLados, datos, g, e, p);
      if (r.repetido) return { lote: r.lote, repetido: true };
      await ctx.tx.query("delete from friend_notices where id = $1", [e.aviso]);
      await revisarEnlaces(ctx, g.id);
      return { lote: r.lote, repetido: false, grupo: g.id, pago: r.pago, monto: pesos(p.cents), movido: pesos(p.movido), movimientos: r.movimientos };
    },
  }),

  defineAction({
    id: "finanzas.descartar_aviso_de_amigos",
    descripcion: "Descarta un aviso de «ya le pagué» que no se cumplió: no cambia ningún saldo.",
    permiso: "datos",
    prueba: true,
    sobre: "grupos",
    entrada: z.strictObject({ area, grupo: grupoRef, aviso: id, motivo, ...camposDeEntrada }),
    salida: z.object({ aviso: id }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, grupo: "Fin de semana en la playa", aviso: e.registro, motivo: "ejemplo" }),
    async ejecutar(ctx, e) {
      const datos = await leer(ctx.tx, e.area);
      const g = grupoDe(datos, e.grupo);
      await avisoDe(ctx, g, e.aviso);
      await ctx.tx.query("delete from friend_notices where id = $1", [e.aviso]);
      return { aviso: e.aviso };
    },
  }),

  defineAction({
    id: "finanzas.cuadrar_cuenta_de_amigos",
    descripcion:
      "Resuelve lo que la cuenta del grupo lleva y nadie debe (por ejemplo, quedaron a mano pero una cena no estaba en tus movimientos): «sin_contar» lo deja en cero con un renglón de un solo lado que no es gasto ni ingreso; «anotar» anota en tus movimientos los gastos y pagos que dejaste sin anotar, en su fecha (si pagaste tú alguno, manda «cuenta»). Mientras no se resuelva, ese resto no cuenta en el patrimonio. Se deshace con «deshacer_operacion» y el «lote».",
    permiso: "datos",
    prueba: true,
    sobre: "grupos",
    confirmar: { monto: async (e, ctx) => { const x = e as { area: string; grupo: string; como: string }; if (x.como !== "anotar") return 0; const datos = await leer(ctx.tx, x.area); return Math.abs(grupoDe(datos, x.grupo).resto); } },
    entrada: z.strictObject({ area, grupo: grupoRef, como: z.enum(["anotar", "sin_contar"]), cuenta: cuentaRef.optional().describe("Con «anotar»: la cuenta tuya de donde salió (o a donde llegó) el dinero de lo que se anota."), motivo, ...camposDeEntrada }),
    salida: salidaDeAmigos,
    area: delArea,
    ejemplo: (e) => ({ area: e.area, grupo: "Fin de semana en la playa", como: "sin_contar" as const, motivo: "ejemplo" }),
    async ejecutar(ctx, e) {
      const datos = await leer(ctx.tx, e.area);
      const g = grupoDe(datos, e.grupo);
      if (g.resto === 0) return { lote: randomUUID(), repetido: true, grupo: g.id, resto_antes: 0, resto_despues: 0 };
      const hoy = await hoyDe(ctx.tx);
      const lote = randomUUID();
      const cuentaGrupo = datos.cuentas.find((c) => c.id === g.d.cuenta)!;
      if (e.como === "sin_contar") {
        await alta(ctx.tx, datos, "movimientos", movimiento(cuentaGrupo, { fecha: hoy, importe: -g.resto, concepto: `${g.d.nombre}: se cuadró sin contarlo`, clase: "saldo_inicial" }), e.motivo, { lote });
        await revisarEnlaces(ctx, g.id);
        return { lote, repetido: false, grupo: g.id, resto_antes: g.resto, resto_despues: 0 };
      }
      const banco = e.cuenta ? cuentaDe(datos, e.cuenta) : undefined;
      if (banco && (banco.id === g.d.cuenta || banco.d.moneda !== "MXN")) throw new DomainError("invalido", "elige una cuenta tuya en pesos");
      // los gastos que no se anotaron, en su fecha
      for (const x of g.gastos.filter((y) => !y.d.anotado)) {
        if (x.d.pago === g.tu.id && !banco) throw new DomainError("invalido", "pagaste algún gasto sin anotarlo: elige con «cuenta» de dónde salió, o usa «sin_contar»");
        const mez = mezclar(g, x, { anotar: true, ...(banco ? { cuenta: banco.id } : {}) });
        const p = planearGasto(datos, g, mez, hoy, x);
        await escribirGasto(ctx, dosLados, datos, g, { ...mez, motivo: e.motivo, area: e.area }, p, x, lote);
      }
      // los pagos tuyos que no se movieron (o solo en parte): lo que cabe en la cuenta del grupo
      for (const x of g.pagos) {
        const yoPago = x.d.de === g.tu.id;
        if ((!yoPago && x.d.a !== g.tu.id) || (x.d.movido ?? 0) >= x.d.monto) continue;
        if (!banco) throw new DomainError("invalido", "hay pagos tuyos que no se anotaron: elige con «cuenta» a dónde llegó o de dónde salió el dinero, o usa «sin_contar»");
        await archivarMovimientos(ctx, datos, movimientosDe(g, x), e.motivo, lote);
        const saldoV = await saldoAhora(ctx.tx, datos, g.d.cuenta);
        const movido = movibleDePago(saldoV, yoPago, x.d.monto);
        let mov_banco: string | null = null;
        let mov_grupo: string | null = null;
        if (movido > 0) {
          const t = await traspasoEnLote(ctx, datos, { de: yoPago ? banco : cuentaGrupo, a: yoPago ? cuentaGrupo : banco, monto: movido, fecha: x.d.fecha, concepto: yoPago ? `Pago a ${g.personas.find((p) => p.id === x.d.a)!.d.nombre} (${g.d.nombre})` : `${g.personas.find((p) => p.id === x.d.de)!.d.nombre} te pagó (${g.d.nombre})`, motivo: e.motivo, lote });
          mov_banco = t.movimientos.find((m) => m.cuenta === banco.id)!.movimiento;
          mov_grupo = t.movimientos.find((m) => m.cuenta === g.d.cuenta)!.movimiento;
        }
        await applyChange(ctx.tx, { collectionId: datos.colecciones.grupo_pagos!, recordId: x.id, change: { kind: "update", patch: { anotado: true, movido, cuenta_pago: movido > 0 ? banco.id : null, lote, mov_banco, mov_grupo }, version: x.version }, reason: e.motivo, unit: "centavos", batch: lote });
      }
      await revisarEnlaces(ctx, g.id);
      const despues = gruposDelArea(await leer(ctx.tx, e.area)).find((x) => x.id === g.id)!.resto;
      return { lote, repetido: false, grupo: g.id, resto_antes: g.resto, resto_despues: despues };
    },
  }),

  defineAction({
    id: "finanzas.compartir_cuenta_de_amigos",
    descripcion:
      "Crea el enlace para que tus amigos vean la cuenta sin tener cuenta en Nodo. Cualquiera con el enlace ve los nombres y los montos de ESTA cuenta (nada más de ti ni de tus cuentas) y puede avisar «ya le pagué», que tú confirmas. Deja de abrir 30 días después de que queden a mano. Devuelve el enlace una sola vez; un enlace anterior de esta cuenta se apaga.",
    permiso: "datos",
    agentes: false,
    prueba: true,
    sobre: "grupos",
    entrada: z.strictObject({ area, grupo: grupoRef, avisos: z.boolean().optional().describe("Si pueden avisar que ya pagaron (sí por omisión)."), motivo, ...camposDeEntrada }),
    salida: z.object({ grupo: id, token: z.string().describe("Se muestra una sola vez."), direccion: z.string().describe("Ruta de la página pública en este servidor."), prefijo: z.string() }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, grupo: "Fin de semana en la playa", motivo: "ejemplo" }),
    async ejecutar(ctx, e) {
      const datos = await leer(ctx.tx, e.area);
      const g = grupoDe(datos, e.grupo);
      const { rows: n } = await ctx.tx.query("select count(*)::int as n from friend_links where revoked_at is null");
      if (n[0].n >= 20) throw new DomainError("limite", "ya tienes 20 enlaces de cuentas entre amigos: apaga alguno");
      await ctx.tx.query("update friend_links set revoked_at = now() where group_id = $1 and revoked_at is null", [g.id]);
      const t = newFriendLinkToken();
      const ws = (await ctx.tx.query("select workspace_id from areas where id = $1", [e.area])).rows[0].workspace_id as string;
      await ctx.tx.query("insert into friend_links (workspace_id, area_id, owner_id, group_id, token_hash, prefix, notices) values ($1, $2, app.user_id(), $3, $4, $5, $6)", [ws, e.area, g.id, t.hash, t.prefix, e.avisos ?? true]);
      await ctx.tx.query("select app.friend_settle_check($1)", [g.id]);
      // el libro dice que hay un enlace, sin el enlace
      await ctx.tx.query("insert into ledger (workspace_id, area_id, actor_user_id, action, target_type, target_id, after, reason) values ($1, $2, app.user_id(), 'friend_link_create', 'record', $3, $4, $5)", [ws, e.area, g.id, JSON.stringify({ avisos: e.avisos ?? true }), e.motivo]);
      await revisarEnlaces(ctx, g.id);
      return { grupo: g.id, token: t.token, direccion: `/c/${t.token}`, prefijo: t.prefix };
    },
  }),

  defineAction({
    id: "finanzas.cambiar_enlace_de_amigos",
    descripcion: "Apaga el enlace de una cuenta entre amigos (deja de abrir al instante) o cambia si pueden avisar que ya pagaron.",
    permiso: "datos",
    agentes: false,
    prueba: true,
    sobre: "grupos",
    entrada: z.strictObject({ area, grupo: grupoRef, apagar: z.boolean().optional(), avisos: z.boolean().optional(), motivo, ...camposDeEntrada }).refine((e) => e.apagar !== undefined || e.avisos !== undefined, "manda «apagar» o «avisos»"),
    salida: z.object({ grupo: id, activo: z.boolean() }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, grupo: "Fin de semana en la playa", apagar: true, motivo: "ejemplo" }),
    async ejecutar(ctx, e) {
      const datos = await leer(ctx.tx, e.area);
      const g = grupoDe(datos, e.grupo);
      if (e.apagar) {
        const r = await ctx.tx.query("update friend_links set revoked_at = now() where group_id = $1 and revoked_at is null", [g.id]);
        if (r.rowCount === 0) throw new DomainError("no_existe", "esa cuenta no tiene un enlace activo");
        await ctx.tx.query("delete from friend_notices where group_id = $1", [g.id]);
        return { grupo: g.id, activo: false };
      }
      const r = await ctx.tx.query("update friend_links set notices = $2 where group_id = $1 and revoked_at is null", [g.id, e.avisos]);
      if (r.rowCount === 0) throw new DomainError("no_existe", "esa cuenta no tiene un enlace activo");
      if (e.avisos === false) await ctx.tx.query("delete from friend_notices where group_id = $1", [g.id]);
      return { grupo: g.id, activo: true };
    },
  }),

  defineAction({
    id: "finanzas.quitar_cuenta_de_amigos",
    descripcion: "Quita una cuenta entre amigos entera con sus gastos, pagos, movimientos y la cuenta del grupo, y apaga su enlace. No borra nada: se deshace con «deshacer_operacion» y el «lote» (el enlace no vuelve a encenderse).",
    permiso: "datos",
    prueba: true,
    sobre: "grupos",
    entrada: z.strictObject({ area, grupo: grupoRef, motivo, ...camposDeEntrada }),
    salida: salidaDeAmigos,
    area: delArea,
    ejemplo: (e) => ({ area: e.area, grupo: "Fin de semana en la playa", motivo: "ejemplo" }),
    async ejecutar(ctx, e) {
      const datos = await leer(ctx.tx, e.area);
      const g = grupoDe(datos, e.grupo);
      const lote = randomUUID();
      // todo lo que la cuenta del grupo lleva, también los renglones con que se cuadró
      await archivarMovimientos(ctx, datos, [...new Set([...g.gastos.flatMap((x) => movimientosDe(g, x)), ...g.pagos.flatMap((x) => movimientosDe(g, x)), ...datos.movimientos.filter((m) => m.d.cuenta === g.d.cuenta).map((m) => m.id)])], e.motivo, lote);
      for (const x of g.gastos) for (const y of x.partes) await archivar(ctx, datos, "grupo_partes", y, e.motivo, lote);
      for (const x of g.pagos) await archivar(ctx, datos, "grupo_pagos", x, e.motivo, lote);
      for (const x of g.gastos) await archivar(ctx, datos, "grupo_gastos", x, e.motivo, lote);
      for (const x of g.personas) await archivar(ctx, datos, "grupo_personas", x, e.motivo, lote);
      await archivar(ctx, datos, "grupos", { id: g.id, version: g.version }, e.motivo, lote);
      const cuenta = datos.cuentas.find((c) => c.id === g.d.cuenta);
      if (cuenta) await archivar(ctx, datos, "cuentas", cuenta, e.motivo, lote);
      await ctx.tx.query("update friend_links set revoked_at = now() where group_id = $1 and revoked_at is null", [g.id]);
      await ctx.tx.query("delete from friend_notices where group_id = $1", [g.id]);
      return { lote, repetido: false, grupo: g.id };
    },
  }),
];

/** Lo anotado con lo que se corrige: lo que no se manda queda como estaba. */
function mezclar(g: GrupoLeido, x: GrupoLeido["gastos"][number], e: Partial<DatosDeGasto>): DatosDeGasto {
  const nombre = (pid: string) => g.personas.find((p) => p.id === pid)!.d.nombre;
  const division = e.division ?? x.d.division;
  const misma = division === x.d.division;
  const base: DatosDeGasto = {
    concepto: e.concepto ?? x.d.concepto,
    monto: e.monto ?? pesos(x.d.monto),
    fecha: e.fecha ?? x.d.fecha,
    pago: e.pago ?? nombre(x.d.pago),
    division,
    anotar: e.anotar ?? Boolean(x.d.anotado),
    ...(e.cuenta !== undefined ? { cuenta: e.cuenta } : {}),
    ...(e.categoria !== undefined ? { categoria: e.categoria } : x.d.categoria ? { categoria: x.d.categoria } : {}),
  };
  // el reparto anterior vale mientras el gasto se divida igual y no cambie el monto de un «consumo»/«partes» sin que se mande de nuevo
  if (division === "igual") return { ...base, entre: e.entre ?? (misma ? x.partes.map((p) => nombre(p.persona)) : undefined) as string[] };
  if (division === "partes") return { ...base, partes: e.partes ?? (misma ? x.partes.map((p) => ({ persona: nombre(p.persona), partes: p.unidades ?? 1 })) : undefined) as never };
  return { ...base, pedidos: e.pedidos ?? (misma ? x.partes.map((p) => ({ persona: nombre(p.persona), monto: pesos(p.pedido ?? 0) })) : undefined) as never };
}

async function avisoDe(ctx: ActionContext, g: GrupoLeido, aviso: string) {
  const { rows } = await ctx.tx.query("select from_n, to_n, amount from friend_notices where id = $1 and group_id = $2", [aviso, g.id]);
  const r = rows[0];
  const de = r && g.personas.find((p) => p.d.numero === r.from_n);
  const a = r && g.personas.find((p) => p.d.numero === r.to_n);
  if (!r || !de || !a) throw new DomainError("no_existe", "ese aviso no existe o ya se resolvió");
  return { de: de.id, a: a.id, monto: Number(r.amount) };
}
