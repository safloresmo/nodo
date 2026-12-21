import { Link } from "wouter";
import "./ui.css";

/** El volver de las pantallas de segundo nivel: arriba a la izquierda, siempre a su pantalla padre (la jerarquía, no el historial). */
export function Atras({ a, nombre }: { a: string; nombre: string }) {
  return (
    <Link href={a} className="atras" aria-label={`Volver a ${nombre}`}>
      <span aria-hidden="true">‹</span> {nombre}
    </Link>
  );
}
