import { type FormEvent, useEffect, useId, useMemo, useRef, useState } from "react";
import { ErrorDeAccion, accion, useAccion } from "../lib/api.ts";
import { faltan, formato, pitar, prepararAudio, useRevisar } from "../lib/reloj.ts";
import { hoyLocal, numero } from "../lib/formato.ts";
import { normalizar } from "../paleta/contexto.ts";
import { useAviso } from "../ui/Aviso.tsx";
import { Campo, Selector } from "../ui/Campo.tsx";
import { type Area } from "../marco/areas.tsx";
import { aNumero, avisarCambioDeSalud, coleccionDe } from "./datos.ts";

interface Fila {
  peso: string;
  reps: string;
}
interface Ej {
  id: number;
  nombre: string;
  series: Fila[];
}
const TIPOS = ["Fuerza", "Cardio", "Correr", "Caminata", "Ciclismo", "Natación", "Movilidad", "Yoga", "Deporte", "Otro"];
const VACIA: Fila = { peso: "", reps: "" };
const texto = (f: Fila) => `${f.reps || "?"} × ${f.peso ? `${f.peso} kg` : "peso corporal"}`;

const DESCANSOS = [60, 90, 120, 180];
const CLAVE_DESCANSO = "nodo.descanso";

/** Lo que se recuerda del descanso: los segundos elegidos, o null si la persona no quiere descanso. */
function leerDescanso(): number | null {
  try {
    const v = localStorage.getItem(CLAVE_DESCANSO);
    if (v === "no") return null;
    const n = Number(v);
    return DESCANSOS.includes(n) ? n : 90;
  } catch {
    return 90;
  }
}
function guardarDescanso(seg: number | null) {
  try {
    localStorage.setItem(CLAVE_DESCANSO, seg === null ? "no" : String(seg));
  } catch {
    /* sin almacenamiento: no se recuerda */
  }
}

type Reg<T> = { registros: { registro: string; datos: T }[] };

/** Lo que ya usaste: los nombres de tus ejercicios (para autocompletar) y las series de la última vez de cada uno. */
function useAntecedentes(area: Area) {
  const ej = coleccionDe(area, "ejercicios");
  const se = coleccionDe(area, "series");
  const a = useAccion<Reg<{ nombre?: string }>>(ej ? "nucleo.leer_registros" : null, { coleccion: ej, campos: ["nombre"], limite: 100 });
  const b = useAccion<Reg<{ ejercicio?: string; orden?: number; peso_kg?: number | null; repeticiones?: number | null }>>(se ? "nucleo.leer_registros" : null, { coleccion: se, campos: ["ejercicio", "orden", "peso_kg", "repeticiones"], limite: 100 });
  return useMemo(() => {
    const porNombre = new Map<string, { nombre: string; series: Fila[] }>();
    // del más nuevo al más viejo: el primero de cada nombre es la última vez
    for (const e of a.datos?.registros ?? []) {
      const nombre = e.datos.nombre?.trim();
      if (!nombre || porNombre.has(normalizar(nombre))) continue;
      const series = (b.datos?.registros ?? [])
        .filter((s) => s.datos.ejercicio === e.registro)
        .sort((x, y) => (x.datos.orden ?? 0) - (y.datos.orden ?? 0))
        .map((s) => ({ peso: s.datos.peso_kg ? String(s.datos.peso_kg) : "", reps: s.datos.repeticiones != null ? String(s.datos.repeticiones) : "" }));
      porNombre.set(normalizar(nombre), { nombre, series });
    }
    return porNombre;
  }, [a.datos, b.datos]);
}

/** Registrar un entrenamiento: ejercicios y series con teclado numérico, «igual que la anterior» y los nombres que ya usaste. */
export function RegistrarEntreno({ area, alCerrar }: { area: Area; alCerrar: () => void }) {
  const avisar = useAviso();
  const previos = useAntecedentes(area);
  const lista = useId();
  const siguiente = useRef(2);
  const [actividad, setActividad] = useState("Fuerza");
  const [tipo, setTipo] = useState("Fuerza");
  const [minutos, setMinutos] = useState("");
  const [fecha, setFecha] = useState(hoyLocal());
  const [esfuerzo, setEsfuerzo] = useState("");
  const [mas, setMas] = useState(false);
  const [ejercicios, setEjercicios] = useState<Ej[]>([{ id: 1, nombre: "", series: [{ ...VACIA }] }]);
  const [error, setError] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  const huella = useRef(`web|${crypto.randomUUID()}`);
  // el descanso entre series: corre contra su hora de fin, nunca toma el foco ni bloquea las series
  const [descanso, setDescanso] = useState<number | null>(leerDescanso);
  const [fin, setFin] = useState<number | null>(null);
  const [terminado, setTerminado] = useState(false);
  const [ahora, setAhora] = useState(() => Date.now());
  const finRef = useRef<number | null>(null);
  const audio = useRef<AudioContext | null>(null);
  const ponerFin = (v: number | null) => setFin((finRef.current = v));
  useRevisar(() => {
    const t = Date.now();
    if (finRef.current == null) return;
    setAhora(t);
    if (finRef.current <= t) {
      ponerFin(null);
      setTerminado(true);
      pitar(audio.current);
    }
  }, audio);
  useEffect(() => guardarDescanso(descanso), [descanso]);
  const empezarDescanso = () => {
    setTerminado(false);
    if (descanso === null) return;
    prepararAudio(audio);
    setAhora(Date.now());
    ponerFin(Date.now() + descanso * 1000);
  };
  const omitirDescanso = () => (ponerFin(null), setTerminado(false));

  const cambiar = (id: number, f: (e: Ej) => Ej) => setEjercicios(ejercicios.map((e) => (e.id === id ? f(e) : e)));
  const poner = (id: number, i: number, campo: keyof Fila, v: string) => cambiar(id, (e) => ({ ...e, series: e.series.map((s, j) => (j === i ? { ...s, [campo]: v } : s)) }));

  async function guardar(ev: FormEvent) {
    ev.preventDefault();
    if (!actividad.trim()) return setError("Ponle un nombre al entrenamiento.");
    const min = minutos.trim() ? aNumero(minutos) : undefined;
    if (min === null || (min !== undefined && (min < 1 || !Number.isInteger(min)))) return setError("Los minutos van en números enteros.");
    const lleno: { nombre: string; series: { peso_kg?: number; repeticiones?: number }[] }[] = [];
    for (const e of ejercicios) {
      if (!e.nombre.trim() && e.series.every((s) => !s.peso && !s.reps)) continue;
      if (!e.nombre.trim()) return setError("Un ejercicio con series necesita su nombre.");
      const series = [];
      for (const s of e.series) {
        if (!s.peso.trim() && !s.reps.trim()) continue;
        const peso = s.peso.trim() ? aNumero(s.peso) : undefined;
        const reps = s.reps.trim() ? aNumero(s.reps) : undefined;
        if (peso === null || reps === null || (reps !== undefined && !Number.isInteger(reps))) return setError(`Revisa las series de «${e.nombre}»: kilos y repeticiones son números.`);
        series.push({ ...(peso !== undefined ? { peso_kg: peso } : {}), ...(reps !== undefined ? { repeticiones: reps } : {}) });
      }
      if (!series.length) return setError(`«${e.nombre}» no tiene series: quítalo o anota una.`);
      lleno.push({ nombre: e.nombre.trim(), series });
    }
    setEnviando(true);
    setError(null);
    try {
      const r = await accion<{ ejercicios: number; series: number; volumen_kg: number; lote: string }>("salud.registrar_entreno", {
        area: area.area,
        fecha,
        actividad: actividad.trim(),
        tipo,
        ...(min !== undefined ? { minutos: min } : {}),
        ...(esfuerzo ? { esfuerzo: Number(esfuerzo) } : {}),
        ejercicios: lleno,
        huella: huella.current,
        motivo: "entrenamiento desde la web",
      });
      alCerrar();
      avisarCambioDeSalud();
      avisar(`Entrenamiento guardado: ${r.ejercicios} ${r.ejercicios === 1 ? "ejercicio" : "ejercicios"}, ${r.series} series${r.volumen_kg ? `, ${numero(r.volumen_kg)} kg movidos` : ""}`, async () => {
        try {
          await accion("nucleo.deshacer_carga", { lote: r.lote, motivo: "deshecho desde la web" });
          avisarCambioDeSalud();
          avisar("Entrenamiento deshecho");
        } catch (e) {
          avisar((e as Error).message);
        }
      });
    } catch (e) {
      setEnviando(false);
      // un entrenamiento con series no se encola: se queda en pantalla para no perderlo
      setError(e instanceof ErrorDeAccion && e.codigo === "no_disponible" ? "Sin conexión. Tu entrenamiento sigue aquí: guárdalo cuando vuelva la señal." : e instanceof ErrorDeAccion ? e.message : "No se pudo guardar.");
    }
  }

  return (
    <form onSubmit={guardar} noValidate>
      {error && (
        <p className="error-formulario" role="alert">
          {error}
        </p>
      )}
      <Campo etiqueta="¿Qué hiciste?" value={actividad} onChange={(e) => setActividad(e.target.value)} maxLength={120} />
      <div className="sal-rejilla-campos">
        <Selector etiqueta="Tipo" value={tipo} onChange={(e) => setTipo(e.target.value)}>
          {TIPOS.map((t) => (
            <option key={t}>{t}</option>
          ))}
        </Selector>
        <Campo etiqueta="Minutos" inputMode="numeric" value={minutos} onChange={(e) => setMinutos(e.target.value)} />
      </div>
      <datalist id={lista}>
        {[...previos.values()].map((p) => (
          <option key={p.nombre} value={p.nombre} />
        ))}
      </datalist>
      {ejercicios.map((e, n) => {
        const antes = previos.get(normalizar(e.nombre.trim()));
        const sinTocar = e.series.every((s) => !s.peso && !s.reps);
        return (
          <fieldset key={e.id} className="sal-ejercicio">
            <legend>Ejercicio {n + 1}</legend>
            <Campo etiqueta="Nombre" list={lista} value={e.nombre} onChange={(x) => cambiar(e.id, (y) => ({ ...y, nombre: x.target.value }))} maxLength={120} placeholder="Sentadilla" />
            {antes && antes.series.length > 0 && sinTocar && (
              <button type="button" className="boton" onClick={() => cambiar(e.id, (y) => ({ ...y, nombre: antes.nombre, series: antes.series.map((s) => ({ ...s })) }))}>
                Como la última vez: {antes.series.length} {antes.series.length === 1 ? "serie" : "series"}, la primera {texto(antes.series[0]!)}
              </button>
            )}
            <ol className="sal-series">
              {e.series.map((s, i) => (
                <li key={i}>
                  <span className="sal-n">{i + 1}</span>
                  <input aria-label={`Kilos de la serie ${i + 1}`} inputMode="decimal" placeholder="kg" value={s.peso} onChange={(x) => poner(e.id, i, "peso", x.target.value)} />
                  <span aria-hidden="true">×</span>
                  <input aria-label={`Repeticiones de la serie ${i + 1}`} inputMode="numeric" placeholder="reps" value={s.reps} onChange={(x) => poner(e.id, i, "reps", x.target.value)} />
                  <button type="button" className="sal-quitar" aria-label={`Quitar la serie ${i + 1}`} disabled={e.series.length === 1} onClick={() => cambiar(e.id, (y) => ({ ...y, series: y.series.filter((_, j) => j !== i) }))}>
                    ×
                  </button>
                </li>
              ))}
            </ol>
            <div className="sal-fila-botones">
              <button type="button" className="boton" onClick={() => (cambiar(e.id, (y) => ({ ...y, series: [...y.series, { ...(y.series.at(-1) ?? VACIA) }] })), empezarDescanso())}>
                Otra igual
              </button>
              <button type="button" className="boton" onClick={() => (cambiar(e.id, (y) => ({ ...y, series: [...y.series, { ...VACIA }] })), empezarDescanso())}>
                Serie nueva
              </button>
              {ejercicios.length > 1 && (
                <button type="button" className="boton" onClick={() => setEjercicios(ejercicios.filter((x) => x.id !== e.id))}>
                  Quitar ejercicio
                </button>
              )}
            </div>
          </fieldset>
        );
      })}
      <section className="sal-descanso" aria-label="Descanso entre series">
        <span aria-hidden="true">Descanso entre series</span>
        <div className="sal-descanso-opciones" role="group" aria-label="Descanso entre series">
          {DESCANSOS.map((s) => (
            <button key={s} type="button" className="boton" aria-pressed={descanso === s} onClick={() => setDescanso(s)}>
              {s} s
            </button>
          ))}
          <button type="button" className="boton" aria-pressed={descanso === null} onClick={() => (setDescanso(null), omitirDescanso())}>
            Sin descanso
          </button>
        </div>
        {fin !== null && (
          <div className="sal-descanso-cuenta">
            <span className="sal-descanso-tiempo" role="timer" aria-label="Descanso">
              {formato(faltan({ fin, resto: 0 }, ahora))}
            </span>
            <button type="button" className="boton" onClick={() => ponerFin(fin + 30_000)}>
              +30 s
            </button>
            <button type="button" className="boton" onClick={omitirDescanso}>
              Omitir
            </button>
          </div>
        )}
        <p role="status" className="sal-descanso-listo">
          {terminado ? "Terminó el descanso." : ""}
        </p>
      </section>
      <button type="button" className="boton" onClick={() => setEjercicios([...ejercicios, { id: siguiente.current++, nombre: "", series: [{ ...VACIA }] }])}>
        Añadir ejercicio
      </button>
      <button type="button" className="boton sal-mas" aria-expanded={mas} onClick={() => setMas(!mas)}>
        {mas ? "Menos" : "Más: fecha y esfuerzo"}
      </button>
      {mas && (
        <div className="sal-rejilla-campos">
          <Campo etiqueta="Fecha" type="date" value={fecha} max={hoyLocal()} onChange={(e) => setFecha(e.target.value)} />
          <Selector etiqueta="Esfuerzo (1 a 10)" value={esfuerzo} onChange={(e) => setEsfuerzo(e.target.value)}>
            <option value="">Sin decir</option>
            {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </Selector>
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
