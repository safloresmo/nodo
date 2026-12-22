import { PRESENTACIONES, type PrecioCosto, aBase, convertir, costoDeLinea, pesosCortos, pesosToCents } from "@nodo/core";
import { type FormEvent, useState } from "react";
import { ErrorDeAccion, accion } from "../lib/api.ts";
import { taparImportes } from "../lib/oculto.ts";
import { useOculto } from "../lib/useOculto.ts";
import { Campo, Selector } from "../ui/Campo.tsx";
import { Dialogo } from "../ui/Dialogo.tsx";
import type { CostoLeido, LineaDeCosto } from "./tipos.ts";

// El costo de cocinar en la ficha: el precio de cada ingrediente en su renglón, lo que cuesta en total y por porción, y la hoja para
// poner un precio. Los precios son de quien mira; con «ocultar datos» se tapan los montos.

export const dinero = (centavos: number | null) => (centavos === null ? "" : taparImportes(pesosCortos(centavos)));

/** Qué se muestra a la derecha de un ingrediente y qué se puede hacer con él. */
export function PrecioDeRenglon({ l, puede, poner, contar }: { l: LineaDeCosto; puede: boolean; poner: () => void; contar: () => void }) {
  useOculto();
  if (l.estado === "sin_cantidad") return null;
  if (l.estado === "no_contada")
    return puede ? (
      <button type="button" className="boton rec-precio-accion" onClick={contar} aria-label={`Contar «${l.ingrediente}» otra vez`}>
        Contarlo
      </button>
    ) : null;
  if (l.estado === "con_precio")
    return puede ? (
      <button type="button" className="rec-precio-boton" onClick={poner} aria-label={`Cambiar el precio de «${l.ingrediente}»: ${dinero(l.costo_centavos)}`}>
        {dinero(l.costo_centavos)}
      </button>
    ) : (
      <b className="rec-precio">{dinero(l.costo_centavos)}</b>
    );
  return puede ? (
    <button type="button" className="boton rec-precio-accion" onClick={poner} aria-label={`Poner precio a «${l.ingrediente}»`}>
      Poner precio
    </button>
  ) : null;
}

/** La línea chica bajo el ingrediente: de dónde salió el precio, o por qué no hay. */
export function NotaDeRenglon({ l }: { l: LineaDeCosto }) {
  useOculto();
  if (l.estado === "con_precio" && l.precio) return <small>{taparImportes(`${l.precio.frase}. ${l.precio.origen}`)}</small>;
  if (l.estado === "no_contada") return <small>No se cuenta: ya lo tienes o es muy poco</small>;
  if (l.estado === "sin_conversion") return <small>Tu precio no se puede pasar a lo que usa la receta</small>;
  if (l.estado === "sin_precio") return <small>Sin precio</small>;
  if (l.estado === "sin_cantidad") return <small>Al gusto: no se cuenta</small>;
  return null;
}

const PIEZAS_DE_COLOR = ["var(--cat-3)", "var(--cat-1)", "var(--cat-4)", "var(--cat-5)", "var(--cat-2)", "var(--cat-6)"];
const lista = (xs: string[]) => (xs.length > 1 ? `${xs.slice(0, -1).join(", ")} y ${xs.at(-1)}` : (xs[0] ?? ""));

/** «Lo que cuesta»: la cifra por porción, el reparto por ingrediente y lo que no se pudo contar. */
export function ResumenDeCosto({ costo, porciones }: { costo: CostoLeido; porciones: number }) {
  useOculto();
  const con = costo.ingredientes.filter((l) => l.estado === "con_precio" && l.costo_centavos);
  const sin = costo.ingredientes.filter((l) => l.estado === "sin_precio" || l.estado === "sin_conversion").map((l) => l.ingrediente.toLowerCase());
  const omitidos = costo.ingredientes.filter((l) => l.estado === "no_contada").map((l) => l.ingrediente.toLowerCase());
  const alGusto = costo.ingredientes.filter((l) => l.estado === "sin_cantidad").map((l) => l.ingrediente.toLowerCase());
  const mayores = [...con].sort((a, b) => b.costo_centavos! - a.costo_centavos!);
  const partes = [...mayores.slice(0, 3).map((l) => ({ nombre: l.ingrediente, centavos: l.costo_centavos! })), ...(mayores.length > 3 ? [{ nombre: mayores.length === 4 ? mayores[3]!.ingrediente : "Los demás", centavos: mayores.slice(3).reduce((a, l) => a + l.costo_centavos!, 0) }] : [])];
  return (
    <section aria-labelledby="rec-costo" className="rec-hoja rec-costo">
      <h3 id="rec-costo">Lo que cuesta</h3>
      {costo.por_porcion_centavos === null ? (
        <>
          <p className="gris">Todavía no hay precios. Pon el de un ingrediente y aquí verás cuánto cuesta cada porción; si ya anotas precios en el súper de Casa, los usamos.</p>
          <p className="gris rec-ayuda">El gas y la luz no se cuentan.</p>
        </>
      ) : (
        <>
          <p className="rec-cifra">
            {taparImportes(pesosCortos(costo.por_porcion_centavos))} <small>{costo.completo ? "por porción" : "por porción, al menos"}</small>
          </p>
          <p className="gris rec-ayuda">
            {taparImportes(`${pesosCortos(costo.total_centavos!)} para ${porciones} ${porciones === 1 ? "porción" : "porciones"}`)}
            {costo.completo ? "." : `, con ${costo.con_precio} de ${costo.ingredientes_contados} precios.`}
          </p>
          <div className="rec-barra" role="img" aria-label="Reparto del costo por ingrediente">
            {partes.map((p, n) => (
              <i key={p.nombre} style={{ flex: p.centavos, background: PIEZAS_DE_COLOR[n] }} />
            ))}
          </div>
          <ul className="rec-leyenda">
            {partes.map((p, n) => (
              <li key={p.nombre}>
                <i style={{ background: PIEZAS_DE_COLOR[n] }} aria-hidden="true" />
                <span>{p.nombre}</span>
                <b>{dinero(p.centavos)}</b>
              </li>
            ))}
          </ul>
        </>
      )}
      {(sin.length > 0 || omitidos.length > 0 || alGusto.length > 0) && (
        <p className="gris rec-ayuda">
          {sin.length > 0 && (sin.length > 3 ? `Faltan los precios de ${sin.length} ingredientes. ` : `Falta${sin.length > 1 ? "n" : ""} el precio de ${lista(sin)}. `)}
          {omitidos.length > 0 && `No cuentas ${lista(omitidos)}. `}
          {alGusto.length > 0 && `${lista(alGusto).replace(/^./, (c) => c.toUpperCase())} va${alGusto.length > 1 ? "n" : ""} al gusto y no se cuenta${alGusto.length > 1 ? "n" : ""}. `}
          {costo.por_porcion_centavos !== null && "El gas y la luz no se cuentan."}
        </p>
      )}
    </section>
  );
}

/** La hoja para poner el precio de un ingrediente: cuánto cuesta y por qué presentación. */
export function PrecioDialogo({ linea, receta, porciones, area, alCerrar, alHacer }: { linea: LineaDeCosto | null; receta: string; porciones: number; area: string; alCerrar: () => void; alHacer: () => void }) {
  return (
    <Dialogo abierto={linea !== null} onCerrar={alCerrar} titulo={linea ? `Precio de ${linea.ingrediente.toLowerCase()}` : "Precio"} area="recetario">
      {linea && <Formulario key={`${linea.indice}-${linea.ingrediente}`} linea={linea} receta={receta} porciones={porciones} area={area} alCerrar={alCerrar} alHacer={alHacer} />}
    </Dialogo>
  );
}

function Formulario({ linea, receta, porciones, alCerrar, alHacer }: { linea: LineaDeCosto; receta: string; porciones: number; area: string; alCerrar: () => void; alHacer: () => void }) {
  useOculto();
  const base = aBase(1, linea.unidad).base;
  const unidad = (linea.unidad ?? "").trim();
  // solo lo que se puede convertir a lo que usa la receta; si la unidad es otra (rama, diente…), el precio va por esa unidad
  const opciones = [...PRESENTACIONES.filter((p) => convertir(1, base, p.base, linea.ingrediente) !== null).map((p) => ({ id: p.id as string, etiqueta: p.etiqueta })), ...(["g", "ml", "pieza"].includes(base) ? [] : [{ id: "unidad", etiqueta: `Por ${unidad.toLowerCase()}` }])];
  const [precio, setPrecio] = useState("");
  const [por, setPor] = useState(opciones[0]!.id);
  const [paraTodas, setParaTodas] = useState(true);
  const [ocupado, setOcupado] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const centavos = pesosToCents(precio.replace(",", "."));
  const valido = centavos !== null && centavos >= 1;
  const presentacion = PRESENTACIONES.find((p) => p.id === por);
  const hipotetico: PrecioCosto | null = valido ? { centavos, cantidad: presentacion?.cantidad ?? 1, base: presentacion?.base ?? base, fuente: "propio", de: null } : null;
  const enLaReceta = hipotetico && linea.cantidad !== null ? costoDeLinea({ cantidad: linea.cantidad, unidad: linea.unidad, nombre: linea.ingrediente }, hipotetico) : null;

  async function hacer(f: () => Promise<unknown>) {
    setOcupado(true);
    setError(null);
    try {
      await f();
      alHacer();
      alCerrar();
    } catch (e) {
      setError(e instanceof ErrorDeAccion ? e.message : "No se pudo. Inténtalo otra vez.");
      setOcupado(false);
    }
  }
  const guardar = (ev: FormEvent) => {
    ev.preventDefault();
    if (!valido) return setError("Escribe cuánto cuesta, en pesos: 50 o 32.50.");
    void hacer(() => accion("recetario.poner_precio", { ingrediente: linea.ingrediente, precio: precio.replace(",", "."), por, receta, solo_esta_receta: !paraTodas, ...(por === "unidad" ? { unidad } : {}) }));
  };

  return (
    <form onSubmit={guardar} noValidate className="rec-precio-forma">
      <p className="gris">
        La receta usa {linea.texto}. {linea.estado === "sin_conversion" && linea.precio ? `Tu precio, ${taparImportes(linea.precio.frase)}, no se puede pasar a eso: anótalo por una de estas presentaciones.` : "No tienes un precio de este ingrediente."}
      </p>
      <div className="rec-dos-campos">
        <Campo etiqueta="Cuánto cuesta" inputMode="decimal" value={precio} onChange={(e) => setPrecio(e.target.value)} placeholder="50" maxLength={12} autoFocus />
        <Selector etiqueta="Por" value={por} onChange={(e) => setPor(e.target.value)}>
          {opciones.map((o) => (
            <option key={o.id} value={o.id}>
              {o.etiqueta}
            </option>
          ))}
        </Selector>
      </div>
      {enLaReceta !== null && (
        <div className="rec-resultado" aria-live="polite">
          <span>En esta receta</span>
          <span>Por porción</span>
          <strong>{taparImportes(pesosCortos(Math.round(enLaReceta)))}</strong>
          <strong>{taparImportes(pesosCortos(Math.round(enLaReceta / Math.max(1, porciones))))}</strong>
          <small>El total se actualiza al guardar.</small>
        </div>
      )}
      <button type="button" className="rec-interruptor" aria-pressed={paraTodas} onClick={() => setParaTodas(!paraTodas)}>
        <span>
          Usarlo en mis otras recetas
          <small>También en las que llevan {linea.ingrediente.toLowerCase()}</small>
        </span>
        <i aria-hidden="true" />
      </button>
      {linea.estado !== "no_contada" && (
        <button type="button" className="boton rec-no-contar" disabled={ocupado} onClick={() => void hacer(() => accion("recetario.no_contar", { receta, ingrediente: linea.ingrediente }))}>
          No contarlo: ya lo tengo o es muy poco
        </button>
      )}
      {error && (
        <p className="error-formulario" role="alert">
          {error}
        </p>
      )}
      <div className="acciones">
        <button type="button" className="boton" onClick={alCerrar}>
          Cancelar
        </button>
        <button type="submit" className="boton pri" disabled={ocupado}>
          Guardar precio
        </button>
      </div>
    </form>
  );
}
