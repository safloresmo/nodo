import { Link } from "wouter";
import { numero } from "../lib/formato.ts";
import { type Area } from "../marco/areas.tsx";
import { useNivel } from "../tablero/nivel.ts";
import { Cargable } from "../ui/Estados.tsx";
import { Cifra, Seccion } from "./comun.tsx";
import { Plato } from "./dibujos.tsx";
import { type ResumenSalud, type TipoDeCaptura, useResumen } from "./datos.ts";
import { Historial } from "./Historial.tsx";
import { BotonDeMeta } from "./Metas.tsx";
import { TableroDeSalud } from "./TableroDeSalud.tsx";

/** La página «Alimentación»: lo comido hoy contra tu objetivo y las comidas recientes. */
export function Alimentacion({ area, abrir }: { area: Area; abrir: (t: TipoDeCaptura) => void }) {
  const lectura = useResumen(area.area);
  const { escribe } = useNivel(area.area);
  return (
    <Cargable lectura={lectura} que="tu alimentación">
      {(r) => <Contenido area={area} r={r} abrir={abrir} escribe={escribe} />}
    </Cargable>
  );
}

function Contenido({ area, r, abrir, escribe }: { area: Area; r: ResumenSalud; abrir: (t: TipoDeCaptura) => void; escribe: boolean }) {
  const al = r.alimentacion;
  const hoy = al.hoy;
  const sinObjetivo = hoy?.objetivo.calorias == null;
  const sinComidas = !hoy || hoy.consumido.calorias == null;
  return (
    <>
      <section className="sal-escena sal-escena-plato" aria-label="Lo comido hoy">
        <figure className="sal-bascula-caja">
          <Plato fraccion={sinComidas ? null : sinObjetivo ? 1 : hoy.consumido.calorias! / hoy.objetivo.calorias!} meta={!sinObjetivo} />
        </figure>
        <div className="sal-escena-texto">
          <Cifra etiqueta="Calorías de hoy" valor={sinComidas ? "—" : numero(Math.round(hoy.consumido.calorias!))} unidad={sinComidas ? undefined : "kcal"} nota={sinComidas ? "Aún sin comidas hoy" : hoy.restante_calorias != null ? (hoy.restante_calorias >= 0 ? `Te quedan ${numero(Math.round(hoy.restante_calorias))} kcal` : `Te pasaste ${numero(Math.round(-hoy.restante_calorias))} kcal`) : "Sin objetivo de calorías"} />
          <ul className="sal-fichas">
            <li>
              <span>Proteína hoy</span>
              <b>{hoy?.consumido.proteina != null ? `${numero(Math.round(hoy.consumido.proteina))} g` : "—"}</b>
              {hoy?.objetivo.proteina != null && <small>de {numero(Math.round(hoy.objetivo.proteina))} g</small>}
            </li>
            <li>
              <span>Promedio de 7 días</span>
              <b>{al.promedio_7 ? `${numero(Math.round(al.promedio_7.calorias ?? 0))} kcal` : "—"}</b>
              <small>{al.promedio_7 ? `${al.promedio_7.dias} días con datos` : "Con 3 días de datos aparece"}</small>
            </li>
          </ul>
          {sinObjetivo && <p className="gris">Sin un objetivo de calorías no se puede decir cuánto te queda ni marcar el borde de tu meta.</p>}
          <div className="sal-fila-botones">
            {escribe && (
              <button type="button" className={`boton${sinObjetivo ? "" : " pri"}`} onClick={() => abrir("comidas")}>
                Registrar comida
              </button>
            )}
            {sinObjetivo && <BotonDeMeta area={area} tipo="calorias" texto="Poner mi meta de calorías" />}
            <Link href={`/a/${area.area}/salud/meta-de-comida`} className="boton enlace-boton">
              Tu meta de comida
            </Link>
          </div>
          <small className="gris">{sinObjetivo ? "Con tu meta, cada semana te propondremos un ajuste con lo que anotas." : "Cada semana, una propuesta con lo que anotas."}</small>
        </div>
      </section>
      {sinComidas && al.promedio_7 === null ? null : <TableroDeSalud areaId={area.area} nombre="Alimentación" sin={["al-hoy", "al-resta", "al-tira", "al-lista"]} />}
      <Seccion titulo="Tus comidas">
        <Historial
          area={area}
          clave="comidas"
          campos={["momento", "descripcion", "calorias", "proteina", "origen"]}
          nombreDelRegistro="Comida"
          vacio={<p>Anota una comida y aquí queda. No hace falta saber los macros: con las calorías basta.</p>}
          linea={(d) => ({ titulo: [d.momento, d.descripcion].filter(Boolean).join(": ") || "Comida", detalle: [d.calorias != null ? `${numero(Number(d.calorias))} kcal` : null, d.proteina != null ? `${numero(Number(d.proteina))} g de proteína` : null].filter(Boolean).join(" · ") || undefined })}
        />
      </Seccion>
    </>
  );
}
