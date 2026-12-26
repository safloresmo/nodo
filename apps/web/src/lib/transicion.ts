import type { MouseEvent } from "react";
import { flushSync } from "react-dom";

// Abrir una losa: la losa, su objeto y su título se vuelven la cabecera de la pantalla que abren (View Transitions). Donde el navegador
// no las tiene, con movimiento reducido o con una tecla de abrir aparte (Ctrl, ⌘, Mayús), se navega como siempre.

const ESPERA_MS = 350;

/** Espera, a lo más ESPERA_MS, a que la pantalla nueva monte su losa con su objeto; así la foto de llegada ya la trae (si tarda más,
 * solo el título viaja y lo demás se funde). Con temporizador y no con
 * requestAnimationFrame: mientras la transición prepara la llegada el navegador no pinta cuadros. */
function aQueLlegue(): Promise<void> {
  const fin = performance.now() + ESPERA_MS;
  return new Promise((listo) => {
    const mira = () => (document.querySelector(".pagina-area .hoja.pat .objeto") || performance.now() > fin ? listo() : setTimeout(mira, 16));
    mira();
  });
}

export function abrirLosa(e: MouseEvent<HTMLElement>, ir: (a: string) => void, a: string) {
  if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
  if (!document.startViewTransition || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const losa = e.currentTarget.closest<HTMLElement>(".vistazo");
  if (!losa) return;
  e.preventDefault();
  const partes: [HTMLElement | SVGElement | null, string][] = [[losa, "losa"], [losa.querySelector<SVGElement>(".objeto"), "objeto-losa"], [losa.querySelector("h2"), "titulo-losa"]];
  for (const [el, nombre] of partes) if (el) el.style.viewTransitionName = nombre;
  const raiz = document.documentElement;
  raiz.classList.add("abre-losa");
  const t = document.startViewTransition(async () => {
    flushSync(() => ir(a));
    // si la de Inicio sigue montada un momento, que no se lleve los nombres: dos con el mismo nombre anulan la transición
    for (const [el] of partes) if (el) el.style.viewTransitionName = "";
    await aQueLlegue();
  });
  void t.finished.finally(() => raiz.classList.remove("abre-losa"));
}
