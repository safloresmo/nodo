import type { BloquePublico, VistaPublica } from "@nodo/blocks";
import { type CSSProperties, type FormEvent, type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { Bloque } from "../bloques/Bloque.tsx";
import type { BloqueDef } from "../bloques/tipos.ts";
import { Logo } from "../marco/Logo.tsx";
import { BotonOcultar } from "../marco/BotonOcultar.tsx";
import { BotonTema } from "../marco/BotonTema.tsx";
import { ContextoRegistros, type UsoDeRegistros } from "../registros/contexto.ts";
import { Campo } from "../ui/Campo.tsx";
import "../marco/marco.css";
import "../sesion/sesion.css";
import "./publico.css";

// La página pública de un enlace a un tablero (docs/adr/0013): sin sesión, sin cookies y sin nada que escribir. Pinta
// con los mismos bloques que la web; lo que llega ya viene recortado por el servidor. La contraseña, si la pide, vive solo
// en la memoria de la pestaña.

type Estado = { t: "cargando" } | { t: "listo"; vista: VistaPublica } | { t: "clave"; mal: boolean } | { t: "no" } | { t: "limite" } | { t: "error" };

const SOLO_LECTURA: UsoDeRegistros = { escribe: false, anadir: () => {}, editar: () => {}, cambiar: async () => {} };
const CADA_MS = 60_000;

async function pedir(token: string, clave: string | null, abierta: boolean): Promise<Estado> {
  try {
    const r = await fetch(`/e/${token}/datos`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ...(clave ? { clave } : {}), abierta }),
      credentials: "omit",
      referrerPolicy: "no-referrer",
    });
    if (r.status === 200) return { t: "listo", vista: (await r.json()) as VistaPublica };
    if (r.status === 401) return { t: "clave", mal: clave !== null };
    if (r.status === 404) return { t: "no" };
    if (r.status === 429) return { t: "limite" };
  } catch {
    // sin red: se queda lo que había y se reintenta en el siguiente turno
  }
  return { t: "error" };
}

function Oculto({ titulo, indice, ancho }: { titulo?: string; indice: number; ancho: number }) {
  return (
    <section className="hoja bloque entra" style={{ "--ancho": ancho, "--orden-movil": indice, "--i": Math.min(indice, 8) } as CSSProperties} aria-label={titulo}>
      {titulo && (
        <header>
          <h2 className="titulo-bloque">{titulo}</h2>
        </header>
      )}
      <div className="estado">
        <p>Este bloque muestra montos y quien compartió el enlace decidió no incluirlos.</p>
      </div>
    </section>
  );
}

function Marco({ children }: { children: ReactNode }) {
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

export function EnlacePublico({ token }: { token: string }) {
  const [estado, setEstado] = useState<Estado>({ t: "cargando" });
  const [clave, setClave] = useState("");
  const guardada = useRef<string | null>(null);
  const primera = useRef(true);

  const cargar = useCallback(
    async (con: string | null) => {
      const abierta = primera.current;
      const nuevo = await pedir(token, con, abierta);
      if (nuevo.t === "listo") primera.current = false;
      // una lectura que falla de pasada no borra lo que ya se ve
      setEstado((antes) => (nuevo.t === "error" && antes.t === "listo" ? antes : nuevo));
      return nuevo;
    },
    [token],
  );

  useEffect(() => {
    void cargar(null);
  }, [cargar]);

  // se mantiene al día mientras la pestaña se ve
  useEffect(() => {
    if (estado.t !== "listo") return;
    const refrescar = () => document.visibilityState === "visible" && void cargar(guardada.current);
    const reloj = setInterval(refrescar, CADA_MS);
    document.addEventListener("visibilitychange", refrescar);
    return () => {
      clearInterval(reloj);
      document.removeEventListener("visibilitychange", refrescar);
    };
  }, [estado.t, cargar]);

  async function enviar(e: FormEvent) {
    e.preventDefault();
    guardada.current = clave;
    await cargar(clave);
  }

  if (estado.t === "cargando") {
    return (
      <Marco>
        <p className="gris" role="status">
          Cargando…
        </p>
      </Marco>
    );
  }
  if (estado.t === "clave") {
    return (
      <Marco>
        <div className="pagina-acceso">
          <h1 className="titulo-pagina">Este enlace pide una contraseña</h1>
          <div className="hoja">
            <form className="formulario" onSubmit={enviar} noValidate>
              <Campo etiqueta="Contraseña" type="password" autoComplete="off" value={clave} onChange={(e) => setClave(e.target.value)} error={estado.mal ? "La contraseña no es correcta." : null} required />
              <button className="boton pri" type="submit" disabled={!clave}>
                Ver
              </button>
            </form>
          </div>
        </div>
      </Marco>
    );
  }
  if (estado.t !== "listo") {
    const texto = { no: "Este enlace no existe o ya no está disponible.", limite: "Demasiadas lecturas seguidas. Espera un minuto y vuelve a intentarlo.", error: "No se pudo cargar. Revisa tu conexión y vuelve a intentarlo." }[estado.t];
    return (
      <Marco>
        <div className="estado" role={estado.t === "no" ? undefined : "alert"}>
          <p>{texto}</p>
          {estado.t !== "no" && (
            <button type="button" className="boton" onClick={() => void cargar(guardada.current)}>
              Reintentar
            </button>
          )}
        </div>
      </Marco>
    );
  }

  const { vista } = estado;
  return (
    <Marco>
      <header className="cab-publico">
        <h1 className="titulo-pagina">{vista.titulo}</h1>
        <p className="gris" aria-live="off">
          Actualizado a las {new Date(vista.actualizado).toLocaleTimeString("es-MX", { hour: "2-digit", minute: "2-digit" })}
        </p>
      </header>
      <ContextoRegistros.Provider value={SOLO_LECTURA}>
        <div className="rejilla rejilla-publica">
          {vista.bloques.map((b: BloquePublico, i) =>
            b.datos.estado === "oculto" ? (
              <Oculto key={b.id} titulo={typeof b.opciones.titulo === "string" ? b.opciones.titulo : undefined} indice={i} ancho={b.ancho} />
            ) : (
              <Bloque key={b.id} def={{ id: b.id, tipo: b.tipo, ancho: b.ancho, opciones: b.opciones, plegado: b.plegado } as BloqueDef} datos={b.datos} indice={i} ordenMovil={i} selector="ninguno" />
            ),
          )}
        </div>
      </ContextoRegistros.Provider>
    </Marco>
  );
}
