import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, test } from "node:test";
import { DomainError } from "@nodo/core";
import { z } from "zod";
import { type ConnectorDef, ErrorDeRed, type OpcionesRed, defineConnector, dominioPermitido, ejecutarOperacion, esDireccionBloqueada, esNombreExterno, llamarServicio, rutaSegura, taparSecreto } from "../src/index.ts";

// Servicio externo falso en 127.0.0.1. Los nombres falsos se resuelven con un resolvedor de prueba, y solo esa
// dirección se trata como pública: todo lo demás pasa por las mismas protecciones que en producción.
let servidor: http.Server;
let puerto = 0;
const vistas: { metodo: string; url: string; cabeceras: http.IncomingHttpHeaders; cuerpo: string }[] = [];
let comportamiento: (req: http.IncomingMessage, res: http.ServerResponse) => void = () => {};

before(async () => {
  servidor = http.createServer((req, res) => {
    let cuerpo = "";
    req.on("data", (t) => (cuerpo += t));
    req.on("end", () => {
      vistas.push({ metodo: req.method!, url: req.url!, cabeceras: req.headers, cuerpo });
      comportamiento(req, res);
    });
  });
  await new Promise<void>((r) => servidor.listen(0, "127.0.0.1", r));
  puerto = (servidor.address() as AddressInfo).port;
});
after(() => new Promise<void>((r) => servidor.close(() => r())));

const HOST = "api.falsa.test";
const responder = (estado: number, cuerpo: unknown, tipo = "application/json") => (_: http.IncomingMessage, res: http.ServerResponse) => {
  res.writeHead(estado, { "content-type": tipo });
  res.end(typeof cuerpo === "string" ? cuerpo : JSON.stringify(cuerpo));
};
const red = (extra: Partial<OpcionesRed> = {}): OpcionesRed => ({ esquemas: ["http"], puertos: [puerto], direccionesPermitidas: ["127.0.0.1"], resolver: async () => [{ address: "127.0.0.1", family: 4 }], ...extra });
const url = (ruta = "/", host = HOST) => new URL(`http://${host}:${puerto}${ruta}`);
const peticion = (ruta = "/", extra: Record<string, unknown> = {}) => ({ metodo: "GET", url: url(ruta), cabeceras: { accept: "application/json" }, autenticar: (u: URL) => u, dominios: [HOST], ...extra });
const bloqueada = (codigo: string) => (e: unknown) => e instanceof ErrorDeRed && e.codigo === codigo;

test("las direcciones internas se reconocen: privadas, loopback, enlace local, metadatos de nube, mapeadas y reservadas", () => {
  for (const ip of ["127.0.0.1", "127.8.8.8", "10.0.0.1", "172.16.5.5", "172.31.255.255", "192.168.1.1", "169.254.169.254", "100.100.100.200", "0.0.0.0", "224.0.0.1", "255.255.255.255", "::1", "::", "fe80::1", "fc00::1", "fd00:ec2::254", "::ffff:127.0.0.1", "::ffff:10.0.0.1", "64:ff9b::7f00:1", "2002:7f00:1::1", "no-es-una-ip", "fe80::1%eth0"]) {
    assert.equal(esDireccionBloqueada(ip), true, ip);
  }
  for (const ip of ["8.8.8.8", "1.1.1.1", "93.184.216.34", "172.32.0.1", "2606:4700:4700::1111", "2001:4860:4860::8888"]) assert.equal(esDireccionBloqueada(ip), false, ip);
});

test("solo nombres de servidores públicos: ni direcciones en ningún formato, ni localhost, ni nombres de red interna", () => {
  for (const host of ["api.ejemplo.com", "a.b.c.example.org", "xn--espaol-zwa.es"]) assert.equal(esNombreExterno(host), true, host);
  for (const host of ["localhost", "127.0.0.1", "10.0.0.1", "[::1]", "::1", "2130706433", "0x7f.0.0.1", "intranet", "mi.servidor.local", "metadata.google.internal", "x.localhost", "con espacio.com", "-malo.com", ""]) assert.equal(esNombreExterno(host), false, host);
  // una URL con la dirección en otro formato se normaliza antes de llegar aquí
  assert.equal(esNombreExterno(new URL("http://2130706433/").hostname), false);
  assert.equal(esNombreExterno(new URL("http://0x7f.1/").hostname), false);
});

test("los dominios permitidos son nombres exactos o *.dominio", () => {
  assert.equal(dominioPermitido("api.ejemplo.com", ["api.ejemplo.com"]), true);
  assert.equal(dominioPermitido("otro.ejemplo.com", ["api.ejemplo.com"]), false);
  assert.equal(dominioPermitido("a.ejemplo.com", ["*.ejemplo.com"]), true);
  assert.equal(dominioPermitido("ejemplo.com", ["*.ejemplo.com"]), false);
  assert.equal(dominioPermitido("api.ejemplo.com.malo.com", ["api.ejemplo.com"]), false);
});

test("una ruta no puede cambiar de servidor, subir de carpeta ni traer consulta", () => {
  for (const ok of ["/", "/v1/cosas/12", "/a-b_c.json"]) assert.equal(rutaSegura(ok), true, ok);
  for (const mala of ["", "v1", "//otro.com/x", "/../x", "/a/../b", "/a/./b", "/%2e%2e/x", "/.%2e/x", "/%2e./x", "/a/.%2E", "/a?x=1", "/a#x", "/a\\b", "/con espacio", "/a\nb"]) assert.equal(rutaSegura(mala), false, JSON.stringify(mala));
});

test("una llamada normal llega al servicio falso con solo las cabeceras que pone Nodo", async () => {
  comportamiento = responder(200, { hola: "mundo" });
  vistas.length = 0;
  const r = await llamarServicio(peticion("/v1/cosas?x=1", { cabeceras: { accept: "application/json", "x-api-key": "k" } }), red());
  assert.equal(r.estado, 200);
  assert.deepEqual(JSON.parse(r.cuerpo), { hola: "mundo" });
  assert.equal(vistas[0]!.url, "/v1/cosas?x=1");
  assert.equal(vistas[0]!.cabeceras["x-api-key"], "k");
  assert.equal(vistas[0]!.cabeceras.cookie, undefined);
  assert.equal(vistas[0]!.cabeceras.authorization, undefined);
});

test("sin red de pruebas, solo https y solo el puerto 443", async () => {
  await assert.rejects(llamarServicio(peticion(), { resolver: red().resolver }), bloqueada("bloqueada"));
  await assert.rejects(llamarServicio(peticion(), red({ puertos: [443] })), bloqueada("bloqueada"));
  await assert.rejects(llamarServicio({ ...peticion(), url: new URL("https://usuario:clave@api.falsa.test/") }, red({ esquemas: ["https"] })), /usuario ni contraseña/);
});

test("un dominio que no es del conector no se llama, aunque se resuelva bien", async () => {
  vistas.length = 0;
  await assert.rejects(llamarServicio({ ...peticion("/", { dominios: ["api.otra.test"] }) }, red()), bloqueada("dominio"));
  assert.equal(vistas.length, 0);
});

test("localhost y las direcciones literales ni se resuelven", async () => {
  for (const host of ["localhost", "127.0.0.1", "169.254.169.254", "10.0.0.5"]) {
    vistas.length = 0;
    await assert.rejects(llamarServicio({ ...peticion("/", { dominios: [host] }), url: url("/", host) }, red({ resolver: async () => assert.fail("no debe resolver") })), bloqueada("bloqueada"), host);
    assert.equal(vistas.length, 0);
  }
});

test("un nombre que apunta a una red interna se rechaza al conectar", async () => {
  for (const address of ["10.0.0.7", "169.254.169.254", "192.168.0.10", "::1", "fd00:ec2::254"]) {
    vistas.length = 0;
    await assert.rejects(llamarServicio(peticion(), red({ resolver: async () => [{ address, family: address.includes(":") ? 6 : 4 }] })), bloqueada("bloqueada"), address);
    assert.equal(vistas.length, 0);
  }
});

test("una respuesta con una dirección pública y otra interna se rechaza entera", async () => {
  await assert.rejects(llamarServicio(peticion(), red({ resolver: async () => [{ address: "93.184.216.34", family: 4 }, { address: "10.0.0.7", family: 4 }] })), bloqueada("bloqueada"));
});

test("revinculación de nombres: si el nombre cambia de dirección entre una conexión y otra, la nueva se vuelve a revisar", async () => {
  // la primera vez es la dirección permitida; la segunda, la de metadatos de nube
  let vez = 0;
  comportamiento = (_, res) => {
    res.writeHead(302, { location: `http://${HOST}:${puerto}/otra` });
    res.end();
  };
  vistas.length = 0;
  await assert.rejects(llamarServicio(peticion(), red({ resolver: async () => [{ address: vez++ === 0 ? "127.0.0.1" : "169.254.169.254", family: 4 }] })), bloqueada("bloqueada"));
  assert.equal(vistas.length, 1, "la segunda conexión nunca se hizo");
});

test("redirecciones: al mismo servidor se siguen (con un tope); a otro dominio, a otro esquema o a una dirección interna, no", async () => {
  vistas.length = 0;
  comportamiento = (req, res) => {
    if (req.url === "/viejo") {
      res.writeHead(301, { location: "/nuevo" });
      return res.end();
    }
    responder(200, { ruta: req.url })(req, res);
  };
  assert.deepEqual(JSON.parse((await llamarServicio(peticion("/viejo"), red())).cuerpo), { ruta: "/nuevo" });

  for (const destino of ["http://otro.falsa.test/x", `http://${HOST}:${puerto + 1}/x`, "https://api.falsa.test/x", "http://169.254.169.254/latest/meta-data", "http://127.0.0.1/x", "//otro.falsa.test/x"]) {
    comportamiento = (_, res) => {
      res.writeHead(302, { location: destino });
      res.end();
    };
    vistas.length = 0;
    await assert.rejects(llamarServicio(peticion(), red()), bloqueada("redireccion"), destino);
    assert.equal(vistas.length, 1, `no se fue a ${destino}`);
  }

  comportamiento = (_, res) => {
    res.writeHead(302, { location: "/otra-vez" });
    res.end();
  };
  await assert.rejects(llamarServicio(peticion(), red()), /demasiadas redirecciones/);
  // una petición que cambia datos no se repite por una redirección
  await assert.rejects(llamarServicio(peticion("/", { metodo: "POST", cuerpo: "{}" }), red()), bloqueada("redireccion"));
});

test("la llave de la consulta se vuelve a poner en cada salto y nunca viaja a otro servidor", async () => {
  vistas.length = 0;
  comportamiento = (req, res) => {
    if (req.url?.startsWith("/a")) {
      res.writeHead(302, { location: "/b" });
      return res.end();
    }
    responder(200, {})(req, res);
  };
  await llamarServicio(peticion("/a", { autenticar: (u: URL) => (u.searchParams.set("appid", "SECRETO-123"), u) }), red());
  assert.deepEqual(vistas.map((v) => v.url), ["/a?appid=SECRETO-123", "/b?appid=SECRETO-123"]);
});

test("el tiempo de espera y el tamaño máximo cortan la llamada", async () => {
  comportamiento = () => {};
  await assert.rejects(llamarServicio(peticion(), red({ tiempoMs: 150 })), bloqueada("tiempo"));
  comportamiento = (_, res) => {
    res.writeHead(200, { "content-type": "application/json" });
    res.end("x".repeat(5000));
  };
  await assert.rejects(llamarServicio(peticion(), red({ maxBytes: 1000 })), bloqueada("grande"));
  // sin content-length, por trozos
  comportamiento = (_, res) => {
    res.writeHead(200, { "content-type": "text/plain", "transfer-encoding": "chunked" });
    for (let i = 0; i < 20; i++) res.write("y".repeat(200));
    res.end();
  };
  await assert.rejects(llamarServicio(peticion(), red({ maxBytes: 1000 })), bloqueada("grande"));
});

// ---------------------------------------------------------------- operaciones

const def = (extra: Partial<ConnectorDef> = {}): ConnectorDef =>
  defineConnector({
    id: "falso",
    nombre: "Falso",
    descripcion: "Servicio de prueba",
    autorizacion: "llave",
    credencial: { tipo: "cabecera", nombre: "X-Api-Key" },
    base: () => `http://${HOST}:${puerto}`,
    dominios: [HOST],
    operaciones: {
      ver: { descripcion: "Ver", efecto: "lee", metodo: "GET", ruta: "/v1/cosas/{id}", entrada: z.strictObject({ id: z.string(), lang: z.string().optional() }), respuesta: z.looseObject({ nombre: z.string() }) },
      crear: { descripcion: "Crear", efecto: "escribe", metodo: "POST", ruta: "/v1/cosas", entrada: z.strictObject({ nombre: z.string(), nota: z.string().optional() }), respuesta: z.looseObject({ id: z.string() }) },
      libre: { descripcion: "Libre", efecto: "lee", metodo: "GET", ruta: "(libre)", entrada: z.strictObject({ ruta: z.string() }), respuesta: z.unknown(), construir: (e) => ({ ruta: e.ruta as string }) },
    },
    ...extra,
  });

test("una operación arma ruta, consulta y cuerpo, pone la llave y valida la respuesta sin rechazarla", async () => {
  vistas.length = 0;
  comportamiento = responder(200, { nombre: "una cosa" });
  const ver = await ejecutarOperacion(def(), "ver", { id: "a b/c", lang: "es" }, {}, "LLAVE-DE-PRUEBA", red());
  assert.deepEqual([ver.ok, ver.estado, ver.conforme, ver.error], [true, 200, true, null]);
  assert.deepEqual(ver.contenido, { nombre: "una cosa" });
  assert.equal(vistas[0]!.url, "/v1/cosas/a%20b%2Fc?lang=es");
  assert.equal(vistas[0]!.cabeceras["x-api-key"], "LLAVE-DE-PRUEBA");

  comportamiento = responder(201, { id: "9" });
  const crear = await ejecutarOperacion(def(), "crear", { nombre: "x", nota: "y" }, {}, "LLAVE-DE-PRUEBA", red());
  assert.equal(crear.ok, true);
  assert.equal(vistas.at(-1)!.metodo, "POST");
  assert.deepEqual(JSON.parse(vistas.at(-1)!.cuerpo), { nombre: "x", nota: "y" });
  assert.equal(vistas.at(-1)!.cabeceras["content-type"], "application/json");

  comportamiento = responder(200, { otra: "forma" });
  const distinta = await ejecutarOperacion(def(), "ver", { id: "1" }, {}, "LLAVE-DE-PRUEBA", red());
  assert.deepEqual([distinta.ok, distinta.conforme], [true, false]);
});

test("la llave puede ir en la consulta, con autorización básica o con prefijo", async () => {
  comportamiento = responder(200, { nombre: "n" });
  vistas.length = 0;
  await ejecutarOperacion(def({ credencial: { tipo: "consulta", nombre: "appid" } }), "ver", { id: "1" }, {}, "LLAVE-DE-PRUEBA", red());
  await ejecutarOperacion(def({ credencial: { tipo: "basica" } }), "ver", { id: "1" }, {}, "usuario:clave", red());
  await ejecutarOperacion(def({ credencial: { tipo: "cabecera", nombre: "Authorization", prefijo: "Bearer " } }), "ver", { id: "1" }, {}, "LLAVE-DE-PRUEBA", red());
  assert.equal(vistas[0]!.url, "/v1/cosas/1?appid=LLAVE-DE-PRUEBA");
  assert.equal(vistas[1]!.cabeceras.authorization, `Basic ${Buffer.from("usuario:clave").toString("base64")}`);
  assert.equal(vistas[2]!.cabeceras.authorization, "Bearer LLAVE-DE-PRUEBA");
});

test("un parámetro malo, una operación que no existe o una ruta que escapa se rechazan sin llamar", async () => {
  vistas.length = 0;
  const llamar = (op: string, entrada: unknown) => ejecutarOperacion(def(), op, entrada, {}, "LLAVE-DE-PRUEBA", red());
  const invalido = (e: unknown) => e instanceof DomainError && e.code === "invalido";
  await assert.rejects(llamar("ver", {}), invalido);
  await assert.rejects(llamar("ver", { id: "1", de_mas: 1 }), invalido);
  await assert.rejects(llamar("ver", { id: ".." }), invalido);
  await assert.rejects(llamar("ver", { id: "" }), invalido);
  await assert.rejects(llamar("libre", { ruta: "//otro.falsa.test/x" }), invalido);
  await assert.rejects(llamar("libre", { ruta: "/../../x" }), invalido);
  await assert.rejects(llamar("libre", { ruta: "x" }), invalido);
  await assert.rejects(llamar("borrar", {}), (e: unknown) => e instanceof DomainError && e.code === "no_existe");
  assert.equal(vistas.length, 0);
  // los caracteres de control en la llave no pasan a una cabecera
  await assert.rejects(ejecutarOperacion(def(), "ver", { id: "1" }, {}, "llave\r\nX-Otra: 1", red()), invalido);
  assert.equal(vistas.length, 0);
});

test("lo que contesta el servicio vuelve sin la llave aunque la repita, y los fallos se explican sin datos", async () => {
  const llave = "LLAVE-DE-PRUEBA/con+simbolos=";
  comportamiento = responder(200, { nombre: `eco ${llave}`, url: encodeURIComponent(llave), b64: Buffer.from(llave).toString("base64") });
  const eco = await ejecutarOperacion(def(), "ver", { id: "1" }, {}, llave, red());
  assert.ok(!JSON.stringify(eco).includes(llave) && !JSON.stringify(eco).includes(encodeURIComponent(llave)) && !JSON.stringify(eco).includes(Buffer.from(llave).toString("base64")));
  assert.match(JSON.stringify(eco.contenido), /\[oculto\]/);
  assert.equal(taparSecreto("abc", "ab"), "abc", "una llave de menos de 4 caracteres no se busca");

  comportamiento = responder(401, { error: "llave inválida" });
  const mala = await ejecutarOperacion(def(), "ver", { id: "1" }, {}, llave, red());
  assert.deepEqual([mala.ok, mala.estado, mala.error], [false, 401, "http 401"]);

  comportamiento = responder(200, "\x89PNG", "image/png");
  const binario = await ejecutarOperacion(def(), "ver", { id: "1" }, {}, llave, red());
  assert.deepEqual([binario.ok, binario.error], [false, "tipo de contenido no admitido"]);

  const bloqueado = await ejecutarOperacion(def(), "ver", { id: "1" }, {}, llave, red({ resolver: async () => [{ address: "10.0.0.7", family: 4 }] }));
  assert.equal(bloqueado.ok, false);
  assert.match(bloqueado.error!, /^bloqueada: /);
  assert.ok(!bloqueado.error!.includes(HOST) && !bloqueado.error!.includes(llave), "el error no lleva la dirección");

  const caido = await ejecutarOperacion(def(), "ver", { id: "1" }, {}, llave, red({ resolver: async () => { throw Object.assign(new Error(`getaddrinfo ENOTFOUND ${HOST}`), { code: "ENOTFOUND" }); } }));
  assert.equal(caido.error, "red: ENOTFOUND");
});

test("un conector sin credencial no se llama", async () => {
  await assert.rejects(ejecutarOperacion(def({ credencial: undefined }), "ver", { id: "1" }, {}, "LLAVE-DE-PRUEBA", red()), (e: unknown) => e instanceof DomainError && e.code === "no_disponible");
});
