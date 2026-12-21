import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { aceptables, buscarFoto, fotoDeGenerico, fuentes, genericoAlFrente, nombreGenerico, reiniciarTurnos } from "../src/fotos.ts";

// Sin red real: la descarga se cambia por respuestas inventadas.
type Descarga = Awaited<ReturnType<typeof fuentes.descargar>>;
const respuesta = (estado: number, cuerpo: unknown): Descarga => ({ estado, tipo: "application/json", cuerpo: new TextEncoder().encode(JSON.stringify(cuerpo)), url: new URL("https://world.openfoodfacts.org/") }) as Descarga;
const producto = (product_name: string, brands: string) => ({ product_name, brands, image_front_small_url: `https://images.openfoodfacts.org/images/products/${encodeURIComponent(product_name)}.jpg` });
let pedidas: URL[] = [];
const servir = (r: Descarga | Error) => {
  fuentes.descargar = (async (url: string | URL) => {
    pedidas.push(new URL(url));
    if (r instanceof Error) throw r;
    return r;
  }) as typeof fuentes.descargar;
};
beforeEach(() => {
  pedidas = [];
  reiniciarTurnos();
  fuentes.ahora = () => Date.now();
});

test("un genérico sale del mapa sin pedir nada, con plurales y sin acentos", async () => {
  servir(new Error("no debe salir a la red"));
  for (const n of ["jitomate", "Jitomates", "limones", "AGUACATE", "pechugas de pollo", "Plátano"]) {
    const r = await buscarFoto(n);
    assert.ok("foto" in r && r.origen === "generica" && r.foto?.startsWith("https://www.themealdb.com/images/ingredients/"), n);
  }
  assert.equal(nombreGenerico("jitomate"), "Tomatoes");
  assert.equal(fotoDeGenerico("Tomatoes"), "https://www.themealdb.com/images/ingredients/Tomatoes-Small.png");
  assert.equal(pedidas.length, 0);
});

test("una marca que coincide con lo escrito se acepta, y solo sale el nombre", async () => {
  servir(respuesta(200, { products: [producto("Leche entera", "Santa Clara"), producto("Leche deslactosada", "Lala, Otra")] }));
  const r = await buscarFoto("leche lala");
  assert.ok("foto" in r && r.origen === "marca" && r.foto?.includes("Leche%20deslactosada"));
  assert.equal(pedidas.length, 1);
  assert.equal(pedidas[0]!.searchParams.get("search_terms"), "leche lala");
  assert.deepEqual([...pedidas[0]!.searchParams.keys()].sort(), ["action", "fields", "json", "page_size", "search_simple", "search_terms", "tag_0", "tag_contains_0", "tagtype_0"]);
});

test("una marca que no coincide no se acepta: cae al genérico del frente, o a ninguna", async () => {
  servir(respuesta(200, { products: [producto("Leche entera", "Santa Clara")] }));
  const r = await buscarFoto("leche lala");
  assert.ok("foto" in r && r.origen === "generica" && r.foto?.endsWith("Milk-Small.png"));
  // sin genérico al frente («de» engaña: «sal de uvas» no es sal)
  const s = await buscarFoto("sal de uvas picot");
  assert.ok("foto" in r && "foto" in s && s.foto === null && s.origen === "ninguna");
  assert.equal(genericoAlFrente("leche de almendra"), null);
  assert.equal(genericoAlFrente("leche lala"), "Milk");
});

test("sin resultados no hay foto", async () => {
  servir(respuesta(200, { products: [] }));
  const r = await buscarFoto("jabón fabuloso lavanda");
  assert.ok("foto" in r && r.foto === null && r.origen === "ninguna");
});

test("una marca igual de otro producto no basta: se prefiere la que trae otra palabra escrita", () => {
  const c = [{ nombre: "Galletas", marcas: ["bimbo"], foto: "https://i/1" }, { nombre: "Pan blanco", marcas: ["bimbo"], foto: "https://i/2" }, { nombre: "Pan", marcas: ["otra"], foto: "https://i/3" }];
  assert.deepEqual(aceptables("pan bimbo", c), ["https://i/2", "https://i/1"]);
  assert.deepEqual(aceptables("pan", c), []);
});

test("si el servicio se cae no se decide nada (se podrá intentar otra vez)", async () => {
  servir(new Error("sin red"));
  assert.deepEqual(await buscarFoto("coca cola"), { error: true });
  servir(respuesta(503, {}));
  assert.deepEqual(await buscarFoto("coca cola"), { error: true });
});

test("el límite por minuto: pasado, espera sin salir a la red", async () => {
  servir(respuesta(200, { products: [] }));
  for (let i = 0; i < 8; i++) await buscarFoto(`marca ${i}`);
  assert.equal(pedidas.length, 8);
  assert.deepEqual(await buscarFoto("marca 9"), { espera: true });
  assert.equal(pedidas.length, 8);
  // pasado el minuto vuelve el turno
  const t = Date.now();
  fuentes.ahora = () => t + 61_000;
  assert.ok("foto" in (await buscarFoto("marca 10")));
});
