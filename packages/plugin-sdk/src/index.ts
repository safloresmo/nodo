import { createHmac, randomBytes } from "node:crypto";
import { DomainError } from "@nodo/core";
import { type Actor, type Pool, type Tx, withActor } from "@nodo/db";
import { z } from "zod";
import { mensajeDeEntrada } from "./mensajes.ts";
import { resolverReferencias, traeNombres } from "./referencias.ts";

export * from "./acceso.ts";
export * from "./avisos.ts";
export * from "./descarga.ts";
export * from "./llamadas.ts";
export * from "./mensajes.ts";
export * from "./oauth.ts";
export * from "./oauth1.ts";
export * from "./modulos.ts";
export * from "./plantillas.ts";
export * from "./referencias.ts";

/** Los tres niveles de un área, como los nombra quien usa Nodo. */
export type Permission = "leer" | "datos" | "definicion";
const LEVEL = { leer: "read", datos: "write", definicion: "define" } as const;

export interface ActionContext {
  tx: Tx;
  userId: string;
  /** El reloj común de la acción; las pruebas pueden fijarlo. */
  ahora?: Date;
  /** La llave con la que entra el agente; undefined si actúa la persona. */
  keyId?: string;
}

/** Ids reales con los que una acción arma su entrada de ejemplo: para la documentación y para las pruebas de contrato. */
export interface Example {
  espacio: string;
  area: string;
  coleccion: string;
  registro: string;
  version: number;
  renglon: string;
  lote: string;
  tablero: string;
  invitacion: string;
}

/**
 * Una acción se define una vez y de aquí salen la ruta de la API, la herramienta para agentes,
 * el comando de la paleta y el formulario (docs/arquitectura.md §3).
 */
export interface ActionDef<I extends z.ZodType = z.ZodType, O extends z.ZodType = z.ZodType> {
  /** `modulo.accion`, en minúsculas y sin acentos. No se renombra nunca. */
  id: string;
  descripcion: string;
  permiso: Permission;
  /**
   * `false` la oculta de los agentes: no sale en su lista de herramientas y con llave responde
   * `sin_permiso`. Va en todo lo que administra (espacios, miembros, áreas, llaves, operador).
   */
  agentes?: false;
  /** Tope propio de llamadas por minuto y llave, además del general. */
  porMinuto?: number;
  /**
   * Solo con una sesión abierta hace poco (minutos desde que la persona entró): borrar la cuenta, bajar una exportación.
   * La API lo exige antes de ejecutar; con otra sesión responde `sin_permiso` y `detalle.reautenticar`.
   */
  sesionReciente?: number;
  /**
   * La acción admite `prueba: true` (ensayo): corre todo, comprueba las invariantes de la base y deshace
   * la transacción. Su entrada debe incluir el campo `prueba` (`camposDeDinero` en las de dinero, `ensayo` en las de definición).
   */
  prueba?: true;
  /**
   * Pide confirmación cuando mueve `umbral` centavos o más (por omisión, `UMBRAL_CONFIRMACION`): la primera
   * llamada responde `invalido` con `detalle.confirmacion`; la segunda, con ese código, procede.
   */
  confirmar?: {
    /** Centavos que saca la entrada; 0 si no aplica. */
    monto(entrada: z.output<I>, ctx: ActionContext): number | Promise<number>;
    umbral?: number;
    /** Lo que se leyó al decidir (saldos): si cambia entre las dos llamadas, el código ya no vale. */
    estado?(ctx: ActionContext, entrada: z.output<I>): Promise<unknown>;
    /** El aviso cuando lo que se confirma no es dinero (una escritura en un servicio externo). */
    mensaje?(monto: number, entrada: z.output<I>): string;
  };
  /** La clave de la colección sobre cuyos registros se ofrece (en su hoja y en la paleta). Solo es una convención para la web. */
  sobre?: string;
  entrada: I;
  salida: O;
  /**
   * El área sobre la que se pide el permiso. Una acción declara `area` o `espacio`; solo las
   * de cuenta (quién soy, qué áreas veo) omiten ambos, y ahí la seguridad por filas es la
   * única cerradura.
   */
  area?(ctx: ActionContext, entrada: z.output<I>): Promise<string | null>;
  /**
   * Para lo que no cuelga de un área (crear una, invitar a alguien): el espacio. Leer pide
   * ser miembro; cualquier otro permiso pide ser dueño o administrador.
   */
  espacio?(ctx: ActionContext, entrada: z.output<I>): Promise<string | null>;
  /**
   * La acción crea un área en ese espacio: en lugar de administrarlo, pide `app.can_create_area` (quien lo administra y, con
   * llave, el permiso expreso «crear áreas en este espacio»). Solo con `espacio`.
   */
  creaAreas?: true;
  ejemplo(ids: Example): z.input<I>;
  ejecutar?(ctx: ActionContext, entrada: z.output<I>): Promise<z.input<O>>;
  /**
   * En lugar de `ejecutar`, para llamar a un tercero sin retener una conexión de la base durante la espera:
   * `preparar` corre en la transacción (permisos, límites, leer lo necesario) y devuelve un plan; `llamar` corre
   * sin transacción; `cerrar` abre otra, anota el resultado y da la salida.
   */
  fuera?: {
    preparar(ctx: ActionContext, entrada: z.output<I>): Promise<unknown>;
    llamar(plan: any, entrada: z.output<I>): Promise<unknown>;
    cerrar(ctx: ActionContext, plan: any, resultado: any, entrada: z.output<I>): Promise<z.input<O>>;
  };
}

/** Lo que más puede devolver una acción (web, API, widgets y MCP): en caracteres de su JSON. */
export const TOPE_DE_RESPUESTA = 4_000_000;
function comprobarTamano(salida: unknown): void {
  const largo = JSON.stringify(salida)?.length ?? 0;
  if (largo > TOPE_DE_RESPUESTA) throw new DomainError("invalido", `la respuesta pesa ${Math.round(largo / 1_000_000)} millones de caracteres y el tope es ${TOPE_DE_RESPUESTA / 1_000_000}: pide menos registros o usa «campos»`);
}

/** Desde cuánto una operación de dinero pide confirmación: $5,000 en centavos. */
export const UMBRAL_CONFIRMACION = 500_000;

/** Los dos campos que el ejecutor atiende en las acciones con `prueba` o `confirmar`. */
export const camposDeDinero = {
  prueba: z.boolean().optional().describe("true: corre todo y comprueba las reglas, pero no guarda nada. Responde lo que habría pasado."),
  confirmacion: z.string().optional().describe("El código que respondió la primera llamada cuando la operación pidió confirmación."),
};

/** El campo de ensayo de las acciones que definen (colecciones, tableros, áreas): valida todo y dice qué cambiaría, sin escribir nada. */
export const ensayo = { prueba: camposDeDinero.prueba.describe("true: ensayo. Valida todo con las mismas reglas y responde lo que cambiaría, pero no guarda nada ni deja renglón en el libro; los ids de la respuesta no existen.") };

export const defineAction = <I extends z.ZodType, O extends z.ZodType>(def: ActionDef<I, O>): ActionDef<I, O> => def;

export type Registry = ReadonlyMap<string, ActionDef>;

/** El nombre que ven los agentes: lo que va tras el punto del id (`nucleo.crear_registro` → `crear_registro`). */
export const shortName = (id: string): string => id.slice(id.indexOf(".") + 1);

export function createRegistry(actions: ActionDef[]): Registry {
  const registry = new Map<string, ActionDef>();
  const shortNames = new Set<string>();
  for (const action of actions) {
    if (!/^[a-z]+\.[a-z_]+$/.test(action.id)) throw new Error(`id de acción inválido: ${action.id}`);
    if (registry.has(action.id)) throw new Error(`acción repetida: ${action.id}`);
    if (Boolean(action.ejecutar) === Boolean(action.fuera)) throw new Error(`la acción ${action.id} lleva «ejecutar» o «fuera», una sola`);
    const short = shortName(action.id);
    if (short.length > 64) throw new Error(`nombre de herramienta demasiado largo: ${short}`);
    if (shortNames.has(short)) throw new Error(`dos acciones dan la misma herramienta «${short}»`);
    shortNames.add(short);
    registry.set(action.id, action);
  }
  return registry;
}

/**
 * El único sitio donde corre una acción: identifica, valida la entrada, comprueba el permiso
 * sobre el área y ejecuta, todo en una transacción. Si algo lanza, no queda nada guardado.
 */
export async function runAction(pool: Pool, registry: Registry, actor: Actor | null, id: string, input: unknown, ahora = new Date()): Promise<unknown> {
  const action = registry.get(id);
  if (!action) throw new DomainError("no_existe", `no existe la acción «${id}»`);
  if (!actor) throw new DomainError("sin_sesion", "hace falta iniciar sesión");
  if (actor.keyId && action.agentes === false) throw new DomainError("sin_permiso", "esta acción no está disponible para agentes");
  // el nivel de la llave se exige aquí, al ejecutar, para toda acción y por toda vía (MCP, API): no solo al listar herramientas
  if (actor.keyId) {
    const { rows } = await withActor(pool, actor, (tx) => tx.query("select top from app.key_info()"));
    // sin renglón la llave está revocada o vencida: la base ya no le deja ver nada, y sus respuestas siguen siendo las de siempre.
    // Una llave sin áreas no tiene nivel de datos ni de definición; lo que lea, la base se lo da vacío.
    if (rows[0] && !fits(action, rows[0].top ? NAME[rows[0].top as string]! : "leer")) throw new DomainError("sin_permiso", `esta llave no tiene el nivel «${action.permiso}» que pide esta acción`);
  }
  const resuelta = traeNombres(action.entrada, input) ? await withActor(pool, actor, (tx) => resolverReferencias(tx, action.entrada, input)) : input;
  const parsed = action.entrada.safeParse(resuelta);
  if (!parsed.success) throw new DomainError("invalido", mensajeDeEntrada(parsed.error.issues), parsed.error.issues);

  const { prueba: pedida, confirmacion } = parsed.data as { prueba?: boolean; confirmacion?: string };
  const prueba = action.prueba === true && pedida === true;
  // el código vale solo para esta acción, esta persona, esta entrada y estos saldos; un reinicio los invalida
  const firmar = (...partes: unknown[]) => createHmac("sha256", SECRETO).update(JSON.stringify(partes)).digest("hex").slice(0, 16);

  let plan: unknown;
  try {
    const primera = await withActor(pool, actor, async (tx) => {
      await delModulo(tx, action.id);
      // un operador con soporte abierto deja contada cada acción (migración 0019); para los demás no hace nada
      if (!actor.keyId) await tx.query("select app.support_note($1)", [action.id]);
      const ctx: ActionContext = { tx, userId: actor.userId, keyId: actor.keyId, ahora };
      if (action.area) {
        const area = await action.area(ctx, parsed.data);
        if (!area) throw new DomainError("no_existe", "eso no existe o no lo puedes ver");
        const { rows } = await tx.query("select app.can($1, $2::access_level) as ok", [area, LEVEL[action.permiso]]);
        if (!rows[0].ok) throw new DomainError("sin_permiso", `esta acción pide permiso de «${action.permiso}» en el área`);
      }
      if (action.espacio) {
        const espacio = await action.espacio(ctx, parsed.data);
        if (action.creaAreas) {
          const { rows } = await tx.query("select app.area_creation_state($1) as estado", [espacio]);
          if (!espacio || rows[0].estado === "no_existe") throw new DomainError("no_existe", "eso no existe o no lo puedes ver");
          if (rows[0].estado !== "ok") throw new DomainError("sin_permiso", actor.keyId ? "esta llave no puede crear áreas en este espacio: su persona debe administrarlo y darle el permiso «crear áreas en este espacio»" : "crear un área es para quien administra el espacio");
        } else {
          const { rows } = await tx.query("select app.is_member($1) as member, app.is_admin($1) as admin", [espacio]);
          if (!espacio || !rows[0].member) throw new DomainError("no_existe", "eso no existe o no lo puedes ver");
          if (action.permiso !== "leer" && !rows[0].admin) throw new DomainError("sin_permiso", "esta acción es para quien administra el espacio");
        }
      }
      if (action.confirmar && !prueba) {
        const monto = await action.confirmar.monto(parsed.data, ctx);
        if (monto >= (action.confirmar.umbral ?? UMBRAL_CONFIRMACION)) {
          const estado = (await action.confirmar.estado?.(ctx, parsed.data)) ?? null;
          const { confirmacion: _, prueba: __, ...entrada } = parsed.data as Record<string, unknown>;
          const codigo = firmar(action.id, actor.userId, actor.keyId ?? "", ordenado(entrada), ordenado(estado));
          const que = action.confirmar.mensaje?.(monto, parsed.data) ?? `esta operación mueve ${(monto / 100).toLocaleString("es-MX", { minimumFractionDigits: 2 })} pesos`;
          if (actor.keyId) {
            // un agente no se confirma a sí mismo: la operación espera a que una persona la apruebe en Nodo
            if (!consumirAprobacion(codigo, actor)) {
              registrarSolicitud(codigo, actor, action.id, que, monto, entrada);
              throw new DomainError("invalido", `${que} y necesita que una persona la apruebe en Nodo (Integraciones, «Por aprobar»): cuando lo haga, repite la misma llamada`, { solicitud: codigo, monto, estado });
            }
          } else if (confirmacion !== codigo) {
            throw new DomainError("invalido", `${que} y pide confirmación: repite la llamada con «confirmacion» igual al código de «detalle»`, { confirmacion: codigo, monto, estado });
          }
        }
      }
      if (action.fuera) {
        plan = await action.fuera.preparar(ctx, parsed.data);
        return undefined;
      }
      const salida = action.salida.parse(await action.ejecutar!(ctx, parsed.data));
      comprobarTamano(salida);
      if (prueba) {
        // las reglas que la base revisa al confirmar también cuentan en el ensayo
        await tx.query("set constraints all immediate");
        throw new Ensayo(salida);
      }
      return salida;
    });
    if (!action.fuera) return primera;
    const resultado = await action.fuera.llamar(plan, parsed.data);
    return await withActor(pool, actor, async (tx) => {
      await delModulo(tx, action.id);
      return action.salida.parse(await action.fuera!.cerrar({ tx, userId: actor.userId, keyId: actor.keyId }, plan, resultado, parsed.data));
    });
  } catch (error) {
    if (error instanceof Ensayo) return { ...(error.valor as object), prueba: true };
    throw error;
  }
}

/**
 * Anota en la transacción el módulo cuya acción corre: la base deja que, con llave, solo ese módulo escriba en las colecciones
 * que declaran `soloModulo`. Lo fija el ejecutor, nunca la entrada.
 */
const delModulo = (tx: Tx, accion: string) => tx.query("select set_config('nodo.module', $1, true)", [accion.slice(0, accion.indexOf("."))]);

// los agentes no ven este secreto ni lo pueden calcular
const SECRETO = randomBytes(32);

// Operaciones de un agente que esperan a una persona. En memoria, como el código que las firma: un reinicio las borra
// y el agente vuelve a pedirlas. shortcut: un solo proceso; pasar a la base si el servidor llega a tener más de uno.
interface Solicitud { userId: string; keyId: string; accion: string; que: string; monto: number; entrada: Record<string, unknown>; hasta: number; aprobada: boolean }
const solicitudes = new Map<string, Solicitud>();
const VIGENCIA_MS = 10 * 60_000;

/**
 * La entrada completa de lo que se pide, para que la persona la vea antes de aprobar. La aprobación no depende de este texto: el código
 * firma la entrada entera, así que cambiar un solo dato pide otra aprobación. Solo se recortan los textos y listas muy largos.
 */
function paraVer(valor: unknown, hondo = 0): unknown {
  if (typeof valor === "string") return valor.length > 500 ? `${valor.slice(0, 500)}… (recortado)` : valor;
  if (Array.isArray(valor)) return hondo > 4 ? "…" : [...valor.slice(0, 50).map((v) => paraVer(v, hondo + 1)), ...(valor.length > 50 ? [`… y ${valor.length - 50} más`] : [])];
  if (valor && typeof valor === "object") return hondo > 4 ? "…" : Object.fromEntries(Object.entries(valor).slice(0, 60).map(([k, v]) => [k, paraVer(v, hondo + 1)]));
  return valor;
}

function registrarSolicitud(codigo: string, actor: Actor, accion: string, que: string, monto: number, entrada: Record<string, unknown>): void {
  const ahora = Date.now();
  for (const [k, v] of solicitudes) if (v.hasta <= ahora) solicitudes.delete(k);
  const de = [...solicitudes].filter(([, v]) => v.userId === actor.userId);
  // a lo más 20 por persona: la más vieja cede su lugar
  if (!solicitudes.has(codigo) && de.length >= 20) solicitudes.delete(de[0]![0]);
  if (!solicitudes.has(codigo)) solicitudes.set(codigo, { userId: actor.userId, keyId: actor.keyId!, accion, que, monto, entrada: paraVer(entrada) as Record<string, unknown>, hasta: ahora + VIGENCIA_MS, aprobada: false });
}

/** Si la persona ya aprobó esa solicitud de esa llave, la consume (vale una sola vez). */
function consumirAprobacion(codigo: string, actor: Actor): boolean {
  const s = solicitudes.get(codigo);
  if (!s || !s.aprobada || s.hasta <= Date.now() || s.userId !== actor.userId || s.keyId !== actor.keyId) return false;
  solicitudes.delete(codigo);
  return true;
}

/** Lo que los agentes de esta persona esperan que apruebe. */
export function solicitudesPendientes(userId: string): { solicitud: string; accion: string; que: string; monto: number; entrada: Record<string, unknown>; llave: string; vence: number }[] {
  const ahora = Date.now();
  return [...solicitudes].filter(([, v]) => v.userId === userId && !v.aprobada && v.hasta > ahora).map(([solicitud, v]) => ({ solicitud, accion: v.accion, que: v.que, monto: v.monto, entrada: v.entrada, llave: v.keyId, vence: v.hasta }));
}

/** La persona aprueba una solicitud suya; false si no existe, venció o es de otra persona. */
export function aprobarSolicitud(userId: string, solicitud: string, aprobar = true): boolean {
  const s = solicitudes.get(solicitud);
  if (!s || s.userId !== userId || s.hasta <= Date.now()) return false;
  if (aprobar) s.aprobada = true;
  else solicitudes.delete(solicitud);
  return true;
}

class Ensayo {
  valor: unknown;
  constructor(valor: unknown) {
    this.valor = valor;
  }
}

/** JSON con las llaves en orden: dos entradas iguales dan el mismo texto. */
function ordenado(valor: unknown): unknown {
  if (Array.isArray(valor)) return valor.map(ordenado);
  if (valor && typeof valor === "object") return Object.fromEntries(Object.entries(valor).filter(([, v]) => v !== undefined).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, v]) => [k, ordenado(v)]));
  return valor;
}

const RANK: Record<Permission, number> = { leer: 0, datos: 1, definicion: 2 };
const NAME: Record<string, Permission> = { read: "leer", write: "datos", define: "definicion" };

/** Si la acción cabe en el nivel más alto que se tiene (el de la llave; una persona sin llave no tiene tope). */
export const fits = (action: ActionDef, top: Permission): boolean => RANK[action.permiso] <= RANK[top];

/** El nivel más alto de la llave del actor, o `definicion` si actúa sin llave; null si la llave ya no vale. */
export async function topPermission(pool: Pool, actor: Actor): Promise<Permission | null> {
  if (!actor.keyId) return "definicion";
  const { rows } = await withActor(pool, actor, (tx) => tx.query("select top from app.key_info()"));
  return rows[0]?.top ? NAME[rows[0].top as string]! : null;
}
export * from "./conectores.ts";

/** La entrada de las puestas al día de tableros: la app las hace sola al actualizarse y entonces lo editado se respeta, sin copias «(nuevo)», y lo que la persona archivó no vuelve. */
export const automatico = z.boolean().default(false).describe("Solo la app lo manda al actualizarse: lo editado o archivado por la persona se respeta, sin tableros «(nuevo)» aparte. Por omisión es la puesta al día de siempre.");
