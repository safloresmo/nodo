import assert from "node:assert/strict";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { deflateSync, crc32 } from "node:zlib";
import { after, before, test } from "node:test";
import { buscarLogo, descargar, iconosDeHtml, type OpcionesDeRed } from "../src/logos.ts";

// El «sitio» de las pruebas vive en 127.0.0.1; los nombres falsos se resuelven hacia él, o hacia una dirección
// interna cuando se quiere comprobar que no se conecta.
const DIRECCION: Record<string, string> = { "sitio.ejemplo.com": "127.0.0.1", "cdn.ejemplo.com": "127.0.0.1", "img.logo.dev": "127.0.0.1" };
let servidor: Server;
let puerto = 0;
let peticiones: { url: string; cabeceras: IncomingMessage["headers"] }[] = [];
let rutas: Record<string, (res: ServerResponse) => void> = {};

const be32 = (n: number) => Buffer.from([(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255]);
const trozo = (t: string, d: Buffer) => Buffer.concat([be32(d.length), Buffer.from(t), d, be32(crc32(Buffer.concat([Buffer.from(t), d])))]);
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), trozo("IHDR", Buffer.concat([be32(2), be32(2), Buffer.from([8, 6, 0, 0, 0])])), trozo("tEXt", Buffer.from("Author\0yo")), trozo("IDAT", deflateSync(Buffer.alloc(18))), trozo("IEND", Buffer.alloc(0))]);

const enviar = (tipo: string, cuerpo: Buffer | string, estado = 200) => (res: ServerResponse) => {
  res.writeHead(estado, { "content-type": tipo });
  res.end(cuerpo);
};
const redirigir = (a: string) => (res: ServerResponse) => {
  res.writeHead(302, { location: a });
  res.end();
};

const red = (extra: Partial<OpcionesDeRed> = {}): OpcionesDeRed => ({
  esquemas: ["http"],
  puertos: [puerto],
  direccionesPermitidas: ["127.0.0.1"],
  resolver: async (host) => (DIRECCION[host] ? [{ address: DIRECCION[host], family: 4 }] : []),
  tiempoMs: 1500,
  ...extra,
});
const url = (host: string, ruta = "/") => `http://${host}:${puerto}${ruta}`;
const falla = (mensaje: RegExp) => (e: unknown) => e instanceof Error && mensaje.test(e.message);

before(async () => {
  servidor = createServer((req, res) => {
    peticiones.push({ url: req.url ?? "", cabeceras: req.headers });
    (rutas[req.url ?? ""] ?? enviar("text/plain", "no hay", 404))(res);
  });
  await new Promise<void>((r) => servidor.listen(0, "127.0.0.1", r));
  puerto = (servidor.address() as AddressInfo).port;
});
after(() => new Promise((r) => servidor.close(() => r(undefined))));

test("protecciones: por omisión solo https y puerto 443", async () => {
  await assert.rejects(descargar("http://sitio.ejemplo.com/"), falla(/https/));
  await assert.rejects(descargar("https://sitio.ejemplo.com:8443/"), falla(/puerto/));
  await assert.rejects(descargar("ftp://sitio.ejemplo.com/"), falla(/https/));
  await assert.rejects(descargar("https://usuario:clave@sitio.ejemplo.com/"), falla(/usuario/));
});

test("protecciones: ni direcciones, ni localhost, ni nombres de red interna", async () => {
  for (const direccion of ["https://127.0.0.1/", "https://169.254.169.254/latest/meta-data/", "https://[::1]/", "https://10.0.0.5/", "https://2130706433/", "https://0x7f.1/", "https://localhost/", "https://servidor.internal/", "https://impresora.local/", "https://metadata/"]) {
    await assert.rejects(descargar(direccion), falla(/servidor público|https|puerto/), direccion);
  }
});

test("protecciones: un nombre público que apunta a una dirección interna no conecta", async () => {
  const internas = ["127.0.0.1", "10.1.2.3", "172.16.0.9", "192.168.1.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "::1", "fe80::1", "fd00::1", "::ffff:127.0.0.1", "::ffff:169.254.169.254"];
  for (const address of internas) {
    // sin la excepción de las pruebas: la dirección es de verdad bloqueada
    const opciones: OpcionesDeRed = { esquemas: ["http"], puertos: [puerto], resolver: async () => [{ address, family: address.includes(":") ? 6 : 4 }], tiempoMs: 1500 };
    await assert.rejects(descargar(url("sitio.ejemplo.com"), opciones), falla(/interna/), address);
  }
  // basta con que una de las respuestas sea interna
  await assert.rejects(descargar(url("sitio.ejemplo.com"), { esquemas: ["http"], puertos: [puerto], resolver: async () => [{ address: "93.184.216.34", family: 4 }, { address: "127.0.0.1", family: 4 }] }), falla(/interna/));
  assert.equal(peticiones.length, 0, "no llegó nada al servidor");
});

test("protecciones: una redirección se revisa entera, también cuando cambia de servidor", async () => {
  peticiones = [];
  rutas = {
    "/a": redirigir("http://metadatos.internal/latest"),
    "/b": redirigir("http://127.0.0.1/"),
    "/c": redirigir(`http://cdn.ejemplo.com:${puerto}/fin`),
    "/fin": enviar("text/plain", "llegué"),
    "/d": redirigir("/d"),
    "/e": redirigir("ftp://sitio.ejemplo.com/"),
    "/f": redirigir("//169.254.169.254/x"),
  };
  await assert.rejects(descargar(url("sitio.ejemplo.com", "/a"), red()), falla(/servidor público|puerto/));
  await assert.rejects(descargar(url("sitio.ejemplo.com", "/b"), red()), falla(/servidor público|puerto/));
  await assert.rejects(descargar(url("sitio.ejemplo.com", "/e"), red()), falla(/https/));
  await assert.rejects(descargar(url("sitio.ejemplo.com", "/f"), red()), falla(/servidor público|puerto/));
  await assert.rejects(descargar(url("sitio.ejemplo.com", "/d"), red()), falla(/redirecciones/));
  // un CDN legítimo en otro nombre sí se sigue
  const r = await descargar(url("sitio.ejemplo.com", "/c"), red());
  assert.equal(new TextDecoder().decode(r.cuerpo), "llegué");
  assert.equal(r.url.hostname, "cdn.ejemplo.com");
  // y la que sale a una interna tras resolverse (un nombre que apunta adentro) tampoco
  rutas["/g"] = redirigir(`http://cdn.ejemplo.com:${puerto}/fin`);
  const interno = red({ direccionesPermitidas: [] });
  await assert.rejects(descargar(url("sitio.ejemplo.com", "/g"), interno), falla(/interna/));
});

test("protecciones: tamaño y tiempo", async () => {
  rutas = {
    "/grande": enviar("image/png", Buffer.alloc(400_000)),
    "/colgado": () => {},
    "/goteo": (res) => {
      res.writeHead(200, { "content-type": "image/png" });
      const t = setInterval(() => res.write("x"), 100);
      res.on("close", () => clearInterval(t));
    },
  };
  await assert.rejects(descargar(url("sitio.ejemplo.com", "/grande"), red()), falla(/grande/));
  await assert.rejects(descargar(url("sitio.ejemplo.com", "/colgado"), red({ tiempoMs: 300 })), falla(/tiempo/));
  // el que va soltando poco a poco no se queda esperando para siempre: el plazo es del total
  await assert.rejects(descargar(url("sitio.ejemplo.com", "/goteo"), red({ tiempoMs: 400 })), falla(/tiempo/));
  // de una página basta el principio
  rutas["/pagina"] = enviar("text/html", "<html>" + "a".repeat(300_000));
  const parcial = await descargar(url("sitio.ejemplo.com", "/pagina"), red(), { maxBytes: 1000, parcial: true });
  assert.equal(parcial.cuerpo.length, 1000);
});

test("lo que sale no lleva cookies ni referencia ni nada de quien lo pidió", async () => {
  peticiones = [];
  rutas = { "/": enviar("text/plain", "ok") };
  await descargar(url("sitio.ejemplo.com"), red());
  const h = peticiones[0]!.cabeceras;
  for (const prohibida of ["cookie", "authorization", "referer", "origin", "x-forwarded-for", "forwarded"]) assert.equal(h[prohibida], undefined, prohibida);
  assert.match(String(h["user-agent"]), /^Nodo\//);
  assert.equal(h["accept-encoding"], "identity");
});

// ---------------------------------------------------------------- dónde está el icono

test("iconosDeHtml ordena: apple-touch-icon, svg, el más grande; añade los lugares de siempre y descarta lo que no es https", () => {
  const base = new URL("https://sitio.ejemplo.com/inicio/");
  const html = `<head>
    <link rel="icon" href="/chico.png" sizes="16x16">
    <link rel="icon" href="/grande.png" sizes="192x192">
    <link rel="shortcut icon" href="/f.ico">
    <link rel="apple-touch-icon" sizes="180x180" href="/touch.png">
    <link rel="icon" type="image/svg+xml" href="/marca.svg">
    <link rel="mask-icon" href="/mask.svg">
    <link rel="icon" href="http://inseguro.ejemplo.com/x.png">
    <link rel="icon" href="javascript:alert(1)">
    <link rel='icon' href='relativo.png'>
    <link rel="stylesheet" href="/estilo.css">
  </head>`;
  const lista = iconosDeHtml(html, base).map((u) => u.href);
  assert.deepEqual(lista.slice(0, 3), ["https://sitio.ejemplo.com/touch.png", "https://sitio.ejemplo.com/marca.svg", "https://sitio.ejemplo.com/grande.png"]);
  assert.ok(lista.length <= 12);
  assert.ok(!lista.some((u) => /mask|inseguro|javascript|estilo/.test(u)));
  assert.deepEqual(iconosDeHtml("", base).map((u) => u.pathname), ["/apple-touch-icon.png", "/favicon.ico"]);
});

// ---------------------------------------------------------------- la búsqueda entera

const opciones = (extra = {}) => ({ red: red(), sitio: (s: string) => url(s), ...extra });

test("busca en el sitio, toma el mejor icono que de verdad sea una imagen y lo deja saneado", async () => {
  rutas = {
    "/": enviar("text/html", '<link rel="apple-touch-icon" href="/falso.png"><link rel="icon" href="/marca.svg"><link rel="icon" sizes="32x32" href="/real.png">'),
    "/falso.png": enviar("image/png", "<html><script>alert(1)</script></html>"),
    "/marca.svg": enviar("image/svg+xml", '<svg viewBox="0 0 8 8" onload="x()"><script>alert(1)</script><path d="M0 0h8v8z"/></svg>'),
    "/real.png": enviar("image/png", PNG),
  };
  const { hallazgo, transitorio } = await buscarLogo("sitio.ejemplo.com", opciones());
  assert.equal(transitorio, false);
  assert.equal(hallazgo?.fuente, "sitio");
  // el SVG viene antes que el PNG: el falso se descartó por sus bytes y el svg salió sin lo activo
  assert.equal(hallazgo?.imagen.tipo, "image/svg+xml");
  const texto = new TextDecoder().decode(hallazgo!.imagen.bytes);
  assert.doesNotMatch(texto, /script|onload|alert/);
});

test("si el sitio no declara un icono utilizable, prueba los iconos habituales hasta hallar una imagen", async () => {
  rutas = {
    "/": enviar("text/html", "<html><head></head></html>"),
    "/apple-touch-icon.png": enviar("text/html", "página de error"),
    "/favicon.ico": enviar("image/png", PNG),
  };
  const { hallazgo, transitorio } = await buscarLogo("sitio.ejemplo.com", opciones());
  assert.equal(transitorio, false);
  assert.equal(hallazgo?.imagen.tipo, "image/png");
  assert.ok(peticiones.some((p) => p.url === "/apple-touch-icon.png"));
  assert.ok(peticiones.some((p) => p.url === "/favicon.ico"));
});

test("un icono cuyo contenido no es lo que dice (HTML con tipo image/png, GIF, texto) no se guarda", async () => {
  rutas = {
    "/": enviar("text/html", '<link rel="icon" href="/a.png"><link rel="icon" href="/b.png">'),
    "/a.png": enviar("image/png", "<html>hola</html>"),
    "/b.png": enviar("image/png", Buffer.from("GIF89a\u0001\u0000\u0001\u0000")),
    "/apple-touch-icon.png": enviar("text/html", "no", 404),
    "/favicon.ico": enviar("image/x-icon", "no", 404),
  };
  const r = await buscarLogo("sitio.ejemplo.com", opciones());
  assert.equal(r.hallazgo, null);
  assert.equal(r.transitorio, false);
});

test("la imagen guardada no trae los metadatos del original", async () => {
  rutas = { "/": enviar("text/html", '<link rel="icon" href="/i.png">'), "/i.png": enviar("image/png", PNG) };
  const { hallazgo } = await buscarLogo("sitio.ejemplo.com", opciones());
  assert.equal(hallazgo?.imagen.tipo, "image/png");
  assert.ok(!Buffer.from(hallazgo!.imagen.bytes).includes("tEXt"));
});

test("sin respuesta de la red es transitorio (se reintenta); con respuesta y sin icono, no", async () => {
  const caido = await buscarLogo("sitio.ejemplo.com", { red: red({ tiempoMs: 300 }), sitio: () => `http://sitio.ejemplo.com:${puerto + 1}/` });
  assert.equal(caido.hallazgo, null);
  assert.equal(caido.transitorio, true);
  const desconocido = await buscarLogo("no-existe.ejemplo.com", opciones());
  assert.equal(desconocido.transitorio, true);
  rutas = { "/": enviar("text/html", "<html></html>") };
  assert.equal((await buscarLogo("sitio.ejemplo.com", opciones())).transitorio, false);
});

test("con clave de logo.dev se prueba primero ese servicio y la clave nunca va a otro lado", async () => {
  peticiones = [];
  rutas = {
    "/sitio.ejemplo.com?token=pk_prueba&size=128&format=png&fallback=404": enviar("image/png", PNG),
    "/": enviar("text/html", '<link rel="icon" href="/otro.png">'),
  };
  const r = await buscarLogo("sitio.ejemplo.com", { ...opciones(), token: "pk_prueba", servicio: `http://img.logo.dev:${puerto}` });
  assert.equal(r.hallazgo?.fuente, "servicio");
  assert.equal(peticiones.length, 1);
  // si el servicio no lo tiene, se sigue con el sitio y la clave no viaja a él
  peticiones = [];
  rutas = { "/": enviar("text/html", '<link rel="icon" href="/i.png">'), "/i.png": enviar("image/png", PNG) };
  const sinServicio = await buscarLogo("sitio.ejemplo.com", { ...opciones(), token: "pk_prueba", servicio: `http://img.logo.dev:${puerto}` });
  assert.equal(sinServicio.hallazgo?.fuente, "sitio");
  assert.ok(peticiones.filter((p) => !p.url.includes("pk_prueba")).length >= 2);
  assert.ok(peticiones.filter((p) => p.url.includes("pk_prueba")).length === 1);
  assert.ok(peticiones.every((p) => !p.url.includes("pk_prueba") || p.url.startsWith("/sitio.ejemplo.com")));
});

test("un servidor lento no alarga la búsqueda más allá de su plazo total, y se reintenta", async () => {
  // cada respuesta tarda 700 ms: sin plazo total la búsqueda (la página y sus dos iconos) pasaría de 2 s
  const lenta = (res: ServerResponse) => void setTimeout(() => enviar("text/html", "<html></html>", 404)(res), 700);
  rutas = new Proxy({} as typeof rutas, { get: () => lenta });
  const antes = Date.now();
  const r = await buscarLogo("sitio.ejemplo.com", { ...opciones(), plazoMs: 900 });
  const ms = Date.now() - antes;
  assert.ok(ms < 1800, `tardó ${ms} ms`);
  assert.equal(r.hallazgo, null);
  assert.equal(r.transitorio, true, "sin plazo no se sabe si había: se reintenta");
});
