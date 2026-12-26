import { Suspense, useLayoutEffect, useRef, useState } from "react";
import { Link, useLocation } from "wouter";
import { acentoDe, useAreas } from "../marco/areas.tsx";
import { perezoso } from "../lib/perezoso.ts";
import { ResumenHoy } from "./Hoy.tsx";
import { Vistazo } from "./Vistazo.tsx";
import { ordenadas, usePlantillas } from "./Plantillas.tsx";
import { repartirEnColumnas } from "./columnas.ts";
import "./paginas.css";
import { OfertaRecetario } from "../marco/OfertaRecetario.tsx";

const CrearArea = perezoso(() => import("./CrearArea.tsx").then((m) => m.CrearArea));

const HUECO = 22;

/** En computadora las tarjetas de las áreas se reparten en dos columnas que terminan a la par: la última de la columna corta crece lo que falta. */
function useColumnasParejas(n: number) {
  const caja = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = caja.current;
    if (!el) return;
    const ancha = matchMedia("(min-width: 1101px)");
    const poner = () => {
      const tarjetas = [...el.children] as HTMLElement[];
      for (const t of tarjetas) t.style.minHeight = "";
      if (!ancha.matches || tarjetas.length < 2) {
        for (const t of tarjetas) {
          t.style.gridColumn = tarjetas.length === 1 && ancha.matches ? "1 / -1" : "";
          t.style.setProperty("--alto", String(Math.ceil(t.getBoundingClientRect().height)));
        }
        return;
      }
      const altos = tarjetas.map((t) => Math.ceil(t.getBoundingClientRect().height));
      const { columna, crece } = repartirEnColumnas(altos.map((a) => a + HUECO));
      tarjetas.forEach((t, i) => {
        t.style.gridColumn = String(columna[i]! + 1);
        if (crece[i]) t.style.minHeight = `${altos[i]! + crece[i]!}px`;
        t.style.setProperty("--alto", String(altos[i]! + crece[i]!));
      });
    };
    poner();
    const o = new ResizeObserver(poner);
    o.observe(el);
    for (const t of el.children) o.observe(t);
    ancha.addEventListener("change", poner);
    return () => {
      o.disconnect();
      ancha.removeEventListener("change", poner);
    };
  }, [n]);
  return caja;
}

export function Inicio() {
  // el orden es el de la persona (el servidor lo da); aquí no se reordena
  const { areas, enBarra } = useAreas();
  const [, ir] = useLocation();
  const columnas = useColumnasParejas(enBarra.length);
  const [creando, setCreando] = useState(false);
  const [elegida, setElegida] = useState<string | undefined>();
  const plantillas = usePlantillas(areas.length === 0);
  const abrir = (plantilla?: string) => {
    setElegida(plantilla);
    setCreando(true);
  };
  const dialogo = creando ? (
    <Suspense fallback={null}>
      <CrearArea abierto onCerrar={() => setCreando(false)} alCrear={(a) => ir(`/a/${a}`)} plantilla={elegida} />
    </Suspense>
  ) : null;

  if (areas.length === 0) {
    return (
      <div className="pagina">
        <h1 className="titulo-pagina">Inicio</h1>
        <section className="hoja bienvenida con-plantillas">
          <h2>Empieza con un área</h2>
          <p>
            Un área agrupa un tema de tu vida, como tus finanzas, tu salud o un proyecto. Cada una tiene sus tableros y sus datos, y puedes compartirlas con otras personas. Elige una plantilla para arrancar con todo armado, o empieza en blanco.
          </p>
          {plantillas.datos && (
            <ul className="plantillas-inicio">
              {ordenadas(plantillas.datos.plantillas)
                .filter((p) => p.plantilla !== "blanco")
                .map((p) => (
                  <li key={p.plantilla} data-area={acentoDe(p.modulo)}>
                    <button type="button" onClick={() => abrir(p.plantilla)}>
                      {p.nombre}
                      <span>{p.descripcion}</span>
                    </button>
                  </li>
                ))}
            </ul>
          )}
          <div>
            <button type="button" className="boton pri" onClick={() => abrir()}>
              Crear mi primera área
            </button>
          </div>
        </section>
        {dialogo}
      </div>
    );
  }

  return (
    <div className="pagina estilo-losa">
      <div className="cab-pagina">
        <h1 className="titulo-pagina">Inicio</h1>
        <button type="button" className="boton pri" data-area={acentoDe(areas[0]?.modulo)} onClick={() => abrir()}>
          Nueva área
        </button>
      </div>
      <ResumenHoy />
      <p className="semana-ir">
        <Link href="/semana" className="ir-pastel">
          Tu semana
        </Link>
        {[11, 0].includes(new Date().getMonth()) && (
          <Link href="/anio" className="ir-pastel">
            Tu año {new Date().getFullYear() - (new Date().getMonth() === 0 ? 1 : 0)}
          </Link>
        )}
      </p>
      <div className="vistazos" ref={columnas}>
        {enBarra.map((a) => (
          <Vistazo key={a.area} area={a} />
        ))}
      </div>
      <OfertaRecetario />
      {dialogo}
    </div>
  );
}
