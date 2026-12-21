import { accion } from "../lib/api.ts";

// Avisos push en este dispositivo.

export interface Dispositivo {
  dispositivo: string;
  etiqueta: string | null;
  huella: string;
  desde: string;
  ultimo_aviso: string | null;
  activo: boolean;
}
export interface Ajustes {
  hora: string;
  apagados: string[];
  con_montos: boolean;
  con_nombres: boolean;
}
export interface ListaDeAvisos {
  clave: string | null;
  dispositivos: Dispositivo[];
  ajustes: Ajustes;
  tipos: { id: string; nombre: string }[];
}

export const aBytes = (b64url: string): Uint8Array<ArrayBuffer> => {
  const t = b64url.replace(/-/g, "+").replace(/_/g, "/");
  const bin = atob(t + "=".repeat((4 - (t.length % 4)) % 4));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
};

/** La huella con la que el servidor reconoce este dispositivo: 16 caracteres hexadecimales del SHA-256 de la dirección. */
export async function huellaDe(endpoint: string): Promise<string> {
  const h = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(endpoint)));
  return [...h.slice(0, 8)].map((x) => x.toString(16).padStart(2, "0")).join("");
}

export type Situacion = "sin_servidor" | "no_admite" | "instalar" | "bloqueado" | "apagado" | "activo";

/**
 * Qué mostrar. En el iPhone los avisos solo existen con la aplicación instalada en la pantalla de inicio (iOS 16.4 o más):
 * en Safari normal el navegador no ofrece `PushManager`, y es justo el caso en que hay que explicar cómo instalarla.
 */
export function situacion(o: { clave: string | null; ios: boolean; instalada: boolean; admite: boolean; permiso: NotificationPermission | "no_hay"; suscrito: boolean }): Situacion {
  if (!o.clave) return "sin_servidor";
  if (o.ios && !o.instalada) return "instalar";
  if (!o.admite) return "no_admite";
  if (o.permiso === "denied") return "bloqueado";
  return o.suscrito && o.permiso === "granted" ? "activo" : "apagado";
}

export const esIOS = (ua = navigator.userAgent, plataforma = navigator.platform, toques = navigator.maxTouchPoints): boolean => /iPhone|iPad|iPod/.test(ua) || (plataforma === "MacIntel" && toques > 1);
export const estaInstalada = (): boolean => (navigator as { standalone?: boolean }).standalone === true || matchMedia("(display-mode: standalone)").matches;
export const admitePush = (): boolean => "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;

/** «iPhone», «Android», «Mac»…: algo corto con lo que reconocer el dispositivo en la lista. */
export function etiquetaDeDispositivo(ua = navigator.userAgent, instalada = estaInstalada()): string {
  const base = /iPhone/.test(ua) ? "iPhone" : /iPad/.test(ua) ? "iPad" : /Android/.test(ua) ? "Android" : /Mac/.test(ua) ? "Mac" : /Windows/.test(ua) ? "Windows" : /Linux/.test(ua) ? "Linux" : "Navegador";
  return instalada ? `${base} · aplicación` : `${base} · navegador`;
}

async function registro(): Promise<ServiceWorkerRegistration> {
  const r = await navigator.serviceWorker.getRegistration("/");
  if (!r) throw new Error("La aplicación aún no está lista para avisos. Recarga la página y vuelve a intentarlo.");
  return r.active ? r : await navigator.serviceWorker.ready;
}

export async function suscripcionActual(): Promise<PushSubscription | null> {
  if (!admitePush()) return null;
  try {
    return await (await registro()).pushManager.getSubscription();
  } catch {
    return null;
  }
}

const iguales = (a: ArrayBuffer | null, b: Uint8Array) => !!a && a.byteLength === b.length && new Uint8Array(a).every((x, i) => x === b[i]);

/** Manda la suscripción al servidor (también reactiva una que se había apagado). */
export async function registrarSuscripcion(sub: PushSubscription): Promise<void> {
  const j = sub.toJSON();
  if (!j.keys?.p256dh || !j.keys.auth) throw new Error("El navegador no dio las claves del aviso.");
  await accion("nucleo.suscribir_avisos", { endpoint: sub.endpoint, p256dh: j.keys.p256dh, auth: j.keys.auth, etiqueta: etiquetaDeDispositivo() });
}

/**
 * Pide el permiso y suscribe este dispositivo. Debe llamarse desde el toque de un botón y sin esperar nada antes:
 * iOS solo concede el permiso en respuesta directa a un gesto.
 */
export async function activarAvisos(clave: string): Promise<void> {
  const permiso = await Notification.requestPermission();
  if (permiso !== "granted") throw new Error(permiso === "denied" ? "Bloqueaste los avisos para Nodo. Cámbialo en los ajustes del teléfono o del navegador." : "No se dio el permiso para los avisos.");
  const reg = await registro();
  const llave = aBytes(clave);
  let sub = await reg.pushManager.getSubscription();
  // una suscripción hecha con otra clave del servidor ya no sirve
  if (sub && !iguales(sub.options.applicationServerKey, llave)) {
    await sub.unsubscribe();
    sub = null;
  }
  sub ??= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: llave });
  await registrarSuscripcion(sub);
}

/** Quita este dispositivo del servidor y del navegador (al salir y desde «Avisos»). Sin avisos activados no hace nada. */
export async function quitarEsteDispositivo(): Promise<void> {
  const sub = await suscripcionActual();
  if (!sub) return;
  const huella = await huellaDe(sub.endpoint);
  const { dispositivos } = await accion<ListaDeAvisos>("nucleo.listar_dispositivos");
  const mio = dispositivos.find((d) => d.huella === huella);
  if (mio) await accion("nucleo.quitar_dispositivo", { dispositivo: mio.dispositivo });
  await sub.unsubscribe();
}
