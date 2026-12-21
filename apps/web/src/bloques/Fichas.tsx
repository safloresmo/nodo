import { useRef } from "react";
import { NOMBRE_DE_CLASE, valorTexto } from "../lib/formato.ts";
import { TarjetasDeCuentas } from "../finanzas/TarjetasDeCuentas.tsx";
import { useFinanzasDeCuentas } from "../marco/areas.tsx";
import { useRegistros } from "../registros/contexto.ts";
import { columnasDeGaleria } from "./Galeria.tsx";
import { useAncho } from "./graficas/util.ts";
import type { Ok } from "./tipos.ts";
import { Valor } from "./Valor.tsx";

// la clase de una cuenta llega como clave interna («credito»): se muestra con su nombre
const legible = (c: { campo: string; valor: unknown }) => (c.campo === "clase" && typeof c.valor === "string" ? NOMBRE_DE_CLASE[c.valor] ?? c.valor : c.valor);

export function Fichas({ d, coleccion, campoTitulo, filtrada }: { d: Ok<"fichas">; coleccion: string; campoTitulo: string; filtrada?: boolean }) {
  const { editar } = useRegistros();
  const finanzas = useFinanzasDeCuentas(coleccion);
  const caja = useRef<HTMLUListElement>(null);
  const columnas = columnasDeGaleria(useAncho(caja), d.fichas.length, 240, 480, 1);
  const fichas = (
    <>
      <ul ref={caja} className="fichas-rejilla" style={{ gridTemplateColumns: `repeat(${columnas}, minmax(0, 1fr))`, maxWidth: d.fichas.length < 3 ? d.fichas.length * 600 : undefined }}>
        {d.fichas.map((f) => {
          // un campo vacío no dice nada en una ficha: se llena al abrirla
          const conValor = f.campos.filter((c) => c.valor !== null && c.valor !== undefined && c.valor !== "");
          return (
          <li key={f.registro} className="ficha-bloque">
            <button
              type="button"
              className="abrir-fila"
              onClick={() => editar({ coleccion, registro: f.registro, version: f.version, valores: { [campoTitulo]: f.titulo, ...Object.fromEntries(f.campos.map((c) => [c.campo, c.valor])) } })}
            >
              {f.titulo || <span className="sin-registrar">Sin registrar</span>}
            </button>
            {f.campos.length > 0 && (
              <p className="ficha-linea">
                {f.campos.flatMap((c) => {
                  const t = valorTexto(c.tipo, legible(c));
                  return t === null ? [] : [" ", <span key={c.campo} className={c.etiqueta === "Prioridad" && t === "Alta" ? "alta" : undefined}>{t}</span>];
                })}
              </p>
            )}
            {conValor.length > 0 && (
              <dl>
                {conValor.map((c) => (
                  <div key={c.campo} className={c === conValor[0] && c.tipo === "dinero" ? "ficha-principal" : undefined}>
                    <dt>{c.etiqueta}</dt>
                    <dd>
                      <Valor tipo={c.tipo} valor={legible(c)} foto={{ registro: f.registro, campo: c.campo, version: f.version, alt: c.etiqueta }} />
                    </dd>
                  </div>
                ))}
              </dl>
            )}
          </li>
          );
        })}
      </ul>
      {d.total > d.fichas.length && <p className="pie pie-lista">{d.fichas.length} de {d.total}</p>}
    </>
  );
  // sin filtro caben todas las cuentas, aunque el bloque pida menos
  return finanzas ? <TarjetasDeCuentas areaId={finanzas} marca={d} solo={filtrada ? d.fichas.map((f) => f.registro) : undefined} abrir={(c) => editar({ coleccion, ...c })} respaldo={fichas} /> : fichas;
}
