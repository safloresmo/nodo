import { type FormEvent, useRef, useState } from "react";
import { ErrorDeAccion, accion } from "../lib/api.ts";
import { hoyLocal, numero } from "../lib/formato.ts";
import { useAviso } from "../ui/Aviso.tsx";
import { Campo, Selector } from "../ui/Campo.tsx";
import { aNumero, avisarCambioDeSalud } from "./datos.ts";

const MOMENTOS = ["Desayuno", "Comida", "Cena", "Colación"];
const MACROS = [
  ["proteina", "Proteína (g)"],
  ["carbohidratos", "Carbohidratos (g)"],
  ["grasa", "Grasa (g)"],
] as const;
const segunLaHora = (): string => {
  const h = new Date().getHours();
  return h < 11 ? "Desayuno" : h < 16 ? "Comida" : h < 21 ? "Cena" : "Colación";
};

/** Registrar una comida: calorías y listo; los macros quedan detrás de «Más». Dice cuánto queda del objetivo. */
export function RegistrarComida({ area, alCerrar }: { area: { area: string }; alCerrar: () => void }) {
  const avisar = useAviso();
  const [momento, setMomento] = useState(segunLaHora());
  const [descripcion, setDescripcion] = useState("");
  const [calorias, setCalorias] = useState("");
  const [fecha, setFecha] = useState(hoyLocal());
  const [mas, setMas] = useState(false);
  const [macros, setMacros] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  const huella = useRef(`web|${crypto.randomUUID()}`);

  async function guardar(ev: FormEvent) {
    ev.preventDefault();
    const kcal = calorias.trim() ? aNumero(calorias) : undefined;
    if (kcal === null) return setError("Las calorías van en números.");
    if (kcal === undefined && !descripcion.trim()) return setError("Escribe qué comiste o cuántas calorías tenía.");
    const resto: Record<string, number> = {};
    for (const [k, etiqueta] of MACROS) {
      if (!macros[k]?.trim()) continue;
      const n = aNumero(macros[k]!);
      if (n === null) return setError(`«${etiqueta}» debe ser un número.`);
      resto[k] = n;
    }
    setEnviando(true);
    setError(null);
    try {
      const r = await accion<{ lote: string; dia: { restante_calorias: number | null } }>("salud.registrar_comidas", {
        area: area.area,
        fecha,
        comidas: [{ momento, ...(descripcion.trim() ? { descripcion: descripcion.trim() } : {}), ...(kcal !== undefined ? { calorias: kcal } : {}), ...resto, huella: huella.current }],
        motivo: "comida desde la web",
      });
      alCerrar();
      avisarCambioDeSalud();
      const quedan = r.dia.restante_calorias;
      avisar(`${momento} guardada${quedan !== null ? (quedan >= 0 ? ` · te quedan ${numero(quedan)} kcal` : ` · te pasaste ${numero(-quedan)} kcal`) : ""}`, async () => {
        try {
          await accion("nucleo.deshacer_carga", { lote: r.lote, motivo: "deshecho desde la web" });
          avisarCambioDeSalud();
          avisar("Comida deshecha");
        } catch (e) {
          avisar((e as Error).message);
        }
      });
    } catch (e) {
      setEnviando(false);
      setError(e instanceof ErrorDeAccion && e.codigo === "no_disponible" ? "Sin conexión. Tu comida sigue aquí: guárdala cuando vuelva la señal." : e instanceof ErrorDeAccion ? e.message : "No se pudo guardar.");
    }
  }

  return (
    <form onSubmit={guardar} noValidate>
      {error && (
        <p className="error-formulario" role="alert">
          {error}
        </p>
      )}
      <Selector etiqueta="Momento" value={momento} onChange={(e) => setMomento(e.target.value)}>
        {MOMENTOS.map((m) => (
          <option key={m}>{m}</option>
        ))}
      </Selector>
      <Campo etiqueta="Calorías (kcal)" inputMode="decimal" autoFocus value={calorias} onChange={(e) => setCalorias(e.target.value)} className="sal-gigante" />
      <Campo etiqueta="¿Qué comiste?" value={descripcion} onChange={(e) => setDescripcion(e.target.value)} maxLength={300} />
      <button type="button" className="boton sal-mas" aria-expanded={mas} onClick={() => setMas(!mas)}>
        {mas ? "Menos" : "Más: macros y fecha"}
      </button>
      {mas && (
        <div className="sal-rejilla-campos">
          {MACROS.map(([k, etiqueta]) => (
            <Campo key={k} etiqueta={etiqueta} inputMode="decimal" value={macros[k] ?? ""} onChange={(e) => setMacros({ ...macros, [k]: e.target.value })} />
          ))}
          <Campo etiqueta="Fecha" type="date" value={fecha} max={hoyLocal()} onChange={(e) => setFecha(e.target.value)} />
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
