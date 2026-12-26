import { type CSSProperties, type FormEvent, useState } from "react";
import { ErrorDeAccion, useAccion } from "../lib/api.ts";
import { diaMes, hoyLocal } from "../lib/formato.ts";
import type { Area } from "../marco/areas.tsx";
import { useNivel } from "../tablero/nivel.ts";
import { useAviso } from "../ui/Aviso.tsx";
import { Campo, Selector } from "../ui/Campo.tsx";
import { Dialogo } from "../ui/Dialogo.tsx";
import { Cargable } from "../ui/Estados.tsx";
import { Objeto } from "../ui/objetos/Objeto.tsx";
import { MarcaDeFila } from "../ui/objetos/MarcaDeFila.tsx";
import { Cancelada, useDinero } from "./dinero.tsx";
import { Hoja, importe } from "./comun.tsx";
import { EscaleraDeDeudas, tonoDeDeuda } from "./DeudasEscalera.tsx";
import { fechaDeCero } from "./dibujos.ts";
import { EstrategiaDeDeudas } from "./EstrategiaDeudas.tsx";
import "./escalera.css";

interface Deuda {
  cuenta: string;
  nombre: string;
  logo: string | null;
  clase: string;
  moneda: string;
  saldo: string;
  debe: string;
  tasa: number | null;
  pago_mensual: string | null;
  proximo_pago: { fecha: string; monto: string } | null;
  dia_pago: number | null;
  n_pagos: number;
  pagado: string;
  ultimo_pago: string | null;
  n_cuotas_pendientes: number;
  cuotas_hasta: string | null;
  pagando_completo: { fecha: string; n_pagos: number } | null;
  cuotas_pendientes: string;
  liquidacion: { sin_fin: true; razon: string } | { sin_fin: false; fecha: string; n_pagos: number; intereses: string; total: string } | null;
  amortizacion?: { numero: number; fecha: string; pago: string; interes: string; capital: string; saldo: string }[];
  falta: string[];
}
interface Respuesta {
  deudas: Deuda[];
  por_moneda: Record<string, { debe: string }>;
  nota: string;
}

/** Tarjetas y préstamos: lo que se debe, lo pagado y, con interés, cuándo se liquidan. */
export function Deudas({ area }: { area: Area }) {
  const lectura = useAccion<Respuesta>("finanzas.deudas", { area: area.area });
  const { escribe } = useNivel(area.area);
  const [viendo, setViendo] = useState<string | null>(null);
  const [pagando, setPagando] = useState<Deuda | null>(null);
  return (
    <Cargable lectura={lectura} que="las deudas">
      {(r) => (
        <>
          <EstrategiaDeDeudas area={area} />
          {r.deudas.length === 0 ? (
            <Hoja>
              <p className="gris">No hay tarjetas ni préstamos en esta área. Créalos como cuentas de clase «crédito» o «préstamo».</p>
            </Hoja>
          ) : (
            <>
            <section className="hoja pat" data-area="finanzas" aria-label={`Debes ${Object.entries(r.por_moneda).map(([m, t]) => importe(t.debe, m)).join(" y ")}`}>
              <EscaleraDeDeudas areaId={area.area} deudas={r.deudas} encabezado={<Cero deudas={r.deudas} porMoneda={r.por_moneda} />} />
            </section>
            <Hoja titulo="Cada deuda">
              <ul className="fin-lista deudas">
                {r.deudas.map((d, i) => (
                  <li key={d.cuenta} style={{ "--tono": tonoDeDeuda(i) } as CSSProperties}>
                    <div className="fin-renglon">
                      <span className="fin-nombre">
                        <MarcaDeFila clave={d.logo} nombre={d.nombre} que={d.clase === "credito" ? "cartera" : "documento"} />
                        <strong>{d.nombre}</strong>
                      </span>
                      <span className="fin-cifra">{importe(d.debe, d.moneda)}</span>
                    </div>
                    <div className="fin-datos">
                      <span>{d.clase === "credito" ? "Tarjeta" : "Préstamo"}</span>
                      {d.tasa !== null && <span>Tasa {d.tasa} % anual</span>}
                      {d.proximo_pago && <span>Próximo pago {diaMes(d.proximo_pago.fecha)} · {importe(d.proximo_pago.monto, d.moneda)}</span>}
                      {d.pago_mensual && <span>{d.clase === "credito" ? "Pago mínimo" : "Pago mensual"} {importe(d.pago_mensual, d.moneda)}</span>}
                      <span>
                        {d.n_pagos === 0 ? "Sin pagos registrados" : `${d.n_pagos} ${d.n_pagos === 1 ? "pago" : "pagos"} · ${importe(d.pagado, d.moneda)}${d.ultimo_pago ? ` · último ${diaMes(d.ultimo_pago)}` : ""}`}
                      </span>
                      {d.n_cuotas_pendientes > 0 && <span>{d.n_cuotas_pendientes === 1 ? "1 cuota" : `${d.n_cuotas_pendientes} cuotas`} por pagar · {importe(d.cuotas_pendientes, d.moneda)}{d.cuotas_hasta && <> · la última el {diaMes(d.cuotas_hasta)} {d.cuotas_hasta.slice(0, 4)}</>}</span>}
                    </div>
                    {d.pagando_completo && (
                      <p>
                        Pagando cada estado de cuenta completo, como supone la proyección, terminas el <time dateTime={d.pagando_completo.fecha}>{diaMes(d.pagando_completo.fecha)} {d.pagando_completo.fecha.slice(0, 4)}</time> en {d.pagando_completo.n_pagos} {d.pagando_completo.n_pagos === 1 ? "pago" : "pagos"}, sin intereses.
                      </p>
                    )}
                    {d.liquidacion && (
                      <p className={d.pagando_completo ? "gris" : undefined}>
                        {d.pagando_completo && d.pago_mensual && <>Con solo el mínimo de {importe(d.pago_mensual, d.moneda)}: </>}
                        {d.liquidacion.sin_fin ? (
                          <span className="neg">{d.pagando_completo ? "no se liquida, no alcanza ni para el interés del mes." : "Con ese pago mensual no se liquida: no alcanza ni para el interés del mes."}</span>
                        ) : (
                          <>
                            {d.pagando_completo ? "lo que genera interés se liquida" : d.cuotas_hasta && d.cuotas_hasta > d.liquidacion.fecha ? "Lo que genera interés se liquida" : "Se liquida"} el <time dateTime={d.liquidacion.fecha}>{diaMes(d.liquidacion.fecha)} {d.liquidacion.fecha.slice(0, 4)}</time> en {d.liquidacion.n_pagos} {d.liquidacion.n_pagos === 1 ? "pago" : "pagos"}
                            {d.liquidacion.intereses !== "0.00" && <>, con {importe(d.liquidacion.intereses, d.moneda)} de intereses</>}.
                          </>
                        )}
                      </p>
                    )}
                    {d.falta.length > 0 && Number(d.debe) > 0 && <p className="gris">Para calcular su liquidación falta {d.falta.join(" y ")}: anótalo en la cuenta.</p>}
                    <div className="acciones-registro">
                      {d.pago_mensual && Number(d.debe) > 0 && (
                        <button type="button" className="boton" aria-expanded={viendo === d.cuenta} onClick={() => setViendo(viendo === d.cuenta ? null : d.cuenta)}>
                          {viendo === d.cuenta ? "Ocultar tabla de pagos" : "Ver tabla de pagos"}
                        </button>
                      )}
                      {escribe && Number(d.debe) > 0 && (
                        <button type="button" className="boton pri" onClick={() => setPagando(d)}>
                          Registrar un pago
                        </button>
                      )}
                    </div>
                    {viendo === d.cuenta && <Tabla area={area} deuda={d} />}
                  </li>
                ))}
              </ul>
              <p className="pie">La tabla usa el interés mensual (la tasa anual entre 12) sobre el saldo que genera interés: en una tarjeta, lo que debes menos las cuotas de compras a meses por venir. Es una estimación: el banco puede contar los días de otro modo. Una tarjeta que pagas completa baja en partes iguales hasta su última fecha.</p>
            </Hoja>
            </>
          )}
          {pagando && <Pagar area={area} deuda={pagando} alCerrar={() => setPagando(null)} alPagar={() => (setPagando(null), lectura.recargar())} />}
        </>
      )}
    </Cargable>
  );
}

const MESES_LARGOS = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
/** Lo que debes hoy y cuándo llegas a cero: la pregunta que contesta la escalera. */
function Cero({ deudas, porMoneda }: { deudas: Deuda[]; porMoneda: Record<string, { debe: string }> }) {
  const { fecha, sinFin } = fechaDeCero(deudas);
  const meses = fecha ? (Number(fecha.slice(0, 4)) - Number(hoyLocal().slice(0, 4))) * 12 + Number(fecha.slice(5, 7)) - Number(hoyLocal().slice(5, 7)) : 0;
  return (
    <>
      <div className="pat-cab">
        <p className="esc-titulo">Debes</p>
        <Objeto que="documento" tamano="grande" />
      </div>
      <p className="esc-cifra">{Object.entries(porMoneda).map(([m, t]) => importe(t.debe, m)).join(" y ")}</p>
      {fecha ? (
        <p className="esc-frase">
          Llegas a cero en <b>{MESES_LARGOS[Number(fecha.slice(5, 7)) - 1]} de {fecha.slice(0, 4)}</b>{meses > 0 ? `, dentro de ${meses === 1 ? "1 mes" : `${meses} meses`}` : ""}.
        </p>
      ) : (
        <p className="esc-frase">Todavía no sé cuándo llegas a cero: falta el pago mensual o la tasa de alguna deuda.</p>
      )}
      {sinFin && <p className="esc-aviso neg">Con su pago de hoy, una deuda no baja ni del interés del mes.</p>}
    </>
  );
}

function Tabla({ area, deuda }: { area: Area; deuda: Deuda }) {
  const [pago, setPago] = useState("");
  const [simulado, setSimulado] = useState<string | null>(null);
  const lectura = useAccion<{ deudas: Deuda[] }>("finanzas.deudas", { area: area.area, cuenta: deuda.cuenta, ...(simulado ? { pago: simulado } : {}) });
  const d = lectura.datos?.deudas[0];
  return (
    <div>
      <form className="fin-formulario-simula" onSubmit={(e: FormEvent) => (e.preventDefault(), setSimulado(pago.trim() || null))}>
        <Campo etiqueta="¿Y si pagas esto cada mes?" inputMode="decimal" autoComplete="off" placeholder={deuda.pago_mensual ?? "0.00"} value={pago} onChange={(e) => setPago(e.target.value)} />
        <button type="submit" className="boton">
          Calcular
        </button>
      </form>
      <Cargable lectura={lectura} que="la tabla de pagos">
        {() =>
          d?.amortizacion && d.amortizacion.length > 0 ? (
            <div className="fin-tabla">
              <table>
                <thead>
                  <tr>
                    <th scope="col">Pago</th>
                    <th scope="col">Fecha</th>
                    <th scope="col">Monto</th>
                    <th scope="col">Interés</th>
                    <th scope="col">Capital</th>
                    <th scope="col">Queda</th>
                  </tr>
                </thead>
                <tbody>
                  {d.amortizacion.map((f) => (
                    <tr key={f.numero}>
                      <td>{f.numero}</td>
                      <td>{diaMes(f.fecha)} {f.fecha.slice(2, 4)}</td>
                      <td>{importe(f.pago)}</td>
                      <td>{importe(f.interes)}</td>
                      <td>{importe(f.capital)}</td>
                      <td>{importe(f.saldo)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="gris">{d?.liquidacion?.sin_fin ? "Con ese pago no se liquida: sube el pago mensual." : "No hay tabla que mostrar."}</p>
          )
        }
      </Cargable>
    </div>
  );
}

function Pagar({ area, deuda, alCerrar, alPagar }: { area: Area; deuda: Deuda; alCerrar: () => void; alPagar: () => void }) {
  const cuentas = useAccion<{ cuentas: { cuenta: string; nombre: string; clase: string; moneda: string }[] }>("finanzas.resumen", { area: area.area, campos: ["cuentas"] });
  const avisar = useAviso();
  const [dinero, dialogo] = useDinero();
  const [de, setDe] = useState("");
  const [monto, setMonto] = useState(deuda.pago_mensual ?? "");
  const [fecha, setFecha] = useState(hoyLocal());
  const [error, setError] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  const origenes = (cuentas.datos?.cuentas ?? []).filter((c) => !["credito", "prestamo", "inversion", "retiro"].includes(c.clase) && c.moneda === deuda.moneda);
  const origen = de || origenes[0]?.cuenta || "";
  async function pagar(ev: FormEvent) {
    ev.preventDefault();
    setEnviando(true);
    setError(null);
    try {
      const r = await dinero<{ saldos: { nombre: string; saldo: string }[] }>("finanzas.pagar_tarjeta", { area: area.area, de: origen, tarjeta: deuda.cuenta, monto: monto.trim(), fecha, huella: `web|${crypto.randomUUID()}`, motivo: "pago registrado desde Deudas" });
      avisar(`Pago registrado. ${r.saldos.map((s) => `${s.nombre}: ${importe(s.saldo)}`).join(" · ")}`);
      alPagar();
    } catch (e) {
      setEnviando(false);
      if (!(e instanceof Cancelada)) setError(e instanceof ErrorDeAccion ? e.message : "No se pudo registrar.");
    }
  }
  return (
    <Dialogo abierto onCerrar={alCerrar} titulo={`Pago a ${deuda.nombre}`}>
      <form className="formulario" onSubmit={pagar} noValidate>
        {error && (
          <p className="error-formulario" role="alert">
            {error}
          </p>
        )}
        <Selector etiqueta="Sale de" value={origen} onChange={(e) => setDe(e.target.value)}>
          {origenes.map((c) => (
            <option key={c.cuenta} value={c.cuenta}>
              {c.nombre}
            </option>
          ))}
        </Selector>
        <Campo etiqueta={`Monto (${deuda.moneda})`} inputMode="decimal" autoComplete="off" value={monto} onChange={(e) => setMonto(e.target.value)} />
        <Campo etiqueta="Fecha" type="date" value={fecha} onChange={(e) => setFecha(e.target.value)} />
        <div className="acciones">
          <button type="button" className="boton" onClick={alCerrar}>
            Cancelar
          </button>
          <button type="submit" className="boton pri" disabled={enviando || !origen || !monto.trim()}>
            {enviando ? "Guardando…" : "Registrar pago"}
          </button>
        </div>
      </form>
      {dialogo}
    </Dialogo>
  );
}
