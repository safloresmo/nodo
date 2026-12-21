import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { dominioDeEntrada, marcaPorId, sanearSvg } from "@nodo/core";
import { type Pool, withActor } from "@nodo/db";
import type { Hono } from "hono";

// GET /api/logo/<clave>: el logotipo de una marca, siempre desde este servidor (la página nunca pide nada a un tercero).
// La clave es el id de una marca del catálogo (@nodo/core, marcas-datos.ts) o un dominio. Orden de búsqueda:
//   1. lo que el proceso de trabajos guardó de logo.dev (apps/worker/src/logos.ts), ya saneado: gana sobre todo si la instancia
//      tiene una conexión de logo.dev;
//   2. el icono que viaja con el programa (apps/api/logos/iconos), pintado según el tema;
//   3. lo demás guardado en la base (el icono del propio sitio);
//   4. nada todavía: con sesión se encarga la búsqueda en segundo plano y esta petición responde 404 (la web pone la inicial).
// Lo guardado nunca se vuelve a pedir a logo.dev mientras no venza; aquí solo se sirve y, si venció, se encarga renovarlo.
// Sin sesión solo se sirven las marcas del catálogo (la clave no dice nada de nadie); un dominio libre pide sesión.

const CLAVE = /^[a-z0-9][a-z0-9.-]{1,80}$/;
const DIR = join(import.meta.dirname, "..", "logos", "iconos");
const SUPERFICIE = { claro: "FFFFFF", oscuro: "1A1D21" } as const;
const TINTA = { claro: "161616", oscuro: "F1F3F5" } as const;
const UN_MES = 2_592_000;

export type Tema = "claro" | "oscuro";

/** Un logotipo guardado sobre una placa clara, para el tema oscuro: uno oscuro (o negro) no se pierde sobre el fondo. */
export function sobrePlacaClara(bytes: Buffer, tipo: string): { bytes: Buffer; etag: string } {
  const svg = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128"><rect width="128" height="128" fill="#${SUPERFICIE.claro}"/><image href="data:${tipo};base64,${bytes.toString("base64")}" x="8" y="8" width="112" height="112" preserveAspectRatio="xMidYMid meet"/></svg>`);
  return { bytes: svg, etag: `"${createHash("sha256").update(svg).digest("base64url").slice(0, 22)}"` };
}

const luz = (hex: string) => {
  const [r, g, b] = [0, 2, 4].map((i) => {
    const v = parseInt(hex.slice(i, i + 2), 16) / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
};
export const contraste = (a: string, b: string) => {
  const [claro, oscuro] = [luz(a), luz(b)].sort((x, y) => y - x);
  return (claro! + 0.05) / (oscuro! + 0.05);
};

/** El color de un icono de una sola tinta: el de la marca si se lee sobre la hoja del tema (3 a 1) y, si no, el de la tinta. */
export function rellenoDeIcono(color: string | undefined, tema: Tema): string {
  return `#${color && contraste(color, SUPERFICIE[tema]) >= 3 ? color : TINTA[tema]}`;
}

const nombres = new Set(readdirSync(DIR).filter((f) => f.endsWith(".svg")).map((f) => f.slice(0, -4)));
/** Los ids que traen icono en el paquete. */
export const iconosDelPaquete = (): string[] => [...nombres];

const variantes = new Map<string, { bytes: Buffer; etag: string }>();
/** El icono del paquete en el tema pedido, saneado como cualquier imagen de fuera; null si esa marca no lo trae. */
export function iconoSvg(id: string, tema: Tema): { bytes: Buffer; etag: string } | null {
  if (!nombres.has(id)) return null;
  const llave = `${id}:${tema}`;
  let v = variantes.get(llave);
  if (!v) {
    const svg = sanearSvg(readFileSync(join(DIR, `${id}.svg`), "utf8"), { relleno: rellenoDeIcono(marcaPorId(id)?.color, tema) });
    if (!svg) return null;
    const bytes = Buffer.from(svg);
    v = { bytes, etag: `"${createHash("sha256").update(bytes).digest("base64url").slice(0, 22)}"` };
    variantes.set(llave, v);
  }
  return v;
}

export interface OpcionesLogos {
  pool: Pool;
  /** El id de la persona con sesión, o null. */
  sesion: (headers: Headers) => Promise<string | null>;
  /** Cuenta de peticiones por clave y minuto: true si aún cabe. */
  limite: (clave: string, tope: number) => boolean;
  ahora?: () => Date;
}

export function montarLogos(app: Hono, { pool, sesion, limite, ahora = () => new Date() }: OpcionesLogos): void {
  // la respuesta de una imagen: sin cookies, sin que ejecute nada aunque se abra suelta y solo para este origen
  const cabeceras = (tipo: string, etag: string, publico: boolean, conImagenes = false) => ({
    "content-type": tipo,
    "cache-control": `${publico ? "public" : "private"}, max-age=${UN_MES}, stale-while-revalidate=604800`,
    etag,
    "content-security-policy": `default-src 'none'; ${conImagenes ? "img-src data:; " : ""}style-src 'none'; sandbox`,
    "x-content-type-options": "nosniff",
    "cross-origin-resource-policy": "same-origin",
  });
  const servir = (peticion: Request, bytes: Uint8Array, tipo: string, etag: string, publico: boolean, conImagenes = false) =>
    peticion.headers.get("if-none-match") === etag ? new Response(null, { status: 304, headers: cabeceras(tipo, etag, publico, conImagenes) }) : new Response(bytes as Uint8Array<ArrayBuffer>, { headers: cabeceras(tipo, etag, publico, conImagenes) });
  // lo guardado: tal cual en el tema claro y sobre una placa clara en el oscuro
  const servirGuardado = (peticion: Request, bytes: Buffer, tipo: string, tema: Tema, publico: boolean) => {
    if (tema === "oscuro") {
      const v = sobrePlacaClara(bytes, tipo);
      return servir(peticion, v.bytes, "image/svg+xml", v.etag, publico, true);
    }
    return servir(peticion, bytes, tipo, `"${createHash("sha256").update(bytes).digest("base64url").slice(0, 22)}"`, publico);
  };
  // ¿puede esta persona pedir a logo.dev? (su conexión o la del operador); se recuerda un minuto
  const conexiones = new Map<string, { hasta: number; hay: boolean }>();
  const hayLogoDev = async (persona: string): Promise<boolean> => {
    const c = conexiones.get(persona);
    if (c && c.hasta > Date.now()) return c.hay;
    const f = (await withActor(pool, { userId: persona }, (tx) => tx.query("select * from app.logo_dev_state()"))).rows[0];
    const hay = !!(f?.instancia || f?.propia);
    conexiones.set(persona, { hasta: Date.now() + 60_000, hay });
    return hay;
  };
  const no = (maxAge: number, pendiente = false) =>
    new Response(null, { status: 404, headers: { "cache-control": maxAge ? `private, max-age=${maxAge}` : "no-store", ...(pendiente ? { "x-logo": "pendiente" } : {}) } });

  app.get("/api/logo/:clave", async (c) => {
    const clave = c.req.param("clave");
    const tema: Tema = c.req.query("t") === "oscuro" ? "oscuro" : "claro";
    if (!CLAVE.test(clave)) return no(86_400);
    const marca = marcaPorId(clave);
    const icono = marca ? iconoSvg(clave, tema) : null;
    const libre = !marca;
    if (libre && dominioDeEntrada(clave) !== clave) return no(86_400);

    // sin sesión solo se sirve lo del catálogo; a un dominio libre no se le dice ni si lo hay, y con sesión solo se le sirve el que pidió
    const persona = c.req.header("cookie") || c.req.header("authorization") ? await sesion(c.req.raw.headers) : null;
    if (libre && !persona) return no(0);

    // un dominio libre solo se sirve a quien lo pidió: lo que otras cuentas hayan buscado no cambia la respuesta
    const fila = (await withActor(pool, persona && libre ? { userId: persona } : null, (tx) => tx.query(libre ? "select * from app.logo_mine($1, $2)" : "select * from app.logo_get($1, $2)", [clave, ahora()]))).rows[0];
    const pedir = async () => {
      // un trabajo por clave y persona; la cuota y el tope de la base evitan que alguien llene la cola con dominios
      if (!persona || !limite(`logo:${persona}`, 60)) return false;
      return (await withActor(pool, { userId: persona }, (tx) => tx.query("select app.request_logo($1, $2) as ok", [clave, ahora()]))).rows[0].ok as boolean;
    };
    // con icono del paquete, solo lo de logo.dev le gana; lo demás guardado (el icono del sitio) es peor que el del paquete
    if (fila?.hallado && (!icono || fila.fuente === "servicio")) {
      // lo caducado se sigue mostrando mientras se renueva
      if (fila.vencido) await pedir();
      return servirGuardado(c.req.raw, fila.imagen as Buffer, fila.tipo, tema, !libre);
    }
    if (icono) {
      // el icono del paquete sirve ya; si hay logo.dev y aún no se ha preguntado por esta marca, se encarga en segundo plano
      if ((!fila || fila.vencido) && persona && (await hayLogoDev(persona))) await pedir();
      return servir(c.req.raw, icono.bytes, "image/svg+xml", icono.etag, true);
    }
    // se buscó y no hay: se recuerda hasta que venza para no volver a buscarlo en cada petición
    if (fila && !fila.vencido) return no(86_400);
    return no(0, await pedir());
  });
}
