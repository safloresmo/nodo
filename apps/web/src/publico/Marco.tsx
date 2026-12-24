import type { ReactNode } from "react";
import { BotonOcultar } from "../marco/BotonOcultar.tsx";
import { BotonTema } from "../marco/BotonTema.tsx";
import { Logo } from "../marco/Logo.tsx";
import "../marco/marco.css";
import "../sesion/sesion.css";
import "./publico.css";

/** El marco de las páginas públicas sin sesión: barra con la marca y el tema, y el pie con el aviso de privacidad. */
export function Marco({ children }: { children: ReactNode }) {
  return (
    <div className="marco">
      <header className="barra-superior">
        <span className="marca">
          <Logo />
          nodo
        </span>
        <div className="derecha">
          <BotonOcultar />
          <BotonTema />
        </div>
      </header>
      <main className="contenido" id="contenido" tabIndex={-1}>
        {children}
        <footer className="pie-publico">
          <span>Página compartida con Nodo, solo para leer.</span>
          <a href="/privacidad" rel="noopener noreferrer">
            Aviso de privacidad
          </a>
        </footer>
      </main>
    </div>
  );
}
