import type { ReactNode } from "react";
import { Link } from "wouter";
import { Atras } from "../ui/Atras.tsx";
import "../paginas/paginas.css";
import "./integraciones.css";

/** El esqueleto de cada página de Integraciones: volver al índice, un título y su contenido. */
export function Pagina({ titulo, children }: { titulo: string; children: ReactNode }) {
  return (
    <div className="pagina pagina-int">
      <Atras a="/integraciones" nombre="Integraciones" />
      <h1 className="titulo-pagina">{titulo}</h1>
      {children}
    </div>
  );
}

/** Un id que no está en el catálogo: dice qué pasó y lleva al índice. */
export function NoExiste() {
  return (
    <Pagina titulo="No encontramos esa integración">
      <section className="hoja">
        <p className="gris">La dirección no corresponde a ninguna integración de Nodo. Puede estar mal escrita o ya no existir.</p>
        <p>
          <Link href="/integraciones">Ver todas las integraciones</Link>
        </p>
      </section>
    </Pagina>
  );
}
