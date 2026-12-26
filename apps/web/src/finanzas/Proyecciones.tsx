import { useState } from "react";
import { useAccion } from "../lib/api.ts";
import { diaMes, pesos } from "../lib/formato.ts";
import { pesosToCents } from "@nodo/core";
import { Mascara } from "../lib/Mascara.tsx";
import type { Area } from "../marco/areas.tsx";
import { Selector } from "../ui/Campo.tsx";
import { Cargable } from "../ui/Estados.tsx";
import { Objeto } from "../ui/objetos/Objeto.tsx";
import { Diferencia, Hoja, importe, mesLegible } from "./comun.tsx";
import { CaminoDelSaldo } from "./ProyeccionCamino.tsx";

interface Proyeccion {
  desde: string;
  hasta: string;
  meses: string[];
  flujo: Record<string, { mes: string; entradas: string; salidas: string; neto: string; para_metas: string }[]>;
  cuentas: { cuenta: string; nombre: string; clase: string; moneda: string; saldo: string; meses: { mes: string; saldo: string; minimo: string }[] }[];
  eventos: { fecha: string; tipo: string; concepto: string; cuenta: string | null; monto: string; moneda: string; deuda: string | null }[];
  alertas: { cuenta: string; nombre: string; mes: string; minimo: string }[];
  sin_cuenta: number;
  supuestos: string[];
}

const TIPO: Record<string, string> = { ingreso: "Ingreso", cargo_fijo: "Cargo fijo", pago: "Pago" };

/** El flujo esperado de los próximos meses y el saldo de cada cuenta al cierre de cada mes. */
export function Proyecciones({ area }: { area: Area }) {
  const [meses, setMeses] = useState(6);
  const lectura = useAccion<Proyeccion>("finanzas.proyecciones", { area: area.area, meses });
  return (
    <>
      <Cargable lectura={lectura} que="las proyecciones">
        {(p) => (
          <>
            {p.alertas.length > 0 && (
              <div className="fin-aviso" role="alert">
                {p.alertas.map((a) => {
                  const hoy = p.cuentas.find((c) => c.cuenta === a.cuenta)?.saldo;
                  const yaNegativa = hoy !== undefined && (pesosToCents(hoy) ?? 0) < 0;
                  return yaNegativa ? (
                    <p key={a.cuenta}>
                      <strong>{a.nombre}</strong> ya está en negativo hoy (<span className="neg">{importe(hoy)}</span>) y en {mesLegible(a.mes)} llegaría a <span className="neg">{importe(a.minimo)}</span>.
                    </p>
                  ) : (
                    <p key={a.cuenta}>
                      <strong>{a.nombre}</strong> se queda sin saldo en {mesLegible(a.mes)}: llegaría a <span className="neg">{importe(a.minimo)}</span>.
                    </p>
                  );
                })}
              </div>
            )}
            {p.sin_cuenta > 0 && (
              <p className="fin-aviso">
                {p.sin_cuenta === 1 ? "Un pago cuenta" : `${p.sin_cuenta} pagos cuentan`} en el flujo pero no sale de ninguna cuenta: asigna «Se paga desde» a la tarjeta o al préstamo.
              </p>
            )}
            <CaminoDelSaldo meses={p.meses} cuentas={p.cuentas} flujo={p.flujo.MXN ?? []} encabezado={<Encabezado p={p} meses={meses} alCambiar={setMeses} />} />
            {Object.entries(p.flujo).map(([moneda, filas]) => (
              <Hoja key={moneda} titulo={`Flujo por mes${Object.keys(p.flujo).length > 1 ? ` (${moneda})` : ""}`}>
                <div className="fin-tabla">
                  <table>
                    <thead>
                      <tr>
                        <th scope="col">Mes</th>
                        <th scope="col">Entra</th>
                        <th scope="col">Sale</th>
                        <th scope="col">Neto</th>
                        <th scope="col">Para metas</th>
                      </tr>
                    </thead>
                    <tbody>
                      {filas.map((f) => (
                        <tr key={f.mes}>
                          <td>{mesLegible(f.mes)}</td>
                          <td>{importe(f.entradas)}</td>
                          <td>{importe(f.salidas)}</td>
                          <td>
                            <Diferencia monto={f.neto} />
                          </td>
                          <td>{importe(f.para_metas)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </Hoja>
            ))}
            <Hoja titulo="Saldo de cada cuenta al cierre del mes">
              <div className="fin-tabla">
                <table>
                  <thead>
                    <tr>
                      <th scope="col">Cuenta</th>
                      <th scope="col">Hoy</th>
                      {p.meses.map((m) => (
                        <th key={m} scope="col">
                          {mesLegible(m)}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {p.cuentas.map((c) => (
                      <tr key={c.cuenta}>
                        <td>{c.nombre}</td>
                        <td>{importe(c.saldo, c.moneda)}</td>
                        {c.meses.map((m) => (
                          <td key={m.mes} className={m.minimo.startsWith("-") && ["efectivo", "corriente", "ahorro"].includes(c.clase) ? "neg" : undefined}>
                            {importe(m.saldo, c.moneda)}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="pie">Al {diaMes(p.hasta)}. Lo que se paga baja la deuda de la tarjeta o del préstamo.</p>
            </Hoja>
            <Hoja>
              <details className="fin-eventos">
                <summary>Lo que cuenta en esta proyección ({p.eventos.length})</summary>
                {p.eventos.length === 0 ? (
                  <p className="gris">Todavía no hay nada que proyectar: cargos fijos, ingresos recurrentes, cuotas o préstamos con pago mensual.</p>
                ) : (
                  <ul className="fin-lista">
                    {p.eventos.map((e, i) => (
                      <li key={`${e.fecha}-${i}`}>
                        <div className="fin-renglon">
                          <span>
                            <strong>{e.concepto}</strong> <span className="gris">· {TIPO[e.tipo] ?? e.tipo}</span>
                          </span>
                          <span className="fin-cifra">
                            <Diferencia monto={e.monto} moneda={e.moneda} />
                          </span>
                        </div>
                        <div className="fin-datos">
                          <span>{diaMes(e.fecha)}</span>
                          <span>{e.cuenta ?? "sin cuenta"}</span>
                          {e.deuda && <span>baja la deuda de {e.deuda}</span>}
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </details>
              <ul className="pie">
                {p.supuestos.map((s) => (
                  <li key={s}>{s}</li>
                ))}
              </ul>
            </Hoja>
          </>
        )}
      </Cargable>
    </>
  );
}

/** Lo que dice el camino: con cuánto llegas al final del tramo y el selector de cuántos meses ver. */
function Encabezado({ p, meses, alCambiar }: { p: Proyeccion; meses: number; alCambiar: (n: number) => void }) {
  const liquidas = p.cuentas.filter((x) => ["efectivo", "corriente", "ahorro"].includes(x.clase) && x.moneda === "MXN");
  const fin = liquidas.reduce((a, x) => a + (pesosToCents(x.meses.at(-1)?.saldo ?? "0") ?? 0), 0);
  return (
    <>
      <div>
        <div className="pat-cab">
          <p className="cam-titulo">Tu dinero a mano al final de {mesLegible(p.meses.at(-1) ?? p.hasta.slice(0, 7))}</p>
          <Objeto que="cartera" tamano="grande" />
        </div>
        <p className={fin < 0 ? "cam-cifra neg" : "cam-cifra"}>
          <Mascara texto={fin < 0 ? `−${pesos(-fin)}` : pesos(fin)} />
        </p>
        <p className="cam-frase">Efectivo, cuentas y ahorro, según lo que ya está anotado. No adivina compras nuevas.</p>
      </div>
      <Selector etiqueta="Meses a ver" value={meses} onChange={(e) => alCambiar(Number(e.target.value))}>
        {[3, 6, 12, 24].map((n) => (
          <option key={n} value={n}>
            {n} meses
          </option>
        ))}
      </Selector>
    </>
  );
}
