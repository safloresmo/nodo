import { type MutableRefObject, useEffect, useRef } from "react";

// El reloj de cuenta regresiva que comparten Recetario y Salud: corre contra su hora de fin (no suma intervalos), así no se
// atrasa con la pantalla dormida ni con la pestaña en segundo plano.

/** Milisegundos que faltan: hasta `fin`, o `resto` mientras está en pausa (`fin` null). */
export const faltan = (r: { fin: number | null; resto: number }, ahora: number) => (r.fin == null ? r.resto : Math.max(0, r.fin - ahora));

export function formato(ms: number) {
  const t = Math.ceil(ms / 1000);
  const h = Math.floor(t / 3600);
  const m = String(Math.floor((t % 3600) / 60)).padStart(h ? 2 : 1, "0");
  return `${h ? `${h}:` : ""}${m}:${String(t % 60).padStart(2, "0")}`;
}

/** Sonido corto sin archivos; si el navegador no deja, no pasa nada. */
export function pitar(ctx: AudioContext | null) {
  try {
    if (ctx) {
      for (let i = 0; i < 3; i++) {
        const o = ctx.createOscillator();
        const g = ctx.createGain();
        const t = ctx.currentTime + i * 0.35;
        o.frequency.value = 880;
        g.gain.setValueAtTime(0.2, t);
        g.gain.exponentialRampToValueAtTime(0.001, t + 0.25);
        o.connect(g).connect(ctx.destination);
        o.start(t);
        o.stop(t + 0.25);
      }
    }
    navigator.vibrate?.([300, 150, 300]);
  } catch {
    /* sin sonido ni vibración */
  }
}

/** Se llama con un toque: antes el navegador no deja sonar. Sin soporte, el audio queda en null. */
export function prepararAudio(audio: MutableRefObject<AudioContext | null>) {
  try {
    audio.current ??= new AudioContext();
    void audio.current.resume();
  } catch {
    audio.current = null;
  }
}

/** Llama a `revisar` cada 250 ms y al volver a la pestaña; cierra el audio al salir. */
export function useRevisar(revisar: () => void, audio: MutableRefObject<AudioContext | null>) {
  const ultima = useRef(revisar);
  ultima.current = revisar;
  useEffect(() => {
    const f = () => ultima.current();
    const i = setInterval(f, 250);
    document.addEventListener("visibilitychange", f);
    return () => {
      clearInterval(i);
      document.removeEventListener("visibilitychange", f);
      void audio.current?.close().catch(() => {});
    };
  }, [audio]);
}
