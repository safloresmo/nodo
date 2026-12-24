import { type AuthInfo, type CallToolResult, Server, createMcpHandler } from "@modelcontextprotocol/server";
import { DomainError } from "@nodo/core";
import { type Actor, type Pool, withActor } from "@nodo/db";
import { type ActionDef, type Example, type Registry, entradaCompleta, fits, runAction, shortName, topPermission } from "@nodo/plugin-sdk";
import { z } from "zod";
import { compactar } from "./compacto.ts";

export interface McpConfig {
  pool: Pool;
  registry: Registry;
  /** Lo que lee el agente al conectarse. Sale del código, nunca de datos de usuario. */
  instrucciones: string;
  /** Detalle por tema, para la herramienta «guia». */
  temas?: Record<string, string>;
  /** Se llama antes de cada herramienta; lanza `limite` si el agente se pasó de su cuota. */
  limitar?: (actor: Actor, accion: ActionDef) => void;
}

/** Ids de muestra fijos para los ejemplos de «capacidades»: nunca salen de la base. */
const MUESTRA = "00000000-0000-7000-8000-000000000000";
const EJEMPLO: Example = { espacio: MUESTRA, area: MUESTRA, coleccion: MUESTRA, registro: MUESTRA, version: 1, renglon: MUESTRA, lote: MUESTRA, tablero: MUESTRA, invitacion: MUESTRA };

type Esquema = Record<string, unknown>;

/** El esquema de entrada de una acción. La raíz de una herramienta debe ser un objeto, y una unión no lo declara. */
export function esquema(schema: z.ZodType, io: "input" | "output"): Esquema {
  const { $schema, ...resto } = z.toJSONSchema(schema, { io, unrepresentable: "any" }) as Esquema;
  return io === "input" ? { type: "object", ...resto } : resto;
}

/**
 * La raíz de un esquema de herramienta no puede ser una unión (`oneOf`/`anyOf`): la API de Claude y la de otros
 * proveedores rechazan toda la conversación si una sola herramienta la trae. Se junta en un solo objeto: cada campo
 * con todas las formas que toma, y obligatorios solo los que lo son en todas las variantes. Quien valida es la acción.
 */
export function esquemaPlano(schema: z.ZodType): Esquema {
  const { oneOf, anyOf, ...base } = esquema(schema, "input") as Esquema & { oneOf?: Esquema[]; anyOf?: Esquema[] };
  const variantes = oneOf ?? anyOf;
  if (!variantes || base.properties) return esquema(schema, "input");
  const formas = new Map<string, Esquema[]>();
  for (const v of variantes) for (const [campo, forma] of Object.entries((v.properties ?? {}) as Record<string, Esquema>)) formas.set(campo, [...(formas.get(campo) ?? []), forma]);
  const unir = (lista: Esquema[]): Esquema => {
    const unicas = [...new Map(lista.map((f) => [JSON.stringify(f), f])).values()];
    if (unicas.length === 1) return unicas[0]!;
    // las constantes de un discriminante se juntan en una enumeración
    if (unicas.every((f) => "const" in f)) return { type: typeof unicas[0]!.const, enum: unicas.map((f) => f.const) };
    return { anyOf: unicas };
  };
  const requeridos = ((variantes[0]?.required ?? []) as string[]).filter((campo) => variantes.every((v) => ((v.required ?? []) as string[]).includes(campo)));
  return { ...base, properties: Object.fromEntries([...formas].map(([campo, lista]) => [campo, unir(lista)])), required: requeridos };
}

const resultado = (valor: unknown, isError = false): CallToolResult => ({ content: [{ type: "text", text: JSON.stringify(valor) }], ...(isError ? { isError: true } : {}) });

function fallo(error: unknown): CallToolResult {
  if (error instanceof DomainError) return resultado({ error: error.code, mensaje: error.message, ...(error.detail === undefined ? {} : { detalle: error.detail }) }, true);
  // el detalle se queda en el registro del servidor: puede traer datos internos
  console.error(error);
  return resultado({ error: "no_disponible", mensaje: "algo falló de nuestro lado" }, true);
}

/** El actor que el servidor web verificó y pasó con la petición. */
export const conActor = (actor: Actor): AuthInfo => ({ token: "", clientId: actor.keyId ?? actor.userId, scopes: [], extra: { actor } });

const guia = { type: "object", properties: { tema: { type: "string", description: "Un tema: sin él, las instrucciones generales y la lista de temas." } }, additionalProperties: false } as const;
const capacidades = { type: "object", properties: { operacion: { type: "string", description: "El nombre de una herramienta: da su descripción, esquemas y un ejemplo." } }, additionalProperties: false } as const;

/**
 * Un servidor MCP sin sesiones (una instancia por petición) que expone las acciones del registro
 * como herramientas. No conoce ninguna acción por nombre: lo que se agrega a un módulo aparece solo.
 */
export function crearServidorMcp(config: McpConfig) {
  const { pool, registry } = config;
  const porNombre = new Map<string, ActionDef>([...registry.values()].map((a) => [shortName(a.id), a]));

  /** Las herramientas que este actor puede ver: sin las de administración y, con llave, solo hasta su nivel. */
  async function visibles(actor: Actor): Promise<ActionDef[]> {
    const top = await topPermission(pool, actor);
    if (!top) return [];
    const lista = [...registry.values()].filter((a) => (!actor.keyId || a.agentes !== false) && fits(a, top));
    // lo privado que la persona no abrió ni se nombra: se pregunta una vez por cada pregunta distinta
    const privadas = actor.keyId ? lista.filter((a) => a.paraLlaves) : [];
    if (!privadas.length) return lista;
    const abiertas = await withActor(pool, actor, async (tx) => new Set((await Promise.all(privadas.map(async (a) => ((await a.paraLlaves!(tx)) ? a.id : null)))).filter(Boolean)));
    return lista.filter((a) => !a.paraLlaves || abiertas.has(a.id));
  }

  const handler = createMcpHandler(async (ctx) => {
    const actor = ctx.authInfo?.extra?.actor as Actor | undefined;
    if (!actor) throw new DomainError("sin_sesion", "hace falta una llave");
    const server = new Server({ name: "nodo", version: "1" }, { capabilities: { tools: {} }, instructions: config.instrucciones });

    server.setRequestHandler("tools/list", async () => ({
      tools: [
        { name: "guia", description: "Cómo usar Nodo. Con «tema», solo esa parte.", inputSchema: guia, annotations: { readOnlyHint: true, openWorldHint: false } },
        { name: "capacidades", description: "Qué puedes hacer: cada herramienta con sus campos obligatorios; con «operacion», su esquema y un ejemplo.", inputSchema: capacidades, annotations: { readOnlyHint: true, openWorldHint: false } },
        ...(await visibles(actor)).map((a) => ({ name: shortName(a.id), description: a.descripcion + (esquema(a.entrada, "input").oneOf ? " Los campos dependen de «operacion»: «capacidades» con esta herramienta da cada variante." : ""), inputSchema: esquemaPlano(entradaCompleta(a)) as { type: "object" }, annotations: { readOnlyHint: a.permiso === "leer", destructiveHint: false, openWorldHint: false } })),
      ],
    }));

    server.setRequestHandler("tools/call", async (request): Promise<CallToolResult> => {
      const { name, arguments: args } = request.params;
      try {
        if (name === "guia") {
          const tema = (args as { tema?: unknown } | undefined)?.tema;
          if (tema === undefined) return resultado({ instrucciones: config.instrucciones, temas: Object.keys(config.temas ?? {}) });
          const texto = typeof tema === "string" ? config.temas?.[tema] : undefined;
          if (!texto) throw new DomainError("invalido", `no hay un tema «${String(tema)}»`, { temas: Object.keys(config.temas ?? {}) });
          return resultado({ tema, texto });
        }
        if (name === "capacidades") {
          const operacion = (args as { operacion?: unknown } | undefined)?.operacion;
          const lista = await visibles(actor);
          if (operacion === undefined) {
            return resultado({
              herramientas: lista.map((a) => ({ nombre: shortName(a.id), solo_lee: a.permiso === "leer", requeridos: (esquema(a.entrada, "input").required as string[] | undefined) ?? [] })),
            });
          }
          const accion = lista.find((a) => shortName(a.id) === operacion);
          if (!accion) throw new DomainError("no_existe", "esa herramienta no existe o no está a tu alcance");
          return resultado({ nombre: shortName(accion.id), descripcion: accion.descripcion, permiso: accion.permiso, entrada: esquema(entradaCompleta(accion), "input"), salida: esquema(accion.salida, "output"), ejemplo: accion.ejemplo(EJEMPLO) });
        }
        const accion = porNombre.get(name);
        if (!accion) throw new DomainError("no_existe", `no existe la herramienta «${name}»`);
        config.limitar?.(actor, accion);
        return resultado(compactar(await runAction(pool, registry, actor, accion.id, args ?? {})));
      } catch (error) {
        return fallo(error);
      }
    });
    return server;
  });

  return handler;
}
