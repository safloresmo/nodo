import { type ComponentProps, type ComponentType, type ElementType, createElement, lazy, useState } from "react";

const alToque: (() => Promise<unknown>)[] = [];

/**
 * Una hoja o diálogo que se abre con un toque: su código se baja aparte, y `precargarAlToque` lo trae cuando la pantalla queda libre.
 * Si ya bajó, se pinta en el mismo instante: `lazy` esperaría un turno (React lo alarga hasta 300 ms) y la hoja podría abrirse
 * encima de otra que la persona ya abrió.
 */
export function perezoso<T extends ComponentType<any>>(carga: () => Promise<T>) {
  let listo: T | null = null;
  const precargar = () => carga().then((c) => (listo = c));
  const Espera = lazy(() => precargar().then((c) => ({ default: c })));
  alToque.push(precargar);
  function Perezoso(props: ComponentProps<T>) {
    // se elige una vez por montaje: cambiar de componente a media vida borraría lo escrito
    const [Componente] = useState<ElementType>(() => listo ?? Espera);
    return createElement(Componente, props);
  }
  return Object.assign(Perezoso, { precargar });
}

/** Al quedar libre el navegador baja, una por una, las hojas que se abren con un toque; sin red, el trabajador de servicio ya las tiene. */
export function precargarAlToque(): () => void {
  const libre = (f: () => void) => (typeof requestIdleCallback === "function" ? requestIdleCallback(f) : setTimeout(f, 1500));
  let vigente = true;
  const siguiente = (i: number) => {
    if (!vigente || i >= alToque.length) return;
    libre(() => void alToque[i]!().catch(() => {}).finally(() => siguiente(i + 1)));
  };
  siguiente(0);
  return () => {
    vigente = false;
  };
}
