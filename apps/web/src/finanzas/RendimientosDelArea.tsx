import { pesosToCents } from "@nodo/core";
import { useState } from "react";
import { Link } from "wouter";
import { useAccion } from "../lib/api.ts";
import { pesosEnteros } from "../lib/formato.ts";
import type { Area } from "../marco/areas.tsx";
import { Barras } from "../bloques/Barras.tsx";
import { Selector } from "../ui/Campo.tsx";
import { Cargable, Vacio } from "../ui/Estados.tsx";
import { Hoja, importe } from "./comun.tsx";
import { PilasDeDinero } from "./PilasDeDinero.tsx";
import "./finanzas.css";

interface Mes {
  mes: string;
  neto: string;
  estimado: boolean;
}
interface Plazo {
  gana: string;
  saldo: string;
}
interface Respuesta {
  cuentas: unknown[];
  analisis: {
    interes_por_mes: { total: Mes[]; cuentas: { cuenta: string; nombre: string; meses: Mes[] }[] };
    proyeccion: { cuentas: { cuenta: string; nombre: string; saldo: string; a_6: Plazo; a_12: Plazo }[]; a_6: Plazo; a_12: Plazo };
    donde_conviene: {
      colchon: string;
      parado: { cuenta: string; nombre: string; saldo: string; reserva: string; movible: string }[];
      sugerencias: { de: string; de_nombre: string; a: string; a_nombre: string; monto: string; tasa_neta: number; al_mes: string }[];
      movible: string;
      ganancia_mensual: string;
    };
  };
}

const MES = new Intl.DateTimeFormat("es-MX", { month: "short", timeZone: "UTC" });
const etiqueta = (m: Mes) => `${MES.format(new Date(`${m.mes}-01T00:00:00Z`)).replace(".", "")}${m.estimado ? "*" : ""}`;
const centavos = (s: string) => pesosToCents(s) ?? 0;

/** Lo que rinde todo el dinero: el interés de cada mes, qué pasaría sin mover nada y dónde rendiría más. Todo estimado. */
export function RendimientosDelArea({ area }: { area: Area }) {
  const lectura = useAccion<Respuesta>("finanzas.rendimientos", { area: area.area });
  return (
    <Cargable lectura={lectura} que="los rendimientos">
      {({ analisis: a }) =>
        a.proyeccion.cuentas.length === 0 && a.interes_por_mes.cuentas.length === 0 ? (
          <Vacio titulo="Todavía ninguna cuenta rinde con tasa.">
            <svg className="pil-invita" viewBox="0 0 120 80" aria-hidden="true" focusable="false">
              <rect className="a" x="14" y="34" width="34" height="38" rx="6" />
              <rect className="g" x="14" y="16" width="34" height="14" rx="6" />
              <rect className="a" x="68" y="46" width="34" height="26" rx="6" />
              <rect className="g" x="68" y="32" width="34" height="10" rx="6" strokeDasharray="5 4" />
              <path d="M6 74H114" />
            </svg>
            <p>Anota la tasa de una cuenta de ahorro o una cajita desde su ficha y aquí verás lo que pusiste y lo que gana.</p>
            <Link className="boton pri" href={`/a/${area.area}`}>
              Ir a mis cuentas
            </Link>
          </Vacio>
        ) : (
          <>
            <PorMes datos={a.interes_por_mes} />
            <Proyeccion datos={a.proyeccion} />
            <Conviene datos={a.donde_conviene} />
            <p className="gris pie">Todo es estimado con las condiciones capturadas. El banco manda.</p>
          </>
        )
      }
    </Cargable>
  );
}

function PorMes({ datos }: { datos: Respuesta["analisis"]["interes_por_mes"] }) {
  const [cuenta, setCuenta] = useState("");
  const meses = cuenta ? (datos.cuentas.find((c) => c.cuenta === cuenta)?.meses ?? datos.total) : datos.total;
  return (
    <Hoja titulo="Interés por mes">
      {datos.cuentas.length > 1 && (
        <Selector etiqueta="Cuenta" value={cuenta} onChange={(e) => setCuenta(e.target.value)}>
          <option value="">Todas</option>
          {datos.cuentas.map((c) => (
            <option key={c.cuenta} value={c.cuenta}>
              {c.nombre}
            </option>
          ))}
        </Selector>
      )}
      <Barras key={cuenta} d={{ estado: "ok", tipo: "barras", formato: "dinero", moneda: "MXN", barras: meses.map((m) => ({ etiqueta: etiqueta(m), valor: centavos(m.neto) })) }} titulo="Interés por mes" coleccion="" forma="columnas" vacio={{ texto: "Todavía no hay interés registrado en estos meses.", falta: "Anótalo con «registrar rendimiento» cuando el banco lo pague." }} />
      <p className="gris pie">* El mes en curso es lo que se estima que pagará; los demás son lo que se registró.</p>
    </Hoja>
  );
}

function Proyeccion({ datos }: { datos: Respuesta["analisis"]["proyeccion"] }) {
  if (datos.cuentas.length === 0) return null;
  return (
    <Hoja titulo="Si no mueves nada (estimado)">
      <PilasDeDinero etiqueta="Lo que tienes y lo que ganarías en 12 meses" capaBase="Lo que tienes hoy" capaExtra="Lo que ganarías en 12 meses" pilas={datos.cuentas.map((c) => ({ id: c.cuenta, nombre: c.nombre, base: centavos(c.saldo), extra: centavos(c.a_12.gana) }))} />
      <p className="gris pie">Lo que ganarías:</p>
      <div className="fin-tabla rend-proy">
        <table>
          <thead>
            <tr>
              <th scope="col">Cuenta</th>
              <th scope="col">6 meses</th>
              <th scope="col">12 meses</th>
            </tr>
          </thead>
          <tbody>
            {datos.cuentas.map((c) => (
              <tr key={c.cuenta}>
                <td>{c.nombre}</td>
                <td>{pesosEnteros(centavos(c.a_6.gana))}</td>
                <td>{pesosEnteros(centavos(c.a_12.gana))}</td>
              </tr>
            ))}
            <tr>
              <td>
                <strong>Total</strong>
              </td>
              <td>
                <strong>{pesosEnteros(centavos(datos.a_6.gana))}</strong>
              </td>
              <td>
                <strong>{pesosEnteros(centavos(datos.a_12.gana))}</strong>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <p className="fin-datos">
        <span>Quedarías con {importe(datos.a_6.saldo)} en 6 meses</span>
        <span>y {importe(datos.a_12.saldo)} en 12</span>
      </p>
      <p className="gris pie">Sin aportes ni retiros nuevos, con tus tramos, tope y retención.</p>
    </Hoja>
  );
}

function Conviene({ datos }: { datos: Respuesta["analisis"]["donde_conviene"] }) {
  const parado = datos.parado.reduce((a, p) => a + centavos(p.saldo), 0);
  return (
    <Hoja titulo="Dónde conviene tu dinero">
      {parado === 0 ? (
        <p className="gris">No tienes dinero parado en efectivo ni en cuentas corrientes.</p>
      ) : (
        <p className="fin-datos">
          <span>Sin rendir: {importe((parado / 100).toFixed(2))}</span>
          {centavos(datos.colchon) > 0 && <span>Lo que vence en 30 días se queda: {importe(datos.colchon)}</span>}
        </p>
      )}
      {datos.sugerencias.length > 0 ? (
        <ul className="fin-lista">
          {datos.sugerencias.map((s) => (
            <li key={`${s.de}-${s.a}`}>
              Si pasas {pesosEnteros(centavos(s.monto))} de {s.de_nombre} a {s.a_nombre}, ganarías unos {pesosEnteros(centavos(s.al_mes))} al mes.
            </li>
          ))}
        </ul>
      ) : (
        parado > 0 && <p className="gris">Ninguna cuenta que rinda más tiene lugar ahora.</p>
      )}
      {datos.sugerencias.length > 1 && <p className="fin-datos">En total, unos {pesosEnteros(centavos(datos.ganancia_mensual))} al mes.</p>}
      <p className="gris pie">Solo es una idea: aquí no se mueve nada.</p>
    </Hoja>
  );
}
