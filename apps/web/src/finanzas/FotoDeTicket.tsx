import { useCallback, useEffect, useRef, useState } from "react";
import { reducirFoto, subirTicket } from "../lib/fotoDeTicket.ts";
import { useOculto } from "../lib/useOculto.ts";
import { useAreas } from "../marco/areas.tsx";
import { useAviso } from "../ui/Aviso.tsx";
import { Confirmar, Dialogo } from "../ui/Dialogo.tsx";
import "./finanzas.css";

interface Estado {
  hay: boolean;
  huella?: string;
}

/**
 * La foto del ticket en la ficha de un movimiento de Finanzas: se ve con cualquier acceso de lectura; agregar, cambiar y quitar
 * piden poder escribir. Con «ocultar datos sensibles» la foto no se enseña hasta tocarla. Sale en todo movimiento.
 */
export function FotoDeTicket({ coleccion, registro }: { coleccion: string; registro: string }) {
  const { areas } = useAreas();
  const area = areas.find((a) => a.colecciones.some((c) => c.coleccion === coleccion));
  const esMovimiento = area?.modulo === "finanzas" && area.colecciones.find((c) => c.coleccion === coleccion)?.clave === "movimientos";
  const puede = area?.nivel !== "leer";
  const avisar = useAviso();
  const oculto = useOculto();
  const [estado, setEstado] = useState<Estado | null>(null);
  const [fallo, setFallo] = useState(false);
  const [revelada, setRevelada] = useState(false);
  const [grande, setGrande] = useState(false);
  const [quitando, setQuitando] = useState(false);
  const [ocupado, setOcupado] = useState(false);
  const entrada = useRef<HTMLInputElement>(null);

  const leer = useCallback(async () => {
    try {
      const r = await fetch(`/api/ticket/${registro}/estado`, { credentials: "same-origin" });
      if (!r.ok) throw new Error();
      setEstado((await r.json()) as Estado);
      setFallo(false);
    } catch {
      setFallo(true);
    }
  }, [registro]);
  useEffect(() => {
    if (esMovimiento) void leer();
  }, [esMovimiento, leer]);

  if (!esMovimiento) return null;
  const visible = !oculto || revelada;
  const src = `/api/ticket/${registro}?v=${estado?.huella ?? ""}`;

  async function poner(archivo: File | undefined) {
    if (!archivo) return;
    setOcupado(true);
    try {
      await subirTicket(registro, await reducirFoto(archivo));
      await leer();
      setRevelada(true);
      avisar("Foto del ticket guardada");
    } catch (e) {
      avisar(e instanceof Error && e.message.startsWith("No se") ? e.message : `No se guardó la foto del ticket: ${e instanceof Error ? e.message : "intenta de nuevo"}.`);
    } finally {
      setOcupado(false);
      if (entrada.current) entrada.current.value = "";
    }
  }
  async function quitar() {
    setOcupado(true);
    try {
      const r = await fetch(`/api/ticket/${registro}`, { method: "DELETE", credentials: "same-origin" });
      if (!r.ok && r.status !== 404) throw new Error();
      setQuitando(false);
      await leer();
      avisar("Foto del ticket quitada");
    } catch {
      avisar("No se pudo quitar la foto del ticket.");
    } finally {
      setOcupado(false);
    }
  }

  return (
    <section className="ticket-foto" aria-label="Foto del ticket">
      <h3>Foto del ticket</h3>
      {fallo ? (
        <p className="gris">No se pudo cargar la foto del ticket.</p>
      ) : !estado ? (
        <p className="gris">Cargando…</p>
      ) : estado.hay ? (
        visible ? (
          <button type="button" className="ticket-miniatura" onClick={() => setGrande(true)} aria-label="Abrir la foto del ticket en grande">
            <img src={src} alt="Foto del ticket" loading="lazy" />
          </button>
        ) : (
          <button type="button" className="boton ticket-boton" onClick={() => setRevelada(true)}>
            Mostrar la foto del ticket
          </button>
        )
      ) : (
        !puede && <p className="gris">Este movimiento no tiene foto del ticket.</p>
      )}
      {puede && estado && !fallo && (
        <div className="acciones-registro">
          <button type="button" className="boton ticket-boton" disabled={ocupado} onClick={() => entrada.current?.click()}>
            {estado.hay ? "Cambiar" : "Agregar foto del ticket"}
          </button>
          {estado.hay && (
            <button type="button" className="boton ticket-boton" disabled={ocupado} onClick={() => setQuitando(true)}>
              Quitar
            </button>
          )}
          <input ref={entrada} type="file" accept="image/*" hidden onChange={(e) => void poner(e.currentTarget.files?.[0])} />
        </div>
      )}
      {grande && (
        <Dialogo abierto onCerrar={() => setGrande(false)} titulo="Foto del ticket" clase="ticket-grande">
          <img src={src} alt="Foto del ticket, en grande" />
          <div className="acciones">
            <button type="button" className="boton" onClick={() => setGrande(false)}>
              Cerrar
            </button>
          </div>
        </Dialogo>
      )}
      <Confirmar abierto={quitando} titulo="Quitar la foto del ticket" texto="Se borra la foto de este movimiento. El movimiento se queda como está." accion="Quitar" ocupado={ocupado} onConfirmar={() => void quitar()} onCerrar={() => setQuitando(false)} />
    </section>
  );
}
