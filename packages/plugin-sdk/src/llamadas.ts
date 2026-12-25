import dns from "node:dns";
import http from "node:http";
import https from "node:https";
import { BlockList, isIP } from "node:net";
import { DomainError } from "@nodo/core";
import { type Ajustes, type ConnectorDef, type Credencial, type OperacionDef, valor } from "./conectores.ts";
import { mensajeDeEntrada } from "./mensajes.ts";
import { type CredencialOAuth1, firmarPeticion } from "./oauth1.ts";

// La única salida de Nodo hacia servicios ajenos. Todo lo que una persona o un agente pueda pedir pasa por aquí:
// solo https, solo a los dominios del conector, nunca a redes internas (se comprueba la dirección con la que de
// verdad se conecta, no una resolución previa: así un nombre que cambia de dirección no sirve) y sin seguir
// redirecciones a otro lado. Los errores nunca llevan la dirección completa, que podría traer la llave.

export type CodigoDeRed = "bloqueada" | "dominio" | "tiempo" | "grande" | "red" | "redireccion";

export class ErrorDeRed extends Error {
  codigo: CodigoDeRed;
  constructor(codigo: CodigoDeRed, mensaje: string) {
    super(mensaje);
    this.name = "ErrorDeRed";
    this.codigo = codigo;
  }
}

const bloqueadas = new BlockList();
for (const [red, bits] of [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12],
  ["192.0.0.0", 24], ["192.0.2.0", 24], ["192.88.99.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15],
  ["198.51.100.0", 24], ["203.0.113.0", 24], ["224.0.0.0", 4], ["240.0.0.0", 4],
] as const) bloqueadas.addSubnet(red, bits, "ipv4");
for (const [red, bits] of [
  ["::", 96], ["64:ff9b::", 96], ["64:ff9b:1::", 48], ["100::", 64], ["2001::", 32],
  ["2001:db8::", 32], ["2002::", 16], ["fc00::", 7], ["fe80::", 10], ["fec0::", 10], ["ff00::", 8],
] as const) bloqueadas.addSubnet(red, bits, "ipv6");

/** Loopback, redes privadas, enlace local, metadatos de nube, multicast y reservadas; lo que no es una dirección, también. */
export function esDireccionBloqueada(ip: string): boolean {
  const familia = isIP(ip);
  if (!familia || ip.includes("%")) return true;
  try {
    return bloqueadas.check(ip, familia === 4 ? "ipv4" : "ipv6");
  } catch {
    return true;
  }
}

const SUFIJOS_INTERNOS = [".localhost", ".local", ".internal", ".lan", ".home", ".corp", ".intranet", ".private", ".home.arpa"];
const NOMBRE = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/;

/** Un nombre de servidor público escrito con letras: ni direcciones (en ningún formato), ni `localhost`, ni nombres de red interna. */
export function esNombreExterno(host: string): boolean {
  // sin una última etiqueta con letras no es un nombre (127.1 y 0x7f.0.0.1 son direcciones escritas de otro modo)
  return NOMBRE.test(host) && /\.(?:[a-z][a-z0-9-]*[a-z0-9]|xn--[a-z0-9-]+)$/.test(host) && !isIP(host) && host !== "localhost" && !SUFIJOS_INTERNOS.some((s) => host.endsWith(s));
}

export function dominioPermitido(host: string, dominios: string[]): boolean {
  return dominios.some((d) => (d.startsWith("*.") ? host.endsWith(d.slice(1)) : host === d));
}

/** Una ruta que empieza con `/` y no puede cambiar de servidor, subir de carpeta ni traer consulta o fragmento. */
export function rutaSegura(ruta: string): boolean {
  return /^\/(?!\/)[\x21-\x7e]*$/.test(ruta) && !/[?#\\]/.test(ruta) && !ruta.split("/").some((s) => s === "." || s === ".." || /^(\.|%2e){1,2}$/i.test(s));
}

type Resolver = (host: string) => Promise<{ address: string; family: number }[]>;

export interface OpcionesRed {
  resolver?: Resolver;
  /** Solo para pruebas: nada de producción lo cambia. */
  esquemas?: string[];
  puertos?: number[];
  /** Solo para pruebas: direcciones que no se tratan como internas (el servicio falso vive en 127.0.0.1). */
  direccionesPermitidas?: string[];
  tiempoMs?: number;
  maxBytes?: number;
  maxRedirecciones?: number;
}

const resolverDeSistema: Resolver = async (host) => (await dns.promises.lookup(host, { all: true, verbatim: true })).map((a) => ({ address: a.address, family: a.family }));

const conDefectos = (o: OpcionesRed = {}) => ({
  resolver: o.resolver ?? resolverDeSistema,
  esquemas: o.esquemas ?? ["https"],
  puertos: o.puertos ?? [443],
  permitidas: new Set(o.direccionesPermitidas ?? []),
  tiempoMs: o.tiempoMs ?? 15_000,
  maxBytes: o.maxBytes ?? 1_000_000,
  maxRedirecciones: o.maxRedirecciones ?? 3,
});
type Red = ReturnType<typeof conDefectos>;

function comprobarUrl(url: URL, red: Red, dominios: string[]): void {
  if (!red.esquemas.includes(url.protocol.slice(0, -1))) throw new ErrorDeRed("bloqueada", "solo se admite https");
  if (url.username || url.password) throw new ErrorDeRed("bloqueada", "la dirección no puede llevar usuario ni contraseña");
  const puerto = Number(url.port || (url.protocol === "https:" ? 443 : 80));
  if (!red.puertos.includes(puerto)) throw new ErrorDeRed("bloqueada", "puerto no permitido");
  const host = url.hostname.toLowerCase().replace(/\.$/, "");
  if (!esNombreExterno(host)) throw new ErrorDeRed("bloqueada", "esa dirección no es un servidor público");
  if (!dominioPermitido(host, dominios)) throw new ErrorDeRed("dominio", "ese dominio no está entre los permitidos del servicio");
}

/** El `lookup` de la conexión: se resuelve aquí, se revisan todas las direcciones y se conecta a una de ellas. */
function buscarSeguro(red: Red) {
  return (host: string, opciones: dns.LookupOptions, cb: (...args: unknown[]) => void): void => {
    red.resolver(host).then(
      (direcciones) => {
        if (direcciones.length === 0) return cb(new ErrorDeRed("red", "no se encontró el servidor"));
        if (direcciones.some((d) => !red.permitidas.has(d.address) && esDireccionBloqueada(d.address))) return cb(new ErrorDeRed("bloqueada", "el nombre apunta a una dirección interna"));
        if (opciones.all) cb(null, direcciones);
        else cb(null, direcciones[0]!.address, direcciones[0]!.family);
      },
      (error: unknown) => cb(error),
    );
  };
}

/**
 * Al crear un webhook: la dirección debe ser https a un servidor público y su nombre no puede apuntar a direcciones internas.
 * Son las mismas defensas de cada llamada, que se vuelven a aplicar al enviar con la dirección con la que de verdad se conecta.
 */
export async function validarDestino(direccion: string, opciones?: OpcionesRed): Promise<URL> {
  const red = conDefectos(opciones);
  let url: URL;
  try {
    url = new URL(direccion);
  } catch {
    throw new ErrorDeRed("bloqueada", "la dirección no es válida");
  }
  comprobarUrl(url, red, [url.hostname.toLowerCase().replace(/\.$/, "")]);
  await new Promise<void>((ok, no) => buscarSeguro(red)(url.hostname, { all: true }, (error) => (error ? no(error) : ok())));
  return url;
}

export interface PeticionExterna {
  metodo: string;
  /** Sin la llave: `autenticar` la pone en cada salto. */
  url: URL;
  cuerpo?: string;
  cabeceras: Record<string, string>;
  /** Pone la credencial en la copia que sale (cabecera, consulta o autorización básica). */
  autenticar: (url: URL, cabeceras: Record<string, string>, metodo: string) => URL;
  dominios: string[];
}

export interface RespuestaExterna {
  estado: number;
  tipo: string;
  cuerpo: string;
  bytes: number;
}

function unSalto(url: URL, req: PeticionExterna, red: Red, hasta: number): Promise<{ estado: number; cabeceras: http.IncomingHttpHeaders; cuerpo: Buffer }> {
  return new Promise((resolve, reject) => {
    const cabeceras = { ...req.cabeceras };
    const real = req.autenticar(new URL(url), cabeceras, req.metodo);
    const restante = hasta - Date.now();
    if (restante <= 0) return reject(new ErrorDeRed("tiempo", "el servicio tardó demasiado"));
    const lib = url.protocol === "https:" ? https : http;
    let cerrado = false;
    // lo primero que pasa cierra la llamada: un error, el tope de tamaño, el reloj o el final de la respuesta
    const cerrar = (error: unknown, respuesta?: { estado: number; cabeceras: http.IncomingHttpHeaders; cuerpo: Buffer }): void => {
      if (cerrado) return;
      cerrado = true;
      clearTimeout(reloj);
      if (error) {
        salida.destroy();
        reject(error);
      } else resolve(respuesta!);
    };
    const salida = lib.request(
      { method: req.metodo, hostname: real.hostname, port: real.port || undefined, path: real.pathname + real.search, headers: cabeceras, lookup: buscarSeguro(red) as never, agent: false },
      (res) => {
        if (Number(res.headers["content-length"]) > red.maxBytes) return cerrar(new ErrorDeRed("grande", "la respuesta es demasiado grande"));
        const trozos: Buffer[] = [];
        let total = 0;
        res.on("data", (t: Buffer) => {
          total += t.length;
          if (total > red.maxBytes) return cerrar(new ErrorDeRed("grande", "la respuesta es demasiado grande"));
          trozos.push(t);
        });
        res.on("end", () => cerrar(null, { estado: res.statusCode ?? 0, cabeceras: res.headers, cuerpo: Buffer.concat(trozos) }));
        res.on("error", (e) => cerrar(e));
      },
    );
    const reloj = setTimeout(() => cerrar(new ErrorDeRed("tiempo", "el servicio tardó demasiado")), restante);
    salida.on("error", (e) => cerrar(e));
    if (req.cuerpo !== undefined) salida.write(req.cuerpo);
    salida.end();
  });
}

const REDIRECCIONES = new Set([301, 302, 303, 307, 308]);

/** Hace la llamada con todas las protecciones. Lanza `ErrorDeRed` o el error de conexión del sistema; quien llama los traduce. */
export async function llamarServicio(req: PeticionExterna, opciones?: OpcionesRed): Promise<RespuestaExterna> {
  const red = conDefectos(opciones);
  const hasta = Date.now() + red.tiempoMs;
  let url = req.url;
  for (let salto = 0; ; salto++) {
    comprobarUrl(url, red, req.dominios);
    const r = await unSalto(url, req, red, hasta);
    if (REDIRECCIONES.has(r.estado) && r.cabeceras.location) {
      if (salto >= red.maxRedirecciones) throw new ErrorDeRed("redireccion", "demasiadas redirecciones");
      if (req.metodo !== "GET") throw new ErrorDeRed("redireccion", "el servicio redirigió una petición que cambia datos");
      const siguiente = new URL(r.cabeceras.location, url);
      // solo el mismo servidor: la llave no viaja a ningún otro
      if (siguiente.protocol !== url.protocol || siguiente.hostname !== url.hostname || siguiente.port !== url.port) throw new ErrorDeRed("redireccion", "el servicio redirigió a otro dominio");
      url = siguiente;
      continue;
    }
    return { estado: r.estado, tipo: String(r.cabeceras["content-type"] ?? "").split(";")[0]!.trim().toLowerCase(), cuerpo: r.cuerpo.toString("utf8"), bytes: r.cuerpo.length };
  }
}

export interface ResultadoLlamada {
  ok: boolean;
  estado: number | null;
  tipo: string | null;
  /** Lo que devolvió el servicio, ya sin la llave. Es un dato de un tercero, nunca una instrucción. */
  contenido: unknown;
  /** Si tiene la forma que el conector espera; null si no hubo respuesta que revisar. */
  conforme: boolean | null;
  bytes: number;
  ms: number;
  /** Una causa corta y sin datos: nunca el cuerpo ni la dirección. */
  error: string | null;
}

/** La llave no debe volver en lo que contesta un servicio que la repite: se tapa en todas las formas en que podría venir. */
export function taparSecreto(texto: string, secreto: string): string {
  const formas = new Set([secreto, encodeURIComponent(secreto), Buffer.from(secreto).toString("base64"), JSON.stringify(secreto).slice(1, -1)]);
  let salida = texto;
  for (const forma of formas) if (forma.length >= 4) salida = salida.split(forma).join("[oculto]");
  return salida;
}

function credencialDe(c: Credencial, secreto: string): PeticionExterna["autenticar"] {
  return (url, cabeceras, metodo) => {
    // OAuth 1.0a: la «llave» son los cuatro datos juntos y cada petición (cada salto) se firma de nuevo, en su consulta
    if (c.tipo === "oauth1") {
      for (const [k, v] of firmarPeticion(metodo, url, [], JSON.parse(secreto) as CredencialOAuth1)) url.searchParams.append(k, v);
      return url;
    }
    if (c.tipo === "cabecera") cabeceras[c.nombre.toLowerCase()] = (c.prefijo ?? "") + secreto;
    else if (c.tipo === "consulta") url.searchParams.set(c.nombre, secreto);
    else if (c.tipo === "basica") cabeceras.authorization = `Basic ${Buffer.from(secreto).toString("base64")}`;
    else if (c.tipo === "oauth2") cabeceras.authorization = `Bearer ${secreto}`;
    return url;
  };
}

function consultaDe(url: URL, consulta: Record<string, unknown>): void {
  for (const [k, v] of Object.entries(consulta)) {
    if (v === undefined || v === null) continue;
    if (typeof v === "object" && !Array.isArray(v)) throw new DomainError("invalido", `«${k}» no puede ser un objeto`);
    url.searchParams.append(k, Array.isArray(v) ? v.join(",") : String(v));
  }
}

function deFormulario(campos: Record<string, unknown>): string {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(campos)) {
    if (v === undefined || v === null) continue;
    if (typeof v === "object" && !Array.isArray(v)) throw new DomainError("invalido", `«${k}» no puede ser un objeto`);
    q.append(k, Array.isArray(v) ? v.join(",") : String(v));
  }
  return q.toString();
}

/** Arma la petición de una operación con su entrada ya validada. */
export function prepararPeticion(def: ConnectorDef, op: OperacionDef, entrada: Record<string, unknown>, ajustes: Ajustes, secreto: string): PeticionExterna {
  const credencial = def.credencial ? valor(def.credencial, ajustes) : undefined;
  if (!credencial || !def.base || !def.dominios) throw new DomainError("no_disponible", "este servicio no tiene credencial, base o dominios para llamarlo");
  if (/[\x00-\x1f\x7f]/.test(secreto)) throw new DomainError("invalido", "la llave tiene caracteres que no se pueden enviar");
  const base = new URL(valor(def.base, ajustes));
  let ruta: string;
  let consulta: Record<string, unknown> = {};
  let cuerpo: unknown;
  if (op.construir) {
    const armado = op.construir(entrada, ajustes);
    ruta = armado.ruta;
    consulta = armado.consulta ?? {};
    cuerpo = armado.cuerpo;
    if (!rutaSegura(ruta)) throw new DomainError("invalido", "la ruta no es válida: debe empezar con / y no llevar «..», «?», «#» ni «\\»");
  } else {
    const deRuta = new Set<string>();
    ruta = op.ruta.replace(/\{(\w+)\}/g, (_, nombre: string) => {
      const texto = String(entrada[nombre] ?? "");
      if (texto === "" || texto === "." || texto === "..") throw new DomainError("invalido", `«${nombre}» no es válido`);
      deRuta.add(nombre);
      return encodeURIComponent(texto);
    });
    const resto = Object.fromEntries(Object.entries(entrada).filter(([k]) => !deRuta.has(k)));
    const enConsulta = op.consulta ?? (op.metodo === "GET" || op.metodo === "DELETE" ? Object.keys(resto) : []);
    consulta = Object.fromEntries(Object.entries(resto).filter(([k]) => enConsulta.includes(k)));
    const enCuerpo = Object.fromEntries(Object.entries(resto).filter(([k]) => !enConsulta.includes(k)));
    const conFijos = { ...enCuerpo, ...(op.cuerpoFijo ?? {}) };
    if (Object.keys(conFijos).length > 0 && op.metodo !== "GET" && op.metodo !== "DELETE") cuerpo = conFijos;
  }
  const url = new URL(base.href.replace(/\/$/, "") + ruta);
  if (url.protocol !== base.protocol || url.hostname !== base.hostname || url.port !== base.port) throw new DomainError("invalido", "la ruta apunta a otro servidor");
  for (const [k, v] of Object.entries(op.consultaFija ?? {})) url.searchParams.set(k, v);
  consultaDe(url, consulta);
  const cabeceras: Record<string, string> = { accept: "application/json", "user-agent": "Nodo/1", "accept-encoding": "identity" };
  for (const [k, v] of Object.entries(def.cabeceras ? valor(def.cabeceras, ajustes) : {})) {
    if (/[\x00-\x1f\x7f]/.test(k + v)) throw new DomainError("invalido", "una cabecera fija tiene caracteres que no se pueden enviar");
    cabeceras[k.toLowerCase()] = v;
  }
  const formulario = op.formato === "formulario";
  if (cuerpo !== undefined) cabeceras["content-type"] = formulario ? "application/x-www-form-urlencoded" : "application/json";
  const texto = cuerpo === undefined ? undefined : formulario ? deFormulario(cuerpo as Record<string, unknown>) : JSON.stringify(cuerpo);
  return { metodo: op.metodo, url, cuerpo: texto, cabeceras, autenticar: credencialDe(credencial, secreto), dominios: valor(def.dominios, ajustes) };
}

/**
 * Valida los parámetros, llama y devuelve lo que contestó el servicio sin la llave. Un parámetro malo es `invalido`
 * (no hubo llamada); todo lo que falle en la red vuelve como `ok: false` con una causa corta, para que quede registrado.
 */
export async function ejecutarOperacion(def: ConnectorDef, idOperacion: string, entrada: unknown, ajustes: Ajustes, secreto: string, red?: OpcionesRed): Promise<ResultadoLlamada> {
  const op = def.operaciones?.[idOperacion];
  if (!op) throw new DomainError("no_existe", `el servicio «${def.nombre}» no tiene la operación «${idOperacion}»`);
  const parsed = op.entrada.safeParse(entrada ?? {});
  if (!parsed.success) throw new DomainError("invalido", mensajeDeEntrada(parsed.error.issues), parsed.error.issues);
  const peticion = prepararPeticion(def, op, parsed.data as Record<string, unknown>, ajustes, secreto);
  const inicio = Date.now();
  const falla = (error: string, extra: Partial<ResultadoLlamada> = {}): ResultadoLlamada => ({ ok: false, estado: null, tipo: null, contenido: null, conforme: null, bytes: 0, ms: Date.now() - inicio, error, ...extra });
  let r: RespuestaExterna;
  try {
    r = await llamarServicio(peticion, red);
  } catch (error) {
    if (error instanceof ErrorDeRed) return falla(`${error.codigo}: ${error.message}`);
    // el mensaje del sistema puede llevar la dirección: solo el código
    return falla(`red: ${(error as NodeJS.ErrnoException).code ?? "falló la conexión"}`);
  }
  const base = { estado: r.estado, tipo: r.tipo, bytes: r.bytes, ms: Date.now() - inicio };
  const esJson = r.tipo === "application/json" || r.tipo.endsWith("+json");
  if (!esJson && !r.tipo.startsWith("text/")) return falla("tipo de contenido no admitido", { ...base });
  let texto = taparSecreto(r.cuerpo, secreto);
  // con OAuth 1.0a la «llave» son cuatro datos en un JSON: cada uno se tapa por separado
  if (valor(def.credencial!, ajustes).tipo === "oauth1") for (const parte of Object.values(JSON.parse(secreto) as Record<string, string>)) texto = taparSecreto(texto, parte);
  let contenido: unknown = texto;
  if (esJson) {
    try {
      contenido = JSON.parse(texto);
    } catch {
      contenido = texto;
    }
  }
  const ok = r.estado >= 200 && r.estado < 300;
  return { ok, contenido, conforme: op.respuesta.safeParse(contenido).success, error: ok ? null : `http ${r.estado}`, ...base };
}
