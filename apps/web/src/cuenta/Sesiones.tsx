import { useCallback, useEffect, useState } from "react";
import { clienteAuth } from "../sesion/cliente.ts";
import { useAviso } from "../ui/Aviso.tsx";
import { Confirmar } from "../ui/Dialogo.tsx";
import { Cargando, ErrorCarga } from "../ui/Estados.tsx";
import { fechaHora } from "./mensajes.ts";

interface Sesion {
  id: string;
  token: string;
  userAgent?: string | null;
  createdAt: string | Date;
}

/** «iPhone · Safari» a partir del User-Agent; no pretende ser exacto. */
function dispositivo(ua?: string | null): string {
  if (!ua) return "Dispositivo desconocido";
  const sistema = /iPhone/.test(ua) ? "iPhone" : /iPad/.test(ua) ? "iPad" : /Android/.test(ua) ? "Android" : /Windows/.test(ua) ? "Windows" : /Mac OS/.test(ua) ? "Mac" : /Linux/.test(ua) ? "Linux" : "Dispositivo";
  const app = /Edg\//.test(ua) ? "Edge" : /Firefox\//.test(ua) ? "Firefox" : /Chrome\/|CriOS/.test(ua) ? "Chrome" : /Safari\//.test(ua) ? "Safari" : "";
  return app ? `${sistema} · ${app}` : sistema;
}

export function Sesiones() {
  const avisar = useAviso();
  const [lista, setLista] = useState<Sesion[] | null>(null);
  const [actual, setActual] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [ocupada, setOcupada] = useState<string | null>(null);
  const [confirmando, setConfirmando] = useState(false);

  const cargar = useCallback(async () => {
    setError(null);
    const [todas, yo] = await Promise.all([clienteAuth.listSessions(), clienteAuth.getSession()]);
    if (todas.error || !todas.data) return setError("No se pudieron leer tus sesiones.");
    setActual(yo.data?.session.token ?? null);
    setLista([...(todas.data as Sesion[])].sort((a, b) => +new Date(b.createdAt) - +new Date(a.createdAt)));
  }, []);
  useEffect(() => void cargar(), [cargar]);

  async function cerrar(s: Sesion) {
    setOcupada(s.token);
    const { error } = await clienteAuth.revokeSession({ token: s.token });
    if (error) avisar("No se pudo cerrar esa sesión.");
    else avisar("Sesión cerrada");
    await cargar();
    setOcupada(null);
  }

  async function cerrarLasDemas() {
    setOcupada("todas");
    const { error } = await clienteAuth.revokeOtherSessions();
    setConfirmando(false);
    avisar(error ? "No se pudieron cerrar las demás sesiones." : "Se cerraron las demás sesiones");
    await cargar();
    setOcupada(null);
  }

  const otras = (lista ?? []).filter((s) => s.token !== actual);
  return (
    <section className="hoja" aria-labelledby="t-sesiones">
      <h2 id="t-sesiones">Sesiones abiertas</h2>
      <p className="gris">Los dispositivos donde tu cuenta tiene la sesión abierta. Cierra los que no reconozcas.</p>
      {error ? (
        <ErrorCarga que="tus sesiones" error={new Error(error)} reintentar={() => void cargar()} />
      ) : !lista ? (
        <Cargando que="tus sesiones" />
      ) : (
        <ul className="filas">
          {lista.map((s) => (
            <li key={s.id} className="fila fila-sesion">
              <div className="crece">
                <strong>{dispositivo(s.userAgent)}</strong>
                {s.token === actual && <span className="etiqueta-este"> Este dispositivo</span>}
                <div className="detalle gris">Abierta el {fechaHora(String(s.createdAt))}</div>
              </div>
              {s.token !== actual && (
                <button type="button" className="boton peligro-suave" disabled={ocupada !== null} onClick={() => cerrar(s)} aria-label={`Cerrar la sesión de ${dispositivo(s.userAgent)}`}>
                  Cerrar sesión
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {otras.length > 0 && (
        <div className="pie-hoja">
          <button type="button" className="boton" disabled={ocupada !== null} onClick={() => setConfirmando(true)}>
            Cerrar las demás sesiones
          </button>
        </div>
      )}
      <Confirmar abierto={confirmando} titulo="Cerrar las demás sesiones" texto="Se cerrará la sesión en todos los demás dispositivos. En este seguirás dentro." accion="Cerrar las demás" ocupado={ocupada === "todas"} onConfirmar={cerrarLasDemas} onCerrar={() => setConfirmando(false)} />
    </section>
  );
}
