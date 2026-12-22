import { randomUUID } from "node:crypto";
import { DomainError, FICHAS, MAX_LISTA, TIPOS_DE_DOCUMENTO, type TipoDeDocumento, avanceDeVigencia, cuantoFalta, diasEntre, etapasDeAviso, frasePlazo, isCalendarDate, limpiarLista, listaDeFabrica, normalizarDigitos, renovar, validarRenovacion, NOTA_DE_PASAPORTE, type PasoDeLista, type Renovacion } from "@nodo/core";
import type { Tx } from "@nodo/db";
import { type ActionDef, type AvisosPersonales, type Pendiente, defineAction, registrarAvisosPersonales } from "@nodo/plugin-sdk";
import { z } from "zod";
import { id } from "./comun.ts";

// Documentos de la persona (licencia, INE, pasaporte, visa, seguro, tarjeta de circulación y otros): cuándo vencen, cuándo avisar y qué
// hace falta para renovar. Son solo suyos (la seguridad por filas no deja pasar a nadie más, tampoco al operador) y solo guardan los
// últimos dígitos, nunca el número completo. El seguro de un auto que ya lleva Auto se muestra desde Auto, de solo lectura: no se
// duplica ni el dato ni el aviso.

const MAX_DOCUMENTOS = 30;
const fecha = z.string().refine(isCalendarDate, "debe ser una fecha AAAA-MM-DD");
const tipo = z.enum(TIPOS_DE_DOCUMENTO);

const COLUMNAS = "id, kind, name, detail, last_digits, to_char(issued_on, 'YYYY-MM-DD') as issued_on, to_char(expires_on, 'YYYY-MM-DD') as expires_on, notice_days, agenda, checklist, history, version";
const LEIDO = `select ${COLUMNAS} from documents`;

interface Fila {
  id: string;
  kind: TipoDeDocumento;
  name: string;
  detail: string | null;
  last_digits: string | null;
  issued_on: string | null;
  expires_on: string;
  notice_days: number;
  agenda: boolean;
  checklist: PasoDeLista[];
  history: Renovacion[];
  version: number;
}

export async function hoyDe(tx: Tx, ahora: Date | undefined): Promise<string> {
  const zona: string = (await tx.query("select timezone from profiles where user_id = app.user_id()")).rows[0]?.timezone ?? "UTC";
  return new Intl.DateTimeFormat("en-CA", { timeZone: zona }).format(ahora ?? new Date());
}

/** El seguro de un auto que la persona ya lleva en Auto (solo lo que ella puede leer): su fecha manda allá y aquí se ve sin tocarla. */
async function segurosDeAuto(tx: Tx) {
  const { rows } = await tx.query(
    `select r.id, a.id as area, a.name as area_nombre, r.data ->> 'vence' as vence, r.data ->> 'quien' as quien,
            (select au.data ->> 'nombre' from records au where au.id = (r.data ->> 'auto')::uuid) as auto_nombre
     from records r join collections c on c.id = r.collection_id join areas a on a.id = r.area_id
     where c.owner_module = 'auto' and c.key = 'tramites' and a.module = 'auto' and not a.archived and not c.archived and not r.archived
       and r.data ->> 'tipo' = 'Seguro' and r.data ->> 'estado' = 'Pendiente' and (r.data ->> 'vence') ~ '^\\d{4}-\\d{2}-\\d{2}$'
     order by r.data ->> 'vence', r.id limit 10`,
  );
  return rows as { id: string; area: string; area_nombre: string; vence: string; quien: string | null; auto_nombre: string | null }[];
}

function aDocumento(f: Fila, hoy: string) {
  const dias = diasEntre(hoy, f.expires_on);
  return {
    id: f.id,
    version: f.version,
    tipo: f.kind,
    nombre: f.name,
    detalle: f.detail,
    ultimos: f.last_digits,
    expedido: f.issued_on,
    vence: f.expires_on,
    dias,
    falta: cuantoFalta(dias),
    avance: avanceDeVigencia(f.issued_on, f.expires_on, hoy),
    avisar_dias: f.notice_days,
    agenda: f.agenda,
    avisos: etapasDeAviso(f.expires_on, f.notice_days).map((e) => ({ ...e, ya: e.fecha <= hoy })),
    ...(f.kind === "pasaporte" ? { nota: NOTA_DE_PASAPORTE } : {}),
    lista: f.checklist,
    renovaciones: f.history,
  };
}

const salidaDocumento = z.object({
  id,
  version: z.number().int(),
  tipo,
  nombre: z.string(),
  detalle: z.string().nullable(),
  ultimos: z.string().nullable().describe("Los últimos dígitos (hasta 4), nunca el número completo."),
  expedido: z.string().nullable(),
  vence: z.string(),
  dias: z.number().int().describe("Días que faltan; negativo si ya venció."),
  falta: z.string().describe("«19 días», «8 meses», «Vencido»."),
  avance: z.number().int().nullable().describe("Qué parte de la vigencia ya pasó, de 0 a 100."),
  avisar_dias: z.number().int(),
  agenda: z.boolean(),
  avisos: z.array(z.object({ etapa: z.enum(["primero", "segundo", "dia"]), antes: z.number().int(), fecha: z.string(), ya: z.boolean() })),
  nota: z.string().optional(),
  lista: z.array(z.object({ id: z.string(), texto: z.string(), detalle: z.string().nullable().optional(), hecho: z.boolean() })),
  renovaciones: z.array(z.object({ vencia: z.string(), renovado: z.string() })),
});

async function propio(tx: Tx, documento: string, version: number, bloquear = true): Promise<Fila> {
  const { rows } = await tx.query(`${LEIDO} where id = $1 and not archived${bloquear ? " for update" : ""}`, [documento]);
  if (!rows[0]) throw new DomainError("no_existe", "ese documento no existe o ya no está");
  if (rows[0].version !== version) throw new DomainError("conflicto", `el documento va en la versión ${rows[0].version} y mandaste la ${version}: se cambió en otro dispositivo, vuelve a leerlo`, { version: rows[0].version });
  return rows[0];
}

const respuesta = (f: Fila, hoy: string) => aDocumento(f, hoy);

export const documentos: ActionDef[] = [
  defineAction({
    id: "nucleo.leer_documentos",
    descripcion:
      "Tus documentos (licencia, INE, pasaporte, visa, seguro, tarjeta de circulación y otros): cuándo vencen, cuándo avisa, la lista de lo que hace falta para renovar y las renovaciones pasadas. Solo guardan los últimos 4 dígitos. Son solo tuyos. «de_auto» trae el seguro de tus autos, que se cambia en Auto.",
    permiso: "leer",
    agentes: false,
    entrada: z.strictObject({}),
    salida: z.object({
      hoy: z.string().describe("Tu día de hoy, AAAA-MM-DD, en tu zona horaria."),
      documentos: z.array(salidaDocumento),
      de_auto: z.array(z.object({ tramite: id, area: id, auto: z.string().nullable(), vence: z.string(), dias: z.number().int(), falta: z.string(), quien: z.string().nullable() })),
    }),
    ejemplo: () => ({}),
    async ejecutar({ tx, ahora }) {
      const hoy = await hoyDe(tx, ahora);
      const { rows } = await tx.query(`${LEIDO} where not archived order by expires_on, id`);
      const seguros = await segurosDeAuto(tx);
      return {
        hoy,
        documentos: (rows as Fila[]).map((f) => aDocumento(f, hoy)),
        de_auto: seguros.map((s) => ({ tramite: s.id, area: s.area, auto: s.auto_nombre, vence: s.vence, dias: diasEntre(hoy, s.vence), falta: cuantoFalta(diasEntre(hoy, s.vence)), quien: s.quien })),
      };
    },
  }),

  defineAction({
    id: "nucleo.guardar_documento",
    descripcion: `Añade un documento tuyo o cambia uno. Sin «documento» crea uno (pide «tipo» y «vence»); con «documento» y su «version» cambia solo lo que mandas. «ultimos» son los últimos 4 dígitos como máximo: un número más largo se rechaza. «avisar_dias» es cuántos días antes avisa (de 1 a 730); «agenda» lo pone también en el resumen de hoy. Hasta ${MAX_DOCUMENTOS} documentos. Si ya llevas el seguro de un auto en Auto, no se crea otro aquí.`,
    permiso: "datos",
    agentes: false,
    entrada: z.strictObject({
      documento: id.optional().describe("El documento a cambiar; sin él, se crea uno."),
      version: z.number().int().min(1).optional().describe("La versión que leíste; obligatoria al cambiar."),
      tipo: tipo.optional().describe("Obligatorio al crear; no cambia después."),
      nombre: z.string().trim().min(1).max(60).optional().describe("Cómo lo llamas; sin él, el nombre del tipo."),
      detalle: z.string().trim().max(80).nullable().optional().describe("Una línea que lo distingue («Automovilista», «Seguros Faro»)."),
      ultimos: z.string().max(12).nullable().optional().describe("Los últimos 4 dígitos para reconocerlo; nunca el número completo."),
      expedido: fecha.nullable().optional().describe("Desde cuándo vale; dibuja la barra de vigencia."),
      vence: fecha.optional(),
      avisar_dias: z.number().int().min(1).max(730).optional(),
      agenda: z.boolean().optional(),
    }),
    salida: z.object({ documento: salidaDocumento, creado: z.boolean() }),
    ejemplo: () => ({ tipo: "licencia" as const, vence: "2027-01-10", ultimos: "2040" }),
    async ejecutar({ tx, userId, ahora }, e) {
      const hoy = await hoyDe(tx, ahora);
      let digitos: string | null | undefined;
      if (e.ultimos !== undefined) {
        const d = normalizarDigitos(e.ultimos);
        if (!d.ok) throw new DomainError("invalido", d.error);
        digitos = d.digitos;
      }
      const revisar = (expedido: string | null | undefined, vence: string) => {
        if (expedido && expedido > vence) throw new DomainError("invalido", "no puede vencer antes de empezar a valer");
      };
      if (!e.documento) {
        if (!e.tipo || !e.vence) throw new DomainError("invalido", "para añadir un documento manda «tipo» y «vence»");
        revisar(e.expedido, e.vence);
        const { rows: n } = await tx.query("select count(*)::int as n from documents where not archived");
        if (n[0].n >= MAX_DOCUMENTOS) throw new DomainError("limite", `ya tienes ${MAX_DOCUMENTOS} documentos: archiva alguno antes de añadir otro`);
        if (e.tipo === "seguro" && (await segurosDeAuto(tx)).length) throw new DomainError("invalido", "tu seguro ya viene de Auto: ahí se cambia y aquí se ve");
        const ficha = FICHAS[e.tipo];
        const { rows } = await tx.query(
          `insert into documents (user_id, kind, name, detail, last_digits, issued_on, expires_on, notice_days, agenda, checklist) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
           returning ${COLUMNAS}`,
          [userId, e.tipo, e.nombre ?? ficha.nombre, e.detalle ?? null, digitos ?? null, e.expedido ?? null, e.vence, e.avisar_dias ?? ficha.aviso, e.agenda ?? false, JSON.stringify(listaDeFabrica(e.tipo))],
        );
        return { documento: respuesta(rows[0], hoy), creado: true };
      }
      if (e.version === undefined) throw new DomainError("invalido", "para cambiar un documento manda la «version» que leíste");
      if (e.tipo !== undefined) throw new DomainError("invalido", "el tipo de un documento no cambia: añade otro");
      const antes = await propio(tx, e.documento, e.version);
      const vence = e.vence ?? antes.expires_on;
      const expedido = e.expedido === undefined ? antes.issued_on : e.expedido;
      revisar(expedido, vence);
      const { rows } = await tx.query(
        `update documents set name = $2, detail = $3, last_digits = $4, issued_on = $5, expires_on = $6, notice_days = $7, agenda = $8, version = version + 1, updated_at = now()
         where id = $1 returning ${COLUMNAS}`,
        [e.documento, e.nombre ?? antes.name, e.detalle === undefined ? antes.detail : e.detalle, digitos === undefined ? antes.last_digits : digitos, expedido, vence, e.avisar_dias ?? antes.notice_days, e.agenda ?? antes.agenda],
      );
      return { documento: respuesta(rows[0], hoy), creado: false };
    },
  }),

  defineAction({
    id: "nucleo.renovar_documento",
    descripcion: "«Ya la renové»: pon la fecha nueva de vencimiento. La fecha anterior pasa al historial con el día de hoy, la lista de renovar se desmarca para la próxima vez y los avisos se cuentan desde la fecha nueva. La fecha nueva debe ser de mañana en adelante y posterior a la anterior.",
    permiso: "datos",
    agentes: false,
    entrada: z.strictObject({ documento: id, version: z.number().int().min(1), vence: fecha }),
    salida: z.object({ documento: salidaDocumento }),
    ejemplo: () => ({ documento: randomUUID(), version: 1, vence: "2031-01-10" }),
    async ejecutar({ tx, ahora }, e) {
      const hoy = await hoyDe(tx, ahora);
      const antes = await propio(tx, e.documento, e.version);
      const mal = validarRenovacion(antes.expires_on, e.vence, hoy);
      if (mal) throw new DomainError("invalido", mal);
      const r = renovar({ vence: antes.expires_on, checklist: antes.checklist, history: antes.history }, e.vence, hoy);
      const { rows } = await tx.query(
        `update documents set expires_on = $2, issued_on = $3, checklist = $4, history = $5, version = version + 1, updated_at = now() where id = $1
         returning ${COLUMNAS}`,
        [e.documento, r.vence, r.expedido, JSON.stringify(r.checklist), JSON.stringify(r.history)],
      );
      return { documento: respuesta(rows[0], hoy) };
    },
  }),

  defineAction({
    id: "nucleo.cambiar_lista_de_documento",
    descripcion: `Guarda la lista de lo que hace falta para renovar un documento (hasta ${MAX_LISTA} pasos, cada uno con su texto, un detalle opcional y si ya se hizo). Reemplaza la lista: manda la que quieres que quede. Un paso con «id» conserva su lugar; uno sin «id» es nuevo.`,
    permiso: "datos",
    agentes: false,
    entrada: z.strictObject({
      documento: id,
      version: z.number().int().min(1),
      lista: z.array(z.strictObject({ id: z.string().max(40).optional(), texto: z.string().trim().min(1).max(80), detalle: z.string().trim().max(120).nullable().optional(), hecho: z.boolean().optional() })).max(MAX_LISTA),
    }),
    salida: z.object({ documento: salidaDocumento }),
    ejemplo: () => ({ documento: randomUUID(), version: 1, lista: [{ texto: "Sacar cita", hecho: false }] }),
    async ejecutar({ tx, ahora }, e) {
      const hoy = await hoyDe(tx, ahora);
      await propio(tx, e.documento, e.version);
      let lista: PasoDeLista[];
      try {
        lista = limpiarLista(e.lista, () => `p${randomUUID().slice(0, 8)}`);
      } catch (err) {
        throw new DomainError("invalido", (err as Error).message);
      }
      const { rows } = await tx.query(
        `update documents set checklist = $2, version = version + 1, updated_at = now() where id = $1 returning ${COLUMNAS}`,
        [e.documento, JSON.stringify(lista)],
      );
      return { documento: respuesta(rows[0], hoy) };
    },
  }),

  defineAction({
    id: "nucleo.archivar_documento",
    descripcion: "Quita un documento de tu lista sin borrar nada (su historial se conserva y sale en tus datos). Con «archivado: false» lo trae de vuelta.",
    permiso: "datos",
    agentes: false,
    entrada: z.strictObject({ documento: id, version: z.number().int().min(1), archivado: z.boolean().default(true) }),
    salida: z.object({ documento: id, version: z.number().int(), archivado: z.boolean() }),
    ejemplo: () => ({ documento: randomUUID(), version: 1 }),
    async ejecutar({ tx }, e) {
      const { rows: existe } = await tx.query("select version, archived from documents where id = $1 for update", [e.documento]);
      if (!existe[0] || (e.archivado && existe[0].archived)) throw new DomainError("no_existe", "ese documento no existe o ya está archivado");
      if (existe[0].version !== e.version) throw new DomainError("conflicto", `el documento va en la versión ${existe[0].version} y mandaste la ${e.version}: vuelve a leerlo`, { version: existe[0].version });
      if (!e.archivado) {
        const { rows: n } = await tx.query("select count(*)::int as n from documents where not archived");
        if (n[0].n >= MAX_DOCUMENTOS) throw new DomainError("limite", `ya tienes ${MAX_DOCUMENTOS} documentos: archiva alguno antes`);
      }
      const { rows } = await tx.query("update documents set archived = $2, version = version + 1, updated_at = now() where id = $1 returning version", [e.documento, e.archivado]);
      return { documento: e.documento, version: rows[0].version, archivado: e.archivado };
    },
  }),
];

// ——— avisos ———

const AVISO_DOCUMENTO = { id: "documento", nombre: "Documentos que vencen", cosa: ["documento", "documentos"] } as const;
const CON_ARTICULO: Record<string, string> = { licencia: "Tu licencia", ine: "Tu INE", pasaporte: "Tu pasaporte", visa: "Tu visa", seguro: "Tu seguro", circulacion: "Tu tarjeta de circulación" };
const quien = (f: Pick<Fila, "kind" | "name">) => CON_ARTICULO[f.kind] ?? `«${f.name}»`;

/**
 * Lo de documentos para el aviso y para «Hoy»: cada etapa avisa una sola vez, el día que le toca. «Hoy» (`completo`) suma, para quien
 * puso el documento en su agenda, lo que ya entró en su ventana de aviso y, siempre, lo que ya venció. El texto no lleva números ni
 * datos del documento: «Tu licencia vence en 30 días». El seguro que ya trae Auto se queda allá, sin repetir.
 */
export async function avisosDeDocumentos(tx: Tx, hoy: string, completo: boolean): Promise<Pendiente[]> {
  const { rows } = await tx.query(`${LEIDO} where not archived order by expires_on, id limit ${MAX_DOCUMENTOS}`);
  const filas = rows as Fila[];
  if (!filas.length) return [];
  const sinSeguros = filas.some((f) => f.kind === "seguro") && (await segurosDeAuto(tx)).length > 0;
  const salida: Pendiente[] = [];
  for (const f of filas) {
    if (sinSeguros && f.kind === "seguro") continue;
    const dias = diasEntre(hoy, f.expires_on);
    const ir = `/documentos/${f.id}`;
    const toca = etapasDeAviso(f.expires_on, f.notice_days).find((e) => e.fecha === hoy);
    if (toca) {
      salida.push({ clave: `documentos:${f.id}:${toca.etapa}:${toca.fecha}`, tipo: AVISO_DOCUMENTO.id, fecha: hoy, texto: `${quien(f)} ${frasePlazo(dias)}`, ir });
    } else if (completo && (dias < 0 || (f.agenda && dias <= f.notice_days))) {
      salida.push({ clave: `documentos:${f.id}:${dias < 0 ? "vencido" : "agenda"}:${f.expires_on}`, tipo: AVISO_DOCUMENTO.id, fecha: hoy, texto: `${quien(f)} ${frasePlazo(dias)}`, ir, urgencia: dias < 0 ? "ahora" : "info", ...(dias < 0 ? { detalle: "Si ya lo renovaste, anótalo" } : {}) });
    }
  }
  return salida;
}

export const avisosPersonales: AvisosPersonales = {
  modulo: "documentos",
  nombre: "Documentos",
  tipos: [{ ...AVISO_DOCUMENTO, cosa: [...AVISO_DOCUMENTO.cosa] as [string, string] }],
  hoy: ({ tx, hoy, completo }) => avisosDeDocumentos(tx, hoy, completo === true),
};
registrarAvisosPersonales("documentos", avisosPersonales);
