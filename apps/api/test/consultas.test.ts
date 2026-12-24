import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { Hono } from "hono";
import { aire, festivos, fuentes, leerAire, leerClases, leerFestivos, leerIngrediente, leerLlamados, leerLugares, leerProducto, leerVin, lugares, medicina, montarConsultas, producto, vaciarCache, vin } from "../src/consultas.ts";

// Sin red real: la descarga se cambia por respuestas inventadas.
type Descarga = Awaited<ReturnType<typeof fuentes.descargar>>;
const respuesta = (estado: number, cuerpo: unknown): Descarga => ({ estado, tipo: "application/json", cuerpo: new TextEncoder().encode(JSON.stringify(cuerpo)), url: new URL("https://x.test/") }) as Descarga;
let pedidas: { url: URL; agente: string | undefined }[] = [];
const servir = (f: (u: URL) => Descarga | Error) => {
  fuentes.descargar = (async (u: string | URL, _o: unknown, tope?: { agente?: string }) => {
    const url = new URL(u);
    pedidas.push({ url, agente: tope?.agente });
    const r = f(url);
    if (r instanceof Error) throw r;
    return r;
  }) as typeof fuentes.descargar;
};
beforeEach(() => {
  pedidas = [];
  vaciarCache();
  fuentes.ahora = () => Date.now();
});

test("Open Food Facts: nombre, marca, foto https y nutrición; sin producto, null", async () => {
  const p = leerProducto("3017620422003", { status: 1, product: { product_name: "Nutella", brands: "Ferrero, Nutella", quantity: "400 g", image_front_small_url: "https://images.openfoodfacts.org/a.jpg", nutriscore_grade: "e", nutriments: { "energy-kcal_100g": 539, sugars_100g: 56.3, salt_100g: 0.107 } } });
  assert.deepEqual(p, { codigo: "3017620422003", nombre: "Nutella", marca: "Ferrero", cantidad: "400 g", foto: "https://images.openfoodfacts.org/a.jpg", nutricion: { kcal: 539, grasa: null, carbohidratos: null, azucar: 56.3, proteina: null, sal: 0.107 }, nutriscore: "E" });
  assert.equal(leerProducto("1", { code: "1", status: 0 }), null);
  assert.equal(leerProducto("1", { status: 1, product: { image_front_small_url: "http://malo/x.jpg", product_name: "A" } })?.foto, null);
  assert.equal(leerProducto("1", "basura"), null);
});

test("el producto sale con el agente propio, una sola vez gracias a la caché, y respeta 12 por minuto", async () => {
  servir(() => respuesta(200, { status: 1, product: { product_name: "Leche", brands: "Lala" } }));
  await producto("7501020500000");
  await producto("7501020500000");
  assert.equal(pedidas.length, 1);
  assert.equal(pedidas[0]!.agente, "Nodo/1.0 (nodo.safloresmo.com)");
  assert.match(pedidas[0]!.url.pathname, /7501020500000\.json$/);
  for (let i = 1; i < 12; i++) await producto(`75010205000${String(i).padStart(2, "0")}`);
  await assert.rejects(producto("7501020599999"), (e: Error & { motivo?: string }) => e.motivo === "espera");
});

test("RxNorm: de una marca llega al ingrediente y a sus clases, y se deduplican", async () => {
  assert.deepEqual(leerIngrediente({ relatedGroup: { conceptGroup: [{ tty: "IN", conceptProperties: [{ rxcui: "161", name: "acetaminophen" }] }] } }), { rxcui: "161", nombre: "acetaminophen" });
  assert.equal(leerIngrediente({}), null);
  const clase = (rxcui: string, className: string) => ({ minConcept: { rxcui }, rxclassMinConceptItem: { className } });
  assert.deepEqual(leerClases({ rxclassDrugInfoList: { rxclassDrugInfo: [clase("161", "Anilides"), clase("161", "Anilides"), clase("352362", "Combinación con opioides"), clase("161", "Otra")] } }, "161"), ["Anilides", "Otra"]);
  servir((u) => {
    if (u.pathname.endsWith("approximateTerm.json")) return respuesta(200, { approximateGroup: { candidate: [{ rxcui: "202433" }] } });
    if (u.pathname.endsWith("properties.json")) return respuesta(200, { properties: { rxcui: "202433", name: "Tylenol", tty: "BN" } });
    if (u.pathname.endsWith("related.json")) return respuesta(200, { relatedGroup: { conceptGroup: [{ conceptProperties: [{ rxcui: "161", name: "acetaminophen" }] }] } });
    return respuesta(200, { rxclassDrugInfoList: { rxclassDrugInfo: [{ minConcept: { rxcui: "161" }, rxclassMinConceptItem: { className: "Anilides" } }] } });
  });
  assert.deepEqual(await medicina("Tylenol"), { generico: "acetaminophen", clases: ["Anilides"] });
  servir(() => respuesta(200, { approximateGroup: {} }));
  assert.equal(await medicina("nadaquever"), null);
});

test("NHTSA: el VIN da marca, modelo, año y motor; llamados por modelo", async () => {
  const v = leerVin({ Results: [{ Make: "HONDA", Model: "Accord", ModelYear: "2003", DisplacementL: "2.998832712", EngineCylinders: "6", FuelTypePrimary: "Gasoline", BodyClass: "Coupe" }] });
  assert.deepEqual(v, { marca: "Honda", modelo: "Accord", anio: 2003, motor: "3.0 L, 6 cilindros", combustible: "Gasoline", carroceria: "Coupe" });
  assert.equal(leerVin({ Results: [{ Make: "", Model: "" }] }), null);
  assert.deepEqual(leerLlamados({ results: [{ NHTSACampaignNumber: "19V182000", ReportReceivedDate: "06/03/2019", Component: "AIR BAGS", Summary: "x", Remedy: "y" }, { sin: "campaña" }] }), [{ campana: "19V182000", fecha: "06/03/2019", componente: "AIR BAGS", resumen: "x", remedio: "y" }]);
  servir(() => respuesta(200, { Results: [{ Make: "NISSAN", Model: "Sentra", ModelYear: "2023" }] }));
  assert.equal((await vin("3N1AB8CV5PY000000"))?.modelo, "Sentra");
  assert.match(pedidas[0]!.url.pathname, /DecodeVinValues\/3N1AB8CV5PY000000$/);
});

test("Nager.Date: festivos de México del año; los no globales y los mal formados se quitan", async () => {
  assert.deepEqual(leerFestivos([{ date: "2026-02-02", localName: "Día de la Constitución", global: true }, { date: "2026-03-01", localName: "Local", global: false }, { date: "mal", localName: "x" }, { date: "2026-05-01", name: "Labour Day", global: true }]), [{ fecha: "2026-02-02", nombre: "Día de la Constitución" }, { fecha: "2026-05-01", nombre: "Labour Day" }]);
  servir(() => respuesta(200, [{ date: "2027-01-01", localName: "Año Nuevo", global: true }]));
  assert.equal((await festivos(2027)).length, 1);
  assert.match(pedidas[0]!.url.pathname, /\/api\/v3\/PublicHolidays\/2027\/MX$/);
});

test("Open-Meteo: el índice de aire se nombra por niveles", async () => {
  assert.deepEqual(leerAire({ current: { us_aqi: 65.4, pm2_5: 10.3, pm10: 11.2, ozone: 51, time: "2026-12-24T12:00" } }), { indice: 65, nivel: "Moderada", pm25: 10.3, pm10: 11.2, ozono: 51, hora: "2026-12-24T12:00" });
  assert.equal(leerAire({ current: {} }), null);
  assert.equal(leerAire({ current: { us_aqi: 180 } })?.nivel, "Dañina");
  servir(() => respuesta(200, { current: { us_aqi: 30 } }));
  assert.equal((await aire(19.4326, -99.1332))?.nivel, "Buena");
  assert.equal(pedidas[0]!.url.searchParams.get("latitude"), "19.43");
});

test("Nominatim: lugares con agente propio, caché por texto y un turno cada 1.2 s", async () => {
  assert.deepEqual(leerLugares([{ display_name: "Oaxaca, México", lat: "17.0", lon: "-96.5", address: { country_code: "mx" } }, { display_name: "Roto", lat: "x", lon: "1" }]), [{ nombre: "Oaxaca, México", lat: 17, lon: -96.5, pais: "MX" }]);
  let t = 1_000_000;
  fuentes.ahora = () => t;
  servir(() => respuesta(200, [{ display_name: "Oaxaca, México", lat: "17", lon: "-96.5" }]));
  await lugares("Oaxaca");
  await lugares("oaxaca");
  assert.equal(pedidas.length, 1);
  assert.equal(pedidas[0]!.url.searchParams.get("format"), "jsonv2");
  await assert.rejects(lugares("Mérida"), (e: Error & { motivo?: string }) => e.motivo === "espera");
  t += 1_300;
  await lugares("Mérida");
  assert.equal(pedidas.length, 2);
});

test("la ruta: sin sesión 401, entradas malas 400, y un servicio caído responde ok:false sin romper", async () => {
  const app = new Hono();
  let sesion: string | null = null;
  montarConsultas(app, { sesion: async () => sesion, limite: () => true });
  const pedir = (ruta: string) => app.request(`http://x.test/api/consulta/${ruta}`);
  assert.equal((await pedir("festivos?anio=2026")).status, 401);
  sesion = "ana";
  for (const mala of ["barras?codigo=abc", "vin?vin=12345", "festivos?anio=1800", "aire?lat=99&lon=0", "lugar?q=a", "medicina?nombre=%3Cscript%3E", "nada?x=1"]) assert.equal((await pedir(mala)).status, 400, mala);
  servir(() => new Error("sin red"));
  const caida = (await (await pedir("festivos?anio=2026")).json()) as { ok: boolean; motivo: string };
  assert.deepEqual([caida.ok, caida.motivo], [false, "sin_servicio"]);
  servir(() => respuesta(200, [{ date: "2026-01-01", localName: "Año Nuevo", global: true }]));
  vaciarCache();
  assert.deepEqual(await (await pedir("festivos?anio=2026")).json(), { ok: true, datos: [{ fecha: "2026-01-01", nombre: "Año Nuevo" }] });
  servir(() => respuesta(404, {}));
  assert.deepEqual((await (await pedir("barras?codigo=7501055363057")).json()) as object, { ok: false, motivo: "no_hay", error: "No se encontró." });
});
