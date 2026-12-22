import { pesosToCents } from "@nodo/core";
import { useState } from "react";
import { ErrorDeAccion, accion, useAccion } from "../lib/api.ts";
import { pesos } from "../lib/formato.ts";
import { type Area } from "../marco/areas.tsx";
import { useAviso } from "../ui/Aviso.tsx";
import { Campo, Selector } from "../ui/Campo.tsx";
import { Dialogo } from "../ui/Dialogo.tsx";
import { Cancelada, useDinero } from "./dinero.tsx";
import "./finanzas.css";

const MAX = 10;
const aCentavos = (texto: string) => pesosToCents(texto.replace(/[$,\s]/g, "")) ?? 0;

/** Reparte un gasto ya anotado en varias categorías: la hoja guarda solo cuando las partes suman el monto, al centavo. */
export function Dividir({ area, registro, version, datos, alHecho }: { area: Area; registro: string; version: number; datos: Record<string, unknown>; alHecho: () => void }) {
  const [abierta, setAbierta] = useState(false);
  return (
    <>
      <button type="button" className="boton dividir-boton" onClick={() => setAbierta(true)}>
        Dividir
      </button>
      {abierta && <Hoja area={area} registro={registro} version={version} datos={datos} alHecho={alHecho} alCerrar={() => setAbierta(false)} />}
    </>
  );
}

type Parte = { monto: string; categoria: string };

function Hoja({ area, registro, version, datos, alHecho, alCerrar }: { area: Area; registro: string; version: number; datos: Record<string, unknown>; alHecho: () => void; alCerrar: () => void }) {
  const resumen = useAccion<{ categorias_disponibles: { categoria: string; nombre: string; tipo: string | null }[] }>("finanzas.resumen", { area: area.area, campos: ["categorias_disponibles"] });
  const avisar = useAviso();
  const [dinero, dialogo] = useDinero();
  const [partes, setPartes] = useState<Parte[]>([{ monto: "", categoria: String(datos.categoria ?? "") }, { monto: "", categoria: "" }]);
  const [ocupado, setOcupado] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const total = Math.abs(Number(datos.importe ?? 0));
  const gasto = datos.clase !== "ingreso";
  const falta = total - partes.reduce((s, p) => s + aCentavos(p.monto), 0);
  const cuadra = falta === 0 && partes.every((p) => aCentavos(p.monto) > 0 && p.categoria);
  const cambiar = (k: number, cambio: Partial<Parte>) => setPartes((ps) => ps.map((p, i) => (i === k ? { ...p, ...cambio } : p)));

  async function guardar() {
    setOcupado(true);
    setError(null);
    try {
      const r = await dinero<{ lote: string }>("finanzas.dividir_movimiento", { area: area.area, movimiento: registro, version, partes: partes.map((p) => ({ monto: p.monto.replace(/[$,\s]/g, ""), categoria: p.categoria })), motivo: "dividido desde la web" });
      alHecho();
      avisar(`Listo: dividido en ${partes.length}`, async () => {
        try {
          await accion("finanzas.deshacer_operacion", { lote: r.lote, motivo: "deshecho desde la web" });
          alHecho();
          avisar("División deshecha");
        } catch (e) {
          avisar((e as Error).message);
        }
      });
    } catch (e) {
      setOcupado(false);
      if (!(e instanceof Cancelada)) setError(e instanceof ErrorDeAccion ? e.message : "No se pudo dividir.");
    }
  }

  return (
    <Dialogo abierto onCerrar={alCerrar} titulo="Dividir en categorías" clase="captura">
      {!resumen.datos ? (
        <p className="gris">{resumen.error ? resumen.error.message : "Cargando tus categorías…"}</p>
      ) : (
        <form
          className="dividir"
          onSubmit={(ev) => {
            ev.preventDefault();
            if (cuadra) void guardar();
          }}
        >
          <p className="gris">
            «{String(datos.concepto ?? "")}» es de {pesos(total)}. Reparte ese monto entre las categorías: lo que sumen debe ser exactamente eso.
          </p>
          {partes.map((p, k) => (
            <fieldset key={k} className="dividir-parte">
              <legend>Parte {k + 1}</legend>
              <Campo etiqueta="Monto" aria-label={`Monto de la parte ${k + 1}`} inputMode="decimal" autoComplete="off" placeholder="0.00" value={p.monto} onChange={(e) => cambiar(k, { monto: e.target.value })} />
              <Selector etiqueta="Categoría" aria-label={`Categoría de la parte ${k + 1}`} value={p.categoria} onChange={(e) => cambiar(k, { categoria: e.target.value })}>
                <option value="">Elige una categoría</option>
                {resumen.datos!.categorias_disponibles.filter((c) => (gasto ? c.tipo !== "ingreso" : c.tipo !== "gasto")).map((c) => (
                  <option key={c.categoria} value={c.categoria}>
                    {c.nombre}
                  </option>
                ))}
              </Selector>
              <div className="acciones-registro">
                {k === partes.length - 1 && falta > 0 && (
                  <button type="button" className="boton dividir-boton" onClick={() => cambiar(k, { monto: ((aCentavos(p.monto) + falta) / 100).toFixed(2) })}>
                    Poner lo que falta ({pesos(falta)})
                  </button>
                )}
                {partes.length > 2 && (
                  <button type="button" className="boton dividir-boton" onClick={() => setPartes((ps) => ps.filter((_, i) => i !== k))}>
                    Quitar parte {k + 1}
                  </button>
                )}
              </div>
            </fieldset>
          ))}
          {partes.length < MAX && (
            <button type="button" className="boton dividir-boton" onClick={() => setPartes((ps) => [...ps, { monto: "", categoria: "" }])}>
              Agregar otra parte
            </button>
          )}
          <p className={`dividir-resto${falta === 0 ? "" : " descuadre"}`} role="status">
            {falta > 0 ? `Falta repartir ${pesos(falta)}` : falta < 0 ? `Te pasaste por ${pesos(-falta)}` : "Cuadra: no falta nada por repartir"}
          </p>
          {error && (
            <p className="dividir-resto descuadre" role="alert">
              {error}
            </p>
          )}
          <div className="acciones">
            <button type="button" className="boton dividir-boton" onClick={alCerrar}>
              Cancelar
            </button>
            <button type="submit" className="boton pri dividir-boton" disabled={ocupado || !cuadra}>
              {ocupado ? "Guardando…" : "Dividir"}
            </button>
          </div>
          {dialogo}
        </form>
      )}
    </Dialogo>
  );
}
