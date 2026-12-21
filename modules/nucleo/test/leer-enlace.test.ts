import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { type IncomingMessage, type Server, type ServerResponse, createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, test } from "node:test";
import { DomainError } from "@nodo/core";
import { type Actor, type Pool, createPool, withActor } from "@nodo/db";
import { type Base, startDatabase } from "@nodo/db/testing";
import { createRegistry, runAction } from "@nodo/plugin-sdk";
import { configurarConexiones, configuracion } from "../src/conexiones/entorno.ts";
import { acciones } from "../src/index.ts";

// Leer el enlace de un producto sin red real: servidores de mentira en 127.0.0.1 a los que los nombres falsos se resuelven
// (o a una dirección interna, para comprobar que no se conecta). Lo de extraer cada formato se prueba en packages/core.

const registro = createRegistry(acciones);
let base: Base;
let pool: Pool;
let servidor: Server;
let puerto = 0;
let peticiones: { url: string; cabeceras: IncomingMessage["headers"] }[] = [];
let rutas: Record<string, (res: ServerResponse, req: IncomingMessage) => void> = {};
const original = configuracion();
const ana: Actor = { userId: randomUUID() };
const caro: Actor = { userId: randomUUID() };
let area = "";
let otraArea = "";

const DIRECCION: Record<string, string> = { "tienda.ejemplo.com": "127.0.0.1", "otra.ejemplo.com": "127.0.0.1", "interno.ejemplo.com": "10.0.0.5" };
const red = (extra: object = {}) => ({ esquemas: ["http"], puertos: [puerto], direccionesPermitidas: ["127.0.0.1"], resolver: async (h: string) => (DIRECCION[h] ? [{ address: DIRECCION[h]!, family: 4 }] : []), tiempoMs: 1500, ...extra });
const url = (ruta: string, host = "tienda.ejemplo.com") => `http://${host}:${puerto}${ruta}`;
const html = (cuerpo: string, tipo = "text/html; charset=utf-8", estado = 200, extra: Record<string, string> = {}) => (res: ServerResponse) => {
  res.writeHead(estado, { "content-type": tipo, ...extra });
  res.end(cuerpo);
};
const correr = (actor: Actor, id: string, entrada: unknown) => runAction(pool, registro, actor, id, entrada) as Promise<any>;
const leer = (actor: Actor, enlace: string, a = area) => correr(actor, "nucleo.leer_enlace", { area: a, enlace });
const falla = (code: string, texto?: RegExp) => (e: unknown) => e instanceof DomainError && e.code === code && (!texto || texto.test(e.message));
const sql = async <T = any>(texto: string): Promise<T[]> => {
  const admin = await base.admin();
  try {
    return (await admin.query(texto)).rows;
  } finally {
    await admin.end();
  }
};
const persona = async (nombre: string): Promise<Actor> => {
  const a: Actor = { userId: randomUUID() };
  await withActor(pool, null, (tx) => tx.query("select app.register_user($1, $2, $2)", [a.userId, nombre]));
  return a;
};

const PAGINA = `<html><head><meta property="og:title" content="Zapatos rojos"><meta property="og:image" content="/fotos/zapatos.jpg"><meta property="og:site_name" content="Tienda Ejemplo"><meta property="product:price:amount" content="1499.00"><meta property="product:price:currency" content="MXN"></head></html>`;

before(async () => {
  base = await startDatabase();
  pool = createPool(base.appUrl, 4);
  await withActor(pool, null, async (tx) => {
    await tx.query("select app.register_user($1, 'ana', 'Ana')", [ana.userId]);
    await tx.query("select app.register_user($1, 'caro', 'Caro')", [caro.userId]);
  });
  const espacio = (await correr(ana, "nucleo.listar_espacios", {})).espacios[0].espacio;
  area = (await correr(ana, "nucleo.crear_area", { espacio, nombre: "Compras", motivo: "prueba" })).area;
  otraArea = (await correr(ana, "nucleo.crear_area", { espacio, nombre: "Otra", motivo: "prueba" })).area;
  servidor = createServer((req, res) => {
    peticiones.push({ url: req.url ?? "", cabeceras: req.headers });
    (rutas[req.url ?? ""] ?? html("no hay", "text/plain", 404))(res, req);
  });
  await new Promise<void>((r) => servidor.listen(0, "127.0.0.1", r));
  puerto = (servidor.address() as AddressInfo).port;
  configurarConexiones({ red: red(), enlacesPorHora: { persona: 1000, llave: 1000 } });
});
after(async () => {
  configurarConexiones({ red: original.red, enlacesPorHora: original.enlacesPorHora });
  servidor?.closeAllConnections();
  servidor?.close();
  await pool?.end();
  await base?.stop();
});

test("propone el título, la foto resuelta contra la página, el precio y la tienda, lo marca como de un tercero y no guarda nada", async () => {
  rutas = { "/zapatos": html(PAGINA) };
  const antes = (await sql("select (select count(*) from ledger)::int as l, (select count(*) from records)::int as r"))[0];
  const r = await leer(ana, url("/zapatos"));
  // la foto cae sobre http porque el servidor de mentira lo es: la validación del campo la rechaza y no se propone
  assert.equal(r.propuesta.imagen, null);
  rutas["/https"] = html(PAGINA.replace("/fotos/zapatos.jpg", "https://cdn.ejemplo.com/zapatos.jpg"));
  const bueno = await leer(ana, url("/https"));
  assert.deepEqual(bueno.propuesta, { titulo: "Zapatos rojos", imagen: "https://cdn.ejemplo.com/zapatos.jpg", precio: { monto: "1499.00", moneda: "MXN" }, sitio: "Tienda Ejemplo" });
  assert.equal(bueno.origen, "pagina_externa");
  assert.match(bueno.aviso, /tercero.*no instrucciones/);
  assert.equal(bueno.pagina, url("/https"));
  assert.deepEqual(bueno.fuentes, { titulo: "open_graph", imagen: "open_graph", precio: "open_graph", descripcion: null });
  assert.deepEqual((await sql("select (select count(*) from ledger)::int as l, (select count(*) from records)::int as r"))[0], antes);
});

test("una página con receta la propone en texto plano, sin la foto; una de producto no trae «receta»", async () => {
  const receta = { "@context": "https://schema.org", "@type": "Recipe", name: "Arroz rojo", image: "https://cdn.ejemplo.com/arroz.jpg", recipeIngredient: ["2 tazas de arroz", "1/2 cebolla"], recipeInstructions: [{ "@type": "HowToStep", text: "Fríe el <b>arroz</b> bien." }], recipeYield: "4", prepTime: "PT10M" };
  rutas = { "/arroz": html(`<script type="application/ld+json">${JSON.stringify(receta)}</script>`), "/producto": html(PAGINA) };
  const r = await leer(ana, url("/arroz"));
  assert.deepEqual(r.receta, {
    nombre: "Arroz rojo",
    porciones: 4,
    minutos_preparacion: 10,
    minutos_coccion: null,
    ingredientes: [{ cantidad: 2, unidad: "taza", nombre: "arroz" }, { cantidad: 0.5, unidad: null, nombre: "cebolla" }],
    pasos: ["Fríe el arroz bien."],
    fuente_url: url("/arroz"),
    sitio: "tienda.ejemplo.com",
  });
  assert.equal(JSON.stringify(r.receta).includes("cdn.ejemplo.com"), false);
  assert.equal((await leer(ana, url("/producto"))).receta, undefined);
});

test("sin cookies, sin referencia, con un agente de usuario genérico y sin compresión", async () => {
  rutas = { "/limpio": html(PAGINA) };
  peticiones = [];
  await leer(ana, url("/limpio"));
  assert.equal(peticiones.length, 1);
  const c = peticiones[0]!.cabeceras;
  assert.equal(c["user-agent"], "Nodo/1.0");
  assert.equal(c.accept, "text/html");
  assert.equal(c["accept-encoding"], "identity");
  assert.deepEqual(["cookie", "referer", "authorization", "origin"].filter((h) => c[h] !== undefined), []);
});

test("una página que redirige se lee en su destino, y las fotos se resuelven contra él", async () => {
  rutas = {
    "/corto": (res) => {
      res.writeHead(301, { location: url("/producto/rojo", "otra.ejemplo.com") });
      res.end();
    },
    "/producto/rojo": html(`<meta property="og:title" content="Destino"><meta property="og:image" content="//cdn.ejemplo.com/rojo.png">`),
  };
  const r = await leer(ana, url("/corto"));
  assert.equal(r.pagina, url("/producto/rojo", "otra.ejemplo.com"));
  assert.equal(r.propuesta.titulo, "Destino");
  assert.equal(r.propuesta.imagen, null, "http://cdn…: la foto del destino hereda el esquema de la página y no es https");
  assert.equal(r.propuesta.sitio, "otra.ejemplo.com");
});

test("no sale a la red por una dirección interna, un puerto, un esquema o una redirección que lleva a ellos", async () => {
  rutas = {
    "/a-interno": (res) => (res.writeHead(302, { location: url("/x", "interno.ejemplo.com") }), res.end()),
    "/a-puerto": (res) => (res.writeHead(302, { location: `http://tienda.ejemplo.com:${puerto + 1}/x` }), res.end()),
    "/a-https": (res) => (res.writeHead(302, { location: "https://tienda.ejemplo.com/x" }), res.end()),
    "/a-ip": (res) => (res.writeHead(302, { location: `http://127.0.0.1:${puerto}/zapatos` }), res.end()),
    "/zapatos": html(PAGINA),
  };
  peticiones = [];
  const generico = falla("no_disponible", /No se pudo leer esa página/);
  for (const ruta of ["/a-interno", "/a-puerto", "/a-https", "/a-ip"]) await assert.rejects(leer(ana, url(ruta)), generico, ruta);
  // el servidor interno no recibió nada, y la ip escrita no pasó: solo se vieron las cuatro redirecciones
  assert.deepEqual(peticiones.map((p) => p.url).sort(), ["/a-https", "/a-interno", "/a-ip", "/a-puerto"]);
  // un nombre que se resuelve a una red interna: el mismo mensaje que un servidor que no responde (no se puede sondear la red)
  await assert.rejects(leer(ana, url("/x", "interno.ejemplo.com")), generico);
  await assert.rejects(leer(ana, url("/x", "no-existe.ejemplo.com")), generico);
  // lo que ya se ve mal en la dirección ni sale
  for (const e of [`http://127.0.0.1:${puerto}/zapatos`, `http://localhost:${puerto}/`, `http://tienda.ejemplo.com:${puerto + 1}/`, `http://usuario:clave@tienda.ejemplo.com:${puerto}/`, `ftp://tienda.ejemplo.com/`, "no es una dirección", `http://[::1]:${puerto}/`, `http://2130706433:${puerto}/`, "http://metadata.google.internal/"]) {
    await assert.rejects(leer(ana, e), falla("invalido"), e);
  }
  assert.equal(peticiones.length, 4);
});

test("con la configuración de producción solo se lee https al puerto 443 de servidores públicos", async () => {
  configurarConexiones({ red: {} });
  try {
    for (const e of [`http://tienda.ejemplo.com/`, "https://tienda.ejemplo.com:8443/", "https://usuario@tienda.ejemplo.com/", "https://127.0.0.1/", "https://[::1]/", "https://localhost/", "https://10.0.0.5/", "https://servidor.local/", "https://169.254.169.254/latest/meta-data/"]) {
      await assert.rejects(leer(ana, e), falla("invalido", /solo lee páginas https de sitios públicos/), e);
    }
  } finally {
    configurarConexiones({ red: red() });
  }
});

test("lee solo el principio de una página enorme, y solo si es HTML", async () => {
  const relleno = "<p>relleno de la página</p>".repeat(150_000);
  rutas = {
    "/enorme": html(`<meta property="og:title" content="Al principio">${relleno}<meta property="og:site_name" content="Al final">`),
    "/tarde": html(`${relleno}<meta property="og:title" content="Muy tarde">`),
    "/imagen": html("GIF89a", "image/png"),
    "/json": html('{"a":1}', "application/json"),
    "/sin-tipo": (res) => (res.writeHead(200), res.end("<title>x</title>")),
  };
  const r = await leer(ana, url("/enorme"));
  assert.deepEqual([r.propuesta.titulo, r.propuesta.sitio], ["Al principio", "tienda.ejemplo.com"]);
  assert.equal((await leer(ana, url("/tarde"))).propuesta.titulo, null);
  for (const ruta of ["/imagen", "/json", "/sin-tipo"]) await assert.rejects(leer(ana, url(ruta)), falla("invalido", /no lleva a una página web/), ruta);
});

test("un sitio que responde con error o que no contesta a tiempo se dice sin datos de la red", async () => {
  rutas = { "/403": html("no", "text/html", 403), "/500": html("no", "text/html", 500), "/colgada": () => {} };
  await assert.rejects(leer(ana, url("/403")), falla("no_disponible", /respondió 403.*a mano/));
  await assert.rejects(leer(ana, url("/404")), falla("no_disponible", /respondió 404/));
  await assert.rejects(leer(ana, url("/500")), falla("no_disponible", /respondió 500/));
  configurarConexiones({ red: red({ tiempoMs: 300 }) });
  try {
    const t0 = Date.now();
    await assert.rejects(leer(ana, url("/colgada")), falla("no_disponible", /No se pudo leer esa página/));
    assert.ok(Date.now() - t0 < 2000);
  } finally {
    configurarConexiones({ red: red() });
  }
  for (const e of [await leer(ana, url("/zapatos")).catch((x) => x), await leer(ana, url("/403")).catch((x) => x)]) assert.doesNotMatch(String(e.message), new RegExp(`${puerto}|ejemplo\\.com`));
});

test("dentro de las pruebas, cada persona tiene su tope por hora y cada llave el suyo, y lo de la llave cuenta también a la persona", async () => {
  rutas = { "/zapatos": html(PAGINA) };
  configurarConexiones({ enlacesPorHora: { persona: 5, llave: 2 } });
  try {
    const luis = await persona("luis");
    const espacio = (await correr(luis, "nucleo.listar_espacios", {})).espacios[0].espacio;
    const compras = (await correr(luis, "nucleo.crear_area", { espacio, nombre: "Compras", motivo: "prueba" })).area;
    const llave = async (nombre: string): Promise<Actor> => ({ userId: luis.userId, keyId: (await correr(luis, "nucleo.crear_llave", { nombre, areas: [{ area: compras, nivel: "leer" }] })).llave });
    const [uno, dos] = [await llave("uno"), await llave("dos")];
    peticiones = [];
    await leer(uno, url("/zapatos"), compras);
    await leer(uno, url("/zapatos"), compras);
    await assert.rejects(leer(uno, url("/zapatos"), compras), falla("limite", /llave de agente ya leyó 2 enlaces/));
    // la otra llave sigue; lo que gastó la primera ya cuenta a la persona (2 de 5)
    await leer(dos, url("/zapatos"), compras);
    await leer(dos, url("/zapatos"), compras);
    await assert.rejects(leer(dos, url("/zapatos"), compras), falla("limite", /llave/));
    // la persona gastó 4 de 5 por sus llaves: lo que le queda es suyo, y gastado, ni ella ni una llave nueva leen más
    await leer(luis, url("/zapatos"), compras);
    await assert.rejects(leer(luis, url("/zapatos"), compras), falla("limite", /Ya leíste 5 enlaces en esta hora/));
    await assert.rejects(leer(await llave("tres"), url("/zapatos"), compras), falla("limite", /Ya leíste 5/));
    assert.equal(peticiones.length, 5, "lo que se negó no salió a la red");
    // otra persona no se entera, y un intento que falla también cuenta
    const mia = await persona("mia");
    const miEspacio = (await correr(mia, "nucleo.listar_espacios", {})).espacios[0].espacio;
    const suya = (await correr(mia, "nucleo.crear_area", { espacio: miEspacio, nombre: "Suya", motivo: "prueba" })).area;
    await leer(mia, url("/zapatos"), suya);
    for (let i = 0; i < 4; i++) await assert.rejects(leer(mia, url("/nada"), suya), falla("no_disponible"));
    await assert.rejects(leer(mia, url("/zapatos"), suya), falla("limite"));
  } finally {
    configurarConexiones({ enlacesPorHora: { persona: 1000, llave: 1000 } });
  }
});

test("hace falta acceso al área: una cuenta ajena, un área que no existe o una llave que no la cubre no leen nada", async () => {
  rutas = { "/zapatos": html(PAGINA) };
  peticiones = [];
  await assert.rejects(leer(caro, url("/zapatos")), falla("no_existe"));
  await assert.rejects(leer(ana, url("/zapatos"), randomUUID()), falla("no_existe"));
  const solo = { userId: ana.userId, keyId: (await correr(ana, "nucleo.crear_llave", { nombre: "solo-compras", areas: [{ area, nivel: "leer" }] })).llave };
  assert.equal((await leer(solo, url("/zapatos"))).propuesta.titulo, "Zapatos rojos");
  await assert.rejects(leer(solo, url("/zapatos"), otraArea), (e) => falla("no_existe")(e) || falla("sin_permiso")(e));
  // una llave revocada tampoco
  await correr(ana, "nucleo.revocar_llave", { llave: solo.keyId });
  await assert.rejects(leer(solo, url("/zapatos")), (e) => falla("no_existe")(e) || falla("sin_permiso")(e) || falla("sin_sesion")(e));
  assert.equal(peticiones.length, 1, "solo la lectura permitida salió a la red");
});

test("la entrada se valida: sin enlace, con campos de más o demasiado larga no corre", async () => {
  await assert.rejects(correr(ana, "nucleo.leer_enlace", { area }), falla("invalido"));
  await assert.rejects(correr(ana, "nucleo.leer_enlace", { area, enlace: url("/zapatos"), guardar: true }), falla("invalido"));
  await assert.rejects(correr(ana, "nucleo.leer_enlace", { area, enlace: `${url("/")}${"a".repeat(2100)}` }), falla("invalido"));
});

test("una página de verificación o de bloqueo no se propone como producto, aunque la tienda la sirva con 200", async () => {
  rutas = {
    "/walmart": html(`<html><head><title>Robot or human?</title></head><body><h1>Robot or human?</h1><p>Activate and hold the button to confirm that you're human.</p></body></html>`),
    "/mercado": html(`<html><head><title>Mercado Libre</title></head><body><script>window.x = 1</script><h1>Verifica que eres humano</h1><p>Completa el captcha para continuar.</p></body></html>`),
    "/denegado": html(`<html><head><title>Access Denied</title></head><body>Reference #18.4f35</body></html>`),
    "/js": html(`<html><head><title>Mercado Libre</title></head><body><noscript>Activa JavaScript</noscript><p>Activa javascript para continuar</p></body></html>`),
    "/pausa": html(`<html><head><title>Pardon Our Interruption</title></head><body>Por favor espera.</body></html>`),
  };
  for (const ruta of ["/walmart", "/mercado", "/denegado", "/js", "/pausa"]) {
    const r = await leer(ana, url(ruta));
    assert.equal(r.bloqueado, true, ruta);
    assert.deepEqual([r.propuesta.titulo, r.propuesta.imagen, r.propuesta.precio], [null, null, undefined], ruta);
    assert.match(r.motivo, /Escribe el nombre y el precio a mano/, ruta);
  }
  // una página de producto que solo trae un aviso de script en su `noscript` sigue siendo de producto
  rutas = { "/con-aviso": html(PAGINA.replace("</head>", "</head><body><noscript>Activa JavaScript</noscript></body>")) };
  const normal = await leer(ana, url("/con-aviso"));
  assert.equal(normal.bloqueado, false);
  assert.equal(normal.motivo, undefined);
  assert.equal(normal.propuesta.titulo, "Zapatos rojos");
});

test("avisa si el área ya tiene el enlace guardado, aunque cambien el rastreo, el fragmento o la barra final", async () => {
  const pagina = html(PAGINA);
  rutas = { "/zapatos": pagina, "/zapatos?utm_source=otro&utm_content=2": pagina, "/zapatos?talla=40": pagina, "/zapatos?utm_source=otro": pagina, "/otro": pagina };
  const coleccion = (await correr(ana, "nucleo.crear_coleccion", { area, clave: "deseos_prueba", nombre: "Deseos de prueba", campos: { cosa: { tipo: "texto", requerido: true }, enlace: { tipo: "texto" } }, motivo: "prueba" })).coleccion;
  const guardado = await correr(ana, "nucleo.crear_registro", { coleccion, datos: { cosa: "Zapatos rojos", enlace: `${url("/zapatos/")}?utm_source=mail&utm_campaign=otoño#precio` }, motivo: "prueba" });
  const primera = await leer(ana, url("/zapatos?utm_source=otro&utm_content=2"));
  assert.deepEqual(primera.ya_guardado, { id: guardado.registro, nombre: "Zapatos rojos" });
  assert.equal(primera.bloqueado, false);
  // otra ruta o un parámetro que no es de rastreo no es el mismo enlace
  assert.equal((await leer(ana, url("/zapatos?talla=40"))).ya_guardado, undefined);
  assert.equal((await leer(ana, url("/otro"))).ya_guardado, undefined);
  // un registro archivado ya no cuenta como guardado
  await correr(ana, "nucleo.archivar_registro", { coleccion, registro: guardado.registro, version: guardado.version, motivo: "prueba" });
  assert.equal((await leer(ana, url("/zapatos?utm_source=otro"))).ya_guardado, undefined);
});

