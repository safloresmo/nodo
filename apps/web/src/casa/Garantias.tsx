import { type FormEvent, useState } from "react";
import { ErrorDeAccion, accion } from "../lib/api.ts";
import { useAviso } from "../ui/Aviso.tsx";
import { Campo, Selector } from "../ui/Campo.tsx";
import { fechaCorta, hoyLocal, plazo, plural, sumarMesesISO } from "./fechas.ts";
import type { FilaCuidado } from "./Pagos.tsx";

const MOTIVO = "garantías de la casa, desde Casa";
const PLAZOS = [{ meses: 3, texto: "3 meses" }, { meses: 6, texto: "6 meses" }, { meses: 12, texto: "1 año" }, { meses: 24, texto: "2 años" }, { meses: 36, texto: "3 años" }, { meses: 60, texto: "5 años" }];
const mensajeDe = (e: unknown) => (e instanceof ErrorDeAccion ? e.message : "No se pudo. Inténtalo otra vez.");

/** Garantías y aparatos: qué es, cuándo se compró y por cuántos meses; la fecha en que vence se calcula. La foto del ticket no va aquí (Nodo todavía no recibe fotos desde el teléfono). */
export function GarantiasCasa({ areaId, filas, hoy, puedeAnadir, escribe, alCambiar }: { areaId: string; filas: FilaCuidado[]; hoy: string; puedeAnadir: boolean; escribe: boolean; alCambiar: () => void }) {
  const avisar = useAviso();
  const [nuevo, setNuevo] = useState(false);
  const [que, setQue] = useState("");
  const [compra, setCompra] = useState(hoyLocal());
  const [meses, setMeses] = useState(12);
  const [ocupado, setOcupado] = useState(false);
  const vence = compra ? sumarMesesISO(compra, meses) : null;

  async function anadir(ev: FormEvent) {
    ev.preventDefault();
    if (!que.trim() || !compra) return;
    setOcupado(true);
    try {
      await accion("casa.registrar_vencimiento", { area: areaId, concepto: que.trim(), compra_el: compra, garantia_meses: meses, avisar_con_dias: 30, motivo: MOTIVO });
      avisar(`«${que.trim()}»: la garantía vence el ${fechaCorta(vence!, hoy)}`);
      setNuevo(false);
      setQue("");
    } catch (e) {
      avisar(mensajeDe(e));
    } finally {
      setOcupado(false);
      alCambiar();
    }
  }
  async function quitar(f: FilaCuidado) {
    setOcupado(true);
    try {
      await accion("casa.cumplir_vencimiento", { area: areaId, vencimiento: f.registro, motivo: MOTIVO });
      avisar(`«${f.concepto}» ya no está en la lista`);
    } catch (e) {
      avisar(mensajeDe(e));
    } finally {
      setOcupado(false);
      alCambiar();
    }
  }

  if (!filas.length && !(escribe && puedeAnadir)) return null;
  return (
    <div className="hoja casa-bloque casa-garantias">
      <h2>
        Garantías y aparatos <span className="gris">{filas.length === 0 ? "ninguna anotada" : plural(filas.length, "anotada", "anotadas")}</span>
      </h2>
      <ul className="casa-filas">
        {filas.map((f) => (
          <li key={f.registro}>
            <span className={f.dias < 0 ? "casa-texto rojo" : "casa-texto"}>
              {f.concepto}
              <small>{f.dias < 0 ? `venció ${plazo(f.dias)}` : `vence ${plazo(f.dias)}`} · {fechaCorta(f.fecha, hoy)}{f.compra_el ? ` · comprado el ${fechaCorta(f.compra_el, hoy)}` : ""}</small>
            </span>
            {escribe && f.dias < 0 && (
              <button type="button" className="boton" disabled={ocupado} aria-label={`Quitar de la lista: ${f.concepto}`} onClick={() => void quitar(f)}>
                Quitar
              </button>
            )}
          </li>
        ))}
      </ul>
      {escribe && puedeAnadir && !nuevo && (
        <div className="casa-acciones">
          <button type="button" className="boton" onClick={() => setNuevo(true)}>Añadir un aparato</button>
        </div>
      )}
      {escribe && puedeAnadir && nuevo && (
        <form className="pago-nuevo" onSubmit={(ev) => void anadir(ev)}>
          <Campo etiqueta="Qué es" value={que} onChange={(e) => setQue(e.target.value)} placeholder="Lavadora" maxLength={200} />
          <Campo etiqueta="Fecha de compra" type="date" value={compra} max={hoyLocal()} onChange={(e) => setCompra(e.target.value)} />
          <Selector etiqueta="Meses de garantía" value={meses} onChange={(e) => setMeses(Number(e.target.value))}>
            {PLAZOS.map((p) => <option key={p.meses} value={p.meses}>{p.texto}</option>)}
          </Selector>
          {vence && <p role="status">La garantía vence el <strong>{fechaCorta(vence, hoy)}</strong>.</p>}
          <div className="casa-acciones">
            <button type="submit" className="boton pri" disabled={!que.trim() || !compra || ocupado}>Añadir</button>
            <button type="button" className="boton" onClick={() => setNuevo(false)}>Cancelar</button>
          </div>
        </form>
      )}
    </div>
  );
}
