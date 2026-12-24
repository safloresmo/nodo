import assert from "node:assert/strict";
import { test } from "node:test";
import { catalogo } from "../src/catalogo/index.ts";

const CASOS = [
  { id: "thecatapi", dominio: "api.thecatapi.com", credencial: { tipo: "cabecera", nombre: "x-api-key" } },
  { id: "thedogapi", dominio: "api.thedogapi.com", credencial: { tipo: "cabecera", nombre: "x-api-key" } },
  { id: "perenual", dominio: "perenual.com", credencial: { tipo: "consulta", nombre: "key" } },
] as const;

for (const c of CASOS) {
  test(`${c.id}: conector de llave solo de lectura, con su dominio y su credencial`, () => {
    const d = catalogo.get(c.id)!;
    assert.ok(d, "está en el catálogo");
    assert.equal(d.autorizacion, "llave");
    assert.deepEqual(d.dominios, [c.dominio]);
    assert.deepEqual(d.credencial, c.credencial);
    assert.match(d.verificacion ?? "", /sin probar con una llave real/);
    assert.ok(d.sitio?.startsWith("https://") && d.dondeConseguirla);
    for (const [nombre, o] of Object.entries(d.operaciones!)) {
      assert.equal(o.efecto, "lee", nombre);
      assert.equal(o.metodo, "GET", nombre);
      // cada {parametro} de la ruta existe en la entrada
      for (const [, p] of o.ruta.matchAll(/\{(\w+)\}/g)) assert.ok(p! in (o.entrada as any).shape, `${nombre}: {${p}}`);
    }
    const prueba = d.operaciones![d.probar!.operacion]!;
    assert.ok(prueba.entrada.safeParse(d.probar!.entrada).success, "la entrada de la prueba es válida");
  });
}

test("las entradas rechazan lo que no es un nombre ni un identificador", () => {
  const raza = catalogo.get("thedogapi")!.operaciones!;
  assert.equal(raza.buscar_raza!.entrada.safeParse({ q: "x" }).success, false);
  assert.equal(raza.ver_raza!.entrada.safeParse({ id: "../../etc" }).success, false);
  assert.equal(raza.ver_raza!.entrada.safeParse({ id: "beag" }).success, true);
  assert.equal(catalogo.get("perenual")!.operaciones!.ver_especie!.entrada.safeParse({ id: -1 }).success, false);
});
