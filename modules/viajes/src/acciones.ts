import { randomUUID } from "node:crypto";
import { validateDashboard } from "@nodo/blocks";
import { DomainError, isHttpsUrl, normalizeConcept } from "@nodo/core";
import { createArea, createCollection, createDashboard } from "@nodo/db";
import { type ActionContext, type ActionDef, automatico, camposDeDinero, defineAction } from "@nodo/plugin-sdk";
import { z } from "zod";
import { ponerAlDia } from "./actualizar.ts";
import { type Viaje, listaSugerida } from "./calculos.ts";
import { alta, archiva, area, bloquear, cambia, centavos, delArea, fecha, huella, id, moneda, monto, motivo, pesos, texto } from "./comun.ts";
import { CATEGORIAS_DE_EQUIPAJE, CATEGORIAS_DE_GASTO, DESTINOS, ESTADOS, TIPOS_DE_PARADA, colecciones as definicion } from "./esquema.ts";
import { type Datos, type Reg, documentosDeViaje, hoyDe, leer, registroDe } from "./leer.ts";
import { calcularResumen, enPesos, viajeResumen } from "./resumen.ts";
import { tablerosViajes } from "./tableros.ts";

// Las acciones de Viajes. Cada una escribe por la puerta de siempre (applyChange): motivo, versión, autoría y libro. Los montos llegan y
// salen en pesos; adentro todo es centavos enteros. Ninguna escribe en Finanzas: la que anota un gasto responde un «gasto_sugerido».

export const base = { id: "viajes", version: 1, colecciones: definicion, tableros: tablerosViajes };

const prueba = camposDeDinero.prueba;
const version = z.number().int().positive().optional().describe("La versión que leíste: si cambió, responde «conflicto». Sin ella, se toma la actual.");
const viajeRef = texto.describe("El viaje: su destino (sin importar mayúsculas ni acentos) o su id.");
const textoOpcional = z.string().trim().min(1).max(200);
const notaTexto = z.string().trim().min(1).max(2000);
const hora = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "la hora va como HH:MM, por ejemplo 09:30");
const salidaPrueba = { prueba: z.literal(true).optional() };

/** Siembra las colecciones (del módulo) y los tableros de Viajes en un área. */
export async function sembrar(tx: ActionContext["tx"], areaId: string, razon: string) {
  const colecciones: Record<string, string> = {};
  for (const [clave, def] of Object.entries(definicion)) {
    const schema = { campos: def.campos, orden: Object.keys(def.campos) };
    colecciones[clave] = (await createCollection(tx, { areaId, key: clave, name: def.nombre, schema, reason: razon, ownerModule: "viajes", moduleWritesOnly: def.soloModulo === true })).id;
  }
  const tableros: string[] = [];
  for (const t of tablerosViajes(colecciones)) tableros.push((await createDashboard(tx, { areaId, name: t.nombre, definition: validateDashboard(t.definicion), reason: razon })).id);
  return { colecciones, tableros };
}

const candado = (ctx: ActionContext, clave: string) => ctx.tx.query("select pg_advisory_xact_lock(hashtextextended($1, 0))", [clave]);
const viajeDe = (datos: Datos, quien: string): Reg<Viaje> => registroDe(datos.viajes, quien, (d) => d.destino, "un viaje");
const sinNada = (cambios: object) => {
  if (!Object.keys(cambios).length) throw new DomainError("invalido", "no cambias nada: manda al menos un campo");
};
const quitar = (o: Record<string, unknown>): Record<string, unknown> => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined));

function comprobarFechas(salida: string | null, regreso: string | null) {
  if (salida && regreso && regreso < salida) throw new DomainError("invalido", "el regreso no puede ser antes de la salida");
}

export const acciones: ActionDef[] = [
  defineAction({
    id: "viajes.crear_viajes",
    descripcion: "Crea un área de Viajes en un espacio, con sus colecciones (viajes, itinerario, equipaje y gastos) y sus tableros. Solo quien administra el espacio.",
    permiso: "definicion",
    agentes: false,
    entrada: z.strictObject({ espacio: id, nombre: z.string().trim().min(1).max(80).default("Viajes"), motivo }),
    salida: z.object({ area: id, colecciones: z.record(z.string(), id), tableros: z.array(id) }),
    espacio: async (_, e) => e.espacio,
    ejemplo: (e) => ({ espacio: e.espacio, nombre: "Viajes", motivo: "ejemplo" }),
    async ejecutar({ tx }, e) {
      const nueva = await createArea(tx, { workspaceId: e.espacio, name: e.nombre, module: base.id, reason: e.motivo });
      return { area: nueva.id, ...(await sembrar(tx, nueva.id, e.motivo)) };
    },
  }),

  defineAction({
    id: "viajes.actualizar_viajes",
    descripcion: "Pone al día los tableros de un área de Viajes con los de la versión actual: los que nadie editó se reemplazan, los editados se conservan y el nuevo se añade aparte como «(nuevo)», y los que faltan se crean. No toca datos.",
    permiso: "definicion",
    agentes: false,
    entrada: z.strictObject({ area, motivo, automatico }),
    salida: z.object({ reemplazados: z.array(z.string()), anadidos: z.array(z.string()), conservados: z.array(z.string()) }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, motivo: "ejemplo" }),
    ejecutar: async ({ tx }, e) => ponerAlDia(tx, e.area, e.motivo, e.automatico),
  }),

  defineAction({
    id: "viajes.resumen_viajes",
    descripcion:
      "La portada de los viajes del área, ya calculada: por viaje, su fase (soñado, por venir, en curso o pasado), los días que faltan, el presupuesto contra lo gastado por categoría (cada moneda aparte), la maleta, lo que sale hoy del itinerario y lo que falta para salir (reservas, equipaje y, si quien pide es la propia persona, su pasaporte o su visa frente al regreso); «proximo» es el viaje que sigue. Una llave nunca lee los documentos de la persona.",
    permiso: "leer",
    entrada: z.strictObject({
      area,
      campos: z.array(z.enum(["viajes"])).optional().describe("Solo esta parte: cuesta menos."),
      hoy: fecha.optional().describe("Ver el resumen como si hoy fuera esta fecha."),
    }),
    salida: z.record(z.string(), z.unknown()),
    area: delArea,
    ejemplo: (e) => ({ area: e.area }),
    async ejecutar(ctx, e) {
      const datos = await leer(ctx.tx, e.area);
      const hoy = e.hoy ?? (await hoyDe(ctx.tx));
      const docs = ctx.keyId === undefined ? await documentosDeViaje(ctx.tx) : null;
      return enPesos(calcularResumen(datos, hoy, docs)) as Record<string, unknown>;
    },
  }),

  defineAction({
    id: "viajes.ficha_viaje",
    descripcion: "Todo de un viaje: lo del resumen (fase, días, presupuesto por categoría, maleta, lo que falta) más sus paradas día por día, las cosas de la maleta, sus gastos y su nota. Los documentos solo se cruzan si quien pide es la propia persona.",
    permiso: "leer",
    entrada: z.strictObject({ area, viaje: viajeRef, hoy: fecha.optional() }),
    salida: z.record(z.string(), z.unknown()),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, viaje: "Oaxaca" }),
    async ejecutar(ctx, e) {
      const datos = await leer(ctx.tx, e.area);
      const hoy = e.hoy ?? (await hoyDe(ctx.tx));
      const v = viajeDe(datos, e.viaje);
      const docs = ctx.keyId === undefined ? await documentosDeViaje(ctx.tx) : null;
      const de = <T extends { viaje: string }>(l: Reg<T>[]) => l.filter((x) => x.d.viaje === v.id);
      const orden = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
      return enPesos({
        hoy,
        viaje: viajeResumen(datos, v, hoy, docs),
        nota: v.d.nota,
        paradas: de(datos.itinerario).sort((a, b) => orden(`${a.d.dia} ${a.d.hora ?? "99"}`, `${b.d.dia} ${b.d.hora ?? "99"}`)).map((p) => ({ id: p.id, version: p.version, dia: p.d.dia, hora: p.d.hora, que: p.d.que, lugar: p.d.lugar, tipo: p.d.tipo, clave: p.d.clave, costo: p.d.costo, enlace: p.d.enlace, moneda: p.d.moneda })),
        equipaje: de(datos.equipaje).sort((a, b) => orden(a.d.categoria + a.d.cosa, b.d.categoria + b.d.cosa)).map((c) => ({ id: c.id, version: c.version, cosa: c.d.cosa, categoria: c.d.categoria, cantidad: c.d.cantidad, empacado: c.d.empacado })),
        gastos: de(datos.gastos).sort((a, b) => orden(b.d.fecha, a.d.fecha)).map((g) => ({ id: g.id, version: g.version, concepto: g.d.concepto, categoria: g.d.categoria, monto: g.d.monto, moneda: g.d.moneda, fecha: g.d.fecha })),
      }) as Record<string, unknown>;
    },
  }),

  defineAction({
    id: "viajes.definir_viaje",
    descripcion:
      "Crea un viaje o cambia uno: destino, país o ciudad, salida, regreso, estado (Soñado, Planeando, Reservado, En curso o Hecho), cómo es el destino (Playa, Ciudad, Montaña, Pueblo, Bosque o Nieve, para su dibujo), moneda (MXN o USD), presupuesto en pesos y una nota. Sin fechas es un viaje soñado. Si ya hay un viaje al mismo destino con la misma salida, no se duplica. La moneda no cambia si ya hay gastos.",
    permiso: "datos",
    prueba: true,
    entrada: z.strictObject({
      area,
      viaje: viajeRef.optional().describe("El viaje a cambiar; sin él, se crea uno."),
      destino: texto.optional(),
      pais: textoOpcional.nullable().optional(),
      salida: fecha.nullable().optional(),
      regreso: fecha.nullable().optional(),
      estado: z.enum(ESTADOS).optional(),
      tipo_destino: z.enum(DESTINOS).nullable().optional(),
      moneda: moneda.optional(),
      presupuesto: monto.nullable().optional().describe("Lo que calculas gastar, en pesos (o en la moneda del viaje)."),
      nota: notaTexto.nullable().optional(),
      version,
      huella,
      motivo,
      prueba,
    }),
    salida: z.object({ viaje: id, version: z.number().int(), creado: z.boolean(), repetido: z.boolean(), cambios: z.array(z.string()), ...salidaPrueba }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, destino: "Oaxaca", salida: "2027-02-10", regreso: "2027-02-15", tipo_destino: "Pueblo" as const, moneda: "MXN" as const, presupuesto: "12000.00", motivo: "ejemplo" }),
    async ejecutar(ctx, e) {
      const campos: Record<string, unknown> = quitar({ destino: e.destino, pais: e.pais, salida: e.salida, regreso: e.regreso, estado: e.estado, tipo_destino: e.tipo_destino, moneda: e.moneda, nota: e.nota });
      if (e.presupuesto !== undefined) campos.presupuesto = e.presupuesto === null ? null : centavos(e.presupuesto, "presupuesto", true);
      if (e.viaje === undefined) {
        if (e.destino === undefined) throw new DomainError("invalido", "para crear un viaje manda su «destino»");
        await candado(ctx, `viajes:definir:${e.area}:${normalizeConcept(e.destino)}:${e.salida ?? ""}`);
        const datos = await leer(ctx.tx, e.area);
        comprobarFechas(e.salida ?? null, e.regreso ?? null);
        const igual = datos.viajes.find((v) => normalizeConcept(v.d.destino) === normalizeConcept(e.destino!) && (v.d.salida ?? "") === (e.salida ?? ""));
        if (igual) return { viaje: igual.id, version: igual.version, creado: false, repetido: true, cambios: [] };
        const hecho = await alta(ctx.tx, datos, "viajes", { moneda: "MXN", estado: e.salida ? "Planeando" : "Soñado", ...campos }, e.motivo, { huella: e.huella });
        return { viaje: hecho.recordId, version: hecho.record.version, creado: !hecho.repeated, repetido: hecho.repeated, cambios: Object.keys(campos) };
      }
      const previo = viajeDe(await leer(ctx.tx, e.area), e.viaje);
      await bloquear(ctx.tx, previo.id);
      const datos = await leer(ctx.tx, e.area);
      const reg = datos.viajes.find((v) => v.id === previo.id)!;
      sinNada(campos);
      comprobarFechas(e.salida === undefined ? reg.d.salida : e.salida, e.regreso === undefined ? reg.d.regreso : e.regreso);
      if (e.moneda !== undefined && e.moneda !== reg.d.moneda && (datos.gastos.some((g) => g.d.viaje === reg.id) || datos.itinerario.some((p) => p.d.viaje === reg.id && p.d.costo !== null))) throw new DomainError("invalido", "este viaje ya tiene gastos o costos: su moneda no cambia");
      const hecho = await cambia(ctx.tx, datos, "viajes", reg.id, e.version ?? reg.version, campos, e.motivo);
      return { viaje: reg.id, version: hecho.record.version, creado: false, repetido: false, cambios: Object.keys(campos) };
    },
  }),

  defineAction({
    id: "viajes.anotar_itinerario",
    descripcion:
      "Anota una parada del itinerario de un viaje (día, hora, qué, lugar, tipo: vuelo, autobús, tren, auto, hospedaje, comida, actividad u otro, clave de reserva, costo previsto y enlace) o cambia una («parada» con su id). El día debe caer dentro de las fechas del viaje si las tiene. Repetir la misma parada no la duplica. El costo previsto solo informa: lo gastado se anota con «anotar_gasto».",
    permiso: "datos",
    prueba: true,
    entrada: z.strictObject({
      area,
      viaje: viajeRef,
      parada: id.optional().describe("La parada a cambiar; sin ella, se crea una."),
      dia: fecha.optional(),
      hora: hora.nullable().optional(),
      que: texto.optional(),
      lugar: textoOpcional.nullable().optional(),
      tipo: z.enum(TIPOS_DE_PARADA).optional(),
      clave: z.string().trim().min(1).max(40).nullable().optional().describe("La clave o código de reserva."),
      costo: monto.nullable().optional(),
      enlace: z.string().trim().max(2000).nullable().optional().describe("Una dirección https."),
      version,
      huella,
      motivo,
      prueba,
    }),
    salida: z.object({ parada: id, version: z.number().int(), creado: z.boolean(), repetido: z.boolean(), ...salidaPrueba }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, viaje: "Oaxaca", dia: "2027-02-10", hora: "09:30", que: "Vuelo a Oaxaca", tipo: "vuelo" as const, motivo: "ejemplo" }),
    async ejecutar(ctx, e) {
      if (e.enlace != null && !isHttpsUrl(e.enlace)) throw new DomainError("invalido", "«enlace» es una dirección https completa y sin espacios");
      const datos0 = await leer(ctx.tx, e.area);
      const v = viajeDe(datos0, e.viaje);
      await bloquear(ctx.tx, v.id);
      const datos = await leer(ctx.tx, e.area);
      const campos: Record<string, unknown> = quitar({ dia: e.dia, hora: e.hora, que: e.que, lugar: e.lugar, tipo: e.tipo, clave: e.clave, enlace: e.enlace });
      if (e.costo !== undefined) campos.costo = e.costo === null ? null : centavos(e.costo, "costo", true);
      const fuera = (dia: string) => (v.d.salida && dia < v.d.salida) || (v.d.regreso && dia > v.d.regreso);
      if (e.parada === undefined) {
        if (e.dia === undefined || e.que === undefined) throw new DomainError("invalido", "para anotar una parada manda su «dia» y «que»");
        if (fuera(e.dia)) throw new DomainError("invalido", `ese día queda fuera del viaje (${v.d.salida ?? "?"} al ${v.d.regreso ?? "?"})`);
        const repetida = datos.itinerario.find((p) => p.d.viaje === v.id && p.d.dia === e.dia && (p.d.hora ?? "") === (e.hora ?? "") && normalizeConcept(p.d.que) === normalizeConcept(e.que!));
        if (repetida) return { parada: repetida.id, version: repetida.version, creado: false, repetido: true };
        const hecho = await alta(ctx.tx, datos, "itinerario", { viaje: v.id, tipo: "actividad", moneda: v.d.moneda, ...campos }, e.motivo, { huella: e.huella });
        return { parada: hecho.recordId, version: hecho.record.version, creado: !hecho.repeated, repetido: hecho.repeated };
      }
      const p = datos.itinerario.find((x) => x.id === e.parada && x.d.viaje === v.id);
      if (!p) throw new DomainError("no_existe", "esa parada no está en ese viaje");
      sinNada(campos);
      if (e.dia !== undefined && fuera(e.dia)) throw new DomainError("invalido", `ese día queda fuera del viaje (${v.d.salida ?? "?"} al ${v.d.regreso ?? "?"})`);
      const hecho = await cambia(ctx.tx, datos, "itinerario", p.id, e.version ?? p.version, campos, e.motivo);
      return { parada: p.id, version: hecho.record.version, creado: false, repetido: false };
    },
  }),

  defineAction({
    id: "viajes.anadir_equipaje",
    descripcion:
      "Añade cosas a la lista de equipaje de un viaje: sueltas en «cosas» (con categoría y cantidad) o, con «sugerida: true», una lista de partida corta y fija según los días del viaje y cómo es el destino, que la persona edita después. Lo que ya está en la lista (por nombre) no se repite.",
    permiso: "datos",
    prueba: true,
    entrada: z.strictObject({
      area,
      viaje: viajeRef,
      cosas: z.array(z.strictObject({ cosa: texto, categoria: z.enum(CATEGORIAS_DE_EQUIPAJE).default("Otro"), cantidad: z.number().int().min(1).max(99).default(1) })).max(60).optional(),
      sugerida: z.boolean().default(false).describe("true: añade la lista de partida."),
      motivo,
      prueba,
    }),
    salida: z.object({ anadidas: z.array(z.object({ cosa: id, nombre: z.string() })), ya_estaban: z.array(z.string()), lote: id.nullable(), ...salidaPrueba }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, viaje: "Oaxaca", sugerida: true, motivo: "ejemplo" }),
    async ejecutar(ctx, e) {
      if (!e.sugerida && !e.cosas?.length) throw new DomainError("invalido", "manda «cosas» o pide la lista «sugerida»");
      const datos0 = await leer(ctx.tx, e.area);
      const v = viajeDe(datos0, e.viaje);
      await bloquear(ctx.tx, v.id);
      const datos = await leer(ctx.tx, e.area);
      const dias = v.d.salida && v.d.regreso && v.d.regreso >= v.d.salida ? Math.round((Date.parse(v.d.regreso) - Date.parse(v.d.salida)) / 86_400_000) + 1 : null;
      const pedidas = [...(e.cosas ?? []), ...(e.sugerida ? listaSugerida(dias, v.d.tipo_destino) : [])];
      const hay = new Set(datos.equipaje.filter((c) => c.d.viaje === v.id).map((c) => normalizeConcept(c.d.cosa)));
      const lote = randomUUID();
      const anadidas: { cosa: string; nombre: string }[] = [];
      const ya: string[] = [];
      for (const c of pedidas) {
        const clave = normalizeConcept(c.cosa);
        if (hay.has(clave)) {
          ya.push(c.cosa);
          continue;
        }
        hay.add(clave);
        const hecho = await alta(ctx.tx, datos, "equipaje", { viaje: v.id, cosa: c.cosa, categoria: c.categoria, cantidad: c.cantidad, empacado: false }, e.motivo, { lote });
        anadidas.push({ cosa: hecho.recordId, nombre: c.cosa });
      }
      return { anadidas, ya_estaban: ya, lote: anadidas.length ? lote : null };
    },
  }),

  defineAction({
    id: "viajes.marcar_equipaje",
    descripcion: "Marca cosas de la maleta de un viaje como empacadas (o como pendientes con «empacado: false»): por su nombre o su id en «cosas», o todas con «todas: true».",
    permiso: "datos",
    prueba: true,
    entrada: z.strictObject({
      area,
      viaje: viajeRef,
      cosas: z.array(texto).max(100).optional(),
      todas: z.boolean().default(false),
      empacado: z.boolean().default(true),
      motivo,
      prueba,
    }),
    salida: z.object({ cambiadas: z.number().int(), sin_cambio: z.number().int(), faltan: z.number().int(), ...salidaPrueba }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, viaje: "Oaxaca", todas: true, motivo: "ejemplo" }),
    async ejecutar(ctx, e) {
      if (!e.todas && !e.cosas?.length) throw new DomainError("invalido", "di cuáles «cosas» o manda «todas: true»");
      const v = viajeDe(await leer(ctx.tx, e.area), e.viaje);
      await bloquear(ctx.tx, v.id);
      const datos = await leer(ctx.tx, e.area);
      const mias = datos.equipaje.filter((c) => c.d.viaje === v.id);
      const quienes = e.todas ? mias : (e.cosas ?? []).map((q) => registroDe(mias, q, (d) => d.cosa, "una cosa de la maleta"));
      const lote = randomUUID();
      let cambiadas = 0;
      let sin = 0;
      for (const c of new Set(quienes)) {
        if (c.d.empacado === e.empacado) sin++;
        else {
          await cambia(ctx.tx, datos, "equipaje", c.id, c.version, { empacado: e.empacado }, e.motivo, lote);
          cambiadas++;
        }
      }
      const faltan = mias.filter((c) => !quienes.includes(c) && !c.d.empacado).length + (e.empacado ? 0 : quienes.length);
      return { cambiadas, sin_cambio: sin, faltan };
    },
  }),

  defineAction({
    id: "viajes.anotar_gasto",
    descripcion:
      "Anota un gasto de un viaje (concepto, categoría, monto en pesos, moneda y fecha; por omisión la moneda del viaje y hoy). Un gasto en otra moneda se guarda y se dice aparte: nunca se suma al presupuesto. Viajes no escribe en Finanzas: la respuesta trae un «gasto_sugerido» y la persona decide si lo registra allá.",
    permiso: "datos",
    prueba: true,
    entrada: z.strictObject({
      area,
      viaje: viajeRef,
      concepto: texto,
      categoria: z.enum(CATEGORIAS_DE_GASTO).default("Otro"),
      monto,
      moneda: moneda.optional(),
      fecha: fecha.optional(),
      huella,
      motivo,
      prueba,
    }),
    salida: z.object({
      gasto: id,
      version: z.number().int(),
      repetido: z.boolean(),
      viaje: id,
      monto: z.string(),
      moneda: z.string(),
      gastado: z.string().describe("Lo gastado en el viaje en su moneda, con este gasto."),
      queda: z.string().nullable().describe("Lo que queda del presupuesto, o null si no hay presupuesto o el gasto es de otra moneda."),
      gasto_sugerido: z.object({ concepto: z.string(), monto: z.string(), moneda: z.string(), fecha: z.string(), huella: z.string() }),
      ...salidaPrueba,
    }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, viaje: "Oaxaca", concepto: "Cena", categoria: "Comida" as const, monto: "450.00", fecha: "2027-02-10", motivo: "ejemplo" }),
    async ejecutar(ctx, e) {
      const v = viajeDe(await leer(ctx.tx, e.area), e.viaje);
      await bloquear(ctx.tx, v.id);
      const datos = await leer(ctx.tx, e.area);
      const dia = e.fecha ?? (await hoyDe(ctx.tx));
      const mon = e.moneda ?? v.d.moneda;
      const cent = centavos(e.monto);
      const hecho = await alta(ctx.tx, datos, "gastos", { viaje: v.id, concepto: e.concepto, categoria: e.categoria, monto: cent, moneda: mon, fecha: dia }, e.motivo, { huella: e.huella });
      const propios = datos.gastos.filter((g) => g.d.viaje === v.id && g.d.moneda === v.d.moneda && g.id !== hecho.recordId).reduce((s, g) => s + g.d.monto, 0);
      const gastado = propios + (mon === v.d.moneda && !hecho.repeated ? cent : 0);
      return {
        gasto: hecho.recordId,
        version: hecho.record.version,
        repetido: hecho.repeated,
        viaje: v.id,
        monto: pesos(cent),
        moneda: mon,
        gastado: pesos(gastado),
        queda: v.d.presupuesto !== null && mon === v.d.moneda ? pesos(v.d.presupuesto - gastado) : null,
        gasto_sugerido: { concepto: `${e.concepto}, ${v.d.destino}`, monto: pesos(cent), moneda: mon, fecha: dia, huella: `viajes|gasto|${hecho.recordId}` },
      };
    },
  }),

  defineAction({
    id: "viajes.archivar_viaje",
    descripcion: "Archiva un viaje con todo lo suyo (paradas, equipaje y gastos) en un solo «lote» que «deshacer_carga» devuelve entero. Nada se borra.",
    permiso: "datos",
    prueba: true,
    entrada: z.strictObject({ area, viaje: viajeRef, version, motivo, prueba }),
    salida: z.object({ viaje: id, lote: id, archivados: z.number().int(), ...salidaPrueba }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, viaje: "Oaxaca", motivo: "ejemplo" }),
    async ejecutar(ctx, e) {
      const previo = viajeDe(await leer(ctx.tx, e.area), e.viaje);
      await bloquear(ctx.tx, previo.id);
      const datos = await leer(ctx.tx, e.area);
      const v = datos.viajes.find((x) => x.id === previo.id)!;
      const lote = randomUUID();
      let n = 0;
      for (const [clave, lista] of [["itinerario", datos.itinerario], ["equipaje", datos.equipaje], ["gastos", datos.gastos]] as const)
        for (const r of lista.filter((x) => x.d.viaje === v.id)) {
          await archiva(ctx.tx, datos, clave, r.id, r.version, e.motivo, lote);
          n++;
        }
      await archiva(ctx.tx, datos, "viajes", v.id, e.version ?? v.version, e.motivo, lote);
      return { viaje: v.id, lote, archivados: n + 1 };
    },
  }),
];
