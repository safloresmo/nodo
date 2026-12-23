import { randomUUID } from "node:crypto";
import { DomainError, normalizeConcept } from "@nodo/core";
import type { Tx } from "@nodo/db";
import { type ActionDef, camposDeDinero, defineAction } from "@nodo/plugin-sdk";
import { z } from "zod";
import { estimar, perfilVigente, reglasVigentes } from "./calculos.ts";
import { alta, archiva, area, cambia, centavos, delArea, ejercicio, fecha, huella, id, motivo } from "./comun.ts";
import { ahora, candado } from "./contexto.ts";
import { pendientesDeCotejoDe } from "./cotejo-acciones.ts";
import { type Cifras, MARCAS, type Presentada, armarDeclaracion, cifrasDe } from "./declaracion.ts";
import { ESTADOS_DE_DECLARACION } from "./esquema.ts";
import { calendario, loQueToca } from "./fechas.ts";
import type { Datos } from "./leer.ts";
import { AVISO, enPesos } from "./resumen.ts";
import { calcularTopes } from "./topes.ts";

// Las pantallas «Fechas y topes» y «Declaración»: lecturas ya armadas (todo sale del estimado, aquí no se calcula otra vez) y
// las dos escrituras de la declaración presentada. Estimado, no asesoría fiscal.

const prueba = camposDeDinero.prueba;
const salidaPrueba = { prueba: z.literal(true).optional() };
const ESTADOS_ESCRIBIBLES = ESTADOS_DE_DECLARACION;

interface RegistroDeDeclaracion {
  id: string;
  version: number;
  data: Record<string, unknown>;
}
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

/** Las declaraciones anuales de un ejercicio, la más nueva primero (las archivadas no cuentan). */
async function declaracionesDe(tx: Tx, datos: Datos, ej: number): Promise<RegistroDeDeclaracion[]> {
  const col = datos.colecciones.declaraciones;
  if (!col) return [];
  const { rows } = await tx.query("select id, version, data from records where collection_id = $1 and not archived and data ->> 'ejercicio' = $2 and data ->> 'presentada' is not null order by id desc", [col, String(ej)]);
  return (rows as RegistroDeDeclaracion[]).filter((r) => !r.data.tipo || /^anual/i.test(normalizeConcept(String(r.data.tipo))));
}

function comoPresentada(r: RegistroDeDeclaracion): Presentada {
  const d = r.data;
  const nodo = num(d.nodo_saldo) === null ? null : ({ acumulable: num(d.nodo_acumulable) ?? 0, deducciones: num(d.nodo_deducciones) ?? 0, tarifa: num(d.nodo_tarifa) ?? 0, retenido: num(d.nodo_retenido) ?? 0, saldo: num(d.nodo_saldo)! } satisfies Cifras);
  const sat: Partial<Cifras> = {};
  for (const k of ["acumulable", "deducciones", "tarifa", "retenido"] as const) {
    const v = num(d[`sat_${k}`]);
    if (v !== null) sat[k] = v;
  }
  const estado = ESTADOS_DE_DECLARACION.find((x) => x === d.estado) ?? "presentada";
  return { id: r.id, version: r.version, presentada: String(d.presentada), estado, deposito: typeof d.deposito === "string" ? d.deposito : null, sat_saldo: num(d.saldo), nodo, sat: Object.keys(sat).length ? sat : null };
}

const ejercicioOpcional = ejercicio.optional();

export const accionesDeVistas: ActionDef[] = [
  defineAction({
    id: "impuestos.fechas_y_topes",
    descripcion:
      "La pantalla «Fechas y topes» de un ejercicio, ya armada y como ESTIMADO (no asesoría fiscal): el calendario que sale de tu perfil (fechas firmes y las «por publicarse» mientras falte la regla del ejercicio), cuánto cabe todavía en cada tope de deducciones (lleno, parcial, vacío, «sin tope todavía» si el ejercicio no tiene su UMA o su tope propios, o «no se sabe»), cuánto regresa cada $100 que deduces, lo que te toca y no te toca, lo que falta publicar y las reglas con su fuente. No usa en silencio las cifras de otro año. Sin «ejercicio», el de hoy.",
    permiso: "leer",
    entrada: z.strictObject({ area, ejercicio: ejercicioOpcional, hoy: fecha.optional() }),
    salida: z.record(z.string(), z.unknown()),
    area: delArea,
    ejemplo: (e) => ({ area: e.area }),
    async ejecutar(ctx, e) {
      const { datos, hoy, ejercicio: ej, origen, anterior } = await ahora(ctx, e.area, e.ejercicio, e.hoy);
      const estimado = estimar({ ejercicio: ej, datos, lineas: origen.lineas, retiro: origen.retiro, umaDeFinanzas: origen.uma_de_finanzas, acumulableAnterior: anterior, faltanDelOrigen: origen.faltan, avisosDelOrigen: origen.avisos });
      const perfil = perfilVigente(datos.perfiles, ej);
      const topes = calcularTopes({ datos, estimado, ejercicio: ej, umaDeFinanzas: origen.uma_de_finanzas, acumulableAnterior: anterior });
      const reglas = [...reglasVigentes(datos.parametros, ej), ...datos.parametros.filter((p) => p.d.clase === "regla_anual" && p.d.ejercicio === ej)].map((p) => {
        const vaso = topes.vasos.find((v) => (p.d.clase === "tope_global" ? v.clave === "global" : p.d.clase === "tope_de_tipo" && v.clave === `tipo:${p.d.tipo}`));
        return {
          clase: p.d.clase,
          regla: p.d.regla,
          ejercicio: p.d.ejercicio,
          heredada: p.d.ejercicio < ej,
          nombre: p.d.clase === "tope_de_tipo" ? (datos.tipos.find((t) => t.id === p.d.tipo)?.d.nombre ?? null) : p.d.clase === "regimen" ? (datos.regimenes.find((r) => r.id === p.d.regimen)?.d.nombre ?? null) : null,
          valor: p.d.clase === "uma" ? p.d.monto : (vaso?.tope ?? (p.d.clase === "regla_anual" ? p.d.monto : null)),
          fecha: p.d.fecha,
          porcentaje: p.d.porcentaje,
          sobre: p.d.sobre,
          umas: p.d.umas,
          metodo: p.d.metodo,
          renglones: p.d.clase === "tarifa" ? datos.tramos.filter((t) => t.d.parametro === p.id).length : null,
          fundamento: p.d.fundamento,
          fuente: p.d.fuente,
          comprobado_el: p.d.comprobado_el,
        };
      });
      const ejercicios = [...new Set([...datos.parametros.map((p) => p.d.ejercicio), ...datos.deducciones.map((d) => d.d.ejercicio), ...datos.pagos.map((p) => p.d.ejercicio), Number(hoy.slice(0, 4)), ej])].filter((x) => x > 0).sort();
      return enPesos({
        aviso: AVISO,
        hoy,
        ejercicio: ej,
        ejercicios,
        perfil: perfil ? { desde_ejercicio: perfil.d.desde_ejercicio, regimenes: perfil.d.regimenes } : null,
        calendario: calendario({ perfil, parametros: datos.parametros, ejercicio: ej, hoy }),
        ...topes,
        estimado_calculable: estimado.calculable,
        lo_que_toca: loQueToca(perfil),
        reglas,
      }) as Record<string, unknown>;
    },
  }),

  defineAction({
    id: "impuestos.declaracion",
    descripcion:
      "La declaración anual de un ejercicio en seis pasos (¿te toca?, lo que ganaste, lo que restas, lo que ya pagaste, cómo sales, antes de enviarla), como ESTIMADO (no asesoría fiscal). Todas las cifras salen de «estimado_anual»; si no es calculable responde sin números y con lo que falta. Incluye los renglones con el nombre que lleva el portal del SAT, la lista de lo que hay que revisar y, si ya la presentaste, lo que calculó Nodo frente a lo que calculó el SAT. «marcas» son lo que la persona dice que también tuvo; con «liquidacion» no se estima (lleva un cálculo aparte). Nodo no presenta la declaración.",
    permiso: "leer",
    entrada: z.strictObject({ area, ejercicio: ejercicioOpcional, hoy: fecha.optional(), marcas: z.array(z.enum(MARCAS)).max(4).optional().describe("«intereses», «otro_patron», «otros_ingresos» o «liquidacion» (liquidación o pensión).") }),
    salida: z.record(z.string(), z.unknown()),
    area: delArea,
    ejemplo: (e) => ({ area: e.area }),
    async ejecutar(ctx, e) {
      const { datos, hoy, ejercicio: ej, origen, anterior } = await ahora(ctx, e.area, e.ejercicio, e.hoy);
      const estimado = estimar({ ejercicio: ej, datos, lineas: origen.lineas, retiro: origen.retiro, umaDeFinanzas: origen.uma_de_finanzas, acumulableAnterior: anterior, faltanDelOrigen: origen.faltan, avisosDelOrigen: origen.avisos });
      const perfil = perfilVigente(datos.perfiles, ej);
      const hecha = (await declaracionesDe(ctx.tx, datos, ej))[0];
      // el último cambio de la declaración que sigue en pie: con él la pantalla ofrece deshacerlo
      const ultimo = hecha ? ((await ctx.tx.query("select l.batch from ledger l where l.target_id = $1 and l.undoes is null and l.batch is not null and not exists (select 1 from ledger u where u.undoes = l.id) order by l.id desc limit 1", [hecha.id])).rows[0]?.batch ?? null) : null;
      const vista = armarDeclaracion({ estimado, lineas: origen.lineas, perfil, parametros: datos.parametros, ejercicio: ej, hoy, marcas: e.marcas ?? [], presentada: hecha ? comoPresentada(hecha) : null });
      const plazo = calendario({ perfil, parametros: datos.parametros, ejercicio: ej, hoy }).find((h) => h.clave === "declaracion_anual") ?? null;
      // lo que deja pendiente el cotejo con el SAT: una sugerencia («sin cotejo») y, si ya se cotejó, lo que quedó por revisar
      const cotejo = await pendientesDeCotejoDe(ctx, datos, e.area, ej, hoy);
      for (const p of cotejo.pendientes.filter((x) => x.tipo === "revisar" || x.tipo === "traer")) vista.revisar.push({ clave: `cotejo:${p.clave}`, titulo: p.titulo, detalle: p.detalle, manual: true, monto: null });
      return enPesos({ aviso: AVISO, hoy, plazo, ultimo_lote: ultimo, cotejo: { firmeza: cotejo.firmeza, pendientes: cotejo.pendientes.filter((x) => x.tipo === "revisar" || x.tipo === "traer").length }, ...vista }) as Record<string, unknown>;
    },
  }),

  defineAction({
    id: "impuestos.presentar_declaracion",
    descripcion:
      "Guarda que ya presentaste tu declaración anual de un ejercicio: la fecha en que la presentaste y el saldo que calculó el SAT (en pesos, positivo, con «sentido» a cargo o a favor), y opcionalmente las otras cifras del SAT para compararlas. Nodo guarda al mismo tiempo lo que había calculado, y desde entonces la vista del ejercicio ya no cambia. No presenta nada ni guarda archivos del SAT. Responde un «lote» que «deshacer_impuestos» revierte.",
    permiso: "datos",
    prueba: true,
    entrada: z.strictObject({
      area,
      ejercicio,
      presentada: fecha.describe("El día en que la presentaste en el portal."),
      saldo_sat: z.union([z.string(), z.number()]).describe("El saldo que calculó el SAT, en pesos y sin signo: 21119.00. Con 0, «sentido» es «sin_saldo»."),
      sentido: z.enum(["a_cargo", "a_favor", "sin_saldo"]),
      sat: z.strictObject({ acumulable: z.union([z.string(), z.number()]).optional(), deducciones: z.union([z.string(), z.number()]).optional(), tarifa: z.union([z.string(), z.number()]).optional(), retenido: z.union([z.string(), z.number()]).optional() }).optional().describe("Las cifras del SAT que quieras comparar, en pesos."),
      huella,
      motivo,
      prueba,
    }),
    salida: z.object({ lote: id.nullable(), declaracion: id, version: z.number().int(), repetido: z.boolean(), nodo_calculado: z.boolean().describe("false si no había un estimado calculable que guardar."), coincide: z.boolean().nullable().describe("Si lo que calculó Nodo y lo del SAT son iguales; null si no hay con qué comparar."), ...salidaPrueba }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, ejercicio: 2098, presentada: "2099-04-12", saldo_sat: "100.00", sentido: "a_favor" as const, motivo: "ejemplo" }),
    async ejecutar(ctx, e) {
      await candado(ctx, e.area);
      const { datos, origen, anterior } = await ahora(ctx, e.area, e.ejercicio, e.presentada);
      if ((await declaracionesDe(ctx.tx, datos, e.ejercicio)).length) throw new DomainError("invalido", `ya hay una declaración presentada de ${e.ejercicio}: si estaba mal, deshaz su lote con «deshacer_impuestos»`);
      const estimado = estimar({ ejercicio: e.ejercicio, datos, lineas: origen.lineas, retiro: origen.retiro, umaDeFinanzas: origen.uma_de_finanzas, acumulableAnterior: anterior, faltanDelOrigen: origen.faltan, avisosDelOrigen: origen.avisos });
      const nodo = cifrasDe(estimado);
      const magnitud = e.sentido === "sin_saldo" ? 0 : centavos(e.saldo_sat, "saldo_sat");
      if (e.sentido === "sin_saldo" && centavos(e.saldo_sat, "saldo_sat", true) !== 0) throw new DomainError("invalido", "con «sin_saldo» el saldo es cero");
      const saldo = e.sentido === "a_favor" ? -magnitud : magnitud;
      const sat: Record<string, number> = {};
      for (const k of ["acumulable", "deducciones", "tarifa", "retenido"] as const) if (e.sat?.[k] !== undefined) sat[`sat_${k}`] = centavos(e.sat[k], k, true);
      const data: Record<string, unknown> = { ejercicio: e.ejercicio, tipo: "anual", presentada: e.presentada, saldo, estado: "presentada", ...sat };
      if (nodo) Object.assign(data, { nodo_saldo: nodo.saldo, nodo_acumulable: nodo.acumulable, nodo_deducciones: nodo.deducciones, nodo_tarifa: nodo.tarifa, nodo_retenido: nodo.retenido });
      const lote = randomUUID();
      const hecho = await alta(ctx.tx, datos, "declaraciones", data, e.motivo, { huella: e.huella, lote });
      const comparables = nodo ? ([["saldo", saldo], ...(["acumulable", "deducciones", "tarifa", "retenido"] as const).flatMap((k) => (`sat_${k}` in sat ? [[k, sat[`sat_${k}`]!] as const] : []))] as const).map(([k, v]) => nodo[k] === v) : [];
      return { lote: hecho.repeated ? null : lote, declaracion: hecho.recordId, version: hecho.record.version, repetido: hecho.repeated, nodo_calculado: nodo !== null, coincide: comparables.length ? comparables.every(Boolean) : null };
    },
  }),

  defineAction({
    id: "impuestos.seguimiento_declaracion",
    descripcion: "Anota cómo va tu declaración anual ya presentada: «en_revision» (el SAT la revisa), «depositada» (te depositaron; con la «fecha» del depósito, por omisión hoy) o «con_problema». Responde un «lote» que «deshacer_impuestos» revierte.",
    permiso: "datos",
    prueba: true,
    entrada: z.strictObject({ area, ejercicio, estado: z.enum(ESTADOS_ESCRIBIBLES), deposito: fecha.optional().describe("Solo con «depositada»."), motivo, prueba }),
    salida: z.object({ lote: id, declaracion: id, version: z.number().int(), estado: z.string(), ...salidaPrueba }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, ejercicio: 2098, estado: "en_revision" as const, motivo: "ejemplo" }),
    async ejecutar(ctx, e) {
      await candado(ctx, e.area);
      const { datos, hoy } = await ahora(ctx, e.area, e.ejercicio);
      const hecha = (await declaracionesDe(ctx.tx, datos, e.ejercicio))[0];
      if (!hecha) throw new DomainError("no_existe", `no hay una declaración presentada de ${e.ejercicio}: se guarda con «presentar_declaracion»`);
      if (e.deposito !== undefined && e.estado !== "depositada") throw new DomainError("invalido", "«deposito» va solo con «depositada»");
      const lote = randomUUID();
      const patch = { estado: e.estado, deposito: e.estado === "depositada" ? (e.deposito ?? hoy) : null };
      const hecho = await cambia(ctx.tx, datos, "declaraciones", hecha.id, hecha.version, patch, e.motivo, lote);
      return { lote, declaracion: hecha.id, version: hecho.record.version, estado: e.estado };
    },
  }),

  defineAction({
    id: "impuestos.quitar_declaracion",
    descripcion: "Quita la declaración presentada de un ejercicio (por ejemplo, si se anotó por error): se archiva, no se borra, y el ejercicio vuelve a calcularse en vivo. Responde un «lote» que «deshacer_impuestos» revierte.",
    permiso: "datos",
    prueba: true,
    entrada: z.strictObject({ area, ejercicio, motivo, prueba }),
    salida: z.object({ lote: id, declaracion: id, ...salidaPrueba }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, ejercicio: 2098, motivo: "ejemplo" }),
    async ejecutar(ctx, e) {
      await candado(ctx, e.area);
      const { datos } = await ahora(ctx, e.area, e.ejercicio);
      const hecha = (await declaracionesDe(ctx.tx, datos, e.ejercicio))[0];
      if (!hecha) throw new DomainError("no_existe", `no hay una declaración presentada de ${e.ejercicio}`);
      const lote = randomUUID();
      await archiva(ctx.tx, datos, "declaraciones", hecha.id, hecha.version, e.motivo, lote);
      return { lote, declaracion: hecha.id };
    },
  }),
];
