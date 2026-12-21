import { useState } from "react";
import { Link } from "wouter";
import { accion } from "../lib/api.ts";
import { useSesion } from "../sesion/SesionProvider.tsx";
import { queSeVe, cambioDeSoporte, useSoporte } from "./soporte.ts";
import { lapso, textoDeError } from "./mensajes.ts";

/** Mientras la operadora tiene una sesión de soporte abierta, esta franja está siempre a la vista y es la forma de salir. */
export function FranjaDeSoporte() {
  const { sesion } = useSesion();
  const operadora = sesion.estado === "dentro" && sesion.yo.operador;
  const lectura = useSoporte(operadora, 20_000);
  const [ocupado, setOcupado] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!operadora || sesion.estado !== "dentro") return null;
  const abierta = lectura.datos?.sesiones.find((s) => s.vigente && s.operador === sesion.yo.nombre);
  if (!abierta) return null;

  async function salir() {
    setOcupado(true);
    setError(null);
    try {
      await accion("nucleo.cerrar_soporte", { sesion: abierta!.sesion });
      cambioDeSoporte();
    } catch (x) {
      setError(textoDeError(x, "No se pudo salir del modo soporte."));
    }
    setOcupado(false);
  }

  return (
    <div className="franja-soporte" role="region" aria-label="Modo soporte">
      <p>
        <strong>Estás viendo datos de otra persona, solo lectura.</strong> {queSeVe({ espacio: abierta.espacio, area: abierta.area })} · vence {lapso(abierta.vence)}.
        {error && <span role="alert"> {error}</span>}
      </p>
      <div className="acciones-franja">
        <Link href="/soporte" className="boton enlace-boton">
          Ver datos
        </Link>
        <button type="button" className="boton" disabled={ocupado} onClick={salir}>
          Salir del modo soporte
        </button>
      </div>
    </div>
  );
}
