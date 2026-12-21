import { type FormEvent, useState } from "react";
import { ErrorDeAccion, accion, useAccion } from "../lib/api.ts";
import { useAviso } from "../ui/Aviso.tsx";
import { Campo } from "../ui/Campo.tsx";
import { Dialogo } from "../ui/Dialogo.tsx";
import { Cargando, ErrorCarga } from "../ui/Estados.tsx";
import { MOTIVOS, etiquetaDe } from "./datos.ts";

interface Reportada {
  id: string;
  nombre: string;
  autor: string;
  motivo: string;
  cuantos: number;
}

/** Para quien administra la instalación: las recetas con reportes pendientes y el botón de archivarlas, con su motivo. */
export function RecetasReportadas() {
  const lectura = useAccion<{ reportadas: Reportada[] }>("recetario.recetas_reportadas");
  const avisar = useAviso();
  const [elegida, setElegida] = useState<Reportada | null>(null);
  const [motivo, setMotivo] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);

  async function archivar(ev: FormEvent) {
    ev.preventDefault();
    if (!elegida) return;
    if (!motivo.trim()) return setError("Escribe el motivo.");
    setOcupado(true);
    try {
      await accion("recetario.archivar_reportada", { receta: elegida.id, motivo: motivo.trim() });
      avisar(`Se archivó «${elegida.nombre}».`);
      setElegida(null);
      setMotivo("");
      lectura.recargar();
    } catch (e) {
      setError(e instanceof ErrorDeAccion ? e.message : "No se pudo archivar la receta.");
    }
    setOcupado(false);
  }

  return (
    <section className="hoja" aria-labelledby="rec-reportadas">
      <h2 id="rec-reportadas">Recetas reportadas</h2>
      {lectura.error ? (
        <ErrorCarga que="las recetas reportadas" error={lectura.error} reintentar={lectura.recargar} />
      ) : !lectura.datos ? (
        <Cargando que="las recetas reportadas" />
      ) : lectura.datos.reportadas.length === 0 ? (
        <p className="gris">No hay reportes pendientes.</p>
      ) : (
        <ul className="rec-reportadas">
          {lectura.datos.reportadas.map((r) => (
            <li key={r.id}>
              <div>
                <strong>{r.nombre}</strong>
                <small>
                  De {r.autor} · {etiquetaDe(MOTIVOS, r.motivo)} · {r.cuantos === 1 ? "1 reporte" : `${r.cuantos} reportes`}
                </small>
              </div>
              <button type="button" className="boton" onClick={() => (setError(null), setMotivo(""), setElegida(r))}>
                Archivar
              </button>
            </li>
          ))}
        </ul>
      )}
      <Dialogo abierto={!!elegida} onCerrar={() => setElegida(null)} titulo={`Archivar «${elegida?.nombre ?? ""}»`}>
        <form onSubmit={archivar} noValidate>
          <p>Deja de verla todo el Recetario, sus reportes quedan atendidos y tu decisión queda anotada.</p>
          <Campo etiqueta="Motivo" value={motivo} onChange={(e) => setMotivo(e.target.value)} maxLength={300} autoFocus error={error} />
          <div className="acciones">
            <button type="button" className="boton" onClick={() => setElegida(null)}>
              Cancelar
            </button>
            <button type="submit" className="boton pri" disabled={ocupado}>
              Archivar receta
            </button>
          </div>
        </form>
      </Dialogo>
    </section>
  );
}
