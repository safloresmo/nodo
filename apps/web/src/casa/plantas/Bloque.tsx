import { useState } from "react";
import { Link } from "wouter";
import { type Lectura } from "../../lib/api.ts";
import { type FichaDePlanta, type ListaDePlantas, plantasTexto } from "./datos.ts";
import { DialogoDeRiego } from "./Dialogos.tsx";
import { PlantaDibujo } from "./Dibujo.tsx";
import "./plantas.css";

/** Las plantas en «Lo de hoy en casa»: las que tocan hoy con su botón de regar, y siempre la entrada a todas (también sin plantas). */
export function PlantasDeCasa({ areaId, lectura, escribe, alCambiar }: { areaId: string; lectura: Lectura<ListaDePlantas>; escribe: boolean; alCambiar: () => void }) {
  const [regando, setRegando] = useState<FichaDePlanta | null>(null);
  const r = lectura.datos;
  const tocan = r?.plantas.filter((p) => p.cuando === "hoy" || p.cuando === "atrasada") ?? [];
  const total = r?.plantas.length ?? 0;
  return (
    <div className="hoja casa-bloque casa-plantas">
      <div className="casa-plantas-cabeza">
        <div>
          <h2>Plantas</h2>
          <p className="gris">
            {!r || !r.disponible ? "Cada planta en su cuarto, con cuándo toca regarla." : total === 0 ? "Todavía no hay plantas en tu casa." : tocan.length ? `${plantasTexto(total)}, ${tocan.length === 1 ? "1 toca" : `${tocan.length} tocan`} regarse hoy.` : `${plantasTexto(total)}, todas al corriente.`}
          </p>
        </div>
        <Link className="boton" href={`/a/${areaId}/casa/plantas`}>{total === 0 ? "Abrir las plantas" : "Ver las plantas"}</Link>
      </div>
      {escribe && tocan.length > 0 && (
        <ul className="casa-plantas-lista">
          {tocan.slice(0, 4).map((p) => (
            <li key={p.planta}>
              <PlantaDibujo tipo={p.tipo} postura={p.postura} clase="pl-mini" />
              <span className="crece"><b>{p.nombre}</b><small>{p.cuarto ? `${p.cuarto}. ` : ""}{p.frase}</small></span>
              <button type="button" className="boton pri" onClick={() => setRegando(p)} aria-label={`Regar ${p.nombre}`}>Regar</button>
            </li>
          ))}
          {tocan.length > 4 && <li className="mas">y {tocan.length - 4} más</li>}
        </ul>
      )}
      {regando && <DialogoDeRiego areaId={areaId} planta={regando} alCerrar={() => setRegando(null)} alTerminar={() => { setRegando(null); lectura.recargar(); alCambiar(); }} />}
    </div>
  );
}
