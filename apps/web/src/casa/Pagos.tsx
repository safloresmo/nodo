import { type FormEvent, useState } from "react";
import { ErrorDeAccion, accion } from "../lib/api.ts";
import { montoTexto, pesos as pesosCentavos } from "../lib/formato.ts";
import { CasillaDeFinanzas, type EnFinanzas, type Finanzas, dicho, useFinanzas } from "../dinero/Casilla.tsx";
import { HojaDelGasto } from "../dinero/HojaDelGasto.tsx";
import { useAviso } from "../ui/Aviso.tsx";
import { Campo, Selector } from "../ui/Campo.tsx";
import { comparacion, encabezadoDePagos, fechaCorta, hoyLocal, lineaDePago, lineaDelUltimo, montoInicial, pagoUrgente } from "./fechas.ts";

export interface FilaCuidado {
  registro: string;
  version: number;
  concepto: string;
  fecha: string;
  dias: number;
  nivel: string;
  costo?: string | null;
  ultimo_pago?: string | null;
  pago_anterior?: string | null;
  cada_meses?: number | null;
  tipo?: string | null;
  compra_el?: string | null;
  garantia_meses?: number | null;
  servicio?: string | null;
  unidad?: string | null;
}
export interface Cuidados {
  con_pagos: boolean;
  con_energia?: boolean;
  con_garantias?: boolean;
  pagos: FilaCuidado[];
  /** Lo ya pagado, lo más nuevo primero. */
  pagados?: { registro: string; concepto: string; fecha: string; monto: string }[];
  mantenimiento: FilaCuidado[];
  garantias: FilaCuidado[];
}

const MOTIVO = "pagos de la casa, desde Casa";
const SERVICIOS = ["Luz", "Agua", "Gas"] as const;
/** Lo que sugiere el nombre del pago; solo se propone, la persona lo confirma. */
const servicioDe = (concepto: string): string => SERVICIOS.find((s) => new RegExp(`\\b${s}\\b`, "i").test(concepto)) ?? "";
const SUGERIDOS = ["Luz", "Agua", "Gas", "Internet", "Renta", "Mantenimiento del edificio"];
const CADA = [{ meses: 1, texto: "Cada mes" }, { meses: 2, texto: "Cada 2 meses" }, { meses: 3, texto: "Cada 3 meses" }, { meses: 6, texto: "Cada 6 meses" }, { meses: 12, texto: "Cada año" }, { meses: 0, texto: "No se repite" }];
const mensajeDe = (e: unknown) => (e instanceof ErrorDeAccion ? e.message : "No se pudo. Inténtalo otra vez.");

/** Los pagos de la casa: qué sigue, cuándo y cuánto; «Pagado» pide el monto real, lo compara con el recibo anterior y programa el siguiente. */
export function PagosCasa({ areaId, cuidados, hoy, escribe, conGente, alCambiar }: { areaId: string; cuidados: Cuidados; hoy: string; escribe: boolean; conGente: boolean; alCambiar: () => void }) {
  const avisar = useAviso();
  const [pagando, setPagando] = useState<string | null>(null);
  const [viendo, setViendo] = useState<string | null>(null);
  const [nuevo, setNuevo] = useState(false);
  const [concepto, setConcepto] = useState("");
  const [fecha, setFecha] = useState("");
  const [cada, setCada] = useState(1);
  const [suele, setSuele] = useState("");
  const [servicio, setServicio] = useState("");
  const [unidad, setUnidad] = useState("litros");
  const [ocupado, setOcupado] = useState(false);
  const [repartir, setRepartir] = useState<{ concepto: string; monto: string; codigo?: string; texto?: string } | null>(null);
  if (!cuidados.con_pagos) return null;

  async function pagado(f: FilaCuidado, monto: string, finanzas: ReturnType<Finanzas["campo"]>, energia: Record<string, unknown>) {
    setOcupado(true);
    try {
      const r = await accion<{ ya_estaba: boolean; pagado: string | null; diferencia: string | null; siguiente: string | null; lote: string | null; en_finanzas?: EnFinanzas | null }>("casa.cumplir_vencimiento", { area: areaId, vencimiento: f.registro, monto: monto.trim(), vence: f.fecha, motivo: MOTIVO, ...energia, ...finanzas });
      if (r.ya_estaba) {
        // otra persona lo pagó antes o la pantalla estaba vieja: no se escribió nada ni se ofrece repartir
        avisar(`«${f.concepto}»: ya estaba registrado`);
        setPagando(null);
        return;
      }
      const cmp = comparacion(r.diferencia, montoTexto);
      avisar(`«${f.concepto}» pagado${cmp ? `: ${cmp}` : ""}${r.siguiente ? `. Sigue el ${fechaCorta(r.siguiente, hoy)}` : ""}${dicho(r)}`, r.lote ? () => void deshacer(f, r.lote!) : undefined);
      setPagando(null);
      if (conGente && r.pagado) setRepartir({ concepto: f.concepto, monto: r.pagado });
    } catch (e) {
      avisar(mensajeDe(e));
    } finally {
      setOcupado(false);
      alCambiar();
    }
  }

  /** Regresa la fecha y los pagos como estaban, y quita la oferta de repartir. */
  async function deshacer(f: FilaCuidado, lote: string) {
    try {
      await accion("nucleo.deshacer_carga", { lote, motivo: "deshecho desde Casa" });
      setRepartir(null);
      avisar(`«${f.concepto}» vuelve a como estaba`);
    } catch (e) {
      avisar(mensajeDe(e));
    } finally {
      alCambiar();
    }
  }

  async function anadir(ev: FormEvent) {
    ev.preventDefault();
    if (!concepto.trim() || !fecha) return;
    setOcupado(true);
    try {
      await accion("casa.registrar_vencimiento", { area: areaId, concepto: concepto.trim(), fecha, pago: true, tipo: "Servicio", ...(servicio ? { servicio, ...(servicio === "Gas" ? { unidad } : {}) } : {}), ...(cada ? { cada_meses: cada } : {}), ...(suele.trim() ? { costo: suele.trim() } : {}), motivo: MOTIVO });
      avisar(`«${concepto.trim()}» añadido a los pagos`);
      setNuevo(false);
      setConcepto("");
      setFecha("");
      setSuele("");
      setServicio("");
    } catch (e) {
      avisar(mensajeDe(e));
    } finally {
      setOcupado(false);
      alCambiar();
    }
  }

  async function reparto(confirmacion?: string) {
    if (!repartir) return;
    setOcupado(true);
    try {
      await accion("casa.registrar_gasto", { area: areaId, concepto: repartir.concepto, monto: repartir.monto, motivo: "pago de la casa repartido, desde Casa", finanzas: false, ...(confirmacion ? { confirmacion } : {}) });
      avisar(`«${repartir.concepto}» repartido entre quienes viven aquí`);
      setRepartir(null);
    } catch (e) {
      const detalle = e instanceof ErrorDeAccion ? (e.detalle as { confirmacion?: string; monto?: number } | undefined) : undefined;
      if (detalle?.confirmacion) setRepartir({ ...repartir, codigo: detalle.confirmacion, texto: `Esto mueve ${pesosCentavos(detalle.monto ?? 0)}. ¿Lo confirmas?` });
      else avisar(mensajeDe(e));
    } finally {
      setOcupado(false);
      alCambiar();
    }
  }

  return (
    <div className="hoja casa-bloque casa-pagos">
      <h2>
        Pagos de la casa <span className="gris">{encabezadoDePagos(cuidados.pagos)}</span>
      </h2>
      <ul className="casa-filas">
        {cuidados.pagos.map((f) => {
          const normal = f.ultimo_pago ?? f.costo;
          const ultimo = lineaDelUltimo(f, montoTexto);
          return (
            <li key={f.registro} className="pago-fila">
              <span className={f.dias < 0 ? "casa-texto rojo" : "casa-texto"}>
                {f.concepto}
                <small>{lineaDePago(f, hoy, montoTexto)}</small>
                {ultimo && <small>{ultimo}</small>}
              </span>
              {escribe && (
                <button type="button" className={pagoUrgente(f.dias) ? "boton pri" : "boton"} aria-label={`Pagado: ${f.concepto}`} aria-expanded={pagando === f.registro} onClick={() => { setPagando(pagando === f.registro ? null : f.registro); }}>
                  Pagado
                </button>
              )}
              {pagando === f.registro && (
                <FormaDePago areaId={areaId} fila={f} normal={montoInicial(normal)} hoy={hoy} ocupado={ocupado} conEnergia={cuidados.con_energia === true} alPagar={(monto, finanzas, energia) => void pagado(f, monto, finanzas, energia)} />
              )}
            </li>
          );
        })}
      </ul>
      {!!cuidados.pagados?.length && (
        <details className="pago-hechos">
          <summary>Lo que ya pagaste</summary>
          <ul className="casa-filas">
            {cuidados.pagados.map((p) => (
              <li key={p.registro}>
                <button type="button" className="pago-hecho" onClick={() => setViendo(p.registro)}>
                  <span className="casa-texto">
                    {p.concepto}
                    <small>{fechaCorta(p.fecha, hoy)}</small>
                  </span>
                  <b>{montoTexto(p.monto)}</b>
                </button>
              </li>
            ))}
          </ul>
        </details>
      )}
      {viendo && <HojaDelGasto areaId={areaId} clave="pagos_hechos" registro={viendo} alCambiar={alCambiar} alCerrar={() => setViendo(null)} />}
      {repartir && (
        <div className="casa-confirmar" role="region" aria-label="Repartir el pago">
          <p>{repartir.texto ?? `¿Repartir ${montoTexto(repartir.monto)} de «${repartir.concepto}» entre quienes viven aquí? Queda en los gastos compartidos de Casa y no se anota otra vez en Finanzas.`}</p>
          <div className="casa-acciones">
            <button type="button" className="boton pri" disabled={ocupado} onClick={() => void reparto(repartir.codigo)}>{repartir.codigo ? "Confirmar" : "Repartir"}</button>
            <button type="button" className="boton" onClick={() => setRepartir(null)}>No repartir</button>
          </div>
        </div>
      )}
      {escribe && !nuevo && (
        <div className="casa-acciones">
          <button type="button" className="boton" onClick={() => setNuevo(true)}>Añadir un pago</button>
        </div>
      )}
      {escribe && nuevo && (
        <form className="pago-nuevo" onSubmit={(ev) => void anadir(ev)}>
          <div className="super-sugeridos" role="group" aria-label="Pagos comunes">
            {SUGERIDOS.map((s) => <button key={s} type="button" className="boton super-sugerido" onClick={() => { setConcepto(s); setServicio(cuidados.con_energia ? servicioDe(s) : ""); }}>{s}</button>)}
          </div>
          <Campo etiqueta="Qué se paga" value={concepto} onChange={(e) => setConcepto(e.target.value)} maxLength={200} />
          {cuidados.con_energia && (
            <Selector etiqueta="Es de" value={servicio} onChange={(e) => setServicio(e.target.value)}>
              <option value="">Otro pago</option>
              {SERVICIOS.map((x) => <option key={x} value={x}>{x}</option>)}
            </Selector>
          )}
          {servicio === "Gas" && (
            <Selector etiqueta="El gas se mide en" value={unidad} onChange={(e) => setUnidad(e.target.value)}>
              <option value="litros">Litros</option>
              <option value="m³">m³</option>
            </Selector>
          )}
          <Campo etiqueta="Próxima fecha de pago" type="date" value={fecha} min={hoyLocal()} onChange={(e) => setFecha(e.target.value)} />
          <Selector etiqueta="Cada cuánto" value={cada} onChange={(e) => setCada(Number(e.target.value))}>
            {CADA.map((c) => <option key={c.meses} value={c.meses}>{c.texto}</option>)}
          </Selector>
          <Campo etiqueta="Cuánto suele ser (opcional)" value={suele} onChange={(e) => setSuele(e.target.value)} placeholder="450.00" inputMode="decimal" />
          <div className="casa-acciones">
            <button type="submit" className="boton pri" disabled={!concepto.trim() || !fecha || ocupado}>Añadir</button>
            <button type="button" className="boton" onClick={() => setNuevo(false)}>Cancelar</button>
          </div>
        </form>
      )}
    </div>
  );
}

/** Cuánto fue de verdad, y si va también a Finanzas. */
function FormaDePago({ areaId, fila, normal, hoy, ocupado, conEnergia, alPagar }: { areaId: string; fila: FilaCuidado; normal: string; hoy: string; ocupado: boolean; conEnergia: boolean; alPagar: (monto: string, finanzas: ReturnType<Finanzas["campo"]>, energia: Record<string, unknown>) => void }) {
  const [monto, setMonto] = useState(normal);
  const [servicio, setServicio] = useState(fila.servicio ?? servicioDe(fila.concepto));
  const [unidad, setUnidad] = useState(fila.unidad ?? "litros");
  const [consumo, setConsumo] = useState("");
  const medida = servicio === "Luz" ? "kWh" : servicio === "Agua" ? "m³" : unidad;
  const kilos = Number(consumo.replace(",", "."));
  const f = useFinanzas({ area: areaId, clave: "pagos_hechos", concepto: fila.concepto, monto, fecha: hoy });
  return (
    <form
      className="pago-form"
      onSubmit={(ev) => {
        ev.preventDefault();
        if (monto.trim()) alPagar(monto.trim(), f.campo(), conEnergia && servicio ? { ...(fila.servicio ? {} : { servicio }), ...(servicio === "Gas" ? { unidad } : {}), ...(consumo.trim() && kilos > 0 ? { consumo: kilos } : {}) } : {});
      }}
    >
      <Campo etiqueta={`Cuánto fue de ${fila.concepto}`} value={monto} onChange={(e) => setMonto(e.target.value)} placeholder="450.00" inputMode="decimal" autoFocus />
      {conEnergia && !fila.servicio && (
        <Selector etiqueta="Es de" value={servicio} onChange={(e) => setServicio(e.target.value)}>
          <option value="">Otro pago</option>
          {SERVICIOS.map((x) => <option key={x} value={x}>{x}</option>)}
        </Selector>
      )}
      {conEnergia && servicio === "Gas" && !fila.unidad && (
        <Selector etiqueta="El gas se mide en" value={unidad} onChange={(e) => setUnidad(e.target.value)}>
          <option value="litros">Litros</option>
          <option value="m³">m³</option>
        </Selector>
      )}
      {conEnergia && servicio && <Campo etiqueta={`Cuánto consumiste (${medida}), opcional`} value={consumo} onChange={(e) => setConsumo(e.target.value)} placeholder="230" inputMode="decimal" />}
      <CasillaDeFinanzas f={f} area={areaId} />
      <button type="submit" className="boton pri" disabled={!monto.trim() || ocupado || (consumo.trim() !== "" && !(kilos > 0))}>
        Guardar pago
      </button>
    </form>
  );
}
