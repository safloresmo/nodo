import { useSyncExternalStore } from "react";
import { accion, enlazarLecturas, olvidarLecturas } from "../lib/api.ts";
import { almacen } from "./almacen.ts";
import { type Renglon, confirmar, descartar, encolar, enviarCola, listar, reintentar } from "./cola.ts";
import { compactar, guardarLectura, leerGuardada, sePintaAntes, soltarLecturasAjenas } from "./lecturas.ts";
import { hayAlgoSinGuardar } from "./sinGuardar.ts";

// Lo que une las piezas puras con la página: el estado que pinta la franja, cuándo se manda la cola
// y cómo se enchufan las lecturas guardadas a `leer()`. iOS no ofrece sincronización en segundo plano:
// la cola se manda cuando la página está abierta (al abrir, al volver la red, al volver a la pestaña, cada 30 s).

export interface Estado {
  persona: string | null;
  /** La última llamada a Nodo no llegó. */
  sinRed: boolean;
  /** Se pintó algo guardado: la hora (ms) de la lectura más vieja usada. */
  datosDe: number | null;
  /** Se pintó algo guardado a esta hora y la respuesta está tardando. */
  actualizandoDe: number | null;
  renglones: Renglon[];
  enviando: boolean;
  versionNueva: boolean;
  hoja: boolean;
}

let estado: Estado = { persona: null, sinRed: false, datosDe: null, actualizandoDe: null, renglones: [], enviando: false, versionNueva: false, hoja: false };
const oyentes = new Set<() => void>();
const poner = (p: Partial<Estado>) => {
  estado = { ...estado, ...p };
  oyentes.forEach((f) => f());
};
const suscribir = (f: () => void) => (oyentes.add(f), () => void oyentes.delete(f));
export const useSinConexion = (): Estado => useSyncExternalStore(suscribir, () => estado);
export const verEstado = (): Estado => estado;
export const abrirHoja = (hoja: boolean): void => poner({ hoja });

/** Quien pinta la pantalla actual vuelve a leer (lo registra el marco). */
let alVolver: (() => void) | null = null;
/** Quien quiere enterarse de que la cola mandó algo (el marco avisa y vuelve a leer). */
const alEnviar = new Set<(n: number) => void>();
export const alEnviarCola = (f: (n: number) => void): (() => void) => (alEnviar.add(f), () => void alEnviar.delete(f));
export const alVolverALeer = (f: (() => void) | null): void => void (alVolver = f);

/** ¿Hay red? Lo llama `lib/api.ts` en cada respuesta. Al volver, lo guardado que se pintó se renueva si no hay nada escrito a medias. */
export function marcarRed(ok: boolean): void {
  if (!ok) return estado.sinRed ? undefined : poner({ sinRed: true });
  if (!estado.sinRed && estado.datosDe === null) return;
  poner({ sinRed: false });
  void enviarAhora(true);
  if (estado.datosDe !== null) renovar();
}

/** Vuelve a leer la pantalla. Con algo escrito a medias no lo hace y devuelve false: la persona decide cuándo. */
export function renovar(): boolean {
  if (hayAlgoSinGuardar()) return false;
  poner({ datosDe: null });
  olvidarLecturas();
  alVolver?.();
  return true;
}

const reloj = () => Date.now();
const candado = <T>(f: () => Promise<T>): Promise<T> => (navigator.locks ? (navigator.locks.request("nodo-cola", f) as unknown as Promise<T>) : f());
let persona: string | null = null;

/**
 * La aplicación abre con la última persona guardada mientras el servidor dice quién es de verdad. Hasta que lo confirma,
 * nada se manda ni se guarda a su nombre.
 */
let confirmada: string | null = null;
let porGuardar: (() => void)[] = [];
export function confirmarPersona(quien: string | null): void {
  confirmada = quien;
  const esperaban = porGuardar;
  porGuardar = [];
  if (!quien) return;
  esperaban.forEach((f) => f());
  void enviarAhora(true);
}

/** En la vista de soporte los datos son de otra persona: ni se guardan ni se pinta lo propio en su lugar. */
const enSoporte = () => location.pathname.startsWith("/soporte");

const TARDA_MS = 1_200;
const enCamino = new Set<{ guardado: number }>();
let aviso: ReturnType<typeof setTimeout> | undefined;
function esperando(guardado: number): () => void {
  const una = { guardado };
  enCamino.add(una);
  aviso ??= setTimeout(() => poner({ actualizandoDe: Math.min(...[...enCamino].map((e) => e.guardado)) }), TARDA_MS);
  return () => {
    if (!enCamino.delete(una) || enCamino.size) return;
    clearTimeout(aviso);
    aviso = undefined;
    if (estado.actualizandoDe !== null) poner({ actualizandoDe: null });
  };
}

async function refrescarLista(): Promise<void> {
  if (persona) poner({ renglones: await listar(almacen(), persona) });
}

/** Manda lo pendiente. `forzar`: sin esperar el turno de reintento (al abrir, al volver la red, «Enviar ahora»). */
export async function enviarAhora(forzar = true): Promise<void> {
  if (!persona || persona !== confirmada || estado.enviando) return;
  const quien = persona;
  poner({ enviando: true });
  try {
    const r = await candado(() => enviarCola({ alm: almacen(), persona: quien, enviar: accion, forzar }));
    if (r.enviados) {
      olvidarLecturas();
      alEnviar.forEach((f) => f(r.enviados));
    }
  } catch {
    // el almacén no respondió: lo pendiente sigue guardado y se intenta en la próxima
  } finally {
    poner({ enviando: false });
    await refrescarLista().catch(() => {});
  }
}

export async function dejarParaDespues(accionId: string, entrada: Record<string, unknown>, resumen: Renglon["resumen"]): Promise<Renglon> {
  if (!persona) throw new Error("sin sesión");
  const r = await encolar(almacen(), { persona, accion: accionId, entrada, resumen, ahora: reloj() });
  await refrescarLista();
  return r;
}

export const quitarRenglon = async (id: string): Promise<void> => (await descartar(almacen(), id), refrescarLista());
export const reintentarRenglon = async (id: string): Promise<void> => (await reintentar(almacen(), id), await refrescarLista(), void enviarAhora(true));
export async function confirmarRenglon(id: string): Promise<void> {
  const s = await candado(() => confirmar(almacen(), id, accion));
  if (s === "ok") {
    olvidarLecturas();
    alEnviar.forEach((f) => f(1));
  }
  await refrescarLista();
}

/** El navegador pidió la persona que abrió la aplicación sin red: se guardó la última vez que hubo. */
export const guardarYo = (yo: unknown): Promise<void> => almacen().poner("meta", "yo", yo).catch(() => {});
export const olvidarYo = (): Promise<void> => almacen().quitar("meta", "yo").catch(() => {});
export const yoGuardado = <T>(): Promise<T | undefined> => almacen().ver<T>("meta", "yo").catch(() => undefined);

/** Todo lo guardado en este teléfono, incluida la cola: solo tras «Salir» (con la cola ya enviada o descartada). */
export async function olvidarTodo(): Promise<void> {
  await almacen().vaciar();
  try {
    localStorage.removeItem("nodo.precalentado"); // lo guardado ya no está: la próxima sesión vuelve a precalentar
    for (const k of Object.keys(localStorage)) if (k.startsWith("nodo.recetario.borrador.")) localStorage.removeItem(k); // el borrador de una receta es de la persona
  } catch {
    // sin almacenamiento no hay marca que quitar
  }
  navigator.serviceWorker?.controller?.postMessage({ tipo: "salir" });
  poner({ persona: null, renglones: [], datosDe: null, sinRed: false });
}

/** Se llama con la persona que tiene la sesión abierta; devuelve cómo parar. */
export function iniciarMotor(quien: string): () => void {
  persona = quien;
  poner({ persona: quien });
  const alm = almacen();
  let compactando: ReturnType<typeof setTimeout> | undefined;
  enlazarLecturas({
    guardar: (id, entrada, datos) => {
      if (enSoporte()) return;
      const leida = reloj();
      const guardar = () =>
        void guardarLectura(alm, quien, id, entrada, datos, leida)
          .then((g) => {
            if (!g) return;
            clearTimeout(compactando);
            compactando = setTimeout(() => void compactar(alm, quien, reloj()).catch(() => {}), 5_000);
          })
          .catch(() => {});
      if (confirmada === quien) guardar();
      else porGuardar.push(() => confirmada === quien && guardar());
    },
    respaldo: async (id, entrada) => {
      const g = await leerGuardada(alm, quien, id, entrada, reloj()).catch(() => undefined);
      if (g) poner({ datosDe: estado.datosDe === null ? g.guardado : Math.min(estado.datosDe, g.guardado), sinRed: true });
      return g && { datos: g.datos };
    },
    previa: async (id, entrada) => (sePintaAntes(id, entrada) && !enSoporte() ? leerGuardada(alm, quien, id, entrada, reloj()).catch(() => undefined) : undefined),
    esperando,
    red: marcarRed,
  });
  void soltarLecturasAjenas(alm, quien)
    .then((cambio) => {
      // otra persona en este teléfono: los avisos de la anterior que siguen en pantalla se cierran
      if (cambio) navigator.serviceWorker?.controller?.postMessage({ tipo: "salir" });
      return compactar(alm, quien, reloj());
    })
    .catch(() => {});
  void refrescarLista().then(() => enviarAhora(true));

  const alVolverAVer = () => document.visibilityState === "visible" && void enviarAhora(true);
  // el navegador avisa «online» antes de que la red responda de verdad: si el primer intento falla, se insiste pronto
  let insistir: ReturnType<typeof setTimeout>[] = [];
  const alConectar = () => {
    insistir.forEach(clearTimeout);
    void enviarAhora(true);
    insistir = [2_000, 5_000, 12_000].map((ms) => setTimeout(() => estado.renglones.some((r) => r.estado === "pendiente") && void enviarAhora(true), ms));
  };
  const alDesconectar = () => poner({ sinRed: true });
  addEventListener("online", alConectar);
  addEventListener("offline", alDesconectar);
  addEventListener("pageshow", alVolverAVer);
  document.addEventListener("visibilitychange", alVolverAVer);
  // los renglones que esperan su turno de reintento
  const turno = setInterval(() => document.visibilityState === "visible" && estado.renglones.some((r) => r.estado === "pendiente") && void enviarAhora(false), 30_000);
  return () => {
    persona = null;
    enlazarLecturas(null);
    clearTimeout(compactando);
    clearInterval(turno);
    insistir.forEach(clearTimeout);
    removeEventListener("online", alConectar);
    removeEventListener("offline", alDesconectar);
    removeEventListener("pageshow", alVolverAVer);
    document.removeEventListener("visibilitychange", alVolverAVer);
    poner({ persona: null, renglones: [] });
  };
}

// ---- versión nueva de la aplicación ----
let activarVersion: (() => void) | null = null;
export function anunciarVersion(activar: () => void): void {
  activarVersion = activar;
  poner({ versionNueva: true });
}
/** «Actualizar»: false si hay algo escrito a medias (se pide terminarlo; la recarga la hace el cambio de versión). */
export function actualizarVersion(): boolean {
  if (hayAlgoSinGuardar()) return false;
  activarVersion?.();
  return true;
}
