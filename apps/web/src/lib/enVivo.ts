import { escrituraReciente, releerTodo } from "./api.ts";

/** Junta los avisos de cambio: espera un poco a que pare la ráfaga y no relee más seguido que `minimoMs`. Lo escrito desde esta pestaña no cuenta. */
export function crearRefresco(o: { releer: () => void; propia: () => boolean; esperaMs?: number; minimoMs?: number }) {
  const { esperaMs = 1_200, minimoMs = 4_000 } = o;
  let t: ReturnType<typeof setTimeout> | undefined;
  let ultimo = -Infinity;
  return {
    aviso() {
      clearTimeout(t);
      t = setTimeout(() => {
        t = undefined;
        if (o.propia()) return;
        ultimo = Date.now();
        o.releer();
      }, Math.max(esperaMs, ultimo + minimoMs - Date.now()));
    },
    parar() {
      clearTimeout(t);
      t = undefined;
    },
  };
}

/** Abre el canal de cambios mientras la pestaña se ve y hay red; devuelve cómo cerrarlo. */
export function iniciarEnVivo(): () => void {
  if (typeof EventSource === "undefined") return () => {};
  const refresco = crearRefresco({ releer: releerTodo, propia: escrituraReciente });
  let canal: EventSource | null = null;
  let reintento: ReturnType<typeof setTimeout> | undefined;
  const cerrar = () => {
    clearTimeout(reintento);
    canal?.close();
    canal = null;
  };
  const abrir = () => {
    if (canal || document.visibilityState !== "visible" || !navigator.onLine) return;
    const es = (canal = new EventSource("/api/v1/cambios"));
    let cortado = false;
    es.addEventListener("cambio", refresco.aviso);
    // el navegador reconecta solo; lo que pasó en el corte se recoge con una lectura
    es.onopen = () => cortado && ((cortado = false), refresco.aviso());
    es.onerror = () => {
      if (es.readyState === EventSource.CONNECTING) return void (cortado = true);
      // la API dijo que no (sesión, tope): se prueba de nuevo más tarde
      canal = null;
      reintento = setTimeout(abrir, 30_000);
    };
  };
  const alVer = () => {
    if (document.visibilityState !== "visible") return cerrar();
    const estaba = canal;
    abrir();
    if (!estaba) refresco.aviso();
  };
  const alConectar = () => {
    abrir();
    refresco.aviso();
  };
  abrir();
  document.addEventListener("visibilitychange", alVer);
  addEventListener("focus", alVer);
  addEventListener("online", alConectar);
  addEventListener("offline", cerrar);
  return () => {
    cerrar();
    refresco.parar();
    document.removeEventListener("visibilitychange", alVer);
    removeEventListener("focus", alVer);
    removeEventListener("online", alConectar);
    removeEventListener("offline", cerrar);
  };
}
