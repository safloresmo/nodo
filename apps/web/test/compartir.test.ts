import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { leerCompartido, rellenar } from "../src/recibir/rellenar.ts";

test("lo compartido: título, texto y enlace; el enlace dentro del texto se separa", () => {
  assert.deepEqual(leerCompartido("texto=Tacos"), { texto: "Tacos" });
  assert.deepEqual(leerCompartido("titulo=Receta&url=https%3A%2F%2Fejemplo.test%2Fr"), { texto: "Receta", enlace: "https://ejemplo.test/r" });
  assert.deepEqual(leerCompartido("texto=Mira%20esto%20https%3A%2F%2Fejemplo.test%2Fa"), { texto: "Mira esto", enlace: "https://ejemplo.test/a" });
  assert.deepEqual(leerCompartido("url=https%3A%2F%2Fejemplo.test"), { texto: "https://ejemplo.test" });
  assert.equal(leerCompartido(""), null);
});

test("solo se aceptan enlaces http o https y el texto tiene tope", () => {
  assert.equal(leerCompartido("url=javascript%3Aalert(1)"), null);
  assert.equal(leerCompartido(`texto=${"a".repeat(500)}`)!.texto.length, 280);
});

test("rellenar: el texto al primer campo de texto y el enlace a uno de enlace", () => {
  const campos: [string, any][] = [["nombre", { tipo: "texto" }], ["url", { tipo: "enlace" }], ["nota", { tipo: "texto" }]];
  assert.deepEqual(rellenar(campos, { texto: "Receta", enlace: "https://e.test" }), { nombre: "Receta", url: "https://e.test" });
  assert.deepEqual(rellenar([["nombre", { tipo: "texto" }]], { texto: "Receta", enlace: "https://e.test" }), { nombre: "Receta https://e.test" });
  assert.deepEqual(rellenar([["tipo", { tipo: "texto", opciones: ["a"] }]], { texto: "x" }), {});
  assert.deepEqual(rellenar(campos), {});
});

test("el manifiesto trae los atajos y el destino de compartir, y la ruta del destino existe", () => {
  const m = JSON.parse(readFileSync(join(import.meta.dirname, "..", "public", "manifest.webmanifest"), "utf8"));
  assert.deepEqual(m.shortcuts.map((s: { url: string }) => s.url), ["/?capturar=gasto", "/?capturar=lista", "/?buscar"]);
  assert.deepEqual(m.share_target, { action: "/compartir", method: "GET", params: { title: "titulo", text: "texto", url: "url" } });
  for (const s of m.shortcuts) assert.ok(new URL(s.url, "https://x.test").pathname.startsWith(m.scope));
});
