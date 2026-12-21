import assert from "node:assert/strict";
import { test } from "node:test";
import { ASISTENTES, HERRAMIENTAS, comandoVsCode, enlaceCursor, enlaceLmStudio } from "../apps/web/src/integraciones/asistentes.ts";

const URL_MCP = "https://nodo.example/mcp?a=1";
const decodificar = (b64: string, urlSeguro: boolean) => JSON.parse(Buffer.from(urlSeguro ? b64.replaceAll("-", "+").replaceAll("_", "/") : b64, "base64").toString());

test("el enlace de Cursor lleva la configuración en base64url sin relleno", () => {
  const e = enlaceCursor(URL_MCP);
  assert.match(e, /^cursor:\/\/anysphere\.cursor-deeplink\/mcp\/install\?name=nodo&config=[A-Za-z0-9_-]+$/);
  assert.deepEqual(decodificar(e.split("config=")[1]!, true), { url: URL_MCP });
});

test("el enlace de LM Studio lleva base64 codificado para la dirección", () => {
  const e = enlaceLmStudio(URL_MCP);
  assert.ok(e.startsWith("lmstudio://add_mcp?name=nodo&config="));
  assert.deepEqual(decodificar(decodeURIComponent(e.split("config=")[1]!), false), { url: URL_MCP });
  assert.ok(!/[+/=]/.test(e.split("config=")[1]!), "los caracteres del base64 van codificados");
});

test("el comando de VS Code es JSON válido entre comillas simples", () => {
  const c = comandoVsCode(URL_MCP);
  assert.ok(c.startsWith("code --add-mcp '") && c.endsWith("'"));
  assert.deepEqual(JSON.parse(c.slice("code --add-mcp '".length, -1)), { name: "nodo", type: "http", url: URL_MCP });
});

test("el catálogo está completo y sus enlaces son https", () => {
  for (const a of ASISTENTES) {
    assert.ok(a.nombre && a.sesion && a.pasos.length > 0, a.id);
    if (a.abrir) assert.match(a.abrir.url, /^https:\/\//, a.id);
  }
  for (const h of HERRAMIENTAS) assert.ok(h.comandos || h.boton || h.donde, h.id);
});
