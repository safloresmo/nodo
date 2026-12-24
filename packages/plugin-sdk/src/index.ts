import { createHash, createHmac, randomBytes } from "node:crypto";
import { DomainError } from "@nodo/core";
import { type Actor, type Pool, type Tx, dineroMovido, pedirDinero, withActor } from "@nodo/db";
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
  /**
   * Lo que es de la persona y solo ella abre a sus llaves y conexiones (Personas): una llave solo la ve y la ejecuta si esto responde
   * que sí; la persona con sesión siempre. Sin llave no se pregunta.
   */
  paraLlaves?(tx: Tx): Promise<boolean>;
  /** Anota, corrige o quita un gasto: a su entrada se le suman los campos de la conexión con Finanzas (`entradaCompleta`). */
  dinero?: true;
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

/**
 * Lo que puede acompañar a cualquier acción que anota, corrige o quita un gasto (docs/plan/conexiones.md). No es de la entrada de cada
 * una: el ejecutor lo aparta antes de validarla y lo atiende la puerta de escritura, en la misma transacción.
 */
const sobreDeDinero = z.object({
  finanzas: z
    .union([
      z.literal(false),
      z.strictObject({
        area: z.uuid().optional(),
        cuenta: z.string().trim().min(1).max(200).optional(),
        categoria: z.string().trim().min(1).max(200).nullable().optional(),
        detalle: z.boolean().optional(),
        monto: z.union([z.string(), z.number()]).optional(),
        cargo: z.uuid().optional(),
        movimiento: z.uuid().optional(),
      }),
    ])
    .optional(),
  ligado: z.enum(["los_dos", "solo_este"]).optional(),
  confirmacion: z.string().max(200).optional(),
});
/** La entrada de una acción como se le enseña a quien la llama desde fuera: con lo que el ejecutor aparta antes de validarla. */
export const entradaCompleta = (a: ActionDef): z.ZodType =>
  a.dinero && a.entrada instanceof z.ZodObject
    ? z.strictObject({
        ...a.entrada.shape,
        finanzas: sobreDeDinero.shape.finanzas.describe("El mismo gasto en Finanzas, en la misma operación; false para no llevarlo."),
        ligado: sobreDeDinero.shape.ligado.describe("Al quitar un gasto que también está en Finanzas: los dos lados, o solo este."),
        confirmacion: sobreDeDinero.shape.confirmacion.describe(camposDeDinero.confirmacion.description ?? ""),
      })
    : a.entrada;
/** Para la descripción de las acciones que anotan un gasto: cómo se lleva a Finanzas en la misma llamada. */
export const CON_FINANZAS = "Con «finanzas»: {area, cuenta, categoria} lo anota también en Finanzas en la misma operación, conectado y sin contarse doble (lo que falte sale de lo que la persona prefiere en esta área; «monto» si la cuenta es de otra moneda); con «finanzas»: false no lo lleva. La respuesta trae «en_finanzas».";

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
  // lo de Finanzas viaja junto a la entrada; si la acción ya tiene un campo con ese nombre, es suyo
  const propios = (action.entrada as { shape?: Record<string, unknown> }).shape ?? {};
  const sobre: Record<string, unknown> = {};
  if (input && typeof input === "object" && !Array.isArray(input)) {
    const resto = { ...(input as Record<string, unknown>) };
    for (const k of Object.keys(sobreDeDinero.shape)) {
      if (!(k in resto) || (k in propios && k !== "confirmacion")) continue;
      sobre[k] = resto[k];
      if (!(k in propios)) delete resto[k];
    }
    input = resto;
  }
  const dinero = sobreDeDinero.safeParse(sobre);
  if (!dinero.success) throw new DomainError("invalido", mensajeDeEntrada(dinero.error.issues), dinero.error.issues);
  const { finanzas, ligado, confirmacion } = dinero.data;

  const resuelta = traeNombres(action.entrada, input) ? await withActor(pool, actor, (tx) => resolverReferencias(tx, action.entrada, input)) : input;
  const parsed = action.entrada.safeParse(resuelta);
  if (!parsed.success) throw new DomainError("invalido", mensajeDeEntrada(parsed.error.issues), parsed.error.issues);

  const { prueba: pedida } = parsed.data as { prueba?: boolean };
  const prueba = action.prueba === true && pedida === true;
  // el código con que confirma la persona vale solo para esta acción, esta persona, esta entrada y estos saldos; un reinicio lo invalida
  const firmar = (...partes: unknown[]) => createHmac("sha256", SECRETO).update(JSON.stringify(partes)).digest("hex").slice(0, 16);

  let confirmada = false;
  /**
   * Pide el visto bueno de esta llamada exacta. A una persona se lo pide a ella misma (lanza con su código); lo de una llave espera a que
   * su persona lo apruebe en Nodo: null si ya lo hizo, o lo que hay que responder. Se devuelve en lugar de lanzarse porque la solicitud
   * tiene que quedar guardada.
   */
  const exigirConfirmacion = async (tx: Tx, area: string | null, monto: number, estado: unknown, que: string, mas: object = {}): Promise<Pendiente | null> => {
    const { confirmacion: _, prueba: __, ...entrada } = { ...(parsed.data as Record<string, unknown>), ...(finanzas === undefined ? {} : { finanzas }), ...(ligado ? { ligado } : {}) } as Record<string, unknown>;
    if (!actor.keyId) {
      const codigo = firmar(action.id, actor.userId, "", ordenado(entrada), ordenado(estado));
      if (confirmacion !== codigo) throw new DomainError("invalido", `${que} y pide confirmación: repite la llamada con «confirmacion» igual al código de «detalle»`, { confirmacion: codigo, monto, estado, ...mas });
      return null;
    }
    const huella = createHash("sha256").update(JSON.stringify(ordenado(entrada))).digest("hex");
    const { rows } = await tx.query("select * from app.ask_approval($1, $2, $3, $4, $5, $6, $7)", [action.id, area, huella, JSON.stringify(paraVer(entrada)), que, monto, JSON.stringify(ordenado(estado))]);
    const { out_id: solicitud, out_ok: aprobada, out_previous: antes } = rows[0];
    if (aprobada) return null;
    return new Pendiente(new DomainError("invalido", `${que} y necesita que una persona la apruebe en Nodo (Integraciones, «Por aprobar»)${antes ? "; algo cambió desde que se pidió, así que hay que aprobarla otra vez" : ""}: cuando lo haga, en menos de 3 días, repite la misma llamada`, { solicitud, monto, estado }));
  };

  let plan: unknown;
  try {
    const primera = await withActor(pool, actor, async (tx) => {
      await delModulo(tx, action.id);
      if (actor.keyId && action.paraLlaves && !(await action.paraLlaves(tx))) throw new DomainError("sin_permiso", "esto es privado: su dueña o dueño debe abrirlo a sus llaves y conexiones");
      pedirDinero(tx, { destino: finanzas, ligado, llave: actor.keyId !== undefined });
      // un operador con soporte abierto deja contada cada acción (migración 0019); para los demás no hace nada
      if (!actor.keyId) await tx.query("select app.support_note($1)", [action.id]);
      const ctx: ActionContext = { tx, userId: actor.userId, keyId: actor.keyId, ahora };
      let area: string | null = null;
      if (action.area) {
        area = await action.area(ctx, parsed.data);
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
          const espera = await exigirConfirmacion(tx, area, monto, estado, action.confirmar.mensaje?.(monto, parsed.data) ?? `esta operación mueve ${(monto / 100).toLocaleString("es-MX", { minimumFractionDigits: 2 })} pesos`);
          if (espera) return espera;
          confirmada = true;
        }
      }
      if (action.fuera) {
        plan = await action.fuera.preparar(ctx, parsed.data);
        return undefined;
      }
      // lo que mueve una conexión solo se sabe al correrla: si una llave necesita permiso, se deshace hasta aquí y queda la solicitud
      const vuelve = actor.keyId !== undefined && action.permiso !== "leer" && !confirmada && !prueba;
      if (vuelve) await tx.query("savepoint antes_de_correr");
      let salida = action.salida.parse(await action.ejecutar!(ctx, parsed.data));
      const { movido, hechos } = dineroMovido(tx);
      // lo que la conexión anotó en Finanzas pide lo mismo que allá; todavía no hay nada guardado
      if (movido >= UMBRAL_CONFIRMACION && !confirmada && !prueba) {
        // el destino va en lo que se aprueba: si cambia la cuenta habitual, lo aprobado no se va a otra
        const destino = hechos.map((h) => ({ area: h.area, cuenta: h.cuenta_nombre, monto: h.monto, moneda: h.moneda }));
        const pedir = () => exigirConfirmacion(tx, area, movido, destino, `esta operación mueve ${(movido / 100).toLocaleString("es-MX", { minimumFractionDigits: 2 })} pesos en Finanzas`, { conexion: true });
        if (await pedir()) {
          await tx.query("rollback to savepoint antes_de_correr");
          return await pedir();
        }
      }
      if (finanzas || hechos.length) salida = { ...(salida as object), en_finanzas: hechos[0] ?? null };
      comprobarTamano(salida);
      if (prueba) {
        // las reglas que la base revisa al confirmar también cuentan en el ensayo
        await tx.query("set constraints all immediate");
        throw new Ensayo(salida);
      }
      return salida;
    });
    if (primera instanceof Pendiente) throw primera.error;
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

/**
 * La entrada completa de lo que se pide, para que la persona la vea antes de aprobar. La aprobación no depende de este texto: el código
 * firma la entrada entera, así que cambiar un solo dato pide otra aprobación. Solo se recortan los textos y listas muy largos.
 */
function paraVer(valor: unknown, hondo = 0): unknown {
  if (typeof valor === "string") return valor.length > 500 ? `${valor.slice(0, 500)}… (recortado)` : valor;
  if (Array.isArray(valor)) return hondo > 4 ? "…" : [...valor.slice(0, 50).map((v) => paraVer(v, hondo + 1)), ...(valor.length > 50 ? [`… y ${valor.length - 50} más`] : [])];
  if (valor && typeof valor === "object") return hondo > 4 ? "…" : Object.fromEntries([...Object.entries(valor).slice(0, 60).map(([k, v]) => [k, paraVer(v, hondo + 1)]), ...(Object.keys(valor).length > 60 ? [["…", `y ${Object.keys(valor).length - 60} más`]] : [])]);
  return valor;
}

export interface Solicitud {
  solicitud: string;
  accion: string;
  que: string;
  monto: number;
  entrada: Record<string, unknown>;
  /** Lo que se leyó al pedirla (saldos, versiones). */
  estado: unknown;
  /** Si reemplaza a otra porque algo cambió, lo que decía aquella. */
  antes: { state: unknown; summary: string; amount: number } | null;
  llave: string;
  vence: Date;
}

const VIGENTE = "expires_at > now() and exists (select 1 from agent_keys k where k.id = key_id and k.revoked_at is null and (k.expires_at is null or k.expires_at > now()))";

/** Lo que los agentes de quien actúa esperan que apruebe (la seguridad por filas deja ver solo lo suyo, y nada con llave). */
export async function solicitudesPendientes(tx: Tx): Promise<Solicitud[]> {
  const { rows } = await tx.query(`select * from approval_requests where approved_at is null and ${VIGENTE} order by created_at, id`);
  return rows.map((r) => ({ solicitud: r.id, accion: r.action, que: r.summary, monto: Number(r.amount), entrada: r.input, estado: r.state, antes: r.previous, llave: r.key_id, vence: r.expires_at }));
}

/** La persona aprueba o rechaza una solicitud suya; false si no existe, venció, cambió, su llave ya no vale o es de otra persona. */
export async function aprobarSolicitud(tx: Tx, solicitud: string, aprobar = true): Promise<boolean> {
  const { rowCount } = await tx.query(`${aprobar ? "update approval_requests set approved_at = now()" : "delete from approval_requests"} where id = $1 and ${VIGENTE}`, [solicitud]);
  return rowCount === 1;
}

/** Lo que devuelve la transacción de una acción que quedó por aprobar. */
class Pendiente {
  error: DomainError;
  constructor(error: DomainError) {
    this.error = error;
  }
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
