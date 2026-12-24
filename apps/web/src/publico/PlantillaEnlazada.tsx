import { type FormEvent, useEffect, useState } from "react";
import { ErrorDeAccion, accion, leer } from "../lib/api.ts";
import type { Espacio } from "../marco/areas.tsx";
import { Campo, Selector } from "../ui/Campo.tsx";
import { Dialogo } from "../ui/Dialogo.tsx";
import { Marco } from "./Marco.tsx";
import "../extensiones/extensiones.css";

// La página de un enlace a una plantilla (/p/<token>): sin sesión se ve de qué se arma (colecciones, campos, tableros) y
// nada más; con sesión se instala en un espacio propio, igual que desde un archivo, o se reporta. Lo que llega ya viene
// recortado por el servidor y todo se pinta como texto.

interface Vista {
  colecciones: { nombre: string; campos: { etiqueta: string; tipo: string; opciones?: string[] }[] }[];
  tableros: { nombre: string; bloques: { titulo: string; tipo: string }[] }[];
  avisos: string[];
}
interface Pagina {
  titulo: string;
  vista: Vista;
  instalaciones: number;
}
type Estado = { t: "cargando" } | { t: "listo"; pagina: Pagina } | { t: "no" } | { t: "limite" } | { t: "error" };
type Sesion = "mirando" | "dentro" | "fuera";

const TIPOS: Record<string, string> = { texto: "texto", numero: "número", entero: "entero", dinero: "dinero", fecha: "fecha", booleano: "sí o no", lista: "lista", enlace: "enlace", imagen: "imagen", relacion: "relación" };
const MOTIVOS = [
  ["datos_personales", "Trae datos personales"],
  ["spam", "Es spam"],
  ["ofensivo", "Es ofensiva"],
  ["otro", "Otro motivo"],
] as const;
const puedeCrear = (e: Espacio) => e.tipo === "personal" || e.rol !== "miembro";

async function pedir(token: string): Promise<Estado> {
  try {
    const r = await fetch(`/p/${token}/datos`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ abierta: true }), credentials: "omit", referrerPolicy: "no-referrer" });
    if (r.status === 200) return { t: "listo", pagina: (await r.json()) as Pagina };
    if (r.status === 404) return { t: "no" };
    if (r.status === 429) return { t: "limite" };
  } catch {
    // sin red
  }
  return { t: "error" };
}

function Reportar({ token, abierto, onCerrar }: { token: string; abierto: boolean; onCerrar: () => void }) {
  const [motivo, setMotivo] = useState<string>(MOTIVOS[0][0]);
  const [detalle, setDetalle] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [hecho, setHecho] = useState(false);
  const [ocupado, setOcupado] = useState(false);

  async function enviar(e: FormEvent) {
    e.preventDefault();
    setOcupado(true);
    setError(null);
    try {
      await accion("nucleo.reportar_plantilla_compartida", { token, motivo, ...(detalle.trim() ? { detalle: detalle.trim() } : {}) });
      setHecho(true);
    } catch (err) {
      setError(err instanceof ErrorDeAccion ? err.message : "No se pudo enviar el reporte.");
    }
    setOcupado(false);
  }

  return (
    <Dialogo abierto={abierto} onCerrar={onCerrar} titulo="Reportar esta plantilla">
      {hecho ? (
        <>
          <p role="status">Gracias: quien la compartió verá tu reporte, sin saber que fuiste tú.</p>
          <div className="acciones">
            <button type="button" className="boton pri" onClick={onCerrar}>
              Cerrar
            </button>
          </div>
        </>
      ) : (
        <form className="formulario" onSubmit={enviar} noValidate>
          <Selector etiqueta="Motivo" value={motivo} onChange={(e) => setMotivo(e.target.value)}>
            {MOTIVOS.map(([v, t]) => (
              <option key={v} value={v}>
                {t}
              </option>
            ))}
          </Selector>
          <Campo etiqueta="Qué viste (opcional)" value={detalle} maxLength={500} onChange={(e) => setDetalle(e.target.value)} />
          {error && (
            <p className="error-formulario" role="alert">
              {error}
            </p>
          )}
          <div className="acciones">
            <button type="button" className="boton" onClick={onCerrar}>
              Cancelar
            </button>
            <button type="submit" className="boton pri" disabled={ocupado}>
              Reportar
            </button>
          </div>
        </form>
      )}
    </Dialogo>
  );
}

function Instalar({ token, titulo }: { token: string; titulo: string }) {
  const [espacios, setEspacios] = useState<Espacio[] | null>(null);
  const [espacio, setEspacio] = useState("");
  const [nombre, setNombre] = useState(titulo);
  const [error, setError] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);

  useEffect(() => {
    void leer<{ espacios: Espacio[] }>("nucleo.listar_espacios", {}, true).then(
      (r) => {
        const ok = r.espacios.filter(puedeCrear);
        setEspacios(ok);
        setEspacio((ok.find((e) => e.tipo === "personal") ?? ok[0])?.espacio ?? "");
      },
      () => setEspacios([]),
    );
  }, []);

  async function enviar(e: FormEvent) {
    e.preventDefault();
    if (!espacio) return;
    setOcupado(true);
    setError(null);
    try {
      const r = await accion<{ area: string }>("nucleo.instalar_plantilla_compartida", { token, espacio, nombre: nombre.trim() || titulo, motivo: "instalada desde un enlace, desde la web" });
      location.assign(`/a/${r.area}`);
    } catch (err) {
      setError(err instanceof ErrorDeAccion ? err.message : "No se pudo instalar la plantilla.");
      setOcupado(false);
    }
  }

  if (!espacios) return <p className="gris">Buscando tus espacios…</p>;
  if (espacios.length === 0) return <p className="gris">No tienes un espacio donde crear áreas.</p>;
  return (
    <form className="formulario" onSubmit={enviar} noValidate>
      <Selector etiqueta="Dónde instalarla" value={espacio} onChange={(e) => setEspacio(e.target.value)}>
        {espacios.map((e) => (
          <option key={e.espacio} value={e.espacio}>
            {e.nombre}
          </option>
        ))}
      </Selector>
      <Campo etiqueta="Nombre del área" value={nombre} maxLength={80} onChange={(e) => setNombre(e.target.value)} />
      {error && (
        <p className="error-formulario" role="alert">
          {error}
        </p>
      )}
      <div className="acciones">
        <button type="submit" className="boton pri" disabled={ocupado || !nombre.trim()}>
          Instalar en mi Nodo
        </button>
      </div>
    </form>
  );
}

export function PlantillaEnlazada({ token }: { token: string }) {
  const [estado, setEstado] = useState<Estado>({ t: "cargando" });
  const [sesion, setSesion] = useState<Sesion>("mirando");
  const [reportando, setReportando] = useState(false);

  useEffect(() => {
    void pedir(token).then(setEstado);
    void leer("nucleo.quien_soy", {}, true).then(
      () => setSesion("dentro"),
      () => setSesion("fuera"),
    );
  }, [token]);

  const volver = encodeURIComponent(`/p/${token}`);

  if (estado.t !== "listo")
    return (
      <Marco>
        <p className="gris" role={estado.t === "cargando" ? "status" : "alert"}>
          {estado.t === "cargando" ? "Cargando…" : estado.t === "no" ? "Esta plantilla no existe o ya no se comparte." : estado.t === "limite" ? "Demasiadas lecturas: espera un momento y vuelve a abrir el enlace." : "No se pudo abrir la plantilla. Revisa tu conexión."}
        </p>
      </Marco>
    );

  const { titulo, vista, instalaciones } = estado.pagina;
  return (
    <Marco>
      <div className="plantilla-publica">
        <header className="cab-publico">
          <h1 className="titulo-pagina">{titulo}</h1>
          <p className="gris">
            Una plantilla de Nodo: trae la estructura, nunca datos de nadie.
            {instalaciones > 0 ? ` La han instalado ${instalaciones} ${instalaciones === 1 ? "vez" : "veces"}.` : ""}
          </p>
        </header>
        <section className="vista-previa" aria-label={`Lo que creará ${titulo}`}>
          <h2>Colecciones</h2>
          <ul>
            {vista.colecciones.map((c, i) => (
              <li key={i}>
                <strong>{c.nombre}</strong>
                <small>{c.campos.map((f) => `${f.etiqueta} (${TIPOS[f.tipo] ?? f.tipo}${f.opciones?.length ? `: ${f.opciones.join(", ")}` : ""})`).join(" · ")}</small>
              </li>
            ))}
          </ul>
          {vista.tableros.length > 0 && (
            <>
              <h2>Tableros</h2>
              <ul>
                {vista.tableros.map((t, i) => (
                  <li key={i}>
                    <strong>{t.nombre}</strong>
                    <small>{t.bloques.map((b) => b.titulo).join(" · ")}</small>
                  </li>
                ))}
              </ul>
            </>
          )}
          {vista.avisos.length > 0 && (
            <>
              <h2>Lo que se dejó fuera</h2>
              <ul>
                {vista.avisos.map((a, i) => (
                  <li key={i}>{a}</li>
                ))}
              </ul>
            </>
          )}
        </section>
        {sesion === "dentro" && <Instalar token={token} titulo={titulo} />}
        {sesion === "fuera" && (
          <div className="acciones">
            <a className="boton pri" href={`/entrar?volver=${volver}`}>
              Entrar para instalarla
            </a>
            <a className="boton" href={`/registro?volver=${volver}`}>
              Crear cuenta
            </a>
          </div>
        )}
        {sesion === "dentro" && (
          <div className="acciones">
            <button type="button" className="boton" onClick={() => setReportando(true)}>
              Reportar esta plantilla
            </button>
          </div>
        )}
        {sesion === "fuera" && <p className="gris detalle">Para reportarla, primero entra.</p>}
      </div>
      <Reportar token={token} abierto={reportando} onCerrar={() => setReportando(false)} />
    </Marco>
  );
}
