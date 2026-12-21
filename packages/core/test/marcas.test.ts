import assert from "node:assert/strict";
import { test } from "node:test";
import { MARCAS, buscarMarcas, claveDeLogo, dominioDeEntrada, normalizarTexto, proponerMarca, resolverMarca } from "../src/marcas.ts";

const id = (texto: string) => proponerMarca(texto)?.id ?? null;

test("normalizar quita acentos, mayúsculas, símbolos y pega números a su palabra", () => {
  assert.equal(normalizarTexto("  CINÉPOLIS*KLIC  "), "cinepolis klic");
  assert.equal(normalizarTexto("OXXO1234"), "oxxo 1234");
  assert.equal(normalizarTexto("Netflix.com"), "netflix com");
});

test("reconoce la misma marca escrita como la escriben los bancos y la gente", () => {
  const casos: [string, string][] = [
    ["NETFLIX.COM", "netflix"],
    ["Netflix MX", "netflix"],
    ["SPOTIFY P3A1B2", "spotify"],
    ["Spotify Premium Familiar", "spotify"],
    ["OXXO SUC 4512 CDMX", "oxxo"],
    ["OXXO4512", "oxxo"],
    ["AMAZON MX MARKETPLACE", "amazon"],
    ["AMZN Mktp MX*2K4LL", "amazon"],
    ["Amazon Prime Video", "primevideo"],
    ["APPLE.COM/BILL", "apple"],
    ["Apple Music", "applemusic"],
    ["UBER *EATS PENDING", "ubereats"],
    ["UBER TRIP", "uber"],
    ["Cinépolis Klic", "cinepolis"],
    ["CINEPOLIS PERINORTE", "cinepolis"],
    ["Mercado Libre", "mercadolibre"],
    ["MERCADOLIBRE*COMPRA", "mercadolibre"],
    ["BBVA Bancomer", "bbva"],
    ["Tarjeta Bancomer Azul", "bbva"],
    ["Citibanamex Oro", "banamex"],
    ["HSBC 2Now", "hsbc"],
    ["Santander Free", "santander"],
    ["WAL MART SUPERCENTER 0123", "walmart"],
    ["Bodega Aurrera", "walmart"],
    ["Farmacias Guadalajara", "farmaciasguadalajara"],
    ["Farmacia del Ahorro #88", "farmaciasdelahorro"],
    ["MCDONALDS 1020", "mcdonalds"],
    ["McDonald's", "mcdonalds"],
    ["Domino's Pizza", "dominos"],
    ["STARBUCKS COFFEE MX", "starbucks"],
    ["Telcel recarga", "telcel"],
    ["AT&T Mexico", "att"],
    ["Disney Plus", "disneyplus"],
    ["HBO Max", "max"],
    ["MAX", "max"],
    ["Google One", "google"],
    ["Youtube Premium", "youtube"],
    ["YouTube Music", "youtubemusic"],
    ["Comision Federal de Electricidad", "cfe"],
    ["CFE", "cfe"],
  ];
  for (const [texto, esperado] of casos) assert.equal(id(texto), esperado, texto);
});

test("una pasarela cede ante el comercio que cobra y gana solo si es lo único", () => {
  assert.equal(id("PAYPAL *NETFLIX"), "netflix");
  assert.equal(id("MP*SPOTIFY"), "spotify");
  assert.equal(id("PAYPAL"), "paypal");
  assert.equal(id("Mercado Pago"), "mercadopago");
});

test("lo que no es una marca o es una palabra común no se adivina", () => {
  for (const texto of ["", "   ", "Tacos de la esquina", "Max se bañó", "Sin comercio", "Hey tú", "Nuevo plan 12", "El mercado de abastos", "Regalo de cumpleaños", "Pago de renta", "Rayos x del tobillo"]) {
    assert.equal(id(texto), null, texto);
  }
  assert.equal(proponerMarca(null), null);
  assert.equal(proponerMarca(undefined), null);
});

test("un nombre corto pide coincidir entero", () => {
  assert.equal(id("Hey"), "hey");
  assert.equal(id("Hey Banco"), "hey");
  assert.equal(id("Nu"), "nubank");
  assert.equal(id("Nu México"), "nubank");
  assert.equal(id("Nuevo nuevo"), null);
});

test("la coincidencia más larga gana", () => {
  assert.equal(id("Apple TV+"), "appletv");
  assert.equal(id("Apple TV"), "appletv");
  assert.equal(id("Mercado Libre Envíos"), "mercadolibre");
});

test("reconoce marcas dentro de nombres con planes y capacidades", () => {
  const casos: [string, string][] = [["Apple Music Estudiante", "applemusic"], ["iCloud+ 200 GB", "icloud"], ["X Plus", "x"], ["Moovit (plan anual)", "moovit"], ["Nu México", "nubank"], ["American Express Gold", "americanexpress"], ["Crunchyroll", "crunchyroll"], ["1Password", "1password"], ["Claude Max", "claude"], ["Profuturo", "profuturo"], ["Spin", "spin"], ["Amazon Prime", "primevideo"]];
  for (const [texto, esperado] of casos) assert.equal(id(texto), esperado, texto);
  for (const texto of ["Renta", "Luz", "Gasolina", "Super"]) assert.equal(id(texto), null, texto);
  assert.equal(id("Uber Eats"), "ubereats");
});

test("un catálogo propio se puede pasar entero y no toca al de siempre", () => {
  const propio = [{ id: "cafelaesquina", nombre: "Café La Esquina", alias: ["la esquina cafe"], dominio: "cafelaesquina.mx" }];
  assert.equal(proponerMarca("CAFE LA ESQUINA 07", propio)?.id, "cafelaesquina");
  assert.equal(proponerMarca("Netflix", propio), null);
  assert.equal(id("Netflix"), "netflix");
});

test("el catálogo es coherente: ids únicos, sin espacios, dominios válidos y colores hexadecimales", () => {
  const ids = new Set<string>();
  for (const m of MARCAS) {
    assert.match(m.id, /^[a-z0-9]{1,30}$/, m.id);
    assert.ok(!ids.has(m.id), `id repetido: ${m.id}`);
    ids.add(m.id);
    assert.equal(dominioDeEntrada(m.dominio), m.dominio, `dominio no válido en ${m.id}`);
    if (m.color) assert.match(m.color, /^[0-9A-F]{6}$/, m.id);
  }
});

test("el nombre de cada marca se reconoce a sí mismo", () => {
  // salvo los de dos letras o las palabras comunes, que piden coincidir enteros y también se reconocen enteras
  for (const m of MARCAS) assert.equal(proponerMarca(m.nombre)?.id, m.id, m.nombre);
});

test("dominioDeEntrada limpia lo que se pega y rechaza lo que no es un dominio", () => {
  assert.equal(dominioDeEntrada("https://www.Crunchyroll.com/es/"), "crunchyroll.com");
  assert.equal(dominioDeEntrada("  netflix.com "), "netflix.com");
  assert.equal(dominioDeEntrada("mx.puma.com?x=1"), "mx.puma.com");
  for (const malo of ["", "localhost", "sin punto", "a..b", "-malo.com", "javascript:alert(1)", "x.c", "http://", "../etc/passwd"]) assert.equal(dominioDeEntrada(malo), null, malo);
});

test("claveDeLogo acepta ids del catálogo y dominios, y nada más", () => {
  assert.equal(claveDeLogo("netflix"), "netflix");
  assert.equal(claveDeLogo("crunchyroll.com"), "crunchyroll.com");
  assert.equal(claveDeLogo("https://crunchyroll.com"), null);
  assert.equal(claveDeLogo("inventada"), null);
  assert.equal(claveDeLogo("ninguna"), null);
  assert.equal(claveDeLogo(null), null);
});

test("resolverMarca: lo elegido manda, «ninguna» apaga y sin nada se propone por el nombre", () => {
  assert.deepEqual(resolverMarca("spotify", "Netflix"), { clave: "spotify", nombre: "Spotify", confirmada: true });
  assert.equal(resolverMarca("ninguna", "Netflix"), null);
  assert.deepEqual(resolverMarca(null, "Mi cuenta", "BBVA Azul"), { clave: "bbva", nombre: "BBVA", confirmada: false });
  assert.deepEqual(resolverMarca("miclub.com.mx", "Gimnasio"), { clave: "miclub.com.mx", nombre: "miclub.com.mx", confirmada: true });
  // una marca guardada que ya no existe en el catálogo no esconde la propuesta
  assert.equal(resolverMarca("borrada", "Netflix")?.clave, "netflix");
  assert.equal(resolverMarca(null, "Tacos", null), null);
});

test("buscar marcas a mano encuentra por el principio de cualquier palabra", () => {
  assert.ok(buscarMarcas("net").some((m) => m.id === "netflix"));
  assert.ok(buscarMarcas("bancomer").some((m) => m.id === "bbva"));
  assert.ok(buscarMarcas("amex").some((m) => m.id === "americanexpress"));
  assert.deepEqual(buscarMarcas("n"), []);
});
