import { useEffect, useRef, useState } from "react";
import { Campo, Selector } from "../ui/Campo.tsx";
import { useAreas } from "../marco/areas.tsx";
import { Dialogo } from "../ui/Dialogo.tsx";
import { LosaDeArea } from "../ui/objetos/LosaDeArea.tsx";
import { ORDENES, SIN_FILTROS, TIEMPOS, TIPOS, TOPE_COSTO, type Filtros, entradaDeBusqueda } from "./datos.ts";
import { ConLoQueTengo } from "./ConLoQueTengo.tsx";
import { Rejilla, useListado } from "./Rejilla.tsx";

/** «Recetas»: solo ver. Chips por tipo de comida, buscador, filtros y las tarjetas, de 24 en 24. */
export function Lista({ area, filtros, cambiar }: { area: string; filtros: Filtros; cambiar: (f: Filtros) => void }) {
  const [texto, setTexto] = useState(filtros.texto);
  const [ingrediente, setIngrediente] = useState("");
  const [filtrando, setFiltrando] = useState(false);
  const [enCasa, setEnCasa] = useState(false);
  const casas = useAreas().areas.filter((a) => a.modulo === "casa").map((a) => ({ area: a.area, nombre: a.nombre }));
  const f = useRef(filtros);
  f.current = filtros;
  const listado = useListado(entradaDeBusqueda({ ...filtros, pestana: "todas" }));

  // el texto se manda al dejar de escribir
  useEffect(() => {
    if (texto === f.current.texto) return;
    const t = setTimeout(() => cambiar({ ...f.current, texto }), 350);
    return () => clearTimeout(t);
  }, [texto, cambiar]);

  const poner = (parte: Partial<Filtros>) => cambiar({ ...filtros, ...parte });
  const activos = [filtros.tiempo, filtros.cocina].filter(Boolean).length + filtros.ingredientes.length + (filtros.orden !== SIN_FILTROS.orden ? 1 : 0);
  function anadirIngrediente() {
    const i = ingrediente.trim();
    if (i && !filtros.ingredientes.some((x) => x.toLowerCase() === i.toLowerCase()) && filtros.ingredientes.length < 10) poner({ ingredientes: [...filtros.ingredientes, i] });
    setIngrediente("");
  }
  const filtrada = activos > 0 || !!filtros.tipo_comida || !!texto.trim() || filtros.costo;

  return (
    <>
      <LosaDeArea
        clase="rec-losa"
        objeto="olla"
        titulo="Buscar recetas"
        hijos={
          <>
      <div className="rec-busqueda">
        <Campo etiqueta="Buscar" type="search" value={texto} onChange={(e) => setTexto(e.target.value)} placeholder="Nombre, ingrediente, etiqueta" />
        <button type="button" className="boton" onClick={() => setFiltrando(true)}>
          {activos ? `Filtros (${activos})` : "Filtros"}
        </button>
      </div>
      <div className="rec-chips rec-chips-fila">
        <div className="rec-chips-grupo" role="group" aria-label="Tipo de comida">
          {[["", "Todas"], ...TIPOS].map(([k, t]) => (
            <button key={k} type="button" aria-pressed={filtros.tipo_comida === k} onClick={() => poner({ tipo_comida: k })}>
              {t}
            </button>
          ))}
        </div>
        <div className="rec-chips-grupo" role="group" aria-label="Más filtros">
          <button type="button" aria-pressed={filtros.costo} onClick={() => poner({ costo: !filtros.costo })}>
            Hasta ${TOPE_COSTO} por porción
          </button>
          {casas.length > 0 && (
            <button type="button" aria-pressed={enCasa} onClick={() => setEnCasa(!enCasa)}>
              Con lo que tengo
            </button>
          )}
        </div>
      </div>
          </>
        }
      />
      <Dialogo abierto={filtrando} onCerrar={() => setFiltrando(false)} titulo="Filtros">
        <div className="rec-filtros-campos">
          <Selector etiqueta="Orden" value={filtros.orden} onChange={(e) => poner({ orden: e.target.value })}>
            {ORDENES.map(([k, t]) => (
              <option key={k} value={k}>
                {t}
              </option>
            ))}
          </Selector>
          <Selector etiqueta="Tiempo total" value={filtros.tiempo} onChange={(e) => poner({ tiempo: e.target.value })}>
            <option value="">Cualquiera</option>
            {TIEMPOS.map(([k, t]) => (
              <option key={k} value={k}>
                {t}
              </option>
            ))}
          </Selector>
          <Campo etiqueta="Tipo de cocina" value={filtros.cocina} onChange={(e) => poner({ cocina: e.target.value })} placeholder="mexicana, italiana…" maxLength={60} />
          <div className="rec-ingredientes">
            <Campo
              etiqueta="Que lleve…"
              value={ingrediente}
              onChange={(e) => setIngrediente(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && (e.preventDefault(), anadirIngrediente())}
              onBlur={anadirIngrediente}
              placeholder="un ingrediente y Enter"
              maxLength={120}
            />
            {filtros.ingredientes.length > 0 && (
              <ul className="rec-fichas">
                {filtros.ingredientes.map((i) => (
                  <li key={i}>
                    <button type="button" aria-label={`Quitar «${i}»`} onClick={() => poner({ ingredientes: filtros.ingredientes.filter((x) => x !== i) })}>
                      {i} ×
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
        <div className="acciones">
          {activos > 0 && (
            <button type="button" className="boton" onClick={() => cambiar({ ...SIN_FILTROS, texto: filtros.texto, tipo_comida: filtros.tipo_comida })}>
              Quitar filtros
            </button>
          )}
          <button type="button" className="boton pri" onClick={() => setFiltrando(false)}>
            Ver recetas
          </button>
        </div>
      </Dialogo>
      {enCasa && casas.length > 0 ? (
        <ConLoQueTengo area={area} entrada={entradaDeBusqueda({ ...filtros, pestana: "todas" })} casas={casas} />
      ) : (
      <Rejilla area={area} listado={listado} vacio={<p className="gris">{filtros.costo ? `Ninguna receta cuesta hasta $${TOPE_COSTO} por porción con tus precios. Solo cuentan las que tienen todos sus precios.` : filtrada ? "No hay recetas con esos filtros." : "Todavía no hay recetas. Las que se suban aparecerán aquí."}</p>} />
      )}
    </>
  );
}
