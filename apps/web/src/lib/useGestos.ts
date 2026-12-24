import { useEffect, useRef } from "react";
import { arranca, bloqueado, fijarEje, pasa, type Pieza, resistir, vecino } from "./gestos.ts";

type Gesto = { tipo: "atras" | "tableros" | "hoja"; x: number; y: number; t: number; id: number; eje: "x" | "y" | null; el: HTMLElement };

const pieza = (el: Element): Pieza => {
  const ox = getComputedStyle(el).overflowX;
  return {
    tag: el.tagName,
    sinGestos: el.matches("[data-sin-gestos], [data-orden], .asa, .plano"),
    editable: el instanceof HTMLElement && el.isContentEditable,
    desplazaEnX: (ox === "auto" || ox === "scroll") && el.scrollWidth > el.clientWidth + 1,
  };
};

const soltar = (el: HTMLElement, animar: boolean) => {
  el.style.transition = animar ? "transform 0.2s" : "";
  el.style.transform = "";
};

/**
 * Gestos táctiles de la app instalada: deslizar desde el borde izquierdo vuelve atrás, deslizar en horizontal pasa
 * al tablero vecino y bajar una hoja la cierra. Con movimiento reducido el contenido no sigue al dedo.
 */
export function useGestos(ruta: string) {
  // cuántas pantallas se apilaron desde que abrió la app (una ruta que reemplaza a otra no suma); sin la API de navegación, es lo que hay
  const fondo = useRef({ pasos: 0, largo: history.length });
  useEffect(() => {
    if (history.length > fondo.current.largo) fondo.current.pasos++;
    fondo.current.largo = history.length;
  }, [ruta]);
  useEffect(() => {
    const alAtras = () => (fondo.current.pasos = Math.max(0, fondo.current.pasos - 1));
    addEventListener("popstate", alAtras);
    return () => removeEventListener("popstate", alAtras);
  }, []);

  useEffect(() => {
    let g: Gesto | null = null;
    const instalada = () => matchMedia("(display-mode: standalone)").matches || (navigator as { standalone?: boolean }).standalone === true;
    const quieto = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
    const hayAtras = () => ((window as { navigation?: { canGoBack: boolean } }).navigation?.canGoBack ?? fondo.current.pasos > 0);

    const abajo = (e: PointerEvent) => {
      g = null;
      // un toque que empieza sobre un dibujo (svg) también es del contenido
      if (!e.isPrimary || !(e.target instanceof Element)) return;
      const cadena: Element[] = [];
      for (let n: Element | null = e.target; n; n = n.parentElement) cadena.push(n);
      // en el borde izquierdo el atrás gana a cualquier carrusel que llegue hasta ahí
      const piezas = cadena.map(pieza).map((p) => (e.clientX <= 24 ? { ...p, desplazaEnX: false } : p));
      if (e.pointerType !== "touch" || bloqueado(piezas)) return;
      const hoja = e.target.closest<HTMLElement>("dialog[open]");
      const base = { x: e.clientX, y: e.clientY, t: e.timeStamp, id: e.pointerId, eje: null };
      if (hoja) {
        if (matchMedia("(max-width: 700px)").matches && !document.documentElement.hasAttribute("data-teclado")) g = { ...base, tipo: "hoja", el: hoja };
        return;
      }
      const contenido = document.getElementById("contenido");
      if (!contenido || document.querySelector("dialog[open]")) return;
      if (e.clientX <= 24) {
        // en el navegador, su propio gesto del borde ya vuelve atrás: el nuestro solo hace falta instalada
        if (instalada() && arranca(e.pointerType, e.clientX, true) && hayAtras()) g = { ...base, tipo: "atras", el: contenido };
      } else if (document.querySelector("nav[data-pestanas] [aria-current='page']")) g = { ...base, tipo: "tableros", el: contenido };
    };

    const mover = (e: PointerEvent) => {
      if (!g || e.pointerId !== g.id) return;
      const dx = e.clientX - g.x;
      const dy = e.clientY - g.y;
      g.eje ??= fijarEje(dx, dy);
      if (!g.eje) return;
      // la dirección equivocada es del navegador: el scroll sigue normal
      const buena = g.tipo === "hoja" ? g.eje === "y" && dy > 0 && g.el.scrollTop === 0 : g.eje === "x" && (g.tipo === "tableros" || dx > 0);
      if (!buena) return void (g = null);
      if (g.tipo !== "tableros" && !quieto()) {
        g.el.style.transition = "";
        g.el.style.transform = g.tipo === "atras" ? `translateX(${resistir(dx)}px)` : `translateY(${resistir(dy)}px)`;
      }
    };

    const arriba = (e: PointerEvent) => {
      if (!g || e.pointerId !== g.id) return;
      const { tipo, el, eje, t, x, y } = g;
      g = null;
      const dx = e.clientX - x;
      const dy = e.clientY - y;
      const ms = e.timeStamp - t;
      soltar(el, !quieto());
      if (!eje) return;
      if (tipo === "atras" && pasa(dx, innerWidth, ms)) history.back();
      else if (tipo === "hoja" && pasa(dy, el.offsetHeight, ms)) {
        // las hojas con su propio «cancel» lo atienden; las que no, se cierran aquí
        if (el.dispatchEvent(new Event("cancel", { cancelable: true }))) (el as HTMLDialogElement).close();
      }
      else if (tipo === "tableros" && pasa(Math.abs(dx), innerWidth / 2, ms)) {
        const enlaces = [...(document.querySelector("nav[data-pestanas] [aria-current='page']")?.closest("nav")?.querySelectorAll<HTMLAnchorElement>("a") ?? [])];
        const actual = enlaces.find((a) => a.getAttribute("aria-current") === "page");
        const destino = actual && vecino(enlaces.map((a) => a.href), actual.href, dx);
        enlaces.find((a) => a.href === destino)?.click();
      }
    };

    const cancelado = () => {
      if (g) soltar(g.el, false);
      g = null;
    };
    // bajar una hoja (o el atrás sobre un carrusel) tiene dueño: sin esto el navegador se queda el gesto como scroll y cancela el puntero
    const tocar = (e: TouchEvent) => g && ((g.tipo === "hoja" && g.eje === "y") || (g.tipo === "atras" && g.eje === "x")) && e.cancelable && e.preventDefault();

    document.addEventListener("pointerdown", abajo);
    document.addEventListener("pointermove", mover);
    document.addEventListener("pointerup", arriba);
    document.addEventListener("pointercancel", cancelado);
    document.addEventListener("touchmove", tocar, { passive: false });
    return () => {
      document.removeEventListener("pointerdown", abajo);
      document.removeEventListener("pointermove", mover);
      document.removeEventListener("pointerup", arriba);
      document.removeEventListener("pointercancel", cancelado);
      document.removeEventListener("touchmove", tocar);
    };
  }, []);
}
