import { useRef, useState } from "react";
import { Link } from "wouter";
import { useAccion } from "../lib/api.ts";
import { hoyLocal, pesos } from "../lib/formato.ts";
import { Mascara } from "../lib/Mascara.tsx";
import { PALABRA, estaOculto, taparKilosEnTexto } from "../lib/oculto.ts";
import { useOculto } from "../lib/useOculto.ts";
import { acentoDe } from "../marco/areas.tsx";
import { BarraDeAreas, type Dibujo, DibujoDeLamina, MESES_LARGOS, Portada, VeinteCuadros } from "./AnioDibujos.tsx";
import "./anio.css";

interface Lamina {
  area: string;
  nombre: string;
  modulo: string;
  titulo: string;
  registros: number;
  frase: string;
  dinero?: number;
  valor?: string;
  nota?: string;
  dibujo: Dibujo;
  meses?: number[];
  desde?: number;
  enlace: string;
}
interface Lectura {
  anio: number;
  registros: number;
  pocas: boolean;
  anterior: boolean;
  laminas: Lamina[];
}

/** Cómo se acomoda una lámina en la rejilla de escritorio: la última de área ocupa todo el ancho si quedaría sola en su fila. */
export const esAncha = (i: number, total: number): boolean => i === total - 1 && total % 2 === 1;

function LaminaDeArea({ l, anio, n, de, ancha }: { l: Lamina; anio: number; n: number; de: number; ancha: boolean }) {
  const negativo = l.dinero !== undefined && l.dinero < 0;
  const desde = l.desde ?? 0;
  return (
    <section className={`anio-lamina${ancha ? " ancha" : ""}`} data-area={acentoDe(l.modulo)} data-lamina aria-labelledby={`anio-${l.area}`}>
      <header>
        <h2 id={`anio-${l.area}`}>{l.titulo}</h2>
        <span className="gris">
          {n} de {de}
        </span>
      </header>
      <p className="anio-frase">{l.frase}</p>
      {(l.dinero !== undefined || l.valor !== undefined) && (
        <p className={`anio-cifra${negativo ? " neg" : ""}`}>
          {l.dinero !== undefined ? <Mascara texto={estaOculto() ? PALABRA : pesos(l.dinero)} /> : taparKilosEnTexto(l.valor ?? "")}
          {l.dinero !== undefined && desde > 0 && <small>desde {MESES_LARGOS[desde]}</small>}
        </p>
      )}
      {l.nota && <p className="gris anio-nota">{taparKilosEnTexto(l.nota)}</p>}
      <div className="anio-dibujo-caja">
        <DibujoDeLamina dibujo={l.dibujo} anio={anio} desde={desde} />
      </div>
      <Link href={l.enlace} className="boton anio-ir">
        Ver {l.nombre}
      </Link>
    </section>
  );
}

/** El año completo de un vistazo: lo anotado en cada mes por cada área y lo más notable. */
function Portadilla({ datos }: { datos: Lectura }) {
  const conMeses = datos.laminas.filter((l) => l.meses);
  const porMes = Array.from({ length: 12 }, (_, m) => conMeses.reduce((a, l) => a + (l.meses![m] ?? 0), 0));
  const mejor = Math.max(...porMes);
  const mes = porMes.indexOf(mejor);
  const n = datos.laminas.length;
  return (
    <section className="anio-lamina anio-portada" aria-labelledby="anio-portada">
      <div>
        <p className="anio-sobre">Tu repaso</p>
        <h2 id="anio-portada">Tu {datos.anio}</h2>
        <p className="anio-frase">
          Anotaste {datos.registros.toLocaleString("es-MX")} {datos.registros === 1 ? "cosa" : "cosas"} en {n} {n === 1 ? "área" : "áreas"}
          {porMes.filter((x) => x > 0).length > 1 ? `. El mes en que más anotaste fue ${MESES_LARGOS[mes]}, con ${mejor.toLocaleString("es-MX")}` : ""}.
        </p>
        <ul className="anio-detalle anio-leyenda">
          {datos.laminas.map((l) => (
            <li key={l.area} data-area={acentoDe(l.modulo)}>
              <i aria-hidden="true" />
              {l.nombre}
            </li>
          ))}
        </ul>
      </div>
      <Portada areas={conMeses.map((l) => ({ area: l.area, modulo: acentoDe(l.modulo) ?? "", nombre: l.nombre, meses: l.meses!, desde: l.desde ?? 0 }))} />
    </section>
  );
}

function EnCifras({ datos, n, de }: { datos: Lectura; n: number; de: number }) {
  const orden = [...datos.laminas].sort((a, b) => b.registros - a.registros);
  const mayor = orden[0]!;
  return (
    <section className="anio-lamina anio-cifras" aria-labelledby="anio-cifras">
      <header>
        <h2 id="anio-cifras">Tu año en cifras</h2>
        <span className="gris">
          {n} de {de}
        </span>
      </header>
      <p className="anio-frase">
        {datos.laminas.length > 1 ? `La que más usaste fue ${mayor.nombre}.` : `Todo lo anotaste en ${mayor.nombre}.`}
      </p>
      <BarraDeAreas partes={datos.laminas.map((l) => ({ area: l.area, modulo: acentoDe(l.modulo) ?? "", nombre: l.nombre, n: l.registros }))} />
      <ul className="anio-detalle anio-leyenda">
        {orden.map((l) => (
          <li key={l.area} data-area={acentoDe(l.modulo)}>
            <i aria-hidden="true" />
            {l.nombre} <b>{l.registros.toLocaleString("es-MX")}</b>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Con menos de 20 registros no hay año que contar todavía: una sola hoja que lo dice y cuánto falta. */
function Pocas({ datos }: { datos: Lectura }) {
  const faltan = 20 - datos.registros;
  return (
    <section className="hoja anio-pocas" aria-labelledby="anio-pocas">
      <div>
        <h2 id="anio-pocas">{datos.registros === 0 ? `Todavía no hay nada de ${datos.anio}` : `Llevas ${datos.registros} ${datos.registros === 1 ? "registro" : "registros"} de ${datos.anio}`}</h2>
        <p className="anio-frase">
          {datos.registros === 0 ? "Cuando anotes tus gastos, tus entrenos o tus quehaceres, aquí vas a ver tu año completo." : `Con 20 el repaso ya cuenta algo. Te ${faltan === 1 ? "falta 1" : `faltan ${faltan}`}.`}
        </p>
        <Link href="/" className="boton pri">
          Ir a mis áreas
        </Link>
      </div>
      <VeinteCuadros llevas={Math.min(20, datos.registros)} />
    </section>
  );
}

/** El repaso del año como un cierre: una portada con todo el año, una lámina por área con su dibujo y tu año en cifras. */
export function TuAnio() {
  const hoy = hoyLocal();
  const actual = Number(hoy.slice(0, 4));
  const [elegido, elegir] = useState<number | null>(null);
  const lectura = useAccion<Lectura>("nucleo.anio", elegido === null ? {} : { anio: elegido });
  const [activa, ponerActiva] = useState(0);
  const tira = useRef<HTMLDivElement>(null);
  useOculto();
  const { datos } = lectura;
  const anio = datos?.anio ?? elegido ?? actual;
  // el año anterior solo se ofrece si hay algo tuyo de ese año; el que se está viendo siempre aparece
  const anios = [actual, ...(datos?.anterior || anio === actual - 1 ? [actual - 1] : [])];
  const total = datos ? datos.laminas.length + 2 : 0;

  return (
    <div className="pagina anio">
      <div className="cab-pagina">
        <h1 className="titulo-pagina">Tu año</h1>
        {anios.length > 1 && (
          <div className="anio-anios" role="group" aria-label="Año">
            {anios.map((a) => (
              <button key={a} type="button" className={`boton${a === anio ? " pri" : ""}`} aria-pressed={a === anio} onClick={() => (ponerActiva(0), elegir(a))}>
                {a}
              </button>
            ))}
          </div>
        )}
      </div>
      {lectura.error ? (
        <p role="alert">
          No se pudo leer tu año.{" "}
          <button type="button" className="boton texto" onClick={lectura.recargar}>
            Reintentar
          </button>
        </p>
      ) : !datos ? (
        <div className="hoja anio-carga" role="status" aria-busy="true">
          <p className="gris">Cargando tu año</p>
        </div>
      ) : datos.pocas || datos.laminas.length === 0 ? (
        <Pocas datos={datos} />
      ) : (
        <>
          <div
            className="anio-laminas"
            ref={tira}
            onScroll={(e) => {
              const t = e.currentTarget;
              ponerActiva(Math.round(t.scrollLeft / Math.max(1, t.clientWidth * 0.92)));
            }}
          >
            <Portadilla datos={datos} />
            {datos.laminas.map((l, i) => (
              <LaminaDeArea key={l.area} l={l} anio={datos.anio} n={i + 2} de={total} ancha={esAncha(i, datos.laminas.length)} />
            ))}
            <EnCifras datos={datos} n={total} de={total} />
          </div>
          <div className="anio-puntos" aria-hidden="true">
            {Array.from({ length: total }, (_, i) => (
              <i key={i} className={i === Math.min(activa, total - 1) ? "activo" : undefined} />
            ))}
          </div>
        </>
      )}
      <p className="semana-ir">
        <Link href="/semana" className="boton texto">
          Tu semana
        </Link>
      </p>
    </div>
  );
}
