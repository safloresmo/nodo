import { type ReactNode, useState } from "react";
import { useYo } from "../sesion/SesionProvider.tsx";

const llave = (usuario: string, clave: string) => `nodo.oferta-plegada.${usuario}.${clave}`;
const leer = (k: string) => {
  try {
    return localStorage.getItem(k) === "1";
  } catch {
    return false;
  }
};

/** Una tarjeta de «Activar» que se pliega con «Ahora no» y lo recuerda por persona y por área; plegada deja una línea para reabrirla. */
export function OfertaPlegable({ clave, titulo, children }: { clave: string; titulo: string; children: (ahoraNo: ReactNode) => ReactNode }) {
  const { usuario } = useYo();
  const k = llave(usuario, clave);
  const [plegada, setPlegada] = useState(() => leer(k));
  const poner = (v: boolean) => {
    try {
      if (v) localStorage.setItem(k, "1");
      else localStorage.removeItem(k);
    } catch {
      // sin almacenamiento, solo dura esta visita
    }
    setPlegada(v);
  };
  if (plegada)
    return (
      <button type="button" className="enlace-texto gris oferta-plegada" onClick={() => poner(false)}>
        {titulo}: activar cuando quieras
      </button>
    );
  return (
    <>
      {children(
        <button type="button" className="boton" onClick={() => poner(true)}>
          Ahora no
        </button>,
      )}
    </>
  );
}
