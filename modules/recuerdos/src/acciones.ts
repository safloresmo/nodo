import { DomainError } from "@nodo/core";
import type { Tx } from "@nodo/db";
import { type ActionDef, defineAction } from "@nodo/plugin-sdk";
import { z } from "zod";
import { MAX_TEXTO, esDia, esMes, fraseDePortada, limitesDeMes } from "./calculos.ts";
import { type Recuerdo, deOtrasAreas, hoyDe, leerComoHoy, leerRango } from "./leer.ts";

// Las acciones de Recuerdos. Es solo de quien lo escribe: no cuelga de un área, la seguridad por filas lo deja ver solo a su dueño y,
// con llave, solo si la persona abrió Recuerdos a sus llaves y conexiones (`paraLlaves`). Lo de otras áreas solo se lee, con la
// sesión de la persona: una llave nunca lo recibe. Las fotos se suben desde la web (`/api/recuerdo-foto`), nunca por una acción.

const id = z.uuid();
const dia = z.string().refine(esDia, "debe ser una fecha AAAA-MM-DD");

/** Lo privado solo se abre a una llave si su dueño lo permitió. */
const paraLlaves = async (tx: Tx): Promise<boolean> => (await tx.query("select app.recuerdos_visibles() as ok")).rows[0].ok === true;

const salidaRecuerdo = z.object({
  id,
  version: z.number().int(),
  dia: z.string(),
  texto: z.string(),
  foto: z.boolean().describe("Tiene una foto, que solo se ve con sesión en la web."),
});
const salidaOtra = z.object({ dia: z.string(), texto: z.string(), area: id, area_nombre: z.string(), modulo: z.string(), ir: z.string() });

export function accionesRecuerdos(): ActionDef[] {
  return [
    defineAction({
      id: "recuerdos.ver_recuerdos",
      descripcion: "Tus recuerdos de un mes (por omisión, el actual): cada día con su línea y cuántas cosas de otras áreas pasaron ese día, lo escrito esta misma fecha en años anteriores («como_hoy», lo primero que se muestra) y cuántos días llevas escritos. Lo de otras áreas (un viaje en curso, un entrenamiento, un hito cumplido, un libro terminado) solo se lee con tu sesión y no se copia aquí. Es solo tuyo; una llave lo ve únicamente si tú abriste Recuerdos a tus llaves y conexiones.",
      permiso: "leer",
      paraLlaves,
      entrada: z.strictObject({ mes: z.string().refine(esMes, "debe ser AAAA-MM").optional().describe("El mes, AAAA-MM; sin él, el actual.") }),
      salida: z.object({
        hoy: z.string().describe("Tu día de hoy, AAAA-MM-DD, en tu zona horaria."),
        mes: z.string(),
        frase: z.string().describe("Con lo que abre la pantalla."),
        escritos: z.number().int().describe("Cuántos días llevas escritos en total."),
        abierta_a_llaves: z.boolean(),
        recordatorio: z.boolean().describe("Si el recordatorio de la noche está encendido (por omisión, apagado)."),
        de_hoy: salidaRecuerdo.nullable().describe("La línea de hoy, si ya la escribiste."),
        como_hoy: z.array(salidaRecuerdo.extend({ anio: z.number().int(), hace: z.string() })),
        dias: z.array(z.object({ dia: z.string(), recuerdo: salidaRecuerdo.nullable(), otras: z.number().int().describe("Cuántas cosas de otras áreas pasaron ese día.") })).describe("Solo los días del mes que tienen algo."),
      }),
      ejemplo: () => ({}),
      async ejecutar(ctx, e) {
        const hoy = await hoyDe(ctx.tx, ctx.ahora);
        const mes = e.mes ?? hoy.slice(0, 7);
        const { desde, hasta } = limitesDeMes(mes);
        const conFotos = !ctx.keyId;
        // una a una: lo de otras áreas usa puntos de guardado y no debe mezclarse con otras consultas de la misma transacción
        const propios = await leerRango(ctx.tx, desde, hasta, conFotos);
        const comoHoy = await leerComoHoy(ctx.tx, hoy, conFotos);
        const deHoy = await leerRango(ctx.tx, hoy, hoy, conFotos);
        const total = await ctx.tx.query("select count(*)::int as n from memories");
        const ajustes = ctx.keyId ? { rows: [] } : await ctx.tx.query("select open_to_keys, remind from memory_settings");
        const otras = ctx.keyId ? [] : await deOtrasAreas(ctx.tx, ctx.userId, desde, hasta);
        const porDia = new Map<string, { recuerdo: Recuerdo | null; otras: number }>();
        for (const r of propios) porDia.set(r.dia, { recuerdo: r, otras: 0 });
        for (const o of otras) {
          const x = porDia.get(o.dia) ?? { recuerdo: null, otras: 0 };
          x.otras++;
          porDia.set(o.dia, x);
        }
        const escritos = total.rows[0].n as number;
        const ajuste = ajustes.rows[0] as { open_to_keys: boolean; remind: boolean } | undefined;
        return {
          hoy,
          mes,
          frase: fraseDePortada(escritos, comoHoy.length),
          escritos,
          abierta_a_llaves: ctx.keyId ? true : ajuste?.open_to_keys === true,
          recordatorio: ajuste?.remind === true,
          de_hoy: deHoy[0] ?? null,
          como_hoy: comoHoy,
          dias: [...porDia].sort(([a], [b]) => a.localeCompare(b)).map(([d, x]) => ({ dia: d, ...x })),
        };
      },
    }),

    defineAction({
      id: "recuerdos.ver_dia",
      descripcion: "Un día: su línea (con su versión) y lo que pasó ese día en otras áreas tuyas (un viaje en curso, un entrenamiento, un hito cumplido, un libro terminado), con su enlace. Lo de otras áreas solo se lee con tu sesión; una llave abierta a Recuerdos ve la línea y no lo demás.",
      permiso: "leer",
      paraLlaves,
      entrada: z.strictObject({ dia }),
      salida: z.object({ dia: z.string(), recuerdo: salidaRecuerdo.nullable(), de_otras_areas: z.array(salidaOtra) }),
      ejemplo: () => ({ dia: "2026-12-22" }),
      async ejecutar(ctx, e) {
        const [recuerdo] = await leerRango(ctx.tx, e.dia, e.dia, !ctx.keyId);
        const otras = ctx.keyId ? [] : await deOtrasAreas(ctx.tx, ctx.userId, e.dia, e.dia);
        return { dia: e.dia, recuerdo: recuerdo ?? null, de_otras_areas: otras.map((o) => ({ dia: o.dia, texto: o.texto, area: o.area, area_nombre: o.nombre, modulo: o.modulo, ir: o.ir ?? `/a/${o.area}` })) };
      },
    }),

    defineAction({
      id: "recuerdos.anotar_dia",
      descripcion: `Escribe la línea de un día: hoy o uno que ya pasó (nunca uno que no ha llegado), hasta ${MAX_TEXTO} letras. Un día tiene una sola línea: escribir otra vez el mismo día la corrige. Lo que escribes se guarda tal cual. No hay rachas ni cuentas de días sin escribir.`,
      permiso: "datos",
      paraLlaves,
      entrada: z.strictObject({
        texto: z.string().trim().min(1).max(MAX_TEXTO).describe("Lo que pasó, en una línea."),
        fecha: dia.optional().describe("AAAA-MM-DD. Sin ella, hoy."),
      }),
      salida: z.object({ recuerdo: salidaRecuerdo, nuevo: z.boolean().describe("false si corrigió la línea que ya había ese día.") }),
      ejemplo: () => ({ texto: "Comimos con mi abuela y me enseñó su receta de mole" }),
      async ejecutar(ctx, e) {
        const hoy = await hoyDe(ctx.tx, ctx.ahora);
        const d = e.fecha ?? hoy;
        if (d > hoy) throw new DomainError("invalido", "ese día no ha llegado: escribe solo lo que ya pasó");
        const r = (await ctx.tx.query(
          `insert into memories (user_id, day, body) values ($1, $2, $3)
           on conflict (user_id, day) do update set body = excluded.body, version = memories.version + 1, updated_at = now()
           returning id, version, to_char(day, 'YYYY-MM-DD') as dia, body, (xmax = 0) as nuevo`,
          [ctx.userId, d, e.texto],
        )).rows[0];
        const [recuerdo] = await leerRango(ctx.tx, r.dia, r.dia, !ctx.keyId);
        return { recuerdo: recuerdo!, nuevo: r.nuevo === true };
      },
    }),

    defineAction({
      id: "recuerdos.quitar_dia",
      descripcion: "Quita la línea de un día, con su foto si la tenía. Es lo único que se borra: no hay cuentas que cuidar.",
      permiso: "datos",
      paraLlaves,
      entrada: z.strictObject({ recuerdo: id }),
      salida: z.object({ dia: z.string() }),
      ejemplo: (e) => ({ recuerdo: e.registro }),
      async ejecutar(ctx, e) {
        const r = await ctx.tx.query("delete from memories where id = $1 returning to_char(day, 'YYYY-MM-DD') as dia", [e.recuerdo]);
        if (!r.rows[0]) throw new DomainError("no_existe", "ese recuerdo no existe o ya no está");
        return { dia: r.rows[0].dia as string };
      },
    }),

    defineAction({
      id: "recuerdos.abrir_recuerdos_a_llaves",
      descripcion: "Abre o cierra Recuerdos a tus llaves y conexiones. Cerrado (por omisión) ninguna llave ve ni cambia nada de Recuerdos; abierto, solo una llave o una conexión tuyas (nunca un widget, un enlace público ni un aviso a otra dirección), y sin sus fotos. Solo con tu sesión.",
      permiso: "datos",
      agentes: false,
      entrada: z.strictObject({ abierta: z.boolean() }),
      salida: z.object({ abierta: z.boolean() }),
      ejemplo: () => ({ abierta: false }),
      async ejecutar(ctx, e) {
        await ctx.tx.query("insert into memory_settings (user_id, open_to_keys) values ($1, $2) on conflict (user_id) do update set open_to_keys = excluded.open_to_keys, updated_at = now()", [ctx.userId, e.abierta]);
        return { abierta: e.abierta };
      },
    }),

    defineAction({
      id: "recuerdos.ajustar_recordatorio",
      descripcion: "Enciende o apaga el recordatorio de la noche («¿Qué pasó hoy?»), que arranca apagado y solo aparece en «Hoy» si ese día aún no escribes nada. Solo con tu sesión.",
      permiso: "datos",
      agentes: false,
      entrada: z.strictObject({ activo: z.boolean() }),
      salida: z.object({ activo: z.boolean() }),
      ejemplo: () => ({ activo: false }),
      async ejecutar(ctx, e) {
        await ctx.tx.query("insert into memory_settings (user_id, remind) values ($1, $2) on conflict (user_id) do update set remind = excluded.remind, updated_at = now()", [ctx.userId, e.activo]);
        return { activo: e.activo };
      },
    }),
  ];
}
