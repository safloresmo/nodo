import { DomainError } from "@nodo/core";
import { type Actor, type Llavero, type Pool, type Tx, datosAsociados, datosAsociadosApp, withActor } from "@nodo/db";
import { type ConnectorDef, ErrorDeToken, type TokensOAuth } from "./conectores.ts";
import { type OpcionesRed, type ResultadoLlamada, ejecutarOperacion } from "./llamadas.ts";
import { type AplicacionOAuth, desempaquetarTokens, empaquetarTokens, renovarToken } from "./oauth.ts";

// De dónde sale la credencial con la que se llama a un servicio. Una conexión guarda o una llave pegada o los tokens de
// una autorización OAuth (el secreto cifrado empieza con `PREFIJO_OAUTH2`). Con tokens, aquí se renueva el de acceso antes
// de que caduque y ante un 401, con un candado por conexión para que dos procesos no usen a la vez el mismo token de
// renovación (el servicio da uno nuevo en cada uso y el anterior deja de valer). Quien llama recibe el token de acceso
// y nada más: el de renovación no sale de este archivo.

export const PREFIJO_OAUTH2 = "nodo-oauth2:";
export const PREFIJO_OAUTH1 = "nodo-oauth1:";

export interface ConfigDeAcceso {
  /** Sin la base se puede llamar con una llave pegada, pero no renovar una autorización de OAuth. */
  pool?: Pool;
  llavero: Llavero;
  red?: OpcionesRed;
  /** Solo para pruebas. */
  ahora?: () => number;
}

/** Lo que entrega `app.connection_use`. */
export interface FilaDeConexion {
  out_id: string;
  out_user: string;
  out_connector: string;
  out_name: string;
  out_settings: Record<string, unknown>;
  out_secret: Buffer;
  out_version: string;
  out_area: string | null;
  out_key: string | null;
  out_position?: unknown;
}

const abrir = (llavero: Llavero, f: FilaDeConexion): string => llavero.abrir(f.out_secret, f.out_version, datosAsociados(f.out_user, f.out_connector, f.out_id));
export const esDeOAuth1 = (secreto: string): boolean => secreto.startsWith(PREFIJO_OAUTH1);
export const esDeOAuth2 = (secreto: string): boolean => secreto.startsWith(PREFIJO_OAUTH2);
const tokensDe = (secreto: string): TokensOAuth => desempaquetarTokens(secreto.slice(PREFIJO_OAUTH2.length));
export const secretoDeTokens = (t: TokensOAuth): string => PREFIJO_OAUTH2 + empaquetarTokens(t);

const REAUTORIZAR = { reautorizar: true } as const;
export const necesitaReautorizar = (e: unknown): boolean => e instanceof DomainError && (e.detail as { reautorizar?: boolean } | undefined)?.reautorizar === true;

/** Las credenciales de la aplicación del operador, abiertas. Lanza `no_disponible` si aún no las puso. */
export async function aplicacionDe(tx: Tx, llavero: Llavero, conector: string): Promise<AplicacionOAuth> {
  const { rows } = await tx.query("select * from app.connector_app_use($1)", [conector]);
  if (!rows[0]) throw new DomainError("no_disponible", "falta configurar la aplicación de este servicio: el operador de la instancia debe poner sus credenciales");
  try {
    return { id: rows[0].out_client, secreto: llavero.abrir(rows[0].out_secret, rows[0].out_version, datosAsociadosApp(conector)) };
  } catch {
    throw new DomainError("no_disponible", "no se pudieron abrir las credenciales guardadas de la aplicación: el operador debe volver a ponerlas");
  }
}

/**
 * El token de acceso vigente de una conexión de OAuth 2.0. `rechazado` es un token que el servicio acaba de rechazar con
 * 401: se renueva aunque parezca vigente, salvo que otro proceso ya lo haya cambiado.
 */
async function accesoVigente(cfg: ConfigDeAcceso, actor: Actor, fila: FilaDeConexion, def: ConnectorDef, rechazado?: string): Promise<string> {
  const ahora = cfg.ahora ?? Date.now;
  const margen = (def.oauth2?.margenS ?? 300) * 1000;
  const vigente = (t: TokensOAuth): boolean => t.access !== rechazado && (t.expira === null || t.expira - margen > ahora());
  const actual = tokensDe(abrir(cfg.llavero, fila));
  if (vigente(actual)) return actual.access;
  if (!actual.refresh && rechazado === undefined && actual.expira !== null && actual.expira > ahora()) return actual.access;

  const salida: { acceso: string | null; definitivo: boolean; secreto?: { enc: Buffer; version: string } } = { acceso: null, definitivo: false };
  if (!cfg.pool) throw new DomainError("no_disponible", "este servidor no tiene configurada la base para renovar autorizaciones de OAuth");
  await withActor(cfg.pool!, actor, async (tx) => {
    // el candado dura hasta el cierre de esta transacción: quien llegue después lee lo que dejó quien renovó
    await tx.query("select app.connection_refresh_lock($1)", [fila.out_id]);
    const { rows } = await tx.query("select * from app.connection_use($1)", [fila.out_id]);
    if (!rows[0]) throw new DomainError("conflicto", "la conexión ya no se puede usar: puede que se haya desconectado o que pida volver a autorizar", REAUTORIZAR);
    const t = tokensDe(abrir(cfg.llavero, rows[0]));
    if (vigente(t)) {
      salida.acceso = t.access;
      salida.secreto = { enc: rows[0].out_secret, version: rows[0].out_version };
      return;
    }
    if (!t.refresh) {
      await tx.query("select app.connection_needs_reauth($1, $2)", [fila.out_id, "la autorización caducó y el servicio no dio forma de renovarla: vuelve a autorizar"]);
      salida.definitivo = true;
      return;
    }
    const app = await aplicacionDe(tx, cfg.llavero, def.id);
    let nuevo: TokensOAuth;
    try {
      nuevo = await renovarToken(def, app, t.refresh, ahora(), cfg.red);
    } catch (error) {
      if (error instanceof ErrorDeToken && error.clase === "definitivo") {
        // ya no sirve ni renovando: se borran los tokens y la persona vuelve a autorizar
        await tx.query("select app.connection_needs_reauth($1, $2)", [fila.out_id, `el servicio rechazó la renovación: ${error.message}`.slice(0, 280)]);
        salida.definitivo = true;
        return;
      }
      // un fallo pasajero no toca nada: se deshace y se reintenta
      throw new DomainError("no_disponible", error instanceof ErrorDeToken ? error.message : "no se pudo renovar la autorización");
    }
    // se guarda siempre el token de renovación nuevo, antes de usar el de acceso: si el servicio lo rotó, el viejo ya no vale
    const cifrado = cfg.llavero.cifrar(secretoDeTokens({ ...nuevo, externo: nuevo.externo ?? t.externo, cuenta: nuevo.cuenta ?? t.cuenta }), datosAsociados(rows[0].out_user, rows[0].out_connector, rows[0].out_id));
    const cambiado = (await tx.query("select app.connection_oauth_swap($1, $2, $3, $4) as ok", [fila.out_id, rows[0].out_secret, cifrado.enc, cifrado.version])).rows[0].ok;
    if (!cambiado) throw new DomainError("conflicto", "la conexión cambió mientras se renovaba: vuelve a intentarlo");
    salida.acceso = nuevo.access;
    salida.secreto = { enc: cifrado.enc, version: cifrado.version };
  });
  // quien llama sigue usando esta misma fila (una sincronización hace varias llamadas): que vea los tokens vigentes y no pague un 401 por cada una
  if (salida.secreto) {
    fila.out_secret = salida.secreto.enc;
    fila.out_version = salida.secreto.version;
  }
  if (salida.definitivo) throw new DomainError("conflicto", "la conexión necesita volver a autorizarse", REAUTORIZAR);
  return salida.acceso!;
}

/**
 * Llama una operación con la credencial de la conexión, sea llave o tokens de OAuth. Con tokens renueva si hace falta y
 * reintenta una vez si el servicio contesta 401.
 */
export async function ejecutarConConexion(cfg: ConfigDeAcceso, actor: Actor, fila: FilaDeConexion, def: ConnectorDef, operacion: string, entrada: unknown): Promise<ResultadoLlamada> {
  const secreto = abrir(cfg.llavero, fila);
  if (esDeOAuth1(secreto)) {
    // el token de acceso de OAuth 1.0a no caduca ni se renueva: cada petición se firma con él y con la aplicación del operador
    if (!cfg.pool) throw new DomainError("no_disponible", "este servidor no tiene configurada la base para firmar con OAuth 1.0a");
    const t = JSON.parse(secreto.slice(PREFIJO_OAUTH1.length)) as { token: string; secret: string };
    const app = await withActor(cfg.pool, actor, (tx) => aplicacionDe(tx, cfg.llavero, def.id));
    const firmable = JSON.stringify({ consumerKey: app.id, consumerSecret: app.secreto, token: t.token, tokenSecret: t.secret });
    return ejecutarOperacion({ ...def, credencial: { tipo: "oauth1" } }, operacion, entrada, fila.out_settings, firmable, cfg.red);
  }
  if (!esDeOAuth2(secreto)) return ejecutarOperacion(def, operacion, entrada, fila.out_settings, secreto, cfg.red);
  const conBearer: ConnectorDef = { ...def, credencial: { tipo: "oauth2" } };
  const acceso = await accesoVigente(cfg, actor, fila, def);
  const r = await ejecutarOperacion(conBearer, operacion, entrada, fila.out_settings, acceso, cfg.red);
  if (r.estado !== 401 && !(def.oauth2?.esRechazo && r.ok && def.oauth2.esRechazo(r.contenido))) return r;
  const nuevo = await accesoVigente(cfg, actor, fila, def, acceso);
  const segundo = await ejecutarOperacion(conBearer, operacion, entrada, fila.out_settings, nuevo, cfg.red);
  if (segundo.estado !== 401 && !(def.oauth2?.esRechazo && segundo.ok && def.oauth2.esRechazo(segundo.contenido))) return segundo;
  // con un token recién renovado y aun así 401: la autorización ya no vale
  await withActor(cfg.pool!, actor, (tx) => tx.query("select app.connection_needs_reauth($1, $2)", [fila.out_id, "el servicio rechaza la autorización aun después de renovarla: vuelve a autorizar"]));
  throw new DomainError("conflicto", "la conexión necesita volver a autorizarse", REAUTORIZAR);
}
