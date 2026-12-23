import { type FormEvent, useState, useSyncExternalStore } from "react";
import { ErrorDeAccion, accion } from "../lib/api.ts";
import { type Area } from "../marco/areas.tsx";
import { useNivel } from "../tablero/nivel.ts";
import { useAviso } from "../ui/Aviso.tsx";
import { Campo, Selector } from "../ui/Campo.tsx";
import { Dialogo } from "../ui/Dialogo.tsx";
import { Cargable, Vacio } from "../ui/Estados.tsx";
import { Anillo, Seccion } from "./comun.tsx";
import { Tira } from "./dibujos.tsx";
import { type Habito, type TipoDeCaptura, avisarCambioDeSalud, coleccionDe, useRegistros, useResumen } from "./datos.ts";
import { masDias } from "../lib/formato.ts";
import { rachaDe } from "./Habitos.tsx";
import { TableroDeSalud } from "./TableroDeSalud.tsx";

const suscribirAncho = (f: () => void) => {
  const m = window.matchMedia("(max-width: 700px)");
  m.addEventListener("change", f);
  return () => m.removeEventListener("change", f);
};

// Las casillas que trae el módulo: su etiqueta se queda como está; los hábitos que añade la persona se pueden renombrar y retirar.
const PROPIOS = ["agua", "sueno", "movimiento", "comida"];

const sinMarcas = (habitos: Habito[]): boolean => habitos.length > 0 && habitos.every((h) => h.hechos_28 === 0);

const clavePara = (nombre: string, ocupadas: string[]): string => {
  const base = nombre.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 30) || "habito";
  const inicial = /^[a-z]/.test(base) ? base : `h_${base}`;
  let k = inicial;
  for (let i = 2; ocupadas.includes(k) || k === "nota" || k === "dia"; i++) k = `${inicial}_${i}`;
  return k;
};

/** Sin ninguna marca en 28 días la cuadrícula sería un cuadro vacío: un renglón por hábito con su botón para marcar hoy. */
function MarcarRapido({ area, habitos }: { area: Area; habitos: Habito[] }) {
  const avisar = useAviso();
  const [ocupado, setOcupado] = useState<string | null>(null);
  async function marcar(h: Habito) {
    setOcupado(h.clave);
    try {
      await accion("salud.marcar_habitos", { area: area.area, habitos: { [h.clave]: true }, huella: `web|${crypto.randomUUID()}`, motivo: "hábito de hoy desde la web" });
      avisarCambioDeSalud();
      avisar(`Marcado: ${h.etiqueta}`);
    } catch (e) {
      avisar(e instanceof ErrorDeAccion ? e.message : "No se pudo guardar.");
    }
    setOcupado(null);
  }
  return (
    <ul className="sal-habitos-rapido">
      {habitos.map((h) => (
        <li key={h.clave}>
          <span>{h.etiqueta}</span>
          <button type="button" className="boton" disabled={ocupado !== null || h.marcado_hoy === true} onClick={() => void marcar(h)}>
            {h.marcado_hoy === true ? "Hecho hoy" : "Marcar hoy"}
          </button>
        </li>
      ))}
    </ul>
  );
}

/** La página «Hábitos»: cada hábito con su anillo y su racha, y alta, cambio de nombre y baja de los tuyos. */
export function Habitos({ area, abrir }: { area: Area; abrir: (t: TipoDeCaptura) => void }) {
  const lectura = useResumen<{ hoy: string; habitos: Habito[] }>(area.area, ["habitos"]);
  const { escribe, define } = useNivel(area.area);
  const [editando, setEditando] = useState<Habito | "nuevo" | null>(null);
  const registros = useRegistros<Record<string, unknown>>(area, "habitos", 60);
  const dias = useSyncExternalStore(suscribirAncho, () => (window.matchMedia("(max-width: 700px)").matches ? 14 : 30), () => 30);
  const tira = (h: Habito, hoy: string) => {
    const porDia = new Map((registros ?? []).map((x) => [String(x.dia), x]));
    return Array.from({ length: dias }, (_, i) => {
      const x = porDia.get(masDias(hoy, i - (dias - 1)));
      return !x || x[h.clave] == null ? ("nada" as const) : x[h.clave] === true ? ("si" as const) : ("no" as const);
    });
  };
  return (
    <>
      <Cargable lectura={lectura} que="tus hábitos">
        {({ habitos, hoy }) => (
          <>
            <Seccion
              titulo="Tus hábitos"
              derecha={
                escribe && habitos.length > 0 ? (
                  <button type="button" className="boton pri" onClick={() => abrir("habitos")}>
                    Marcar hoy
                  </button>
                ) : undefined
              }
            >
              {habitos.length === 0 ? (
                <Vacio titulo="Aún no tienes hábitos">
                  <p>Un hábito es algo que quieres cumplir, cada día o unas veces por semana: tomar agua, dormir bien, meditar. Los marcas con un toque y ves tu racha.</p>
                </Vacio>
              ) : (
                <ul className="sal-habitos">
                  {habitos.map((h) => (
                    <li key={h.clave} data-riesgo={h.en_riesgo || undefined}>
                      {h.meta_semanal ? (
                        <Anillo valor={h.hechos_semana} total={h.meta_semanal} etiqueta={`${h.etiqueta}: ${h.hechos_semana} de ${h.meta_semanal} esta semana`} centro={String(h.hechos_semana)} />
                      ) : (
                        <Anillo valor={h.hechos_7} total={7} etiqueta={`${h.etiqueta}: ${h.hechos_7} de 7 días`} centro={String(h.hechos_7)} />
                      )}
                      <span className="sal-habito-texto">
                        <strong>{h.etiqueta}</strong>
                        <Tira dias={tira(h, hoy)} racha={h.meta_semanal ? 0 : h.racha} />
                        <small>
                          {h.meta_semanal ? `${h.hechos_semana} de ${h.meta_semanal} esta semana` : `${h.hechos_7} de 7 días`} · {rachaDe(h) ?? "sin racha"}
                          {h.en_riesgo ? " · marca hoy para seguirla" : ""}
                        </small>
                      </span>
                      {define && (
                        <button type="button" className="boton" onClick={() => setEditando(h)} aria-label={`Cambiar el hábito ${h.etiqueta}`}>
                          Cambiar
                        </button>
                      )}
                    </li>
                  ))}
                </ul>
              )}
              {escribe && sinMarcas(habitos) && <MarcarRapido area={area} habitos={habitos} />}
              {define ? (
                <button type="button" className="boton" onClick={() => setEditando("nuevo")}>
                  Añadir un hábito
                </button>
              ) : (
                <small className="gris">Quien administra el área puede añadir hábitos.</small>
              )}
            </Seccion>
            {editando && <EditorDeHabito area={area} habito={editando === "nuevo" ? null : editando} alCerrar={() => setEditando(null)} />}
          </>
        )}
      </Cargable>
      <TableroDeSalud areaId={area.area} nombre="Rutina" sin={["ru-citas", "ru-habitos", "ru-agenda", "ru-proximas", "ru-sueno", "ru-pasos", ...(lectura.datos && sinMarcas(lectura.datos.habitos) ? ["ru-mapa"] : [])]} />
    </>
  );
}

interface Descripcion {
  version: number;
  campos: Record<string, { tipo: string; etiqueta?: string; oculto?: boolean }>;
}

function EditorDeHabito({ area, habito, alCerrar }: { area: Area; habito: Habito | null; alCerrar: () => void }) {
  const avisar = useAviso();
  const coleccion = coleccionDe(area, "habitos");
  const [nombre, setNombre] = useState(habito?.etiqueta ?? "");
  const [veces, setVeces] = useState(String(habito?.meta_semanal ?? 0));
  const [error, setError] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);

  async function aplicar(f: (d: Descripcion) => Record<string, unknown>, listo: string) {
    if (!coleccion) return;
    setOcupado(true);
    setError(null);
    try {
      const d = await accion<Descripcion>("nucleo.describir_coleccion", { coleccion });
      await accion("nucleo.cambiar_coleccion", { coleccion, version: d.version, motivo: "hábitos cambiados desde la web", ...f(d) });
      alCerrar();
      avisarCambioDeSalud();
      avisar(listo);
    } catch (e) {
      setOcupado(false);
      setError(e instanceof ErrorDeAccion ? e.message : "No se pudo guardar.");
    }
  }

  function guardar(ev: FormEvent) {
    ev.preventDefault();
    const n = nombre.trim();
    if (!n) return setError("Ponle un nombre al hábito.");
    // la meta semanal va al final de la etiqueta del campo; sin ella el hábito es de todos los días
    const etiqueta = Number(veces) ? `${n} (${veces} por semana)` : n;
    void aplicar(
      (d) => (habito ? { campos: { ...d.campos, [habito.clave]: { ...d.campos[habito.clave], etiqueta } } } : { agregar: { [clavePara(n, Object.keys(d.campos))]: { tipo: "booleano", etiqueta } } }),
      habito ? "Hábito cambiado" : `Hábito «${n}» añadido`,
    );
  }

  return (
    <Dialogo abierto onCerrar={alCerrar} titulo={habito ? "Cambiar el hábito" : "Nuevo hábito"} clase="captura captura-salud" area="salud">
      <form onSubmit={guardar} noValidate>
        {error && (
          <p className="error-formulario" role="alert">
            {error}
          </p>
        )}
        <Campo etiqueta="¿Qué quieres cumplir?" autoFocus value={nombre} disabled={habito !== null && PROPIOS.includes(habito.clave)} onChange={(e) => setNombre(e.target.value)} maxLength={60} placeholder="Meditar 10 minutos" ayuda={habito ? undefined : "Lo marcas en una casilla cuando lo haces."} />
        <Selector etiqueta="¿Cada cuánto?" value={veces} onChange={(e) => setVeces(e.target.value)} ayuda={Number(veces) ? "La racha se cuenta en semanas, de lunes a domingo." : undefined}>
          <option value="0">Todos los días</option>
          {[1, 2, 3, 4, 5, 6].map((n) => (
            <option key={n} value={n}>
              {n === 1 ? "1 vez por semana" : `${n} veces por semana`}
            </option>
          ))}
        </Selector>
        <div className="acciones">
          {habito && !PROPIOS.includes(habito.clave) && (
            <button type="button" className="boton" disabled={ocupado} onClick={() => void aplicar((d) => ({ campos: { ...d.campos, [habito.clave]: { ...d.campos[habito.clave], oculto: true } } }), "Hábito retirado")}>
              Retirar
            </button>
          )}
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
