import dns from "node:dns";
import http from "node:http";
import https from "node:https";
import { esDireccionBloqueada, esNombreExterno, type OpcionesRed } from "./llamadas.ts";

// Descarga de una dirección con todas las defensas de red (solo https a servidores públicos, cada redirección revisada,
// tiempo y bytes acotados, sin cookies ni referencia). La usan el proceso de trabajos (logotipos, fotos) y la lectura de
// enlaces de productos. Devuelve bytes; `llamadas.ts` es la salida de las conexiones con servicios, que descarta el cuerpo binario.
// shortcut: las defensas de resolución están repetidas con las de llamadas.ts (otra clase de error); unificar si cambian.
export type OpcionesDeRed = Pick<OpcionesRed, "resolver" | "esquemas" | "puertos" | "direccionesPermitidas" | "tiempoMs" | "maxRedirecciones">;

export interface Descarga {
  estado: number;
  tipo: string;
  cuerpo: Uint8Array;
  /** La dirección final, tras las redirecciones. */
  url: URL;
}

const resolverDeSistema = async (host: string) => (await dns.promises.lookup(host, { all: true, verbatim: true })).map((a) => ({ address: a.address, family: a.family }));
const REDIRECCIONES = new Set([301, 302, 303, 307, 308]);

export class ErrorDeDescarga extends Error {
  override name = "ErrorDeDescarga";
}

function conDefectos(o: OpcionesDeRed = {}) {
  return {
    resolver: o.resolver ?? resolverDeSistema,
    esquemas: o.esquemas ?? ["https"],
    puertos: o.puertos ?? [443],
    permitidas: new Set(o.direccionesPermitidas ?? []),
    tiempoMs: o.tiempoMs ?? 8_000,
    maxRedirecciones: o.maxRedirecciones ?? 3,
  };
}
type Red = ReturnType<typeof conDefectos>;

/** Solo servidores públicos con nombre, por https y sin usuario en la dirección. */
function comprobar(url: URL, red: Red): void {
  if (!red.esquemas.includes(url.protocol.slice(0, -1))) throw new ErrorDeDescarga("solo se admite https");
  if (url.username || url.password) throw new ErrorDeDescarga("la dirección lleva usuario");
  const puerto = Number(url.port || (url.protocol === "https:" ? 443 : 80));
  if (!red.puertos.includes(puerto)) throw new ErrorDeDescarga("puerto no permitido");
  if (!esNombreExterno(url.hostname.toLowerCase().replace(/\.$/, ""))) throw new ErrorDeDescarga("no es un servidor público");
}

/** Resuelve aquí, revisa todas las direcciones y conecta solo si ninguna es interna. */
function buscarSeguro(red: Red) {
  return (host: string, opciones: dns.LookupOptions, cb: (...args: unknown[]) => void): void => {
    red.resolver(host).then(
      (direcciones) => {
        if (direcciones.length === 0) return cb(new ErrorDeDescarga("no se encontró el servidor"));
        if (direcciones.some((d) => !red.permitidas.has(d.address) && esDireccionBloqueada(d.address))) return cb(new ErrorDeDescarga("el nombre apunta a una dirección interna"));
        if (opciones.all) cb(null, direcciones);
        else cb(null, direcciones[0]!.address, direcciones[0]!.family);
      },
      (error: unknown) => cb(error),
    );
  };
}

function unSalto(url: URL, red: Red, hasta: number, maxBytes: number, parcial: boolean, cabecera: { agente: string; aceptar: string }, cuerpo?: string): Promise<{ estado: number; cabeceras: http.IncomingHttpHeaders; cuerpo: Buffer }> {
  return new Promise((resolve, reject) => {
    const restante = hasta - Date.now();
    if (restante <= 0) return reject(new ErrorDeDescarga("tiempo agotado"));
    const lib = url.protocol === "https:" ? https : http;
    const trozos: Buffer[] = [];
    let total = 0;
    let listo = false;
    const terminar = (r: { estado: number; cabeceras: http.IncomingHttpHeaders }) => {
      if (listo) return;
      listo = true;
      clearTimeout(reloj);
      resolve({ ...r, cuerpo: Buffer.concat(trozos) });
    };
    // sin cookies, sin referencia y sin nada de quien pidió: solo lo necesario para que el sitio responda
    const salida = lib.request(
      { method: cuerpo === undefined ? "GET" : "POST", hostname: url.hostname, port: url.port || undefined, path: url.pathname + url.search, headers: { "user-agent": cabecera.agente, accept: cabecera.aceptar, "accept-encoding": "identity", ...(cuerpo === undefined ? {} : { "content-type": "application/json", "content-length": Buffer.byteLength(cuerpo) }) }, lookup: buscarSeguro(red) as never, agent: false },
      (res) => {
        const largo = Number(res.headers["content-length"]);
        if (!parcial && largo > maxBytes) return salida.destroy(new ErrorDeDescarga("respuesta demasiado grande"));
        res.on("data", (t: Buffer) => {
          total += t.length;
          if (total > maxBytes) {
            // de una página basta el principio (ahí va <head>); una imagen incompleta no sirve
            if (parcial) {
              trozos.push(t.subarray(0, t.length - (total - maxBytes)));
              terminar({ estado: res.statusCode ?? 0, cabeceras: res.headers });
              return salida.destroy();
            }
            return salida.destroy(new ErrorDeDescarga("respuesta demasiado grande"));
          }
          trozos.push(t);
        });
        res.on("end", () => terminar({ estado: res.statusCode ?? 0, cabeceras: res.headers }));
        res.on("error", (e) => !listo && reject(e));
      },
    );
    const reloj = setTimeout(() => salida.destroy(new ErrorDeDescarga("tiempo agotado")), restante);
    salida.on("error", (e) => {
      clearTimeout(reloj);
      if (!listo) reject(e);
    });
    salida.end(cuerpo);
  });
}

/** Descarga con todas las defensas; las redirecciones pueden cambiar de servidor, pero cada una se revisa entera. */
export interface TopeDeDescarga {
  maxBytes: number;
  parcial: boolean;
  /** Qué cabeceras se mandan: solo estas dos; el agente es genérico y nunca hay referencia ni cookies. */
  agente?: string;
  aceptar?: string;
  /** Un cuerpo JSON: la petición pasa a ser POST (para consultas GraphQL). */
  cuerpo?: string;
}
export async function descargar(direccion: string | URL, opciones?: OpcionesDeRed, tope: TopeDeDescarga = { maxBytes: 300_000, parcial: false }): Promise<Descarga> {
  const red = conDefectos(opciones);
  const hasta = Date.now() + red.tiempoMs;
  let url = new URL(direccion);
  for (let salto = 0; ; salto++) {
    comprobar(url, red);
    const r = await unSalto(url, red, hasta, tope.maxBytes, tope.parcial, { agente: tope.agente ?? "Nodo/1.0 (logotipos)", aceptar: tope.aceptar ?? "image/*,text/html;q=0.8" }, tope.cuerpo);
    const lugar = r.cabeceras.location;
    if (REDIRECCIONES.has(r.estado) && lugar) {
      if (salto >= red.maxRedirecciones) throw new ErrorDeDescarga("demasiadas redirecciones");
      url = new URL(lugar, url);
      continue;
    }
    return { estado: r.estado, tipo: String(r.cabeceras["content-type"] ?? "").split(";")[0]!.trim().toLowerCase(), cuerpo: r.cuerpo, url };
  }
}
