import { randomUUID } from "node:crypto";
import { validateDashboard } from "@nodo/blocks";
import { DomainError, isHttpsUrl } from "@nodo/core";
import { createArea, createCollection, createDashboard } from "@nodo/db";
import { type ActionContext, type ActionDef, automatico, camposDeDinero, defineAction } from "@nodo/plugin-sdk";
import { z } from "zod";
import { ponerAlDia } from "./actualizar.ts";
import { diasHasta, kilos, platoDe, siguienteDe } from "./calculos.ts";
import { alta, archiva, area, bloquear, cambia, centavos, delArea, fecha, huella, id, motivo, pesos, texto } from "./comun.ts";
import { COLORES, ESPECIES, QUE_CUIDADOS, SEXOS, colecciones as definicion } from "./esquema.ts";
import { type CuidadoD, type Datos, type MascotaD, type Reg, hoyDe, leer, registroDe } from "./leer.ts";
import { calcularFicha, calcularResumen, enPesos } from "./resumen.ts";
import { verTablero } from "./tablero.ts";
import { tablerosMascotas } from "./tableros.ts";

// Las acciones de Mascotas. Cada una escribe por la puerta de siempre (applyChange): motivo, versión, autoría y libro. Los montos llegan y
// salen en pesos; adentro todo es centavos enteros. Un costo se lleva a Finanzas con la conexión de dinero
// (modulo.ts). No hay calendarios de vacunas, dosis ni consejos: solo lo que la persona anota.

export const base = { id: "mascotas", version: 1, colecciones: definicion, tableros: tablerosMascotas };

const prueba = camposDeDinero.prueba;
const salidaPrueba = { prueba: z.literal(true).optional() };
const mascotaRef = texto.describe("La mascota: su nombre (sin importar mayúsculas ni acentos) o su id.");
const notaTexto = z.string().trim().min(1).max(2000);
const queCuidado = z.enum(QUE_CUIDADOS);

/** Siembra las colecciones (del módulo) y los tableros de Mascotas en un área. */
export async function sembrar(tx: ActionContext["tx"], areaId: string, razon: string) {
  const colecciones: Record<string, string> = {};
  for (const [clave, def] of Object.entries(definicion)) {
    const schema = { campos: def.campos, orden: Object.keys(def.campos) };
    colecciones[clave] = (await createCollection(tx, { areaId, key: clave, name: def.nombre, schema, reason: razon, ownerModule: "mascotas", moduleWritesOnly: def.soloModulo === true })).id;
  }
  const tableros: string[] = [];
  for (const t of tablerosMascotas(colecciones)) tableros.push((await createDashboard(tx, { areaId, name: t.nombre, definition: validateDashboard(t.definicion), reason: razon })).id);
  return { colecciones, tableros };
}

async function ahora(ctx: ActionContext, areaId: string, hoyPedido?: string) {
  return { datos: await leer(ctx.tx, areaId), hoy: hoyPedido ?? (await hoyDe(ctx.tx)) };
}

const candado = (ctx: ActionContext, clave: string) => ctx.tx.query("select pg_advisory_xact_lock(hashtextextended($1, 0))", [clave]);

/** La mascota de la entrada; sin decirlo, la única que hay. */
function mascotaDe(datos: Datos, quien: string | undefined): Reg<MascotaD> {
  if (quien === undefined) {
    if (datos.mascotas.length === 1) return datos.mascotas[0]!;
    throw new DomainError("invalido", datos.mascotas.length ? `hay ${datos.mascotas.length} mascotas: di cuál (${datos.mascotas.map((a) => a.d.nombre).join(", ")})` : "esta área aún no tiene mascotas: crea una con «definir_mascota»");
  }
  return registroDe(datos.mascotas, quien, (d) => d.nombre, "una mascota");
}

const sugerido = (concepto: string, costo: number | null, dia: string, clave: string) => (costo !== null && costo > 0 ? { concepto, monto: pesos(costo), moneda: "MXN", fecha: dia, huella: `mascotas|${clave}` } : null);
const salidaSugerido = z.object({ concepto: z.string(), monto: z.string(), moneda: z.string(), fecha: z.string(), huella: z.string() }).nullable();

export const acciones: ActionDef[] = [
  defineAction({
    id: "mascotas.crear_mascotas",
    descripcion: "Crea un área de Mascotas en un espacio, con sus colecciones (mascotas, cuidados, pesos y alimento) y su tablero. Solo quien administra el espacio.",
    permiso: "definicion",
    agentes: false,
    entrada: z.strictObject({ espacio: id, nombre: z.string().trim().min(1).max(80).default("Mascotas"), motivo }),
    salida: z.object({ area: id, colecciones: z.record(z.string(), id), tableros: z.array(id) }),
    espacio: async (_, e) => e.espacio,
    ejemplo: (e) => ({ espacio: e.espacio, nombre: "Mascotas", motivo: "ejemplo" }),
    async ejecutar({ tx }, e) {
      const nueva = await createArea(tx, { workspaceId: e.espacio, name: e.nombre, module: base.id, reason: e.motivo });
      return { area: nueva.id, ...(await sembrar(tx, nueva.id, e.motivo)) };
    },
  }),

  defineAction({
    id: "mascotas.actualizar_mascotas",
    descripcion: "Pone al día los tableros de un área de Mascotas con los de la versión actual: los que nadie editó se reemplazan, los editados se conservan y el nuevo se añade aparte como «(nuevo)», y los que faltan se crean. No toca datos.",
    permiso: "definicion",
    agentes: false,
    entrada: z.strictObject({ area, motivo, automatico }),
    salida: z.object({ reemplazados: z.array(z.string()), anadidos: z.array(z.string()), conservados: z.array(z.string()) }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, motivo: "ejemplo" }),
    ejecutar: async ({ tx }, e) => ponerAlDia(tx, e.area, e.motivo, e.automatico),
  }),

  defineAction({
    id: "mascotas.resumen_mascotas",
    descripcion:
      "La portada de todas las mascotas del área, ya calculada: por mascota, su edad, su último peso (con lo que cambió), el alimento que le queda en días y lo que le toca con su frase («A Luna le toca vacuna el sábado»); de todas, lo que toca en orden (cuidados por fecha y alimento por acabarse) y lo gastado en el año. Solo cuenta lo que la persona anotó: no trae calendarios de vacunas ni consejos veterinarios.",
    permiso: "leer",
    entrada: z.strictObject({ area, hoy: fecha.optional().describe("Ver el resumen como si hoy fuera esta fecha.") }),
    salida: z.record(z.string(), z.unknown()),
    area: delArea,
    ejemplo: (e) => ({ area: e.area }),
    async ejecutar(ctx, e) {
      const { datos, hoy } = await ahora(ctx, e.area, e.hoy);
      return enPesos(calcularResumen(datos, hoy)) as Record<string, unknown>;
    },
  }),

  defineAction({
    id: "mascotas.ficha_mascota",
    descripcion: "Todo de una mascota: sus datos, su edad, su cartilla (lo hecho con su fecha, del más reciente al más viejo), lo que le toca, la línea de su peso, sus costales de alimento con los días que quedan y lo gastado en el año.",
    permiso: "leer",
    entrada: z.strictObject({ area, mascota: mascotaRef.optional().describe("Sin ella, la única mascota del área."), recientes: z.number().int().min(1).max(200).default(30).describe("Cuántos cuidados y pesos recientes."), hoy: fecha.optional() }),
    salida: z.record(z.string(), z.unknown()),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, mascota: "Luna" }),
    async ejecutar(ctx, e) {
      const { datos, hoy } = await ahora(ctx, e.area, e.hoy);
      return enPesos(calcularFicha(datos, mascotaDe(datos, e.mascota), hoy, e.recientes)) as Record<string, unknown>;
    },
  }),

  defineAction({
    id: "mascotas.ver_tablero_mascotas",
    descripcion: "Un tablero de Mascotas con lo que pinta cada bloque, calculado en el momento desde quien lo pide (incluye los bloques que leen el resumen).",
    permiso: "leer",
    entrada: z.strictObject({ tablero: id, hoy: fecha.optional() }),
    salida: z.object({ tablero: id, nombre: z.string(), version: z.number().int(), definicion: z.record(z.string(), z.unknown()), datos: z.record(z.string(), z.looseObject({ estado: z.string() })) }),
    area: async ({ tx }, e) => (await tx.query("select area_id from dashboards where id = $1", [e.tablero])).rows[0]?.area_id ?? null,
    ejemplo: (e) => ({ tablero: e.tablero }),
    ejecutar: async ({ tx }, e) => (await verTablero(tx, e.tablero, e.hoy)) as never,
  }),

  defineAction({
    id: "mascotas.definir_mascota",
    descripcion:
      "Crea una mascota o cambia una: nombre, especie (Perro, Gato, Ave, Conejo, Pez, Reptil, Roedor u Otra), raza, nacimiento (o, si no se sabe, la edad aproximada en meses: se guarda como fecha aproximada), sexo, color, foto (https), chip, nota y si sigue con la familia («activa»). Sin «mascota» crea una (pide nombre y especie; si ya hay una con ese nombre, no la repite). Con «mascota» cambia solo lo que mandas; con null quitas lo que no necesita.",
    permiso: "datos",
    prueba: true,
    entrada: z.strictObject({
      area,
      mascota: mascotaRef.optional().describe("Sin ella, se crea una."),
      nombre: z.string().trim().min(1).max(60).optional(),
      especie: z.enum(ESPECIES).optional(),
      raza: z.string().trim().min(1).max(80).nullable().optional(),
      nacimiento: fecha.nullable().optional(),
      edad_meses: z.number().int().min(0).max(600).optional().describe("Si no sabes cuándo nació: la edad de hoy en meses; se guarda una fecha aproximada."),
      sexo: z.enum(SEXOS).nullable().optional(),
      color: z.enum(COLORES).nullable().optional(),
      foto: z.string().refine(isHttpsUrl, "debe ser una dirección https").nullable().optional(),
      chip: z.string().trim().min(1).max(60).nullable().optional(),
      nota: notaTexto.nullable().optional(),
      activa: z.boolean().optional(),
      version: z.number().int().positive().optional().describe("La versión que leíste: si cambió, responde «conflicto»."),
      motivo,
      huella,
      prueba,
    }),
    salida: z.object({ mascota: id, version: z.number().int(), creado: z.boolean(), repetido: z.boolean(), cambios: z.array(z.string()), ...salidaPrueba }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, nombre: "Pelusa", especie: "Gato" as const, motivo: "ejemplo" }),
    async ejecutar(ctx, e) {
      const { mascota, nombre, especie, edad_meses, motivo: razon, huella: h, version, area: _a, prueba: _p, ...resto } = e;
      const hoy = await hoyDe(ctx.tx);
      const campos: Record<string, unknown> = { ...(nombre !== undefined ? { nombre } : {}), ...(especie !== undefined ? { especie } : {}), ...Object.fromEntries(Object.entries(resto).filter(([, v]) => v !== undefined && v !== null)) };
      const quitar = Object.entries(resto).filter(([, v]) => v === null).map(([k]) => k);
      if (edad_meses !== undefined) {
        if (resto.nacimiento) throw new DomainError("invalido", "manda «nacimiento» o «edad_meses», no los dos");
        const [y, m, d] = hoy.split("-").map(Number) as [number, number, number];
        const total = y * 12 + (m - 1) - edad_meses;
        campos.nacimiento = `${Math.floor(total / 12)}-${String((total % 12) + 1).padStart(2, "0")}-${String(Math.min(d, 28)).padStart(2, "0")}`;
        campos.aproximada = true;
      } else if (resto.nacimiento) campos.aproximada = false;
      if (e.mascota === undefined) {
        if (!nombre || !especie) throw new DomainError("invalido", "para crear una mascota manda «nombre» y «especie»");
        await candado(ctx, `mascotas:nombre:${e.area}:${nombre.toLowerCase()}`);
        const datos = await leer(ctx.tx, e.area);
        const ya = datos.mascotas.find((x) => x.d.nombre.trim().toLowerCase() === nombre.toLowerCase());
        if (ya) return { mascota: ya.id, version: ya.version, creado: false, repetido: true, cambios: [] };
        const hecho = await alta(ctx.tx, datos, "mascotas", { activa: true, ...campos }, razon, { huella: h });
        return { mascota: hecho.recordId, version: hecho.record.version, creado: !hecho.repeated, repetido: hecho.repeated, cambios: Object.keys(campos) };
      }
      const previa = mascotaDe(await leer(ctx.tx, e.area), mascota);
      await bloquear(ctx.tx, previa.id);
      const datos = await leer(ctx.tx, e.area);
      const m = datos.mascotas.find((x) => x.id === previa.id)!;
      if (!Object.keys(campos).length && !quitar.length) throw new DomainError("invalido", "no cambias nada: manda al menos un campo");
      const patch = { ...campos, ...Object.fromEntries(quitar.map((k) => [k, null])) };
      const hecho = await cambia(ctx.tx, datos, "mascotas", m.id, version ?? m.version, patch, razon);
      return { mascota: m.id, version: hecho.record.version, creado: false, repetido: false, cambios: Object.keys(patch) };
    },
  }),

  defineAction({
    id: "mascotas.anotar_cuidado",
    descripcion:
      "Anota un cuidado: algo que ya se hizo (con «fecha», por omisión hoy si mandas «hecho: true») y/o lo que toca después. Con «siguiente» (una fecha) o «cada_dias» (cada cuánto, desde la fecha en que se hizo) deja un pendiente que aparece en «lo que toca». Sin fecha y con «siguiente» solo deja el pendiente. Qué: Vacuna, Desparasitación, Baño, Uñas, Consulta, Medicina u Otro, con «nombre» para decir cuál. Nodo no sabe cuándo toca cada vacuna: solo guarda lo que la persona o su veterinario dicen. Con costo lo lleva también a Finanzas si se pide con «finanzas».",
    permiso: "datos",
    dinero: true,
    prueba: true,
    entrada: z.strictObject({
      area,
      mascota: mascotaRef.optional(),
      que: queCuidado,
      nombre: z.string().trim().min(1).max(80).optional().describe("Cuál: «Rabia», «Triple»…"),
      fecha: fecha.optional().describe("El día en que se hizo."),
      hecho: z.boolean().default(false).describe("true: se hizo hoy (si no mandas «fecha»)."),
      siguiente: fecha.optional().describe("Cuándo toca el siguiente, la fecha que diga la persona."),
      cada_dias: z.number().int().min(1).max(3650).optional().describe("Cada cuántos días se repite; con él, el siguiente es la fecha de hoy más ese tiempo."),
      costo: z.union([z.string(), z.number()]).optional().describe("En pesos, 0 o más."),
      quien: z.string().trim().min(1).max(120).optional(),
      nota: notaTexto.optional(),
      motivo,
      huella,
      prueba,
    }),
    salida: z.object({ cuidado: id.nullable(), siguiente: z.object({ cuidado: id, fecha: z.string(), dias: z.number().int() }).nullable(), repetido: z.boolean(), gasto_sugerido: salidaSugerido, lote: id, ...salidaPrueba }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, mascota: "Luna", que: "Vacuna" as const, nombre: "Rabia", siguiente: "2027-01-09", motivo: "ejemplo" }),
    async ejecutar(ctx, e) {
      const datos = await leer(ctx.tx, e.area);
      const m = mascotaDe(datos, e.mascota);
      const hoy = await hoyDe(ctx.tx);
      const hizo = e.fecha ?? (e.hecho ? hoy : null);
      if (hizo === null && e.siguiente === undefined) throw new DomainError("invalido", "di cuándo se hizo («fecha» o «hecho: true») o cuándo toca («siguiente»)");
      if (hizo === null && e.cada_dias !== undefined) throw new DomainError("invalido", "«cada_dias» cuenta desde que se hizo: manda «fecha» o «hecho: true», o usa «siguiente»");
      const costo = e.costo !== undefined ? centavos(e.costo, "costo", true) : null;
      const proximo = hizo === null ? e.siguiente! : siguienteDe(hizo, e.cada_dias ?? null, e.siguiente ?? null);
      if (hizo !== null && proximo !== null && proximo <= hizo) throw new DomainError("invalido", "el siguiente debe ser después de la fecha en que se hizo");
      const lote = randomUUID();
      const comun = { mascota: m.id, que: e.que, ...(e.nombre ? { nombre: e.nombre } : {}), ...(e.cada_dias ? { cada_dias: e.cada_dias } : {}), ...(e.quien ? { quien: e.quien } : {}) };
      let cuidado: string | null = null;
      let repetido = false;
      if (hizo !== null) {
        const hecho = await alta(ctx.tx, datos, "cuidados", { ...comun, fecha: hizo, ...(costo !== null ? { costo } : {}), ...(e.nota ? { nota: e.nota } : {}) }, e.motivo, { huella: e.huella, lote });
        cuidado = hecho.recordId;
        repetido = hecho.repeated;
      }
      let siguiente: { cuidado: string; fecha: string; dias: number } | null = null;
      if (proximo !== null && !repetido) {
        const s = await alta(ctx.tx, datos, "cuidados", { ...comun, siguiente: proximo, ...(hizo === null && costo !== null ? { costo } : {}), ...(hizo === null && e.nota ? { nota: e.nota } : {}) }, e.motivo, { huella: e.huella ? `${e.huella}|siguiente` : undefined, lote });
        siguiente = { cuidado: s.recordId, fecha: proximo, dias: diasHasta(hoy, proximo) };
      }
      const cosa = e.nombre ? `${e.que} ${e.nombre}` : e.que;
      return { cuidado, siguiente, repetido, gasto_sugerido: hizo ? sugerido(`${cosa}, ${m.d.nombre}`, costo, hizo, `cuidado|${cuidado}`) : null, lote };
    },
  }),

  defineAction({
    id: "mascotas.hecho",
    descripcion:
      "Marca como hecho un cuidado que tocaba: su id en «cuidado», o la «mascota» y el «que» (con «nombre» si hay varios). La fecha, por omisión hoy, y lo que costó. Deja el siguiente con la fecha que diga la persona («siguiente») o, si el cuidado dice cada cuántos días se repite (o mandas «cada_dias»), con esa cuenta desde hoy; sin ninguno, no deja siguiente. Con costo lo lleva también a Finanzas si se pide con «finanzas». Si ya estaba hecho, no escribe nada.",
    permiso: "datos",
    dinero: true,
    prueba: true,
    entrada: z.strictObject({
      area,
      cuidado: id.optional().describe("El cuidado pendiente."),
      mascota: mascotaRef.optional(),
      que: queCuidado.optional(),
      nombre: z.string().trim().min(1).max(80).optional(),
      fecha: fecha.optional().describe("El día en que se hizo; por omisión, hoy."),
      costo: z.union([z.string(), z.number()]).optional(),
      quien: z.string().trim().min(1).max(120).optional(),
      nota: notaTexto.optional(),
      siguiente: fecha.optional(),
      cada_dias: z.number().int().min(1).max(3650).optional(),
      motivo,
      prueba,
    }),
    salida: z.object({ cuidado: id, version: z.number().int(), ya_estaba: z.boolean(), fecha: z.string().nullable(), siguiente: z.object({ cuidado: id, fecha: z.string(), dias: z.number().int() }).nullable(), gasto_sugerido: salidaSugerido, lote: id.nullable(), ...salidaPrueba }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, mascota: "Luna", que: "Vacuna" as const, siguiente: "2028-01-09", motivo: "ejemplo" }),
    async ejecutar(ctx, e) {
      const leido = await leer(ctx.tx, e.area);
      const buscado = (c: Reg<CuidadoD>) => (e.cuidado ? c.id === e.cuidado : true);
      let candidatos = leido.cuidados.filter(buscado);
      if (!e.cuidado) {
        const m = mascotaDe(leido, e.mascota);
        if (!e.que) throw new DomainError("invalido", "di qué cuidado: su id en «cuidado», o «mascota» y «que»");
        candidatos = candidatos.filter((c) => c.d.mascota === m.id && c.d.que === e.que && (e.nombre === undefined || c.d.nombre === e.nombre));
        const pendientes = candidatos.filter((c) => c.d.fecha === null).sort((a, b) => (a.d.siguiente ?? "") < (b.d.siguiente ?? "") ? -1 : 1);
        candidatos = pendientes.length ? [pendientes[0]!] : candidatos.sort((a, b) => ((a.d.fecha ?? "") < (b.d.fecha ?? "") ? 1 : -1)).slice(0, 1);
      }
      const previo = candidatos[0];
      if (!previo) throw new DomainError("no_existe", "no hay ese cuidado en esta área");
      await bloquear(ctx.tx, previo.id);
      const datos = await leer(ctx.tx, e.area);
      const c = datos.cuidados.find((x) => x.id === previo.id)!;
      const m = datos.mascotas.find((x) => x.id === c.d.mascota);
      if (!m) throw new DomainError("no_existe", "la mascota de ese cuidado ya no está");
      const hoy = await hoyDe(ctx.tx);
      if (c.d.fecha !== null) return { cuidado: c.id, version: c.version, ya_estaba: true, fecha: c.d.fecha, siguiente: null, gasto_sugerido: null, lote: null } as never;
      const dia = e.fecha ?? hoy;
      const costo = e.costo !== undefined ? centavos(e.costo, "costo", true) : c.d.costo;
      const cada = e.cada_dias ?? c.d.cada_dias;
      const proximo = siguienteDe(dia, cada, e.siguiente ?? null);
      if (proximo !== null && proximo <= dia) throw new DomainError("invalido", "el siguiente debe ser después de la fecha en que se hizo");
      const lote = randomUUID();
      const hecho = await cambia(ctx.tx, datos, "cuidados", c.id, c.version, { fecha: dia, siguiente: null, ...(costo !== null ? { costo } : {}), ...(e.quien ? { quien: e.quien } : {}), ...(e.nota ? { nota: e.nota } : {}), ...(e.cada_dias ? { cada_dias: e.cada_dias } : {}) }, e.motivo, lote);
      let siguiente: { cuidado: string; fecha: string; dias: number } | null = null;
      if (proximo !== null) {
        const s = await alta(ctx.tx, datos, "cuidados", { mascota: m.id, que: c.d.que, ...(c.d.nombre ? { nombre: c.d.nombre } : {}), ...(cada ? { cada_dias: cada } : {}), ...(e.quien ?? c.d.quien ? { quien: e.quien ?? c.d.quien } : {}), siguiente: proximo }, e.motivo, { huella: `mascotas|siguiente|${c.id}`, lote });
        siguiente = { cuidado: s.recordId, fecha: proximo, dias: diasHasta(hoy, proximo) };
      }
      const cosa = c.d.nombre ? `${c.d.que} ${c.d.nombre}` : c.d.que;
      return { cuidado: c.id, version: hecho.record.version, ya_estaba: false, fecha: dia, siguiente, gasto_sugerido: sugerido(`${cosa}, ${m.d.nombre}`, costo, dia, `cuidado|${c.id}`), lote } as never;
    },
  }),

  defineAction({
    id: "mascotas.anotar_peso",
    descripcion: "Anota el peso de una mascota en kilos, con un decimal (12.46 se guarda como 12.5). Uno por día: si ya había uno ese día, lo cambia. Responde lo que cambió contra el peso anterior. Es solo un registro: no dice si el peso es sano.",
    permiso: "datos",
    prueba: true,
    entrada: z.strictObject({ area, mascota: mascotaRef.optional(), kilos: z.number().min(0.1).max(1000), fecha: fecha.optional(), motivo, huella, prueba }),
    salida: z.object({ peso: id, version: z.number().int(), kilos: z.number(), fecha: z.string(), cambio: z.number().nullable(), repetido: z.boolean(), ...salidaPrueba }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, mascota: "Luna", kilos: 12.4, fecha: "2026-12-01", motivo: "ejemplo" }),
    async ejecutar(ctx, e) {
      const m = mascotaDe(await leer(ctx.tx, e.area), e.mascota);
      await candado(ctx, `mascotas:peso:${m.id}:${e.fecha ?? ""}`);
      const datos = await leer(ctx.tx, e.area);
      const dia = e.fecha ?? (await hoyDe(ctx.tx));
      const k = kilos(e.kilos);
      if (k < 0.1) throw new DomainError("invalido", "el peso debe ser al menos 0.1 kg");
      const mismo = datos.pesos.find((p) => p.d.mascota === m.id && p.d.fecha === dia);
      let id_: string;
      let version_: number;
      let repetido = false;
      if (mismo) {
        const hecho = mismo.d.kilos === k ? null : await cambia(ctx.tx, datos, "pesos", mismo.id, mismo.version, { kilos: k }, e.motivo);
        id_ = mismo.id;
        version_ = hecho?.record.version ?? mismo.version;
        repetido = hecho === null;
      } else {
        const hecho = await alta(ctx.tx, datos, "pesos", { mascota: m.id, fecha: dia, kilos: k }, e.motivo, { huella: e.huella });
        id_ = hecho.recordId;
        version_ = hecho.record.version;
        repetido = hecho.repeated;
      }
      const antes = datos.pesos.filter((p) => p.d.mascota === m.id && p.d.fecha < dia).sort((a, b) => (a.d.fecha < b.d.fecha ? 1 : -1))[0];
      return { peso: id_, version: version_, kilos: k, fecha: dia, cambio: antes ? kilos(k - antes.d.kilos) : null, repetido };
    },
  }),

  defineAction({
    id: "mascotas.abrir_alimento",
    descripcion: "Anota un costal de alimento que se abrió: su nombre, el tamaño en kg, los gramos que come al día y desde cuándo (por omisión hoy). Responde cuántos días alcanza: tamaño entre gramos al día. El costal anterior de esa mascota queda en la historia; el vigente es el último que se abrió. Con costo lo lleva también a Finanzas si se pide con «finanzas».",
    permiso: "datos",
    dinero: true,
    prueba: true,
    entrada: z.strictObject({
      area,
      mascota: mascotaRef.optional(),
      nombre: z.string().trim().min(1).max(80),
      costal_kg: z.number().min(0.1).max(1000),
      gramos_dia: z.number().int().min(1).max(100000),
      abierto: fecha.optional().describe("Desde cuándo; por omisión, hoy."),
      costo: z.union([z.string(), z.number()]).optional(),
      motivo,
      huella,
      prueba,
    }),
    salida: z.object({ alimento: id, version: z.number().int(), repetido: z.boolean(), dias: z.number().int(), quedan: z.number().int(), se_acaba: z.string(), gasto_sugerido: salidaSugerido, ...salidaPrueba }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, mascota: "Luna", nombre: "Croquetas", costal_kg: 15, gramos_dia: 250, abierto: "2026-12-01", motivo: "ejemplo" }),
    async ejecutar(ctx, e) {
      const datos = await leer(ctx.tx, e.area);
      const m = mascotaDe(datos, e.mascota);
      const hoy = await hoyDe(ctx.tx);
      const dia = e.abierto ?? hoy;
      const costo = e.costo !== undefined ? centavos(e.costo, "costo", true) : null;
      const kg = Math.round(e.costal_kg * 10) / 10;
      const hecho = await alta(ctx.tx, datos, "alimento", { mascota: m.id, nombre: e.nombre, costal_kg: kg, gramos_dia: e.gramos_dia, abierto: dia, ...(costo !== null ? { costo } : {}) }, e.motivo, { huella: e.huella });
      const p = platoDe({ nombre: e.nombre, costal_kg: kg, gramos_dia: e.gramos_dia, abierto: dia, costo }, hoy);
      return { alimento: hecho.recordId, version: hecho.record.version, repetido: hecho.repeated, dias: p.total_dias, quedan: p.quedan, se_acaba: p.se_acaba, gasto_sugerido: sugerido(`${e.nombre}, ${m.d.nombre}`, costo, dia, `alimento|${hecho.recordId}`) };
    },
  }),

  defineAction({
    id: "mascotas.archivar_mascota",
    descripcion: "Archiva una mascota con todo lo suyo (cuidados, pesos y alimento) en un solo «lote»: «deshacer_carga» con ese lote lo devuelve entero. Nada se borra.",
    permiso: "datos",
    dinero: true,
    prueba: true,
    entrada: z.strictObject({ area, mascota: mascotaRef, motivo, prueba }),
    salida: z.object({ mascota: id, archivados: z.number().int(), lote: id, ...salidaPrueba }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, mascota: "Luna", motivo: "ejemplo" }),
    async ejecutar(ctx, e) {
      const previa = mascotaDe(await leer(ctx.tx, e.area), e.mascota);
      await bloquear(ctx.tx, previa.id);
      const datos = await leer(ctx.tx, e.area);
      const m = datos.mascotas.find((x) => x.id === previa.id);
      if (!m) throw new DomainError("no_existe", "esa mascota ya está archivada");
      const lote = randomUUID();
      const suyos: [string, { id: string; version: number }][] = [
        ...datos.cuidados.filter((x) => x.d.mascota === m.id).map((x) => ["cuidados", x] as [string, typeof x]),
        ...datos.pesos.filter((x) => x.d.mascota === m.id).map((x) => ["pesos", x] as [string, typeof x]),
        ...datos.alimento.filter((x) => x.d.mascota === m.id).map((x) => ["alimento", x] as [string, typeof x]),
      ];
      for (const [clave, r] of suyos) await archiva(ctx.tx, datos, clave, r.id, r.version, e.motivo, lote);
      await archiva(ctx.tx, datos, "mascotas", m.id, m.version, e.motivo, lote);
      return { mascota: m.id, archivados: suyos.length + 1, lote };
    },
  }),
];
