import type { CSSProperties } from "react";
import { Tendencia } from "../bloques/Cifra.tsx";
import type { Ok } from "../bloques/tipos.ts";
import { cifraTexto, dinero } from "../lib/formato.ts";
import { Mascara } from "../lib/Mascara.tsx";
import { useOculto } from "../lib/useOculto.ts";
import { Objeto } from "../ui/objetos/Objeto.tsx";
import { CifraRodante } from "../ui/Rodillo.tsx";
import "./portada.css";

interface Parte {
  nombre: string;
  monto: number;
}

/** Lo que tiene y lo que debe, por clase de cuenta, a partir de «De qué se compone»: sale de los mismos datos del tablero. */
export function partesDe(lista: Ok<"lista">): Parte[] {
  return lista.filas.map((f) => ({ nombre: String(f.valores.nombre ?? ""), monto: Number(f.valores.monto ?? 0) })).filter((p) => p.monto !== 0);
}

/** ¿Se puede dibujar la portada con estos tres bloques? Si el dueño los cambió de forma, se pintan como siempre. */
export function sePuedeJuntar(p: Ok<"cifra"> | undefined, t: Ok<"tira"> | undefined, l: Ok<"lista"> | undefined): boolean {
  if (!p || !t || !l || p.valor === null || p.formato !== "dinero") return false;
  return t.cifras.some((c) => c.titulo === "Tienes" && c.valor !== null) && t.cifras.some((c) => c.titulo === "Debes" && c.valor !== null);
}

const TONOS_TIENES = ["var(--cat-1)", "var(--cat-4)", "var(--cat-5)", "var(--cat-6)"];
const TONOS_DEBES = ["var(--cat-3)", "var(--cat-2)", "var(--rojo)"];

/** Dos columnas apiladas: lo que tienes y lo que debes, a la misma escala; lo que sobra de la más alta lleva una llave: es el patrimonio. */
export function PortadaDelDinero({ patrimonio, desglose, partes, estilo }: { patrimonio: Ok<"cifra">; desglose: Ok<"tira">; partes: Ok<"lista">; estilo?: CSSProperties }) {
  const oculto = useOculto();
  const tienes = desglose.cifras.find((c) => c.titulo === "Tienes")!.valor!;
  const debes = desglose.cifras.find((c) => c.titulo === "Debes")!.valor!;
  const libre = desglose.cifras.find((c) => /^(Libre|Disponible)/.test(c.titulo));
  const moneda = patrimonio.moneda;
  const filas = partesDe(partes);
  const activos = filas.filter((p) => p.monto > 0);
  const deudas = filas.filter((p) => p.monto < 0).map((p) => ({ ...p, monto: -p.monto }));
  const tope = Math.max(tienes, debes, 1);
  const alto = (v: number) => (oculto ? (v === tienes ? 100 : 58) : Math.max(v > 0 ? 6 : 0, (v / tope) * 100));
  const neto = patrimonio.valor!;
  const cifraNeta = dinero(neto, moneda);
  const negativo = neto < 0;
  // la llave cubre lo que la columna alta tiene de más sobre la baja
  const llaveAlto = oculto ? 42 : Math.abs(alto(tienes) - alto(debes));
  const segmentos = (lista: Parte[], total: number) => {
    const suma = lista.reduce((a, p) => a + p.monto, 0);
    const resto = total - suma;
    return resto > 0.5 ? [...lista, { nombre: "Otros", monto: resto }] : lista;
  };
  const sa = segmentos(activos, tienes);
  const sd = segmentos(deudas, debes);
  const columna = (clase: "tienes" | "debes", total: number, lista: Parte[], tonos: string[]) => (
    <div className={`pat-col ${clase}`}>
      <div className="pat-barra" style={{ height: `${alto(total)}%` }} aria-hidden="true">
        {lista.map((p, i) => (
          <i key={p.nombre} style={{ flexGrow: oculto ? 1 : Math.max(p.monto, total * 0.03), background: tonos[i % tonos.length] } as CSSProperties} />
        ))}
      </div>
    </div>
  );
  return (
    <section className="hoja foco pat" data-area="finanzas" aria-label="Patrimonio neto" style={estilo}>
      <p className="pat-solo">
        Tienes <Mascara texto={cifraTexto(tienes, "dinero", moneda)} /> y debes <Mascara texto={cifraTexto(debes, "dinero", moneda)} />.
      </p>
      <div className="pat-texto">
        <div className="pat-cab">
          <p className="pat-titulo">Patrimonio neto</p>
          <Objeto que="cartera" tamano="grande" />
        </div>
        <p className={negativo ? "pat-cifra negativo" : "pat-cifra"}>
          <span className="num" style={{ "--dig": cifraNeta.monto.length } as CSSProperties}>
            <CifraRodante texto={cifraNeta.monto} />
          </span>
          <wbr />
          <small className="moneda">{cifraNeta.moneda}</small>
        </p>
        <p className="pat-frase">
          {negativo ? "Debes más de lo que tienes: así quedarías si pagaras todo." : "Lo que te queda si pagaras todo lo que debes."}
        </p>
        {libre && libre.valor !== null && (
          <p className="pat-libre">
            Libre después de deudas: <b><Mascara texto={cifraTexto(libre.valor, "dinero", moneda)} /></b>
          </p>
        )}
        {patrimonio.serie && <Tendencia serie={patrimonio.serie} formato="dinero" moneda={moneda} titulo="Patrimonio neto" alto={56} />}
      </div>
      <div className="pat-dibujo">
        <div className="pat-barras">
          {columna("tienes", tienes, sa, TONOS_TIENES)}
          <div className="pat-llave" aria-hidden="true">
            <div className={negativo ? "pat-llave-caja neg" : "pat-llave-caja"} style={{ height: `${llaveAlto}%` }}>
              <svg viewBox="0 0 10 100" preserveAspectRatio="none">
                <path d="M2 1Q8 1 8 12V38Q8 50 2 50Q8 50 8 62V88Q8 99 2 99" />
              </svg>
              <span>{negativo ? "Debes de más" : "Tu patrimonio"}</span>
            </div>
          </div>
          {columna("debes", debes, sd, TONOS_DEBES)}
        </div>
        <div className="pat-listas">
          <div>
            <h3>
              Lo que tienes, con inversiones <b><Mascara texto={cifraTexto(tienes, "dinero", moneda)} /></b>
            </h3>
            <ul>
              {sa.map((p, i) => (
                <li key={p.nombre}>
                  <i style={{ background: TONOS_TIENES[i % TONOS_TIENES.length] }} aria-hidden="true" />
                  <span>{p.nombre}</span>
                  <b><Mascara texto={cifraTexto(p.monto, "dinero", moneda)} /></b>
                </li>
              ))}
            </ul>
          </div>
          <div>
            <h3>
              Lo que debes <b><Mascara texto={cifraTexto(debes, "dinero", moneda)} /></b>
            </h3>
            {sd.length === 0 ? (
              <p className="gris">No debes nada.</p>
            ) : (
              <ul>
                {sd.map((p, i) => (
                  <li key={p.nombre}>
                    <i style={{ background: TONOS_DEBES[i % TONOS_DEBES.length] }} aria-hidden="true" />
                    <span>{p.nombre}</span>
                    <b><Mascara texto={cifraTexto(p.monto, "dinero", moneda)} /></b>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
