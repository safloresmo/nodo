import { type FormEvent, useMemo, useRef, useState } from "react";
import { ErrorDeAccion, accion, useAccion } from "../lib/api.ts";
import { hoyLocal, numero } from "../lib/formato.ts";
import { taparKilosEnTexto } from "../lib/oculto.ts";
import { type Area } from "../marco/areas.tsx";
import { normalizar } from "../paleta/contexto.ts";
import { useAviso } from "../ui/Aviso.tsx";
import { Campo, Selector } from "../ui/Campo.tsx";
import { aNumero, avisarCambioDeSalud, coleccionDe } from "./datos.ts";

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

interface Reciente {
  descripcion: string;
  calorias: number | null;
  macros: Record<string, number>;
}

/** Hasta 6 comidas distintas (por descripción, sin acentos ni mayúsculas) de los últimos 30 días, la más nueva primero. */
function useRecientes(area: Area): Reciente[] {
  const coleccion = coleccionDe(area, "comidas");
  const lectura = useAccion<{ registros: { datos: { fecha?: string; descripcion?: string | null; calorias?: number | null; proteina?: number | null; carbohidratos?: number | null; grasa?: number | null; parcial?: boolean | null } }[] }>(coleccion ? "nucleo.leer_registros" : null, { coleccion, campos: ["fecha", "descripcion", "calorias", "proteina", "carbohidratos", "grasa", "parcial"], limite: 100 });
  return useMemo(() => {
    const corte = new Date(`${hoyLocal()}T00:00:00Z`);
    corte.setUTCDate(corte.getUTCDate() - 29);
    const desde = corte.toISOString().slice(0, 10);
    const vistas = new Set<string>();
    const salida: Reciente[] = [];
    const filas = (lectura.datos?.registros ?? []).filter((r) => r.datos.fecha && r.datos.fecha >= desde && !r.datos.parcial && r.datos.descripcion?.trim());
    for (const r of filas.sort((a, b) => b.datos.fecha!.localeCompare(a.datos.fecha!))) {
      const d = r.datos;
      const clave = normalizar(d.descripcion!);
      if (vistas.has(clave)) continue;
      vistas.add(clave);
      const macros: Record<string, number> = {};
      for (const [k] of MACROS) if (d[k] != null) macros[k] = d[k]!;
      salida.push({ descripcion: d.descripcion!.trim(), calorias: d.calorias ?? null, macros });
      if (salida.length === 6) break;
    }
    return salida;
  }, [lectura.datos]);
}

/** Registrar una comida: calorías y listo; los macros quedan detrás de «Más». Dice cuánto queda del objetivo. */
export function RegistrarComida({ area, alCerrar }: { area: Area; alCerrar: () => void }) {
  const avisar = useAviso();
  const recientes = useRecientes(area);
  const [momento, setMomento] = useState(segunLaHora());
  const [descripcion, setDescripcion] = useState("");
  const [calorias, setCalorias] = useState("");
  const [fecha, setFecha] = useState(hoyLocal());
  const [mas, setMas] = useState(false);
  const [macros, setMacros] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  const huella = useRef(`web|${crypto.randomUUID()}`);

  const poner = (r: Reciente) => {
    setDescripcion(r.descripcion);
    setCalorias(r.calorias != null ? String(r.calorias) : "");
    setMacros(Object.fromEntries(Object.entries(r.macros).map(([k, v]) => [k, String(v)])));
    if (Object.keys(r.macros).length) setMas(true);
    setError(null);
  };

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
      {recientes.length > 0 && (
        <section className="sal-recientes" aria-label="Recientes">
          <h3>Recientes</h3>
          <div className="sal-fila-botones">
            {recientes.map((r) => (
              <button key={r.descripcion} type="button" className="boton" onClick={() => poner(r)}>
                {taparKilosEnTexto(r.descripcion)}
                {r.calorias != null && ` · ${numero(Math.round(r.calorias))} kcal`}
              </button>
            ))}
          </div>
        </section>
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
