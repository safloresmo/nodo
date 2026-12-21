import { type ActionDef, defineAction } from "@nodo/plugin-sdk";
import { z } from "zod";
import { conectores } from "./catalogo/index.ts";
import { configuracion } from "./conexiones/entorno.ts";

// Las integraciones que ve la persona: las propias de Nodo (agentes por MCP y la API) y los
// conectores a servicios externos. Un módulo nuevo aporta los suyos añadiéndolos a esta lista.

export { conectores };

export const integraciones: ActionDef[] = [
  defineAction({
    id: "nucleo.listar_integraciones",
    descripcion: "Las integraciones disponibles y su estado para ti: los agentes por MCP, la API y los conectores a servicios externos.",
    permiso: "leer",
    agentes: false,
    entrada: z.strictObject({}),
    salida: z.object({
      integraciones: z.array(z.object({
        id: z.string(),
        nombre: z.string(),
        descripcion: z.string(),
        tipo: z.enum(["propia", "conector"]),
        estado: z.enum(["sin_configurar", "activa", "sin_conectar"]).describe("Las propias están «activa» con alguna llave vigente; un conector, «activa» si tienes una conexión y «sin_conectar» si no."),
        direccion: z.string().nullable().describe("Ruta de la integración en este servidor, si tiene."),
        llaves: z.number().int().describe("Llaves vigentes (propias; en «widgets», enlaces vigentes); 0 en los conectores."),
        autorizacion: z.enum(["llave", "oauth", "ambas"]).nullable().describe("Solo en conectores."),
      })),
    }),
    ejemplo: () => ({}),
    async ejecutar({ tx }) {
      const { rows } = await tx.query("select kind = 'widget' as widget, count(*)::int as n from agent_keys where kind not in ('conector', 'enlace', 'webhook') and revoked_at is null and (expires_at is null or expires_at > now()) group by 1");
      const conectados = new Map<string, number>((await tx.query("select connector_id, count(*)::int as n from connections where status <> 'desconectada' group by 1")).rows.map((r) => [r.connector_id, r.n]));
      const cuenta = (widget: boolean): number => rows.find((r) => r.widget === widget)?.n ?? 0;
      const llaves = cuenta(false);
      const enlaces = cuenta(true);
      const estado = llaves > 0 ? ("activa" as const) : ("sin_configurar" as const);
      return {
        integraciones: [
          { id: "mcp", nombre: "Agentes por MCP", descripcion: "Conecta un agente a tus áreas con una llave, o iniciando sesión desde su cliente: ve solo lo que le des y todo lo que hace queda en el libro.", tipo: "propia" as const, estado, direccion: "/mcp", llaves, autorizacion: null },
          { id: "api", nombre: "API", descripcion: "Las mismas acciones por HTTP, para scripts y atajos, con las mismas llaves.", tipo: "propia" as const, estado, direccion: "/api/v1/acciones/{accion}", llaves, autorizacion: null },
          { id: "widgets", nombre: "Widgets", descripcion: "Un enlace de solo lectura por bloque para pintarlo en el teléfono o el escritorio, sin dar acceso a nada más.", tipo: "propia" as const, estado: enlaces > 0 ? ("activa" as const) : ("sin_configurar" as const), direccion: "/w/{enlace}.json", llaves: enlaces, autorizacion: null },
          ...[...configuracion().registro.values()].map((c) => ({ id: c.id, nombre: c.nombre, descripcion: c.descripcion, tipo: "conector" as const, estado: conectados.has(c.id) ? ("activa" as const) : ("sin_conectar" as const), direccion: null, llaves: 0, autorizacion: c.autorizacion })),
        ],
      };
    },
  }),
];
