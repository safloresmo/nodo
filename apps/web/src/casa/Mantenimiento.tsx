import { useState } from "react";
import { ErrorDeAccion, accion } from "../lib/api.ts";
import { useAviso } from "../ui/Aviso.tsx";
import { Campo, Selector } from "../ui/Campo.tsx";
import { MANTENIMIENTOS_COMUNES, PERIODOS_EN_MESES } from "./catalogo.ts";
import { fechaCorta, hoyLocal, plazo, plural, sumarMesesISO } from "./fechas.ts";
import type { FilaCuidado } from "./Pagos.tsx";

const MOTIVO = "mantenimiento de la casa, desde Casa";
const mensajeDe = (e: unknown) => (e instanceof ErrorDeAccion ? e.message : "No se pudo. Inténtalo otra vez.");

/** El mantenimiento de la casa: qué toca y cuándo, «Hecho» programa el siguiente, y una lista de sugeridos con su periodicidad editable. */
export function MantenimientoCasa({ areaId, filas, hoy, escribe, alCambiar }: { areaId: string; filas: FilaCuidado[]; hoy: string; escribe: boolean; alCambiar: () => void }) {
  const avisar = useAviso();
  const [eligiendo, setEligiendo] = useState(false);
  const [marcados, setMarcados] = useState<Map<string, { meses: number; fecha: string }>>(new Map());
  const [ocupado, setOcupado] = useState(false);

  async function hecho(f: FilaCuidado) {
    setOcupado(true);
    try {
      const r = await accion<{ ya_estaba: boolean; siguiente: string | null; lote: string | null }>("casa.cumplir_vencimiento", { area: areaId, vencimiento: f.registro, vence: f.fecha, motivo: MOTIVO });
      if (r.ya_estaba) {
        avisar(`«${f.concepto}»: ya estaba registrado`);
        return;
      }
      avisar(`«${f.concepto}» hecho${r.siguiente ? `. Toca otra vez el ${fechaCorta(r.siguiente, hoy)}` : ""}`, r.lote ? () => void deshacer(f, r.lote!) : undefined);
    } catch (e) {
      avisar(mensajeDe(e));
    } finally {
      setOcupado(false);
      alCambiar();
    }
  }

  async function deshacer(f: FilaCuidado, lote: string) {
    try {
      await accion("nucleo.deshacer_carga", { lote, motivo: "deshecho desde Casa" });
      avisar(`«${f.concepto}» vuelve a como estaba`);
    } catch (e) {
      avisar(mensajeDe(e));
    } finally {
      alCambiar();
    }
  }

  async function crear() {
    setOcupado(true);
    let n = 0;
    try {
      for (const [concepto, o] of marcados) {
        await accion("casa.registrar_vencimiento", { area: areaId, concepto, fecha: o.fecha, tipo: "Mantenimiento", cada_meses: o.meses, avisar_con_dias: 15, motivo: MOTIVO });
        n++;
      }
      avisar(`${n} ${n === 1 ? "mantenimiento programado" : "mantenimientos programados"}`);
      setEligiendo(false);
      setMarcados(new Map());
    } catch (e) {
      avisar(`${n ? `Se programaron ${n}; ` : ""}${mensajeDe(e).charAt(0).toLowerCase()}${mensajeDe(e).slice(1)}`);
    } finally {
      setOcupado(false);
      alCambiar();
    }
  }

  const yaEstan = new Set(filas.map((f) => f.concepto.trim().toLowerCase()));
  const alternar = (c: string, meses: number) =>
    setMarcados((m) => {
      const n = new Map(m);
      if (n.has(c)) n.delete(c);
      else n.set(c, { meses, fecha: sumarMesesISO(hoyLocal(), Math.min(meses, 1)) });
      return n;
    });
  const cambiar = (c: string, parte: Partial<{ meses: number; fecha: string }>) => setMarcados((m) => new Map(m).set(c, { ...m.get(c)!, ...parte }));

  if (!filas.length && !escribe) return null;
  return (
    <div className="hoja casa-bloque casa-mantenimiento">
      <h2>
        Mantenimiento <span className="gris">{filas.length === 0 ? "nada programado" : plural(filas.length, "programado", "programados")}</span>
      </h2>
      <ul className="casa-filas">
        {filas.map((f) => (
          <li key={f.registro}>
            <span className={f.dias < 0 ? "casa-texto rojo" : "casa-texto"}>
              {f.concepto}
              <small>{`${plazo(f.dias)} · ${fechaCorta(f.fecha, hoy)}${f.cada_meses ? ` · cada ${f.cada_meses === 1 ? "mes" : f.cada_meses === 12 ? "año" : `${f.cada_meses} meses`}` : ""}`}</small>
            </span>
            {escribe && (
              <button type="button" className="boton" disabled={ocupado} aria-label={`Hecho: ${f.concepto}`} onClick={() => void hecho(f)}>
                Hecho
              </button>
            )}
          </li>
        ))}
      </ul>
      {escribe && !eligiendo && (
        <div className="casa-acciones">
          <button type="button" className="boton" onClick={() => setEligiendo(true)}>Elegir mantenimientos</button>
        </div>
      )}
      {escribe && eligiendo && (
        <div className="pago-nuevo">
          <p className="gris">Marca lo que quieras llevar y cada cuánto toca. Pon la fecha de la próxima vez.</p>
          <ul className="casa-filas">
            {MANTENIMIENTOS_COMUNES.filter((m) => !yaEstan.has(m.concepto.toLowerCase())).map((m) => {
              const o = marcados.get(m.concepto);
              return (
                <li key={m.concepto} className="armar-fila">
                  <button type="button" className="super-marca" role="checkbox" aria-checked={!!o} onClick={() => alternar(m.concepto, m.meses)}>
                    <span className="super-casilla" aria-hidden="true" />
                    <span className="casa-texto">{m.concepto}</span>
                  </button>
                  {o && (
                    <div className="armar-opciones">
                      <Selector etiqueta={`Cada cuánto: ${m.concepto}`} value={o.meses} onChange={(e) => cambiar(m.concepto, { meses: Number(e.target.value) })}>
                        {PERIODOS_EN_MESES.map((p) => <option key={p.meses} value={p.meses}>{p.texto}</option>)}
                      </Selector>
                      <Campo etiqueta={`Próxima vez: ${m.concepto}`} type="date" value={o.fecha} min={hoyLocal()} onChange={(e) => cambiar(m.concepto, { fecha: e.target.value })} />
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
          <div className="casa-acciones">
            <button type="button" className="boton pri" disabled={!marcados.size || ocupado || [...marcados.values()].some((o) => !o.fecha)} onClick={() => void crear()}>
              {marcados.size ? `Programar ${marcados.size}` : "Marca alguno"}
            </button>
            <button type="button" className="boton" onClick={() => setEligiendo(false)}>Cancelar</button>
          </div>
        </div>
      )}
    </div>
  );
}
