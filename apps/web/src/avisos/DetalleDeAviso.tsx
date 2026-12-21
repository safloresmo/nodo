import { useEffect, useState } from "react";
import { useLocation } from "wouter";
import { useSesion } from "../sesion/SesionProvider.tsx";
import { almacen } from "../sinconexion/almacen.ts";
import { Dialogo } from "../ui/Dialogo.tsx";
import { taparImportes, taparKilosEnTexto } from "../lib/oculto.ts";
import { type AvisoAbierto, alAbrirAviso, tomarDetalle } from "./detalle.ts";

/** Al tocar un aviso se abre la pantalla que dice y se muestran aquí las cifras que no iban en la pantalla bloqueada. */
export function DetalleDeAviso() {
  const [aviso, setAviso] = useState<AvisoAbierto | null>(null);
  const [, ir] = useLocation();
  const { sesion } = useSesion();
  const persona = sesion.estado === "dentro" ? sesion.yo.usuario : null;
  useEffect(() => {
    setAviso(null);
    const leer = () => void tomarDetalle(almacen(), Date.now(), persona).then((a) => a && setAviso(a), () => {});
    leer();
    return alAbrirAviso((ruta) => {
      ir(ruta);
      leer();
    });
  }, [ir, persona]);
  return (
    <Dialogo abierto={!!aviso} onCerrar={() => setAviso(null)} titulo="Lo del aviso">
      <p>{aviso?.detalle ? taparKilosEnTexto(taparImportes(aviso.detalle)) : null}</p>
      <div className="acciones">
        <button type="button" className="boton pri" onClick={() => setAviso(null)}>
          Entendido
        </button>
      </div>
    </Dialogo>
  );
}
