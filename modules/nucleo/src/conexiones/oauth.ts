import { DomainError } from "@nodo/core";
import { type Pool, datosAsociados, datosAsociadosApp, datosAsociadosPeticion, withActor } from "@nodo/db";
import { type ActionDef, ErrorDeToken, PREFIJO_OAUTH1, aleatorio, aplicacionDe, canjearCodigo, canjearTokenDePeticion, crearPkce, defineAction, direccionDeRetorno, huella, pedirTokenDePeticion, secretoDeTokens, urlDeAutorizacion, urlDeAutorizacionOAuth1 } from "@nodo/plugin-sdk";
import { z } from "zod";
import { conector, crearConexion } from "./acciones.ts";
import { configuracion, llaveroActivo } from "./entorno.ts";

// El flujo de OAuth 2.0 de código de autorización, del lado de Nodo. Dos pasos que no son acciones porque necesitan la
// sesión del navegador (el `state` se ata a ella) y la dirección de retorno: los sirve la API en
// `/api/conexiones/oauth/iniciar` y `/api/conexiones/oauth/retorno`. Las credenciales de la aplicación (identificador y
// secreto de cliente que el operador obtiene al registrar la aplicación en el servicio) sí son acciones, solo del operador.

const VIGENCIA_S = 600;
const MAX_PENDIENTES = 10;
const RUTA_PROPIA = /^\/[A-Za-z0-9/_-]{0,80}$/;
export const DESTINO_POR_OMISION = "/integraciones";

/** Solo rutas de la propia web: una dirección entera o `//otro-sitio` no vuelve nunca. */
export const rutaDeVuelta = (volver: unknown): string => (typeof volver === "string" && RUTA_PROPIA.test(volver) && !volver.startsWith("//") ? volver : DESTINO_POR_OMISION);

export interface InicioDeAutorizacion {
  userId: string;
  /** El id de la sesión del navegador: el `state` solo vale en ella. */
  sesion: string;
  conector: string;
  nombre?: string;
  area?: string;
  /** Una conexión que ya existe: volver a autorizarla, o pasarla de llave a OAuth. */
  conexion?: string;
  volver?: string;
}

export async function iniciarAutorizacion(pool: Pool, p: InicioDeAutorizacion): Promise<{ url: string }> {
  const def = conector(p.conector);
  if (def.autorizacion === "llave" || (!def.oauth2 && !def.oauth1)) throw new DomainError("invalido", `«${def.nombre}» no se conecta con OAuth`);
  const origen = configuracion().origen;
  if (!origen) throw new DomainError("no_disponible", "este servidor no sabe su dirección pública (NODO_URL): no se puede iniciar la autorización");
  const llavero = llaveroActivo();
  const state = aleatorio(32);
  const pkce = def.oauth2?.pkce ? crearPkce() : null;
  return withActor(pool, { userId: p.userId }, async (tx) => {
    const app = await aplicacionDe(tx, llavero, def.id);
    if ((await tx.query("select app.oauth_pending() as n")).rows[0].n >= MAX_PENDIENTES) throw new DomainError("limite", "tienes muchas autorizaciones a medias: termina una o espera unos minutos");
    await tx.query("select app.oauth_sweep()");
    if (p.conexion) {
      const c = (await tx.query("select connector_id, status from connections where id = $1", [p.conexion])).rows[0];
      if (!c || c.connector_id !== def.id || c.status === "desconectada") throw new DomainError("no_existe", "esa conexión no existe o ya está desconectada");
    } else {
      const sincroniza = (def.sincronizaciones ?? []).some((s) => s.traer);
      if (sincroniza && !p.area) throw new DomainError("invalido", "elige el área donde se guardan los datos que trae este servicio");
      if (!sincroniza && p.area) throw new DomainError("invalido", "este servicio no trae datos a un área");
      if (p.area) {
        if (!(await tx.query("select 1 from areas where id = $1 and not archived", [p.area])).rowCount) throw new DomainError("no_existe", "esa área no existe o no la puedes ver");
        if (!(await tx.query("select app.can($1, 'write') as ok", [p.area])).rows[0].ok) throw new DomainError("sin_permiso", "para traer datos a esa área necesitas poder escribir en ella");
      }
    }
    const peticion = crypto.randomUUID();
    const retorno = direccionDeRetorno(origen);
    // OAuth 1.0a: el servicio da un token de petición (su secreto se guarda cifrado y el token identifica la vuelta); OAuth 2.0: el `state`
    let identifica = huella(state);
    let secreto: string | null = pkce?.verificador ?? null;
    let url: string;
    if (def.oauth1) {
      const t = await pedirTokenDePeticion(def, { consumerKey: app.id, consumerSecret: app.secreto }, retorno, configuracion().red).catch((e: unknown) => {
        throw new DomainError("no_disponible", e instanceof ErrorDeToken ? `${def.nombre} no dejó empezar la autorización: ${e.message}` : "no se pudo llegar al servicio");
      });
      identifica = huella(t.token);
      secreto = t.secret;
      url = urlDeAutorizacionOAuth1(def, t.token);
    } else url = urlDeAutorizacion(def.oauth2!, { clientId: app.id, retorno, state, desafio: pkce?.desafio });
    const cifrado = secreto ? llavero.cifrar(secreto, datosAsociadosPeticion(p.userId, def.id, peticion)) : null;
    await tx.query(
      `insert into oauth_requests (id, user_id, connector_id, connection_id, state_hash, session_hash, verifier_enc, verifier_ver, area_id, name, back, expires_at)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, now() + make_interval(secs => $12))`,
      [peticion, p.userId, def.id, p.conexion ?? null, identifica, huella(p.sesion), cifrado?.enc ?? null, cifrado?.version ?? null, p.area ?? null, (p.nombre ?? def.nombre).slice(0, 40), rutaDeVuelta(p.volver), VIGENCIA_S],
    );
    return { url };
  });
}

export interface FinDeAutorizacion {
  userId: string;
  sesion: string;
  /** Lo que el servicio puso en la dirección de retorno. */
  consulta: URLSearchParams;
}

export interface ResultadoDeAutorizacion {
  ok: boolean;
  conector: string | null;
  /** La ruta de la web a la que se vuelve. */
  volver: string;
  mensaje: string;
}

/** Lo que dice el servicio al rechazar, sin nada que no sea texto corriente: se enseña a la persona. */
const limpiar = (t: string | null, max: number): string => (t ?? "").replace(/[^\p{L}\p{N} .,:;()'_\-]/gu, "").trim().slice(0, max);

/**
 * La vuelta del servicio. Consume el `state` (de un solo uso, de la propia persona y de su sesión) antes de hacer nada
 * más, así que repetirlo, usarlo en otra sesión o con otra cuenta no funciona. Nunca devuelve una dirección que venga del
 * servicio: solo una ruta propia guardada al iniciar.
 */
export async function terminarAutorizacion(pool: Pool, p: FinDeAutorizacion): Promise<ResultadoDeAutorizacion> {
  const fallo = (mensaje: string, conector: string | null = null, volver = DESTINO_POR_OMISION): ResultadoDeAutorizacion => ({ ok: false, conector, volver, mensaje });
  // OAuth 2.0 vuelve con `state`; OAuth 1.0a, con el token de petición
  const state = p.consulta.get("state") ?? p.consulta.get("oauth_token");
  if (!state || state.length > 200) return fallo("La vuelta del servicio no trae el dato de seguridad (state): empieza de nuevo desde Nodo.");
  const fila = (await withActor(pool, { userId: p.userId }, (tx) => tx.query("select * from app.oauth_consume($1)", [huella(state)]))).rows[0];
  if (!fila) return fallo("Esa autorización venció, ya se usó o no es tuya: empieza de nuevo desde Nodo.");
  const volver = rutaDeVuelta(fila.out_back);
  if (fila.out_session !== huella(p.sesion)) return fallo("Esa autorización se inició en otra sesión: empieza de nuevo desde Nodo.", fila.out_connector, volver);
  const def = configuracion().registro.get(fila.out_connector);
  if (!def || (!def.oauth2 && !def.oauth1)) return fallo("Ese servicio ya no está en la librería.", null, volver);
  const error = p.consulta.get("error");
  if (error) {
    const detalle = limpiar(p.consulta.get("error_description"), 160);
    return fallo(`${def.nombre} no concedió la autorización (${limpiar(error, 40)}${detalle ? `: ${detalle}` : ""}).`, def.id, volver);
  }
  const codigo = def.oauth1 ? p.consulta.get("oauth_verifier") : p.consulta.get("code");
  if (!codigo || codigo.length > 2000) return fallo(`${def.nombre} no devolvió el código de autorización${def.oauth1 ? " (¿no concediste el acceso?)" : ""}: empieza de nuevo.`, def.id, volver);
  const origen = configuracion().origen;
  if (!origen) return fallo("Este servidor no sabe su dirección pública (NODO_URL).", def.id, volver);

  try {
    const llavero = llaveroActivo();
    const { app, verificador } = await withActor(pool, { userId: p.userId }, async (tx) => ({
      app: await aplicacionDe(tx, llavero, def.id),
      verificador: fila.out_verifier ? llavero.abrir(fila.out_verifier, fila.out_verifier_ver, datosAsociadosPeticion(p.userId, def.id, fila.out_id)) : undefined,
    }));
    let secreto: string;
    let cuenta: string | undefined;
    let externo: string | undefined;
    if (def.oauth1) {
      const t = await canjearTokenDePeticion(def, { consumerKey: app.id, consumerSecret: app.secreto, token: state, tokenSecret: verificador }, codigo, configuracion().red);
      secreto = PREFIJO_OAUTH1 + JSON.stringify({ v: 1, token: t.token, secret: t.secret });
    } else {
      const tokens = await canjearCodigo(def, app, { codigo, retorno: direccionDeRetorno(origen), verificador }, Date.now(), configuracion().red);
      secreto = secretoDeTokens(tokens);
      cuenta = tokens.cuenta;
      externo = tokens.externo;
    }
    await withActor(pool, { userId: p.userId }, async (tx) => {
      let conexion: string = fila.out_connection;
      if (!conexion) conexion = (await crearConexion(tx, p.userId, def, { nombre: fila.out_name ?? def.nombre, ajustes: fila.out_settings ?? {}, area: fila.out_area })).conexion;
      const cifrado = llavero.cifrar(secreto, datosAsociados(p.userId, def.id, conexion));
      const guardada = (await tx.query("select app.connection_oauth_store($1, $2, $3, $4, $5, $6) as ok", [conexion, cifrado.enc, cifrado.version, def.oauth1 ? "oauth1" : "oauth2", cuenta ?? null, externo ?? null])).rows[0].ok;
      if (!guardada) throw new DomainError("no_existe", "la conexión ya no existe");
    });
    return { ok: true, conector: def.id, volver, mensaje: `${def.nombre} quedó conectado${cuenta ? ` como ${limpiar(cuenta, 40)}` : ""}.` };
  } catch (e) {
    if (e instanceof DomainError) return fallo(e.message, def.id, volver);
    if (e instanceof ErrorDeToken) return fallo(`${def.nombre} no aceptó el código (${e.message}). Empieza de nuevo desde Nodo.`, def.id, volver);
    console.error("oauth: no se pudo terminar la autorización de", def.id);
    return fallo("No se pudo terminar la conexión: empieza de nuevo desde Nodo.", def.id, volver);
  }
}

/**
 * Un aviso del servicio de que hay datos nuevos (un webhook). Nunca se confía en el cuerpo: primero se comprueba la firma
 * con el secreto de la aplicación, tal como lo dice el servicio, y el cuerpo solo sirve para saber de quién es el aviso y
 * encolar una sincronización de esa conexión (a lo más una por minuto y sin apilar). No se descarga nada del cuerpo.
 */
export async function procesarAviso(pool: Pool, p: { conector: string; cuerpo: string; cabeceras: Record<string, string> }): Promise<{ estado: 200 | 400 | 401 | 404; encolados: number }> {
  const def = configuracion().registro.get(p.conector);
  if (!def?.webhook) return { estado: 404, encolados: 0 };
  const llavero = llaveroActivo();
  const fila = (await withActor(pool, null, (tx) => tx.query("select * from app.connector_app_for_notice($1)", [def.id]))).rows[0];
  // sin aplicación configurada no hay con qué verificar: nadie puede haber firmado
  if (!fila) return { estado: 401, encolados: 0 };
  let secreto: string;
  try {
    secreto = llavero.abrir(fila.out_secret, fila.out_version, datosAsociadosApp(def.id));
  } catch {
    return { estado: 401, encolados: 0 };
  }
  let firmado = false;
  try {
    firmado = def.webhook.verificar(p.cuerpo, p.cabeceras, secreto);
  } catch {
    // una cabecera que no se puede ni comparar no es una firma
  }
  if (!firmado) return { estado: 401, encolados: 0 };
  let json: unknown;
  try {
    json = JSON.parse(p.cuerpo);
  } catch {
    return { estado: 400, encolados: 0 };
  }
  const externo = def.webhook.identificar(json);
  // un aviso de otra clase o de alguien que no usa Nodo se responde bien: el servicio no debe reintentarlo
  if (!externo) return { estado: 200, encolados: 0 };
  const { rows } = await withActor(pool, null, (tx) => tx.query("select app.notice_sync($1, $2) as n", [def.id, externo]));
  return { estado: 200, encolados: rows[0].n };
}

const idConector = z.string().regex(/^[a-z][a-z0-9_]{1,31}$/);

async function soloOperador(tx: { query: (t: string) => Promise<{ rows: any[] }> }): Promise<void> {
  if (!(await tx.query("select app.is_operator() as ok")).rows[0].ok) throw new DomainError("sin_permiso", "solo el operador de la instancia puede configurar la aplicación de un servicio");
}

export const aplicaciones: ActionDef[] = [
  defineAction({
    id: "nucleo.configurar_aplicacion_de_api",
    descripcion: "Pone las credenciales de la aplicación de un servicio con OAuth (el identificador y el secreto de cliente que se obtienen al registrar la aplicación en el servicio). Solo el operador. Se guardan cifradas y el secreto no vuelve a mostrarse.",
    permiso: "datos",
    agentes: false,
    porMinuto: 10,
    entrada: z.strictObject({
      conector: idConector,
      client_id: z.string().trim().min(1, "falta el identificador de cliente").max(200).regex(/^[\x21-\x7e]+$/, "el identificador solo lleva letras, números y símbolos simples"),
      secreto: z.string().trim().min(8, "el secreto es muy corto: revisa que lo pegaste completo").max(512).regex(/^[\x21-\x7e]+$/, "el secreto solo lleva letras, números y símbolos simples: revisa que pegaste solo el secreto"),
    }),
    salida: z.object({ conector: z.string(), client_id: z.string(), terminacion: z.string() }),
    ejemplo: () => ({ conector: "hevy", client_id: "cliente-de-ejemplo", secreto: "secreto-de-ejemplo-123" }),
    async ejecutar({ tx }, e) {
      await soloOperador(tx);
      const def = conector(e.conector);
      if (def.autorizacion === "llave") throw new DomainError("invalido", `«${def.nombre}» no usa la aplicación de OAuth`);
      const cifrado = llaveroActivo().cifrar(e.secreto, datosAsociadosApp(def.id));
      await tx.query("select app.connector_app_set($1, $2, $3, $4, $5)", [def.id, e.client_id, cifrado.enc, cifrado.version, e.secreto.slice(-4)]);
      return { conector: def.id, client_id: e.client_id, terminacion: e.secreto.slice(-4) };
    },
  }),

  defineAction({
    id: "nucleo.quitar_aplicacion_de_api",
    descripcion: "Borra las credenciales de la aplicación de un servicio con OAuth. Solo el operador. Las conexiones ya autorizadas con ella piden volver a autorizar.",
    permiso: "datos",
    agentes: false,
    entrada: z.strictObject({ conector: idConector }),
    salida: z.object({ conector: z.string(), quitada: z.boolean() }),
    ejemplo: () => ({ conector: "hevy" }),
    async ejecutar({ tx }, e) {
      await soloOperador(tx);
      conector(e.conector);
      const { rows } = await tx.query("select app.connector_app_clear($1) as ok", [e.conector]);
      return { conector: e.conector, quitada: rows[0].ok };
    },
  }),
];
