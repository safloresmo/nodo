import { useEffect, useState } from "react";
import { Link } from "wouter";
import { ErrorDeAccion, accion } from "../lib/api.ts";
import { Cargando } from "../ui/Estados.tsx";
import { PermisoCrearAreas } from "../extensiones/PermisoCrearAreas.tsx";
import { AreasConNivel, type Nivel, elegidas as soloElegidas } from "./AreasConNivel.tsx";
import "../paginas/paginas.css";
import "./integraciones.css";

interface Cliente {
  client_name?: string;
  client_uri?: string;
}

/** Pide a la librería de autenticación que siga con la autorización (o que la niegue) y lleva el navegador a donde diga. */
async function responder(aceptar: boolean): Promise<void> {
  const res = await fetch("/api/auth/oauth2/consent", {
    method: "POST",
    headers: { "content-type": "application/json" },
    credentials: "same-origin",
    body: JSON.stringify({ accept: aceptar, oauth_query: location.search.slice(1) }),
  });
  const cuerpo = (await res.json().catch(() => null)) as { url?: string; error_description?: string } | null;
  if (!res.ok || !cuerpo?.url) throw new Error(cuerpo?.error_description ?? "La autorización ya no vale. Vuelve a empezar desde tu cliente.");
  location.href = cuerpo.url;
}

/** El consentimiento de un cliente MCP: la persona elige qué áreas ve y hasta qué nivel. Las áreas no viajan como alcances de OAuth. */
export function Autorizar() {
  const consulta = new URLSearchParams(location.search);
  const clienteId = consulta.get("client_id");
  const destino = (() => {
    try {
      return new URL(consulta.get("redirect_uri") ?? "").host;
    } catch {
      return null;
    }
  })();
  const [cliente, setCliente] = useState<Cliente | null | undefined>(undefined);
  const [niveles, setNiveles] = useState<Record<string, Nivel | "">>({});
  const [crearAreas, setCrearAreas] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const elegidas = soloElegidas(niveles);

  useEffect(() => {
    if (!clienteId) return setCliente(null);
    let vigente = true;
    fetch(`/api/auth/oauth2/public-client?client_id=${encodeURIComponent(clienteId)}`, { credentials: "same-origin" })
      .then((r) => (r.ok ? r.json() : null))
      .then((c) => vigente && setCliente(c ?? null))
      .catch(() => vigente && setCliente(null));
    return () => {
      vigente = false;
    };
  }, [clienteId]);

  if (!clienteId || !consulta.has("sig")) {
    return (
      <div className="pagina">
        <h1 className="titulo-pagina">Conectar un agente</h1>
        <section className="hoja">
          <p className="gris">Esta pantalla se abre desde el cliente que quiere conectarse, al iniciar su conexión con Nodo. Para conectar uno a mano, usa una llave en <Link href="/integraciones/llaves">Integraciones</Link>.</p>
        </section>
      </div>
    );
  }
  if (cliente === undefined) return <Cargando que="la solicitud" />;
  const nombre = cliente?.client_name?.trim() || destino || "Un cliente";

  async function aceptar() {
    setOcupado(true);
    setError(null);
    try {
      await accion("nucleo.autorizar_agente", { cliente: clienteId, nombre, areas: elegidas.map(([area, nivel]) => ({ area, nivel })), ...(crearAreas.length ? { crear_areas: crearAreas } : {}) });
      await responder(true);
    } catch (err) {
      setError(err instanceof ErrorDeAccion || err instanceof Error ? err.message : "No se pudo autorizar.");
      setOcupado(false);
    }
  }
  async function negar() {
    setOcupado(true);
    try {
      await responder(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo cancelar.");
      setOcupado(false);
    }
  }

  return (
    <div className="pagina">
      <h1 className="titulo-pagina">Conectar un agente</h1>
      <section className="hoja" aria-labelledby="quien-pide">
        <h2 id="quien-pide">«{nombre}» quiere entrar a Nodo</h2>
        <p className="gris">
          Elige qué áreas podrá ver y hasta dónde. Lo que haga queda en el libro a tu nombre y con el suyo, y lo puedes deshacer. Se conecta desde <code>{destino ?? "una dirección desconocida"}</code>: si no reconoces el cliente, cancela.
        </p>
        <AreasConNivel niveles={niveles} alCambiar={setNiveles} />
        <PermisoCrearAreas elegidos={crearAreas} alCambiar={setCrearAreas} />
        {error && (
          <p className="error-formulario" role="alert">
            {error}
          </p>
        )}
        <div className="pie-hoja">
          <button type="button" className="boton pri" disabled={ocupado || elegidas.length === 0} onClick={() => void aceptar()}>
            Autorizar
          </button>
          <button type="button" className="boton" disabled={ocupado} onClick={() => void negar()}>
            Cancelar
          </button>
        </div>
        <p className="gris pie-consentimiento">Puedes revocar la conexión cuando quieras desde Integraciones.</p>
      </section>
    </div>
  );
}
