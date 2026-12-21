import assert from "node:assert/strict";
import { test } from "node:test";
import { CLIENTES, VIAS, rellenar } from "../apps/web/src/integraciones/clientes.ts";

// El catálogo de asistentes de «Integraciones»: cada entrada se pinta sola, así que debe estar completa.
test("cada cliente del catálogo está completo y no repite id", () => {
  const ids = new Set<string>();
  for (const c of CLIENTES) {
    assert.ok(!ids.has(c.id), `id repetido: ${c.id}`);
    ids.add(c.id);
    assert.match(c.id, /^[a-z0-9-]+$/);
    assert.ok(c.nombre && c.plan && c.movil, c.id);
    assert.match(c.fuente, /^https:\/\//, `${c.id}: la fuente debe ser una página oficial con https`);
    assert.ok(c.metodos.length > 0, c.id);
    for (const m of c.metodos) {
      assert.ok(m.via in VIAS && m.titulo && m.pasos.length > 0, `${c.id}: ${m.titulo}`);
    }
    if (!c.mcp) assert.ok(c.metodos.every((m) => m.via === "openapi"), `${c.id}: sin MCP solo puede conectarse por OpenAPI`);
  }
});

test("los marcadores se rellenan y la llave nunca va en la dirección", () => {
  const dir = { url: "https://nodo.example/mcp", openapi: "https://nodo.example/api/docs" };
  for (const c of CLIENTES) {
    for (const m of c.metodos) {
      for (const texto of [...m.pasos, m.ejemplo?.texto ?? "", c.nota ?? ""]) {
        const lleno = rellenar(texto, dir);
        assert.ok(!/\{(url|openapi|llave)\}/.test(lleno), `${c.id}: marcador sin rellenar en «${texto.slice(0, 50)}»`);
        // la dirección del servidor termina donde termina: nada pegado a ella, ni tras una barra ni como parámetro
        assert.ok(!/mcp[/?][^\s"']*(llave|nodo_|token|key)/i.test(lleno), `${c.id}: la llave no va en la dirección`);
        assert.ok(!/nodo_[A-Za-z0-9]{8,}/.test(lleno), `${c.id}: una llave de verdad en el catálogo`);
      }
      // un camino con llave dice dónde se pone, en una cabecera
      if (m.via === "llave" && c.mcp) assert.match([...m.pasos, m.ejemplo?.texto ?? ""].join(" "), /Authorization|Bearer|API key|HTTP Headers|authorization|llave/i, c.id);
    }
  }
  assert.equal(rellenar("{url} {llave}", dir), "https://nodo.example/mcp TU_LLAVE");
});

test("Claude está en el catálogo con inicio de sesión y con llave", () => {
  const claude = CLIENTES.find((c) => c.id === "claude");
  assert.ok(claude);
  assert.deepEqual(claude.metodos.map((m) => m.via), ["oauth", "llave"]);
});
