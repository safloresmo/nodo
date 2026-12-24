import { randomUUID } from "node:crypto";
import { DomainError, normalizeConcept } from "@nodo/core";
import { hoyDe } from "@nodo/db";
import { type ActionContext, type ActionDef, camposDeDinero, defineAction } from "@nodo/plugin-sdk";
import { z } from "zod";
import { entender } from "./voz-frase.ts";

// Siri con la app Atajos: dos acciones que responden en «decir» una frase lista para leerse en voz alta.
// Componen acciones de otros módulos (como accionesRecetario con Casa), así que viven aquí y no en el núcleo.
// Lo dictado con dinero cae en «Por confirmar», nunca en movimientos: la voz se equivoca.

const salidaDeDictar = z.object({
  hecho: z.boolean().describe("true si se escribió algo; false si se preguntó o ya estaba."),
  que: z.enum(["gasto", "super", "tarea", "ingreso", "nada"]).describe("Lo que se entendió."),
  decir: z.string().describe("Lo que el teléfono lee en voz alta."),
  lote: z.uuid().nullable().describe("Con «deshacer_carga» se deshace todo lo que escribió esta frase."),
  prueba: z.literal(true).optional(),
});

const pesos = (centavos: number) => {
  const p = Math.floor(centavos / 100);
  const c = centavos % 100;
  return `${p} ${p === 1 ? "peso" : "pesos"}${c ? ` con ${c} centavos` : ""}`;
};
const lista = (xs: string[]) => (xs.length <= 1 ? (xs[0] ?? "") : `${xs.slice(0, -1).join(", ")} y ${xs.at(-1)}`);
const minuscula = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);

/** Las áreas de un módulo donde la llave (o la persona) puede escribir, en el orden de la persona. */
async function areasDe(ctx: ActionContext, modulo: string): Promise<{ id: string; nombre: string }[]> {
  const { rows } = await ctx.tx.query(
    `select a.id, a.name as nombre from areas a where a.module = $1 and not a.archived and app.can(a.id, 'write')
     order by coalesce(array_position((select area_ids from area_order), a.id), 1000000), a.created_at limit 5`,
    [modulo],
  );
  return rows as { id: string; nombre: string }[];
}

/** Corre una acción de otro módulo con su nombre (las colecciones son suyas) y devuelve el nombre de este. */
async function como<T>(ctx: ActionContext, modulo: string, def: ActionDef | undefined, entrada: unknown): Promise<T> {
  if (!def?.ejecutar) throw new DomainError("no_disponible", `este servidor no tiene ${modulo}`);
  await ctx.tx.query("select set_config('nodo.module', $1, true)", [modulo]);
  try {
    return (await def.ejecutar(ctx, def.entrada.parse(entrada))) as T;
  } finally {
    await ctx.tx.query("select set_config('nodo.module', 'nucleo', true)");
  }
}

const NOTA_DE_AREA = (areas: { nombre: string }[]) => (areas.length > 1 ? ` Lo puse en «${areas[0]!.nombre}».` : "");
const paraCuando = (vence: string | null, hoy: string) => {
  if (!vence) return "";
  const dias = Math.round((Date.parse(vence) - Date.parse(hoy)) / 86_400_000);
  if (dias === 0) return ", para hoy";
  if (dias === 1) return ", para mañana";
  return `, para el ${new Intl.DateTimeFormat("es-MX", { day: "numeric", month: "long", timeZone: "UTC" }).format(new Date(`${vence}T00:00:00Z`))}`;
};

export const conVoz = (todas: ActionDef[]): ActionDef[] => [...todas, ...accionesDeVoz(todas)];

export function accionesDeVoz(todas: ActionDef[]): ActionDef[] {
  const de = (id: string) => todas.find((a) => a.id === id);
  return [
    defineAction({
      id: "nucleo.dictar",
      descripcion:
        "Lo que se dicta al teléfono (Siri y la app Atajos): un gasto («gasté 80 en tacos»), algo para el súper («agrega leche y dos kilos de tortilla al súper») o una tarea («recuérdame pagar el agua mañana»). Entiende sin adivinar: si duda, no escribe nada y pregunta en «decir». El gasto cae en «Por confirmar», nunca directo en movimientos (la misma frase en 2 minutos no se repite); los ingresos no se anotan por voz. Usa solo las áreas y el nivel de la llave y, con dos áreas del mismo tipo, la primera del orden de la persona. Responde «decir», una frase para leer en voz alta, y un «lote» para deshacer.",
      permiso: "datos",
      prueba: true,
      entrada: z.strictObject({
        frase: z.string().trim().min(1).max(500).describe("Lo que se dijo, tal como lo da el dictado."),
        motivo: z.string().trim().min(1).max(200).optional().describe("Por qué se anota; sin él, «dictado por voz»."),
        prueba: camposDeDinero.prueba,
      }),
      salida: salidaDeDictar,
      ejemplo: () => ({ frase: "Agrega leche al súper", motivo: "ejemplo" }),
      async ejecutar(ctx, e) {
        const motivo = e.motivo ?? "dictado por voz";
        const hoy = await hoyDe(ctx.tx, ctx.ahora);
        const finanzas = await areasDe(ctx, "finanzas");
        const cuentas = finanzas[0]
          ? (await ctx.tx.query("select r.id as cuenta, r.data->>'nombre' as nombre from records r join collections c on c.id = r.collection_id where c.area_id = $1 and c.key = 'cuentas' and not r.archived and r.data ? 'nombre'", [finanzas[0].id])).rows as { cuenta: string; nombre: string }[]
          : [];
        const dicho = entender(e.frase, { hoy, cuentas });
        const nada = (decir: string) => ({ hecho: false, que: "nada" as const, decir, lote: null });

        if (dicho.tipo === "duda") return nada(dicho.decir);
        if (dicho.tipo === "ingreso") return { hecho: false, que: "ingreso" as const, decir: "Los ingresos todavía no los anoto por voz. Anótalo en Nodo, en Finanzas.", lote: null };
        const lote = randomUUID();

        if (dicho.tipo === "gasto") {
          if (!finanzas[0]) return nada("Tu llave no llega a Finanzas, así que no anoté nada.");
          const tarjeta = cuentas.find((c) => c.cuenta === dicho.cuenta)?.nombre;
          const r = await como<{ repetido: boolean; posible_repetido: boolean; cuenta_sugerida: string | null }>(ctx, "finanzas", de("finanzas.registrar_pago"), {
            area: finanzas[0].id,
            comercio: dicho.concepto.charAt(0).toUpperCase() + dicho.concepto.slice(1),
            monto: (dicho.monto / 100).toFixed(2),
            ...(dicho.fecha ? { fecha: dicho.fecha } : {}),
            ...(tarjeta ? { tarjeta } : {}),
            lote,
            motivo,
          });
          const que = `${pesos(dicho.monto)} en ${dicho.concepto}`;
          if (r.repetido) return { hecho: false, que: "gasto" as const, decir: `Ya lo tenía anotado: ${que}.`, lote: null };
          const cuenta = r.cuenta_sugerida ?? tarjeta;
          return { hecho: true, que: "gasto" as const, decir: `Listo. Anoté ${que}${cuenta ? `, con ${cuenta}` : ""}. Queda por confirmar.${r.posible_repetido ? " Ojo: ya había uno parecido." : ""}${NOTA_DE_AREA(finanzas)}`, lote };
        }

        if (dicho.tipo === "super") {
          const casa = await areasDe(ctx, "casa");
          if (!casa[0]) return nada("Tu llave no llega a Casa, así que no anoté nada en el súper.");
          const nuevas: string[] = [];
          const ya: string[] = [];
          for (const c of dicho.cosas) {
            const r = await como<{ repetido: boolean }>(ctx, "casa", de("casa.anadir_al_super"), { area: casa[0].id, cosa: c.cosa, ...(c.cantidad ? { cantidad: c.cantidad } : {}), lote, motivo });
            (r.repetido ? ya : nuevas).push(minuscula(c.cosa));
          }
          const partes = [nuevas.length ? `Agregué ${lista(nuevas)} al súper.` : "", ya.length ? `${nuevas.length ? "Y " : ""}${nuevas.length ? "ya" : "Ya"} estaba ${lista(ya)}.` : ""].filter(Boolean);
          return { hecho: nuevas.length > 0, que: "super" as const, decir: `${partes.join(" ")}${NOTA_DE_AREA(casa)}`, lote: nuevas.length ? lote : null };
        }

        // una tarea necesita un proyecto: el único que hay, o el que la frase nombra
        const proyectos = await areasDe(ctx, "proyectos");
        if (!proyectos[0]) return nada("Tu llave no llega a Proyectos, así que no anoté la tarea.");
        const { rows } = await ctx.tx.query("select r.id, r.data->>'nombre' as nombre from records r join collections c on c.id = r.collection_id where c.area_id = $1 and c.key = 'proyectos' and not r.archived order by r.id", [proyectos[0].id]);
        const dichoNorm = normalizeConcept(e.frase);
        const nombrados = rows.filter((p) => p.nombre && new RegExp(`(?:^|[^a-z0-9])${normalizeConcept(p.nombre).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?:$|[^a-z0-9])`).test(dichoNorm));
        const proyecto = rows.length === 1 ? rows[0] : nombrados.length === 1 ? nombrados[0] : null;
        if (!rows.length) return nada("No tienes ningún proyecto para guardar la tarea. Crea uno en Nodo y vuelve a decírmelo.");
        if (!proyecto) return nada(`Tienes ${rows.length} proyectos y no sé en cuál va. Di el nombre del proyecto en la frase.`);
        await como(ctx, "proyectos", de("proyectos.anadir_tarea_proyecto"), { area: proyectos[0].id, proyecto: proyecto.id, tarea: dicho.texto, ...(dicho.vence ? { vence: dicho.vence } : {}), lote, motivo });
        return { hecho: true, que: "tarea" as const, decir: `Listo. Anoté la tarea ${minuscula(dicho.texto)}${paraCuando(dicho.vence, hoy)}.${NOTA_DE_AREA(proyectos)}`, lote };
      },
    }),

    defineAction({
      id: "nucleo.mi_dia_en_voz",
      descripcion:
        "Tu día en una frase para leer en voz alta (Siri y la app Atajos): hasta 5 cosas de hoy y de mañana, unos 20 segundos hablados, a partir de «hoy». Sin «detalle» no dice montos, nombres de medicinas ni de documentos (alguien junto a la bocina podría oírlos): «te tocan dos medicinas». Con «detalle: true» sí. Solo lee.",
      permiso: "leer",
      entrada: z.strictObject({ detalle: z.boolean().optional().describe("true: con montos y nombres de medicinas y documentos. Sin él, se dicen en general.") }),
      salida: z.object({ decir: z.string().describe("Lo que el teléfono lee en voz alta."), cosas: z.number().int().describe("Cuántas cosas dijo.") }),
      ejemplo: () => ({}),
      async ejecutar(ctx, e) {
        const hoy = de("nucleo.hoy");
        if (!hoy?.ejecutar) throw new DomainError("no_disponible", "este servidor no tiene el resumen de hoy");
        const r = (await hoy.ejecutar(ctx, hoy.entrada.parse({}))) as { fecha: string; renglones: Renglon[] };
        return contarElDia(r.fecha, r.renglones, e.detalle === true);
      },
    }),
  ];
}

export interface Renglon {
  modulo: string;
  tipo: string;
  texto: string;
  monto?: string | undefined;
  hora?: string | undefined;
  fecha: string;
  urgencia: string;
}

const MAX_COSAS = 5;
/** Unos 20 segundos hablados. */
const MAX_PALABRAS = 55;
const NUMEROS = ["ninguna", "una", "dos", "tres", "cuatro", "cinco"];
const IMPORTE = /\$\s?\d|\d[\d.,]*\s?(?:pesos|mxn|usd|dolares)\b/i;

/** Lo que se dice de un renglón sin montos, medicinas ni documentos; los grupos juntan lo que no debe oírse por separado. */
function enGeneral(r: Renglon): { grupo: "medicinas" | "salud" | "documentos" | null; texto: string } {
  if (r.modulo === "salud") return { grupo: r.tipo === "toma" || r.tipo === "surtir" ? "medicinas" : "salud", texto: "" };
  if (r.modulo === "documentos" || r.tipo === "viajes_documento") return { grupo: "documentos", texto: "" };
  if (IMPORTE.test(r.texto)) return { grupo: null, texto: r.modulo === "finanzas" ? "algo por pagar" : "un aviso" };
  return { grupo: null, texto: r.texto };
}

/** La frase de «mi día»: hoy (y lo atrasado) y mañana, con tope de cosas y de palabras. */
export function contarElDia(hoy: string, renglones: Renglon[], detalle: boolean): { decir: string; cosas: number } {
  const manana = new Date(Date.parse(`${hoy}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
  const dichas: { dia: "hoy" | "manana"; texto: string }[] = [];
  const grupos = new Map<string, { n: number }>();
  const todas: { dia: "hoy" | "manana"; texto: string; grupo?: string }[] = [];
  for (const r of renglones) {
    if (r.urgencia === "info") continue;
    const dia = r.fecha <= hoy ? "hoy" : r.fecha === manana ? "manana" : null;
    if (!dia) continue;
    const bruto = detalle ? { grupo: null, texto: `${r.texto}${r.monto ? `, ${r.monto}` : ""}` } : enGeneral(r);
    const conHora = r.hora && !bruto.texto.includes(r.hora) ? `${bruto.texto} a las ${r.hora}` : bruto.texto;
    if (bruto.grupo) {
      const k = `${dia}:${bruto.grupo}`;
      const g = grupos.get(k);
      if (g) g.n++;
      else {
        grupos.set(k, { n: 1 });
        todas.push({ dia, texto: "", grupo: bruto.grupo });
      }
    } else if (!todas.some((t) => t.dia === dia && t.texto === conHora)) todas.push({ dia, texto: conHora });
  }
  for (const t of todas) {
    if (!t.grupo) continue;
    const n = grupos.get(`${t.dia}:${t.grupo}`)!.n;
    const cuantas = NUMEROS[n] ?? String(n);
    t.texto = t.grupo === "medicinas" ? (n === 1 ? "una medicina" : `${cuantas} medicinas`) : t.grupo === "documentos" ? (n === 1 ? "un documento por vencer" : `${cuantas} documentos por vencer`) : n === 1 ? "algo de tu salud" : `${cuantas} cosas de tu salud`;
  }
  let palabras = 0;
  for (const t of todas) {
    const p = t.texto.split(/\s+/).length;
    if (dichas.length >= MAX_COSAS || palabras + p > MAX_PALABRAS) continue;
    palabras += p;
    dichas.push(t);
  }
  const deHoy = dichas.filter((d) => d.dia === "hoy").map((d) => minuscula(d.texto.replace(/[.\s]+$/, "")));
  const deManana = dichas.filter((d) => d.dia === "manana").map((d) => minuscula(d.texto.replace(/[.\s]+$/, "")));
  const frases: string[] = [];
  if (deHoy.length) frases.push(`Hoy tienes ${deHoy.length === 1 ? "una cosa" : `${NUMEROS[deHoy.length]} cosas`}: ${lista(deHoy)}.`);
  else frases.push("Hoy no tienes pendientes.");
  if (deManana.length) frases.push(`Mañana: ${lista(deManana)}.`);
  const faltan = todas.length - dichas.length;
  if (faltan > 0) frases.push(`Y ${faltan === 1 ? "una más" : `${faltan} más`} en Nodo.`);
  return { decir: frases.join(" "), cosas: dichas.length };
}

/** Lo que el teléfono lee cuando algo sale mal: en llano, sin códigos ni detalles técnicos. */
export function decirDeError(codigo: string | undefined): string {
  switch (codigo) {
    case "sin_sesion":
      return "Nodo no reconoció la llave del atajo. Revisa que esté bien copiada.";
    case "sin_permiso":
      return "La llave de este atajo no tiene permiso para eso. Revisa sus áreas en Nodo.";
    case "limite":
      return "Hiciste muchas peticiones seguidas. Espera un minuto y vuelve a intentarlo.";
    case "invalido":
      return "No entendí lo que mandó el atajo. Revisa que lo dictado llegue en el campo frase.";
    case "no_existe":
      return "No encontré lo que pediste en Nodo.";
    case "conflicto":
    case "repetido":
      return "Eso ya estaba así. No cambié nada.";
    default:
      return "Nodo no pudo responder ahora. Intenta de nuevo en un momento.";
  }
}

/** Las dos rutas que responden con «decir» también cuando fallan. */
export const esRutaDeVoz = (ruta: string): boolean => ruta === "/api/v1/acciones/nucleo.dictar" || ruta === "/api/v1/acciones/nucleo.mi_dia_en_voz";
