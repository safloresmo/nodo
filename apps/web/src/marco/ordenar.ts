import { type PointerEvent as EventoPuntero, type RefObject, useCallback, useEffect, useLayoutEffect, useRef } from "react";

// Reordenar listas con eventos de puntero (el arrastre nativo de HTML no existe con el dedo). Las piezas llevan
// `data-orden="<id>"`; mientras se arrastra solo se mueven con `transform`, y al soltar se avisa con el orden nuevo.

export type Eje = "x" | "y";
const UMBRAL = 5;
const MS = 160;
const sinMovimiento = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

/** La lista con `id` un lugar antes (-1) o después (+1); null si ya está en el borde. */
export function moverUno(ids: string[], id: string, paso: -1 | 1): string[] | null {
  const i = ids.indexOf(id);
  const j = i + paso;
  if (i < 0 || j < 0 || j >= ids.length) return null;
  const nueva = [...ids];
  [nueva[i], nueva[j]] = [nueva[j]!, nueva[i]!];
  return nueva;
}

/** Alt+Shift+flecha mueve la pieza enfocada: izquierda o arriba, antes; derecha o abajo, después. */
export function pasoDeTeclado(e: { key: string; altKey: boolean; shiftKey: boolean; ctrlKey: boolean; metaKey: boolean }): -1 | 1 | 0 {
  if (!e.altKey || !e.shiftKey || e.ctrlKey || e.metaKey) return 0;
  return e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : 0;
}

// Al reordenar, React mueve el nodo y el foco se pierde: se pide devolverlo y lo hace la siguiente pintura.
let focoPendiente: string | null = null;
export const pedirFoco = (id: string) => void (focoPendiente = id);
export function useFocoTrasMover(dependencia: unknown) {
  useLayoutEffect(() => {
    if (!focoPendiente) return;
    const id = focoPendiente;
    focoPendiente = null;
    const visibles = [...document.querySelectorAll<HTMLElement>(`[data-foco="${id}"]`)].filter((el) => el.getClientRects().length > 0);
    // si la pieza pasó a un menú cerrado, el foco va a quien lo abre
    (visibles[0] ?? document.querySelector<HTMLElement>("[data-foco-mas]"))?.focus();
  }, [dependencia]);
}

/** Devuelve el manejador de `pointerdown` de cada pieza; `alSoltar` recibe los ids del contenedor en el orden nuevo y cuál se movió. */
export function useArrastre(contenedor: RefObject<HTMLElement | null>, eje: Eje, alSoltar: (ids: string[], movida: string) => void, desplazador?: RefObject<HTMLElement | null>) {
  const limpiar = useRef<(() => void) | null>(null);
  useEffect(() => () => limpiar.current?.(), []);
  const alSoltarRef = useRef(alSoltar);
  alSoltarRef.current = alSoltar;

  return useCallback(
    (id: string) => (e: EventoPuntero<HTMLElement>) => {
      const raiz = contenedor.current;
      if (!raiz || (e.pointerType === "mouse" && e.button !== 0) || !e.isPrimary) return;
      limpiar.current?.();
      const piezas = [...raiz.querySelectorAll<HTMLElement>("[data-orden]")];
      const ids = piezas.map((p) => p.dataset.orden!);
      const de = ids.indexOf(id);
      if (de < 0 || piezas.length < 2) return;
      const [ini, tam] = eje === "x" ? (["left", "width"] as const) : (["top", "height"] as const);
      const cajas = piezas.map((p) => p.getBoundingClientRect());
      const inicio = cajas.map((c) => c[ini]);
      const medida = cajas.map((c) => c[tam]);
      const hueco = cajas.length > 1 ? Math.max(0, inicio[1]! - inicio[0]! - medida[0]!) : 0;
      const centros = inicio.map((x, i) => x + medida[i]! / 2);
      const origen = eje === "x" ? e.clientX : e.clientY;
      const donde = desplazador?.current;
      const scroll0 = donde?.scrollTop ?? 0;
      const arrastrada = piezas[de]!;
      let puntero = origen;
      let moviendo = false;
      let destino = de;
      let delta = 0;
      let raf = 0;

      const posicion = () => puntero - origen + ((donde?.scrollTop ?? 0) - scroll0);
      const colocar = () => {
        delta = posicion();
        const centro = centros[de]! + delta;
        destino = centros.filter((c, i) => i !== de && c < centro).length;
        piezas.forEach((p, i) => {
          if (i === de) return;
          const paso = medida[de]! + hueco;
          const corre = de < destino && i > de && i <= destino ? -paso : de > destino && i >= destino && i < de ? paso : 0;
          p.style.transform = corre ? (eje === "x" ? `translateX(${corre}px)` : `translateY(${corre}px)`) : "";
        });
        arrastrada.style.transform = eje === "x" ? `translateX(${delta}px)` : `translateY(${delta}px)`;
      };
      const empezar = () => {
        moviendo = true;
        raiz.classList.add("ordenando");
        arrastrada.classList.add("arrastrando");
        piezas.forEach((p, i) => i !== de && (p.style.transition = sinMovimiento() ? "none" : `transform ${MS}ms var(--salida)`));
        // tocar el borde de la pantalla desplaza la lista mientras se arrastra
        if (donde) {
          const vuelta = () => {
            const r = donde.getBoundingClientRect();
            const y = lastY;
            const v = y < r.top + 56 ? -10 : y > r.bottom - 56 ? 10 : 0;
            if (v) {
              donde.scrollTop += v;
              colocar();
            }
            raf = requestAnimationFrame(vuelta);
          };
          raf = requestAnimationFrame(vuelta);
        }
      };
      let lastY = e.clientY;
      const mover = (m: PointerEvent) => {
        if (m.pointerId !== e.pointerId) return;
        puntero = eje === "x" ? m.clientX : m.clientY;
        lastY = m.clientY;
        if (!moviendo) {
          if (Math.abs(puntero - origen) < UMBRAL) return;
          empezar();
        }
        m.preventDefault();
        colocar();
      };
      const restaurar = () => {
        cancelAnimationFrame(raf);
        raiz.classList.remove("ordenando");
        for (const p of piezas) {
          p.classList.remove("arrastrando");
          p.style.transform = "";
          p.style.transition = "";
        }
        window.removeEventListener("pointermove", mover);
        window.removeEventListener("pointerup", soltar);
        window.removeEventListener("pointercancel", cancelar);
        window.removeEventListener("keydown", tecla);
        limpiar.current = null;
      };
      const soltar = (u: PointerEvent) => {
        if (u.pointerId !== e.pointerId) return;
        if (!moviendo) return restaurar();
        // el clic que sigue a un arrastre no debe abrir el enlace
        const frenar = (c: Event) => (c.preventDefault(), c.stopPropagation());
        window.addEventListener("click", frenar, { capture: true, once: true });
        setTimeout(() => window.removeEventListener("click", frenar, { capture: true }), 0);
        cancelAnimationFrame(raf);
        const nueva = [...ids];
        nueva.splice(de, 1);
        nueva.splice(destino, 0, id);
        const cambio = destino !== de;
        const fin = () => {
          restaurar();
          if (cambio) alSoltarRef.current(nueva, id);
        };
        if (sinMovimiento()) return fin();
        // la pieza se asienta en su lugar; las demás ya están ahí
        const lo = Math.min(de, destino);
        const hi = Math.max(de, destino);
        let recorrido = 0;
        for (let i = lo; i <= hi; i++) if (i !== de) recorrido += medida[i]! + hueco;
        const asentar = (destino > de ? 1 : -1) * recorrido;
        arrastrada.style.transition = `transform ${MS}ms var(--salida)`;
        arrastrada.style.transform = eje === "x" ? `translateX(${asentar}px)` : `translateY(${asentar}px)`;
        limpiar.current = () => (clearTimeout(reloj), fin());
        const reloj = setTimeout(fin, MS + 20);
      };
      const cancelar = (c: PointerEvent) => c.pointerId === e.pointerId && restaurar();
      const tecla = (k: KeyboardEvent) => k.key === "Escape" && restaurar();
      window.addEventListener("pointermove", mover, { passive: false });
      window.addEventListener("pointerup", soltar);
      window.addEventListener("pointercancel", cancelar);
      window.addEventListener("keydown", tecla);
      limpiar.current = restaurar;
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        /* sin captura la ventana sigue recibiendo los eventos */
      }
    },
    [contenedor, eje, desplazador],
  );
}
