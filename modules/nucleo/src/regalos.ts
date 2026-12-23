import { DomainError, FECHA_FIJA, MAX_FECHAS, MAX_IDEAS, MAX_PERSONAS, NOMBRE_DE_OCASION, OCASIONES, type Ocasion, type PrecioVisto, anotarPrecioVisto, bajaDePrecio, centsToPesos, cuentaDelAnio, diaDeAnioValido, etapasDeRegalo, fechaPrincipal, frasePlazoDeRegalo, historiaDeAnios, isCalendarDate, llegoAlObjetivo, parecidoA, pesosToCents, proximaVez, textoDeFecha } from "@nodo/core";
import type { Tx } from "@nodo/db";
import { type ActionDef, type AvisosPersonales, type Pendiente, defineAction, registrarAvisosPersonales } from "@nodo/plugin-sdk";
import { z } from "zod";
import { id } from "./comun.ts";
import { hoyDe } from "./documentos.ts";

// «Para regalar», dentro de «Por comprar»: las personas a quienes la persona regala, sus fechas, las ideas con su precio, lo ya regalado y un
// presupuesto por persona y año. Un regalo es una sorpresa: todo es solo de quien lo escribió (la seguridad por filas no deja pasar a
// nadie más: ni quien comparte «Por comprar», ni el espacio, ni el operador, ni ninguna llave) y por eso ninguna acción es para agentes.
// «Por comprar» no escribe en Finanzas: «comprar» ofrece el gasto y la web lo registra con la acción de Finanzas y su huella (una sola vez);
// aquí solo se guarda a qué renglón del libro quedó ligado, para poder deshacerlo.

const fecha = z.string().refine(isCalendarDate, "debe ser una fecha AAAA-MM-DD");
const ocasion = z.enum(OCASIONES);
const monto = z.union([z.string(), z.number()]).describe("En pesos, por ejemplo 450 o 1450.50.");
const texto = (max: number) => z.string().trim().max(max);
const enlace = z.string().trim().max(2000);
const esHttps = (t: string) => /^https:\/\/[^\s]+$/.test(t);

function centavos(valor: unknown, que: string, cero = false): number {
  const c = pesosToCents(valor);
  if (c === null || c < 0 || (c === 0 && !cero)) throw new DomainError("invalido", `«${que}» va en pesos${cero ? "" : " y debe ser mayor que cero"} (por ejemplo 450 o 1450.50)`);
  return c;
}
const pesos = (c: number | string | null): string | null => (c === null ? null : centsToPesos(Number(c)));

interface FilaPersona {
  id: string;
  name: string;
  relation: string | null;
  likes: string | null;
  avoid: string | null;
  size: string | null;
  notify: boolean;
  notice_days: number;
  log_expense: boolean;
  tone: number;
  version: number;
}
interface FilaFecha {
  id: string;
  recipient_id: string;
  kind: Ocasion;
  label: string | null;
  month: number;
  day: number;
  year: number | null;
}
interface FilaIdea {
  id: string;
  recipient_id: string;
  name: string;
  note: string | null;
  store: string | null;
  link: string | null;
  price_cents: string | null;
  target_cents: string | null;
  prices: PrecioVisto[];
  status: "idea" | "comprado" | "regalado";
  occasion: Ocasion | null;
  occasion_year: number | null;
  bought_on: string | null;
  paid_cents: string | null;
  given_on: string | null;
  given_note: string | null;
  expense: { area: string; renglon: string } | null;
  version: number;
}

const COLUMNAS_PERSONA = "id, name, relation, likes, avoid, size, notify, notice_days, log_expense, tone, version";
const COLUMNAS_IDEA = "id, recipient_id, name, note, store, link, price_cents, target_cents, prices, status, occasion, occasion_year, to_char(bought_on, 'YYYY-MM-DD') as bought_on, paid_cents, to_char(given_on, 'YYYY-MM-DD') as given_on, given_note, expense, version";

const MOTIVO_DE_GASTO = "compré un regalo";

async function leerFechas(tx: Tx, personas?: string[]): Promise<FilaFecha[]> {
  const { rows } = await tx.query("select id, recipient_id, kind, label, month, day, year from gift_dates where ($1::uuid[] is null or recipient_id = any ($1)) order by month, day, id", [personas ?? null]);
  return rows;
}

const salidaFecha = z.object({
  id,
  tipo: ocasion,
  etiqueta: z.string().nullable(),
  mes: z.number().int(),
  dia: z.number().int(),
  anio: z.number().int().nullable(),
  texto: z.string().describe("«cumple 30», «cumpleaños», «Navidad»."),
  proxima: z.string().describe("La siguiente vez que cae, AAAA-MM-DD."),
  dias: z.number().int(),
  aviso_el: z.string().nullable().describe("El día en que avisará la próxima vez (null si no avisa o ya pasó)."),
  principal: z.boolean().describe("La que lleva a la persona: la suya más próxima (Navidad y el Día de las madres se cuentan aparte)."),
});
const salidaPrecio = z.object({ fecha: z.string(), precio: z.string(), tienda: z.string().nullable() });
const salidaIdea = z.object({
  id,
  version: z.number().int(),
  nombre: z.string(),
  nota: z.string().nullable(),
  tienda: z.string().nullable(),
  enlace: z.string().nullable(),
  precio: z.string().nullable(),
  objetivo: z.string().nullable(),
  foto: z.boolean(),
  estado: z.enum(["idea", "comprado", "regalado"]),
  ocasion: ocasion.nullable(),
  ocasion_anio: z.number().int().nullable(),
  comprado_el: z.string().nullable(),
  pagado: z.string().nullable(),
  regalado_el: z.string().nullable(),
  nota_regalo: z.string().nullable(),
  gasto: z.object({ area: z.string(), renglon: z.string() }).nullable().describe("El gasto que se anotó en Finanzas, si se anotó."),
  baja: z.object({ de: z.string(), a: z.string(), pct: z.number().int() }).nullable(),
  llego_al_objetivo: z.boolean(),
  parecido: z.object({ nombre: z.string(), anio: z.number().int() }).nullable().describe("Un regalo de antes que se le parece."),
  cabe: z.boolean().nullable().describe("Si cabe en lo que queda del presupuesto de este año (null si no hay presupuesto o ya está comprado)."),
  precios: z.array(salidaPrecio),
});
const salidaCuenta = z.object({ anio: z.number().int(), presupuesto: z.string().nullable(), gastado: z.string(), libre: z.string().nullable(), pct: z.number().int() });
const salidaPersona = z.object({
  id,
  version: z.number().int(),
  nombre: z.string(),
  relacion: z.string().nullable(),
  gusta: z.string().nullable(),
  evitar: z.string().nullable(),
  talla: z.string().nullable(),
  foto: z.boolean(),
  tono: z.number().int().min(0).max(5).describe("El color de su círculo, de 0 a 5."),
  avisar: z.boolean(),
  avisar_dias: z.number().int(),
  anotar_gasto: z.boolean(),
  fechas: z.array(salidaFecha),
  proxima: salidaFecha.nullable(),
  ideas: z.array(salidaIdea),
  presupuesto: salidaCuenta.describe("El del año en juego: el de su fecha principal más próxima (si cae el año que viene, el del año que viene)."),
  presupuesto_hoy: salidaCuenta.describe("El de este año."),
  historia: z.array(salidaCuenta).describe("Los años anteriores al año en juego."),
});

type Cuenta = ReturnType<typeof cuentaDelAnio>;
const aCuenta = (c: Cuenta) => ({ anio: c.anio, presupuesto: pesos(c.presupuesto), gastado: pesos(c.gastado)!, libre: pesos(c.libre), pct: c.pct });

/** Todo lo de una persona armado para la pantalla, a partir de filas ya leídas. */
function armarPersona(p: FilaPersona, fechas: FilaFecha[], ideas: FilaIdea[], presupuestos: { recipient_id: string; year: number; amount_cents: string }[], fotos: Set<string>, hoy: string) {
  const anio = Number(hoy.slice(0, 4));
  const fs0 = fechas
    .filter((f) => f.recipient_id === p.id)
    .map((f) => {
      const v = proximaVez({ tipo: f.kind, etiqueta: f.label, mes: f.month, dia: f.day, anio: f.year }, hoy);
      const aviso = p.notify ? etapasDeRegalo(v.fecha, p.notice_days).find((e) => e.fecha >= hoy) : undefined;
      return { id: f.id, tipo: f.kind, etiqueta: f.label, mes: f.month, dia: f.day, anio: f.year, texto: textoDeFecha({ tipo: f.kind, etiqueta: f.label, mes: f.month, dia: f.day, anio: f.year }, v.numero), proxima: v.fecha, dias: v.dias, aviso_el: aviso?.fecha ?? null, principal: false };
    })
    .sort((a, b) => a.dias - b.dias || a.id.localeCompare(b.id));
  const principal = fechaPrincipal(fs0);
  const fs = fs0.map((f) => ({ ...f, principal: f === principal }));
  const mias = ideas.filter((i) => i.recipient_id === p.id);
  // una compra cuenta en el año de la fecha para la que es (comprar en diciembre para un cumpleaños de enero es del año que viene)
  const compras = mias.filter((i) => i.status !== "idea").map((i) => ({ fecha: `${i.occasion_year ?? i.bought_on!.slice(0, 4)}-01-01`, centavos: Number(i.paid_cents) }));
  const pres = presupuestos.filter((b) => b.recipient_id === p.id).map((b) => ({ anio: b.year, centavos: Number(b.amount_cents) }));
  const enJuego = principal ? Number(principal.proxima.slice(0, 4)) : anio;
  const cuenta = cuentaDelAnio(enJuego, pres, compras);
  const regalados = mias.filter((i) => i.status !== "idea").map((i) => ({ nombre: i.name, anio: Number((i.given_on ?? i.bought_on)!.slice(0, 4)) }));
  const aIdea = (i: FilaIdea) => {
    const baja = i.status === "idea" ? bajaDePrecio(i.prices) : null;
    const precio = i.price_cents === null ? null : Number(i.price_cents);
    const parecido = i.status === "idea" ? parecidoA(i.name, regalados) : null;
    return {
      id: i.id,
      version: i.version,
      nombre: i.name,
      nota: i.note,
      tienda: i.store,
      enlace: i.link,
      precio: pesos(precio),
      objetivo: pesos(i.target_cents),
      foto: fotos.has(i.id),
      estado: i.status,
      ocasion: i.occasion,
      ocasion_anio: i.occasion_year,
      comprado_el: i.bought_on,
      pagado: pesos(i.paid_cents),
      regalado_el: i.given_on,
      nota_regalo: i.given_note,
      gasto: i.expense,
      baja: baja ? { de: pesos(baja.de)!, a: pesos(baja.a)!, pct: baja.pct } : null,
      llego_al_objetivo: i.status === "idea" && llegoAlObjetivo(precio, i.target_cents === null ? null : Number(i.target_cents)),
      parecido: parecido ? { nombre: parecido.nombre, anio: parecido.anio } : null,
      cabe: i.status === "idea" && precio !== null && cuenta.libre !== null ? precio <= cuenta.libre : null,
      precios: i.prices.map((x) => ({ fecha: x.fecha, precio: pesos(x.precio)!, tienda: x.tienda ?? null })),
    };
  };
  // primero lo que se puede regalar; lo regalado, de lo más reciente a lo más viejo
  const orden = { idea: 0, comprado: 1, regalado: 2 } as const;
  const lista = mias.map(aIdea).sort((a, b) => orden[a.estado] - orden[b.estado] || (b.regalado_el ?? b.comprado_el ?? "").localeCompare(a.regalado_el ?? a.comprado_el ?? ""));
  return {
    id: p.id,
    version: p.version,
    nombre: p.name,
    relacion: p.relation,
    gusta: p.likes,
    evitar: p.avoid,
    talla: p.size,
    foto: fotos.has(p.id),
    tono: p.tone,
    avisar: p.notify,
    avisar_dias: p.notice_days,
    anotar_gasto: p.log_expense,
    fechas: fs,
    proxima: fs[0] ?? null,
    ideas: lista,
    presupuesto: aCuenta(cuenta),
    presupuesto_hoy: aCuenta(cuentaDelAnio(anio, pres, compras)),
    historia: historiaDeAnios(enJuego, pres, compras).map(aCuenta),
  };
}

async function leerTodo(tx: Tx, hoy: string) {
  const { rows: personas } = (await tx.query(`select ${COLUMNAS_PERSONA} from gift_people where not archived order by created_at, id`)) as { rows: FilaPersona[] };
  if (!personas.length) return [];
  const ids = personas.map((p) => p.id);
  const [fechas, ideas, presupuestos, fotos] = await Promise.all([
    leerFechas(tx, ids),
    tx.query(`select ${COLUMNAS_IDEA} from gift_ideas where not archived and recipient_id = any ($1) order by created_at, id`, [ids]),
    tx.query("select recipient_id, year, amount_cents from gift_budgets where recipient_id = any ($1)", [ids]),
    tx.query("select ref_id from app.regalo_fotos_propias()"),
  ]);
  const conFoto = new Set<string>(fotos.rows.map((r: { ref_id: string }) => r.ref_id));
  return personas.map((p) => armarPersona(p, fechas, ideas.rows as FilaIdea[], presupuestos.rows, conFoto, hoy));
}

async function persona(tx: Tx, uuid: string, version: number, bloquear = true): Promise<FilaPersona> {
  const { rows } = await tx.query(`select ${COLUMNAS_PERSONA} from gift_people where id = $1 and not archived${bloquear ? " for update" : ""}`, [uuid]);
  if (!rows[0]) throw new DomainError("no_existe", "esa persona no existe o ya no está");
  if (rows[0].version !== version) throw new DomainError("conflicto", `la persona va en la versión ${rows[0].version} y mandaste la ${version}: se cambió en otro dispositivo, vuelve a leerla`, { version: rows[0].version });
  return rows[0];
}

async function idea(tx: Tx, uuid: string, version: number): Promise<FilaIdea> {
  const { rows } = await tx.query(`select ${COLUMNAS_IDEA} from gift_ideas where id = $1 and not archived for update`, [uuid]);
  if (!rows[0]) throw new DomainError("no_existe", "esa idea no existe o ya no está");
  if (rows[0].version !== version) throw new DomainError("conflicto", `la idea va en la versión ${rows[0].version} y mandaste la ${version}: se cambió en otro dispositivo, vuelve a leerla`, { version: rows[0].version });
  return rows[0];
}

const fechaDeEntrada = z.strictObject({
  tipo: ocasion,
  etiqueta: texto(60).optional().describe("Obligatoria en «otro»: cómo se llama la fecha («Su santo»)."),
  mes: z.number().int().min(1).max(12).optional().describe("Navidad y el Día de las madres traen la suya: el 25 de diciembre y el 10 de mayo."),
  dia: z.number().int().min(1).max(31).optional(),
  anio: z.number().int().min(1900).max(2200).optional().describe("El año en que nació o se casó. Sin él no se dice cuántos años cumple."),
});

/** Las fechas que manda la persona, ya revisadas y completas. */
function limpiarFechas(entrada: z.infer<typeof fechaDeEntrada>[], hoy: string) {
  if (entrada.length > MAX_FECHAS) throw new DomainError("limite", `una persona lleva hasta ${MAX_FECHAS} fechas`);
  return entrada.map((f) => {
    const fija = FECHA_FIJA[f.tipo];
    const mes = fija?.mes ?? f.mes;
    const dia = fija?.dia ?? f.dia;
    if (mes === undefined || dia === undefined) throw new DomainError("invalido", "falta el mes y el día de la fecha");
    if (fija && ((f.mes !== undefined && f.mes !== fija.mes) || (f.dia !== undefined && f.dia !== fija.dia))) throw new DomainError("invalido", `${NOMBRE_DE_OCASION[f.tipo]} es siempre el ${fija.dia} del mes ${fija.mes}: si la quieres otro día, usa «otro»`);
    if (!diaDeAnioValido(mes, dia)) throw new DomainError("invalido", "ese día no existe en ese mes");
    if (f.tipo === "otro" && !f.etiqueta) throw new DomainError("invalido", "una fecha «otro» necesita su nombre");
    if (f.anio !== undefined && f.anio > Number(hoy.slice(0, 4))) throw new DomainError("invalido", "el año no puede ser el de un futuro: sin él no se dice la edad");
    return { tipo: f.tipo, etiqueta: f.tipo === "otro" ? f.etiqueta! : null, mes, dia, anio: f.tipo === "cumple" || f.tipo === "aniversario" ? (f.anio ?? null) : null };
  });
}

export const regalos: ActionDef[] = [
  defineAction({
    id: "nucleo.leer_regalos",
    descripcion: "Tus regalos de «Para regalar»: las personas a quienes regalas, su próxima fecha, las ideas con precio, lo ya regalado y el presupuesto de cada una este año y los anteriores. Son solo tuyos: nadie más lo ve, ni quien comparte tu «Por comprar».",
    permiso: "leer",
    agentes: false,
    entrada: z.strictObject({}),
    salida: z.object({
      hoy: z.string().describe("Tu día de hoy, AAAA-MM-DD, en tu zona horaria."),
      anio: z.number().int(),
      personas: z.array(salidaPersona),
    }),
    ejemplo: () => ({}),
    async ejecutar({ tx, ahora }) {
      const hoy = await hoyDe(tx, ahora);
      return { hoy, anio: Number(hoy.slice(0, 4)), personas: await leerTodo(tx, hoy) };
    },
  }),

  defineAction({
    id: "nucleo.guardar_persona_de_regalos",
    descripcion: `Añade a alguien a quien regalas o cambia sus datos. Sin «persona» crea una (pide «nombre»); con «persona» y su «version» cambia solo lo que mandas. «fechas» reemplaza todas sus fechas (hasta ${MAX_FECHAS}): cumpleaños (con el año solo si quieres que diga cuántos cumple), aniversario, Navidad (25 de diciembre), Día de las madres (10 de mayo) u otra que tú nombras. «avisar» y «avisar_dias» dicen si avisa y con cuántos días de anticipación; «anotar_gasto» ofrece anotar en Finanzas lo que compres. Hasta ${MAX_PERSONAS} personas.`,
    permiso: "datos",
    agentes: false,
    entrada: z.strictObject({
      persona: id.optional().describe("La persona a cambiar; sin ella, se crea una."),
      version: z.number().int().min(1).optional().describe("La versión que leíste; obligatoria al cambiar."),
      nombre: texto(60).min(1).optional(),
      relacion: texto(40).nullable().optional().describe("«Tu hermana», «Tu amigo»."),
      gusta: texto(200).nullable().optional(),
      evitar: texto(200).nullable().optional(),
      talla: texto(80).nullable().optional(),
      avisar: z.boolean().optional(),
      avisar_dias: z.number().int().min(1).max(90).optional(),
      anotar_gasto: z.boolean().optional(),
      fechas: z.array(fechaDeEntrada).optional(),
    }),
    salida: z.object({ persona: salidaPersona, creada: z.boolean() }),
    ejemplo: () => ({ nombre: "Elena", relacion: "Tu hermana", fechas: [{ tipo: "cumple" as const, mes: 1, dia: 6, anio: 1997 }] }),
    async ejecutar({ tx, userId, ahora }, e) {
      const hoy = await hoyDe(tx, ahora);
      const fechas = e.fechas ? limpiarFechas(e.fechas, hoy) : null;
      let uuid = e.persona;
      let creada = false;
      if (!uuid) {
        if (!e.nombre) throw new DomainError("invalido", "para añadir a alguien manda su «nombre»");
        const { rows: n } = await tx.query("select count(*)::int as n from gift_people where not archived");
        if (n[0].n >= MAX_PERSONAS) throw new DomainError("limite", `ya tienes ${MAX_PERSONAS} personas: quita a alguien antes de añadir a otra`);
        uuid = (await tx.query("insert into gift_people (user_id, name, relation, likes, avoid, size, notify, notice_days, log_expense, tone) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, (select count(*)::int % 6 from gift_people)) returning id", [userId, e.nombre, e.relacion || null, e.gusta || null, e.evitar || null, e.talla || null, e.avisar ?? true, e.avisar_dias ?? 7, e.anotar_gasto ?? false])).rows[0].id as string;
        creada = true;
      } else {
        if (e.version === undefined) throw new DomainError("invalido", "para cambiar a alguien manda la «version» que leíste");
        const antes = await persona(tx, uuid, e.version);
        await tx.query(
          "update gift_people set name = $2, relation = $3, likes = $4, avoid = $5, size = $6, notify = $7, notice_days = $8, log_expense = $9, version = version + 1, updated_at = now() where id = $1",
          [uuid, e.nombre ?? antes.name, e.relacion === undefined ? antes.relation : e.relacion || null, e.gusta === undefined ? antes.likes : e.gusta || null, e.evitar === undefined ? antes.avoid : e.evitar || null, e.talla === undefined ? antes.size : e.talla || null, e.avisar ?? antes.notify, e.avisar_dias ?? antes.notice_days, e.anotar_gasto ?? antes.log_expense],
        );
      }
      if (fechas) {
        await tx.query("delete from gift_dates where recipient_id = $1", [uuid]);
        for (const f of fechas) await tx.query("insert into gift_dates (user_id, recipient_id, kind, label, month, day, year) values ($1, $2, $3, $4, $5, $6, $7)", [userId, uuid, f.tipo, f.etiqueta, f.mes, f.dia, f.anio]);
      }
      const todas = await leerTodo(tx, hoy);
      return { persona: todas.find((p) => p.id === uuid)!, creada };
    },
  }),

  defineAction({
    id: "nucleo.archivar_persona_de_regalos",
    descripcion: "Quita a una persona de tu lista de regalos con sus ideas y fechas, sin borrar nada: lo que ya compraste para ella sigue contando en el presupuesto de su año. Con «archivada: false» la trae de vuelta.",
    permiso: "datos",
    agentes: false,
    entrada: z.strictObject({ persona: id, version: z.number().int().min(1), archivada: z.boolean().default(true) }),
    salida: z.object({ persona: id, version: z.number().int(), archivada: z.boolean() }),
    ejemplo: () => ({ persona: "00000000-0000-4000-8000-000000000001", version: 1 }),
    async ejecutar({ tx }, e) {
      const { rows } = await tx.query("select version, archived from gift_people where id = $1 for update", [e.persona]);
      if (!rows[0] || rows[0].archived === e.archivada) throw new DomainError("no_existe", e.archivada ? "esa persona no existe o ya está quitada" : "esa persona no existe o no estaba quitada");
      if (rows[0].version !== e.version) throw new DomainError("conflicto", `la persona va en la versión ${rows[0].version} y mandaste la ${e.version}: vuelve a leerla`, { version: rows[0].version });
      if (!e.archivada) {
        const { rows: n } = await tx.query("select count(*)::int as n from gift_people where not archived");
        if (n[0].n >= MAX_PERSONAS) throw new DomainError("limite", `ya tienes ${MAX_PERSONAS} personas: quita a alguien antes`);
      }
      const r = await tx.query("update gift_people set archived = $2, version = version + 1, updated_at = now() where id = $1 returning version", [e.persona, e.archivada]);
      return { persona: e.persona, version: r.rows[0].version, archivada: e.archivada };
    },
  }),

  defineAction({
    id: "nucleo.fijar_presupuesto_de_regalos",
    descripcion: "Pone cuánto quieres gastar en regalos para una persona desde un año. Un año sin presupuesto propio usa el último anterior, así que cada año empieza de cero gastado con el mismo tope. Se compara con lo que compras, no con las ideas. Sin «anio», el de hoy. Con «monto: null» quita el presupuesto de ese año.",
    permiso: "datos",
    agentes: false,
    entrada: z.strictObject({ persona: id, anio: z.number().int().min(1900).max(2200).optional(), monto: monto.nullable() }),
    salida: z.object({ persona: salidaPersona }),
    ejemplo: () => ({ persona: "00000000-0000-4000-8000-000000000001", monto: "1500" }),
    async ejecutar({ tx, userId, ahora }, e) {
      const hoy = await hoyDe(tx, ahora);
      const anio = e.anio ?? Number(hoy.slice(0, 4));
      const { rows } = await tx.query("select 1 from gift_people where id = $1 and not archived for update", [e.persona]);
      if (!rows[0]) throw new DomainError("no_existe", "esa persona no existe o ya no está");
      if (e.monto === null) await tx.query("delete from gift_budgets where recipient_id = $1 and year = $2", [e.persona, anio]);
      else await tx.query("insert into gift_budgets (user_id, recipient_id, year, amount_cents) values ($1, $2, $3, $4) on conflict (recipient_id, year) do update set amount_cents = excluded.amount_cents", [userId, e.persona, anio, centavos(e.monto, "monto", true)]);
      await tx.query("update gift_people set version = version + 1, updated_at = now() where id = $1", [e.persona]);
      return { persona: (await leerTodo(tx, hoy)).find((p) => p.id === e.persona)! };
    },
  }),

  defineAction({
    id: "nucleo.guardar_idea_de_regalo",
    descripcion: `Guarda una idea de regalo para una persona o cambia una. Sin «idea» crea una (pide «persona» y «nombre»); con «idea» y su «version» cambia solo lo que mandas. «enlace» solo se guarda si es https y se muestra como texto. «precio» es el que viste; «objetivo» es el precio al que quieres que te avise («Avísame si baja a…»; tú anotas los precios, Nodo no revisa tiendas). Hasta ${MAX_IDEAS} ideas por persona.`,
    permiso: "datos",
    agentes: false,
    entrada: z.strictObject({
      idea: id.optional(),
      version: z.number().int().min(1).optional(),
      persona: id.optional().describe("Obligatoria al crear."),
      nombre: texto(80).min(1).optional(),
      nota: texto(200).nullable().optional().describe("Dónde la viste, por qué."),
      tienda: texto(80).nullable().optional(),
      enlace: enlace.nullable().optional(),
      precio: monto.nullable().optional(),
      objetivo: monto.nullable().optional(),
    }),
    salida: z.object({ persona: salidaPersona, idea: id }),
    ejemplo: () => ({ persona: "00000000-0000-4000-8000-000000000001", nombre: "Tetera de barro", precio: "600" }),
    async ejecutar({ tx, userId, ahora }, e) {
      const hoy = await hoyDe(tx, ahora);
      let url: string | null | undefined;
      if (e.enlace !== undefined) {
        if (e.enlace === null || e.enlace === "") url = null;
        else if (!esHttps(e.enlace)) throw new DomainError("invalido", "el enlace debe empezar con https://");
        else url = e.enlace;
      }
      const precio = e.precio === undefined ? undefined : e.precio === null ? null : centavos(e.precio, "precio");
      const objetivo = e.objetivo === undefined ? undefined : e.objetivo === null ? null : centavos(e.objetivo, "objetivo");
      let uuid = e.idea;
      let dePersona: string;
      if (!uuid) {
        if (!e.persona || !e.nombre) throw new DomainError("invalido", "para guardar una idea manda la «persona» y el «nombre»");
        const { rows: p } = await tx.query("select 1 from gift_people where id = $1 and not archived for update", [e.persona]);
        if (!p[0]) throw new DomainError("no_existe", "esa persona no existe o ya no está");
        const { rows: n } = await tx.query("select count(*)::int as n from gift_ideas where recipient_id = $1 and not archived", [e.persona]);
        if (n[0].n >= MAX_IDEAS) throw new DomainError("limite", `ya tiene ${MAX_IDEAS} ideas: quita alguna antes`);
        const prices = precio ? JSON.stringify([{ fecha: hoy, precio, ...(e.tienda ? { tienda: e.tienda } : {}) }]) : "[]";
        uuid = (await tx.query("insert into gift_ideas (user_id, recipient_id, name, note, store, link, price_cents, target_cents, prices) values ($1, $2, $3, $4, $5, $6, $7, $8, $9) returning id", [userId, e.persona, e.nombre, e.nota || null, e.tienda || null, url ?? null, precio ?? null, objetivo ?? null, prices])).rows[0].id as string;
        dePersona = e.persona;
      } else {
        if (e.version === undefined) throw new DomainError("invalido", "para cambiar una idea manda la «version» que leíste");
        const antes = await idea(tx, uuid, e.version);
        if (antes.status !== "idea" && (precio !== undefined || objetivo !== undefined)) throw new DomainError("invalido", "una idea que ya compraste no cambia de precio");
        await tx.query(
          "update gift_ideas set name = $2, note = $3, store = $4, link = $5, price_cents = $6, target_cents = $7, version = version + 1, updated_at = now() where id = $1",
          [uuid, e.nombre ?? antes.name, e.nota === undefined ? antes.note : e.nota || null, e.tienda === undefined ? antes.store : e.tienda || null, url === undefined ? antes.link : url, precio === undefined ? antes.price_cents : precio, objetivo === undefined ? antes.target_cents : objetivo],
        );
        dePersona = antes.recipient_id;
      }
      return { persona: (await leerTodo(tx, hoy)).find((p) => p.id === dePersona)!, idea: uuid };
    },
  }),

  defineAction({
    id: "nucleo.anotar_precio_de_regalo",
    descripcion: "Anota el precio que viste hoy de una idea (con su tienda). Si ese día y esa tienda ya había uno, lo corrige. Sin «precio» confirma el actual. Dice si bajó contra el último precio de la misma tienda y si ya llegó a tu «objetivo».",
    permiso: "datos",
    agentes: false,
    entrada: z.strictObject({ idea: id, version: z.number().int().min(1), precio: monto.optional(), tienda: texto(80).optional(), fecha: fecha.optional() }),
    salida: z.object({ persona: salidaPersona, baja: z.object({ de: z.string(), a: z.string(), pct: z.number().int() }).nullable(), llego_al_objetivo: z.boolean() }),
    ejemplo: () => ({ idea: "00000000-0000-4000-8000-000000000001", version: 1, precio: "400" }),
    async ejecutar({ tx, ahora }, e) {
      const hoy = await hoyDe(tx, ahora);
      const antes = await idea(tx, e.idea, e.version);
      if (antes.status !== "idea") throw new DomainError("invalido", "una idea que ya compraste no cambia de precio");
      const cents = e.precio === undefined ? (antes.price_cents === null ? null : Number(antes.price_cents)) : centavos(e.precio, "precio");
      if (cents === null) throw new DomainError("invalido", "esta idea no tiene precio: manda el «precio»");
      const tienda = e.tienda ?? antes.store ?? null;
      const historial = anotarPrecioVisto(antes.prices, { fecha: e.fecha ?? hoy, precio: cents, tienda });
      // el precio de la idea es el último que se vio, aunque este se anote con una fecha anterior
      const vigente = historial.at(-1)!.precio;
      await tx.query("update gift_ideas set price_cents = $2, prices = $3, store = coalesce($4, store), version = version + 1, updated_at = now() where id = $1", [e.idea, vigente, JSON.stringify(historial), e.tienda ?? null]);
      const baja = bajaDePrecio(historial);
      return {
        persona: (await leerTodo(tx, hoy)).find((p) => p.id === antes.recipient_id)!,
        baja: baja ? { de: pesos(baja.de)!, a: pesos(baja.a)!, pct: baja.pct } : null,
        llego_al_objetivo: llegoAlObjetivo(vigente, antes.target_cents === null ? null : Number(antes.target_cents)),
      };
    },
  }),

  defineAction({
    id: "nucleo.comprar_regalo",
    descripcion: "«Ya lo compré»: marca la idea como comprada, con lo que pagaste (por omisión, su precio), el día y para qué ocasión (por omisión, la próxima fecha de esa persona). Cuenta en el presupuesto del año de la compra. Responde «gasto_sugerido», lo que se puede anotar en Finanzas con su huella: «Por comprar» no escribe en Finanzas, lo hace la pantalla.",
    permiso: "datos",
    agentes: false,
    entrada: z.strictObject({ idea: id, version: z.number().int().min(1), pagado: monto.optional(), fecha: fecha.optional(), ocasion: ocasion.optional() }),
    salida: z.object({
      persona: salidaPersona,
      gasto_sugerido: z.object({ concepto: z.string(), monto: z.string(), moneda: z.literal("MXN"), fecha: z.string(), huella: z.string() }),
    }),
    ejemplo: () => ({ idea: "00000000-0000-4000-8000-000000000001", version: 1 }),
    async ejecutar({ tx, ahora }, e) {
      const hoy = await hoyDe(tx, ahora);
      const antes = await idea(tx, e.idea, e.version);
      if (antes.status !== "idea") throw new DomainError("invalido", "esa idea ya está comprada");
      const cents = e.pagado !== undefined ? centavos(e.pagado, "pagado", true) : antes.price_cents === null ? null : Number(antes.price_cents);
      if (cents === null) throw new DomainError("invalido", "no sé cuánto pagaste: manda «pagado»");
      const dia = e.fecha ?? hoy;
      // la ocasión: la que dice la persona o, sin decir, la más próxima de esa persona
      const fechas = await leerFechas(tx, [antes.recipient_id]);
      const candidatas = fechas.filter((f) => !e.ocasion || f.kind === e.ocasion).map((f) => ({ f, v: proximaVez({ tipo: f.kind, etiqueta: f.label, mes: f.month, dia: f.day, anio: f.year }, dia) })).sort((a, b) => a.v.dias - b.v.dias);
      const ocasion = e.ocasion ?? candidatas[0]?.f.kind ?? null;
      const anioOcasion = ocasion ? Number((candidatas[0]?.v.fecha ?? dia).slice(0, 4)) : null;
      await tx.query("update gift_ideas set status = 'comprado', bought_on = $2, paid_cents = $3, occasion = $4, occasion_year = $5, version = version + 1, updated_at = now() where id = $1", [e.idea, dia, cents, ocasion, anioOcasion]);
      return {
        persona: (await leerTodo(tx, hoy)).find((p) => p.id === antes.recipient_id)!,
        // sin nombre ni cosa: Finanzas puede compartirse con la misma persona a quien se le regala
        gasto_sugerido: { concepto: "Regalo", monto: centsToPesos(cents), moneda: "MXN" as const, fecha: dia, huella: `regalo:${e.idea}` },
      };
    },
  }),

  defineAction({
    id: "nucleo.ligar_gasto_de_regalo",
    descripcion: "Anota que el gasto de una compra ya está en Finanzas: el «area» de Finanzas y el «renglon» del libro que devolvió. Sirve para poder deshacerlo después. Con «renglon: null» lo suelta.",
    permiso: "datos",
    agentes: false,
    entrada: z.strictObject({ idea: id, version: z.number().int().min(1), area: id.optional(), renglon: id.nullable() }),
    salida: z.object({ persona: salidaPersona }),
    ejemplo: () => ({ idea: "00000000-0000-4000-8000-000000000001", version: 1, renglon: null }),
    async ejecutar({ tx, ahora }, e) {
      const hoy = await hoyDe(tx, ahora);
      const antes = await idea(tx, e.idea, e.version);
      if (antes.status === "idea") throw new DomainError("invalido", "esa idea no está comprada");
      if (e.renglon !== null && !e.area) throw new DomainError("invalido", "falta el «area» de Finanzas");
      await tx.query("update gift_ideas set expense = $2, version = version + 1, updated_at = now() where id = $1", [e.idea, e.renglon === null ? null : JSON.stringify({ area: e.area, renglon: e.renglon })]);
      return { persona: (await leerTodo(tx, hoy)).find((p) => p.id === antes.recipient_id)! };
    },
  }),

  defineAction({
    id: "nucleo.dar_regalo",
    descripcion: "Marca una compra como regalada, con el día y, si quieres, cómo le fue («Le encantó»). Con «dado: false» vuelve a «comprado».",
    permiso: "datos",
    agentes: false,
    entrada: z.strictObject({ idea: id, version: z.number().int().min(1), dado: z.boolean().default(true), fecha: fecha.optional(), nota: texto(200).optional() }),
    salida: z.object({ persona: salidaPersona }),
    ejemplo: () => ({ idea: "00000000-0000-4000-8000-000000000001", version: 1 }),
    async ejecutar({ tx, ahora }, e) {
      const hoy = await hoyDe(tx, ahora);
      const antes = await idea(tx, e.idea, e.version);
      if (e.dado) {
        if (antes.status !== "comprado") throw new DomainError("invalido", "solo se regala lo que ya compraste");
        await tx.query("update gift_ideas set status = 'regalado', given_on = $2, given_note = $3, version = version + 1, updated_at = now() where id = $1", [e.idea, e.fecha ?? hoy, e.nota || null]);
      } else {
        if (antes.status !== "regalado") throw new DomainError("invalido", "esa compra no está regalada");
        await tx.query("update gift_ideas set status = 'comprado', given_on = null, given_note = null, version = version + 1, updated_at = now() where id = $1", [e.idea]);
      }
      return { persona: (await leerTodo(tx, hoy)).find((p) => p.id === antes.recipient_id)! };
    },
  }),

  defineAction({
    id: "nucleo.deshacer_compra_de_regalo",
    descripcion: "Deshace «Ya lo compré»: la idea vuelve a ser idea y deja de contar en el presupuesto. Si el gasto está en Finanzas, primero se deshace allá (con «deshacer» de su renglón) y se manda «sin_gasto: true»; si no, responde «invalido» y no cambia nada.",
    permiso: "datos",
    agentes: false,
    entrada: z.strictObject({ idea: id, version: z.number().int().min(1), sin_gasto: z.boolean().default(false) }),
    salida: z.object({ persona: salidaPersona }),
    ejemplo: () => ({ idea: "00000000-0000-4000-8000-000000000001", version: 1 }),
    async ejecutar({ tx, ahora }, e) {
      const hoy = await hoyDe(tx, ahora);
      const antes = await idea(tx, e.idea, e.version);
      if (antes.status === "idea") throw new DomainError("invalido", "esa idea no está comprada");
      if (antes.expense && !e.sin_gasto) throw new DomainError("invalido", "esa compra tiene su gasto en Finanzas: deshazlo allá primero", { gasto: antes.expense });
      await tx.query("update gift_ideas set status = 'idea', occasion = null, occasion_year = null, bought_on = null, paid_cents = null, given_on = null, given_note = null, expense = null, version = version + 1, updated_at = now() where id = $1", [e.idea]);
      return { persona: (await leerTodo(tx, hoy)).find((p) => p.id === antes.recipient_id)! };
    },
  }),

  defineAction({
    id: "nucleo.archivar_idea_de_regalo",
    descripcion: "Quita una idea de la lista sin borrar nada. Lo que ya compraste o regalaste se conserva (cuenta en el presupuesto y en lo ya regalado): solo se quitan las ideas.",
    permiso: "datos",
    agentes: false,
    entrada: z.strictObject({ idea: id, version: z.number().int().min(1) }),
    salida: z.object({ persona: salidaPersona }),
    ejemplo: () => ({ idea: "00000000-0000-4000-8000-000000000001", version: 1 }),
    async ejecutar({ tx, ahora }, e) {
      const hoy = await hoyDe(tx, ahora);
      const antes = await idea(tx, e.idea, e.version);
      if (antes.status !== "idea") throw new DomainError("invalido", "eso ya lo compraste: deshaz la compra para quitarlo");
      await tx.query("update gift_ideas set archived = true, version = version + 1, updated_at = now() where id = $1", [e.idea]);
      return { persona: (await leerTodo(tx, hoy)).find((p) => p.id === antes.recipient_id)! };
    },
  }),
];

// ——— avisos ———

const AVISO_REGALO = { id: "regalo", nombre: "Fechas de regalos", cosa: ["fecha de regalo", "fechas de regalo"] } as const;

/** Lo que dice un aviso: la ocasión y el plazo, sin edades ni cifras. Navidad y el Día de las madres no llevan nombre. */
function textoDeAviso(f: Pick<FilaFecha, "kind" | "label">, nombre: string, dias: number): string {
  const de = f.kind === "cumple" ? `Cumpleaños de ${nombre}` : f.kind === "aniversario" ? `Aniversario de ${nombre}` : f.kind === "otro" ? `${f.label} de ${nombre}` : NOMBRE_DE_OCASION[f.kind];
  return `${de} ${frasePlazoDeRegalo(dias)}`;
}

/**
 * Lo de regalos para el aviso y para «Hoy», con una sola consulta: cada etapa avisa una sola vez, el día que le toca, y solo si la persona
 * pidió que le avisen. «Hoy» (`completo`) suma lo que ya entró en su ventana de aviso. Navidad y el Día de las madres se dicen una vez,
 * aunque varias personas los compartan.
 */
export async function avisosDeRegalos(tx: Tx, hoy: string, completo: boolean): Promise<Pendiente[]> {
  const { rows } = await tx.query(
    `select p.id as persona, p.name, p.notice_days, d.id, d.kind, d.label, d.month, d.day, d.year
     from gift_dates d join gift_people p on p.id = d.recipient_id
     where p.notify and not p.archived order by p.created_at, d.month, d.day, d.id limit 600`,
  );
  const salida = new Map<string, Pendiente>();
  for (const r of rows as { persona: string; name: string; notice_days: number; id: string; kind: Ocasion; label: string | null; month: number; day: number; year: number | null }[]) {
    const v = proximaVez({ tipo: r.kind, etiqueta: r.label, mes: r.month, dia: r.day, anio: r.year }, hoy);
    const toca = etapasDeRegalo(v.fecha, r.notice_days).find((e) => e.fecha === hoy);
    const adentro = completo && v.dias <= r.notice_days;
    if (!toca && !adentro) continue;
    const comun = r.kind === "navidad" || r.kind === "madres";
    const clave = `regalos:${comun ? r.kind : r.persona}:${r.kind}:${toca ? toca.etapa : "hoy"}:${v.fecha}:${comun ? "" : r.id}`;
    if (!salida.has(clave)) salida.set(clave, { clave, tipo: AVISO_REGALO.id, fecha: hoy, texto: textoDeAviso({ kind: r.kind, label: r.label }, r.name, v.dias), ir: `/regalos/${r.persona}` });
  }
  return [...salida.values()];
}

export const avisosPersonalesDeRegalos: AvisosPersonales = {
  modulo: "regalos",
  nombre: "Regalos",
  tipos: [{ ...AVISO_REGALO, cosa: [...AVISO_REGALO.cosa] as [string, string] }],
  hoy: ({ tx, hoy, completo }) => avisosDeRegalos(tx, hoy, completo === true),
};
registrarAvisosPersonales("regalos", avisosPersonalesDeRegalos);

