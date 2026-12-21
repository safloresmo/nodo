import { useState } from "react";
import { Link, useLocation } from "wouter";
import { ErrorDeAccion, accion } from "../lib/api.ts";
import { esTopeDeMinuto } from "../lib/reintento.ts";
import { Cargando, ErrorCarga, EsperaDeTope } from "../ui/Estados.tsx";
import { useSesion } from "./SesionProvider.tsx";
import "./sesion.css";

/** Acepta el enlace y devuelve a dónde ir: la primera área visible de ese espacio o, si no hay, el inicio. */
export async function aceptarYDestino(token: string): Promise<string> {
  const { espacio } = await accion<{ espacio: string }>("nucleo.aceptar_invitacion", { token });
  try {
    const { areas } = await accion<{ areas: { area: string; espacio_id: string }[] }>("nucleo.listar_areas");
    const primera = areas.find((a) => a.espacio_id === espacio);
    return primera ? `/a/${primera.area}` : "/";
  } catch {
    return "/";
  }
}

export function Invitacion({ token }: { token: string }) {
  const { sesion, recargar, reintentarAhora } = useSesion();
  const [, ir] = useLocation();
  const [error, setError] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);

  async function entrar() {
    setOcupado(true);
    setError(null);
    try {
      // esta página va fuera del marco: al montarse de nuevo, él vuelve a leer las áreas
      ir(await aceptarYDestino(token), { replace: true });
    } catch (e) {
      setError(e instanceof ErrorDeAccion ? e.message : "No se pudo aceptar la invitación.");
      setOcupado(false);
    }
  }

  const aqui = `/invitacion/${encodeURIComponent(token)}`;
  return (
    <div className="pagina-acceso">
      <h1 className="titulo-pagina">Invitación</h1>
      {sesion.estado === "cargando" && <Cargando que="tu sesión" />}
      {sesion.estado === "esperando" && <EsperaDeTope segundos={sesion.segundos} ahora={reintentarAhora} />}
      {sesion.estado === "error" &&
        (esTopeDeMinuto(sesion.error.message) ? (
          <ErrorCarga que="tu sesión" error={sesion.error} reintentar={() => void recargar()} />
        ) : (
          <div className="estado" role="alert">
            <p>No se pudo revisar tu sesión. </p>
            <p>{sesion.error.message}</p>
          </div>
        ))}
      {sesion.estado === "dentro" && (
        <div className="hoja">
          <p>Te invitaron a un espacio compartido. Al entrar verás las áreas que te asignaron.</p>
          <div className="formulario" style={{ marginTop: 18 }}>
            {error && (
              <p className="error-formulario" role="alert">
                {error}
              </p>
            )}
            <button type="button" className="boton pri" disabled={ocupado} onClick={entrar}>
              Entrar al espacio
            </button>
            <button type="button" className="boton" onClick={() => ir("/")}>
              Ahora no
            </button>
          </div>
        </div>
      )}
      {sesion.estado === "fuera" && (
        <div className="hoja">
          <p>Te invitaron a un espacio compartido. Crea una cuenta o entra con la tuya para aceptar.</p>
          <div className="formulario" style={{ marginTop: 18 }}>
            <Link className="boton pri enlace-boton" href={`/registro?enlace=${encodeURIComponent(token)}`}>
              Crear cuenta
            </Link>
            <Link className="boton enlace-boton" href={`/entrar?volver=${encodeURIComponent(aqui)}`}>
              Ya tengo cuenta
            </Link>
          </div>
        </div>
      )}
    </div>
  );
}
