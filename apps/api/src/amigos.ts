import { liquidacionDeAmigos, saldosDeAmigos } from "@nodo/finanzas";
import { type Pool, type VistaDeAmigos, friendLinkOpen, friendNoticeAdd, friendPublicPhoto, friendPublicView, looksLikeFriendLink } from "@nodo/db";
import type { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";

// La página pública de una cuenta entre amigos (migración 0063): quien tiene el enlace ve esa cuenta, sin sesión ni cookies, y puede avisar «ya le pagué».
// Es lo único que se escribe sin cuenta, y solo deja un aviso pendiente que la persona que comparte confirma en Nodo: no mueve dinero ni cambia saldos.
//   POST /c/<token>/datos    la cuenta, con lo que cada quien debe y los pagos más cortos (en centavos)
//   POST /c/<token>/avisar   { de, a }: el aviso de la pareja; el monto lo pone el servidor, nunca quien avisa
//   GET  /c/<token>/foto     la foto de ese grupo, solo con ese enlace
// El token no es una llave: no sirve en /api, /mcp ni en ningún otro lugar. Un enlace falso, apagado, vencido o de un grupo que ya no existe dan lo mismo: 404.

const POR_MINUTO_Y_ENLACE = 60;
const POR_MINUTO_E_IP = 120;
const FALLOS_POR_MINUTO = 20;
const AVISOS_POR_MINUTO_Y_ENLACE = 10;
const AVISOS_POR_MINUTO_E_IP = 6;
const TOKEN = /^nodo_c_[A-Za-z0-9]{40}$/;

const CABECERAS = { "cache-control": "no-store", "x-robots-tag": "noindex, nofollow, noarchive", "referrer-policy": "no-referrer" };
const json = (cuerpo: object, status = 200, extra: Record<string, string> = {}) => new Response(JSON.stringify(cuerpo), { status, headers: { "content-type": "application/json; charset=utf-8", ...CABECERAS, ...extra } });
const noExiste = () => json({ error: "no_existe", mensaje: "ese enlace no existe" }, 404);
const MAX_PERSONAS = 20;

export interface OpcionesAmigos {
  pool: Pool;
  origin: string;
  limite: (clave: string, tope: number) => boolean;
  ip: (c: { req: { header: (n: string) => string | undefined } }) => string | undefined;
}

/** Lo que se calcula con lo que lee la base: nadie lo manda desde fuera. */
export function calcularVista(v: VistaDeAmigos) {
  const ids = v.personas.map((p) => String(p.n));
  const orden = new Map(v.personas.map((p) => [String(p.n), p.n]));
  const saldos = saldosDeAmigos(
    ids,
    v.gastos.map((g, i) => ({ id: String(i), pago: String(g.pago), monto: g.monto, partes: g.partes.map((p) => ({ persona: String(p.n), monto: p.monto })) })),
    v.pagos.map((p) => ({ de: String(p.de), a: String(p.a), monto: p.monto })),
  );
  const liquidacion = liquidacionDeAmigos(saldos, orden).map((t) => ({ de: Number(t.de), a: Number(t.a), monto: t.monto }));
  return {
    nombre: v.nombre, desde: v.desde, hasta: v.hasta, nota: v.nota, avisos: v.avisos, foto: v.foto, a_mano: v.a_mano,
    organiza: v.personas.find((p) => p.organiza)?.nombre ?? null,
    personas: v.personas.map((p) => ({ n: p.n, nombre: p.nombre })),
    gastos: v.gastos,
    pagos: v.pagos,
    saldos: v.personas.map((p) => ({ n: p.n, saldo: saldos.get(String(p.n)) ?? 0 })),
    liquidacion,
    pendientes: v.pendientes,
  };
}

export function montarAmigos(app: Hono, { pool, origin, limite, ip }: OpcionesAmigos): void {
  const desdeLaPagina = (c: { req: { header: (n: string) => string | undefined } }) => c.req.header("origin") === origin;
  // el contador solo ve un trozo del token: ni siquiera en memoria se guarda entero
  const clave = (token: string) => token.slice(7, 19);

  // una dirección que ya agotó sus intentos fallidos no llega a la base hasta que pase el minuto
  const frenadas = new Map<string, number>();

  /**
   * El token y su enlace; o la respuesta con que se corta. Los topes por dirección se revisan ANTES de tocar la base: una dirección que ya falló de más
   * o que pasó su tope por minuto ni siquiera consulta. El tope por enlace va después de conocer el enlace.
   */
  async function abrir(c: { req: { param: (n: string) => string; header: (n: string) => string | undefined } }, tope: { enlace: number; ip: number; nombre: string }): Promise<{ token: string; vista: VistaDeAmigos } | Response> {
    const quien = ip(c);
    const token = c.req.param("token");
    const ahora = Date.now();
    const demasiados = () => json({ error: "limite", mensaje: "demasiados intentos: espera un momento" }, 429, { "retry-after": "60" });
    if (quien && (frenadas.get(quien) ?? 0) > ahora) return demasiados();
    if (quien && !limite(`${tope.nombre}-ip:${quien}`, tope.ip)) return demasiados();
    const vista = TOKEN.test(token) && looksLikeFriendLink(token) ? await friendPublicView(pool, token) : null;
    if (!vista) {
      // adivinar sale caro: pasados 20 intentos fallidos por minuto desde una dirección, esa dirección queda frenada sin consultar la base
      if (!limite(`c-falla:${quien ?? "sin-ip"}`, FALLOS_POR_MINUTO)) {
        if (quien) {
          if (frenadas.size > 1000) for (const [k, hasta] of frenadas) if (hasta <= ahora) frenadas.delete(k);
          frenadas.set(quien, ahora + 60_000);
        }
        return demasiados();
      }
      return noExiste();
    }
    if (!limite(`${tope.nombre}:${clave(token)}`, tope.enlace)) {
      return json({ error: "limite", mensaje: "demasiadas lecturas por minuto: espera un momento" }, 429, { "retry-after": "60" });
    }
    return { token, vista };
  }

  app.post("/c/:token/datos", bodyLimit({ maxSize: 512, onError: () => noExiste() }), async (c) => {
    if (!desdeLaPagina(c)) return noExiste();
    const r = await abrir(c, { enlace: POR_MINUTO_Y_ENLACE, ip: POR_MINUTO_E_IP, nombre: "c" });
    if (r instanceof Response) return r;
    const cuerpo = (await c.req.json().catch(() => ({}))) as { abierta?: unknown };
    if (cuerpo.abierta === true) await friendLinkOpen(pool, r.token);
    return json(calcularVista(r.vista));
  });

  app.post("/c/:token/avisar", bodyLimit({ maxSize: 128, onError: () => noExiste() }), async (c) => {
    if (!desdeLaPagina(c)) return noExiste();
    const r = await abrir(c, { enlace: AVISOS_POR_MINUTO_Y_ENLACE, ip: AVISOS_POR_MINUTO_E_IP, nombre: "c-avisa" });
    if (r instanceof Response) return r;
    // solo dos números de orden: nada de texto, y cualquier otra cosa en el cuerpo es un error
    const cuerpo = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
    const llaves = cuerpo ? Object.keys(cuerpo) : [];
    const de = cuerpo?.de;
    const a = cuerpo?.a;
    if (!cuerpo || llaves.length !== 2 || !Number.isInteger(de) || !Number.isInteger(a) || (de as number) < 1 || (a as number) < 1 || (de as number) > MAX_PERSONAS || (a as number) > MAX_PERSONAS) return json({ error: "invalido", mensaje: "avisa con quién paga y a quién" }, 400);
    // el monto lo decide el servidor: el pago que propone el reparto más corto para esa pareja
    const t = calcularVista(r.vista).liquidacion.find((x) => x.de === de && x.a === a);
    if (!t) return json({ error: "invalido", mensaje: "ese pago ya no hace falta" }, 400);
    const res = await friendNoticeAdd(pool, r.token, t.de, t.a, t.monto);
    if (res === "ok" || res === "repetido") return json({ ok: true });
    if (res === "no_existe") return noExiste();
    if (res === "apagado") return json({ error: "apagado", mensaje: "esta cuenta no admite avisos" }, 403);
    if (res === "limite") return json({ error: "limite", mensaje: "ya hay muchos avisos esperando: avísale directamente" }, 429, { "retry-after": "60" });
    return json({ error: "invalido", mensaje: "ese pago ya no hace falta" }, 400);
  });

  app.get("/c/:token/foto", async (c) => {
    const r = await abrir(c, { enlace: POR_MINUTO_Y_ENLACE, ip: POR_MINUTO_E_IP, nombre: "c-foto" });
    if (r instanceof Response) return r;
    const f = await friendPublicPhoto(pool, r.token);
    if (!f) return noExiste();
    return new Response(f.datos as Buffer<ArrayBuffer>, {
      headers: {
        ...CABECERAS,
        "content-type": f.tipo,
        "content-length": String(f.datos.length),
        "content-security-policy": "default-src 'none'; style-src 'none'; sandbox",
        "x-content-type-options": "nosniff",
        "cross-origin-resource-policy": "same-origin",
      },
    });
  });
}
