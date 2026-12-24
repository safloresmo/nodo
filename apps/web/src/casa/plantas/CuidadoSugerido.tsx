import { useEffect, useState } from "react";
import { Link } from "wouter";
import { type Especie, especieDe, luzTexto, riegoTexto } from "./especie.ts";
import { consultarServicio } from "../../lib/servicioExterno.ts";

// Lo que dice Perenual de la especie (riego y luz), con la llave que se pegó en Integraciones. Es una guía: la frecuencia real es la de la planta.

type Estado = { t: "cargando" } | { t: "sin_llave" } | { t: "no_hay" } | { t: "error" } | { t: "lista"; especie: Especie };

export function CuidadoSugerido({ nombre }: { nombre: string }) {
  const [estado, setEstado] = useState<Estado>({ t: "cargando" });
  useEffect(() => {
    let vigente = true;
    setEstado({ t: "cargando" });
    void consultarServicio("Perenual", "buscar_especie", { q: nombre }).then((r) => {
      if (!vigente) return;
      const e = r.t === "ok" ? especieDe(r.contenido) : null;
      setEstado(r.t === "ok" ? (e ? { t: "lista", especie: e } : { t: "no_hay" }) : r);
    });
    return () => {
      vigente = false;
    };
  }, [nombre]);
  const e = estado.t === "lista" ? estado.especie : null;
  return (
    <section className="hoja" aria-label="Qué dice Perenual">
      <h2>Qué dice Perenual</h2>
      {estado.t === "cargando" && <p className="gris">Buscando…</p>}
      {estado.t === "sin_llave" && (
        <>
          <p className="gris">Para ver la guía de esta especie pega tu llave de Perenual en Integraciones.</p>
          <Link className="boton" href="/integraciones">Abrir Integraciones</Link>
        </>
      )}
      {estado.t === "no_hay" && <p className="gris">Perenual no conoce «{nombre}». Prueba con su nombre común en inglés o el científico.</p>}
      {estado.t === "error" && <p className="gris">No se pudo consultar Perenual ahora.</p>}
      {e && (
        <p>
          {[e.common_name, riegoTexto(e), luzTexto(e)].filter(Boolean).join(" · ")}
        </p>
      )}
      <p className="gris chica">Datos de Perenual, un servicio externo.</p>
    </section>
  );
}
