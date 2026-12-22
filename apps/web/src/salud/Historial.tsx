import { type ReactNode, useState } from "react";
import { ErrorDeAccion, accion, useAccion } from "../lib/api.ts";
import { fechaCorta } from "../lib/formato.ts";
import { type Area } from "../marco/areas.tsx";
import { useNivel } from "../tablero/nivel.ts";
import { useAviso } from "../ui/Aviso.tsx";
import { Cargable, Vacio } from "../ui/Estados.tsx";
import { avisarCambioDeSalud, coleccionDe, useCambiosDeSalud } from "./datos.ts";

interface Reg {
  registro: string;
  version: number;
  datos: Record<string, unknown>;
}

/** Lo último que se registró en una colección, del día más reciente al más viejo, con «Quitar» y su «Deshacer». */
export function Historial({ area, clave, campos, vacio, linea, quitarComo = "registro", nombreDelRegistro, repetir }: { area: Area; clave: string; campos: string[]; vacio: ReactNode; linea: (d: Record<string, unknown>) => { titulo: string; detalle?: string }; quitarComo?: "registro" | "entreno"; nombreDelRegistro: string; /** Abre la hoja de registrar con este registro como punto de partida. */ repetir?: (registro: string) => void }) {
  const coleccion = coleccionDe(area, clave);
  const lectura = useAccion<{ registros: Reg[] }>(coleccion ? "nucleo.leer_registros" : null, { coleccion, campos: ["fecha", ...campos], limite: 100 });
  useCambiosDeSalud(lectura.recargar);
  const { escribe } = useNivel(area.area);
  const avisar = useAviso();
  const [todo, setTodo] = useState(false);
  const [ocupado, setOcupado] = useState<string | null>(null);

  async function quitar(r: Reg) {
    setOcupado(r.registro);
    try {
      if (quitarComo === "entreno") {
        const h = await accion<{ lote: string }>("salud.archivar_entreno", { area: area.area, entreno: r.registro, version: r.version, motivo: "quitado desde la web" });
        avisar("Entrenamiento quitado", async () => {
          await accion("nucleo.deshacer_carga", { lote: h.lote, motivo: "deshecho desde la web" }).catch((e: Error) => avisar(e.message));
          avisarCambioDeSalud();
        });
      } else {
        const h = await accion<{ renglon: string | null }>("nucleo.archivar_registro", { coleccion, registro: r.registro, version: r.version, motivo: "quitado desde la web" });
        avisar(`${nombreDelRegistro} quitado`, h.renglon ? async () => {
          await accion("nucleo.deshacer", { renglon: h.renglon, motivo: "deshecho desde la web" }).catch((e: Error) => avisar(e.message));
          avisarCambioDeSalud();
        } : undefined);
      }
      avisarCambioDeSalud();
    } catch (e) {
      avisar(e instanceof ErrorDeAccion ? e.message : "No se pudo quitar.");
    }
    setOcupado(null);
  }

  return (
    <Cargable lectura={lectura} que="el historial">
      {({ registros }) => {
        const orden = [...registros].sort((a, b) => String(b.datos.fecha).localeCompare(String(a.datos.fecha)));
        if (!orden.length) return <Vacio titulo="Todavía nada">{vacio}</Vacio>;
        return (
          <>
            <ul className="sal-historial">
              {orden.slice(0, todo ? 40 : 8).map((r) => {
                const l = linea(r.datos);
                return (
                  <li key={r.registro}>
                    <span className="sal-fecha">{typeof r.datos.fecha === "string" ? fechaCorta(r.datos.fecha) : ""}</span>
                    <span className="sal-historial-texto">
                      <strong>{l.titulo}</strong>
                      {l.detalle && <small>{l.detalle}</small>}
                    </span>
                    {escribe && (
                      <span className="sal-historial-acciones">
                        {repetir && (
                          <button type="button" className="boton" onClick={() => repetir(r.registro)} aria-label={`Repetir ${l.titulo}, ${String(r.datos.fecha)}`}>
                            Repetir
                          </button>
                        )}
                        <button type="button" className="boton" disabled={ocupado === r.registro} onClick={() => void quitar(r)} aria-label={`Quitar ${l.titulo}, ${String(r.datos.fecha)}`}>
                          Quitar
                        </button>
                      </span>
                    )}
                  </li>
                );
              })}
            </ul>
            {orden.length > 8 && (
              <button type="button" className="boton" onClick={() => setTodo(!todo)}>
                {todo ? "Ver menos" : "Ver más"}
              </button>
            )}
          </>
        );
      }}
    </Cargable>
  );
}
