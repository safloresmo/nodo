import type { z } from "zod";

/**
 * Un conector es la definición de un servicio externo (una app de entrenamiento, el clima, un banco): qué
 * credencial pide, a qué dominios puede llegar y qué operaciones tiene. Es solo datos y Zod: añadir un servicio es
 * añadir un archivo. Quien llama al servicio es `ejecutarOperacion` (llamadas.ts); el secreto nunca pasa por aquí.
 */

export type Ajustes = Record<string, unknown>;
/** Un valor fijo o calculado de los ajustes de la conexión (el conector genérico lo necesita; los demás, no). */
export type Valor<T> = T | ((ajustes: Ajustes) => T);
export const valor = <T>(v: Valor<T>, ajustes: Ajustes): T => (typeof v === "function" ? (v as (a: Ajustes) => T)(ajustes) : v);

/**
 * Cómo viaja la credencial hacia el servicio. `oauth2` y `oauth1` son la autorización del propio servicio: la persona
 * inicia sesión allá y Nodo guarda los tokens (ver `oauth2` y `oauth1` en el conector); a la operación solo llega el
 * token de acceso (OAuth 2.0, como `Authorization: Bearer`) o la firma de cada petición (OAuth 1.0a).
 */
export type Credencial =
  | { tipo: "cabecera"; nombre: string; prefijo?: string }
  | { tipo: "consulta"; nombre: string }
  | { tipo: "basica" }
  | { tipo: "oauth2" }
  | { tipo: "oauth1" };

/** Lo que Nodo guarda de una autorización OAuth 2.0 (cifrado, en la conexión). */
export interface TokensOAuth {
  access: string;
  refresh?: string;
  /** Milisegundos Unix en que caduca el token de acceso; null si el servicio no lo dice. */
  expira: number | null;
  /** El identificador de la persona en el servicio (con él se reconoce un aviso del servicio). */
  externo?: string;
  /** Un nombre para mostrar («jane_lifts»): no es un secreto. */
  cuenta?: string;
}

export type ParteDeToken = "canje" | "renovar" | "revocar";

/** El servicio rechazó la credencial: `definitivo` pide volver a autorizar, `temporal` se reintenta. */
export class ErrorDeToken extends Error {
  readonly clase: "definitivo" | "temporal";
  constructor(clase: "definitivo" | "temporal", mensaje: string) {
    super(mensaje);
    this.name = "ErrorDeToken";
    this.clase = clase;
  }
}

/**
 * OAuth 2.0 de código de autorización (RFC 6749). Todo lo que cambia entre servicios es un dato de aquí: las
 * direcciones, los alcances, si hay PKCE y cómo se identifica el cliente; añadir otro servicio es solo su definición.
 * La dirección de retorno no se define aquí: es una sola, fija, de la instancia (`/api/conexiones/oauth/retorno`).
 */
export interface OAuth2Def {
  /** Donde la persona inicia sesión y autoriza. */
  autorizar: string;
  /** Donde se canjea el código y se renueva el token. */
  token: string;
  /** Donde se revoca; sin él, desconectar solo borra los tokens de Nodo. */
  revocar?: string;
  /** Los alcances que se piden. */
  alcances?: string[];
  /** false: el servicio los fija al registrar la aplicación y no admite `scope` en la petición. */
  enviarAlcances?: boolean;
  separadorDeAlcances?: string;
  /** PKCE con S256, siempre que el servicio lo admita. */
  pkce?: boolean;
  /** Parámetros fijos de la petición de autorización; por omisión `response_type=code`. */
  parametrosDeAutorizar?: Record<string, string>;
  /** Dónde viajan el identificador y el secreto del cliente al canjear: en el cuerpo o en `Authorization: Basic`. */
  cliente?: "cuerpo" | "basica";
  /** Parámetros extra por operación (Withings pide `action=requesttoken` en el canje y en la renovación). */
  extra?: Partial<Record<ParteDeToken, Record<string, string>>>;
  /** Cómo se lee lo que contesta el servicio al canjear o renovar; lanza `ErrorDeToken`. Por omisión, la forma estándar. */
  leer?: (json: unknown, estado: number) => Omit<TokensOAuth, "expira"> & { expiraEnS?: number };
  /** El servicio dice «token inválido» con un 200 y un código en el cuerpo (Withings): lo que hace falta para renovar y reintentar como ante un 401. */
  esRechazo?: (contenido: unknown) => boolean;
  /** Cuántos segundos antes de caducar se renueva. */
  margenS?: number;
  /** Si el servicio no dice cuánto dura el token de acceso. */
  duracionPorOmisionS?: number;
  /** El servicio da un token de renovación nuevo en cada uso y el anterior deja de valer. */
  rotaElRefresh?: boolean;
}

/**
 * OAuth 1.0a de tres pasos (RFC 5849) con HMAC-SHA1. Las peticiones a la API se firman una a una.
 */
export interface OAuth1Def {
  tokenDePeticion: string;
  autorizar: string;
  tokenDeAcceso: string;
  metodo?: "GET" | "POST";
}

export type Metodo = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

export interface OperacionDef {
  descripcion: string;
  /** `escribe` pide confirmación, como las operaciones de dinero. */
  efecto: "lee" | "escribe";
  metodo: Metodo;
  /** `/v1/workouts/{id}`: lo que va entre llaves sale de la entrada y se codifica. */
  ruta: string;
  /** Los parámetros, validados antes de salir. */
  entrada: z.ZodObject;
  /** Cuáles van en la consulta; en GET y DELETE, todos los que no son de la ruta. En los demás, el resto va en el cuerpo JSON. */
  consulta?: string[];
  consultaFija?: Record<string, string>;
  /** La forma que se espera de la respuesta. No rechaza nada: la respuesta dice si `conforme`. */
  respuesta: z.ZodType;
  /** `formulario`: el cuerpo va como `application/x-www-form-urlencoded` (Withings) en vez de JSON. */
  formato?: "json" | "formulario";
  /** Campos fijos del cuerpo (la `action` de Withings); mandan sobre lo que traiga la entrada. */
  cuerpoFijo?: Record<string, string>;
  /** Una lectura que el servicio pide hacer por POST (Withings): sigue sin pedir confirmación; la entrada no puede cambiar la `action`. */
  lecturaPorPost?: true;
  /** Arma ruta, consulta y cuerpo a mano (el conector genérico); sustituye a `ruta` y a las reglas de arriba. */
  construir?: (entrada: Record<string, unknown>, ajustes: Ajustes) => { ruta: string; consulta?: Record<string, unknown>; cuerpo?: unknown };
}

export interface RegistroExterno {
  /** El id del registro en el servicio: con él se arma la huella y no se duplica. */
  id: string;
  datos: Record<string, unknown>;
  /** El servicio ya no lo tiene: se archiva. */
  archivado?: boolean;
  /** La colección del área donde cae, si no es la de la sincronización; debe estar en `escribe.colecciones`. */
  coleccion?: string;
  /**
   * Campos de `datos` que apuntan a otro registro traído en esta misma corrida o en una anterior: cada uno nombra la
   * colección y el id externo del apuntado, y se reemplaza por su id. Los apuntados van antes en `registros`.
   */
  refs?: Record<string, { coleccion: string; id: string }>;
  /**
   * Campos de `datos` que, con el mismo valor, hacen al registro el mismo que uno ya existente con otra huella (el mismo origen e
   * instante de lo migrado de otra aplicación): se adopta en vez de crearlo otra vez, y solo se le completa lo que le falta.
   */
  igualA?: string[];
  /**
   * Los campos que el servicio manda siempre (se actualizan en cada corrida, también en uno adoptado). Los demás solo se escriben al crear
   * o si están vacíos: lo que la persona escribió o cambió a mano no se pisa. Sin esta lista, todo `datos` se aplica como siempre.
   */
  propios?: string[];
  /** Huellas que este mismo registro tuvo antes de existir la conexión (una importación): si ya hay uno vivo con alguna, se toma por suyo en vez de duplicarlo. */
  huellasAnteriores?: string[];
  /**
   * Los registros vivos de cada `coleccion` cuyo id externo empieza con `prefijo` y no está en `menos` se archivan: lo que el
   * servicio quitó de un registro (los ejercicios y series de un entrenamiento cambiado, o todos si se borró).
   */
  quita?: { coleccion: string; prefijo: string; menos: string[] }[];
}

export interface ContextoSync {
  ajustes: Ajustes;
  /** Hasta dónde se leyó la vez anterior; null la primera. */
  posicion: unknown;
  ahora: Date;
  /** La zona horaria de la persona: con ella un instante del servicio pasa a la fecha de calendario que ella vivió. */
  zona: string;
  /** Una operación del propio conector; lanza si el servicio no responde bien. */
  llamar(operacion: string, entrada?: Record<string, unknown>): Promise<unknown>;
}

export interface ResultadoSync {
  registros: RegistroExterno[];
  /** Lo que se guarda como posición si todo se escribe bien. */
  posicion?: unknown;
}

/**
 * Lo migrado de otra aplicación puede traer el día pero no la hora (`medido_en`, `inicio`): al sincronizar no se crea otro registro
 * del mismo día sino que se adopta el que ya estaba, y lo que una corrida vieja ya duplicó se repara archivando el migrado.
 */
export interface SinInstanteDef {
  /** El campo que el migrado tiene vacío y el servicio trae lleno (`medido_en`, `inicio`). */
  vacio: string;
  /** Campos que deben coincidir para ser «del mismo día»: `fecha` y `origen`. */
  claves: string[];
  /** Con varios del mismo día, el que más se acerque en este campo numérico (dentro de la tolerancia). */
  medida?: { campo: string; tolerancia: number };
  /** Con varios del mismo día, el que tenga este texto igual. */
  texto?: string;
  /** Si ninguno coincide, se adopta el primero del día (en vez de crear otro). */
  primero?: boolean;
  /** Archivar (nunca borrar) el migrado sin hora cuando ya hay uno del servicio del mismo día que coincide. */
  reparar?: boolean;
}

export interface SincronizacionDef {
  id: string;
  /** Cómo se reconoce lo migrado sin hora (ver `SinInstanteDef`). */
  sinInstante?: SinInstanteDef;
  descripcion: string;
  cadaMinutos: number;
  /** Clave de la colección del área donde escribe; debe estar en `escribe.colecciones`. */
  coleccion?: string;
  traer?: (ctx: ContextoSync) => Promise<ResultadoSync>;
}

export interface ConnectorDef {
  /** En minúsculas, sin acentos, estable: es la clave de sus credenciales y de su autoría en el libro. */
  id: string;
  nombre: string;
  descripcion: string;
  /** Lo que la persona debe saber antes de conectarlo (privacidad, condiciones del servicio). */
  aviso?: string;
  /** Cómo se autoriza ante el servicio: con una llave que la persona pega, con el OAuth del propio servicio (`oauth2` u `oauth1`) o con cualquiera de las dos (`ambas`). */
  autorizacion: "llave" | "oauth" | "ambas";
  /** Quién puede compartir la credencial: persona por omisión; instalación solo para datos comunes. */
  alcance?: "instalacion" | "persona";
  oauth2?: OAuth2Def;
  oauth1?: OAuth1Def;
  /** Los pasos que se siguen en el panel del servicio para registrar la aplicación de Nodo; se muestran al operador. */
  configurarAplicacion?: string[];
  /** Qué más hay que saber de la aplicación que se registra (límites, revisión, avisos). */
  avisoDeAplicacion?: string;
  /** El servicio avisa de datos nuevos con un POST firmado: cómo se comprueba, a qué sincronización avisa y de quién es el aviso. */
  webhook?: { verificar: (cuerpoCrudo: string, cabeceras: Record<string, string>, secretoDeLaAplicacion: string) => boolean; sincronizacion: string; identificar: (cuerpo: unknown) => string | null };
  /** Página del servicio y de su documentación. */
  sitio?: string;
  /** Dónde se consigue la llave, en palabras de quien la va a buscar. */
  dondeConseguirla?: string;
  credencial?: Valor<Credencial>;
  /** Cabeceras fijas que lleva cada petición (Trakt pide `trakt-api-version: 2`); no pueden pisar la credencial. */
  cabeceras?: Valor<Record<string, string>>;
  /** `https://api.ejemplo.com`, sin ruta de operación. */
  base?: Valor<string>;
  /** Nombres exactos o `*.dominio.com`: el único lugar al que este conector puede llegar. */
  dominios?: Valor<string[]>;
  operaciones?: Record<string, OperacionDef>;
  /** Tope por conexión; sin él, 30 por minuto. */
  limites?: { porMinuto: number; porDia?: number; porPersonaPorDia?: number };
  /** Cómo se prueba que la llave funciona: una operación de lectura. */
  probar?: { operacion: string; entrada?: Valor<Record<string, unknown>> };
  /** Qué tan comprobado está el conector; se muestra tal cual. */
  verificacion?: string;
  /** Lo que se le pide a la persona al conectarlo. */
  ajustes?: z.ZodType;
  /** Acciones propias que aporta, por id. */
  acciones?: string[];
  sincronizaciones?: SincronizacionDef[];
  /** Dónde escribe: el módulo del área y las claves de las colecciones. Siempre por la puerta de escritura. */
  escribe?: { modulo: string; colecciones: string[] };
}

export const defineConnector = (def: ConnectorDef): ConnectorDef => def;

export type ConnectorRegistry = ReadonlyMap<string, ConnectorDef>;

const ID_OPERACION = /^[a-z][a-z0-9_]{0,40}$/;

/** Falla al arrancar, no en la primera llamada: un conector mal escrito no debe llegar a nadie. */
function validar(c: ConnectorDef): void {
  const mal = (texto: string): never => {
    throw new Error(`conector «${c.id}»: ${texto}`);
  };
  const operaciones = c.operaciones ?? {};
  for (const [id, op] of Object.entries(operaciones)) {
    if (!ID_OPERACION.test(id)) mal(`la operación «${id}» tiene un id inválido`);
    // «lee» no pide confirmación: solo vale para GET (aun así, un servicio puede cambiar cosas por GET; ver la descripción de «obtener»)
    if (op.efecto === "lee" && op.metodo !== "GET" && !(op.lecturaPorPost && op.metodo === "POST" && op.cuerpoFijo?.action)) mal(`la operación «${id}» lee pero usa ${op.metodo}: solo GET puede ser de lectura`);
    if (op.formato === "formulario" && op.metodo === "GET") mal(`la operación «${id}» usa cuerpo de formulario con GET`);
    const enRuta = [...op.ruta.matchAll(/\{(\w+)\}/g)].map((m) => m[1]!);
    for (const nombre of enRuta) if (!(nombre in op.entrada.shape)) mal(`la ruta de «${id}» usa «{${nombre}}» y la entrada no lo declara`);
    if (!op.construir && !op.ruta.startsWith("/")) mal(`la ruta de «${id}» debe empezar con /`);
    for (const nombre of op.consulta ?? []) if (!(nombre in op.entrada.shape)) mal(`«${id}» manda «${nombre}» en la consulta y la entrada no lo declara`);
  }
  if (c.probar && !operaciones[c.probar.operacion]) mal(`la prueba usa «${c.probar.operacion}», que no existe`);
  if (c.probar && operaciones[c.probar.operacion]?.efecto !== "lee") mal("la prueba debe ser una operación de lectura");
  if (c.autorizacion !== "llave") {
    const tipo = c.autorizacion === "oauth" ? (c.credencial ? valor(c.credencial, {}).tipo : null) : c.oauth2 ? "oauth2" : c.oauth1 ? "oauth1" : null;
    if (tipo !== "oauth2" && tipo !== "oauth1") mal("con autorización OAuth la credencial es oauth2 u oauth1");
    if (tipo === "oauth2") {
      if (!c.oauth2) mal("falta su definición oauth2");
      for (const u of [c.oauth2!.autorizar, c.oauth2!.token, c.oauth2!.revocar]) if (u && new URL(u).protocol !== "https:") mal("las direcciones de OAuth deben ser https");
    }
    if (tipo === "oauth1") {
      if (!c.oauth1) mal("falta su definición oauth1");
      for (const u of Object.values(c.oauth1!)) if (typeof u === "string" && u.startsWith("http") && new URL(u).protocol !== "https:") mal("las direcciones de OAuth deben ser https");
    }
    if (!c.configurarAplicacion?.length) mal("falta «configurarAplicacion»: los pasos para registrar la aplicación en el servicio");
  }
  if (c.autorizacion === "llave" && (c.oauth1 || c.oauth2)) mal("con OAuth la autorización es «oauth» o «ambas»");
  if (c.autorizacion !== "llave" && typeof c.base === "string" && new URL(c.base).protocol !== "https:") mal("la base debe ser https");
  if (Object.keys(operaciones).length > 0) {
    if (!c.credencial || !c.base || !c.dominios) mal("con operaciones necesita credencial, base y dominios");
    if (typeof c.base === "string") {
      const url = new URL(c.base);
      if (url.protocol !== "https:") mal("la base debe ser https");
      if (Array.isArray(c.dominios) && !c.dominios.some((d) => (d.startsWith("*.") ? url.hostname.endsWith(d.slice(1)) : url.hostname === d))) mal("la base no está en sus dominios");
    }
  }
  for (const s of c.sincronizaciones ?? []) {
    if (!ID_OPERACION.test(s.id)) mal(`la sincronización «${s.id}» tiene un id inválido`);
    if (s.cadaMinutos < 5) mal(`«${s.id}» sincroniza más seguido que cada 5 minutos`);
    if (s.traer && (!s.coleccion || !c.escribe?.colecciones.includes(s.coleccion))) mal(`«${s.id}» escribe en una colección que el conector no declara en «escribe»`);
  }
}

export function createConnectorRegistry(connectors: ConnectorDef[]): ConnectorRegistry {
  const registry = new Map<string, ConnectorDef>();
  for (const connector of connectors) {
    if (!/^[a-z][a-z0-9_]{1,31}$/.test(connector.id)) throw new Error(`id de conector inválido: ${connector.id}`);
    if (registry.has(connector.id)) throw new Error(`conector repetido: ${connector.id}`);
    validar(connector);
    registry.set(connector.id, connector);
  }
  return registry;
}
