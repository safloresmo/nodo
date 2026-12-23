import { Suspense, useState } from "react";
import { Link, useLocation } from "wouter";
import { acentoDe, useAreas } from "../marco/areas.tsx";
import { perezoso } from "../lib/perezoso.ts";
import { ResumenHoy } from "./Hoy.tsx";
import { Vistazo } from "./Vistazo.tsx";
import { ordenadas, usePlantillas } from "./Plantillas.tsx";
import "./paginas.css";
import { OfertaRecetario } from "../marco/OfertaRecetario.tsx";

const CrearArea = perezoso(() => import("./CrearArea.tsx").then((m) => m.CrearArea));

export function Inicio() {
  // el orden es el de la persona (el servidor lo da); aquí no se reordena
  const { areas, enBarra } = useAreas();
  const [, ir] = useLocation();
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
    <div className="pagina">
      <div className="cab-pagina">
        <h1 className="titulo-pagina">Inicio</h1>
        <button type="button" className="boton pri" data-area={acentoDe(areas[0]?.modulo)} onClick={() => abrir()}>
          Nueva área
        </button>
      </div>
      <ResumenHoy />
      <p className="semana-ir">
        <Link href="/semana" className="boton texto">
          Tu semana
        </Link>
        {[11, 0].includes(new Date().getMonth()) && (
          <Link href="/anio" className="boton">
            Tu año {new Date().getFullYear() - (new Date().getMonth() === 0 ? 1 : 0)}
          </Link>
        )}
      </p>
      <div className="vistazos">
        {enBarra.map((a) => (
          <Vistazo key={a.area} area={a} />
        ))}
      </div>
      <OfertaRecetario />
      {dialogo}
    </div>
  );
}
