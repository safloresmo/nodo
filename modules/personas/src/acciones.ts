import { DomainError, diaDeAnioValido, isCalendarDate } from "@nodo/core";
import type { Tx } from "@nodo/db";
import { type ActionContext, type ActionDef, defineAction } from "@nodo/plugin-sdk";
import { z } from "zod";
import { CIRCULOS, MAX_PERSONAS, MAX_RECUERDOS, TIPOS_DE_RECUERDO } from "./calculos.ts";
import { type FilaPersona, type Persona, armar, hoyDe, leerExtras, leerFilas } from "./leer.ts";
import { type Proveedores, ligasDe, ofrecerLigas, regalosPorPersona } from "./ligas.ts";

// Las acciones de Personas. Es solo de quien lo escribe: no cuelga de un área, la seguridad por filas lo deja ver solo a su dueño y,
// con llave, solo si la persona abrió Personas a sus llaves y conexiones (`paraLlaves`). Nada se lee del teléfono ni de otras
// apps: todo lo escribe la persona. Ligar con «Para regalar», cuentas entre amigos o Casa es siempre cosa suya y de su sesión.

const id = z.uuid();
const version = z.number().int().min(1).describe("La versión que leíste. Si ya cambió, la respuesta es «conflicto».");
const texto = (max: number) => z.string().trim().max(max);

/** Lo privado solo se abre a una llave si su dueño lo permitió. */
const paraLlaves = async (tx: Tx): Promise<boolean> => (await tx.query("select app.personas_visibles() as ok")).rows[0].ok === true;

const salidaCumple = z.object({
  mes: z.number().int(),
  dia: z.number().int(),
  anio: z.number().int().nullable(),
  proxima: z.string().describe("La siguiente vez que cumple, AAAA-MM-DD."),
  dias: z.number().int(),
  texto: z.string().describe("«cumple 30» o «cumpleaños»: sin el año de nacimiento no se dice la edad."),
  de: z.enum(["propio", "regalos"]).describe("«regalos» si la fecha viene de «Para regalar» porque la persona está ligada."),
});
const salidaRecuerdo = z.object({ id, tipo: z.enum(TIPOS_DE_RECUERDO), etiqueta: z.string(), texto: z.string() });
const salidaPersona = z.object({
  id,
  version: z.number().int(),
  nombre: z.string(),
  relacion: z.string().nullable(),
  circulo: z.number().int().min(0).max(4),
  circulo_nombre: z.string(),
  tono: z.number().int().min(0).max(5),
  cumple: salidaCumple.nullable(),
  ultima: z.object({ fecha: z.string(), nota: z.string().nullable() }).nullable(),
  dias: z.number().int().describe("Días desde la última vez que hablaron (o desde que la añadiste)."),
  toca: z.boolean().describe("Ya pasó el ritmo que quería llevar."),
  olvidada: z.boolean().describe("Pasó el doble del ritmo: quizá haya ganas de saludar."),
  frase: z.string(),
  recuerdos: z.array(salidaRecuerdo),
  ligas: z.array(z.string()).describe("A qué está ligada: regalos, amigos o casa."),
});

type Personas = Persona[];

/** Las personas vivas armadas para la pantalla; con sesión, los cumpleaños que ya guarda «Para regalar» a quienes están ligadas. */
async function leerTodo(ctx: ActionContext, prov: Proveedores, hoy: string, ids?: string[]): Promise<Personas> {
  const filas = await leerFilas(ctx.tx, ids);
  const conLigas = !ctx.keyId;
  const extras = await leerExtras(ctx.tx, filas.map((f) => f.id), conLigas);
  const cumples = conLigas ? await regalosPorPersona(ctx, prov, filas.filter((f) => f.birth_month === null && extras.ligas.get(f.id)?.includes("regalos")).map((f) => f.id)) : new Map();
  return filas.map((f) => armar(f, extras, hoy, cumples.get(f.id)));
}

async function una(ctx: ActionContext, prov: Proveedores, uuid: string, hoy: string): Promise<Persona> {
  const p = (await leerTodo(ctx, prov, hoy, [uuid]))[0];
  if (!p) throw new DomainError("no_existe", "esa persona no existe o ya no está");
  return p;
}

async function fila(tx: Tx, uuid: string, v?: number, bloquear = true): Promise<FilaPersona & { archived: boolean }> {
  const { rows } = await tx.query(`select p.id, p.name, p.relation, p.circle, p.birth_month, p.birth_day, p.birth_year, p.tone, p.version, p.archived, '' as desde from people p where p.id = $1${bloquear ? " for update" : ""}`, [uuid]);
  if (!rows[0]) throw new DomainError("no_existe", "esa persona no existe o ya no está");
  if (v !== undefined && rows[0].version !== v) throw new DomainError("conflicto", `la persona va en la versión ${rows[0].version} y mandaste la ${v}: se cambió en otro dispositivo, vuelve a leerla`, { version: rows[0].version });
  return rows[0];
}
const viva = async (tx: Tx, uuid: string, v?: number) => {
  const p = await fila(tx, uuid, v);
  if (p.archived) throw new DomainError("no_existe", "esa persona no existe o ya no está");
  return p;
};

const cumpleEntrada = z.strictObject({
  mes: z.number().int().min(1).max(12),
  dia: z.number().int().min(1).max(31),
  anio: z.number().int().min(1900).max(2200).optional().describe("El año en que nació. Sin él no se dice cuántos años cumple."),
});

export function accionesPersonas(otras: ActionDef[] = []): ActionDef[] {
  const prov: Proveedores = {
    regalos: otras.find((a) => a.id === "nucleo.leer_regalos"),
    casa: otras.find((a) => a.id === "casa.resumen_casa"),
    amigos: otras.find((a) => a.id === "finanzas.ver_cuentas_de_amigos"),
  };

  return [
    defineAction({
      id: "personas.ver_personas",
      descripcion: `Tu gente de «Personas»: cada una con su círculo (cada cuánto quieres hablarle), cuánto hace que hablaron, su cumpleaños y lo que hay que recordar de ella. «para_saludar» son a quienes ya les toca según su ritmo; «cumples» los cumpleaños de los próximos 60 días. No hay rachas ni puntos: solo cuántos días pasaron. Es solo tuyo; una llave lo ve únicamente si tú abriste Personas a tus llaves y conexiones. Hasta ${MAX_PERSONAS} personas.`,
      permiso: "leer",
      paraLlaves,
      entrada: z.strictObject({}),
      salida: z.object({
        hoy: z.string().describe("Tu día de hoy, AAAA-MM-DD, en tu zona horaria."),
        abierta_a_llaves: z.boolean().describe("Si Personas está abierta a tus llaves y conexiones."),
        circulos: z.array(z.object({ circulo: z.number().int(), nombre: z.string(), dias: z.number().int().nullable() })),
        personas: z.array(salidaPersona),
        para_saludar: z.array(id).describe("Ids de a quienes ya les toca, de la que lleva más tiempo a la que menos."),
        cumples: z.array(id).describe("Ids con cumpleaños en los próximos 60 días, del más cercano al más lejano."),
        archivadas: z.array(z.object({ id, version: z.number().int(), nombre: z.string() })),
      }),
      ejemplo: () => ({}),
      async ejecutar(ctx) {
        const hoy = await hoyDe(ctx.tx, ctx.ahora);
        const personas = await leerTodo(ctx, prov, hoy);
        const archivadas = (await ctx.tx.query("select id, version, name from people where archived order by updated_at desc, id limit 30")).rows.map((r) => ({ id: r.id as string, version: r.version as number, nombre: r.name as string }));
        const ajuste = ctx.keyId ? true : ((await ctx.tx.query("select open_to_keys from people_settings where user_id = $1", [ctx.userId])).rows[0]?.open_to_keys ?? false);
        return {
          hoy,
          abierta_a_llaves: ajuste === true,
          circulos: CIRCULOS.map((c) => ({ circulo: c.clave, nombre: c.nombre, dias: c.dias })),
          personas,
          para_saludar: personas.filter((p) => p.toca).sort((a, b) => b.dias - a.dias || a.nombre.localeCompare(b.nombre)).map((p) => p.id),
          cumples: personas.filter((p) => p.cumple && p.cumple.dias <= 60).sort((a, b) => a.cumple!.dias - b.cumple!.dias).map((p) => p.id),
          archivadas,
        };
      },
    }),

    defineAction({
      id: "personas.ver_persona",
      descripcion: "Una persona con sus últimas charlas (hasta 20) y, si tú la ligaste, lo que hay de ella en «Para regalar», en una cuenta entre amigos o entre quienes viven en tu casa. Lo ligado solo lo ves con tu sesión: una llave abierta a Personas ve a la persona, no lo ligado.",
      permiso: "leer",
      paraLlaves,
      entrada: z.strictObject({ persona: id }),
      salida: z.object({
        persona: salidaPersona,
        charlas: z.array(z.object({ id, fecha: z.string(), nota: z.string().nullable() })),
        ligas: z.array(z.object({ tipo: z.enum(["regalos", "amigos", "casa"]), nombre: z.string(), detalle: z.string().nullable(), ir: z.string().nullable() })),
      }),
      ejemplo: (e) => ({ persona: e.registro }),
      async ejecutar(ctx, e) {
        const hoy = await hoyDe(ctx.tx, ctx.ahora);
        const persona = await una(ctx, prov, e.persona, hoy);
        const charlas = (await ctx.tx.query("select id, to_char(on_day, 'YYYY-MM-DD') as dia, note from people_talks where person_id = $1 order by on_day desc, created_at desc, id desc limit 20", [e.persona])).rows.map((r) => ({ id: r.id as string, fecha: r.dia as string, nota: r.note as string | null }));
        return { persona, charlas, ligas: ctx.keyId ? [] : await ligasDe(ctx, prov, e.persona) };
      },
    }),

    defineAction({
      id: "personas.guardar_persona",
      descripcion: `Añade a alguien o cambia sus datos. Sin «persona» crea una (pide «nombre»); con «persona» y su «version» cambia solo lo que mandas. «circulo» es cada cuánto quieres hablarle: 0 cada semana, 1 cada mes, 2 cada tres meses (por omisión), 3 un par de veces al año, 4 sin ritmo (nunca sale como «por saludar»). «cumple» lleva mes y día, y el año de nacimiento solo si quieres que diga cuántos años cumple; «cumple: null» lo quita. No lee tus contactos: solo lo que escribes. Hasta ${MAX_PERSONAS} personas.`,
      permiso: "datos",
      paraLlaves,
      entrada: z.strictObject({
        persona: id.optional().describe("La persona a cambiar; sin ella, se crea una."),
        version: version.optional().describe("Obligatoria al cambiar."),
        nombre: texto(60).min(1).optional(),
        relacion: texto(40).nullable().optional().describe("«Tu hermana», «Tu amigo de la prepa»."),
        circulo: z.number().int().min(0).max(4).optional(),
        cumple: cumpleEntrada.nullable().optional(),
      }),
      salida: z.object({ persona: salidaPersona, creada: z.boolean() }),
      ejemplo: () => ({ nombre: "Marta", relacion: "Tu hermana", circulo: 0, cumple: { mes: 5, dia: 10, anio: 1990 } }),
      async ejecutar(ctx, e) {
        const hoy = await hoyDe(ctx.tx, ctx.ahora);
        if (e.cumple) {
          if (!diaDeAnioValido(e.cumple.mes, e.cumple.dia)) throw new DomainError("invalido", "ese día no existe en ese mes");
          if (e.cumple.anio !== undefined && e.cumple.anio > Number(hoy.slice(0, 4))) throw new DomainError("invalido", "el año de nacimiento no puede ser de un futuro: sin él no se dice la edad");
        }
        const nac = e.cumple === undefined ? undefined : e.cumple ? [e.cumple.mes, e.cumple.dia, e.cumple.anio ?? null] : [null, null, null];
        let uuid = e.persona;
        let creada = false;
        if (!uuid) {
          if (!e.nombre) throw new DomainError("invalido", "para añadir a alguien manda su «nombre»");
          const { rows: n } = await ctx.tx.query("select count(*)::int as n from people where not archived");
          if (n[0].n >= MAX_PERSONAS) throw new DomainError("limite", `ya tienes ${MAX_PERSONAS} personas: quita a alguien antes de añadir a otra`);
          uuid = (await ctx.tx.query("insert into people (user_id, name, relation, circle, birth_month, birth_day, birth_year, tone) values ($1, $2, $3, $4, $5, $6, $7, (select count(*)::int % 6 from people where user_id = $1)) returning id", [ctx.userId, e.nombre, e.relacion || null, e.circulo ?? 2, ...(nac ?? [null, null, null])])).rows[0].id as string;
          creada = true;
        } else {
          if (e.version === undefined) throw new DomainError("invalido", "para cambiar a alguien manda la «version» que leíste");
          const antes = await viva(ctx.tx, uuid, e.version);
          const [m, d, a] = nac ?? [antes.birth_month, antes.birth_day, antes.birth_year];
          await ctx.tx.query("update people set name = $2, relation = $3, circle = $4, birth_month = $5, birth_day = $6, birth_year = $7, version = version + 1, updated_at = now() where id = $1", [uuid, e.nombre ?? antes.name, e.relacion === undefined ? antes.relation : e.relacion || null, e.circulo ?? antes.circle, m, d, a]);
        }
        return { persona: await una(ctx, prov, uuid, hoy), creada };
      },
    }),

    defineAction({
      id: "personas.hablamos",
      descripcion: "«Hablamos»: anota que hablaste con alguien, con una línea de qué (opcional) y, si no fue hoy, el día; con «charla» le pone la línea a una que acabas de anotar. Con eso su cuenta de días vuelve a cero. Cada vez queda en su historial y se puede quitar con «quitar_charla»; no se cuentan rachas.",
      permiso: "datos",
      paraLlaves,
      entrada: z.strictObject({
        persona: id,
        nota: texto(120).optional().describe("De qué hablaron, en una línea."),
        charla: id.optional().describe("Una charla que ya anotaste: en vez de anotar otra, le pone esta línea (para sumar de qué hablaron después de tocar «Hablamos»)."),
        fecha: z.string().refine(isCalendarDate, "debe ser una fecha AAAA-MM-DD").optional().describe("AAAA-MM-DD. Sin ella, hoy. No puede ser de un día que no ha llegado."),
      }),
      salida: z.object({ persona: salidaPersona, charla: id }),
      ejemplo: (e) => ({ persona: e.registro, nota: "me contó de su mudanza" }),
      async ejecutar(ctx, e) {
        const hoy = await hoyDe(ctx.tx, ctx.ahora);
        if (e.fecha && e.fecha > hoy) throw new DomainError("invalido", "esa fecha no ha llegado: anota solo lo que ya pasó");
        await viva(ctx.tx, e.persona);
        if (e.charla) {
          const r = await ctx.tx.query("update people_talks set note = $3 where id = $1 and person_id = $2 returning id", [e.charla, e.persona, e.nota || null]);
          if (!r.rows[0]) throw new DomainError("no_existe", "esa charla no existe o ya no está");
          return { persona: await una(ctx, prov, e.persona, hoy), charla: e.charla };
        }
        const charla = (await ctx.tx.query("insert into people_talks (user_id, person_id, on_day, note) values ($1, $2, $3, $4) returning id", [ctx.userId, e.persona, e.fecha ?? hoy, e.nota || null])).rows[0].id as string;
        return { persona: await una(ctx, prov, e.persona, hoy), charla };
      },
    }),

    defineAction({
      id: "personas.quitar_charla",
      descripcion: "Quita una charla anotada por error. La persona vuelve a contar desde su charla anterior.",
      permiso: "datos",
      paraLlaves,
      entrada: z.strictObject({ charla: id }),
      salida: z.object({ persona: salidaPersona }),
      ejemplo: (e) => ({ charla: e.registro }),
      async ejecutar(ctx, e) {
        const r = await ctx.tx.query("delete from people_talks where id = $1 returning person_id", [e.charla]);
        if (!r.rows[0]) throw new DomainError("no_existe", "esa charla no existe o ya no está");
        return { persona: await una(ctx, prov, r.rows[0].person_id, await hoyDe(ctx.tx, ctx.ahora)) };
      },
    }),

    defineAction({
      id: "personas.anotar_recuerdo",
      descripcion: `Anota algo que recordar de alguien: sus hijos («familia»), lo que no come («no_come»), lo que le gusta («gusta») u otra cosa. Con «recuerdo» cambia uno que ya anotaste. Hasta ${MAX_RECUERDOS} por persona. Lo que escribes se guarda tal cual.`,
      permiso: "datos",
      paraLlaves,
      entrada: z.strictObject({
        persona: id,
        tipo: z.enum(TIPOS_DE_RECUERDO),
        texto: texto(200).min(1),
        recuerdo: id.optional().describe("El recuerdo a cambiar; sin él, se añade uno."),
      }),
      salida: z.object({ persona: salidaPersona, recuerdo: id }),
      ejemplo: (e) => ({ persona: e.registro, tipo: "familia" as const, texto: "Sus hijos: Leo y Mía" }),
      async ejecutar(ctx, e) {
        await viva(ctx.tx, e.persona);
        let recuerdo = e.recuerdo;
        if (recuerdo) {
          const r = await ctx.tx.query("update people_notes set kind = $3, body = $4 where id = $1 and person_id = $2 returning id", [recuerdo, e.persona, e.tipo, e.texto]);
          if (!r.rows[0]) throw new DomainError("no_existe", "ese recuerdo no existe o ya no está");
        } else {
          const { rows: n } = await ctx.tx.query("select count(*)::int as n from people_notes where person_id = $1", [e.persona]);
          if (n[0].n >= MAX_RECUERDOS) throw new DomainError("limite", `esta persona ya lleva ${MAX_RECUERDOS} recuerdos: quita alguno antes de añadir otro`);
          recuerdo = (await ctx.tx.query("insert into people_notes (user_id, person_id, kind, body) values ($1, $2, $3, $4) returning id", [ctx.userId, e.persona, e.tipo, e.texto])).rows[0].id as string;
        }
        return { persona: await una(ctx, prov, e.persona, await hoyDe(ctx.tx, ctx.ahora)), recuerdo: recuerdo! };
      },
    }),

    defineAction({
      id: "personas.quitar_recuerdo",
      descripcion: "Quita un recuerdo que ya no hace falta.",
      permiso: "datos",
      paraLlaves,
      entrada: z.strictObject({ recuerdo: id }),
      salida: z.object({ persona: salidaPersona }),
      ejemplo: (e) => ({ recuerdo: e.registro }),
      async ejecutar(ctx, e) {
        const r = await ctx.tx.query("delete from people_notes where id = $1 returning person_id", [e.recuerdo]);
        if (!r.rows[0]) throw new DomainError("no_existe", "ese recuerdo no existe o ya no está");
        return { persona: await una(ctx, prov, r.rows[0].person_id, await hoyDe(ctx.tx, ctx.ahora)) };
      },
    }),

    defineAction({
      id: "personas.archivar_persona",
      descripcion: "Quita a alguien de tu lista sin perder lo que anotaste: queda en «archivadas» y se puede traer de vuelta con «restaurar». Lo que ligaste se conserva.",
      permiso: "datos",
      paraLlaves,
      entrada: z.strictObject({ persona: id, version, restaurar: z.boolean().optional().describe("Con true la trae de vuelta.") }),
      salida: z.object({ archivada: z.boolean(), version: z.number().int() }),
      ejemplo: (e) => ({ persona: e.registro, version: e.version }),
      async ejecutar(ctx, e) {
        const antes = await fila(ctx.tx, e.persona, e.version);
        const archivar = e.restaurar !== true;
        if (!archivar) {
          const { rows: n } = await ctx.tx.query("select count(*)::int as n from people where not archived");
          if (antes.archived && n[0].n >= MAX_PERSONAS) throw new DomainError("limite", `ya tienes ${MAX_PERSONAS} personas: quita a alguien antes de traer a otra`);
        }
        await ctx.tx.query("update people set archived = $2, version = version + 1, updated_at = now() where id = $1", [e.persona, archivar]);
        return { archivada: archivar, version: e.version + 1 };
      },
    }),

    defineAction({
      id: "personas.ofrecer_ligas",
      descripcion: "Con qué puedes ligar a esta persona: quienes ya tienes en «Para regalar», los amigos de tus cuentas entre amigos y quienes viven en tu casa, sin contar lo que ya está ligado a otra. Solo con tu sesión, y no lee nada del teléfono.",
      permiso: "leer",
      agentes: false,
      entrada: z.strictObject({ persona: id }),
      salida: z.object({ opciones: z.array(z.object({ tipo: z.enum(["regalos", "amigos", "casa"]), ref: z.record(z.string(), z.string()), nombre: z.string(), detalle: z.string().nullable() })), ligada: z.array(z.string()) }),
      ejemplo: (e) => ({ persona: e.registro }),
      async ejecutar(ctx, e) {
        await viva(ctx.tx, e.persona, undefined);
        const ligada = (await ctx.tx.query("select kind from people_links where person_id = $1", [e.persona])).rows.map((r) => r.kind as string);
        return { opciones: await ofrecerLigas(ctx, prov), ligada };
      },
    }),

    defineAction({
      id: "personas.ligar",
      descripcion: "Liga a esta persona con alguien que ya tienes en «Para regalar», en una cuenta entre amigos o entre quienes viven en tu casa; «ref» es la que dio «ofrecer_ligas». No copia nada: solo guarda a cuál apunta, y cada cosa se liga a una sola persona. Una persona lleva una liga de cada tipo.",
      permiso: "datos",
      agentes: false,
      entrada: z.strictObject({ persona: id, tipo: z.enum(["regalos", "amigos", "casa"]), ref: z.record(z.string(), z.string()) }),
      salida: z.object({ persona: salidaPersona }),
      ejemplo: (e) => ({ persona: e.registro, tipo: "regalos" as const, ref: { persona: e.registro } }),
      async ejecutar(ctx, e) {
        await viva(ctx.tx, e.persona);
        const opcion = (await ofrecerLigas(ctx, prov)).find((o) => o.tipo === e.tipo && JSON.stringify(o.ref) === JSON.stringify(e.ref));
        if (!opcion) throw new DomainError("no_existe", "eso no se puede ligar: no existe, no lo ves o ya está ligado a otra persona");
        await ctx.tx.query("delete from people_links where person_id = $1 and kind = $2", [e.persona, e.tipo]);
        await ctx.tx.query("insert into people_links (user_id, person_id, kind, ref) values ($1, $2, $3, $4)", [ctx.userId, e.persona, e.tipo, JSON.stringify(opcion.ref)]);
        return { persona: await una(ctx, prov, e.persona, await hoyDe(ctx.tx, ctx.ahora)) };
      },
    }),

    defineAction({
      id: "personas.desligar",
      descripcion: "Quita la liga de una persona con «Para regalar», una cuenta entre amigos o Casa. No borra nada allá: solo deja de apuntar.",
      permiso: "datos",
      agentes: false,
      entrada: z.strictObject({ persona: id, tipo: z.enum(["regalos", "amigos", "casa"]) }),
      salida: z.object({ persona: salidaPersona }),
      ejemplo: (e) => ({ persona: e.registro, tipo: "regalos" as const }),
      async ejecutar(ctx, e) {
        await viva(ctx.tx, e.persona);
        await ctx.tx.query("delete from people_links where person_id = $1 and kind = $2", [e.persona, e.tipo]);
        return { persona: await una(ctx, prov, e.persona, await hoyDe(ctx.tx, ctx.ahora)) };
      },
    }),

    defineAction({
      id: "personas.abrir_a_llaves",
      descripcion: "Abre o cierra Personas a tus llaves y conexiones. Cerrada (por omisión) ninguna llave ve ni cambia nada de Personas; abierta, solo una llave o una conexión tuyas (nunca un widget, un enlace público ni un aviso a otra dirección). Solo con tu sesión.",
      permiso: "datos",
      agentes: false,
      entrada: z.strictObject({ abierta: z.boolean() }),
      salida: z.object({ abierta: z.boolean() }),
      ejemplo: () => ({ abierta: false }),
      async ejecutar(ctx, e) {
        await ctx.tx.query("insert into people_settings (user_id, open_to_keys) values ($1, $2) on conflict (user_id) do update set open_to_keys = excluded.open_to_keys, updated_at = now()", [ctx.userId, e.abierta]);
        return { abierta: e.abierta };
      },
    }),
  ];
}
