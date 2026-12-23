import { useEffect } from "react";
import { Link } from "wouter";
import { useAccion } from "../lib/api.ts";
import { pesosEnteros } from "../lib/formato.ts";
import { useOculto } from "../lib/useOculto.ts";
import { Balanza } from "./dibujos.tsx";
import "./casa.css";

interface Lectura {
  yo: { persona: string };
  personas: { persona: string; nombre: string }[];
  saldos: { moneda_principal: string };
  gastos_recientes: { pago: string; nombre: string; monto: number; moneda: string }[];
}

/** Encima del tablero «Dinero de la casa»: la balanza con lo que puso cada quien. Sin gastos compartidos, avisa por `alSaber` para que el tablero vacío no se pinte. */
export function DineroDeCasa({ areaId, alSaber }: { areaId: string; alSaber: (vacio: boolean) => void }) {
  const lectura = useAccion<Lectura>("casa.resumen_casa", { area: areaId, campos: ["personas", "saldos", "gastos_recientes"] });
  const oculto = useOculto();
  const d = lectura.datos;
  const gastos = d ? d.gastos_recientes.filter((g) => g.moneda === d.saldos.moneda_principal) : null;
  const vacio = gastos !== null && gastos.length === 0;
  useEffect(() => {
    if (gastos) alSaber(vacio);
  }, [gastos, vacio, alSaber]);
  if (!d || !gastos) return null;
  if (vacio) {
    return (
      <section className="hoja casa-vacio-hoja" aria-label="Todavía no hay gastos compartidos">
        <Balanza a={0} b={0} />
        <div>
          <h2>Aquí se cuadran las cuentas de la casa</h2>
          <p className="gris">Cuando alguien pague algo de la casa y lo repartan, esta balanza muestra quién ha puesto más y cuánto falta para quedar a mano.</p>
          <Link href={`/a/${areaId}`} className="boton pri enlace-boton">
            Registrar un gasto compartido
          </Link>
        </div>
      </section>
    );
  }
  const por = new Map<string, { nombre: string; monto: number }>();
  for (const g of gastos) por.set(g.pago, { nombre: g.pago === d.yo.persona ? "Tú" : g.nombre, monto: (por.get(g.pago)?.monto ?? 0) + g.monto });
  const lista = [...por.values()].sort((a, b) => b.monto - a.monto);
  const [uno, dos] = lista;
  return (
    <section className="hoja casa-dos-platos" aria-label="Quién ha puesto">
      <Balanza a={oculto ? 0 : (uno?.monto ?? 0)} b={oculto ? 0 : (dos?.monto ?? 0)} />
      <div>
        <h2>Quién ha puesto</h2>
        <ul>
          {lista.map((x) => (
            <li key={x.nombre}>
              <span>{x.nombre}</span>
              <b>{oculto ? "•••" : pesosEnteros(x.monto)}</b>
            </li>
          ))}
        </ul>
        <p className="gris">Suma de los últimos gastos compartidos.</p>
      </div>
    </section>
  );
}
