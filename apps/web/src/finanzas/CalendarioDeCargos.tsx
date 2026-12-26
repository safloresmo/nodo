import { pesosToCents } from "@nodo/core";
import { type CSSProperties, useState } from "react";
import { cargosDelMes, mesDeFecha, mesMas } from "../lib/calendario-mes.ts";
import { fechaCorta, pesos } from "../lib/formato.ts";
import { estaOculto } from "../lib/oculto.ts";
import { CalendarioDeMes, nombreDelMes } from "../ui/CalendarioDeMes.tsx";
import { MarcaDeFila } from "../ui/objetos/MarcaDeFila.tsx";
import { LogoDeMarca } from "../ui/LogoDeMarca.tsx";
import { Rodillo } from "../ui/Rodillo.tsx";
import { importe } from "./comun.tsx";
import "./calendario-cargos.css";

export interface CargoDeCalendario {
  registro: string;
  nombre: string;
  monto: string | null;
  moneda: string;
  logo: string | null;
  fechas: string[];
  tono: string;
}

const MESES_ADELANTE = 11;
const centavos = (m: string | null) => (m === null ? 0 : (pesosToCents(m) ?? 0));

/** Los cargos de los próximos doce meses sobre un calendario de escritorio, con lo que falta pagar del mes arriba y la lista de lo que viene abajo. */
export function CalendarioDeCargos({ cargos, hoy }: { cargos: CargoDeCalendario[]; hoy: string }) {
  const mes0 = mesDeFecha(hoy);
  const [mes, setMes] = useState(mes0);
  const delMes = cargosDelMes(cargos, mes);
  const total = delMes.reduce((a, x) => a + centavos(x.cargo.monto), 0);
  const leyenda = mes === mes0 ? "Te falta pagar este mes" : `Vence en ${nombreDelMes(mes)}`;
  const cifra = pesos(total).trim();
  const oculto = estaOculto();
  const diaDe = (fecha: string) => delMes.filter((x) => x.fecha === fecha);

  return (
    <div className="cc">
      <div className="cc-total">
        <p className="cc-cifra">
          <Rodillo texto={cifra} />
        </p>
        <p className="gris cc-leyenda" aria-hidden="true">
          {leyenda}
        </p>
        <p className="solo-lectores" aria-live="polite" aria-atomic="true">
          {leyenda}: {cifra}
        </p>
      </div>
      <CalendarioDeMes
        mes={mes}
        alCambiarMes={setMes}
        hoy={hoy}
        desde={mes0}
        hasta={mesMas(mes0, MESES_ADELANTE)}
        etiquetaDeDia={(f) =>
          diaDe(f)
            .map((x) => (oculto ? x.cargo.nombre : `${x.cargo.nombre} ${importe(x.cargo.monto, x.cargo.moneda)}`))
            .join(", ")
        }
        dia={(d) => {
          const cae = d.delMes ? diaDe(d.fecha) : [];
          if (!cae.length) return d.numero;
          return (
            <>
              {cae.slice(0, 2).map((x, i) => (
                <span key={`${x.cargo.registro}${i}`} className={`cc-marca${d.hoy ? " hoy" : ""}${cae.length > 1 ? " junta" : ""}`} style={{ "--tono": x.cargo.tono, "--corre": cae.length > 1 ? (i ? "11px" : "-11px") : "0px" } as CSSProperties}>
                  <LogoDeMarca clave={x.cargo.logo} nombre={x.cargo.nombre} />
                </span>
              ))}
              <b className="cc-etiqueta">{Number(d.fecha.slice(8))}</b>
            </>
          );
        }}
      />
      <div className="cc-proximos">
        <h3>
          Lo que viene <span className="gris">en {nombreDelMes(mes)}</span>
        </h3>
        {delMes.length === 0 ? (
          <p className="gris">Este mes no se cobra nada.</p>
        ) : (
          <ul className="cc-lista">
            {delMes.map((x, i) => (
              <li key={`${x.cargo.registro}${x.fecha}${i}`} className="cc-fila" style={{ "--tono": x.cargo.tono } as CSSProperties}>
                <MarcaDeFila clave={x.cargo.logo} nombre={x.cargo.nombre} />
                <div className="cc-quien">
                  <b>{x.cargo.nombre}</b>
                  <small className="gris">{x.fecha < hoy ? `Atrasado, era el ${fechaCorta(x.fecha, hoy)}` : x.fecha === hoy ? "Hoy" : fechaCorta(x.fecha, hoy)}</small>
                </div>
                <b className="cc-importe">{importe(x.cargo.monto, x.cargo.moneda)}</b>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
