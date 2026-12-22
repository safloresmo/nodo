import { centsToPesos } from "@nodo/core";
import { type CSSProperties, type ReactNode, useEffect, useRef, useState } from "react";
import { Link } from "wouter";
import { useAccion } from "../lib/api.ts";
import { NOMBRE_DE_CLASE, montoTexto } from "../lib/formato.ts";
import { Mascara } from "../lib/Mascara.tsx";
import { Dialogo } from "../ui/Dialogo.tsx";
import { LogoDeMarca } from "../ui/LogoDeMarca.tsx";
import { type CuentaDeTarjeta, type GrupoDeCuentas, colorDeCuenta, esDeuda, legibleConBlanco, porBanco } from "./color-de-cuenta.ts";
import "./tarjetas-de-cuentas.css";

type Abrir = (c: { registro: string; version: number; valores: Record<string, unknown> }) => void;

/** El frente de una tarjeta: el banco, lo que tienes ahí y, aparte, lo que debes. */
function Frente({ grupo: g, alTocar }: { grupo: GrupoDeCuentas; alTocar?: () => void }) {
  const sola = g.cuentas.length === 1 ? g.cuentas[0]! : null;
  const primera = g.cuentas[0]!;
  const color = colorDeCuenta(primera);
  const Etiqueta = alTocar ? "li" : "div";
  const soloDeuda = g.cuentas.every(esDeuda);
  const montos: [string, number][] = [];
  if (g.tiene > 0 || !soloDeuda) montos.push([soloDeuda ? "A favor" : "Tienes", g.tiene]);
  if (g.debe > 0 || montos.length === 0) montos.push([g.debe > 0 ? "Debes" : "Sin deuda", g.debe]);
  const terminacion = sola?.terminaciones?.[0];
  return (
    <Etiqueta className={`tarjeta-cuenta${color ? "" : " sin-marca"}`} style={color ? ({ "--tarjeta": legibleConBlanco(color) } as CSSProperties) : undefined}>
      <div className="tarjeta-arriba">
        {primera.logo && <LogoDeMarca clave={primera.logo} nombre={g.nombre} {...(color ? { tema: "oscuro" as const } : {})} />}
        {alTocar ? (
          <button type="button" className="abrir-fila" aria-haspopup="dialog" onClick={alTocar}>
            {g.nombre}
          </button>
        ) : (
          <span className="tarjeta-nombre">{g.nombre}</span>
        )}
      </div>
      <dl className="tarjeta-montos">
        {montos.map(([rotulo, monto]) => (
          <div key={rotulo}>
            <dt>{rotulo}</dt>
            <dd>
              <Mascara texto={montoTexto(centsToPesos(monto), g.moneda)} />
            </dd>
          </div>
        ))}
      </dl>
      <div className="tarjeta-pie">
        <span>{sola ? (NOMBRE_DE_CLASE[sola.clase] ?? sola.clase) : `${g.cuentas.length} cuentas`}</span>
        {terminacion && <span aria-label={`Terminación ${terminacion}`}>•••• {terminacion}</span>}
      </div>
    </Etiqueta>
  );
}

function Renglon({ c, alTocar }: { c: CuentaDeTarjeta; alTocar: () => void }) {
  const negativo = c.saldo.startsWith("-");
  const debe = esDeuda(c);
  const estado = debe ? (negativo ? "Debes" : Number(c.saldo) > 0 ? "A favor" : "Sin deuda") : null;
  return (
    <li>
      <button type="button" onClick={alTocar}>
        <span>
          <strong>{c.nombre}</strong>
          <small>
            {NOMBRE_DE_CLASE[c.clase] ?? c.clase}
            {(c.terminaciones?.length ?? 0) > 0 && ` · •••• ${c.terminaciones!.join(", ")}`}
          </small>
        </span>
        <span className="tarjeta-detalle-monto">
          <Mascara texto={montoTexto((debe ? c.saldo : c.valor).replace("-", ""), c.moneda)} />
          {(estado || negativo) && <small>{estado ?? "En negativo"}</small>}
        </span>
      </button>
    </li>
  );
}

/** Las cuentas de Finanzas, una tarjeta por banco; al tocarla se ve en grande qué hay en cada cuenta. Con `solo`, únicamente esas. */
export function TarjetasDeCuentas({ areaId, solo, abrir, respaldo, marca }: { areaId: string; /** Cambia cuando el tablero se vuelve a leer: los saldos también. */ marca: unknown; solo?: string[] | undefined; abrir: Abrir; respaldo: ReactNode }) {
  const lectura = useAccion<{ cuentas: CuentaDeTarjeta[] }>("finanzas.resumen", { area: areaId, campos: ["cuentas"] });
  const [abierta, setAbierta] = useState<string | null>(null);
  const { recargar } = lectura;
  const vista = useRef(marca);
  useEffect(() => {
    if (vista.current === marca) return;
    vista.current = marca;
    recargar();
  }, [marca, recargar]);
  // mientras llega, o si falla, se ven las fichas de siempre: nunca un hueco
  if (!lectura.datos) return respaldo;
  const grupos = porBanco(lectura.datos.cuentas.filter((c) => !c.tanda && (!solo || solo.includes(c.cuenta))));
  const grupo = grupos.find((g) => g.clave === abierta);
  const editar = (c: CuentaDeTarjeta) => {
    setAbierta(null);
    abrir({ registro: c.cuenta, version: c.version, valores: { nombre: c.nombre, clase: c.clase, moneda: c.moneda } });
  };
  return (
    <>
      <ul className="tarjetas-cuentas">
        {grupos.map((g) => (
          <Frente key={g.clave} grupo={g} alTocar={() => (g.cuentas.length === 1 ? editar(g.cuentas[0]!) : setAbierta(g.clave))} />
        ))}
      </ul>
      {grupos.some((g) => g.cuentas.some((c) => c.clase === "credito")) && (
        <p className="tarjetas-hoy">
          <Link className="enlace-texto" href={`/a/${areaId}/tarjeta`}>
            ¿Qué tarjeta uso hoy?
          </Link>
        </p>
      )}
      {grupo && (
        <Dialogo abierto onCerrar={() => setAbierta(null)} titulo={`Tus cuentas en ${grupo.nombre}`} clase="ficha-banco">
          <Frente grupo={grupo} />
          <ul className="tarjeta-detalle">
            {grupo.cuentas.map((c) => (
              <Renglon key={c.cuenta} c={c} alTocar={() => editar(c)} />
            ))}
          </ul>
          <div className="acciones">
            <button type="button" className="boton" onClick={() => setAbierta(null)}>
              Cerrar
            </button>
          </div>
        </Dialogo>
      )}
    </>
  );
}
