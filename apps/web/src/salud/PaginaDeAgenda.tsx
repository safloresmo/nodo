import { type FormEvent, useState } from "react";
import { Link } from "wouter";
import { ErrorDeAccion, accion } from "../lib/api.ts";
import { hoyLocal } from "../lib/formato.ts";
import { type Area } from "../marco/areas.tsx";
import { useNivel } from "../tablero/nivel.ts";
import { useAviso } from "../ui/Aviso.tsx";
import { Campo, Selector } from "../ui/Campo.tsx";
import { Dialogo } from "../ui/Dialogo.tsx";
import { Cargable, Vacio } from "../ui/Estados.tsx";
import { cuando } from "./Agenda.tsx";
import { Seccion } from "./comun.tsx";
import { HojaDeCalendario } from "./dibujos.tsx";
import { type TipoDeCaptura, aNumero, avisarCambioDeSalud, coleccionDe, useResumen, type ResumenSalud } from "./datos.ts";
import { TableroDeSalud } from "./TableroDeSalud.tsx";

const TIPOS = ["Cita médica", "Estudio", "Vacuna", "Medicamento"];

/** La página «Agenda»: lo que viene, con «Hecho» a un toque, y el alta de una cita o un medicamento (que puede repetirse). */
export function PaginaDeAgenda({ area, abrir }: { area: Area; abrir: (t: TipoDeCaptura) => void }) {
  const lectura = useResumen<ResumenSalud>(area.area);
  const { escribe } = useNivel(area.area);
  const [nuevo, setNuevo] = useState(false);
  return (
    <>
      <Cargable lectura={lectura} que="tu agenda">
        {(r) => (
          <Seccion
            titulo="Lo que viene"
            derecha={
              <div className="sal-fila-botones">
                <Link href={`/a/${area.area}/salud/medicinas`} className="boton enlace-boton">
                  Medicinas
                </Link>
                <Link href={`/a/${area.area}/resumen-cita`} className="boton enlace-boton">
                  Resumen para tu cita
                </Link>
                {escribe && (
                  <button type="button" className="boton" onClick={() => setNuevo(true)}>
                    Agendar
                  </button>
                )}
              </div>
            }
          >
            {r.agenda.length === 0 ? (
              <Vacio titulo="Nada agendado">
                <p>Agenda una cita, un estudio, una vacuna o un medicamento; si se repite, al marcarlo hecho se agenda el siguiente.</p>
              </Vacio>
            ) : (
              <>
                <div className="sal-proxima" data-vencido={r.agenda[0]!.vencido || undefined}>
                  <HojaDeCalendario iso={r.agenda[0]!.fecha} vencido={r.agenda[0]!.vencido} />
                  <div>
                    <span className="sal-etiqueta">{r.agenda[0]!.vencido ? "Lo que se te pasó" : "La próxima"}</span>
                    <strong>{r.agenda[0]!.que}</strong>
                    <small>
                      {cuando(r.agenda[0]!, r.hoy)}
                      {r.agenda[0]!.tipo ? ` · ${r.agenda[0]!.tipo}` : ""}
                      {r.agenda[0]!.detalle ? ` · ${r.agenda[0]!.detalle}` : ""}
                    </small>
                    {escribe && (
                      <button type="button" className="boton" onClick={() => abrir("agenda")}>
                        Marcar como hecho
                      </button>
                    )}
                  </div>
                </div>
                {r.agenda.length > 1 && <ul className="sal-agenda">
                  {r.agenda.slice(1).map((i) => (
                    <li key={i.registro} data-vencido={i.vencido || undefined}>
                      <span className="sal-agenda-texto">
                        <strong>{i.que}</strong>
                        <small>
                          {cuando(i, r.hoy)}
                          {i.tipo ? ` · ${i.tipo}` : ""}
                          {i.detalle ? ` · ${i.detalle}` : ""}
                        </small>
                      </span>
                    </li>
                  ))}
                </ul>}
              </>
            )}
          </Seccion>
        )}
      </Cargable>
      <TableroDeSalud areaId={area.area} nombre="Rutina" sin={["ru-tira", "ru-habitos", "ru-mapa", "ru-citas", "ru-sueno", "ru-pasos", "ru-proximas"]} />
      {nuevo && <Agendar area={area} alCerrar={() => setNuevo(false)} />}
    </>
  );
}

function Agendar({ area, alCerrar }: { area: Area; alCerrar: () => void }) {
  const avisar = useAviso();
  const coleccion = coleccionDe(area, "agenda");
  const [que, setQue] = useState("");
  const [tipo, setTipo] = useState("Cita médica");
  const [fecha, setFecha] = useState(hoyLocal());
  const [hora, setHora] = useState("");
  const [cada, setCada] = useState("");
  const [detalle, setDetalle] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);

  async function guardar(ev: FormEvent) {
    ev.preventDefault();
    if (!que.trim()) return setError("Escribe qué es.");
    const c = cada.trim() ? aNumero(cada) : null;
    if (cada.trim() && (c === null || !Number.isInteger(c) || c < 1 || c > 366)) return setError("«Se repite cada» son días, de 1 a 366.");
    setOcupado(true);
    setError(null);
    try {
      const r = await accion<{ renglon: string | null }>("nucleo.crear_registro", {
        coleccion,
        datos: { fecha, que: que.trim(), tipo, hecho: false, ...(hora ? { hora } : {}), ...(c ? { cada_dias: c } : {}), ...(detalle.trim() ? { detalle: detalle.trim() } : {}) },
        motivo: "agendado desde la web",
        huella: `web|${crypto.randomUUID()}`,
      });
      alCerrar();
      avisarCambioDeSalud();
      avisar("Agendado", r.renglon ? async () => { await accion("nucleo.deshacer", { renglon: r.renglon, motivo: "deshecho desde la web" }).catch((e: Error) => avisar(e.message)); avisarCambioDeSalud(); } : undefined);
    } catch (e) {
      setOcupado(false);
      setError(e instanceof ErrorDeAccion ? e.message : "No se pudo guardar.");
    }
  }

  return (
    <Dialogo abierto onCerrar={alCerrar} titulo="Agendar" clase="captura captura-salud" area="salud">
      <form onSubmit={guardar} noValidate>
        {error && (
          <p className="error-formulario" role="alert">
            {error}
          </p>
        )}
        <Campo etiqueta="Qué" autoFocus value={que} onChange={(e) => setQue(e.target.value)} maxLength={120} placeholder="Vitamina D" />
        <Selector etiqueta="Tipo" value={tipo} onChange={(e) => setTipo(e.target.value)}>
          {TIPOS.map((t) => (
            <option key={t}>{t}</option>
          ))}
        </Selector>
        <div className="sal-rejilla-campos">
          <Campo etiqueta="Fecha" type="date" value={fecha} onChange={(e) => setFecha(e.target.value)} />
          <Campo etiqueta="Hora" type="time" value={hora} onChange={(e) => setHora(e.target.value)} />
        </div>
        <Campo etiqueta="Se repite cada (días)" inputMode="numeric" value={cada} onChange={(e) => setCada(e.target.value)} ayuda="Opcional. Un medicamento diario es 1." />
        <Campo etiqueta="Dosis, lugar o indicaciones" value={detalle} onChange={(e) => setDetalle(e.target.value)} maxLength={300} />
        <div className="acciones">
          <button type="button" className="boton" onClick={alCerrar}>
            Cancelar
          </button>
          <button type="submit" className="boton pri" disabled={ocupado}>
            {ocupado ? "Guardando…" : "Guardar"}
          </button>
        </div>
      </form>
    </Dialogo>
  );
}
