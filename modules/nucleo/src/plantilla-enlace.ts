import { DomainError, type FieldDef, invalidoCon, orderedFields } from "@nodo/core";
import { hashKeyToken, newPlantillaLinkToken } from "@nodo/db";
import { defineAction, ensayo } from "@nodo/plugin-sdk";
import { z } from "zod";
import { armarArea, exportar, problemasDeDefinicion } from "./armar.ts";
import { areaRef, id, motivo } from "./comun.ts";

// «Compartir esta área como plantilla»: un enlace público (/p/<token>) a la ESTRUCTURA de un área. Se guarda una copia
// congelada de lo que `exportar_area` devuelve sin registros ni notas, a la que además se le quita todo lo que se parezca a
// un dato escrito a mano (valores de filtro). Es de personas: las llaves de agente no crean, ven ni instalan enlaces.

const MAX_ENLACES = 20;
const MOTIVOS = ["spam", "ofensivo", "datos_personales", "otro"] as const;
const TOKEN = z.string().regex(/^nodo_p_[A-Za-z0-9]{40}$/, "ese no es un enlace de plantilla").describe("El enlace de la plantilla, tal como llegó.");

const esObjeto = (v: unknown): v is Record<string, any> => v !== null && typeof v === "object" && !Array.isArray(v);

/** Un valor de filtro que no es estructura (un nombre, una fecha, una cantidad suelta) no viaja: solo opciones del campo, `hoy` y casillas. */
function valorSeguro(valor: unknown, campo: FieldDef | undefined): boolean {
  if (typeof valor === "boolean") return true;
  if (typeof valor === "number") return campo?.tipo !== "dinero";
  return typeof valor === "string" && (valor === "hoy" || (campo?.opciones ?? []).includes(valor));
}

function limpiarFiltros(nodo: unknown, campos: Record<string, Record<string, FieldDef>>, avisos: string[], donde: string): void {
  if (Array.isArray(nodo)) return nodo.forEach((x) => limpiarFiltros(x, campos, avisos, donde));
  if (!esObjeto(nodo)) return;
  if (Array.isArray(nodo.filtro)) {
    const def = campos[nodo.coleccion] ?? {};
    const quedan = nodo.filtro.filter((f: any) => {
      const bien = esObjeto(f) && valorSeguro(f.valor, def[f.campo]);
      if (!bien) avisos.push(`se quitó un filtro por «${esObjeto(f) ? f.campo : "?"}» en ${donde}: comparaba con un valor escrito a mano`);
      return bien;
    });
    if (quedan.length) nodo.filtro = quedan;
    else delete nodo.filtro;
  }
  for (const v of Object.values(nodo)) limpiarFiltros(v, campos, avisos, donde);
}

export interface VistaDePlantilla {
  colecciones: { nombre: string; campos: { etiqueta: string; tipo: string; opciones?: string[] }[] }[];
  tableros: { nombre: string; bloques: { titulo: string; tipo: string }[] }[];
  avisos: string[];
}

/** Lo que ve quien abre el enlace: nombres, tipos y listas de opciones. Ni una definición completa ni un id. */
function vistaDe(def: Record<string, any>, avisos: string[]): VistaDePlantilla {
  return {
    colecciones: Object.entries((def.colecciones ?? {}) as Record<string, any>).map(([clave, c]) => ({
      nombre: String(c.nombre ?? clave),
      campos: Object.entries(orderedFields({ campos: c.campos })).map(([k, f]) => ({ etiqueta: f.etiqueta ?? k, tipo: f.tipo, ...(f.opciones?.length ? { opciones: f.opciones } : {}) })),
    })),
    tableros: ((def.tableros ?? []) as any[]).map((t) => ({
      nombre: String(t.nombre),
      bloques: (t.bloques as any[]).map((b) => ({ titulo: String(b.opciones?.titulo ?? b.id), tipo: String(b.tipo) })),
    })),
    avisos,
  };
}

const salidaVista = z.object({
  colecciones: z.array(z.object({ nombre: z.string(), campos: z.array(z.object({ etiqueta: z.string(), tipo: z.string(), opciones: z.array(z.string()).optional() })) })),
  tableros: z.array(z.object({ nombre: z.string(), bloques: z.array(z.object({ titulo: z.string(), tipo: z.string() })) })),
  avisos: z.array(z.string()),
});

export const plantillaEnlace = [
  defineAction({
    id: "nucleo.compartir_area_como_plantilla",
    descripcion:
      "Crea un enlace público a la estructura de un área para que otra persona la instale: colecciones, campos, listas de opciones y tableros. Nunca lleva registros, notas, personas ni valores de filtros escritos a mano. Es una copia de hoy: cambios posteriores del área no se ven. Devuelve el enlace una sola vez. Solo lo hace quien define el área. Con «prueba» solo muestra lo que se compartiría.",
    permiso: "definicion",
    agentes: false,
    prueba: true,
    entrada: z.strictObject({
      area: areaRef,
      titulo: z.string().trim().min(1).max(80).optional().describe("El título de la página; sin él, el nombre del área."),
      motivo,
      ...ensayo,
    }),
    salida: z.object({ enlace: id, titulo: z.string(), token: z.string().describe("Se muestra una sola vez."), direccion: z.string(), vista: salidaVista }),
    area: async ({ tx }, e) => (await tx.query("select id from areas where id = $1 and not archived", [e.area])).rows[0]?.id ?? null,
    ejemplo: (e) => ({ area: e.area, titulo: "Mi área", motivo: "ejemplo" }),
    async ejecutar({ tx, userId }, e) {
      if ((await tx.query("select count(*)::int as n from plantilla_enlaces")).rows[0].n >= MAX_ENLACES) throw new DomainError("limite", `ya tienes ${MAX_ENLACES} plantillas compartidas: deja de compartir alguna`);
      const area = (await tx.query("select workspace_id, name from areas where id = $1", [e.area])).rows[0] as { workspace_id: string; name: string };
      const { definicion, avisos } = await exportar(tx, e.area, false);
      const def = structuredClone(definicion) as Record<string, any>;
      if (Object.keys(def.colecciones).length === 0) throw new DomainError("invalido", "esta área no tiene colecciones propias que compartir");
      const campos = Object.fromEntries(Object.entries(def.colecciones as Record<string, any>).map(([k, c]) => [k, c.campos as Record<string, FieldDef>]));
      limpiarFiltros(def.tableros, campos, avisos, "un tablero");
      const { problemas } = problemasDeDefinicion(def, new Map(), new Set());
      if (problemas.length) throw invalidoCon(problemas);
      const titulo = e.titulo ?? area.name;
      const vista = vistaDe(def, [...new Set(avisos)]);
      const t = newPlantillaLinkToken();
      const l = (await tx.query(
        "insert into plantilla_enlaces (owner_id, workspace_id, area_id, token_hash, prefix, titulo, definicion, vista) values ($1, $2, $3, $4, $5, $6, $7, $8) returning id",
        [userId, area.workspace_id, e.area, t.hash, t.prefix, titulo, JSON.stringify(def), JSON.stringify(vista)],
      )).rows[0];
      await tx.query(
        "insert into ledger (workspace_id, area_id, actor_user_id, action, target_type, target_id, after, reason) values ($1, $2, $3, 'plantilla_link_create', 'plantilla_link', $4, $5, $6)",
        [area.workspace_id, e.area, userId, l.id, JSON.stringify({ colecciones: vista.colecciones.length, tableros: vista.tableros.length }), e.motivo],
      );
      return { enlace: l.id, titulo, token: t.token, direccion: `/p/${t.token}`, vista };
    },
  }),

  defineAction({
    id: "nucleo.listar_plantillas_compartidas",
    descripcion: "Las plantillas que compartiste con un enlace: qué incluyen, cuántas veces se abrieron y se instalaron, y los reportes que recibieron. Nunca muestra el enlace.",
    permiso: "leer",
    agentes: false,
    entrada: z.strictObject({}),
    salida: z.object({
      plantillas: z.array(z.object({
        enlace: id,
        titulo: z.string(),
        prefijo: z.string(),
        area: z.string().nullable(),
        colecciones: z.number().int(),
        tableros: z.number().int(),
        creado: z.string(),
        aperturas: z.number().int(),
        instalaciones: z.number().int(),
        reportes: z.array(z.object({ motivo: z.string(), detalle: z.string().nullable(), cuando: z.string() })).describe("Sin quién reportó."),
      })),
    }),
    ejemplo: () => ({}),
    async ejecutar({ tx }) {
      const { rows } = await tx.query(
        `select e.id, e.titulo, e.prefix, a.name as area, e.vista, e.created_at, e.aperturas, e.instalaciones,
                coalesce((select json_agg(json_build_object('motivo', r.motivo, 'detalle', r.detalle, 'cuando', r.creado) order by r.creado desc) from plantilla_enlace_reportes r where r.enlace_id = e.id), '[]'::json) as reportes
         from plantilla_enlaces e left join areas a on a.id = e.area_id order by e.id desc limit 100`,
      );
      return {
        plantillas: rows.map((r) => ({
          enlace: r.id,
          titulo: r.titulo,
          prefijo: r.prefix,
          area: r.area,
          colecciones: r.vista.colecciones.length,
          tableros: r.vista.tableros.length,
          creado: r.created_at.toISOString(),
          aperturas: r.aperturas,
          instalaciones: r.instalaciones,
          reportes: (r.reportes as { motivo: string; detalle: string | null; cuando: string }[]).map((x) => ({ motivo: x.motivo, detalle: x.detalle, cuando: new Date(x.cuando).toISOString() })),
        })),
      };
    },
  }),

  defineAction({
    id: "nucleo.dejar_de_compartir_plantilla",
    descripcion: "Revoca el enlace de una plantilla compartida: deja de abrirse al instante, para siempre. Lo ya instalado por otras personas no se toca.",
    permiso: "leer",
    agentes: false,
    entrada: z.strictObject({ enlace: id }),
    salida: z.object({ enlace: id }),
    ejemplo: (e) => ({ enlace: e.invitacion }),
    async ejecutar({ tx, userId }, e) {
      const l = (await tx.query("delete from plantilla_enlaces where id = $1 returning workspace_id, area_id", [e.enlace])).rows[0];
      if (!l) throw new DomainError("no_existe", "ese enlace no existe o ya estaba revocado");
      await tx.query(
        "insert into ledger (workspace_id, area_id, actor_user_id, action, target_type, target_id, reason) select $1::uuid, $2::uuid, $3::uuid, 'plantilla_link_revoke', 'plantilla_link', $4::uuid, 'plantilla compartida revocada' where app.is_member($1::uuid)",
        [l.workspace_id, l.area_id, userId, e.enlace],
      );
      return { enlace: e.enlace };
    },
  }),

  defineAction({
    id: "nucleo.instalar_plantilla_compartida",
    descripcion: "Crea un área nueva en un espacio tuyo con la estructura de una plantilla compartida por enlace, igual que instalar desde un archivo: sin registros. Solo quien administra el espacio. Con «prueba» solo valida.",
    permiso: "definicion",
    agentes: false,
    prueba: true,
    porMinuto: 20,
    entrada: z.strictObject({ token: TOKEN, espacio: id, nombre: z.string().trim().min(1).max(80).optional().describe("Cómo se llama el área; sin él, el título de la plantilla."), motivo, ...ensayo }),
    salida: z.object({
      area: id,
      nombre: z.string(),
      version: z.number().int(),
      colecciones: z.record(z.string(), id),
      tableros: z.array(z.object({ tablero: id, nombre: z.string() })),
      notas: z.number().int(),
      registros: z.number().int(),
      lote: id,
      renglon: id,
    }),
    espacio: async (_, e) => e.espacio,
    ejemplo: (e) => ({ token: `nodo_p_${"a".repeat(40)}`, espacio: e.espacio, motivo: "ejemplo" }),
    async ejecutar({ tx }, e) {
      const p = await tx.query("select * from app.plantilla_enlace_por_token($1)", [hashKeyToken(e.token)]).then((r) => r.rows[0]);
      if (!p) throw new DomainError("no_existe", "ese enlace de plantilla no existe o ya no se comparte");
      const r = await armarArea(tx, { espacio: e.espacio, nombre: e.nombre ?? p.out_titulo, definicion: p.out_definicion, conRegistros: false, motivo: e.motivo });
      await tx.query("select app.plantilla_enlace_instalada($1)", [p.out_id]);
      return r;
    },
  }),

  defineAction({
    id: "nucleo.reportar_plantilla_compartida",
    descripcion: "Reporta una plantilla compartida por enlace (spam, ofensiva, con datos personales u otro), con un texto opcional. Un reporte por persona; quien la compartió lo ve, sin saber quién lo hizo.",
    permiso: "leer",
    agentes: false,
    porMinuto: 10,
    entrada: z.strictObject({ token: TOKEN, motivo: z.enum(MOTIVOS), detalle: z.string().trim().min(1).max(500).optional() }),
    salida: z.object({ reportada: z.literal(true) }),
    ejemplo: () => ({ token: `nodo_p_${"a".repeat(40)}`, motivo: "spam" as const }),
    async ejecutar({ tx }, e) {
      const estado = (await tx.query("select app.plantilla_enlace_reportar($1, $2, $3) as estado", [hashKeyToken(e.token), e.motivo, e.detalle ?? null])).rows[0].estado as string;
      if (estado === "repetido") throw new DomainError("repetido", "ya reportaste esta plantilla");
      if (estado !== "ok") throw new DomainError("no_existe", "ese enlace de plantilla no existe o ya no se comparte");
      return { reportada: true as const };
    },
  }),
];

