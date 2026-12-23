import { randomUUID } from "node:crypto";
import { validateDashboard } from "@nodo/blocks";
import { DomainError, normalizeConcept } from "@nodo/core";
import { createArea, createCollection, createDashboard } from "@nodo/db";
import { type ActionContext, type ActionDef, camposDeDinero, defineAction } from "@nodo/plugin-sdk";
import { z } from "zod";
import { type Deseado, CADUCIDAD_DIAS, esPendiente, falta } from "./calculos.ts";
import { accionesDeConversion } from "./convertir-acciones.ts";
import { alta, archiva, area, bloquear, cambia, centavos, delArea, fecha, huella, id, moneda, monto, motivo, pesos, texto } from "./comun.ts";
import { PRIORIDADES, colecciones as definicion } from "./esquema.ts";
import { valorDeLaHora } from "./horas.ts";
import { type Datos, type Reg, hoyDe, leer, registroDe } from "./leer.ts";
import { leerOrigenDeHoras } from "./origen-de-horas.ts";
import { calcularResumen, enPesos } from "./resumen.ts";
import { verTablero } from "./tablero.ts";
import { tablerosDeseados } from "./tableros.ts";

// Las acciones de «Por comprar». Cada una escribe por la puerta de siempre (applyChange): motivo, versión, autoría y libro. Los montos
// llegan y salen en pesos; adentro todo es centavos enteros. Ninguna mueve dinero de nadie (anotan precios y compras), así que
// ninguna pide confirmación; la de «comprado» ofrece el gasto, pero no lo registra: «Por comprar» no escribe en otros módulos.

export const base = { id: "deseados", version: 1, colecciones: definicion, tableros: tablerosDeseados };

const prueba = camposDeDinero.prueba;
const version = z.number().int().positive().optional().describe("La versión que leíste: si cambió, responde «conflicto». Sin ella, se toma la actual.");
const deseadoRef = texto.describe("El deseo: su nombre (sin importar mayúsculas ni acentos) o su id.");
const salidaPrueba = { prueba: z.literal(true).optional() };
const textoOpcional = z.string().trim().min(1).max(200);

/** Siembra las colecciones (del módulo, con sus reglas en la base) y los tableros de «Por comprar» en un área. */
export async function sembrar(tx: ActionContext["tx"], areaId: string, razon: string) {
  const colecciones: Record<string, string> = {};
  for (const [clave, def] of Object.entries(definicion)) {
    const schema = { campos: def.campos, orden: Object.keys(def.campos) };
    colecciones[clave] = (await createCollection(tx, { areaId, key: clave, name: def.nombre, schema, reason: razon, ownerModule: "deseados", moduleWritesOnly: def.soloModulo === true })).id;
  }
  const tableros: string[] = [];
  for (const t of tablerosDeseados(colecciones)) tableros.push((await createDashboard(tx, { areaId, name: t.nombre, definition: validateDashboard(t.definicion), reason: razon })).id);
  return { colecciones, tableros };
}

async function ahora(ctx: ActionContext, areaId: string, hoyPedido?: string) {
  return { datos: await leer(ctx.tx, areaId), hoy: hoyPedido ?? (await hoyDe(ctx.tx)) };
}

type RegDeseado = Reg<Deseado & { nota: string | null }>;

/** Un deseo por su id o su nombre; si el nombre se repite entre uno pendiente y otros ya comprados, el pendiente. */
function deseadoDe(datos: Datos, quien: string, soloPendientes = true): RegDeseado {
  const nombre = (d: Deseado) => d.cosa;
  if (soloPendientes) {
    try {
      return registroDe(datos.deseados.filter((r) => esPendiente(r.d)), quien, nombre, "un deseo pendiente");
    } catch (error) {
      if (!(error instanceof DomainError && error.code === "no_existe")) throw error;
    }
  }
  return registroDe(datos.deseados, quien, nombre, "un deseo");
}

const candado = (ctx: ActionContext, clave: string) => ctx.tx.query("select pg_advisory_xact_lock(hashtextextended($1, 0))", [clave]);

/** Con el candado del registro, lo que haya hecho otra persona ya se ve: se vuelve a leer y se devuelve el registro fresco. */
async function fresco(ctx: ActionContext, areaId: string, registro: RegDeseado): Promise<{ datos: Datos; reg: RegDeseado }> {
  await bloquear(ctx.tx, registro.id);
  const datos = await leer(ctx.tx, areaId);
  return { datos, reg: datos.deseados.find((r) => r.id === registro.id) ?? registro };
}

const pesosONulo = (c: number | null): string | null => (c === null ? null : pesos(c));

export const acciones: ActionDef[] = [
  defineAction({
    id: "deseados.crear_deseados",
    descripcion: "Crea un área de «Por comprar» en un espacio, con sus colecciones (deseados, precios vistos, presupuesto) y sus tableros. Solo quien administra el espacio.",
    permiso: "definicion",
    agentes: false,
    entrada: z.strictObject({ espacio: id, nombre: z.string().trim().min(1).max(80).default("Por comprar"), motivo }),
    salida: z.object({ area: id, colecciones: z.record(z.string(), id), tableros: z.array(id) }),
    espacio: async (_, e) => e.espacio,
    ejemplo: (e) => ({ espacio: e.espacio, nombre: "Por comprar", motivo: "ejemplo" }),
    async ejecutar({ tx }, e) {
      const nueva = await createArea(tx, { workspaceId: e.espacio, name: e.nombre, module: base.id, reason: e.motivo });
      return { area: nueva.id, ...(await sembrar(tx, nueva.id, e.motivo)) };
    },
  }),

  defineAction({
    id: "deseados.resumen_deseados",
    descripcion:
      "Lo que la página muestra, ya calculado y por moneda: cuánto suma lo pendiente (entero y por prioridad), cada deseo con su descuento contra el precio normal, lo que le falta apartar y si su precio está sin confirmar, lo que bajó de precio, cuánto falta ahorrar y qué cabe en el presupuesto del mes. Con «campos», solo esas partes.",
    permiso: "leer",
    entrada: z.strictObject({
      area,
      campos: z.array(z.enum(["pendientes", "deseados", "bajadas", "ahorro", "sin_confirmar", "comprados_este_mes"])).optional().describe("Solo estas partes: cuesta menos."),
      hoy: fecha.optional().describe("Ver el resumen como si hoy fuera esta fecha."),
      caducidad_dias: z.number().int().min(1).max(365).default(CADUCIDAD_DIAS).describe("Cuántos días vale una revisión de precio antes de decir «sin confirmar»."),
    }),
    salida: z.record(z.string(), z.unknown()),
    area: delArea,
    ejemplo: (e) => ({ area: e.area }),
    async ejecutar(ctx, e) {
      const { datos, hoy } = await ahora(ctx, e.area, e.hoy);
      const r = calcularResumen(datos, hoy, e.caducidad_dias) as unknown as Record<string, unknown>;
      const pedido = e.campos ? Object.fromEntries([["hoy", r.hoy], ["moneda_principal", r.moneda_principal], ...e.campos.map((k) => [k, r[k]])]) : r;
      return enPesos(pedido) as Record<string, unknown>;
    },
  }),

  defineAction({
    id: "deseados.valor_de_la_hora",
    descripcion:
      "Cuánto vale una hora de trabajo de quien pregunta, para decir cuántas horas cuesta un deseo: la suma del neto de los recibos de nómina de los últimos 3 meses completos con recibo, entre las horas de esos periodos (las de los turnos reales; si no hay, las del horario o la jornada del empleo). Por moneda; no mezcla monedas. Se calcula con lo que quien pregunta puede leer en Trabajo: nadie ve el sueldo de otra persona y nada se guarda. Sin Trabajo, sin recibos o sin horas, dice qué falta.",
    permiso: "leer",
    entrada: z.strictObject({ area, hoy: fecha.optional().describe("Ver como si hoy fuera esta fecha.") }),
    salida: z.record(z.string(), z.unknown()),
    area: delArea,
    ejemplo: (e) => ({ area: e.area }),
    async ejecutar(ctx, e) {
      const hoy = e.hoy ?? (await hoyDe(ctx.tx));
      const origen = await leerOrigenDeHoras(ctx.tx, hoy);
      const r = valorDeLaHora({ hoy, ...origen });
      return enPesos({ hoy, sin_trabajo: !origen.hay_trabajo, ...r }) as Record<string, unknown>;
    },
  }),

  defineAction({
    id: "deseados.validar_deseados",
    descripcion: "Revisa «Por comprar» y avisa de lo raro: precios que llevan más de 30 días sin revisarse, un deseo apartado sin nada apartado, algo comprado sin precio, una fecha que ya pasó, un enlace que no es https. No cambia nada.",
    permiso: "leer",
    entrada: z.strictObject({ area }),
    salida: z.object({ errores: z.array(z.object({ mensaje: z.string(), registro: id.optional() })), avisos: z.array(z.object({ mensaje: z.string(), registro: id.optional() })) }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area }),
    async ejecutar(ctx, e) {
      const { datos, hoy } = await ahora(ctx, e.area);
      const errores: { mensaje: string; registro?: string }[] = [];
      const avisos: { mensaje: string; registro?: string }[] = [];
      const vivos = new Set(datos.deseados.map((d) => d.id));
      for (const p of datos.precios) if (!vivos.has(p.d.deseado)) errores.push({ mensaje: "un precio visto apunta a un deseo que ya no está", registro: p.id });
      const r = calcularResumen(datos, hoy);
      for (const s of r.sin_confirmar) avisos.push({ mensaje: s.dias === null ? `«${s.cosa}» tiene precio y nunca se revisó` : `el precio de «${s.cosa}» se revisó hace ${s.dias} días`, registro: s.deseado });
      for (const { id: rid, d } of datos.deseados) {
        if (d.estado === "Apartado" && !(d.ahorrado && d.ahorrado > 0)) avisos.push({ mensaje: `«${d.cosa}» está apartado y no dice cuánto hay apartado`, registro: rid });
        if (d.estado === "Comprado" && d.precio_pagado === null && d.precio === null) avisos.push({ mensaje: `«${d.cosa}» está comprado y no dice cuánto costó`, registro: rid });
        if (esPendiente(d) && d.cuando && d.cuando < hoy) avisos.push({ mensaje: `«${d.cosa}» era para el ${d.cuando}`, registro: rid });
        if (d.enlace && !/^https:\/\//.test(d.enlace)) avisos.push({ mensaje: `el enlace de «${d.cosa}» no es https: no se abre`, registro: rid });
      }
      return { errores, avisos };
    },
  }),

  defineAction({
    id: "deseados.ver_tablero_deseados",
    descripcion: "Un tablero de «Por comprar» con lo que pinta cada bloque, calculado en el momento desde quien lo pide (incluye los bloques que leen el resumen).",
    permiso: "leer",
    entrada: z.strictObject({ tablero: id, hoy: fecha.optional() }),
    salida: z.object({ tablero: id, nombre: z.string(), version: z.number().int(), definicion: z.record(z.string(), z.unknown()), datos: z.record(z.string(), z.looseObject({ estado: z.string() })) }),
    area: async ({ tx }, e) => (await tx.query("select area_id from dashboards where id = $1", [e.tablero])).rows[0]?.area_id ?? null,
    ejemplo: (e) => ({ tablero: e.tablero }),
    ejecutar: async ({ tx }, e) => (await verTablero(tx, e.tablero, e.hoy)) as never,
  }),

  // ---------- lo que se quiere ----------

  defineAction({
    id: "deseados.desear",
    descripcion:
      "Añade algo que quieres comprar, con su precio (en pesos, o en la moneda que digas), tienda, enlace https, prioridad y para quién o qué ocasión. Con precio, anota también el primer precio visto de hoy. Si ya hay un deseo pendiente con ese nombre, no lo repite y lo dice. Responde un «lote» que «deshacer_carga» devuelve entero.",
    permiso: "datos",
    prueba: true,
    entrada: z.strictObject({
      area,
      cosa: texto.describe("Qué quieres."),
      precio: monto.optional(),
      moneda: moneda.default("MXN"),
      normal: monto.optional().describe("El precio normal, si hoy está en oferta."),
      tienda: textoOpcional.optional(),
      enlace: z.string().trim().max(2000).optional().describe("Solo https. Se guarda y se muestra como texto; nadie lo visita desde Nodo."),
      foto: z.string().trim().max(2000).optional().describe("La dirección https de la foto misma (no de la página del producto): Nodo la baja una vez y la muestra en la galería. Con solo el enlace de la tienda, «leer_enlace» propone la foto. Un área convertida antes de las fotos pide «convertir_deseados» una vez."),
      prioridad: z.enum(PRIORIDADES).optional(),
      para: textoOpcional.optional().describe("Para quién o para qué ocasión."),
      cuando: fecha.optional().describe("Para qué fecha lo quieres."),
      objetivo: monto.optional().describe("Avísame si baja a este precio (en la moneda del deseo). El precio lo anota la persona: Nodo no vigila tiendas."),
      nota: z.string().trim().min(1).max(2000).optional(),
      huella,
      motivo,
      prueba,
    }),
    salida: z.object({ deseado: id, version: z.number().int(), repetido: z.boolean(), lote: id.nullable(), ...salidaPrueba }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, cosa: "Audífonos con cancelación", precio: "2899.00", motivo: "ejemplo" }),
    async ejecutar(ctx, e) {
      await candado(ctx, `deseados:desear:${e.area}:${normalizeConcept(e.cosa)}`);
      const { datos, hoy } = await ahora(ctx, e.area);
      const ya = datos.deseados.find((d) => esPendiente(d.d) && normalizeConcept(d.d.cosa) === normalizeConcept(e.cosa));
      if (ya) return { deseado: ya.id, version: ya.version, repetido: true, lote: null };
      const data: Record<string, unknown> = { cosa: e.cosa, moneda: e.moneda, estado: "Deseado", comprado: false };
      const precio = e.precio !== undefined ? centavos(e.precio, "precio") : null;
      if (precio !== null) Object.assign(data, { precio, revisado: hoy });
      if (e.normal !== undefined) data.normal = centavos(e.normal, "normal");
      if (e.objetivo !== undefined) data.objetivo = centavos(e.objetivo, "objetivo");
      for (const k of ["tienda", "enlace", "foto", "prioridad", "para", "cuando", "nota"] as const) if (e[k] !== undefined) data[k] = e[k];
      const lote = randomUUID();
      const hecho = await alta(ctx.tx, datos, "deseados", data, e.motivo, { huella: e.huella, lote });
      if (precio !== null && !hecho.repeated) await alta(ctx.tx, datos, "precios", { deseado: hecho.recordId, fecha: hoy, precio, moneda: e.moneda, ...(e.tienda ? { tienda: e.tienda } : {}) }, e.motivo, { lote });
      return { deseado: hecho.recordId, version: hecho.record.version, repetido: hecho.repeated, lote: hecho.repeated ? null : lote };
    },
  }),

  defineAction({
    id: "deseados.cambiar_deseado",
    descripcion: "Cambia un deseo: su nombre, su precio normal, el precio al que quieres que se te avise (objetivo), la tienda, el enlace (solo https), su foto (la dirección https de la imagen), la prioridad, para quién, para qué fecha o la nota; con null quitas lo que no necesita. El precio no va aquí: se anota con «anotar_precio» para que quede su historia.",
    permiso: "datos",
    prueba: true,
    entrada: z.strictObject({
      area,
      deseado: deseadoRef,
      cosa: texto.optional(),
      normal: monto.nullable().optional(),
      tienda: textoOpcional.nullable().optional(),
      enlace: z.string().trim().max(2000).nullable().optional(),
      foto: z.string().trim().max(2000).nullable().optional().describe("La dirección https de la foto misma; con null la quitas."),
      prioridad: z.enum(PRIORIDADES).nullable().optional(),
      para: textoOpcional.nullable().optional(),
      cuando: fecha.nullable().optional(),
      objetivo: monto.nullable().optional().describe("Avísame si baja a este precio; con null lo quitas."),
      nota: z.string().trim().min(1).max(2000).nullable().optional(),
      version,
      motivo,
      prueba,
    }),
    salida: z.object({ deseado: id, version: z.number().int(), cambios: z.array(z.string()), ...salidaPrueba }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, deseado: "Audífonos con cancelación", prioridad: "Alta" as const, motivo: "ejemplo" }),
    async ejecutar(ctx, e) {
      const { datos, reg } = await fresco(ctx, e.area, deseadoDe(await leer(ctx.tx, e.area), e.deseado, false));
      const patch: Record<string, unknown> = {};
      for (const k of ["cosa", "tienda", "enlace", "foto", "prioridad", "para", "cuando", "nota"] as const) if (e[k] !== undefined) patch[k] = e[k];
      if (e.normal !== undefined) patch.normal = e.normal === null ? null : centavos(e.normal, "normal");
      if (e.objetivo !== undefined) patch.objetivo = e.objetivo === null ? null : centavos(e.objetivo, "objetivo");
      if (!Object.keys(patch).length) throw new DomainError("invalido", "no cambias nada: manda al menos uno de cosa, normal, objetivo, tienda, enlace, foto, prioridad, para, cuando o nota");
      const hecho = await cambia(ctx.tx, datos, "deseados", reg.id, e.version ?? reg.version, patch, e.motivo);
      return { deseado: reg.id, version: hecho.record.version, cambios: Object.keys(patch) };
    },
  }),

  // ---------- el seguimiento del precio ----------

  defineAction({
    id: "deseados.anotar_precio",
    descripcion:
      "Anota un precio visto de un deseo (con su tienda y fecha) y, si es el más reciente, lo deja como el precio actual y como revisado. Sin «precio» confirma el actual: anota que hoy sigue costando lo mismo. Si ese día y esa tienda ya tenían un precio, lo corrige. Responde si bajó contra el precio anterior de la misma tienda y si es el más bajo que se ha visto. Nadie visita la tienda: el precio lo trae quien lo vio.",
    permiso: "datos",
    prueba: true,
    entrada: z.strictObject({
      area,
      deseado: deseadoRef,
      precio: monto.optional().describe("Lo que viste. Sin él, se confirma el precio actual."),
      fecha: fecha.optional().describe("El día en que lo viste; por omisión, hoy."),
      tienda: textoOpcional.optional().describe("Dónde lo viste; por omisión, la tienda del deseo."),
      nota: z.string().trim().min(1).max(500).optional(),
      version,
      motivo,
      prueba,
    }),
    salida: z.object({
      deseado: id,
      version: z.number().int(),
      precio_anterior: z.string().nullable(),
      precio: z.string(),
      moneda: z.string(),
      ya_estaba: z.boolean().describe("true si ese día y esa tienda ya tenían ese precio y no se escribió nada."),
      corregido: z.boolean(),
      baja: z.object({ antes: z.string(), ahora: z.string(), pct: z.number() }).nullable(),
      minimo_historico: z.boolean(),
      lote: id.nullable(),
      ...salidaPrueba,
    }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, deseado: "Audífonos con cancelación", precio: "2799.00", motivo: "ejemplo" }),
    async ejecutar(ctx, e) {
      const { datos, hoy } = await ahora(ctx, e.area);
      const { datos: d, reg } = await fresco(ctx, e.area, deseadoDe(datos, e.deseado));
      const nuevo = e.precio !== undefined ? centavos(e.precio, "precio") : reg.d.precio;
      if (nuevo === null) throw new DomainError("invalido", "ese deseo aún no tiene precio que confirmar: manda «precio»");
      const dia = e.fecha ?? hoy;
      const tienda = e.tienda ?? reg.d.tienda ?? null;
      const suyos = d.precios.filter((p) => p.d.deseado === reg.id && p.d.moneda === reg.d.moneda);
      const misma = suyos.find((p) => p.d.fecha === dia && (p.d.tienda ?? "") === (tienda ?? ""));
      const lote = randomUUID();
      const anterior = suyos.filter((p) => (p.d.tienda ?? "") === (tienda ?? "") && p.d.fecha < dia).sort((a, b) => a.d.fecha.localeCompare(b.d.fecha)).at(-1);
      const todos = [...suyos.filter((p) => p.id !== misma?.id).map((p) => p.d.precio), nuevo];
      const comun = { deseado: reg.id, precio_anterior: pesosONulo(reg.d.precio), precio: pesos(nuevo), moneda: reg.d.moneda, baja: anterior && nuevo < anterior.d.precio ? { antes: pesos(anterior.d.precio), ahora: pesos(nuevo), pct: Math.round(((anterior.d.precio - nuevo) / anterior.d.precio) * 1000) / 10 } : null, minimo_historico: todos.length > 1 && nuevo <= Math.min(...todos) };
      const igual = misma !== undefined && misma.d.precio === nuevo && !e.nota;
      const alDia = (reg.d.revisado ?? "") >= dia && reg.d.precio === nuevo;
      if (igual && alDia) return { ...comun, version: reg.version, ya_estaba: true, corregido: false, lote: null };
      if (misma && !igual) await cambia(ctx.tx, d, "precios", misma.id, misma.version, { precio: nuevo, ...(e.nota ? { nota: e.nota } : {}) }, e.motivo, lote);
      else if (!misma) await alta(ctx.tx, d, "precios", { deseado: reg.id, fecha: dia, precio: nuevo, moneda: reg.d.moneda, ...(tienda ? { tienda } : {}), ...(e.nota ? { nota: e.nota } : {}) }, e.motivo, { lote });
      // el precio actual y su revisión son los de la anotación más reciente
      let v = reg.version;
      if ((reg.d.revisado ?? "") <= dia && (reg.d.precio !== nuevo || reg.d.revisado !== dia)) v = (await cambia(ctx.tx, d, "deseados", reg.id, e.version ?? reg.version, { precio: nuevo, revisado: dia }, e.motivo, lote)).record.version;
      return { ...comun, version: v, ya_estaba: false, corregido: misma !== undefined && misma.d.precio !== nuevo, lote };
    },
  }),

  defineAction({
    id: "deseados.fijar_presupuesto",
    descripcion: "Fija cuánto puedes gastar al mes en lo que deseas, en una moneda; rige desde su fecha (por omisión hoy) y hasta que fijes otro. Si ya hay uno con esa fecha y moneda, lo corrige.",
    permiso: "datos",
    prueba: true,
    entrada: z.strictObject({ area, monto: monto.describe("Lo que puedes gastar al mes, en pesos."), moneda: moneda.default("MXN"), desde: fecha.optional().describe("Desde cuándo rige; por omisión, hoy."), nota: z.string().trim().min(1).max(500).optional(), motivo, prueba }),
    salida: z.object({ presupuesto: id, version: z.number().int(), monto: z.string(), moneda: z.string(), desde: z.string(), corregido: z.boolean(), ...salidaPrueba }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, monto: "1500.00", motivo: "ejemplo" }),
    async ejecutar(ctx, e) {
      const { datos, hoy } = await ahora(ctx, e.area);
      const desde = e.desde ?? hoy;
      const centavosMes = centavos(e.monto, "monto");
      await candado(ctx, `deseados:presupuesto:${e.area}:${desde}:${e.moneda}`);
      const ya = (await leer(ctx.tx, e.area)).presupuestos.find((p) => p.d.desde === desde && p.d.moneda === e.moneda);
      const salida = { monto: pesos(centavosMes), moneda: e.moneda, desde };
      if (ya) {
        const hecho = await cambia(ctx.tx, datos, "presupuestos", ya.id, ya.version, { monto: centavosMes, ...(e.nota ? { nota: e.nota } : {}) }, e.motivo);
        return { presupuesto: ya.id, version: hecho.record.version, corregido: true, ...salida };
      }
      const hecho = await alta(ctx.tx, datos, "presupuestos", { desde, monto: centavosMes, moneda: e.moneda, ...(e.nota ? { nota: e.nota } : {}) }, e.motivo);
      return { presupuesto: hecho.recordId, version: hecho.record.version, corregido: false, ...salida };
    },
  }),

  // ---------- apartar, comprar, descartar ----------

  defineAction({
    id: "deseados.apartar",
    descripcion: "Anota cuánto llevas guardado para un deseo (el total, no lo que sumas hoy): con algo apartado pasa a «Apartado»; con 0 vuelve a «Deseado». Responde cuánto falta. No puede pasar de su precio.",
    permiso: "datos",
    prueba: true,
    entrada: z.strictObject({ area, deseado: deseadoRef, ahorrado: monto.describe("Todo lo que llevas apartado para esto, en pesos; 0 para quitarlo."), version, motivo, prueba }),
    salida: z.object({ deseado: id, version: z.number().int(), estado: z.string(), ahorrado: z.string(), falta: z.string().nullable(), completo: z.boolean(), ...salidaPrueba }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, deseado: "Audífonos con cancelación", ahorrado: "1000.00", motivo: "ejemplo" }),
    async ejecutar(ctx, e) {
      const { datos, reg } = await fresco(ctx, e.area, deseadoDe(await leer(ctx.tx, e.area), e.deseado));
      if (!esPendiente(reg.d)) throw new DomainError("invalido", `«${reg.d.cosa}» ya está ${reg.d.estado === "Comprado" ? "comprado" : "descartado"}: no se aparta`);
      const c = centavos(e.ahorrado, "ahorrado", true);
      if (reg.d.precio !== null && c > reg.d.precio) throw new DomainError("invalido", `lo apartado (${pesos(c)}) pasa del precio (${pesos(reg.d.precio)})`);
      const estado = c > 0 ? "Apartado" : "Deseado";
      const hecho = await cambia(ctx.tx, datos, "deseados", reg.id, e.version ?? reg.version, { ahorrado: c, estado }, e.motivo);
      const f = falta({ precio: reg.d.precio, ahorrado: c });
      return { deseado: reg.id, version: hecho.record.version, estado, ahorrado: pesos(c), falta: pesosONulo(f), completo: f === 0 };
    },
  }),

  defineAction({
    id: "deseados.comprado",
    descripcion:
      "Marca un deseo como comprado, con lo que pagaste (por omisión su precio) y la fecha; con «comprado: false» lo regresa a deseado. Responde un «gasto_sugerido» (concepto, monto, moneda, fecha y huella) por si quieres registrar el gasto: «Por comprar» no escribe en Finanzas; la persona elige el área y la cuenta y lo registra con «registrar_movimiento» de Finanzas, que pide su propia confirmación. Si ya estaba así, no escribe nada.",
    permiso: "datos",
    prueba: true,
    entrada: z.strictObject({ area, deseado: deseadoRef, precio_pagado: monto.optional().describe("Lo que pagaste; por omisión, el precio del deseo."), fecha: fecha.optional().describe("El día de la compra; por omisión, hoy."), comprado: z.boolean().default(true), version, motivo, prueba }),
    salida: z.object({
      deseado: id,
      version: z.number().int(),
      cosa: z.string(),
      ya_estaba: z.boolean(),
      estado: z.string(),
      comprado_el: z.string().nullable(),
      precio_pagado: z.string().nullable(),
      moneda: z.string(),
      gasto_sugerido: z.object({ concepto: z.string(), monto: z.string(), moneda: z.string(), fecha: z.string(), huella: z.string() }).nullable(),
      ...salidaPrueba,
    }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, deseado: "Audífonos con cancelación", motivo: "ejemplo" }),
    async ejecutar(ctx, e) {
      const { datos, reg } = await fresco(ctx, e.area, deseadoDe(await leer(ctx.tx, e.area), e.deseado, e.comprado));
      const dia = e.fecha ?? (await hoyDe(ctx.tx));
      const dice = (r: RegDeseado, ya: boolean, v: number) => {
        const pagado = r.d.precio_pagado;
        const sugerido = r.d.estado === "Comprado" && (pagado ?? r.d.precio) !== null;
        return { deseado: r.id, version: v, cosa: r.d.cosa, ya_estaba: ya, estado: r.d.estado, comprado_el: r.d.comprado_el, precio_pagado: pesosONulo(pagado), moneda: r.d.moneda, gasto_sugerido: sugerido ? { concepto: r.d.cosa, monto: pesos((pagado ?? r.d.precio)!), moneda: r.d.moneda, fecha: r.d.comprado_el ?? dia, huella: `deseado|${r.id}` } : null };
      };
      if (e.comprado) {
        if (reg.d.estado === "Comprado") return dice(reg, true, reg.version);
        if (reg.d.estado === "Descartado") throw new DomainError("invalido", `«${reg.d.cosa}» está descartado: devuélvelo a deseado antes de comprarlo`);
        const pagado = e.precio_pagado !== undefined ? centavos(e.precio_pagado, "precio_pagado") : (reg.d.precio_pagado ?? reg.d.precio);
        const patch = { estado: "Comprado", comprado: true, comprado_el: dia, ...(pagado !== null ? { precio_pagado: pagado } : {}) };
        const hecho = await cambia(ctx.tx, datos, "deseados", reg.id, e.version ?? reg.version, patch, e.motivo);
        return dice({ ...reg, d: { ...reg.d, estado: "Comprado", comprado_el: dia, precio_pagado: pagado } }, false, hecho.record.version);
      }
      if (reg.d.estado !== "Comprado") return dice(reg, true, reg.version);
      const hecho = await cambia(ctx.tx, datos, "deseados", reg.id, e.version ?? reg.version, { estado: (reg.d.ahorrado ?? 0) > 0 ? "Apartado" : "Deseado", comprado: false, comprado_el: null, precio_pagado: null }, e.motivo);
      return dice({ ...reg, d: { ...reg.d, estado: (reg.d.ahorrado ?? 0) > 0 ? "Apartado" : "Deseado", comprado_el: null, precio_pagado: null } }, false, hecho.record.version);
    },
  }),

  defineAction({
    id: "deseados.descartar",
    descripcion: "Descarta un deseo (ya no lo quieres; queda en la lista de descartados y no cuenta en lo pendiente) o, con «descartado: false», lo regresa a deseado. Si ya estaba así, no escribe nada.",
    permiso: "datos",
    prueba: true,
    entrada: z.strictObject({ area, deseado: deseadoRef, descartado: z.boolean().default(true), version, motivo, prueba }),
    salida: z.object({ deseado: id, version: z.number().int(), cosa: z.string(), estado: z.string(), ya_estaba: z.boolean(), ...salidaPrueba }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, deseado: "Audífonos con cancelación", motivo: "ejemplo" }),
    async ejecutar(ctx, e) {
      const { datos, reg } = await fresco(ctx, e.area, deseadoDe(await leer(ctx.tx, e.area), e.deseado, e.descartado));
      const dice = (estado: string, ya: boolean, v: number) => ({ deseado: reg.id, version: v, cosa: reg.d.cosa, estado, ya_estaba: ya });
      if (reg.d.estado === "Comprado") throw new DomainError("invalido", `«${reg.d.cosa}» ya está comprado: no se descarta`);
      if (e.descartado === (reg.d.estado === "Descartado")) return dice(reg.d.estado, true, reg.version);
      const estado = e.descartado ? "Descartado" : (reg.d.ahorrado ?? 0) > 0 ? "Apartado" : "Deseado";
      const hecho = await cambia(ctx.tx, datos, "deseados", reg.id, e.version ?? reg.version, { estado }, e.motivo);
      return dice(estado, false, hecho.record.version);
    },
  }),

  defineAction({
    id: "deseados.archivar_deseado",
    descripcion: "Archiva un deseo con todos sus precios vistos en una sola operación, con un «lote» que «deshacer_carga» devuelve entero. Nada se borra. Para dejar de quererlo sin perder su historia, mejor «descartar».",
    permiso: "datos",
    prueba: true,
    entrada: z.strictObject({ area, deseado: deseadoRef, motivo, prueba }),
    salida: z.object({ deseado: id, lote: id, precios_archivados: z.number().int(), ...salidaPrueba }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, deseado: "Audífonos con cancelación", motivo: "ejemplo" }),
    async ejecutar(ctx, e) {
      const { datos, reg } = await fresco(ctx, e.area, deseadoDe(await leer(ctx.tx, e.area), e.deseado, false));
      const lote = randomUUID();
      const precios = datos.precios.filter((p) => p.d.deseado === reg.id);
      for (const p of precios) await archiva(ctx.tx, datos, "precios", p.id, p.version, e.motivo, lote);
      await archiva(ctx.tx, datos, "deseados", reg.id, reg.version, e.motivo, lote);
      return { deseado: reg.id, lote, precios_archivados: precios.length };
    },
  }),

  ...accionesDeConversion,
];
