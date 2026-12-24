import { useEffect, useLayoutEffect, useRef } from "react";

// se registra al cargar el módulo, antes que el enrutador: así la marca de «vino de atrás» ya está puesta cuando él renderiza
// se guarda la ruta a la que se volvió, no un tiempo: en un teléfono lento la pantalla puede tardar en pintarse
let rutaAtras: string | null = null;
addEventListener("popstate", () => (rutaAtras = location.pathname));

/**
 * Una pantalla nueva empieza arriba; al volver atrás (popstate) se restaura la posición que tenía esa ruta.
 * Un solo lugar para todo el marco: el navegador no restaura por su cuenta (`scrollRestoration = "manual"`).
 */
export function useScrollDeRuta(ruta: string) {
  const guardadas = useRef(new Map<string, number>());
  const restaurando = useRef(false);
  const primera = useRef(true);
  const anterior = useRef(ruta);

  useEffect(() => {
    history.scrollRestoration = "manual";
    const scroll = () => !restaurando.current && guardadas.current.set(location.pathname, scrollY);
    addEventListener("scroll", scroll, { passive: true });
    return () => removeEventListener("scroll", scroll);
  }, []);

  useLayoutEffect(() => {
    if (primera.current) return void (primera.current = false);
    const atras = rutaAtras === location.pathname;
    rutaAtras = null;
    // aquí la pantalla nueva ya está en el DOM y el navegador pudo recortar scrollY a 0 al encoger la página: solo se usa si esa ruta no guardó nada
    if (!atras && anterior.current !== ruta && !guardadas.current.has(anterior.current)) guardadas.current.set(anterior.current, scrollY);
    anterior.current = ruta;
    // una pantalla a la que se llega de frente empieza arriba: lo guardado de una visita anterior ya no vale
    if (!atras) guardadas.current.delete(location.pathname);
    const destino = atras ? (guardadas.current.get(location.pathname) ?? 0) : 0;
    scrollTo(0, destino);
    if (!destino) return;
    // el contenido puede llegar después (y en un teléfono lento tarda): se insiste hasta 1.5 s a que la página alcance la altura
    restaurando.current = true;
    const hasta = performance.now() + 1500;
    let id = 0;
    const intentar = () => {
      scrollTo(0, destino);
      if (Math.abs(scrollY - destino) > 1 && performance.now() < hasta) id = requestAnimationFrame(intentar);
      else restaurando.current = false;
    };
    id = requestAnimationFrame(intentar);
    return () => (cancelAnimationFrame(id), void (restaurando.current = false));
  }, [ruta]);
}
