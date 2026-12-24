import { useCallback, useEffect, useRef, useState } from "react";
import { MENSAJE_DE_TOPE, cicloDeLectura, esTopeDeMinuto, segundosDeRetryAfter } from "./reintento.ts";

/** Lo que responde la API cuando una acción no procede. `codigo` es de la lista cerrada de docs/arquitectura.md §7. */
export class ErrorDeAccion extends Error {
  codigo: string;
  detalle: unknown;
  /** Segundos de `Retry-After`, solo cuando el código es `limite` y la cabecera se pudo leer. */
  reintentoEn?: number;

  constructor(codigo: string, mensaje: string, detalle?: unknown, reintentoEn?: number) {
    super(mensaje);
    this.name = "ErrorDeAccion";
    this.codigo = codigo;
    this.detalle = detalle;
    if (reintentoEn !== undefined) this.reintentoEn = reintentoEn;
  }
}

let alSinSesion: (() => void) | null = null;
/** Quien guarda la sesión se entera de que venció a media pantalla; devuelve cómo dejar de escuchar. */
export function avisarSinSesion(f: () => void): () => void {
  alSinSesion = f;
  return () => {
    if (alSinSesion === f) alSinSesion = null;
  };
}

/** Lo que enchufa sinconexion/motor.ts: guardar lecturas, usarlas cuando no hay red y saber si la hay. */
export interface Ganchos {
  guardar: (id: string, entrada: unknown, datos: unknown) => void;
  respaldo: (id: string, entrada: unknown) => Promise<{ datos: unknown } | undefined>;
  /** Lo guardado de una lectura, para pintarlo mientras llega la respuesta. */
  previa: (id: string, entrada: unknown) => Promise<{ datos: unknown; guardado: number } | undefined>;
  /** Se pintó algo guardado a esa hora y la respuesta no ha llegado; devuelve cómo decir que ya llegó. */
  esperando: (guardado: number) => () => void;
  red: (ok: boolean) => void;
}
let ganchos: Ganchos | null = null;
export function enlazarLecturas(g: Ganchos | null): void {
  ganchos = g;
}

/** Pide una acción a la API, sin caché ni efectos. */
async function pedir<T>(id: string, entrada: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api/v1/acciones/${id}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      credentials: "same-origin",
      body: JSON.stringify(entrada),
    });
  } catch {
    ganchos?.red(false);
    throw new ErrorDeAccion("no_disponible", "No hay conexión con Nodo. Revisa tu red e inténtalo otra vez.");
  }
  // un 502 a 504 es el túnel sin servidor detrás: tampoco hay conexión con Nodo
  ganchos?.red(res.status < 502);
  const cuerpo = await res.json().catch(() => null);
  if (!res.ok) {
    const codigo: string = cuerpo?.error ?? "no_disponible";
    if (codigo === "sin_sesion") {
      alSinSesion?.();
      throw new ErrorDeAccion(codigo, "Tu sesión venció. Vuelve a entrar para continuar.");
    }
    const reintento = codigo === "limite" ? segundosDeRetryAfter(res.headers.get("retry-after"), Date.now()) : null;
    throw new ErrorDeAccion(codigo, mayuscula(cuerpo?.mensaje ?? "Nodo no respondió como se esperaba."), cuerpo?.detalle, reintento ?? undefined);
  }
  return cuerpo as T;
}

/** Segundos de espera si `e` es el tope de un minuto; false si es otro error. */
export function segundosSiTope(e: unknown): number | null | false {
  if (!(e instanceof ErrorDeAccion) || e.codigo !== "limite" || !esTopeDeMinuto(e.message)) return false;
  return e.reintentoEn ?? null;
}

/** El tope de un minuto se dice con una frase clara. Los demás `limite` conservan su explicación. */
export function falloDeLectura(e: unknown): ErrorDeAccion {
  const error = e instanceof ErrorDeAccion ? e : new ErrorDeAccion("no_disponible", "Nodo no respondió.");
  if (error.codigo === "limite" && esTopeDeMinuto(error.message)) return new ErrorDeAccion("limite", MENSAJE_DE_TOPE, error.detalle, error.reintentoEn);
  return error;
}

/** Los mensajes de la API van sin mayúscula ni punto final porque también los leen agentes; en pantalla, con ambos. */
const mayuscula = (t: string): string => {
  const texto = t.charAt(0).toLocaleUpperCase("es-MX") + t.slice(1);
  return /[.!?…:]$/.test(texto) ? texto : `${texto}.`;
};

/**
 * Lecturas compartidas: dos pantallas que piden lo mismo a la vez comparten una sola llamada, y la respuesta
 * se reutiliza unos segundos. Cualquier escritura (`accion`), pedir de nuevo (`recargar`) o cambiar de sesión la vacía.
 */
const VIGENCIA_MS = 5_000;
const lecturas = new Map<string, { promesa: Promise<unknown>; hasta: number }>();
export const olvidarLecturas = (): void => lecturas.clear();

/** Lee con la caché de lecturas; `fresco` salta la caché y la renueva. */
export function leer<T = unknown>(id: string, entrada: unknown = {}, fresco = false): Promise<T> {
  const clave = `${id}:${JSON.stringify(entrada)}`;
  const previa = lecturas.get(clave);
  if (!fresco && previa && previa.hasta > Date.now()) return previa.promesa as Promise<T>;
  const promesa = pedir<T>(id, entrada).then(
    (datos) => (ganchos?.guardar(id, entrada, datos), datos),
    async (e: unknown) => {
      const g = e instanceof ErrorDeAccion && e.codigo === "no_disponible" ? await ganchos?.respaldo(id, entrada) : undefined;
      if (g) return g.datos as T;
      throw e;
    },
  );
  const entradaNueva = { promesa, hasta: Date.now() + VIGENCIA_MS };
  lecturas.set(clave, entradaNueva);
  // un fallo no se recuerda
  promesa.catch(() => lecturas.get(clave) === entradaNueva && lecturas.delete(clave));
  return promesa;
}

let ultimaEscritura = 0;
let escribiendo = 0;
/** Se está escribiendo desde esta pestaña o se acaba de hacer: los cambios en vivo de ese momento son los propios. */
export const escrituraReciente = (): boolean => escribiendo > 0 || Date.now() - ultimaEscritura < 2_000;

/** Quien tiene una lectura montada se anota aquí para volver a leer cuando algo cambió desde otro lado. */
const relecturas = new Set<() => void>();
export function releerTodo(): void {
  olvidarLecturas();
  relecturas.forEach((f) => f());
}
/** Lo último que se vio de esta lectura, para abrir sin esperar a la red. Nada si se escribió algo después de guardarlo. */
export async function previa<T>(id: string, entrada: unknown): Promise<{ datos: T; guardado: number } | undefined> {
  await null; // el motor se enchufa en el mismo turno en que se monta la pantalla
  const g = await ganchos?.previa(id, entrada);
  return g && g.guardado > ultimaEscritura ? (g as { datos: T; guardado: number }) : undefined;
}

/** Quien contesta lo que el servidor pregunta antes de escribir en los dos lados de un gasto (dinero/Preguntas.tsx); null si no era una pregunta. */
type Preguntar = (e: ErrorDeAccion) => Promise<Record<string, unknown> | null> | null;
let preguntar: Preguntar | null = null;
export function atenderPreguntas(f: Preguntar): () => void {
  preguntar = f;
  return () => {
    if (preguntar === f) preguntar = null;
  };
}

/** La única forma de escribir desde la web: las mismas acciones que usa cualquier agente. No se reintenta: podría duplicar el dato. */
export async function accion<T = unknown>(id: string, entrada: unknown = {}): Promise<T> {
  olvidarLecturas();
  escribiendo++;
  try {
    return await pedir<T>(id, entrada);
  } catch (e) {
    const pregunta = e instanceof ErrorDeAccion ? preguntar?.(e) : null;
    if (pregunta) {
      const respuesta = await pregunta;
      if (!respuesta) throw new ErrorDeAccion("invalido", "No se cambió nada.");
      return await accion<T>(id, { ...(entrada as object), ...respuesta });
    }
    if (e instanceof ErrorDeAccion && e.codigo === "limite" && esTopeDeMinuto(e.message)) throw new ErrorDeAccion("limite", MENSAJE_DE_TOPE, e.detalle, e.reintentoEn);
    throw e;
  } finally {
    escribiendo--;
    ultimaEscritura = Date.now();
    olvidarLecturas();
  }
}

type EstadoDeLectura<T> = { clave: string | null; datos?: T; error?: ErrorDeAccion; espera?: number };
/** Una relectura en segundo plano que falla no cambia lo que ya se ve; solo la que pidió la persona muestra el error. */
export function estadoTrasRespuesta<T>(previo: EstadoDeLectura<T>, clave: string, r: { datos: T } | { error: ErrorDeAccion }, enFondo: boolean): EstadoDeLectura<T> {
  if (enFondo && "error" in r && previo.clave === clave && previo.datos !== undefined) return previo;
  return { clave, ...r };
}

export interface Lectura<T> {
  datos: T | undefined;
  error: ErrorDeAccion | undefined;
  cargando: boolean;
  /** Vuelve a pedir los datos; se llama después de escribir. */
  recargar: () => void;
  /** Segundos que faltan para el reintento automático del tope. Ausente si no se está esperando. */
  espera?: number;
  /** Adelanta ese reintento. Ausente en lecturas armadas a mano. */
  reintentarAhora?: () => void;
}

/**
 * Lee con una acción y vuelve a leer cuando cambia la entrada o se pide `recargar`.
 * Con `id` en null no pide nada (para esperar a tener un dato previo).
 */
export function useAccion<T = unknown>(id: string | null, entrada: unknown = {}): Lectura<T> {
  const clave = id === null ? null : `${id}:${JSON.stringify(entrada)}`;
  const [vuelta, setVuelta] = useState(0);
  const vueltaVista = useRef(0);
  const [estado, setEstado] = useState<EstadoDeLectura<T>>({ clave: null });
  const enFondoRef = useRef(false);
  const yaRef = useRef<(() => void) | null>(null);
  // el aviso «Actualizando» sobrevive a una relectura en vivo: lo suelta la respuesta que llegue, no el cambio de turno
  const llegoRef = useRef<(() => void) | undefined>(undefined);
  useEffect(() => () => llegoRef.current?.(), []);

  useEffect(() => {
    if (id === null || clave === null) return;
    let vigente = true;
    // `recargar` pide de nuevo; el primer pedido y los cambios de entrada pueden compartir la lectura
    const fresco = vuelta !== vueltaVista.current;
    vueltaVista.current = vuelta;
    const enFondo = fresco && enFondoRef.current;
    enFondoRef.current = false;
    if (!fresco) {
      llegoRef.current?.();
      llegoRef.current = undefined;
      void previa<T>(id, entrada).then((g) => {
        if (!vigente || !g || contestada) return;
        llegoRef.current = ganchos?.esperando(g.guardado);
        setEstado((s) => (s.clave === clave ? s : { clave, datos: g.datos }));
      });
    }
    let contestada = false;
    const responder = (s: { datos: T } | { error: ErrorDeAccion }) => {
      contestada = true;
      llegoRef.current?.();
      llegoRef.current = undefined;
      if (vigente) setEstado((previo) => estadoTrasRespuesta(previo, clave, s, enFondo));
    };
    const ciclo = cicloDeLectura<T>({
      // El reintento salta la caché: si no, repetiría el fallo que acaba de llegar.
      pedir: (intento) => leer<T>(id, entrada, intento > 0 || fresco),
      esTope: segundosSiTope,
      alEspera: (segundos) => {
        if (!vigente || enFondo) return;
        setEstado((s) => {
          const mismo = s.clave === clave;
          if (segundos == null) {
            if (!mismo) return s;
            if (s.espera == null && s.error === undefined) return s;
            return { clave, datos: s.datos };
          }
          if (mismo && s.espera === segundos) return s;
          return { clave, datos: mismo ? s.datos : undefined, espera: segundos };
        });
      },
      alExito: (datos) => responder({ datos }),
      alFallo: (e) => responder({ error: falloDeLectura(e) }),
    });
    yaRef.current = () => ciclo.ya();
    return () => {
      vigente = false;
      ciclo.cancelar();
    };
    // `entrada` ya va dentro de `clave`
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clave, vuelta]);

  const recargar = useCallback(() => setVuelta((n) => n + 1), []);
  // un cambio desde otro lado: se lee de nuevo sin soltar lo que ya se ve ni tocar a quien edita
  useEffect(() => {
    if (id === null) return;
    const enFondo = () => {
      enFondoRef.current = true;
      recargar();
    };
    relecturas.add(enFondo);
    return () => void relecturas.delete(enFondo);
  }, [id, recargar]);
  const reintentarAhora = useCallback(() => yaRef.current?.(), []);
  const alDia = estado.clave === clave;
  return {
    datos: alDia ? estado.datos : undefined,
    error: alDia && estado.espera == null ? estado.error : undefined,
    cargando: clave !== null && !alDia,
    espera: alDia ? estado.espera : undefined,
    reintentarAhora,
    recargar,
  };
}
