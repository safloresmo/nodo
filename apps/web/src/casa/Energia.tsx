import { useState } from "react";
import { pesosToCents } from "@nodo/core";
import { type Servicio as Nombre, diceElCambio } from "@nodo/casa/energia";
import { Barras } from "../bloques/Barras.tsx";
import { montoTexto, numero } from "../lib/formato.ts";
import { Medidor } from "./dibujos.tsx";
import "./casa.css";

// Lo que dicen los recibos de luz, agua y gas: lo pagado cada periodo con su consumo y cuánto cambió. Todo viene calculado del
// servidor; aquí solo se cuenta y se dibuja. Sin tarifas ni consejos: nada de eso tiene fuente.

interface Periodo {
  fecha: string;
  etiqueta: string;
  costo: string;
  consumo: number | null;
  por_unidad: string | null;
}
interface Cambio {
  fecha: string;
  pct_costo: number | null;
  pct_consumo: number | null;
  pct_por_unidad: number | null;
}
export interface Servicio {
  servicio: Nombre;
  unidad: string;
  periodo: string;
  frase: string;
  ultimo: Periodo;
  contra_anterior: Cambio | null;
  contra_anio: Cambio | null;
  periodos: Periodo[];
}
export interface LecturaDeEnergia {
  disponible: boolean;
  servicios: Servicio[];
  frase: string | null;
}

/** La frase del servidor lleva el importe en claro; aquí pasa por el mismo tapado que el resto de los pesos. */
const frasePrivada = (s: Servicio) => s.frase.replace(/\$[\d,]+\.\d{2}/, montoTexto(s.ultimo.costo));
const cents = (pesos: string) => pesosToCents(pesos) ?? 0;

/** El panel «Energía» de Casa: una frase con lo que pagaste, el costo y el consumo de cada periodo y lo que cuesta cada unidad. */
export function EnergiaDeCasa({ energia }: { energia: LecturaDeEnergia | undefined }) {
  const [elegido, setElegido] = useState<Nombre | null>(null);
  if (!energia?.disponible) return null;
  const lista = energia.servicios;
  // el que se abre es el del recibo más nuevo; a igual fecha, el primero (luz, agua, gas)
  const s = lista.find((x) => x.servicio === elegido) ?? lista.reduce<Servicio | undefined>((a, x) => (!a || x.ultimo.fecha > a.ultimo.fecha ? x : a), undefined);
  if (!s) {
    return (
      <section className="hoja casa-bloque casa-energia casa-energia-vacia" aria-label="Energía">
        <Medidor nivel={0} />
        <div>
          <h2>Energía</h2>
          <p className="casa-frase">Aquí verás cuánto gastas de luz, agua y gas.</p>
          <p className="gris">Al marcar «Pagado» en un pago de la casa, elige si es luz, agua o gas y anota lo que marcó el medidor: con eso se dibuja cómo cambia de un periodo a otro.</p>
        </div>
      </section>
    );
  }
  const que = s.servicio.toLowerCase();
  const consumos = s.periodos.filter((p) => p.consumo !== null);
  const con = s.ultimo.por_unidad !== null;
  // la aguja marca el último periodo contra el mayor de los que se ven: con consumo, el consumo; si no, lo pagado
  const serie = consumos.length > 1 ? consumos.map((p) => p.consumo!) : s.periodos.map((p) => cents(p.costo));
  const nivel = serie.length ? serie[serie.length - 1]! / Math.max(...serie, 1) : 0;
  return (
    <section className="hoja casa-bloque casa-energia" aria-label="Energía">
      <div className="casa-energia-cabeza">
        <Medidor nivel={nivel} />
        <div>
          <h2>Energía</h2>
          <p className="casa-frase">{frasePrivada(s)}</p>
        </div>
      </div>
      {lista.length > 1 && (
        <div className="casa-energia-servicios" role="group" aria-label="Servicio">
          {lista.map((x) => (
            <button key={x.servicio} type="button" className={x.servicio === s.servicio ? "boton pri" : "boton"} aria-pressed={x.servicio === s.servicio} onClick={() => setElegido(x.servicio)}>
              {x.servicio}
            </button>
          ))}
        </div>
      )}
      <h3 className="casa-energia-titulo">Lo que pagaste de {que}</h3>
      <Barras d={{ estado: "ok", tipo: "barras", barras: s.periodos.map((p) => ({ etiqueta: p.etiqueta, valor: cents(p.costo) })), formato: "dinero" }} titulo={`Lo que pagaste de ${que} cada ${s.periodo}`} coleccion="" forma="columnas" />
      {consumos.length > 0 && (
        <>
          <h3 className="casa-energia-titulo">Lo que consumiste ({s.unidad})</h3>
          <Barras d={{ estado: "ok", tipo: "barras", barras: consumos.map((p) => ({ etiqueta: p.etiqueta, valor: p.consumo! })), formato: "numero" }} titulo={`Consumo de ${que} en ${s.unidad} cada ${s.periodo}`} coleccion="" forma="columnas" />
        </>
      )}
      <ul className="casa-filas casa-energia-datos">
        {con && (
          <li>
            <span className="casa-texto">
              Cada {s.unidad}
              <small>{s.ultimo.etiqueta}</small>
            </span>
            <b>{montoTexto(s.ultimo.por_unidad!)}</b>
            {s.contra_anterior?.pct_por_unidad != null && <small className="gris">{diceElCambio(s.contra_anterior.pct_por_unidad)} que el {s.periodo} anterior</small>}
          </li>
        )}
        {s.ultimo.consumo !== null && s.contra_anterior?.pct_consumo != null && (
          <li>
            <span className="casa-texto">
              Consumo
              <small>
                {numero(s.ultimo.consumo)} {s.unidad}
              </small>
            </span>
            <small className="gris">{diceElCambio(s.contra_anterior.pct_consumo)} que el {s.periodo} anterior</small>
          </li>
        )}
        {s.contra_anio?.pct_costo != null && s.contra_anterior?.pct_costo != null && (
          <li>
            <span className="casa-texto">
              Contra el {s.periodo} anterior
              <small>{diceElCambio(s.contra_anterior.pct_costo)} de lo que pagaste</small>
            </span>
          </li>
        )}
      </ul>
    </section>
  );
}
