import { useId, useState } from "react";
import { useLocation } from "wouter";
import { ErrorDeAccion, accion } from "../lib/api.ts";
import { descartarOferta, ofertaDescartada } from "../paleta/recientes.ts";
import { useYo } from "../sesion/SesionProvider.tsx";
import { useAreas } from "./areas.tsx";

/** Mientras la persona no tenga el Recetario, una tarjeta que dice qué es y lo activa con un toque. */
export function OfertaRecetario({ alActivar }: { alActivar?: () => void }) {
  const { areas, espacios, recargar } = useAreas();
  const [, ir] = useLocation();
  const [ocupado, setOcupado] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const yo = useYo();
  const [oculta, setOculta] = useState(() => ofertaDescartada(yo.usuario));
  const titulo = useId();
  const personal = espacios.find((e) => e.tipo === "personal")?.espacio;
  if (oculta || !personal || areas.some((a) => a.modulo === "recetario")) return null;

  async function activar() {
    setOcupado(true);
    setError(null);
    try {
      const { area } = await accion<{ area: string }>("recetario.agregar_recetario", { espacio: personal, nombre: "Recetario" });
      await recargar();
      alActivar?.();
      ir(`/a/${area}`);
    } catch (e) {
      setError(e instanceof ErrorDeAccion ? e.message : "No se pudo activar. Inténtalo de nuevo.");
      setOcupado(false);
    }
  }

  return (
    <section className="oferta-recetario" aria-labelledby={titulo}>
      <h2 id={titulo}>Recetario</h2>
      <p>Recetas de todos en Nodo: sube las tuyas, guarda tus favoritas, ajusta las porciones y manda los ingredientes a tu súper.</p>
      {error && (
        <p className="error-formulario" role="alert">
          {error}
        </p>
      )}
      <button type="button" className="boton pri" onClick={activar} disabled={ocupado}>
        {ocupado ? "Activando…" : "Activar Recetario"}
      </button>{" "}
      <button
        type="button"
        className="boton"
        onClick={() => {
          descartarOferta(yo.usuario);
          setOculta(true);
        }}
      >
        Ahora no
      </button>
    </section>
  );
}
