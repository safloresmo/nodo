import { randomUUID } from "node:crypto";
import { type Summaries, bloquesDelPedido, coleccionesDelTablero, comprobarRespuesta, computeBlock, mismoTablero, pedidoDeCalendario, presupuestoDeLectura, type Source, ventanaDelPedido } from "@nodo/blocks";
import { DomainError, type Schema, pesosToCents } from "@nodo/core";
import { applyChange, cargarTableros, createArea, createCollection, createDashboard, puestoPorElModulo, undo, undoBatch, updateCollection, updateDashboard } from "@nodo/db";
import { type ActionContext, type ActionDef, automatico, camposDeDinero, defineAction, seedModule } from "@nodo/plugin-sdk";
import { z } from "zod";
import { cargoVigente, diaPorFijar, fechaDePago, fechasDeCuotas, repartirCuotas, siguienteFecha } from "./calculos.ts";
import { alta, area, centavos, movimiento, centavosOCero, delArea, fecha, huella, id, monto, motivo, pesos, saldoAhora } from "./comun.ts";
import { colecciones as definicionDeColecciones } from "./esquema.ts";
import { accionesDeCorreccion } from "./correcciones.ts";
import { importarDeYo } from "./importar.ts";
import { accionesDePlaneacion } from "./planeacion-acciones.ts";
import { accionesDeCierre } from "./cierre-de-mes.ts";
import { accionesDeMovimientos } from "./movimientos-acciones.ts";
import { accionesDeRendimientos } from "./rendimientos-acciones.ts";
import { accionesDeRetiro } from "./retiro-acciones.ts";
import { accionesDeAmigos } from "./amigos-acciones.ts";
import { accionesDeTandas } from "./tandas-acciones.ts";
import { accionesDeSemanas } from "./semanas-acciones.ts";
import { type Cuenta, type Datos, type Reg, categoriaDe, cuentaDe, hoyDe, leer, metaDe } from "./leer.ts";
import { calcularResumen, enPesos, paraBloques } from "./resumen.ts";
import { saldoPorDia } from "./saldo-por-dia.ts";
import { accionesDePlan } from "./plan-acciones.ts";
import { BLOQUES_ANTERIORES, BLOQUES_CON_GRAFICAS_ANTERIORES, MARCAS, conLibre, conRendimientos, deudasAnterior, finanzasAhora, finanzasAnterior, finanzasAnteriorAlReparto, finanzasSinRendimientos, ingresosAnterior, ingresosAnteriorAlReparto, inversionesAnterior, inversionesAntiguas, inversionesUnidoAnterior, retiroAnterior, tableroDeRendimientos, tableroFinanzas, proyeccionesAnteriores } from "./tableros.ts";
import { conceptosParecidos, validarFinanzas } from "./validar.ts";
import { cuentaPorNombreDeTarjeta, leerAvisoDeTelefono, tarjetaDeNota } from "./aviso-telefono.ts";

// Las acciones de Finanzas. Cada una escribe por la puerta de siempre (applyChange): motivo, versión y libro.
// Los montos llegan y salen en pesos; adentro todo es centavos enteros. Las reglas que no pueden fallar
// (saldos, operaciones de dos lados) las impone la base; aquí solo se arma la operación y se explica el error.

export const base = { id: "finanzas", version: 4, colecciones: definicionDeColecciones, tableros: tableroFinanzas };

const concepto = z.string().trim().min(1).max(200);
const cuentaRef = z.string().trim().min(1).describe("El nombre de la cuenta (sin importar mayúsculas ni acentos) o su id.");
const categoriaRef = z.string().trim().min(1).describe("El nombre o la clave de la categoría, o su id.");

/** El día que se fija en el cargo la primera vez que se registra, si un mes corto lo recortaría. */
const fijo = (actual: string, dia: number | null | undefined, frecuencia: string): { dia?: number } => {
  const d = diaPorFijar(actual, dia, frecuencia);
  return d === null ? {} : { dia: d };
};

const saldoDeCuenta = async (ctx: ActionContext, datos: Datos, c: Reg<Cuenta>) => ({ cuenta: c.id, nombre: c.d.nombre, saldo: pesos(await saldoAhora(ctx.tx, datos, c.id)) });

/** Lo que se leyó al pedir confirmación: si el saldo cambia entre las dos llamadas, el código ya no vale. */
const saldosDe = (cuentas: (e: any) => string[]) => async (ctx: ActionContext, e: any) => {
  const datos = await leer(ctx.tx, e.area);
  return Object.fromEntries(await Promise.all(cuentas(e).map(async (t) => { const c = cuentaDe(datos, t); return [c.id, await saldoAhora(ctx.tx, datos, c.id)]; })));
};

const salidaSaldo = z.object({ cuenta: id, nombre: z.string(), saldo: z.string().describe("En pesos, con centavos.") });
const salidaOperacion = z.object({
  operacion: id.describe("Con este id se deshace entera: «deshacer_operacion»."),
  repetido: z.boolean().describe("true si la huella ya estaba y no se escribió nada."),
  movimientos: z.array(z.object({ movimiento: id, version: z.number().int(), cuenta: id, importe: z.string() })),
  saldos: z.array(salidaSaldo),
  prueba: z.literal(true).optional().describe("Presente cuando fue un ensayo: nada se guardó."),
});

type Entrada2 = { area: string; de: string; monto: string | number; monto_destino?: string | number | undefined; fecha?: string | undefined; concepto?: string | undefined; categoria?: string | undefined; huella?: string | undefined; motivo: string };

/** Traspaso o pago de tarjeta: dos movimientos con el mismo `operacion` y el mismo lote. La base exige al confirmar que sumen cero. */
async function dosLados(ctx: ActionContext, e: Entrada2 & { destino: string }, clase: "traspaso" | "pago_tarjeta") {
  const datos = await leer(ctx.tx, e.area);
  const de = cuentaDe(datos, e.de);
  const a = cuentaDe(datos, e.destino);
  if (de.id === a.id) throw new DomainError("invalido", "la cuenta de origen y la de destino son la misma");
  if (clase === "pago_tarjeta" && !["credito", "prestamo"].includes(a.d.clase)) throw new DomainError("invalido", `«${a.d.nombre}» no es una tarjeta ni un préstamo: para mover dinero entre tus cuentas usa «registrar_traspaso»`);
  const sale = centavos(e.monto);
  let entra = sale;
  let tipoCambio: number | null = null;
  if (de.d.moneda !== a.d.moneda) {
    if (e.monto_destino === undefined) throw new DomainError("invalido", `«${de.d.nombre}» es ${de.d.moneda} y «${a.d.nombre}» es ${a.d.moneda}: manda «monto_destino», lo que de verdad llegó, en ${a.d.moneda}`);
    entra = centavos(e.monto_destino, "monto_destino");
    tipoCambio = de.d.moneda === "MXN" ? sale / entra : entra / sale;
  } else if (e.monto_destino !== undefined) {
    throw new DomainError("invalido", "«monto_destino» solo va entre cuentas de monedas distintas");
  }
  const dia = e.fecha ?? (await hoyDe(ctx.tx));
  const operacion = randomUUID();
  const nombre = clase === "traspaso" ? "Traspaso" : "Pago de tarjeta";
  const lado = (c: Reg<Cuenta>, importe: number, texto: string) => movimiento(c, { fecha: dia, importe, concepto: e.concepto ?? texto, clase, operacion, tipo_cambio: tipoCambio, categoria: null });
  const uno = await alta(ctx.tx, datos, "movimientos", lado(de, -sale, `${nombre} a ${a.d.nombre}`), e.motivo, { huella: e.huella, lote: operacion });
  if (uno.repeated) {
    const op = uno.record.data.operacion as string;
    return { operacion: op, repetido: true, movimientos: [], saldos: [await saldoDeCuenta(ctx, datos, de), await saldoDeCuenta(ctx, datos, a)] };
  }
  const dos = await alta(ctx.tx, datos, "movimientos", lado(a, entra, `${nombre} de ${de.d.nombre}`), e.motivo, { huella: e.huella ? `${e.huella}|2` : undefined, lote: operacion });
  return {
    operacion,
    repetido: false,
    movimientos: [
      { movimiento: uno.recordId, version: uno.record.version, cuenta: de.id, importe: pesos(-sale) },
      { movimiento: dos.recordId, version: dos.record.version, cuenta: a.id, importe: pesos(entra) },
    ],
    saldos: [await saldoDeCuenta(ctx, datos, de), await saldoDeCuenta(ctx, datos, a)],
  };
}

const camposDe2 = { area, de: cuentaRef.describe("La cuenta de donde sale el dinero."), monto, monto_destino: monto.optional().describe("Solo entre monedas distintas: lo que llegó, en la moneda de la cuenta destino."), fecha: fecha.optional(), concepto: concepto.optional(), huella, motivo, ...camposDeDinero };

/**
 * Los tableros con gráficas. El de siempre se reemplaza si sigue como se sembró (mismos bloques, sin tocar); si lo editaron,
 * queda el suyo y el nuevo se añade aparte. Los demás se añaden si faltan. Lo que ya está no se vuelve a tocar.
 * «Inversiones» junta lo que antes eran tres tableros: «Rendimientos» y «Retiro», si nadie los editó, se archivan; editados, se dejan.
 */
async function ponerAlDiaLosTableros(tx: ActionContext["tx"], areaId: string, motivo: string, automatico = false): Promise<{ cambiados: string[]; archivados: string[]; editados: string[] }> {
  const colecciones = (await tx.query("select key, id from collections where area_id = $1 and owner_module = $2 and not archived", [areaId, base.id])).rows;
  const porClave = Object.fromEntries(colecciones.map((c) => [c.key as string, c.id as string]));
  const nuevos = base.tableros(porClave);
  const { filas, historia } = await cargarTableros(tx, areaId, automatico);
  const rows = filas as (typeof filas[number] & { definition: never })[];
  const ids = (def: { bloques?: { id: string }[] }) => (def.bloques ?? []).map((b) => b.id);
  const anterior = finanzasAnterior(porClave);
  // sin editar: los bloques de alguna de las versiones de antes, o la de ahora (mismoTablero: lo guardado por «cambiar_tablero» trae los valores por omisión puestos)
  const sinEditar = (def: { bloques?: { id: string }[] }, vigente: unknown) => [BLOQUES_ANTERIORES, BLOQUES_CON_GRAFICAS_ANTERIORES].some((f) => JSON.stringify(ids(def)) === JSON.stringify(f)) || mismoTablero(def, vigente);
  const cambiados: string[] = [];
  for (const nuevo of nuevos) {
    // «Ingresos» cambió de agrupación sin cambiar de bloques; «Inversiones» juntó rendimientos y retiro: el de siempre, sin editar, se reemplaza
    const viejos = ({ Ingresos: () => [ingresosAnterior(porClave), ingresosAnteriorAlReparto(porClave)], Deudas: () => [deudasAnterior()], Proyecciones: () => proyeccionesAnteriores(), Inversiones: () => [inversionesAnterior(porClave), ...inversionesAntiguas(porClave), inversionesUnidoAnterior(porClave)] } as Record<string, (() => unknown[]) | undefined>)[nuevo.nombre]?.() ?? [];
    const sinTocar = rows.find((t) => t.visible && t.name === nuevo.nombre && (viejos.some((v) => mismoTablero(t.definition, v)) || (puestoPorElModulo(t) && !mismoTablero(t.definition, nuevo.definicion))));
    if (sinTocar) {
      await updateDashboard(tx, { dashboardId: sinTocar.id, version: sinTocar.version, reason: motivo, definition: nuevo.definicion, deFabrica: true });
      cambiados.push(nuevo.nombre);
      continue;
    }
    if (rows.some((t) => ids(t.definition).includes(MARCAS[nuevo.nombre]!))) continue;
    const intacto = nuevo.nombre === "Finanzas" ? rows.find((t) => t.name === "Finanzas" && sinEditar(t.definition, anterior)) : undefined;
    if (intacto) {
      await updateDashboard(tx, { dashboardId: intacto.id, version: intacto.version, reason: motivo, definition: nuevo.definicion, deFabrica: true });
      cambiados.push(nuevo.nombre);
      continue;
    }
    // automática: lo editado no se copia aparte y lo que la persona archivó o renombró no vuelve
    if (automatico && (rows.some((t) => t.name === nuevo.nombre) || (historia.get(nuevo.nombre)?.size ?? 0) > 0)) continue;
    const nombre = rows.some((t) => t.name === nuevo.nombre) ? `${nuevo.nombre} ${{ Finanzas: "con patrimonio", Inversiones: "con rendimientos y retiro" }[nuevo.nombre] ?? "con gráficas"}` : nuevo.nombre;
    await createDashboard(tx, { areaId, name: nombre, definition: nuevo.definicion, reason: motivo });
    cambiados.push(nombre);
  }
  // el tablero con patrimonio de antes (sin rendimientos, con ellos completos o con «Disponible» en vez de «Libre después de deudas»), si nadie lo editó, pasa al de ahora
  const yaTocado = cambiados.some((n) => n === "Finanzas" || n === "Finanzas con patrimonio");
  if (!yaTocado) {
    const completos = conRendimientos(finanzasSinRendimientos(porClave), porClave);
    const previas = [finanzasSinRendimientos(porClave), completos, conLibre(completos), finanzasAnteriorAlReparto(porClave)];
    const sinTocar = rows.find((t) => t.name === "Finanzas" && previas.some((p) => mismoTablero(t.definition, p)));
    if (sinTocar) {
      await updateDashboard(tx, { dashboardId: sinTocar.id, version: sinTocar.version, reason: motivo, definition: finanzasAhora(porClave), deFabrica: true });
      cambiados.push("Finanzas");
    }
  }
  // «Rendimientos» y «Retiro» ya van dentro de «Inversiones»: solo se archivan si ese tablero existe y el suyo está sin editar
  const archivados: string[] = [];
  const editados: string[] = [];
  const hayUnido = rows.some((t) => t.visible && ids(t.definition).includes(MARCAS.Inversiones!)) || cambiados.some((n) => n.startsWith("Inversiones"));
  if (hayUnido) {
    const separados: [string[], unknown][] = [[["Rendimientos"], tableroDeRendimientos(porClave)], [["Retiro", "Retiro de Finanzas"], retiroAnterior(porClave)]];
    for (const [nombres, plantilla] of separados) {
      for (const t of rows.filter((x) => x.visible && nombres.includes(x.name))) {
        if (mismoTablero(t.definition, plantilla)) {
          await updateDashboard(tx, { dashboardId: t.id, version: t.version, reason: motivo, visible: false });
          archivados.push(t.name);
        } else editados.push(t.name);
      }
    }
  }
  return { cambiados, archivados, editados };
}

export const acciones: ActionDef[] = [
  defineAction({
    id: "finanzas.crear_finanzas",
    descripcion: "Crea un área de Finanzas en un espacio, con sus colecciones (cuentas, movimientos, categorías…) y su tablero. Solo quien administra el espacio.",
    permiso: "definicion",
    agentes: false,
    entrada: z.strictObject({ espacio: id, nombre: z.string().trim().min(1).max(80).default("Finanzas"), motivo }),
    salida: z.object({ area: id, colecciones: z.record(z.string(), id), tablero: id }),
    espacio: async (_, e) => e.espacio,
    ejemplo: (e) => ({ espacio: e.espacio, nombre: "Finanzas", motivo: "ejemplo" }),
    async ejecutar({ tx }, e) {
      const nueva = await createArea(tx, { workspaceId: e.espacio, name: e.nombre, module: base.id, reason: e.motivo });
      const sembrado = await seedModule(tx, base, nueva.id, e.motivo);
      return { area: nueva.id, colecciones: sembrado.colecciones, tablero: sembrado.tableros[0]! };
    },
  }),

  defineAction({
    id: "finanzas.resumen",
    descripcion: "Lo que la página muestra, ya calculado: saldos por cuenta, disponible, inversiones, deuda, lo que tienes y el patrimonio neto por moneda (con el total en pesos si hay un tipo de cambio reciente), gasto del mes contra el tope de cada categoría, tarjetas con su estado de cuenta estimado, lo que vence en 30 días, metas, «saldo_por_dia» (solo si se pide: el saldo de diario día por día en 30 días con lo ya anotado) y «puedes_gastar» (efectivo y cuentas de diario en pesos, sin el ahorro, que va aparte en «ahorro», menos lo que vence antes de tu próximo ingreso, o hasta fin de mes si no se conoce, y lo apartado en metas dentro de ese dinero). Con «campos», solo esas partes.",
    permiso: "leer",
    entrada: z.strictObject({
      area,
      campos: z.array(z.enum(["cuentas", "por_moneda", "total_en_pesos", "categorias", "categorias_disponibles", "tarjetas", "vence", "metas", "por_confirmar", "rendimientos", "retiro", "puedes_gastar", "saldo_por_dia", "cargos_repetidos", "costo_de_fijos", "suscripciones", "plan"])).optional().describe("Solo estas partes: cuesta menos."),
      hoy: fecha.optional().describe("Ver el resumen como si hoy fuera esta fecha."),
    }),
    salida: z.record(z.string(), z.unknown()),
    area: delArea,
    ejemplo: (e) => ({ area: e.area }),
    async ejecutar({ tx }, e) {
      const datos = await leer(tx, e.area);
      const r = calcularResumen(datos, e.hoy ?? (await hoyDe(tx)));
      // el saldo día por día solo se calcula si se pide por nombre
      const todo = { ...r, ...(e.campos?.includes("saldo_por_dia") ? { saldo_por_dia: saldoPorDia(datos, r.hoy) } : {}) } as unknown as Record<string, unknown>;
      const pedido = e.campos ? Object.fromEntries(e.campos.map((k) => [k, todo[k]])) : todo;
      return enPesos(pedido) as Record<string, unknown>;
    },
  }),

  defineAction({
    id: "finanzas.validar",
    descripcion: "Revisa Finanzas y avisa de lo raro: una tarjeta con saldo a favor, una cuenta en negativo, un gasto que suma, un posible repetido. No cambia nada.",
    permiso: "leer",
    entrada: z.strictObject({ area }),
    salida: z.object({ errores: z.array(z.object({ mensaje: z.string(), registro: id.optional() })), avisos: z.array(z.object({ mensaje: z.string(), registro: id.optional() })) }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area }),
    async ejecutar({ tx }, e) {
      const h = validarFinanzas(await leer(tx, e.area));
      const sin = ({ nivel: _, ...resto }: (typeof h)[number]) => resto;
      return { errores: h.filter((x) => x.nivel === "error").map(sin), avisos: h.filter((x) => x.nivel === "aviso").map(sin) };
    },
  }),

  defineAction({
    id: "finanzas.ver_tablero_finanzas",
    descripcion: "Un tablero de Finanzas con lo que pinta cada bloque, calculado en el momento (incluye los bloques que leen el resumen).",
    permiso: "leer",
    entrada: z.strictObject({ tablero: id, hoy: fecha.optional(), calendario: pedidoDeCalendario.optional() }),
    salida: z.object({ tablero: id, nombre: z.string(), version: z.number().int(), definicion: z.record(z.string(), z.unknown()), datos: z.record(z.string(), z.looseObject({ estado: z.string() })) }),
    area: async ({ tx }, e) => (await tx.query("select area_id from dashboards where id = $1", [e.tablero])).rows[0]?.area_id ?? null,
    ejemplo: (e) => ({ tablero: e.tablero }),
    async ejecutar({ tx }, e) {
      const t = (await tx.query("select id, area_id, name, version, definition from dashboards where id = $1", [e.tablero])).rows[0];
      const bloques = bloquesDelPedido((t.definition as { bloques: { id: string; tipo: string; opciones: Record<string, any> }[] }).bloques, e.calendario);
      const hoy = e.hoy ?? (await hoyDe(tx));
      const datos = await leer(tx, t.area_id);
      const resumen = calcularResumen(datos, hoy);
      const propios = paraBloques(resumen, datos, t.area_id);
      // «area» distinta de la del tablero: otro tablero de Finanzas que se lee con sus propios permisos
      const ajenos = new Map<string, Summaries | undefined>();
      const deLaOtra = async (a: string) => {
        if (!ajenos.has(a)) {
          try {
            const otra = await leer(tx, a);
            ajenos.set(a, paraBloques(calcularResumen(otra, hoy), otra, a));
          } catch {
            ajenos.set(a, undefined);
          }
        }
        return ajenos.get(a);
      };
      for (const b of bloques) for (const o of b.tipo === "tira" ? b.opciones.cifras : [b.opciones]) if (o.resumen?.area && o.resumen.area !== t.area_id) await deLaOtra(o.resumen.area);
      const resumenes: Summaries = (clave, otra) => (otra && otra !== t.area_id ? ajenos.get(otra)?.(clave) : propios(clave));
      const pedidas = coleccionesDelTablero(bloques);
      const lectura = presupuestoDeLectura();
      const { rows: cols } = await tx.query("select id, schema from collections where id = any($1::uuid[]) and not archived", [pedidas]);
      const fuentes = new Map<string, Source>();
      for (const c of cols) {
        const pedidos = lectura.siguiente();
        const { rows } = await tx.query("select id, version, data, created_at from records where collection_id = $1 and not archived order by id desc limit $2", [c.id, pedidos]);
        lectura.leidos(rows.length, pedidos);
        // el texto de lo apuntado por cada campo «relacion» (su primer campo)
        const etiquetas: Record<string, string> = {};
        const ids = new Set<string>();
        for (const [k, def] of Object.entries((c.schema as Schema).campos)) if (def.tipo === "relacion") for (const r of rows) if (typeof r.data[k] === "string") ids.add(r.data[k]);
        if (ids.size) {
          const { rows: apuntados } = await tx.query("select r.id, r.data, c.schema from records r join collections c on c.id = r.collection_id where r.id = any($1::uuid[])", [[...ids]]);
          for (const p of apuntados) {
            const primero = ((p.schema as Schema).orden ?? Object.keys((p.schema as Schema).campos))[0]!;
            etiquetas[p.id] = String(p.data[primero] ?? "");
          }
        }
        fuentes.set(c.id, { esquema: c.schema, etiquetas, registros: rows.map((x) => ({ id: x.id, version: x.version, datos: x.data, creado: x.created_at.toISOString() })) });
      }
      const datosDeBloques = Object.fromEntries(bloques.map((b) => [b.id, computeBlock(b, (c) => fuentes.get(c), hoy, resumenes, ventanaDelPedido(e.calendario, b.id))]));
      comprobarRespuesta(datosDeBloques);
      return { tablero: t.id, nombre: t.name, version: t.version, definicion: t.definition, datos: datosDeBloques } as never;
    },
  }),

  defineAction({
    id: "finanzas.registrar_movimiento",
    descripcion: "Registra un gasto, un ingreso o un reembolso en una cuenta. El monto va en pesos, siempre positivo. Responde el saldo de la cuenta. Avisa si ya había uno con la misma cuenta, clase, importe y fecha (posible_repetido), aunque el concepto sea otro.",
    permiso: "datos",
    prueba: true,
    confirmar: { monto: (e) => (e.clase === "gasto" ? centavosOCero(e.monto) : 0), estado: saldosDe((e) => [e.cuenta]) },
    entrada: z.strictObject({
      area,
      cuenta: cuentaRef,
      monto,
      concepto,
      clase: z.enum(["gasto", "ingreso", "reembolso"]).default("gasto"),
      categoria: categoriaRef.optional(),
      fecha: fecha.optional(),
      etiqueta: z.string().trim().max(80).optional(),
      nota: z.string().trim().max(500).optional(),
      origen: z.enum(["manual", "telefono", "recurrente"]).default("manual"),
      huella,
      aunque_parecido: id.optional().describe("Solo si de verdad son dos movimientos distintos: el id del movimiento parecido que ya existe"),
      motivo,
      ...camposDeDinero,
    }),
    salida: z.object({ movimiento: id, version: z.number().int(), importe: z.string(), saldo: z.string(), repetido: z.boolean(), posible_repetido: z.boolean(), parecido_a: id.nullable(), renglon: id.nullable(), prueba: z.literal(true).optional() }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, cuenta: "Nómina", monto: "10.00", concepto: "Ejemplo", motivo: "ejemplo" }),
    async ejecutar(ctx, e) {
      const datos = await leer(ctx.tx, e.area);
      const cuenta = cuentaDe(datos, e.cuenta);
      const importe = e.clase === "gasto" ? -centavos(e.monto) : centavos(e.monto);
      const dia = e.fecha ?? (await hoyDe(ctx.tx));
      const categoria = e.categoria ? categoriaDe(datos, e.categoria).id : null;
      const parecido = datos.movimientos.find((m) => m.d.cuenta === cuenta.id && m.d.clase === e.clase && m.d.importe === importe && m.d.fecha === dia && conceptosParecidos(m.d.concepto, e.concepto)) ?? null;
      const hecho = await alta(ctx.tx, datos, "movimientos", movimiento(cuenta, { fecha: dia, importe, concepto: e.concepto, clase: e.clase, categoria, origen: e.origen, nota: e.nota, etiqueta: e.etiqueta }), e.motivo, { huella: e.huella });
      // La misma huella ya volvió de alta como repetido, sin escribir: ese camino no se toca. Si el agente no señaló este parecido, el error deshace el alta.
      if (!hecho.repeated && parecido && ctx.keyId && e.aunque_parecido !== parecido.id) {
        throw new DomainError("conflicto", `ya hay un movimiento igual en esa cuenta ese día («${parecido.d.concepto}»): si es otro distinto, repite con «aunque_parecido» y su id`, { probable_repetido: true, movimiento: parecido.id, concepto: parecido.d.concepto, fecha: parecido.d.fecha });
      }
      return { movimiento: hecho.recordId, version: hecho.record.version, importe: pesos(importe), saldo: pesos(await saldoAhora(ctx.tx, datos, cuenta.id)), repetido: hecho.repeated, posible_repetido: parecido !== null, parecido_a: parecido?.id ?? null, renglon: hecho.ledgerId };
    },
  }),

  defineAction({
    id: "finanzas.saldo_inicial",
    descripcion: "Fija con lo que arranca una cuenta que todavía no tiene movimientos. El monto va en pesos y puede ser negativo (una tarjeta que ya se debe). Para cuadrar una cuenta que ya tiene movimientos, el dueño usa «ajustar_saldo».",
    permiso: "datos",
    prueba: true,
    // una persona fija su arranque sin más; con llave, un saldo grande espera la aprobación de una persona
    confirmar: { monto: (e, ctx) => { const c = ctx.keyId ? pesosToCents(e.saldo) : null; return c === null ? 0 : Math.abs(c); }, estado: saldosDe((e) => [e.cuenta]) },
    entrada: z.strictObject({ area, cuenta: cuentaRef, saldo: z.union([z.string(), z.number()]).describe("En pesos; negativo si se debe."), fecha: fecha.optional(), huella, motivo, ...camposDeDinero }),
    salida: z.object({ movimiento: id, saldo: z.string(), repetido: z.boolean(), prueba: z.literal(true).optional() }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, cuenta: "Efectivo", saldo: "500.00", motivo: "ejemplo" }),
    async ejecutar(ctx, e) {
      const datos = await leer(ctx.tx, e.area);
      const cuenta = cuentaDe(datos, e.cuenta);
      // dos llamadas a la vez se turnan: la segunda lee ya lo que escribió la primera (la misma huella sigue siendo un repetido)
      await ctx.tx.query("select pg_advisory_xact_lock(hashtextextended($1, 0))", [`saldo_inicial:${cuenta.id}`]);
      const { rows: previos } = await ctx.tx.query("select 1 from records where collection_id = $1 and not archived and data->>'cuenta' = $2 and ($3::text is null or fingerprint is distinct from $3) limit 1", [datos.colecciones.movimientos, cuenta.id, e.huella ?? null]);
      if (previos.length) throw new DomainError("invalido", `«${cuenta.d.nombre}» ya tiene movimientos: un saldo inicial es solo para el arranque. Para cuadrarla contra el banco, el dueño usa «ajustar_saldo»`);
      const cents = pesosToCents(e.saldo);
      if (cents === null || cents === 0) throw new DomainError("invalido", "«saldo» va en pesos y no puede ser cero");
      const hecho = await alta(ctx.tx, datos, "movimientos", movimiento(cuenta, { fecha: e.fecha ?? (await hoyDe(ctx.tx)), importe: cents, concepto: "Saldo inicial", clase: "saldo_inicial" }), e.motivo, { huella: e.huella });
      return { movimiento: hecho.recordId, saldo: pesos(await saldoAhora(ctx.tx, datos, cuenta.id)), repetido: hecho.repeated };
    },
  }),

  defineAction({
    id: "finanzas.registrar_traspaso",
    descripcion: "Mueve dinero entre dos cuentas tuyas: un movimiento que sale y otro que entra, juntos. No cuenta como gasto. Entre monedas distintas, manda «monto_destino». Avisa si ya había uno con la misma cuenta, clase, importe y fecha (posible_repetido), aunque el concepto sea otro.",
    permiso: "datos",
    prueba: true,
    confirmar: { monto: (e) => centavosOCero(e.monto), estado: saldosDe((e) => [e.de, e.a]) },
    entrada: z.strictObject({
      ...camposDe2,
      a: cuentaRef.describe("La cuenta a donde llega."),
      aunque_parecido: id.optional().describe("Solo si de verdad son dos movimientos distintos: el id del movimiento parecido que ya existe"),
    }),
    salida: salidaOperacion.extend({ posible_repetido: z.boolean(), parecido_a: id.nullable() }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, de: "Nómina", a: "Efectivo", monto: "10.00", motivo: "ejemplo" }),
    async ejecutar(ctx, e) {
      const datos = await leer(ctx.tx, e.area);
      const de = cuentaDe(datos, e.de);
      const sale = centavos(e.monto);
      const dia = e.fecha ?? (await hoyDe(ctx.tx));
      // El parecido es el lado que sale: misma cuenta de origen, clase «traspaso», importe negativo y fecha.
      const parecido = datos.movimientos.find((m) => m.d.cuenta === de.id && m.d.clase === "traspaso" && m.d.importe === -sale && m.d.fecha === dia) ?? null;
      const hecho = await dosLados(ctx, { ...e, destino: e.a, fecha: dia }, "traspaso");
      // La misma huella ya volvió de alta como repetido, sin escribir: ese camino no se toca. Si el agente no señaló este parecido, el error deshace el alta.
      if (!hecho.repetido && parecido && ctx.keyId && e.aunque_parecido !== parecido.id) {
        throw new DomainError("conflicto", `ya hay un movimiento igual en esa cuenta ese día («${parecido.d.concepto}»): si es otro distinto, repite con «aunque_parecido» y su id`, { probable_repetido: true, movimiento: parecido.id, concepto: parecido.d.concepto, fecha: parecido.d.fecha });
      }
      return { ...hecho, posible_repetido: parecido !== null, parecido_a: parecido?.id ?? null };
    },
  }),

  defineAction({
    id: "finanzas.pagar_tarjeta",
    descripcion: "Paga una tarjeta o un préstamo desde una cuenta: sale de la cuenta y baja la deuda, juntos. No cuenta como gasto.",
    permiso: "datos",
    prueba: true,
    confirmar: { monto: (e) => centavosOCero(e.monto), estado: saldosDe((e) => [e.de, e.tarjeta]) },
    entrada: z.strictObject({ ...camposDe2, tarjeta: cuentaRef.describe("La tarjeta o el préstamo que se paga.") }),
    salida: salidaOperacion,
    area: delArea,
    ejemplo: (e) => ({ area: e.area, de: "Nómina", tarjeta: "Azul", monto: "10.00", motivo: "ejemplo" }),
    ejecutar: (ctx, e) => dosLados(ctx, { ...e, destino: e.tarjeta }, "pago_tarjeta"),
  }),

  defineAction({
    id: "finanzas.registrar_compra_a_meses",
    descripcion: "Registra una compra a meses en una tarjeta: la deuda sube completa y cada cuota queda en su fecha de pago. Cuenta como gasto completo el mes de la compra. Reparte en partes iguales (el resto de centavos en la primera) o con las mensualidades que diga el banco.",
    permiso: "datos",
    prueba: true,
    confirmar: { monto: (e) => centavosOCero(e.monto), estado: saldosDe((e) => [e.tarjeta]) },
    entrada: z.strictObject({
      area,
      tarjeta: cuentaRef.describe("La tarjeta de crédito; necesita día de corte y de pago."),
      monto: monto.describe("El total de la compra, en pesos."),
      meses: z.number().int().min(2).max(60),
      mensualidades: z.array(monto).optional().describe("Lo que cobra el banco cada mes, si no son partes iguales; deben sumar el total."),
      concepto,
      categoria: categoriaRef.optional(),
      fecha: fecha.optional().describe("El día de la compra."),
      huella,
      motivo,
      ...camposDeDinero,
    }),
    salida: z.object({ operacion: id, repetido: z.boolean(), compra: id.nullable(), cuotas: z.array(z.object({ cuota: id, numero: z.number().int(), fecha: z.string(), monto: z.string() })), saldo: z.string(), prueba: z.literal(true).optional() }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, tarjeta: "Azul", monto: "30.00", meses: 3, concepto: "Ejemplo", motivo: "ejemplo" }),
    async ejecutar(ctx, e) {
      const datos = await leer(ctx.tx, e.area);
      const tarjeta = cuentaDe(datos, e.tarjeta);
      if (tarjeta.d.clase !== "credito") throw new DomainError("invalido", `«${tarjeta.d.nombre}» no es una tarjeta de crédito`);
      if (!tarjeta.d.dia_corte || !tarjeta.d.dia_pago) throw new DomainError("invalido", `«${tarjeta.d.nombre}» necesita su día de corte y su día de pago para calcular las cuotas`);
      const total = centavos(e.monto);
      let partes: number[];
      try {
        partes = repartirCuotas(total, e.meses, e.mensualidades?.map((m) => centavos(m, "mensualidades")));
      } catch (error) {
        throw new DomainError("invalido", (error as Error).message);
      }
      const dia = e.fecha ?? (await hoyDe(ctx.tx));
      const fechas = fechasDeCuotas(fechaDePago(dia, tarjeta.d.dia_corte, tarjeta.d.dia_pago), e.meses, tarjeta.d.dia_pago);
      const operacion = randomUUID();
      const categoria = e.categoria ? categoriaDe(datos, e.categoria).id : null;
      const compra = await alta(ctx.tx, datos, "movimientos", movimiento(tarjeta, { fecha: dia, importe: -total, concepto: e.concepto, clase: "compra_meses", categoria, operacion, meses: e.meses }), e.motivo, { huella: e.huella, lote: operacion });
      if (compra.repeated) return { operacion: compra.record.data.operacion as string, repetido: true, compra: compra.recordId, cuotas: [], saldo: pesos(await saldoAhora(ctx.tx, datos, tarjeta.id)) };
      const cuotas = [];
      for (const [i, parte] of partes.entries()) {
        const q = await alta(ctx.tx, datos, "cuotas", { cuenta: tarjeta.id, fecha: fechas[i]!, monto: parte, moneda: tarjeta.d.moneda, numero: i + 1, operacion, concepto: `Cuota ${i + 1}/${e.meses} · ${e.concepto}` }, e.motivo, { huella: e.huella ? `${e.huella}|c${i + 1}` : undefined, lote: operacion });
        cuotas.push({ cuota: q.recordId, numero: i + 1, fecha: fechas[i]!, monto: pesos(parte) });
      }
      return { operacion, repetido: false, compra: compra.recordId, cuotas, saldo: pesos(await saldoAhora(ctx.tx, datos, tarjeta.id)) };
    },
  }),

  defineAction({
    id: "finanzas.registrar_pago",
    descripcion: "El aviso de un pago con tarjeta que llega del teléfono (el Atajo): cae en «por confirmar» hasta que «acomodar_pago» lo vuelve un movimiento. El mismo aviso en menos de 2 minutos es un reintento. Si la terminación identifica una sola cuenta, la sugiere. Avisa si ya había uno con el mismo monto, fecha, moneda y terminación (posible_repetido), aunque el comercio sea otro.",
    permiso: "datos",
    prueba: true,
    entrada: z.strictObject({
      area: area.optional().describe("Sin ella, la única área de Finanzas que ve la llave."),
      comercio: z.string().trim().max(200).optional().describe("El comercio. Sin él o vacío, se lee de «titulo» y «texto», o queda «Pago con tarjeta»."),
      monto: monto.optional().describe("En pesos: 120.50 o «$1,234.56». Sin él, se lee de «texto»."),
      terminacion: z.string().trim().max(8).optional().describe("Los últimos dígitos de la tarjeta."),
      tarjeta: z.string().trim().max(60).optional().describe("El nombre de la tarjeta como lo da la Cartera del iPhone («Nu»): sugiere la cuenta con ese nombre."),
      titulo: z.string().trim().max(200).optional().describe("El título de la notificación del pago (Android)."),
      texto: z.string().trim().max(500).optional().describe("El texto de la notificación del pago (Android): de ahí se leen monto, comercio y terminación."),
      fecha: fecha.optional(),
      moneda: z.enum(["MXN", "USD"]).optional().describe("Sin ella, la del texto o MXN."),
      huella,
      aunque_parecido: id.optional().describe("Solo si de verdad son dos movimientos distintos: el id del movimiento parecido que ya existe"),
      motivo,
      ...camposDeDinero,
    }),
    salida: z.object({ pago: id, version: z.number().int(), repetido: z.boolean(), cuenta_sugerida: z.string().nullable(), posible_repetido: z.boolean(), parecido_a: id.nullable(), prueba: z.literal(true).optional() }),
    // el teléfono puede mandar solo la llave: si ve una sola área de Finanzas, es esa
    async area({ tx }, e) {
      if (e.area) return e.area;
      const { rows } = await tx.query("select id from areas where module = 'finanzas' and not archived limit 2");
      if (rows.length !== 1) throw new DomainError("invalido", rows.length ? "tu llave ve más de un área de Finanzas: di cuál en «area»" : "tu llave no ve ningún área de Finanzas");
      return (e.area = rows[0].id as string);
    },
    ejemplo: (e) => ({ area: e.area, comercio: "Ejemplo", monto: "10.00", terminacion: "1234", motivo: "ejemplo" }),
    async ejecutar(ctx, e) {
      const datos = await leer(ctx.tx, e.area!);
      const leido = e.titulo || e.texto ? leerAvisoDeTelefono(e.titulo, e.texto) : null;
      const montoDado = e.monto ?? leido?.monto;
      if (montoDado === undefined || montoDado === null || montoDado === "") throw new DomainError("invalido", "el aviso llegó sin monto: no se anotó nada");
      const cents = centavos(montoDado);
      const comercio = e.comercio || leido?.comercio || "Pago con tarjeta";
      const moneda = e.moneda ?? leido?.moneda ?? "MXN";
      const terminacion = e.terminacion || leido?.terminacion || undefined;
      e = { ...e, comercio, moneda, terminacion };
      const dia = e.fecha ?? (await hoyDe(ctx.tx));
      const sugerida = (() => {
        const hay = e.terminacion ? datos.cuentas.filter((c) => c.d.terminaciones?.includes(e.terminacion!)) : [];
        return hay.length === 1 ? hay[0]!.d.nombre : (cuentaPorNombreDeTarjeta(datos.cuentas, e.tarjeta)?.d.nombre ?? null);
      })();
      // El aviso no escribe un movimiento: el parecido es otro aviso vivo con el mismo monto, fecha, moneda y terminación.
      const parecido = datos.por_confirmar.find((p) => p.d.monto === cents && p.d.fecha === dia && (p.d.moneda ?? "MXN") === e.moneda && (p.d.terminacion ?? null) === (e.terminacion ?? null)) ?? null;
      const aviso = (pago: string, version: number, repetido: boolean) => ({ pago, version, repetido, cuenta_sugerida: sugerida, posible_repetido: parecido !== null, parecido_a: parecido?.id ?? null });
      if (!e.huella) {
        const { rows } = await ctx.tx.query(
          `select id, version from records where collection_id = $1 and not archived and created_at > now() - interval '2 minutes'
           and data->>'concepto' = $2 and (data->>'monto')::bigint = $3 and coalesce(data->>'terminacion', '') = $4`,
          [datos.colecciones.por_confirmar, comercio, cents, e.terminacion ?? ""],
        );
        if (rows[0]) return aviso(rows[0].id, rows[0].version, true);
      }
      const hecho = await alta(ctx.tx, datos, "por_confirmar", { concepto: comercio, fecha: dia, monto: cents, moneda, terminacion: e.terminacion ?? null, origen: "telefono", nota: e.tarjeta ? `Tarjeta: ${e.tarjeta}` : null }, e.motivo, { huella: e.huella });
      // El reintento de 2 minutos y la misma huella ya respondieron sin escribir: esos caminos no se tocan. Si el agente no señaló este parecido, el error deshace el alta.
      // La Cartera del iPhone avisa una vez por pago y no puede reintentar: dos cafés iguales son dos pagos, y la persona los confirma.
      const deCartera = Boolean(e.tarjeta) && !e.titulo && !e.texto;
      if (!hecho.repeated && parecido && ctx.keyId && !deCartera && e.aunque_parecido !== parecido.id) {
        throw new DomainError("conflicto", `ya hay un movimiento igual en esa cuenta ese día («${parecido.d.concepto}»): si es otro distinto, repite con «aunque_parecido» y su id`, { probable_repetido: true, movimiento: parecido.id, concepto: parecido.d.concepto, fecha: parecido.d.fecha });
      }
      return aviso(hecho.recordId, hecho.record.version, hecho.repeated);
    },
  }),

  defineAction({
    id: "finanzas.acomodar_pago",
    descripcion: "Vuelve un aviso de «por confirmar» un gasto en su cuenta (la que sugiere su terminación, o la que mandes). El aviso y el gasto son una operación: «deshacer_operacion» los regresa juntos.",
    permiso: "datos",
    prueba: true,
    sobre: "por_confirmar",
    confirmar: {
      monto: async (e, ctx) => Number((await ctx.tx.query("select coalesce((data->>'monto')::bigint, 0) as m from records where id = $1", [e.pago])).rows[0]?.m ?? 0),
    },
    entrada: z.strictObject({ area, pago: id.describe("El registro de «por confirmar»."), version: z.number().int(), cuenta: cuentaRef.optional(), categoria: categoriaRef.optional(), concepto: concepto.optional(), motivo, ...camposDeDinero }),
    salida: z.object({ operacion: id, movimiento: id, importe: z.string(), saldo: z.string(), prueba: z.literal(true).optional() }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, pago: e.registro, version: e.version, cuenta: "Nómina", motivo: "ejemplo" }),
    async ejecutar(ctx, e) {
      const datos = await leer(ctx.tx, e.area);
      const p = datos.por_confirmar.find((x) => x.id === e.pago);
      if (!p) throw new DomainError("no_existe", "ese aviso no existe, ya se acomodó o no es de esta área");
      if (!p.d.monto) throw new DomainError("invalido", "el aviso no trae monto");
      const sugeridas = p.d.terminacion ? datos.cuentas.filter((c) => c.d.terminaciones?.includes(p.d.terminacion!)) : [];
      const porNombre = cuentaPorNombreDeTarjeta(datos.cuentas, tarjetaDeNota(p.d.nota));
      const cuenta = e.cuenta ? cuentaDe(datos, e.cuenta) : sugeridas.length === 1 ? sugeridas[0]! : porNombre;
      if (!cuenta) throw new DomainError("invalido", "no sé en qué cuenta va: manda «cuenta»");
      if ((p.d.moneda ?? "MXN") !== cuenta.d.moneda) throw new DomainError("invalido", `el aviso es en ${p.d.moneda} y «${cuenta.d.nombre}» es ${cuenta.d.moneda}`);
      const operacion = randomUUID();
      await applyChange(ctx.tx, { collectionId: datos.colecciones.por_confirmar!, recordId: p.id, change: { kind: "archive", version: e.version }, reason: e.motivo, batch: operacion });
      const categoria = e.categoria ? categoriaDe(datos, e.categoria).id : null;
      const dia = p.d.fecha ?? (await hoyDe(ctx.tx));
      const hecho = await alta(ctx.tx, datos, "movimientos", movimiento(cuenta, { fecha: dia, importe: -p.d.monto, concepto: e.concepto ?? p.d.concepto, clase: "gasto", categoria, operacion, origen: "telefono" }), e.motivo, { lote: operacion });
      return { operacion, movimiento: hecho.recordId, importe: pesos(-p.d.monto), saldo: pesos(await saldoAhora(ctx.tx, datos, cuenta.id)) };
    },
  }),

  defineAction({
    id: "finanzas.registrar_recurrente",
    descripcion: "Registra el cargo fijo que toca (un gasto con su nombre, su monto y su cuenta) y adelanta su siguiente fecha. No se registran solos: este es el botón de «Lo que vence».",
    permiso: "datos",
    prueba: true,
    sobre: "recurrentes",
    confirmar: {
      monto: async (e, ctx) => Number((await ctx.tx.query("select coalesce((data->>'monto')::bigint, 0) as m from records where id = $1", [e.recurrente])).rows[0]?.m ?? 0),
    },
    entrada: z.strictObject({ area, recurrente: id, version: z.number().int().describe("La versión del cargo fijo que leíste: si otra persona ya lo registró, la respuesta es «conflicto»."), fecha: fecha.optional().describe("Sin ella, la fecha en que tocaba."), motivo, ...camposDeDinero }),
    salida: z.object({ operacion: id, movimiento: id, importe: z.string(), siguiente_fecha: z.string(), saldo: z.string(), prueba: z.literal(true).optional() }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, recurrente: e.registro, version: e.version, motivo: "ejemplo" }),
    async ejecutar(ctx, e) {
      const datos = await leer(ctx.tx, e.area);
      const r = datos.recurrentes.find((x) => x.id === e.recurrente);
      if (!r) throw new DomainError("no_existe", "ese cargo fijo no existe o no es de esta área");
      if ((r.d.estado ?? "activo") !== "activo") throw new DomainError("invalido", `«${r.d.nombre}» está ${r.d.estado}`);
      if (!cargoVigente(r.d)) throw new DomainError("invalido", `«${r.d.nombre}» ya terminó el ${r.d.termina}: no hay más cobros`);
      if (!r.d.monto || !r.d.cuenta) throw new DomainError("invalido", `«${r.d.nombre}» necesita monto y cuenta para poder registrarse`);
      const cuenta = datos.cuentas.find((c) => c.id === r.d.cuenta);
      if (!cuenta) throw new DomainError("invalido", "la cuenta del cargo fijo está archivada");
      if (r.d.moneda && r.d.moneda !== cuenta.d.moneda) throw new DomainError("invalido", `el cargo es en ${r.d.moneda} y «${cuenta.d.nombre}» es ${cuenta.d.moneda}`);
      const siguiente = siguienteFecha(r.d.siguiente_fecha, r.d.frecuencia ?? "mensual", r.d.dia);
      const operacion = randomUUID();
      // primero el cargo fijo: con dos personas a la vez, el que llega segundo choca aquí y no deja ningún movimiento
      await applyChange(ctx.tx, { collectionId: datos.colecciones.recurrentes!, recordId: r.id, change: { kind: "update", patch: { siguiente_fecha: siguiente, ...fijo(r.d.siguiente_fecha, r.d.dia, r.d.frecuencia ?? "mensual") }, version: e.version }, reason: e.motivo, batch: operacion });
      const hecho = await alta(ctx.tx, datos, "movimientos", movimiento(cuenta, { fecha: e.fecha ?? r.d.siguiente_fecha, importe: -r.d.monto, concepto: r.d.nombre, clase: "gasto", categoria: r.d.categoria, operacion, origen: "recurrente" }), e.motivo, { lote: operacion });
      return { operacion, movimiento: hecho.recordId, importe: pesos(-r.d.monto), siguiente_fecha: siguiente, saldo: pesos(await saldoAhora(ctx.tx, datos, cuenta.id)) };
    },
  }),

  ...(["aportar", "retirar"] as const).map((cual) =>
    defineAction({
      id: `finanzas.${cual}_meta`,
      descripcion: cual === "aportar" ? "Suma un aporte a una meta de ahorro. No mueve dinero de ninguna cuenta." : "Retira de lo guardado en una meta. No mueve dinero de ninguna cuenta, y lo guardado no puede quedar negativo.",
      permiso: "datos" as const,
      prueba: true as const,
      entrada: z.strictObject({ area, meta: z.string().trim().min(1).describe("El nombre de la meta o su id."), monto, fecha: fecha.optional(), huella, motivo, ...camposDeDinero }),
      salida: z.object({ aporte: id, guardado: z.string(), repetido: z.boolean(), prueba: z.literal(true).optional() }),
      area: delArea,
      ejemplo: (e) => ({ area: e.area, meta: "Viaje", monto: "10.00", motivo: "ejemplo" }),
      async ejecutar(ctx, e) {
        const datos = await leer(ctx.tx, e.area);
        const meta = metaDe(datos, e.meta);
        const cents = centavos(e.monto);
        const hecho = await alta(ctx.tx, datos, "aportes", { meta: meta.id, fecha: e.fecha ?? (await hoyDe(ctx.tx)), monto: cual === "aportar" ? cents : -cents, moneda: meta.d.moneda }, e.motivo, { huella: e.huella });
        const { rows } = await ctx.tx.query("select coalesce(sum((data->>'monto')::bigint), 0) as s from records where collection_id = $1 and not archived and data->>'meta' = $2", [datos.colecciones.aportes, meta.id]);
        return { aporte: hecho.recordId, guardado: pesos(Number(rows[0].s)), repetido: hecho.repeated };
      },
    }),
  ),

  defineAction({
    id: "finanzas.recategorizar",
    descripcion: "Cambia la categoría de hasta 500 movimientos en una sola operación, cada uno con la versión que leíste. Todo o nada.",
    permiso: "datos",
    prueba: true,
    porMinuto: 20,
    entrada: z.strictObject({ area, movimientos: z.array(z.strictObject({ registro: id, version: z.number().int() })).min(1).max(500), categoria: categoriaRef, motivo, ...camposDeDinero }),
    salida: z.object({ lote: id, cambiados: z.number().int(), prueba: z.literal(true).optional() }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, movimientos: [{ registro: e.registro, version: e.version }], categoria: "Comida", motivo: "ejemplo" }),
    async ejecutar(ctx, e) {
      const datos = await leer(ctx.tx, e.area);
      const categoria = categoriaDe(datos, e.categoria);
      const lote = randomUUID();
      for (const m of e.movimientos) await applyChange(ctx.tx, { collectionId: datos.colecciones.movimientos!, recordId: m.registro, change: { kind: "update", patch: { categoria: categoria.id }, version: m.version }, reason: e.motivo, batch: lote });
      return { lote, cambiados: e.movimientos.length };
    },
  }),

  defineAction({
    id: "finanzas.deshacer_operacion",
    descripcion: "Deshace una operación entera a partir de cualquiera de sus movimientos (un movimiento suelto, de una carga o un correo, se deshace solo él si nadie lo cambió después): un traspaso, un pago de tarjeta, una compra a meses con sus cuotas, un aviso acomodado o un cargo fijo registrado. O, con «lote», deshace entero lo que escribió «corregir_movimiento», «dividir_movimiento», «ajustar_cuota» o «recategorizar» (el «lote» que respondieron). Si algo cambió después, responde «conflicto» y no toca nada. Lo mal capturado se deshace; un cargo real que se revirtió en el banco se registra con su contrario.",
    permiso: "datos",
    prueba: true,
    sobre: "movimientos",
    entrada: z
      .strictObject({ movimiento: id.optional().describe("Cualquiera de los movimientos de la operación."), lote: id.optional().describe("El lote que respondió una corrección, un ajuste de cuota o una recategorización."), motivo, ...camposDeDinero })
      .refine((e) => (e.movimiento === undefined) !== (e.lote === undefined), "manda «movimiento» o «lote», uno solo"),
    salida: z.object({ deshechos: z.number().int(), saldos: z.array(salidaSaldo), prueba: z.literal(true).optional() }),
    area: async ({ tx }, e) => (e.lote ? (await tx.query("select area_id from ledger where batch = $1 limit 1", [e.lote])).rows[0]?.area_id : (await tx.query("select area_id from records where id = $1", [e.movimiento])).rows[0]?.area_id) ?? null,
    ejemplo: (e) => ({ movimiento: e.registro, motivo: "ejemplo" }),
    async ejecutar(ctx, e) {
      if (e.lote) {
        // solo lo de Finanzas: un lote de otra cosa se deshace con las acciones del núcleo
        const { rows: renglones } = await ctx.tx.query("select l.area_id, l.target_type, c.owner_module from ledger l left join records r on r.id = l.target_id and l.target_type = 'record' left join collections c on c.id = r.collection_id where l.batch = $1 and l.undoes is null", [e.lote]);
        if (renglones.length === 0) throw new DomainError("no_existe", "no hay ningún lote con ese id, o no lo puedes ver");
        if (renglones.some((r) => r.target_type !== "record" || r.owner_module !== "finanzas")) throw new DomainError("invalido", "ese lote trae cosas que no son de Finanzas: se deshace con «deshacer_carga»");
        const deshechos = await undoBatch(ctx.tx, e.lote, e.motivo);
        const datos = await leer(ctx.tx, renglones[0].area_id);
        const { rows: lados } = await ctx.tx.query("select distinct r.data->>'cuenta' as cuenta from ledger l join records r on r.id = l.target_id where l.batch = $1 and l.undoes is null and r.data->>'cuenta' is not null", [e.lote]);
        const saldos = [];
        for (const l of lados) {
          const c = datos.cuentas.find((x) => x.id === l.cuenta);
          if (c) saldos.push(await saldoDeCuenta(ctx, datos, c));
        }
        return { deshechos, saldos };
      }
      const { rows } = await ctx.tx.query("select r.area_id, r.data, c.key from records r join collections c on c.id = r.collection_id where r.id = $1 and c.owner_module = 'finanzas'", [e.movimiento]);
      const r = rows[0];
      if (!r || r.key !== "movimientos") throw new DomainError("no_existe", "ese movimiento no existe o no es de Finanzas");
      let deshechos: number;
      if (!r.data.operacion) {
        // un movimiento suelto (de una carga o un correo): se deshace su alta, si nadie lo cambió después
        const { rows: vivos } = await ctx.tx.query("select l.id, l.action from ledger l where l.target_id = $1 and l.undoes is null and not exists (select 1 from ledger u where u.undoes = l.id)", [e.movimiento]);
        if (vivos.length !== 1 || vivos[0].action !== "create") throw new DomainError("conflicto", "ese movimiento se cambió después de registrarse: corrígelo con «corregir_movimiento» o «recategorizar»");
        await undo(ctx.tx, vivos[0].id, e.motivo);
        deshechos = 1;
        const datos = await leer(ctx.tx, r.area_id);
        const c = datos.cuentas.find((x) => x.id === r.data.cuenta);
        return { deshechos, saldos: c ? [await saldoDeCuenta(ctx, datos, c)] : [] };
      }
      deshechos = await undoBatch(ctx.tx, r.data.operacion, e.motivo);
      const datos = await leer(ctx.tx, r.area_id);
      const { rows: lados } = await ctx.tx.query("select distinct data->>'cuenta' as cuenta from records where area_id = $1 and collection_id = $2 and data->>'operacion' = $3", [r.area_id, datos.colecciones.movimientos, r.data.operacion]);
      const saldos = [];
      for (const l of lados) {
        const c = datos.cuentas.find((x) => x.id === l.cuenta);
        if (c) saldos.push(await saldoDeCuenta(ctx, datos, c));
      }
      return { deshechos, saldos };
    },
  }),

  defineAction({
    id: "finanzas.ajustar_saldo",
    descripcion: "Cuadra una cuenta contra el banco: agrega un ajuste por la diferencia para que su saldo sea el que dice el banco. Solo lo hace la persona: afirma que el banco tiene la razón.",
    permiso: "datos",
    agentes: false,
    prueba: true,
    entrada: z.strictObject({ area, cuenta: cuentaRef, saldo_real: z.union([z.string(), z.number()]).describe("El saldo que dice el banco, en pesos; negativo si se debe."), fecha: fecha.optional(), motivo, ...camposDeDinero }),
    salida: z.object({ movimiento: id, ajuste: z.string(), saldo: z.string(), prueba: z.literal(true).optional() }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, cuenta: "Nómina", saldo_real: "1.00", motivo: "ejemplo" }),
    async ejecutar(ctx, e) {
      const datos = await leer(ctx.tx, e.area);
      const cuenta = cuentaDe(datos, e.cuenta);
      const real = pesosToCents(e.saldo_real);
      if (real === null) throw new DomainError("invalido", "«saldo_real» va en pesos, por ejemplo 1234.56");
      const diferencia = real - (await saldoAhora(ctx.tx, datos, cuenta.id));
      if (diferencia === 0) throw new DomainError("invalido", `«${cuenta.d.nombre}» ya cuadra con ese saldo`);
      const hecho = await alta(ctx.tx, datos, "movimientos", movimiento(cuenta, { fecha: e.fecha ?? (await hoyDe(ctx.tx)), importe: diferencia, concepto: "Ajuste contra el banco", clase: "ajuste" }), e.motivo);
      return { movimiento: hecho.recordId, ajuste: pesos(diferencia), saldo: pesos(await saldoAhora(ctx.tx, datos, cuenta.id)) };
    },
  }),

  defineAction({
    id: "finanzas.importar_de_yo",
    descripcion: "Escribe en un área de Finanzas nueva lo que trae la exportación de «yo» (ya leída por «npm run migrar-yo»): cuentas con su saldo de apertura, movimientos, traspasos y pagos de dos lados, cuotas pendientes, metas, cargos fijos, avisos, notas, las demás colecciones tal cual y el libro antiguo como historial. Repetirla no duplica nada. Con «prueba»: true corre todo, verifica y deshace.",
    permiso: "definicion",
    agentes: false,
    prueba: true,
    entrada: z.strictObject({
      area,
      exportacion: z.strictObject({
        fecha: fecha.describe("El día de la exportación."),
        colecciones: z.record(z.string(), z.array(z.strictObject({ id: z.string(), datos: z.record(z.string(), z.any()), archivado: z.boolean(), huella: z.string().nullable().optional() }))),
        esquemas: z.record(z.string(), z.unknown()).optional().describe("El esquema de cada colección de «yo»: las que no tienen correspondencia llegan tal cual."),
        libro: z.array(z.strictObject({ id: z.string(), registro: z.string().nullable(), cuando: z.string(), autor: z.string(), accion: z.string(), tipo: z.string(), antes: z.unknown(), despues: z.unknown(), motivo: z.string().nullable() })),
      }),
      motivo,
      ...camposDeDinero,
    }),
    salida: z.object({
      lote: id.describe("Con él, «deshacer_carga» archiva lo importado vivo."),
      creados: z.number().int(),
      repetidos: z.number().int(),
      cambiados: z.array(z.string()).describe("Ids de «yo» de lo que ya estaba importado y cambió desde entonces: no se toca."),
      libro_importado: z.number().int(),
      aperturas: z.array(z.object({ cuenta: z.string(), saldo_en_yo: z.number().int(), suma_de_movimientos: z.number().int(), apertura: z.number().int() })).describe("Cada saldo de apertura distinto de cero, en centavos, para que el dueño vea las diferencias históricas."),
      categorias_creadas: z.array(z.string()),
      advertencias: z.array(z.string()),
      verificacion: z.array(z.object({ regla: z.string(), ok: z.boolean(), detalle: z.string() })),
      ok: z.boolean(),
      prueba: z.literal(true).optional(),
    }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, exportacion: { fecha: "2026-12-13", colecciones: {}, libro: [] }, motivo: "importado de «yo»", prueba: true }),
    ejecutar: (ctx, e) => importarDeYo(ctx.tx, e.area, e.exportacion as never, e.motivo),
  }),

  defineAction({
    id: "finanzas.actualizar_area",
    descripcion: "Pone al día un área de Finanzas hecha con una versión anterior: crea las colecciones nuevas (ingresos recurrentes, valores de inversiones, condiciones de rendimiento y retención, regímenes, aportaciones y topes de retiro y UMA, las tandas y las cuentas entre amigos), añade los campos que faltan y trae el tablero con gráficas: reemplaza el de siempre si nadie lo editó, y si lo editaron deja el suyo y añade el nuevo aparte; el tablero de Ingresos sin editar pasa a agrupar «De dónde viene» por categoría, y «Inversiones» junta lo que rinde con tasa, las inversiones y el retiro: si «Inversiones» no se editó, se reemplaza, y «Rendimientos» y «Retiro» sin editar se archivan (los editados se dejan y se dicen en «tableros_editados»). No borra datos. Solo quien administra el área; repetirla no hace nada.",
    permiso: "definicion",
    agentes: false,
    entrada: z.strictObject({ area, motivo, automatico }),
    salida: z.object({
      creadas: z.array(z.string()),
      campos_anadidos: z.record(z.string(), z.array(z.string())),
      tableros_cambiados: z.array(z.string()).describe("Los tableros que se reemplazaron o se añadieron con las gráficas."),
      tableros_archivados: z.array(z.string()).describe("«Rendimientos» y «Retiro» de antes, sin editar: ya van dentro de «Inversiones» y se archivaron (no se borran)."),
      tableros_editados: z.array(z.string()).describe("«Rendimientos» o «Retiro» que alguien editó: se dejan como están."),
    }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, motivo: "ejemplo" }),
    async ejecutar({ tx }, e) {
      const { rows } = await tx.query("select id, key, version, schema from collections where area_id = $1 and owner_module = $2 and not archived", [e.area, base.id]);
      if (rows.length === 0) throw new DomainError("invalido", "esa área no es de Finanzas");
      const creadas: string[] = [];
      const campos_anadidos: Record<string, string[]> = {};
      for (const [clave, def] of Object.entries(base.colecciones)) {
        const hay = rows.find((r) => r.key === clave);
        if (!hay) {
          await createCollection(tx, { areaId: e.area, key: clave, name: def.nombre, schema: { campos: def.campos, orden: Object.keys(def.campos) }, reason: e.motivo, ownerModule: base.id, moduleWritesOnly: def.soloModulo === true });
          creadas.push(clave);
          continue;
        }
        const actuales = (hay.schema as Schema).campos;
        const faltan = Object.keys(def.campos).filter((k) => !(k in actuales));
        if (faltan.length === 0) continue;
        const orden = (hay.schema as Schema).orden ?? Object.keys(actuales);
        const schema = { campos: { ...actuales, ...Object.fromEntries(faltan.map((k) => [k, def.campos[k]])) }, orden: [...orden, ...faltan] };
        await updateCollection(tx, { collectionId: hay.id, version: hay.version, reason: e.motivo, schema });
        campos_anadidos[clave] = faltan;
      }
      const { cambiados, archivados, editados } = await ponerAlDiaLosTableros(tx, e.area, e.motivo, e.automatico);
      return { creadas, campos_anadidos, tableros_cambiados: cambiados, tableros_archivados: archivados, tableros_editados: editados };
    },
  }),

  ...accionesDePlan,
  ...accionesDeCorreccion,
  ...accionesDePlaneacion,
  ...accionesDeMovimientos,
  ...accionesDeCierre,
  ...accionesDeRendimientos,
  ...accionesDeRetiro(dosLados),
  ...accionesDeTandas(dosLados),
  ...accionesDeSemanas,
  ...accionesDeAmigos(dosLados),
];
