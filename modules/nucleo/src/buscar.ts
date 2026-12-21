import { type FieldDef, formatMoney } from "@nodo/core";
import { type ActionDef, defineAction } from "@nodo/plugin-sdk";
import { z } from "zod";
import { id } from "./comun.ts";

// Búsqueda de cuenta: la seguridad por filas decide qué registros se ven.

const CON_ACENTO = "áàäâãéèëêíìïîóòöôõúùüûñç";
const SIN_ACENTO = "aaaaaeeeeiiiiooooouuuunc";
const CANDIDATOS = 100;

/** Minúsculas y sin acentos, igual que hace `translate` en la consulta. */
const normalizar = (t: string) => t.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

const resultado = z.object({
  registro: id,
  coleccion: id,
  coleccion_nombre: z.string(),
  area: id,
  area_nombre: z.string(),
  titulo: z.string().describe("El valor del primer campo de texto con valor; nunca un id."),
  detalle: z.string().describe("Resumen corto del resto de los campos."),
});

const ES_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const lleno = (v: unknown): v is string => typeof v === "string" && v.trim() !== "" && !ES_ID.test(v.trim());

/** Título legible: el primer campo de texto con valor (el concepto, el nombre); nunca un id. El detalle omite relaciones e ids. */
function resumen(campos: Record<string, FieldDef>, datos: Record<string, unknown>): { titulo: string; detalle: string } {
  const claves = Object.entries(campos).filter(([, d]) => !d.oculto);
  const primero = claves.find(([k, d]) => d.tipo === "texto" && lleno(datos[k]));
  const titulo = primero ? (datos[primero[0]] as string).trim() : "";
  const resto: string[] = [];
  for (const [k, d] of claves) {
    const v = datos[k];
    if (k === primero?.[0] || d.tipo === "relacion" || v === null || v === undefined || v === "" || typeof v === "boolean") continue;
    if (d.tipo === "dinero") {
      if (typeof v === "number" && d.moneda) resto.push(formatMoney(v, d.moneda));
    } else if (Array.isArray(v) ? v.every(lleno) : lleno(String(v))) resto.push(Array.isArray(v) ? v.join(", ") : String(v));
  }
  const detalle = resto.join(" · ");
  return { titulo: titulo || "Sin título", detalle: detalle.length > 80 ? `${detalle.slice(0, 79)}…` : detalle };
}

/** Los valores de texto de un registro: lo único donde se busca (no las claves ni el JSON). */
const textos = (datos: Record<string, unknown>): string[] =>
  Object.values(datos).flatMap((v) => (typeof v === "string" ? [v] : Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []));

export const busqueda: ActionDef[] = [
  defineAction({
    id: "nucleo.buscar",
    descripcion: "Busca un texto en los registros que puedes leer, sin distinguir mayúsculas ni acentos. No incluye archivados.",
    permiso: "leer",
    entrada: z.strictObject({
      texto: z.string().trim().min(2).max(80),
      limite: z.number().int().min(1).max(20).default(10),
    }),
    salida: z.object({ resultados: z.array(resultado) }),
    ejemplo: () => ({ texto: "Ejemplo" }),
    async ejecutar({ tx }, e) {
      const buscado = normalizar(e.texto);
      const patron = `%${buscado.replace(/[\\%_]/g, "\\$&")}%`;
      // shortcut: filtra en SQL sobre el JSON pasado a texto (translate cubre los acentos comunes) y toma los
      // 100 más nuevos; en la aplicación se descartan los que solo coinciden en una clave. Un texto con comillas
      // o diagonales no coincide con registros que las lleven (el JSON las escapa). Mejorar con unaccent y un
      // índice trigram cuando haya miles de registros por cuenta.
      const { rows } = await tx.query(
        `select r.id, r.data, c.id as collection_id, c.name as collection_name, c.schema, a.id as area_id, a.name as area_name
         from records r
         join collections c on c.id = r.collection_id
         join areas a on a.id = r.area_id
         where not r.archived and not c.archived and not a.archived
           and translate(lower(r.data::text), $2, $3) like $1 escape '\\'
         order by r.id desc limit $4`,
        [patron, CON_ACENTO, SIN_ACENTO, CANDIDATOS],
      );
      const resultados = rows
        .filter((r) => textos(r.data).some((t) => normalizar(t).includes(buscado)))
        .slice(0, e.limite)
        .map((r) => ({
          registro: r.id,
          coleccion: r.collection_id,
          coleccion_nombre: r.collection_name,
          area: r.area_id,
          area_nombre: r.area_name,
          ...resumen(r.schema.campos, r.data),
        }));
      return { resultados };
    },
  }),
];
