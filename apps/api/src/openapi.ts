import { esquema } from "@nodo/mcp";
import { type Registry, entradaCompleta, shortName } from "@nodo/plugin-sdk";

/**
 * El documento OpenAPI de las acciones que una llave puede ejecutar, generado del registro: nada se
 * define dos veces. Una operación por acción, con el nombre corto como `operationId` (el mismo de MCP).
 */
export function openapi(registry: Registry, origin: string): object {
  const error = { type: "object", required: ["error", "mensaje"], properties: { error: { type: "string" }, mensaje: { type: "string" }, detalle: {} } };
  const respuestaDeError = (descripcion: string) => ({ description: descripcion, content: { "application/json": { schema: { $ref: "#/components/schemas/Error" } } } });
  const paths: Record<string, unknown> = {};
  for (const a of registry.values()) {
    if (a.agentes === false || a.paraLlaves) continue;
    paths[`/api/v1/acciones/${a.id}`] = {
      post: {
        operationId: shortName(a.id),
        summary: a.descripcion,
        tags: [a.id.split(".")[0]],
        "x-nodo-permiso": a.permiso,
        security: [{ llave: [] }],
        requestBody: { required: true, content: { "application/json": { schema: esquema(entradaCompleta(a), "input") } } },
        responses: {
          "200": { description: "Hecho", content: { "application/json": { schema: esquema(a.salida, "output") } } },
          "400": respuestaDeError("La entrada no es válida"),
          "401": respuestaDeError("Falta la llave o no sirve"),
          "403": respuestaDeError("La llave no llega a ese nivel"),
          "404": respuestaDeError("No existe o no la ves"),
          "409": respuestaDeError("Conflicto de versión o repetido"),
          "429": respuestaDeError("Demasiadas llamadas en un minuto"),
        },
      },
    };
  }
  return {
    openapi: "3.1.0",
    info: { title: "Nodo", version: "1", description: "Las acciones de Nodo por HTTP. Se usa con una llave (Authorization: Bearer nodo_…) creada en Integraciones; ve solo las áreas que se le dieron." },
    servers: [{ url: origin }],
    paths,
    components: { schemas: { Error: error }, securitySchemes: { llave: { type: "http", scheme: "bearer", description: "Una llave de Integraciones, que empieza con nodo_." } } },
  };
}
