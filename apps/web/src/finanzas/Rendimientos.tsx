import { type FormEvent, useState } from "react";
import { ErrorDeAccion, accion, useAccion } from "../lib/api.ts";
import { fechaCorta, hoyLocal, numero } from "../lib/formato.ts";
import type { Area } from "../marco/areas.tsx";
import { useAviso } from "../ui/Aviso.tsx";
import { Campo, Selector } from "../ui/Campo.tsx";
import { Diferencia, importe } from "./comun.tsx";
import "./finanzas.css";

interface Tramo {
  hasta: string | null;
  tasa: number;
}
interface Suma {
  bruto: string;
  retencion: string;
  neto: string;
}
interface Cuenta {
  condicion: { desde: string; tramos: Tramo[]; base_dias: number; tope_aportacion: string | null; retiene: boolean; exento_hasta: string | null };
  siguiente: { desde: string; tramos: Tramo[] } | null;
  retencion: { tasa: number; desde: string; supuesta: boolean } | null;
  tasa_neta: number | null;
  dia: Suma;
  mes: Suma;
  anio: Suma;
  tramo: { tasa: number; queda: string | null } | null;
  tope: { tope: string; aportado: string; queda: string; excedido: boolean } | null;
  periodos: { desde: string; hasta: string; real: Suma; estimado: Suma; diferencia: string }[];
}
interface Respuesta {
  cuentas: Cuenta[];
  historial: { condiciones: { condicion: string; desde: string; tramos: Tramo[]; base_dias: number; tope_aportacion: string | null; retiene: boolean }[] }[];
}
interface Fila {
  hasta: string;
  tasa: string;
}

const tasaTexto = (t: number) => `${numero(t)} %`;
const tramosTexto = (tramos: Tramo[], moneda: string) =>
  tramos.map((t, i) => `${tasaTexto(t.tasa)} ${t.hasta === null ? (i === 0 ? "sin tope" : "por encima") : `hasta ${importe(t.hasta, moneda)}`}`).join(" · ");

/** Lo que rinde la cuenta, con sus condiciones y su historial, y el formulario para definirlas o cambiar una tasa. Todo estimado. */
export function Rendimientos({ area, cuenta, moneda, alHecho }: { area: Area; cuenta: string; moneda: string; alHecho: () => void }) {
  const lectura = useAccion<Respuesta>("finanzas.rendimientos", { area: area.area, cuenta });
  const [editando, setEditando] = useState(false);
  if (lectura.error) return null;
  if (!lectura.datos) return null;
  const r = lectura.datos.cuentas[0];
  const historial = lectura.datos.historial[0]?.condiciones ?? [];
  return (
    <section className="rend" aria-label="Rendimiento">
      <h3>Rendimiento</h3>
      {r ? (
        <>
          <p className="fin-datos">
            <span>{tramosTexto(r.condicion.tramos, moneda)}</span>
            <span>Base de {r.condicion.base_dias} días</span>
            {r.retencion && r.condicion.retiene && <span>Retención {tasaTexto(r.retencion.tasa)} al año{r.retencion.supuesta ? " (la del año anterior)" : ""}</span>}
          </p>
          <p className="fin-datos">
            <span>Hoy {importe(r.dia.neto, moneda)}</span>
            <span>Este mes {importe(r.mes.neto, moneda)}</span>
            <span>Este año {importe(r.anio.neto, moneda)}</span>
            {r.tasa_neta !== null && <span>Tasa neta {tasaTexto(r.tasa_neta)}</span>}
          </p>
          {r.tramo?.queda != null && <p className="fin-datos">Te quedan {importe(r.tramo.queda, moneda)} al {tasaTexto(r.tramo.tasa)}.</p>}
          {r.tope && (
            <p className="fin-datos">
              Llevas {importe(r.tope.aportado, moneda)} de {importe(r.tope.tope, moneda)} aportados{r.tope.excedido ? ": ya pasaste el tope" : r.tope.queda === "0.00" ? ": el tope está completo; lo que genera sigue rindiendo" : `; te quedan ${importe(r.tope.queda, moneda)}`}.
            </p>
          )}
          {r.siguiente && <p className="fin-datos">Desde el {fechaCorta(r.siguiente.desde)}: {tramosTexto(r.siguiente.tramos, moneda)}</p>}
          {r.periodos.length > 0 && (
            <ul className="fin-lista">
              {r.periodos.map((p) => (
                <li key={p.desde}>
                  <div className="fin-renglon">
                    <span>Real del {fechaCorta(p.desde)} al {fechaCorta(p.hasta)}</span>
                    <span className="fin-cifra">{importe(p.real.neto, moneda)}</span>
                  </div>
                  <div className="fin-datos">
                    <span>Estimado {importe(p.estimado.neto, moneda)}</span>
                    <Diferencia monto={p.diferencia} moneda={moneda} />
                  </div>
                </li>
              ))}
            </ul>
          )}
        </>
      ) : (
        <p className="gris">Esta cuenta todavía no tiene condiciones de rendimiento.</p>
      )}
      {historial.length > 1 && (
        <details className="fin-eventos">
          <summary>Historial de condiciones ({historial.length})</summary>
          <ul className="fin-lista">
            {[...historial].reverse().map((h) => (
              <li key={h.condicion}>
                <span className="fin-cifra">Desde el {fechaCorta(h.desde)}</span>
                <span className="fin-datos">{tramosTexto(h.tramos, moneda)}</span>
              </li>
            ))}
          </ul>
        </details>
      )}
      {area.nivel !== "leer" &&
        (editando ? (
          <Formulario area={area} cuenta={cuenta} actual={r} alCancelar={() => setEditando(false)} alHecho={alHecho} />
        ) : (
          <div className="acciones-registro">
            <button type="button" className="boton" onClick={() => setEditando(true)}>
              {r ? "Cambió la tasa" : "Definir rendimiento"}
            </button>
          </div>
        ))}
      <p className="gris pie">Estimación con las condiciones capturadas; no es asesoría financiera ni fiscal. El banco manda.</p>
    </section>
  );
}

function Formulario({ area, cuenta, actual, alCancelar, alHecho }: { area: Area; cuenta: string; actual: Cuenta | undefined; alCancelar: () => void; alHecho: () => void }) {
  const avisar = useAviso();
  const [filas, setFilas] = useState<Fila[]>(() => (actual ? actual.condicion.tramos.map((t) => ({ hasta: t.hasta ? t.hasta.replace(/\.00$/, "") : "", tasa: String(t.tasa) })) : [{ hasta: "", tasa: "" }]));
  const [tope, setTope] = useState(actual?.condicion.tope_aportacion?.replace(/\.00$/, "") ?? "");
  const [base, setBase] = useState(String(actual?.condicion.base_dias ?? 360));
  const [retencion, setRetencion] = useState(actual?.condicion.retiene && actual.retencion ? String(actual.retencion.tasa) : "");
  const [desde, setDesde] = useState(hoyLocal());
  const [error, setError] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);

  const cambia = (i: number, k: keyof Fila, v: string) => setFilas((f) => f.map((x, j) => (j === i ? { ...x, [k]: v } : x)));

  async function guardar(ev: FormEvent) {
    ev.preventDefault();
    setError(null);
    setEnviando(true);
    try {
      await accion(actual ? "finanzas.cambiar_condiciones" : "finanzas.definir_condiciones", {
        area: area.area,
        cuenta,
        desde,
        tramos: filas.map((f) => ({ ...(f.hasta.trim() ? { hasta: f.hasta.trim() } : {}), tasa: f.tasa.trim() })),
        base_dias: Number(base),
        tope_aportacion: tope.trim() || null,
        ...(retencion.trim() ? { retencion: retencion.trim() } : { retiene: false }),
        motivo: actual ? "cambio de tasa desde la web" : "condiciones definidas desde la web",
      });
      avisar("Condiciones guardadas");
      alHecho();
    } catch (e) {
      setEnviando(false);
      setError(e instanceof ErrorDeAccion ? e.message : "No se pudo guardar.");
    }
  }

  return (
    <form className="rend-forma" onSubmit={(e) => void guardar(e)} noValidate>
      {error && (
        <p className="aviso-forma" role="alert">
          {error}
        </p>
      )}
      {filas.map((f, i) => (
        <div className="rend-tramo" key={i}>
          <Campo etiqueta="Hasta (pesos)" ayuda={i === filas.length - 1 ? "Vacío en el último tramo: por encima de todo." : undefined} inputMode="decimal" value={f.hasta} onChange={(e) => cambia(i, "hasta", e.target.value)} placeholder="sin tope" />
          <Campo etiqueta="Tasa anual (%)" inputMode="decimal" value={f.tasa} onChange={(e) => cambia(i, "tasa", e.target.value)} placeholder="13" />
          {filas.length > 1 && (
            <button type="button" className="boton" onClick={() => setFilas((x) => x.filter((_, j) => j !== i))}>
              Quitar
            </button>
          )}
        </div>
      ))}
      {filas.length < 8 && (
        <div className="acciones-registro">
          <button type="button" className="boton" onClick={() => setFilas((x) => [...x, { hasta: "", tasa: "" }])}>
            Añadir tramo
          </button>
        </div>
      )}
      <Campo etiqueta="Tope de aportación (pesos)" ayuda="Lo más que el banco deja aportar; lo que genera sigue rindiendo. Opcional." inputMode="decimal" value={tope} onChange={(e) => setTope(e.target.value)} />
      <Selector etiqueta="Base de días" value={base} onChange={(e) => setBase(e.target.value)}>
        <option value="360">360</option>
        <option value="365">365</option>
      </Selector>
      <Campo etiqueta="Retención anual sobre el capital (%)" ayuda="Por ejemplo 0.90 en 2026. Vacío si la cuenta no retiene." inputMode="decimal" value={retencion} onChange={(e) => setRetencion(e.target.value)} />
      <Campo etiqueta="Vigente desde" type="date" value={desde} onChange={(e) => setDesde(e.target.value)} ayuda={actual ? "Puede ser una fecha pasada: se recalcula el estimado desde ahí. La condición anterior queda en el historial." : undefined} />
      <div className="acciones">
        <button type="button" className="boton" onClick={alCancelar}>
          Cancelar
        </button>
        <button type="submit" className="boton pri" disabled={enviando}>
          {enviando ? "Guardando…" : "Guardar"}
        </button>
      </div>
    </form>
  );
}
