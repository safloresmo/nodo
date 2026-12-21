import { type FormEvent, useRef, useState } from "react";
import { ErrorDeAccion, accion } from "../lib/api.ts";
import { hoyLocal } from "../lib/formato.ts";
import { dejarParaDespues } from "../sinconexion/motor.ts";
import { useAviso } from "../ui/Aviso.tsx";
import { Campo } from "../ui/Campo.tsx";
import { type Peso, aNumero, avisarCambioDeSalud, hace, kg, pesoTexto, useResumen } from "./datos.ts";

const MAS = [
  ["grasa", "Grasa corporal (%)"],
  ["musculo", "Músculo (kg)"],
  ["agua", "Agua (kg)"],
  ["hueso", "Hueso (kg)"],
  ["cintura", "Cintura (cm)"],
] as const;

/** «Pesarme»: el peso y nada más; la composición y la cinta quedan detrás de «Más». Sin conexión se deja para después. */
export function Pesarme({ area, alCerrar }: { area: { area: string; nombre: string }; alCerrar: () => void }) {
  const avisar = useAviso();
  const previo = useResumen<{ peso: Peso }>(area.area, ["peso"]);
  const [peso, setPeso] = useState("");
  const [fecha, setFecha] = useState(hoyLocal());
  const [mas, setMas] = useState(false);
  const [extra, setExtra] = useState<Record<string, string>>({});
  const [nota, setNota] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  // el mismo toque dos veces, o el reintento sin conexión, no duplica el pesaje
  const huella = useRef(`web|${crypto.randomUUID()}`);
  const ultimo = previo.datos?.peso.ultimo;

  async function guardar(ev: FormEvent) {
    ev.preventDefault();
    const kilos = aNumero(peso);
    if (kilos === null || kilos < 20 || kilos > 400) return setError("Escribe tu peso en kilos, entre 20 y 400.");
    const medidas: Record<string, number> = {};
    for (const [k, etiqueta] of MAS) {
      if (!extra[k]?.trim()) continue;
      const n = aNumero(extra[k]!);
      if (n === null) return setError(`«${etiqueta}» debe ser un número.`);
      medidas[k] = n;
    }
    setEnviando(true);
    setError(null);
    const entrada = { area: area.area, kilos, fecha, ...medidas, ...(nota.trim() ? { nota: nota.trim() } : {}), huella: huella.current, motivo: "captura rápida desde la web" };
    try {
      const r = await accion<{ renglon: string | null; tendencia: { estado: string; tendencia_kg: number | null } }>("salud.registrar_peso", entrada);
      alCerrar();
      avisarCambioDeSalud();
      const renglon = r.renglon;
      avisar(
        `Peso guardado: ${pesoTexto(kilos)} kg${r.tendencia.tendencia_kg !== null ? ` · tendencia ${pesoTexto(r.tendencia.tendencia_kg)} kg` : " · aún sin tendencia"}`,
        renglon
          ? async () => {
              try {
                await accion("nucleo.deshacer", { renglon, motivo: "deshecho desde la web" });
                avisarCambioDeSalud();
                avisar("Pesaje deshecho");
              } catch (e) {
                avisar((e as Error).message);
              }
            }
          : undefined,
      );
    } catch (e) {
      setEnviando(false);
      if (e instanceof ErrorDeAccion && e.codigo === "no_disponible") {
        try {
          await dejarParaDespues("salud.registrar_peso", entrada, { titulo: `Peso: ${kg(kilos)} kg`, detalle: `${area.nombre} · ${fecha}` });
          alCerrar();
          return avisar("Sin conexión: el peso se enviará cuando vuelva la señal");
        } catch (x) {
          return setError((x as Error).message);
        }
      }
      setError(e instanceof ErrorDeAccion ? e.message : "No se pudo guardar.");
    }
  }

  return (
    <form onSubmit={guardar} noValidate>
      {error && (
        <p className="error-formulario" role="alert">
          {error}
        </p>
      )}
      <Campo etiqueta="Peso (kg)" inputMode="decimal" autoComplete="off" autoFocus placeholder="0.0" value={peso} onChange={(e) => setPeso(e.target.value)} className="sal-gigante" ayuda={ultimo ? `Último: ${pesoTexto(ultimo.kg)} kg, ${hace(previo.datos?.peso.dias_desde_ultimo ?? null)}.` : undefined} />
      <Campo etiqueta="Fecha" type="date" value={fecha} max={hoyLocal()} onChange={(e) => setFecha(e.target.value)} />
      <button type="button" className="boton sal-mas" aria-expanded={mas} onClick={() => setMas(!mas)}>
        {mas ? "Menos" : "Más: composición y medidas"}
      </button>
      {mas && (
        <div className="sal-rejilla-campos">
          {MAS.map(([k, etiqueta]) => (
            <Campo key={k} etiqueta={etiqueta} inputMode="decimal" value={extra[k] ?? ""} onChange={(e) => setExtra({ ...extra, [k]: e.target.value })} />
          ))}
          <Campo etiqueta="Nota" value={nota} onChange={(e) => setNota(e.target.value)} maxLength={300} />
        </div>
      )}
      <div className="acciones">
        <button type="button" className="boton" onClick={alCerrar}>
          Cancelar
        </button>
        <button type="submit" className="boton pri" disabled={enviando}>
          {enviando ? "Guardando…" : "Guardar"}
        </button>
      </div>
    </form>
  );
}
