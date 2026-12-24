import { Composicion } from "../bloques/Composicion.tsx";
import { Linea } from "../bloques/Linea.tsx";
import type { Ok } from "../bloques/tipos.ts";
import { Hoja } from "./comun.tsx";

const centavos = (pesos: string) => Math.round(Number(pesos) * 100);

export interface Reparto {
  partes: { clave: string; nombre: string; monto: string }[];
  total: string;
  retiro_sin_valor: boolean;
}

/** Lo que tienes, repartido por tipo, con su cifra y su porcentaje. Las deudas no entran: son lo que debes. */
export function LoQueTienes({ reparto }: { reparto: Reparto }) {
  if (reparto.partes.length === 0) return null;
  const partes = reparto.partes.map((p) => ({ etiqueta: p.nombre, valor: centavos(p.monto) })).sort((a, b) => b.valor - a.valor);
  const d: Ok<"composicion"> = { estado: "ok", tipo: "composicion", partes, total: centavos(reparto.total), descartadas: 0, formato: "dinero", moneda: "MXN" };
  return (
    <Hoja titulo="Lo que tienes en cuentas e inversiones">
      <Composicion d={d} titulo="Lo que tienes" coleccion="" forma="apilada" />
      <p className="pie">Suma lo que tiene saldo a favor, sin deudas: una cuenta en negativo no resta aquí, y por eso puede salir más que el «Tienes» de la portada.</p>
      {reparto.retiro_sin_valor && <p className="pie">El retiro va por lo aportado (estimado): aún no anotas cuánto vale.</p>}
    </Hoja>
  );
}

/** Lo que tienes menos lo que debes, al cierre de cada mes de los últimos 12. */
export function PatrimonioPorMes({ puntos }: { puntos: { fecha: string; valor: string }[] }) {
  const d: Ok<"linea"> = { estado: "ok", tipo: "linea", puntos: puntos.map((p) => ({ fecha: p.fecha, valor: centavos(p.valor) })), formato: "dinero", moneda: "MXN", nombre: "Patrimonio" };
  return (
    <Hoja titulo="Patrimonio mes a mes">
      <Linea d={d} titulo="Patrimonio mes a mes" agrupar="mes" coleccion="" forma="linea" />
      <p className="pie">Lo que tienes menos lo que debes. Las inversiones y el retiro, a su último valor anotado; sin valor, por lo aportado.</p>
    </Hoja>
  );
}
