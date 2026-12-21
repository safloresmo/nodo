import { type FormEvent, useRef, useState } from "react";
import { ErrorDeAccion, accion } from "../lib/api.ts";
import { dejarParaDespues } from "../sinconexion/motor.ts";
import { useAviso } from "../ui/Aviso.tsx";
import { Cargable, Vacio } from "../ui/Estados.tsx";
import { Link } from "wouter";
import { type Habito, avisarCambioDeSalud, useResumen } from "./datos.ts";

/** Marcar los hábitos de hoy: casillas grandes; solo viaja lo que cambió. Sin conexión se deja para después. */
export function MarcarHabitos({ area, alCerrar }: { area: { area: string; nombre: string }; alCerrar: () => void }) {
  const lectura = useResumen<{ habitos: Habito[] }>(area.area, ["habitos"]);
  return (
    <Cargable lectura={lectura} que="tus hábitos">
      {({ habitos }) =>
        habitos.length === 0 ? (
          <>
            <Vacio titulo="Aún no tienes hábitos">
              <p>Un hábito es algo que quieres cumplir, cada día o unas veces por semana. Crea el primero y aquí lo marcas con un toque.</p>
            </Vacio>
            <div className="acciones">
              <button type="button" className="boton" onClick={alCerrar}>
                Cerrar
              </button>
              <Link href={`/a/${area.area}/salud/habitos`} className="boton pri enlace-boton" onClick={alCerrar}>
                Crear un hábito
              </Link>
            </div>
          </>
        ) : (
          <Casillas area={area} habitos={habitos} alCerrar={alCerrar} />
        )
      }
    </Cargable>
  );
}

export const rachaDe = (h: Habito): string | null => {
  const [uno, varios] = h.meta_semanal ? ["semana seguida", "semanas seguidas"] : ["día seguido", "días seguidos"];
  return h.racha > 0 ? `${h.racha} ${h.racha === 1 ? uno : varios}` : null;
};
const detalle = (h: Habito, hechos: number): string => {
  const racha = rachaDe(h) ?? (h.en_riesgo ? "Marca hoy y tu racha sigue" : "Sin racha todavía");
  return h.meta_semanal ? `${hechos} de ${h.meta_semanal} esta semana · ${racha}` : racha;
};

function Casillas({ area, habitos, alCerrar }: { area: { area: string; nombre: string }; habitos: Habito[]; alCerrar: () => void }) {
  const avisar = useAviso();
  const inicial = Object.fromEntries(habitos.map((h) => [h.clave, h.marcado_hoy === true]));
  const [marcas, setMarcas] = useState<Record<string, boolean>>(inicial);
  const [error, setError] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  const huella = useRef(`web|${crypto.randomUUID()}`);
  const cambios = Object.fromEntries(Object.entries(marcas).filter(([k, v]) => v !== inicial[k]));
  const hechos = Object.values(marcas).filter(Boolean).length;
  // lo de esta semana ya trae lo marcado hoy en el servidor: se ajusta con el toque de ahora
  const hechosSemana = (h: Habito): number => h.hechos_semana + (marcas[h.clave] ? 1 : 0) - (inicial[h.clave] ? 1 : 0);

  async function guardar(ev: FormEvent) {
    ev.preventDefault();
    if (!Object.keys(cambios).length) return alCerrar();
    setEnviando(true);
    setError(null);
    const entrada = { area: area.area, habitos: cambios, huella: huella.current, motivo: "hábitos de hoy desde la web" };
    try {
      await accion("salud.marcar_habitos", entrada);
      alCerrar();
      avisarCambioDeSalud();
      avisar(`Hábitos de hoy: ${hechos} de ${habitos.length}`);
    } catch (e) {
      setEnviando(false);
      if (e instanceof ErrorDeAccion && e.codigo === "no_disponible") {
        try {
          await dejarParaDespues("salud.marcar_habitos", entrada, { titulo: "Hábitos de hoy", detalle: `${area.nombre} · ${hechos} de ${habitos.length}` });
          alCerrar();
          return avisar("Sin conexión: tus hábitos se enviarán cuando vuelva la señal");
        } catch (x) {
          return setError((x as Error).message);
        }
      }
      setError(e instanceof ErrorDeAccion ? e.message : "No se pudo guardar.");
    }
  }

  return (
    <form onSubmit={guardar} noValidate>
      {error && (
        <p className="error-formulario" role="alert">
          {error}
        </p>
      )}
      <ul className="sal-casillas">
        {habitos.map((h) => (
          <li key={h.clave}>
            <label className="sal-casilla" data-marcada={marcas[h.clave] || undefined}>
              <input type="checkbox" checked={marcas[h.clave] ?? false} onChange={(e) => setMarcas({ ...marcas, [h.clave]: e.target.checked })} />
              <span className="sal-tilde" aria-hidden="true" />
              <span className="sal-casilla-texto">
                {h.etiqueta}
                <small>{detalle(h, hechosSemana(h))}</small>
              </span>
            </label>
          </li>
        ))}
      </ul>
      <p className="gris" role="status">
        {hechos} de {habitos.length} hoy
      </p>
      <div className="acciones">
        <button type="button" className="boton" onClick={alCerrar}>
          Cancelar
        </button>
        <button type="submit" className="boton pri" disabled={enviando}>
          {enviando ? "Guardando…" : "Guardar"}
        </button>
      </div>
    </form>
  );
}
