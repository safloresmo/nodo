import { randomUUID } from "node:crypto";
import { DomainError, normalizeConcept } from "@nodo/core";
import { applyChange } from "@nodo/db";
import { type ActionContext, camposDeDinero, defineAction } from "@nodo/plugin-sdk";
import { z } from "zod";
import { alta, area, centavos, delArea, fecha, huella, id, monto, motivo, movimiento, pesos } from "./comun.ts";
import { type Datos, type Reg, type Cuenta, cuentaDe, hoyDe, leer, requerir, resolver } from "./leer.ts";
import { enPesos } from "./resumen.ts";
import { type TandaLeida, tandasDelArea } from "./tandas-datos.ts";
import { FRECUENCIAS_DE_TANDA, type LugarDeTanda, MAX_LUGARES, ROLES_DE_TANDA, diaCorto, fechasDeTurnos, mensajeDeCobro, pozoDeTanda, primeraFechaValida, vecinoParaCambiar } from "./tandas.ts";

// Las tandas: una persona anota su tanda y Nodo lleva la cuenta. Los nombres son texto que escribe quien la anota: no son cuentas de Nodo y Nodo no
// le escribe a nadie. El dinero va y viene entre las cuentas de la persona y la cuenta de la tanda (clase «préstamo») como traspasos, así que no es
// gasto ni ingreso y el patrimonio no cambia. Cada acción devuelve su `lote`: con él, «deshacer_operacion» la deshace entera.

type DosLados = (
  ctx: ActionContext,
  e: { area: string; de: string; destino: string; monto: string | number; fecha?: string | undefined; concepto?: string | undefined; huella?: string | undefined; motivo: string },
  clase: "traspaso",
) => Promise<{ operacion: string; repetido: boolean; movimientos: { movimiento: string; version: number; cuenta: string; importe: string }[]; saldos: { cuenta: string; nombre: string; saldo: string }[] }>;

const cuentaRef = z.string().trim().min(1).describe("El nombre de la cuenta (sin importar mayúsculas ni acentos) o su id.");
const tandaRef = z.string().trim().min(1).describe("El nombre de la tanda o su id.");
const lugarRef = z.string().trim().min(1).optional().describe("El id del número o el nombre de quien lo tiene. Sin él, tu número (si tienes uno solo).");
const numeroRef = z.number().int().min(1).max(MAX_LUGARES).optional().describe("El número de turno, si el nombre se repite (alguien con dos números).");
const nombreDePersona = z.string().trim().min(1).max(40);

const DINERO_DE_TANDAS = new Set(["aportacion", "pozo", "reunido", "resta", "pagado", "puesto", "cobrado", "pones_en_total", "recibes_en_total", "falta_por_poner", "saldo_con_la_tanda", "monto", "saldo", "entregado_monto"]);
const aPesos = (v: unknown) => enPesos(v, "", DINERO_DE_TANDAS);

function tandaDe(datos: Datos, texto: string, hoy: string): TandaLeida {
  requerir(datos, "tandas");
  const t = resolver(datos.tandas ?? [], texto, (d) => d.nombre, "una tanda");
  return tandasDelArea(datos, hoy).find((x) => x.id === t.id)!;
}

function lugarDe(t: TandaLeida, e: { lugar?: string | undefined; numero?: number | undefined }): LugarDeTanda {
  if (e.numero !== undefined) {
    const l = t.lugares.find((x) => x.numero === e.numero);
    if (!l) throw new DomainError("no_existe", `la tanda «${t.d.nombre}» no tiene el número ${e.numero}: tiene del 1 al ${t.lugares.length}`);
    return l;
  }
  if (e.lugar) {
    const por = t.lugares.find((l) => l.id === e.lugar);
    if (por) return por;
    const buscado = normalizeConcept(e.lugar);
    const hallados = t.lugares.filter((l) => normalizeConcept(l.nombre) === buscado);
    if (hallados.length === 1) return hallados[0]!;
    if (hallados.length > 1) throw new DomainError("invalido", `«${e.lugar}» tiene ${hallados.length} números (${hallados.map((l) => l.numero).join(", ")}): manda «numero»`);
    throw new DomainError("no_existe", `en «${t.d.nombre}» no hay nadie que se llame «${e.lugar}»: ${t.lugares.map((l) => l.nombre).join(", ")}`);
  }
  const mios = t.lugares.filter((l) => l.tuyo);
  if (mios.length === 1) return mios[0]!;
  throw new DomainError("invalido", mios.length === 0 ? "no sé de quién hablas: manda «lugar» o «numero»" : `tienes ${mios.length} números en «${t.d.nombre}»: manda «numero»`);
}

/** La cuenta que se mueve: la que se manda, o la habitual de la tanda; en pesos, como todas las tandas. */
function cuentaDelMovimiento(datos: Datos, t: TandaLeida, cuenta: string | undefined): Reg<Cuenta> {
  const c = cuenta ? cuentaDe(datos, cuenta) : t.d.cuenta_pago ? datos.cuentas.find((x) => x.id === t.d.cuenta_pago) : undefined;
  if (!c) throw new DomainError("invalido", "elige la cuenta del movimiento con «cuenta», o manda «sin_movimiento»: true para marcarlo sin anotar dinero");
  if (c.id === t.d.cuenta) throw new DomainError("invalido", "esa es la cuenta de la tanda: elige una cuenta tuya");
  if (c.d.moneda !== "MXN") throw new DomainError("invalido", `las tandas son en pesos y «${c.d.nombre}» es ${c.d.moneda}`);
  return c;
}

const CAMPOS_DE_MOVIMIENTO = {
  cuenta: cuentaRef.optional().describe("La cuenta tuya que se mueve. Sin ella, la habitual de la tanda."),
  sin_movimiento: z.boolean().optional().describe("true: solo se marca; no se anota ningún movimiento en tus cuentas."),
  fecha: fecha.optional(),
  huella,
  motivo,
  ...camposDeDinero,
};

const salidaDeTanda = z.object({ lote: id.describe("Con este id se deshace entero: «deshacer_operacion» con «lote»."), repetido: z.boolean().describe("true si ya estaba hecho y no se escribió nada.") }).catchall(z.unknown());

/** Un movimiento de dos lados contra la cuenta de la tanda; `entra` es el sentido de tu cuenta. */
async function mover(ctx: ActionContext, dosLados: DosLados, e: { area: string; fecha: string | undefined; huella: string | undefined; motivo: string }, t: TandaLeida, banco: Reg<Cuenta>, cents: number, entra: boolean, concepto: string) {
  return dosLados(ctx, { area: e.area, de: entra ? t.d.cuenta : banco.id, destino: entra ? banco.id : t.d.cuenta, monto: pesos(cents), fecha: e.fecha, concepto, huella: e.huella ? `${e.huella}|m` : undefined, motivo: e.motivo }, "traspaso");
}

/**
 * Un renglón de un solo lado en la cuenta de la tanda, con el lote de la operación (deshacerla lo quita). Es de clase «saldo_inicial»: no es gasto, ingreso ni
 * traspaso, no lo marca «validar» y no lleva categoría. Con él, lo que se marca sin movimiento también cuenta en el saldo de la tanda: quien participa
 * siempre tiene saldo = puesto − cobrado.
 */
async function ladoUnico(ctx: ActionContext, datos: Datos, t: { d: { cuenta: string; nombre: string } }, importe: number, dia: string, texto: string, razon: string, lote: string) {
  const cuenta = datos.cuentas.find((x) => x.id === t.d.cuenta)!;
  await alta(ctx.tx, datos, "movimientos", movimiento(cuenta, { fecha: dia, importe, concepto: `Tanda ${t.d.nombre}: ${texto}`, clase: "saldo_inicial" }), razon, { lote });
}

// ---------------------------------------------------------------- planear (lo que se decide antes de escribir; también sirve para pedir confirmación)

type EntradaDePago = { area: string; tanda: string; lugar?: string | undefined; numero?: number | undefined; turno?: number | undefined; monto?: string | number | undefined; cuenta?: string | undefined; sin_movimiento?: boolean | undefined; fecha?: string | undefined; hoy?: string | undefined };

async function planearPago(ctx: ActionContext, e: EntradaDePago) {
  const datos = await leer(ctx.tx, e.area);
  const hoy = e.hoy ?? (await hoyDe(ctx.tx));
  const t = tandaDe(datos, e.tanda, hoy);
  const lugar = lugarDe(t, e);
  const fila = t.lectura.matriz.find((f) => f.lugar === lugar.id)!;
  const turno = e.turno ?? fila.celdas.find((c) => c.resta > 0)?.turno ?? null;
  if (turno !== null && (turno < 1 || turno > t.lugares.length)) throw new DomainError("invalido", `la tanda tiene turnos del 1 al ${t.lugares.length}`);
  const resta = turno === null ? 0 : fila.celdas[turno - 1]!.resta;
  const cents = resta === 0 ? 0 : e.monto === undefined ? resta : centavos(e.monto);
  if (cents > resta) throw new DomainError("invalido", `a ese turno de ${lugar.nombre} solo le faltan ${pesos(resta)} pesos`);
  // tu dinero se mueve cuando tú pones (participas) o cuando otra persona te da lo suyo (organizas); tu propia parte, si organizas, ya está contigo
  const mueve = resta > 0 && e.sin_movimiento !== true && ((t.d.rol === "participo" && lugar.tuyo) || (t.d.rol === "organizo" && !lugar.tuyo));
  return { datos, hoy, t, lugar, turno, resta, cents, mueve, banco: mueve ? cuentaDelMovimiento(datos, t, e.cuenta) : null };
}

async function planearEntrega(ctx: ActionContext, e: EntradaDePago, rol: "participo" | "organizo") {
  const datos = await leer(ctx.tx, e.area);
  const hoy = e.hoy ?? (await hoyDe(ctx.tx));
  const t = tandaDe(datos, e.tanda, hoy);
  if (t.d.rol !== rol) throw new DomainError("invalido", rol === "participo" ? "«cobrar_tanda» es para una tanda en que participas; si la organizas, usa «entregar_tanda»" : "«entregar_tanda» es para una tanda que organizas; si participas, usa «cobrar_tanda»");
  const lugar = rol === "participo" && e.lugar === undefined && e.numero === undefined ? (t.lugares.filter((l) => l.tuyo && l.entregado === null).sort((a, b) => a.numero - b.numero)[0] ?? lugarDe(t, e)) : rol === "organizo" && e.lugar === undefined && e.numero === undefined ? t.lugares.find((l) => l.numero === t.lectura.turno_actual) : lugarDe(t, e);
  if (!lugar) throw new DomainError("invalido", `«${t.d.nombre}» ya no tiene turnos por entregar`);
  if (rol === "participo" && !lugar.tuyo) throw new DomainError("invalido", "ese número no es tuyo: tú solo cobras los tuyos");
  const pozo = pozoDeTanda(t.d.aportacion, t.lugares.length);
  const reunido = t.pagos.filter((p) => p.turno === lugar.numero).reduce((a, p) => a + p.monto, 0);
  const cents = e.monto !== undefined ? centavos(e.monto) : rol === "participo" ? pozo : reunido;
  if (lugar.entregado === null && cents <= 0) throw new DomainError("invalido", "todavía no hay nada reunido para ese turno: manda «monto» si quieres entregar otra cantidad");
  if (cents > pozo) throw new DomainError("invalido", `lo que se entrega no pasa de ${pesos(pozo)} pesos, el total del turno`);
  // si organizas y el turno es tuyo, lo reunido ya está contigo: no hay nada que mover
  const mueve = lugar.entregado === null && e.sin_movimiento !== true && !(rol === "organizo" && lugar.tuyo);
  return { datos, hoy, t, lugar, cents, mueve, banco: mueve ? cuentaDelMovimiento(datos, t, e.cuenta) : null };
}

// ---------------------------------------------------------------- lectura

function vista(t: TandaLeida, cuentas: Reg<Cuenta>[]) {
  const l = t.lectura;
  const nombre = (cuenta: string | null | undefined) => cuentas.find((c) => c.id === cuenta)?.d.nombre ?? null;
  const fechaDe = (turno: number) => l.turnos.find((x) => x.numero === turno)!.fecha;
  return {
    tanda: t.id,
    version: t.version,
    nombre: t.d.nombre,
    rol: t.d.rol,
    frecuencia: t.d.frecuencia,
    primera_fecha: t.d.primera_fecha,
    organiza: t.d.organiza ?? null,
    cuenta_pago: t.d.cuenta_pago ?? null,
    cuenta_pago_nombre: nombre(t.d.cuenta_pago),
    cuenta_de_la_tanda: t.d.cuenta,
    saldo: t.saldo,
    aportacion: l.aportacion,
    pozo: l.pozo,
    n: l.n,
    terminada: l.terminada,
    turno_actual: l.turno_actual,
    turnos: l.turnos,
    actual: l.actual && { ...l.actual, faltan: l.actual.faltan.map((g) => ({ ...g, ...(g.tuyo ? {} : { mensaje: mensajeDeCobro(g.nombre, g.resta, l.actual!.fecha) }) })) },
    matriz: l.matriz,
    mio: l.mio,
    lugares: [...t.lugares].sort((a, b) => a.numero - b.numero).map((x) => ({ lugar: x.id, nombre: x.nombre, numero: x.numero, tuyo: x.tuyo, entregado: x.entregado, entregado_monto: x.entregado_monto ?? null, entrega_operacion: x.entrega_operacion ?? null })),
    pagos: t.pagos.map((p) => ({ pago: p.id, lugar: p.lugar, turno: p.turno, fecha: p.fecha, dia_del_turno: fechaDe(p.turno), monto: p.monto, lote: p.lote })),
  };
}

export const accionesDeTandas = (dosLados: DosLados) => [
  defineAction({
    id: "finanzas.ver_tandas",
    descripcion:
      "Lee las tandas del área: para cada una, el turno que va, quién ya puso y quién falta (con el mensaje para copiar, que Nodo no manda), la matriz de pagos por número y turno, el orden, lo que has puesto y lo que te toca cobrar. Una tanda es dinero que se aparta y regresa: no es ingreso ni gasto.",
    permiso: "leer",
    entrada: z.strictObject({ area, hoy: fecha.optional().describe("Verlo como si hoy fuera esta fecha.") }),
    salida: z.object({ hoy: z.string(), tandas: z.array(z.record(z.string(), z.unknown())), area_al_dia: z.boolean().describe("false si el área es anterior a las tandas y hay que activarlas con «actualizar_area».") }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area }),
    async ejecutar({ tx }, e) {
      const datos = await leer(tx, e.area);
      const hoy = e.hoy ?? (await hoyDe(tx));
      const alDia = Boolean(datos.colecciones.tandas && datos.colecciones.tanda_lugares && datos.colecciones.tanda_pagos);
      return { hoy, area_al_dia: alDia, tandas: tandasDelArea(datos, hoy).map((t) => aPesos(vista(t, datos.cuentas)) as Record<string, unknown>) };
    },
  }),

  defineAction({
    id: "finanzas.crear_tanda",
    descripcion:
      "Anota una tanda: cada número pone la misma cantidad cada semana, quincena o mes y en cada turno una persona se lleva todo. «participantes» va en el orden de los turnos (alguien puede salir dos veces: dos números); marca con «tuyo» los números tuyos. Con «rol» «participo» te toca poner y cobrar; con «organizo» juntas y entregas. Los nombres son texto: Nodo no les escribe. Crea la cuenta de la tanda, donde se lleva lo que pones y cobras sin contarlo como gasto ni ingreso.",
    permiso: "datos",
    prueba: true,
    entrada: z.strictObject({
      area,
      nombre: nombreDePersona.describe("Cómo se llama la tanda: «Oficina», «Familia»."),
      rol: z.enum(ROLES_DE_TANDA),
      aportacion: monto.describe("Lo que pone cada número en cada turno, en pesos."),
      frecuencia: z.enum(FRECUENCIAS_DE_TANDA),
      primera_fecha: fecha.describe("El día del primer turno. En una quincenal, el 15 o el último día del mes."),
      participantes: z.array(z.strictObject({ nombre: nombreDePersona, tuyo: z.boolean().optional() })).min(2).max(MAX_LUGARES).describe("Un renglón por número, en el orden de los turnos."),
      organiza: nombreDePersona.optional().describe("Si participas: quién la organiza."),
      cuenta_pago: cuentaRef.optional().describe("La cuenta de la que sueles poner (o a la que llega lo que juntas)."),
      nota: z.string().trim().max(500).optional(),
      ya_puesto: z.boolean().optional().describe("Si participas y la tanda ya empezó: true si ya pusiste tus pagos de los turnos que ya pasaron (se marcan sin movimiento). Sin él, quedan pendientes."),
      ya_cobrado: z.boolean().optional().describe("Si participas: true si tu turno ya pasó y ya lo cobraste (se marca sin movimiento)."),
      ya_entregado: z.boolean().optional().describe("Si la organizas y ya empezó: true si los turnos que ya pasaron se pagaron y se entregaron (se marcan sin movimiento)."),
      huella,
      motivo,
      ...camposDeDinero,
    }),
    salida: salidaDeTanda,
    area: delArea,
    ejemplo: (e) => ({ area: e.area, nombre: "Tanda del trabajo", rol: "participo" as const, aportacion: "1000.00", frecuencia: "mensual" as const, primera_fecha: "2027-01-31", participantes: [{ nombre: "Ana" }, { nombre: "Tú", tuyo: true }], motivo: "ejemplo" }),
    async ejecutar(ctx, e) {
      const datos = await leer(ctx.tx, e.area);
      requerir(datos, "tandas");
      if ((datos.tandas ?? []).some((t) => normalizeConcept(t.d.nombre) === normalizeConcept(e.nombre))) throw new DomainError("repetido", `ya tienes una tanda que se llama «${e.nombre}»`);
      const aportacion = centavos(e.aportacion, "aportacion");
      const mala = primeraFechaValida(e.frecuencia, e.primera_fecha);
      if (mala) throw new DomainError("invalido", mala);
      const tuyos = e.participantes.filter((p) => p.tuyo).length;
      if (e.rol === "participo" && tuyos === 0) throw new DomainError("invalido", "si participas, marca con «tuyo» al menos uno de los números");
      const pago = e.cuenta_pago ? cuentaDe(datos, e.cuenta_pago) : null;
      if (pago && pago.d.moneda !== "MXN") throw new DomainError("invalido", "las tandas son en pesos");
      const lote = randomUUID();
      // la cuenta de la tanda: un nombre propio que no choque con otra cuenta
      const nombres = new Set(datos.cuentas.map((c) => normalizeConcept(c.d.nombre)));
      let nombreDeCuenta = `Tanda ${e.nombre}`;
      for (let k = 2; nombres.has(normalizeConcept(nombreDeCuenta)); k++) nombreDeCuenta = `Tanda ${e.nombre} (${k})`;
      const cuenta = await alta(ctx.tx, datos, "cuentas", { nombre: nombreDeCuenta, clase: "prestamo", moneda: "MXN", nota: "Cuenta de la tanda: lo que pones y cobras, sin contar como gasto ni ingreso." }, e.motivo, { lote });
      const t = await alta(ctx.tx, datos, "tandas", { nombre: e.nombre, rol: e.rol, aportacion, frecuencia: e.frecuencia, primera_fecha: e.primera_fecha, cuenta: cuenta.recordId, organiza: e.organiza ?? null, cuenta_pago: pago?.id ?? null, nota: e.nota ?? null }, e.motivo, { huella: e.huella, lote });
      if (t.repeated) throw new DomainError("repetido", "esa tanda ya se anotó con esa huella");
      // una tanda que ya empezó: lo que la persona dice que ya pasó se marca, sin movimiento, en este mismo lote
      const n = e.participantes.length;
      const hoy = await hoyDe(ctx.tx);
      const dias = fechasDeTurnos(e.frecuencia, e.primera_fecha, n);
      const pozo = pozoDeTanda(aportacion, n);
      const pasado = (k: number) => dias[k]! < hoy;
      const entrega = (k: number, tuyo: boolean) => pasado(k) && ((e.rol === "participo" && tuyo && e.ya_cobrado === true) || (e.rol === "organizo" && e.ya_entregado === true));
      const ids: string[] = [];
      for (const [k, p] of e.participantes.entries()) {
        const marcado = entrega(k, p.tuyo === true);
        const l = await alta(ctx.tx, datos, "tanda_lugares", { tanda: t.recordId, nombre: p.nombre, numero: k + 1, tuyo: p.tuyo === true, entregado: marcado ? dias[k]! : null, entregado_monto: marcado ? pozo : null, entrega_operacion: marcado ? lote : null }, e.motivo, { lote });
        ids.push(l.recordId);
      }
      const cuentaDeLaTanda = { d: { cuenta: cuenta.recordId, nombre: e.nombre } };
      const cuentas = { ...datos, cuentas: [...datos.cuentas, { id: cuenta.recordId, version: 1, d: { nombre: nombreDeCuenta, clase: "prestamo", moneda: "MXN" } as never }] };
      let marcados = 0;
      for (const [k, p] of e.participantes.entries()) {
        if (entrega(k, p.tuyo === true) && e.rol === "participo") {
          await ladoUnico(ctx, cuentas, cuentaDeLaTanda, -pozo, dias[k]!, `cobro del turno ${k + 1}, sin movimiento`, e.motivo, lote);
          marcados++;
        }
        for (let j = 0; j < n; j++) {
          const pone = pasado(j) && ((e.rol === "participo" && p.tuyo === true && e.ya_puesto === true) || (e.rol === "organizo" && e.ya_entregado === true));
          if (!pone) continue;
          await alta(ctx.tx, datos, "tanda_pagos", { tanda: t.recordId, lugar: ids[k], turno: j + 1, fecha: dias[j]!, monto: aportacion, lote }, e.motivo, { lote });
          if (e.rol === "participo") await ladoUnico(ctx, cuentas, cuentaDeLaTanda, aportacion, dias[j]!, `pago del turno ${j + 1}, sin movimiento`, e.motivo, lote);
          marcados++;
        }
      }
      return { lote, repetido: false, tanda: t.recordId, cuenta_de_la_tanda: cuenta.recordId, nombre_de_la_cuenta: nombreDeCuenta, turnos: n, pozo: pesos(pozo), marcados };
    },
  }),

  defineAction({
    id: "finanzas.anotar_pago_de_tanda",
    descripcion:
      "Marca que un número puso su parte de un turno de una tanda (sin «lugar», es el tuyo, y sin «turno», el primero que falta). Si participas y pones tú, o si organizas y otra persona te da su parte, anota el movimiento en la cuenta elegida contra la cuenta de la tanda: no es gasto ni ingreso. Con «sin_movimiento» solo marca. Repetirlo no duplica nada. Se deshace con «deshacer_operacion» y el «lote».",
    permiso: "datos",
    prueba: true,
    confirmar: { monto: async (e, ctx) => { const p = await planearPago(ctx, e); return p.mueve ? p.cents : 0; } },
    sobre: "tandas",
    entrada: z.strictObject({ area, tanda: tandaRef, lugar: lugarRef, numero: numeroRef, turno: z.number().int().min(1).max(MAX_LUGARES).optional().describe("El turno que se paga. Sin él, el primero que le falta a ese número."), monto: monto.optional().describe("Sin él, lo que falta de ese turno. Menos es un pago incompleto: se ve quién falta."), ...CAMPOS_DE_MOVIMIENTO }),
    salida: salidaDeTanda,
    area: delArea,
    ejemplo: (e) => ({ area: e.area, tanda: "Oficina", sin_movimiento: true, motivo: "ejemplo" }),
    async ejecutar(ctx, e) {
      const p = await planearPago(ctx, e);
      const dia = e.fecha ?? p.hoy;
      if (p.turno === null || p.resta === 0) return { lote: randomUUID(), repetido: true, tanda: p.t.id, lugar: p.lugar.id, turno: p.turno, monto: "0.00", movimientos: [], saldos: [] };
      let lote: string;
      let movimientos: { movimiento: string; version: number; cuenta: string; importe: string }[] = [];
      let saldos: { cuenta: string; nombre: string; saldo: string }[] = [];
      const datos = p.datos;
      const dato = { tanda: p.t.id, lugar: p.lugar.id, turno: p.turno, fecha: dia, monto: p.cents };
      if (p.banco) {
        const concepto = `Tanda ${p.t.d.nombre}, turno ${p.turno}${p.lugar.tuyo ? "" : `: ${p.lugar.nombre}`}`;
        const m = await mover(ctx, dosLados, { area: e.area, fecha: dia, huella: e.huella, motivo: e.motivo }, p.t, p.banco, p.cents, p.t.d.rol === "organizo", concepto);
        if (m.repetido) return { lote: m.operacion, repetido: true, tanda: p.t.id, lugar: p.lugar.id, turno: p.turno, monto: pesos(p.cents), movimientos: [], saldos: m.saldos };
        lote = m.operacion;
        movimientos = m.movimientos;
        saldos = m.saldos;
      } else {
        lote = randomUUID();
        // lo que pones tú sin anotar movimiento ya salió antes o no lo llevas en Nodo: la cuenta de la tanda lo registra igual
        if (p.t.d.rol === "participo" && p.lugar.tuyo) await ladoUnico(ctx, datos, p.t, p.cents, dia, `pago del turno ${p.turno}, sin movimiento`, e.motivo, lote);
      }
      const hecho = await alta(ctx.tx, datos, "tanda_pagos", { ...dato, lote }, e.motivo, { huella: p.banco ? undefined : e.huella, lote });
      if (hecho.repeated) return { lote, repetido: true, tanda: p.t.id, lugar: p.lugar.id, turno: p.turno, monto: pesos(p.cents), movimientos: [], saldos: [] };
      return { lote, repetido: false, tanda: p.t.id, lugar: p.lugar.id, turno: p.turno, pago: hecho.recordId, monto: pesos(p.cents), completo: p.cents === p.resta, movimientos, saldos };
    },
  }),

  defineAction({
    id: "finanzas.cobrar_tanda",
    descripcion:
      "Anota que cobraste tu turno de una tanda en la que participas: lo que recibes (sin «monto», el total del turno) entra a la cuenta elegida contra la cuenta de la tanda. No es ingreso ni sueldo: lo que falta por poner después queda como deuda con la tanda. Con «sin_movimiento» solo marca. Se deshace con «deshacer_operacion» y el «lote».",
    permiso: "datos",
    prueba: true,
    confirmar: { monto: async (e, ctx) => { const p = await planearEntrega(ctx, e, "participo"); return p.mueve ? p.cents : 0; } },
    sobre: "tandas",
    entrada: z.strictObject({ area, tanda: tandaRef, lugar: lugarRef, numero: numeroRef, monto: monto.optional().describe("Lo que recibiste. Sin él, el total del turno."), ...CAMPOS_DE_MOVIMIENTO }),
    salida: salidaDeTanda,
    area: delArea,
    ejemplo: (e) => ({ area: e.area, tanda: "Oficina", sin_movimiento: true, motivo: "ejemplo" }),
    async ejecutar(ctx, e) {
      const p = await planearEntrega(ctx, e, "participo");
      if (p.lugar.entregado !== null) return { lote: p.lugar.entrega_operacion ?? randomUUID(), repetido: true, tanda: p.t.id, lugar: p.lugar.id, monto: pesos(p.lugar.entregado_monto ?? p.cents), movimientos: [], saldos: [] };
      return entregar(ctx, dosLados, e, p, true);
    },
  }),

  defineAction({
    id: "finanzas.entregar_tanda",
    descripcion:
      "Anota que entregaste el turno de una tanda que organizas (sin «lugar», el que va): lo reunido (o el «monto» que mandes) sale de la cuenta elegida contra la cuenta de la tanda, sin ser gasto. Si el turno es tuyo, ya está contigo y solo se marca. Con «sin_movimiento» solo marca. Se deshace con «deshacer_operacion» y el «lote».",
    permiso: "datos",
    prueba: true,
    confirmar: { monto: async (e, ctx) => { const p = await planearEntrega(ctx, e, "organizo"); return p.mueve ? p.cents : 0; } },
    sobre: "tandas",
    entrada: z.strictObject({ area, tanda: tandaRef, lugar: lugarRef, numero: numeroRef, monto: monto.optional().describe("Lo que entregas. Sin él, lo reunido de ese turno."), ...CAMPOS_DE_MOVIMIENTO }),
    salida: salidaDeTanda,
    area: delArea,
    ejemplo: (e) => ({ area: e.area, tanda: "Familia", sin_movimiento: true, motivo: "ejemplo" }),
    async ejecutar(ctx, e) {
      const p = await planearEntrega(ctx, e, "organizo");
      if (p.lugar.entregado !== null) return { lote: p.lugar.entrega_operacion ?? randomUUID(), repetido: true, tanda: p.t.id, lugar: p.lugar.id, monto: pesos(p.lugar.entregado_monto ?? p.cents), movimientos: [], saldos: [] };
      return entregar(ctx, dosLados, e, p, false);
    },
  }),

  defineAction({
    id: "finanzas.cambiar_orden_de_tanda",
    prueba: true,
    descripcion: "Sube o baja un número de una tanda: cambia de turno con el vecino. Solo entre turnos que aún no se entregan; los pagos ya anotados siguen a su número. Se deshace con «deshacer_operacion» y el «lote».",
    permiso: "datos",
    sobre: "tandas",
    entrada: z.strictObject({ area, tanda: tandaRef, lugar: lugarRef, numero: numeroRef, direccion: z.enum(["subir", "bajar"]), motivo, ...camposDeDinero }),
    salida: salidaDeTanda,
    area: delArea,
    ejemplo: (e) => ({ area: e.area, tanda: "Familia", numero: 6, direccion: "bajar" as const, motivo: "ejemplo" }),
    async ejecutar(ctx, e) {
      const datos = await leer(ctx.tx, e.area);
      const hoy = await hoyDe(ctx.tx);
      const t = tandaDe(datos, e.tanda, hoy);
      const lugar = lugarDe(t, e);
      // lo que ya se recibió (por entrega, o por pasar su día si solo participas) no se mueve
      const fijos = t.lugares.map((l) => ({ ...l, entregado: t.lectura.turnos.find((x) => x.numero === l.numero)!.estado === "recibio" ? "si" : null }));
      const par = vecinoParaCambiar(fijos, lugar.id, e.direccion);
      if (!par) throw new DomainError("invalido", "ese turno no se puede mover así: ya se entregó, o el vecino ya se entregó, o no hay vecino en esa dirección");
      const lote = randomUUID();
      const a = datos.tanda_lugares!.find((l) => l.id === par.a)!;
      const b = datos.tanda_lugares!.find((l) => l.id === par.b)!;
      const coleccion = datos.colecciones.tanda_lugares!;
      await applyChange(ctx.tx, { collectionId: coleccion, recordId: a.id, change: { kind: "update", patch: { numero: b.d.numero }, version: a.version }, reason: e.motivo, batch: lote });
      await applyChange(ctx.tx, { collectionId: coleccion, recordId: b.id, change: { kind: "update", patch: { numero: a.d.numero }, version: b.version }, reason: e.motivo, batch: lote });
      return { lote, repetido: false, tanda: t.id, intercambiados: [{ lugar: a.id, nombre: a.d.nombre, numero: b.d.numero }, { lugar: b.id, nombre: b.d.nombre, numero: a.d.numero }] };
    },
  }),

  defineAction({
    id: "finanzas.cambiar_tanda",
    prueba: true,
    descripcion:
      "Cambia el nombre, quien la organiza, la cuenta habitual o los nombres de los participantes de una tanda. La aportación, la frecuencia y el primer día solo cambian mientras nadie haya pagado ni se haya entregado nada. Para añadir o quitar números, anota otra tanda.",
    permiso: "datos",
    sobre: "tandas",
    entrada: z.strictObject({
      area,
      tanda: tandaRef,
      nombre: nombreDePersona.optional(),
      organiza: nombreDePersona.nullable().optional(),
      cuenta_pago: cuentaRef.nullable().optional(),
      aportacion: monto.optional(),
      frecuencia: z.enum(FRECUENCIAS_DE_TANDA).optional(),
      primera_fecha: fecha.optional(),
      nombres: z.array(z.strictObject({ lugar: id, nombre: nombreDePersona })).max(MAX_LUGARES).optional().describe("Los nombres que cambian: el id del número y el nombre nuevo."),
      motivo,
      ...camposDeDinero,
    }),
    salida: salidaDeTanda,
    area: delArea,
    ejemplo: (e) => ({ area: e.area, tanda: "Oficina", organiza: "Rosa", motivo: "ejemplo" }),
    async ejecutar(ctx, e) {
      const datos = await leer(ctx.tx, e.area);
      const t = tandaDe(datos, e.tanda, await hoyDe(ctx.tx));
      const patch: Record<string, unknown> = {};
      if (e.nombre !== undefined && e.nombre !== t.d.nombre) {
        if ((datos.tandas ?? []).some((x) => x.id !== t.id && normalizeConcept(x.d.nombre) === normalizeConcept(e.nombre!))) throw new DomainError("repetido", `ya tienes una tanda que se llama «${e.nombre}»`);
        patch.nombre = e.nombre;
      }
      if (e.organiza !== undefined) patch.organiza = e.organiza;
      if (e.cuenta_pago !== undefined) {
        const c = e.cuenta_pago === null ? null : cuentaDe(datos, e.cuenta_pago);
        if (c && c.d.moneda !== "MXN") throw new DomainError("invalido", "las tandas son en pesos");
        patch.cuenta_pago = c?.id ?? null;
      }
      const intocada = t.pagos.length === 0 && t.lugares.every((l) => l.entregado === null);
      if (e.aportacion !== undefined || e.frecuencia !== undefined || e.primera_fecha !== undefined) {
        if (!intocada) throw new DomainError("invalido", "ya hay pagos o entregas anotados: la aportación, la frecuencia y el primer día ya no cambian");
        const frecuencia = e.frecuencia ?? t.d.frecuencia;
        const primera = e.primera_fecha ?? t.d.primera_fecha;
        const mala = primeraFechaValida(frecuencia, primera);
        if (mala) throw new DomainError("invalido", mala);
        if (e.aportacion !== undefined) patch.aportacion = centavos(e.aportacion, "aportacion");
        patch.frecuencia = frecuencia;
        patch.primera_fecha = primera;
      }
      const lote = randomUUID();
      if (Object.keys(patch).length) await applyChange(ctx.tx, { collectionId: datos.colecciones.tandas!, recordId: t.id, change: { kind: "update", patch, version: t.version }, reason: e.motivo, unit: "centavos", batch: lote });
      for (const n of e.nombres ?? []) {
        const l = datos.tanda_lugares!.find((x) => x.id === n.lugar && x.d.tanda === t.id);
        if (!l) throw new DomainError("no_existe", "ese número no es de esta tanda");
        if (l.d.nombre !== n.nombre) await applyChange(ctx.tx, { collectionId: datos.colecciones.tanda_lugares!, recordId: l.id, change: { kind: "update", patch: { nombre: n.nombre }, version: l.version }, reason: e.motivo, batch: lote });
      }
      return { lote, repetido: false, tanda: t.id, cambios: Object.keys(patch) };
    },
  }),

  defineAction({
    id: "finanzas.quitar_tanda",
    prueba: true,
    descripcion: "Quita una tanda anotada por error. Solo si no mueve dinero: si ya tiene movimientos en tus cuentas, deshazlos antes. No borra nada: se archiva y se deshace con «deshacer_operacion» y el «lote».",
    permiso: "datos",
    sobre: "tandas",
    entrada: z.strictObject({ area, tanda: tandaRef, motivo, ...camposDeDinero }),
    salida: salidaDeTanda,
    area: delArea,
    ejemplo: (e) => ({ area: e.area, tanda: "Oficina", motivo: "ejemplo" }),
    async ejecutar(ctx, e) {
      const datos = await leer(ctx.tx, e.area);
      const t = tandaDe(datos, e.tanda, await hoyDe(ctx.tx));
      const propios = datos.movimientos.filter((m) => m.d.cuenta === t.d.cuenta);
      if (propios.some((m) => m.d.operacion)) throw new DomainError("invalido", "esa tanda ya movió dinero en tus cuentas: deshaz esos movimientos antes de quitarla");
      const lote = randomUUID();
      for (const m of propios) await applyChange(ctx.tx, { collectionId: datos.colecciones.movimientos!, recordId: m.id, change: { kind: "archive", version: m.version }, reason: e.motivo, batch: lote });
      const archivar = (coleccion: string, r: { id: string; version: number }) => applyChange(ctx.tx, { collectionId: coleccion, recordId: r.id, change: { kind: "archive", version: r.version }, reason: e.motivo, batch: lote });
      for (const p of (datos.tanda_pagos ?? []).filter((x) => x.d.tanda === t.id)) await archivar(datos.colecciones.tanda_pagos!, p);
      for (const l of (datos.tanda_lugares ?? []).filter((x) => x.d.tanda === t.id)) await archivar(datos.colecciones.tanda_lugares!, l);
      await archivar(datos.colecciones.tandas!, t);
      const cuenta = datos.cuentas.find((c) => c.id === t.d.cuenta);
      if (cuenta) await archivar(datos.colecciones.cuentas!, cuenta);
      return { lote, repetido: false, tanda: t.id };
    },
  }),
];

/** Cobrar o entregar: el movimiento (si lo hay) y la marca del número, en un solo lote. */
async function entregar(ctx: ActionContext, dosLados: DosLados, e: EntradaDePago & { huella?: string | undefined; motivo: string }, p: Awaited<ReturnType<typeof planearEntrega>>, cobras: boolean) {
  const dia = e.fecha ?? p.hoy;
  let lote: string;
  let movimientos: { movimiento: string; version: number; cuenta: string; importe: string }[] = [];
  let saldos: { cuenta: string; nombre: string; saldo: string }[] = [];
  if (p.banco) {
    const concepto = cobras ? `Tanda ${p.t.d.nombre}, cobro del turno ${p.lugar.numero}` : `Tanda ${p.t.d.nombre}, entrega del turno ${p.lugar.numero} a ${p.lugar.nombre}`;
    const m = await mover(ctx, dosLados, { area: e.area, fecha: dia, huella: e.huella, motivo: e.motivo }, p.t, p.banco, p.cents, cobras, concepto);
    if (m.repetido) return { lote: m.operacion, repetido: true, tanda: p.t.id, lugar: p.lugar.id, monto: pesos(p.cents), movimientos: [], saldos: m.saldos };
    lote = m.operacion;
    movimientos = m.movimientos;
    saldos = m.saldos;
  } else {
    lote = randomUUID();
    if (cobras) await ladoUnico(ctx, p.datos, p.t, -p.cents, dia, `cobro del turno ${p.lugar.numero}, sin movimiento`, e.motivo, lote);
  }
  if (!cobras) {
    // quien organiza solo lleva en la cuenta de la tanda lo que de verdad pasó por sus cuentas: nunca queda un saldo a favor que no existe, y al entregar el último turno queda en cero
    const mios = p.t.lugares.filter((x) => x.tuyo);
    const propio = Math.max(0, p.t.pagos.filter((x) => mios.some((y) => y.id === x.lugar)).reduce((a, x) => a + x.monto, 0) - mios.reduce((a, x) => a + (x.id === p.lugar.id ? p.cents : x.entregado !== null ? (x.entregado_monto ?? 0) : 0), 0));
    const anotado = p.t.saldo + (p.banco ? p.cents : 0);
    // si lo entregas en efectivo, lo que otros te dieron para este turno y sigue en tu cuenta ya es tuyo: se deja de apartar. Tras cobrar tu turno, ese saldo es deuda tuya y no se toca
    const deOtros = p.t.pagos.filter((x) => x.turno === p.lugar.numero && !mios.some((y) => y.id === x.lugar) && p.datos.movimientos.some((m) => x.lote !== null && m.d.operacion === x.lote)).reduce((a, x) => a + x.monto, 0);
    const liberado = p.banco || p.lugar.tuyo || mios.some((x) => x.entregado !== null) ? 0 : Math.min(deOtros, Math.max(0, -p.t.saldo));
    const nuevo = anotado + liberado;
    const ultimo = p.t.lugares.every((x) => x.entregado !== null || x.id === p.lugar.id);
    const meta = ultimo ? 0 : Math.min(nuevo, propio);
    if (meta !== anotado) await ladoUnico(ctx, p.datos, p.t, meta - anotado, dia, "se cuadró la cuenta", e.motivo, lote);
  }
  const l = p.datos.tanda_lugares!.find((x) => x.id === p.lugar.id)!;
  await applyChange(ctx.tx, { collectionId: p.datos.colecciones.tanda_lugares!, recordId: l.id, change: { kind: "update", patch: { entregado: dia, entregado_monto: p.cents, entrega_operacion: lote }, version: l.version }, reason: e.motivo, unit: "centavos", batch: lote });
  const siguiente = p.t.lugares.filter((x) => x.entregado === null && x.id !== p.lugar.id).sort((a, b) => a.numero - b.numero)[0];
  return { lote, repetido: false, tanda: p.t.id, lugar: p.lugar.id, nombre: p.lugar.nombre, turno: p.lugar.numero, dia_del_turno: diaCorto(dia), monto: pesos(p.cents), siguiente_turno: siguiente?.numero ?? null, movimientos, saldos };
}
