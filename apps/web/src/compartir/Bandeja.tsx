import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useLocation } from "wouter";
import { ErrorDeAccion, accion, falloDeLectura, leer, segundosSiTope } from "../lib/api.ts";
import { cicloDeLectura } from "../lib/reintento.ts";
import { useAreas } from "../marco/areas.tsx";
import { useYo } from "../sesion/SesionProvider.tsx";
import { useAviso } from "../ui/Aviso.tsx";
import { Cargando, ErrorCarga, EsperaDeTope, Vacio } from "../ui/Estados.tsx";
import { NOMBRE_DE_NIVEL, type Recibida, fecha } from "./tipos.ts";
import "./compartir.css";

const CAMBIO = "nodo:invitaciones";
const CADA_MS = 60_000;

/** Las invitaciones recibidas que siguen pendientes. Se vuelve a leer al volver a la pestaña y cada minuto. */
export function useRecibidas() {
  const [lista, setLista] = useState<Recibida[] | null>(null);
  const [error, setError] = useState<ErrorDeAccion | null>(null);
  const [espera, setEspera] = useState<number | null>(null);
  const cicloRef = useRef<{ cancelar: () => void } | null>(null);
  const yaRef = useRef<(() => void) | null>(null);
  const traer = useCallback(() => {
    cicloRef.current?.cancelar();
    const ciclo = cicloDeLectura<{ invitaciones: Recibida[] }>({
      pedir: () => leer<{ invitaciones: Recibida[] }>("nucleo.mis_invitaciones", {}, true),
      esTope: segundosSiTope,
      alEspera: setEspera,
      alExito: (r) => {
        setLista(r.invitaciones);
        setError(null);
        setEspera(null);
      },
      alFallo: (err) => {
        setEspera(null);
        setError(falloDeLectura(err));
      },
    });
    cicloRef.current = ciclo;
    yaRef.current = () => ciclo.ya();
  }, []);
  useEffect(() => {
    traer();
    const reloj = window.setInterval(() => document.visibilityState === "visible" && traer(), CADA_MS);
    const alVolver = () => document.visibilityState === "visible" && traer();
    document.addEventListener("visibilitychange", alVolver);
    window.addEventListener(CAMBIO, alVolver);
    return () => {
      cicloRef.current?.cancelar();
      clearInterval(reloj);
      document.removeEventListener("visibilitychange", alVolver);
      window.removeEventListener(CAMBIO, alVolver);
    };
  }, [traer]);
  return { lista, error, espera, recargar: traer, reintentarAhora: () => yaRef.current?.() };
}

/**
 * Cuántas invitaciones esperan. Al abrir la sesión el número ya viene con «quién soy» (no cuesta otra llamada);
 * después se vuelve a contar al volver a la pestaña, cada minuto y cuando se contesta una.
 */
export function usePendientes(): number {
  const yo = useYo();
  const [n, setN] = useState(yo.invitaciones_pendientes ?? 0);
  useEffect(() => {
    const contar = () => {
      if (document.visibilityState !== "visible") return;
      leer<{ invitaciones: unknown[] }>("nucleo.mis_invitaciones", {}, true).then((r) => setN(r.invitaciones.length), () => {});
    };
    const reloj = window.setInterval(contar, CADA_MS);
    document.addEventListener("visibilitychange", contar);
    window.addEventListener(CAMBIO, contar);
    return () => {
      clearInterval(reloj);
      document.removeEventListener("visibilitychange", contar);
      window.removeEventListener(CAMBIO, contar);
    };
  }, []);
  return n;
}

/** Franja en lo alto del contenido mientras haya invitaciones sin contestar; al contestar, desaparece. */
export function AvisoDeInvitaciones() {
  const n = usePendientes();
  const [ruta] = useLocation();
  if (n === 0 || ruta === "/invitaciones") return null;
  return (
    <Link href="/invitaciones" className="aviso-invitaciones">
      <strong>{n === 1 ? "Tienes 1 invitación pendiente" : `Tienes ${n} invitaciones pendientes`}</strong>
      <span>Ver y contestar</span>
    </Link>
  );
}

function Tarjeta({ i, alContestar }: { i: Recibida; alContestar: () => void }) {
  const avisar = useAviso();
  const { recargar } = useAreas();
  const [, ir] = useLocation();
  const [ocupado, setOcupado] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function contestar(respuesta: "aceptar" | "rechazar") {
    setOcupado(true);
    setError(null);
    try {
      const r = await accion<{ area: string | null; espacio: string | null; nombre: string | null }>("nucleo.responder_invitacion", { invitacion: i.invitacion, respuesta });
      window.dispatchEvent(new Event(CAMBIO));
      if (respuesta === "rechazar") {
        avisar("Invitación rechazada");
        alContestar();
        return;
      }
      await recargar();
      avisar(`Ahora tienes acceso a «${r.nombre ?? "lo que te compartieron"}»`);
      ir(r.area ? `/a/${r.area}` : r.espacio ? `/espacios/${r.espacio}` : "/");
    } catch (err) {
      setError(err instanceof ErrorDeAccion ? err.message : "No se pudo contestar la invitación.");
      // si ya no existe, la lista se pone al día
      if (err instanceof ErrorDeAccion && err.codigo === "no_existe") alContestar();
    }
    setOcupado(false);
  }

  const titulo = i.alcance === "area" ? `${i.de.nombre} te invita al área «${i.area?.nombre}»` : `${i.de.nombre} te invita al espacio «${i.espacio}»`;
  return (
    <li className="hoja invitacion-recibida">
      <h2>{titulo}</h2>
      <p className="gris detalle">
        @{i.de.usuario} · {i.alcance === "area" ? `del espacio «${i.espacio}»` : i.rol === "administrador" ? "como administrador" : "como miembro"} · vale hasta el {fecha(i.caduca)}
      </p>
      {i.alcance === "area" && i.nivel && <p>Podrás: {NOMBRE_DE_NIVEL[i.nivel].toLowerCase()}.</p>}
      {i.alcance === "espacio" && i.rol === "miembro" && (
        <ul className="consecuencias">
          {i.areas.map((a) => (
            <li key={a.area}>
              {a.nombre}: {NOMBRE_DE_NIVEL[a.nivel].toLowerCase()}
            </li>
          ))}
        </ul>
      )}
      {i.alcance === "espacio" && i.rol === "administrador" && <p>Verás todas las áreas del espacio y podrás administrarlo.</p>}
      <p className="gris">{i.alcance === "area" ? "Solo verás esa área; nada más de ese espacio." : "No entras hasta que aceptes."}</p>
      {error && (
        <p className="error-formulario" role="alert">
          {error}
        </p>
      )}
      <div className="acciones-fila acciones-tarjeta">
        <button type="button" className="boton pri" disabled={ocupado} onClick={() => void contestar("aceptar")}>
          Aceptar
        </button>
        <button type="button" className="boton" disabled={ocupado} onClick={() => void contestar("rechazar")}>
          Rechazar
        </button>
      </div>
    </li>
  );
}

/** La bandeja: cada invitación con quién la hizo y a qué, y los botones para aceptarla o rechazarla. */
export function Bandeja({ vacio = true }: { vacio?: boolean }) {
  const { lista, error, espera, recargar, reintentarAhora } = useRecibidas();
  if (espera != null && !lista) return <EsperaDeTope segundos={espera} ahora={reintentarAhora} />;
  if (error && !lista) return <ErrorCarga que="tus invitaciones" error={error} reintentar={() => void recargar()} />;
  if (!lista) return <Cargando que="tus invitaciones" />;
  if (lista.length === 0) {
    return vacio ? (
      <Vacio titulo="No tienes invitaciones pendientes">
        <p>Cuando alguien te invite a un espacio o a un área, aparecerá aquí y en un aviso en lo alto de la página.</p>
      </Vacio>
    ) : null;
  }
  return (
    <ul className="bandeja">
      {lista.map((i) => (
        <Tarjeta key={i.invitacion} i={i} alContestar={() => void recargar()} />
      ))}
    </ul>
  );
}

export function PaginaInvitaciones() {
  return (
    <div className="pagina">
      <h1 className="titulo-pagina">Invitaciones</h1>
      <Bandeja />
    </div>
  );
}
