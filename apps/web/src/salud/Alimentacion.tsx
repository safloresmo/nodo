import { Link } from "wouter";
import { numero } from "../lib/formato.ts";
import { type Area } from "../marco/areas.tsx";
import { useNivel } from "../tablero/nivel.ts";
import { Cargable } from "../ui/Estados.tsx";
import { Cifra, Seccion } from "./comun.tsx";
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
      <section className="sal-hoy" aria-label="Lo comido hoy">
        <div className="sal-tarjeta sal-grande">
          <Cifra etiqueta="Calorías de hoy" valor={sinComidas ? "—" : numero(hoy.consumido.calorias!)} unidad={sinComidas ? undefined : "kcal"} nota={sinComidas ? "Aún sin comidas hoy" : hoy.restante_calorias != null ? (hoy.restante_calorias >= 0 ? `Te quedan ${numero(hoy.restante_calorias)} kcal` : `Te pasaste ${numero(-hoy.restante_calorias)} kcal`) : "Sin objetivo de calorías"} />
          {escribe && (
            <button type="button" className="boton pri" onClick={() => abrir("comidas")}>
              Registrar comida
            </button>
          )}
        </div>
        <div className="sal-tarjeta">
          <Cifra etiqueta="Proteína hoy" valor={hoy?.consumido.proteina != null ? numero(hoy.consumido.proteina) : "—"} unidad={hoy?.consumido.proteina != null ? "g" : undefined} nota={hoy?.objetivo.proteina != null ? `de ${numero(hoy.objetivo.proteina)} g` : undefined} />
        </div>
        <div className="sal-tarjeta">
          <Cifra etiqueta="Promedio de 7 días" valor={al.promedio_7 ? numero(al.promedio_7.calorias ?? 0) : "—"} unidad={al.promedio_7 ? "kcal" : undefined} nota={al.promedio_7 ? `${al.promedio_7.dias} días con datos` : "Con 3 días de datos aparece"} />
        </div>
      </section>
      <p className="sal-meta-comida">
        <Link href={`/a/${area.area}/salud/meta-de-comida`} className="boton enlace-boton">
          Tu meta de comida
        </Link>
        <small className="gris">Cada semana, una propuesta con lo que anotas.</small>
        </p>
      {sinObjetivo && (
        <section className="sal-honesto" aria-label="Sin objetivo">
          <p>Sin un objetivo de calorías no se puede decir cuánto te queda ni pintar la línea de referencia.</p>
          <BotonDeMeta area={area} tipo="calorias" texto="Poner mi meta de calorías" />
        </section>
      )}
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
