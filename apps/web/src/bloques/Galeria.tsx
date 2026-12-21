import { useRef } from "react";
import { valorTexto } from "../lib/formato.ts";
import { Mascara } from "../lib/Mascara.tsx";
import { useRegistros } from "../registros/contexto.ts";
import { FotoDeRegistro } from "../ui/FotoDeRegistro.tsx";
import { VistaDeEnlace } from "../ui/VistaDeEnlace.tsx";
import { useAncho } from "./graficas/util.ts";
import type { Ok } from "./tipos.ts";

const PROPORCION = "4 / 3";
const MINIMO = 150;
const MAXIMO = 320;
const HUECO = 12;

/** Cuántas columnas: nunca más que tarjetas (desde `pocas`, para que una sola foto no llene la pantalla), las que dejan las tarjetas entre un mínimo y un máximo de ancho y, entre ellas, las que no dejan una tarjeta suelta en la última fila. */
export function columnasDeGaleria(ancho: number, cuantas: number, minimo = MINIMO, maximo = MAXIMO, pocas = 3): number {
  const mas = Math.min(Math.max(1, Math.floor((ancho + HUECO) / (minimo + HUECO))), Math.max(cuantas, pocas));
  const menos = Math.min(mas, Math.max(1, Math.ceil((ancho + HUECO) / (maximo + HUECO))));
  let mejor = menos;
  let resto = Infinity;
  for (let c = Math.min(mas, Math.max(menos, 1)); c <= mas; c++) {
    const suelto = (c - (cuantas % c)) % c;
    if (suelto < resto || (suelto === resto && c > mejor)) [mejor, resto] = [c, suelto];
  }
  return mejor;
}

const sitioDe = (enlace: string): string | null => {
  if (!/^https:\/\//i.test(enlace) || !URL.canParse(enlace)) return null;
  return new URL(enlace).hostname.replace(/^www\./, "");
};

/** Los registros como tarjetas con su foto: lo que se quiere comprar, lo que se colecciona. La foto la sirve Nodo, nunca el sitio de origen. */
export function Galeria({ d, coleccion, campoTitulo }: { d: Ok<"galeria">; coleccion: string; campoTitulo: string }) {
  const { editar, escribe } = useRegistros();
  // sin ninguna foto (un enlace público, una lista recién armada) no se aparta un hueco para ellas
  const conFotos = d.tarjetas.some((t) => t.imagen);
  const caja = useRef<HTMLUListElement>(null);
  const columnas = columnasDeGaleria(useAncho(caja), d.tarjetas.length);
  return (
    <>
      <ul ref={caja} className="galeria-rejilla" style={{ gridTemplateColumns: `repeat(${columnas}, minmax(0, 1fr))` }}>
        {d.tarjetas.map((t) => {
          const datos = t.campos.flatMap((c) => {
            const texto = valorTexto(c.tipo, c.valor);
            return texto === null ? [] : [{ c, texto }];
          });
          const sitio = t.enlace ? sitioDe(t.enlace) : null;
          return (
            <li key={t.registro} className="ficha-bloque galeria-tarjeta">
              {conFotos &&
                (t.imagen ? (
                  <FotoDeRegistro registro={t.registro} campo={d.campo_imagen} alt={t.alt} version={t.version} puedeReintentar={escribe} proporcion={PROPORCION} />
                ) : (
                  <div className="foto sin-foto" style={{ aspectRatio: PROPORCION }}>
                    <div className="foto-aviso">
                      <p>Sin foto</p>
                    </div>
                  </div>
                ))}
              <div className="galeria-cuerpo">
                <button
                  type="button"
                  className="abrir-fila galeria-titulo"
                  onClick={() => editar({ coleccion, registro: t.registro, version: t.version, valores: { [campoTitulo]: t.titulo, ...Object.fromEntries(t.campos.map((c) => [c.campo, c.valor])) } })}
                >
                  {t.titulo || <span className="sin-registrar">Sin título</span>}
                </button>
                {datos.length > 0 && (
                  <p className="galeria-datos">
                    {datos.map(({ c, texto }) =>
                      c.tipo === "dinero" || (c.tipo as string) === "medida" ? (
                        <Mascara key={c.campo} className={c.tipo === "dinero" ? "dinero galeria-precio" : undefined} texto={texto} />
                      ) : (
                        <span key={c.campo}>{texto}</span>
                      ),
                    )}
                  </p>
                )}
                {t.enlace && sitio && (
                  <VistaDeEnlace registro={t.registro} campo={d.campo_enlace ?? ""} url={t.enlace} compacto />
                )}
              </div>
            </li>
          );
        })}
      </ul>
      {d.total > d.tarjetas.length && <p className="pie pie-lista">{d.tarjetas.length} de {d.total}</p>}
    </>
  );
}
