import { useState } from "react";
import { Link } from "wouter";
import { accion, useAccion } from "../lib/api.ts";
import { diaMes, montoTexto } from "../lib/formato.ts";
import { useAreas } from "../marco/areas.tsx";
import { useAviso } from "../ui/Aviso.tsx";
import { Selector } from "../ui/Campo.tsx";
import { CasillaDeFinanzas, type EnFinanzas, useFinanzas } from "./Casilla.tsx";
import "./dinero.css";

// El otro lado de un gasto, en su hoja: de dónde vino, a dónde fue, qué hacer si los dos montos ya no coinciden, y cómo conectarlo.

interface Lado { concepto: string; monto: string; moneda: string; fecha: string }
interface Leida {
  es_gasto: boolean;
  conexion: {
    conexion: string; tipo: "gasto" | "reembolso"; registro: string; area: string; area_nombre: string; modulo: string; cosa: string | null; frase: string;
    movimiento: string; movimiento_area: string; cuenta_nombre: string; en_area: Lado | null; en_finanzas: Lado; estado: "igual" | "separados" | "sin_area" | "sin_movimiento"; se_puede_corregir: boolean;
  } | null;
}
const MOTIVO = "desde la web";
const mensajeDe = (e: unknown) => (e instanceof Error ? e.message : "No se pudo. Inténtalo otra vez.");

/** A dónde lleva «De tu viaje a Lago Azul». */
export const rutaDe = (c: { area: string; modulo: string; cosa: string | null }): string =>
  c.cosa && (c.modulo === "viajes" || c.modulo === "auto" || c.modulo === "mascotas") ? `/a/${c.area}/${{ viajes: "viajes", auto: "auto", mascotas: "mascota" }[c.modulo]}/${c.cosa}` : `/a/${c.area}`;

export function ConexionDeRegistro({ coleccion, registro, datos, alHecho }: { coleccion: string; registro: string; datos: Record<string, unknown>; alHecho: () => void }) {
  const { areas } = useAreas();
  const area = areas.find((a) => a.colecciones.some((c) => c.coleccion === coleccion));
  const clave = area?.colecciones.find((c) => c.coleccion === coleccion)?.clave ?? "";
  const deFinanzas = area?.modulo === "finanzas";
  const sirve = !!area && area.nivel !== "leer" && (deFinanzas ? clave === "movimientos" : areas.some((a) => a.modulo === "finanzas"));
  const lectura = useAccion<Leida>(sirve ? "finanzas.ver_conexion" : null, { registro });
  const avisar = useAviso();
  const [ocupado, setOcupado] = useState(false);
  const hacer = async (id: string, entrada: Record<string, unknown>, texto: string) => {
    setOcupado(true);
    try {
      await accion(id, { ...entrada, motivo: MOTIVO });
      avisar(texto);
      alHecho();
    } catch (e) {
      avisar(mensajeDe(e));
      setOcupado(false);
    }
  };
  const l = lectura.datos;
  if (!l || (!l.es_gasto && !l.conexion)) return null;
  const c = l.conexion;
  if (!c || c.estado === "sin_movimiento") return deFinanzas ? <EsDe movimiento={registro} reembolso={datos.clase === "reembolso"} hacer={hacer} ocupado={ocupado} /> : <AFinanzas area={area!.area} clave={clave} registro={registro} datos={datos} alHecho={alHecho} />;
  const movimientos = areas.find((a) => a.area === c.movimiento_area)?.colecciones.find((x) => x.clave === "movimientos")?.coleccion;
  const rutaDelMovimiento = movimientos ? `/a/${c.movimiento_area}?registro=${c.movimiento}&coleccion=${movimientos}` : `/a/${c.movimiento_area}`;
  const dice = (x: Lado) => montoTexto(x.monto, x.moneda);
  return (
    <section className="cx-ligado" aria-label="Conectado con" data-area={deFinanzas ? c.modulo : "finanzas"}>
      <div className="cx-renglon">
        <p>
          {deFinanzas ? <Link href={rutaDe(c)}>{c.tipo === "reembolso" ? `Reembolso. ${c.frase}` : c.frase}</Link> : <Link href={rutaDelMovimiento}>{`En Finanzas, con ${c.cuenta_nombre}`}</Link>}
          <small>{c.estado === "sin_area" ? `Ya se quitó de ${c.area_nombre}; aquí sigue` : c.tipo === "reembolso" ? "Resta de lo que costó" : c.estado === "separados" ? "Los montos ya no coinciden" : "Si corriges uno, el otro lo sigue"}</small>
        </p>
        {c.se_puede_corregir && (
          <button type="button" className="boton" disabled={ocupado} onClick={() => void hacer("finanzas.soltar_conexion", { conexiones: [c.conexion] }, "Ya no están conectados; los dos se quedan")}>
            Soltar
          </button>
        )}
      </div>
      {c.estado === "separados" && c.en_area && c.se_puede_corregir && (
        <div className="cx-elegir">
          <p>{c.en_area.moneda === c.en_finanzas.moneda ? "¿Cuál es el bueno?" : `${c.area_nombre} cambió a ${dice(c.en_area)}. Si te cobraron otra cosa, corrígelo en Finanzas.`}</p>
          <div>
            {c.en_area.moneda === c.en_finanzas.moneda && (
              <>
                <button type="button" className="boton" disabled={ocupado} onClick={() => void hacer("finanzas.igualar_conexion", { conexion: c.conexion, usar: "area" }, "Los dos dicen lo mismo")}>
                  {`${dice(c.en_area)}, de ${c.area_nombre}`}
                </button>
                <button type="button" className="boton" disabled={ocupado} onClick={() => void hacer("finanzas.igualar_conexion", { conexion: c.conexion, usar: "finanzas" }, "Los dos dicen lo mismo")}>
                  {`${dice(c.en_finanzas)}, de Finanzas`}
                </button>
              </>
            )}
            <button type="button" className="boton" disabled={ocupado} onClick={() => void hacer("finanzas.igualar_conexion", { conexion: c.conexion, usar: "asi" }, "Se quedan como están")}>
              Así está bien
            </button>
          </div>
        </div>
      )}
    </section>
  );
}

function AFinanzas({ area, clave, registro, datos, alHecho }: { area: string; clave: string; registro: string; datos: Record<string, unknown>; alHecho: () => void }) {
  const avisar = useAviso();
  const [ocupado, setOcupado] = useState(false);
  const centavos = [datos.monto, datos.costo, datos.precio_pagado].find((x): x is number => typeof x === "number");
  const f = useFinanzas(
    { area, clave, monto: centavos ? (centavos / 100).toFixed(2) : undefined, moneda: typeof datos.moneda === "string" ? datos.moneda : undefined, fecha: [datos.fecha, datos.abierto, datos.comprado_el].find((x): x is string => typeof x === "string"), concepto: typeof datos.concepto === "string" ? datos.concepto : undefined },
    { omision: false },
  );
  if (!f.hay) return null;
  async function anotar() {
    const { finanzas } = f.campo();
    if (!finanzas) return;
    const { area: en, ...resto } = finanzas;
    setOcupado(true);
    try {
      const r = await accion<EnFinanzas>("finanzas.anotar_de_area", { registro, en, ...resto, motivo: MOTIVO });
      avisar(r.ya_estaba ? "Ya estaba en Finanzas: quedaron conectados" : "También quedó en Finanzas");
      alHecho();
    } catch (e) {
      avisar(mensajeDe(e));
      setOcupado(false);
    }
  }
  return (
    <section className="cx-ligado" aria-label="Llevarlo a Finanzas">
      <CasillaDeFinanzas f={f} area={area} />
      {f.si && (
        <button type="button" className="boton pri" disabled={ocupado} onClick={() => void anotar()}>
          {f.parecido ? "Conectar" : "Anotar en Finanzas"}
        </button>
      )}
    </section>
  );
}

export interface Cosas {
  areas: { area: string; nombre: string; modulo: string; con_cosa: boolean; cosas: { cosa: string; nombre: string }[] }[];
  gastos: (Lado & { movimiento: string; frase: string })[];
}
/** Lo que se elige va como «área|cosa»; `deQueEs` lo separa. */
export const deQueEs = (elegido: string): { area: string; cosa?: string } => {
  const [area, cosa] = elegido.split("|");
  return { area: area!, ...(cosa ? { cosa } : {}) };
};
export function OpcionesDeCosas({ areas }: { areas: Cosas["areas"] }) {
  return (
    <>
      {areas.filter((a) => !a.con_cosa).map((a) => (
        <option key={a.area} value={a.area}>
          {a.nombre}
        </option>
      ))}
      {areas.filter((a) => a.con_cosa).map((a) => (
        <optgroup key={a.area} label={a.nombre}>
          {a.cosas.map((x) => (
            <option key={x.cosa} value={`${a.area}|${x.cosa}`}>
              {x.nombre}
            </option>
          ))}
        </optgroup>
      ))}
    </>
  );
}

/** «¿De qué es?»: un viaje, una mascota, un auto, la casa, la salud; de un reembolso, el gasto que te devolvieron. */
function EsDe({ movimiento, reembolso, hacer, ocupado }: { movimiento: string; reembolso: boolean; hacer: (id: string, entrada: Record<string, unknown>, texto: string) => Promise<void>; ocupado: boolean }) {
  const [elegido, setElegido] = useState("");
  const cosas = useAccion<Cosas>("finanzas.cosas_para_conectar", { movimiento });
  const c = cosas.datos;
  if (!c || (!c.areas.length && !c.gastos.length)) return null;
  const guardar = () => {
    const { area: de, cosa } = deQueEs(elegido);
    void hacer("finanzas.es_de", reembolso ? { movimiento, gasto: elegido } : { movimiento, de, ...(cosa ? { cosa } : {}) }, "Quedaron conectados");
  };
  return (
    <section className="cx-ligado cx-esde" aria-label="De qué es">
      <Selector etiqueta={reembolso ? "¿De qué gasto es el reembolso?" : "¿De qué es este gasto?"} value={elegido} onChange={(e) => setElegido(e.target.value)}>
        <option value="">No lo sé, o de nada en particular</option>
        {c.gastos.map((g) => (
          <option key={g.movimiento} value={g.movimiento}>
            {`${g.concepto}, ${montoTexto(g.monto, g.moneda)} del ${diaMes(g.fecha)}. ${g.frase}`}
          </option>
        ))}
        <OpcionesDeCosas areas={c.areas} />
      </Selector>
      {elegido && (
        <button type="button" className="boton pri" disabled={ocupado} onClick={guardar}>
          Conectar
        </button>
      )}
    </section>
  );
}
