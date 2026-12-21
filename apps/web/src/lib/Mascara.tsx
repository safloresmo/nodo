import { PALABRA, PUNTOS } from "./oculto.ts";

/** Los puntos se ven y heredan el tamaño. El nombre accesible es «oculto»: el número no queda en el árbol. */
export function Mascara({ texto, className }: { texto: string; className?: string | undefined }) {
  if (texto !== PALABRA) return className ? <span className={className}>{texto}</span> : <>{texto}</>;
  return (
    <span className={className} aria-label={PALABRA}>
      <span aria-hidden="true">{PUNTOS}</span>
    </span>
  );
}
