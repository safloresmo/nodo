import { useState } from "react";
import { Link } from "wouter";
import { ErrorDeAccion, accion } from "../lib/api.ts";
import { numero } from "../lib/formato.ts";
import { type Area, useAreas } from "../marco/areas.tsx";
import { useAviso } from "../ui/Aviso.tsx";
import { Selector } from "../ui/Campo.tsx";
import { Vacio } from "../ui/Estados.tsx";
import { avisarCambioDeSalud, esSalud } from "./datos.ts";

interface Informe {
  lotes: string[];
  traidos: Record<string, { nuevos: number; repetidos: number }>;
  omitidos: { coleccion: string; motivo: string; n: number }[];
  avisos: string[];
  prueba?: true;
}
// las colecciones de un área genérica que la conversión sabe leer (modules/salud/src/traer-area.ts)
const LEGIBLES = ["pesajes", "hevy_entrenos", "entrenamientos", "entrenos", "hevy_ejercicios", "comidas", "metricas_diarias", "habitos", "agenda", "objetivos_diarios", "metas"];
const NOMBRE: Record<string, string> = { pesajes: "Pesajes", entrenos: "Entrenamientos", ejercicios: "Ejercicios", series: "Series", comidas: "Comidas", metricas: "Medidas del reloj", habitos: "Días de hábitos", agenda: "Citas y medicamentos", metas: "Metas" };

/** «Traer desde otra área»: ensaya la conversión, dice qué se convertirá y qué no tiene equivalente, y solo entonces la aplica (con deshacer). */
export function Traer({ area }: { area: Area }) {
  const { areas } = useAreas();
  const avisar = useAviso();
  const candidatas = areas.filter((a) => a.area !== area.area && !esSalud(a) && a.colecciones.some((c) => LEGIBLES.includes(c.clave)));
  const [origen, setOrigen] = useState("");
  const elegida = candidatas.find((a) => a.area === origen) ?? candidatas[0];
  const [informe, setInforme] = useState<Informe | null>(null);
  const [aplicado, setAplicado] = useState<Informe | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState<"ensayo" | "aplicar" | "deshacer" | null>(null);
  const entrada = (prueba: boolean) => ({ area: area.area, origen: elegida?.area, motivo: "traído desde otra área, desde la web", ...(prueba ? { prueba: true } : {}) });

  async function ensayar() {
    setOcupado("ensayo");
    setError(null);
    setAplicado(null);
    try {
      setInforme(await accion<Informe>("salud.traer_de_area", entrada(true)));
    } catch (e) {
      setInforme(null);
      setError(e instanceof ErrorDeAccion ? e.message : "No se pudo revisar.");
    }
    setOcupado(null);
  }
  async function aplicar() {
    setOcupado("aplicar");
    setError(null);
    try {
      const r = await accion<Informe>("salud.traer_de_area", entrada(false));
      setAplicado(r);
      setInforme(null);
      avisarCambioDeSalud();
      avisar("Listo: se trajo lo de la lista");
    } catch (e) {
      setError(e instanceof ErrorDeAccion ? e.message : "No se pudo traer.");
    }
    setOcupado(null);
  }
  async function deshacer() {
    if (!aplicado) return;
    setOcupado("deshacer");
    setError(null);
    try {
      for (const lote of aplicado.lotes) await accion("nucleo.deshacer_carga", { lote, motivo: "traída deshecha desde la web" });
      setAplicado(null);
      avisarCambioDeSalud();
      avisar("Se deshizo lo que se trajo");
    } catch (e) {
      setError(e instanceof ErrorDeAccion ? e.message : "No se pudo deshacer.");
    }
    setOcupado(null);
  }

  const nuevos = informe ? Object.values(informe.traidos).reduce((t, x) => t + x.nuevos, 0) : 0;
  return (
    <section className="sal-seccion" aria-label="Traer desde otra área">
      <header>
        <h2>Traer desde otra área</h2>
      </header>
      <p>Si ya llevabas tu salud en un área común (por ejemplo la que viene de tu aplicación anterior), aquí la conviertes a esta. Primero se revisa qué pasaría, sin cambiar nada; tú decides si se aplica. El área de origen no se toca.</p>
      {candidatas.length === 0 ? (
        <Vacio titulo="No hay un área para traer">
          <p>Se busca entre tus áreas una con pesajes, entrenamientos, comidas, hábitos o agenda que no sea de Salud. Importa primero tus datos o crea esa área.</p>
        </Vacio>
      ) : (
        <>
          <Selector etiqueta="Traer desde" value={elegida?.area ?? ""} onChange={(e) => (setOrigen(e.target.value), setInforme(null), setAplicado(null))}>
            {candidatas.map((a) => (
              <option key={a.area} value={a.area}>
                {a.nombre} ({a.espacio})
              </option>
            ))}
          </Selector>
          <p className="gris">Tiene: {elegida?.colecciones.map((c) => c.nombre).join(", ")}.</p>
          {error && (
            <p className="error-formulario" role="alert">
              {error}
            </p>
          )}
          <div className="sal-fila-botones">
            <button type="button" className="boton pri" disabled={!!ocupado} onClick={() => void ensayar()}>
              {ocupado === "ensayo" ? "Revisando…" : informe ? "Revisar otra vez" : "Revisar qué se traería"}
            </button>
          </div>
        </>
      )}

      {informe && (
        <div className="sal-informe" role="region" aria-label="Lo que se traería">
          <h3>Se convertiría esto</h3>
          {nuevos === 0 ? (
            <p>No hay nada nuevo que traer: lo que tiene ese área ya está aquí, o no tiene datos que esta área entienda.</p>
          ) : (
            <table>
              <thead>
                <tr>
                  <th scope="col">Colección</th>
                  <th scope="col">Nuevos</th>
                  <th scope="col">Ya estaban</th>
                </tr>
              </thead>
              <tbody>
                {Object.entries(informe.traidos).map(([k, t]) => (
                  <tr key={k}>
                    <th scope="row">{NOMBRE[k] ?? k}</th>
                    <td>{numero(t.nuevos)}</td>
                    <td>{numero(t.repetidos)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {informe.omitidos.length > 0 && (
            <>
              <h3>Lo que no se puede traer</h3>
              <ul>
                {informe.omitidos.map((o, i) => (
                  <li key={i}>
                    <strong>{o.n === 1 ? "1 registro" : `${numero(o.n)} registros`}</strong> de «{o.coleccion}»: {o.motivo}.
                  </li>
                ))}
              </ul>
            </>
          )}
          {informe.avisos.length > 0 && (
            <>
              <h3>Ten en cuenta</h3>
              <ul>
                {informe.avisos.map((a) => (
                  <li key={a}>{a}</li>
                ))}
              </ul>
            </>
          )}
          <div className="sal-fila-botones">
            <button type="button" className="boton pri" disabled={!!ocupado || nuevos === 0} onClick={() => void aplicar()}>
              {ocupado === "aplicar" ? "Trayendo…" : `Traer ${numero(nuevos)} ${nuevos === 1 ? "registro" : "registros"}`}
            </button>
          </div>
          <p className="gris">Se puede deshacer de una vez, y repetirlo no duplica nada.</p>
        </div>
      )}

      {aplicado && (
        <div className="sal-informe" role="status">
          <h3>Ya está aquí</h3>
          <p>
            Se trajeron {numero(Object.values(aplicado.traidos).reduce((t, x) => t + x.nuevos, 0))} registros. Míralos en{" "}
            <Link href={`/a/${area.area}/salud/hoy`}>Hoy</Link> o en «Peso» y «Entrenos».
          </p>
          <div className="sal-fila-botones">
            <button type="button" className="boton" disabled={!!ocupado} onClick={() => void deshacer()}>
              {ocupado === "deshacer" ? "Deshaciendo…" : "Deshacer lo que se trajo"}
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
