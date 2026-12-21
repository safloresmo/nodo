import { useState } from "react";
import { Link } from "wouter";
import { ErrorDeAccion, accion } from "../lib/api.ts";
import { fechaCorta } from "../lib/formato.ts";
import { useAviso } from "../ui/Aviso.tsx";
import { Cargable, Vacio } from "../ui/Estados.tsx";
import { type ItemDeAgenda, avisarCambioDeSalud, useResumen } from "./datos.ts";

export const cuando = (i: ItemDeAgenda, hoy: string): string => (i.fecha === hoy ? "Hoy" : i.vencido ? `Venció el ${fechaCorta(i.fecha)}` : fechaCorta(i.fecha)) + (i.hora ? `, ${i.hora}` : "");

/** Marcar una cita o un medicamento como hecho: un toque por renglón. Si se repite, se agenda el siguiente. */
export function MarcarAgenda({ area, alCerrar }: { area: { area: string }; alCerrar: () => void }) {
  const lectura = useResumen<{ hoy: string; agenda: ItemDeAgenda[] }>(area.area, ["agenda"]);
  const avisar = useAviso();
  const [hechos, setHechos] = useState<string[]>([]);
  const [ocupado, setOcupado] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function hecho(i: ItemDeAgenda) {
    setOcupado(i.registro);
    setError(null);
    try {
      const r = await accion<{ siguiente_fecha: string | null; lote: string }>("salud.marcar_agenda", { area: area.area, registro: i.registro, version: i.version, motivo: "marcado desde la web" });
      setHechos((h) => [...h, i.registro]);
      avisarCambioDeSalud();
      avisar(`«${i.que}» hecho${r.siguiente_fecha ? `. Siguiente: ${fechaCorta(r.siguiente_fecha)}` : ""}`, async () => {
        try {
          await accion("nucleo.deshacer_carga", { lote: r.lote, motivo: "deshecho desde la web" });
          setHechos((h) => h.filter((x) => x !== i.registro));
          avisarCambioDeSalud();
          avisar("Deshecho");
        } catch (e) {
          avisar((e as Error).message);
        }
      });
    } catch (e) {
      setError(e instanceof ErrorDeAccion ? (e.codigo === "no_disponible" ? "Sin conexión: marcar una cita necesita señal." : e.message) : "No se pudo marcar.");
    }
    setOcupado(null);
  }

  return (
    <Cargable lectura={lectura} que="tu agenda">
      {({ hoy, agenda }) => {
        const pendientes = agenda.filter((i) => !hechos.includes(i.registro));
        return (
          <>
            {error && (
              <p className="error-formulario" role="alert">
                {error}
              </p>
            )}
            {pendientes.length === 0 ? (
              <Vacio titulo="Nada pendiente">
                <p>No tienes citas ni medicamentos por marcar. Los que agendes aparecen aquí.</p>
              </Vacio>
            ) : (
              <ul className="sal-agenda">
                {pendientes.map((i) => (
                  <li key={i.registro} data-vencido={i.vencido || undefined}>
                    <span className="sal-agenda-texto">
                      <strong>{i.que}</strong>
                      <small>
                        {cuando(i, hoy)}
                        {i.tipo ? ` · ${i.tipo}` : ""}
                      </small>
                    </span>
                    <button type="button" className="boton pri" disabled={ocupado === i.registro} onClick={() => void hecho(i)} aria-label={`Marcar «${i.que}» como hecho`}>
                      Hecho
                    </button>
                  </li>
                ))}
              </ul>
            )}
            <div className="acciones">
              <Link href={`/a/${area.area}/salud/agenda`} className="boton enlace-boton" onClick={alCerrar}>
                Agendar algo
              </Link>
              <button type="button" className="boton pri" onClick={alCerrar}>
                Listo
              </button>
            </div>
          </>
        );
      }}
    </Cargable>
  );
}
