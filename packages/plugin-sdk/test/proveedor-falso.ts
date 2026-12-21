import { createHmac, randomBytes } from "node:crypto";
import http from "node:http";
import type { AddressInfo } from "node:net";

// Un servicio externo de mentira para probar OAuth sin salir de la máquina: la página de autorización (que solo arma la
// dirección de vuelta), el canje y la renovación de tokens, una API protegida con el token de acceso y el aviso firmado
// que manda Hevy. Sigue la forma de la documentación de Hevy (https://developers.hevy.com/authentication).

export interface ProveedorFalso {
  puerto: number;
  clienteId: string;
  secreto: string;
  /** Lo que el servidor vio, para comprobar qué viajó y cómo. */
  llamadas: { ruta: string; cuerpo: string; autorizacion: string | undefined }[];
  /** Códigos de autorización vivos (un solo uso, como pide el servicio). */
  codigos: Map<string, { usuario: string }>;
  /** Tokens de acceso vigentes y los de renovación (cada uno sirve una vez). */
  accesos: Map<string, { usuario: string; expira: number }>;
  refrescos: Map<string, { usuario: string }>;
  /** Retraso del canje y la renovación (para provocar carreras). */
  retrasoMs: number;
  /** Lo que contesta el canje y la renovación en vez de lo normal (un servicio que revoca o que falla). */
  fallo: { estado: number; cuerpo: unknown } | null;
  /** Segundos que dura un token de acceso. */
  vida: number;
  /** Una autorización nueva: da el código al que vuelve la persona. */
  autorizar(usuario: string): string;
  /** Cuántas renovaciones hizo. */
  renovaciones: number;
  entrenos: unknown[];
  /** La llave personal que también acepta, en la cabecera `api-key` (Hevy admite las dos). */
  llave: string;
  cerrar(): Promise<void>;
}

export async function proveedorFalso(opciones: { clienteId?: string; secreto?: string } = {}): Promise<ProveedorFalso> {
  const p: ProveedorFalso = {
    puerto: 0,
    clienteId: opciones.clienteId ?? "cliente-de-prueba",
    secreto: opciones.secreto ?? "secreto-de-prueba-9f8e7d6c",
    llamadas: [],
    codigos: new Map(),
    accesos: new Map(),
    refrescos: new Map(),
    retrasoMs: 0,
    fallo: null,
    vida: 3600,
    renovaciones: 0,
    entrenos: [],
    llave: "llave-de-hevy-falsa-7741",
    autorizar(usuario) {
      const codigo = randomBytes(8).toString("hex");
      p.codigos.set(codigo, { usuario });
      return codigo;
    },
    cerrar: () => new Promise((r) => servidor.close(() => r())),
  };
  const emitir = (usuario: string) => {
    const access = `acc-${randomBytes(10).toString("hex")}`;
    const refresh = `ref-${randomBytes(10).toString("hex")}`;
    p.accesos.set(access, { usuario, expira: Date.now() + p.vida * 1000 });
    p.refrescos.set(refresh, { usuario });
    return { access_token: access, token_type: "Bearer", expires_in: p.vida, refresh_token: refresh, user_id: `hevy-${usuario}`, username: usuario };
  };
  const servidor = http.createServer((req, res) => {
    const trozos: Buffer[] = [];
    req.on("data", (t: Buffer) => trozos.push(t));
    req.on("end", async () => {
      const cuerpo = Buffer.concat(trozos).toString();
      const url = new URL(req.url!, "http://x");
      p.llamadas.push({ ruta: url.pathname, cuerpo, autorizacion: req.headers.authorization });
      const json = (estado: number, c: unknown) => {
        res.writeHead(estado, { "content-type": "application/json" });
        res.end(JSON.stringify(c));
      };
      if (url.pathname === "/api/token" && req.method === "POST") {
        if (p.retrasoMs) await new Promise((r) => setTimeout(r, p.retrasoMs));
        if (p.fallo) return json(p.fallo.estado, p.fallo.cuerpo);
        const f = new URLSearchParams(cuerpo);
        if (f.get("client_id") !== p.clienteId || f.get("client_secret") !== p.secreto) return json(401, { error: "invalid_client" });
        if (f.get("grant_type") === "authorization_code") {
          const c = p.codigos.get(f.get("code") ?? "");
          if (!c) return json(400, { error: "invalid_grant" });
          p.codigos.delete(f.get("code")!);
          return json(200, emitir(c.usuario));
        }
        if (f.get("grant_type") === "refresh_token") {
          const r = p.refrescos.get(f.get("refresh_token") ?? "");
          if (!r) return json(400, { error: "invalid_grant" });
          // cada token de renovación sirve una vez
          p.refrescos.delete(f.get("refresh_token")!);
          p.renovaciones++;
          return json(200, { ...emitir(r.usuario), user_id: undefined, username: undefined });
        }
        return json(400, { error: "unsupported_grant_type" });
      }
      if (url.pathname.startsWith("/v1/")) {
        const t = /^Bearer (\S+)$/.exec(req.headers.authorization ?? "")?.[1];
        const a = t ? p.accesos.get(t) : undefined;
        if (req.headers["api-key"] !== p.llave && (!a || a.expira <= Date.now())) return json(401, { error: "unauthorized" });
        if (url.pathname === "/v1/workouts/count") return json(200, { workout_count: p.entrenos.length });
        const pagina = Number(url.searchParams.get("page") ?? 1);
        const tam = Number(url.searchParams.get("pageSize") ?? 10);
        if (url.pathname === "/v1/workouts") return json(200, { page: pagina, page_count: Math.max(1, Math.ceil(p.entrenos.length / tam)), workouts: p.entrenos.slice((pagina - 1) * tam, pagina * tam) });
        if (url.pathname === "/v1/workouts/events") return json(200, { page: 1, page_count: 1, events: [] });
        return json(404, {});
      }
      json(404, {});
    });
  });
  await new Promise<void>((r) => servidor.listen(0, "127.0.0.1", r));
  p.puerto = (servidor.address() as AddressInfo).port;
  return p;
}

/** La firma que pone Hevy en un aviso: `sha256=` y el HMAC-SHA256 en hexadecimal del cuerpo, con el secreto del cliente. */
export const firmaDeHevy = (secreto: string, cuerpo: string): string => `sha256=${createHmac("sha256", secreto).update(cuerpo).digest("hex")}`;
