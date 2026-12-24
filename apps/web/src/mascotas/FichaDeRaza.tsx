import { useEffect, useState } from "react";
import { Link } from "wouter";
import { type Raza, razaDe } from "./raza.ts";
import { consultarServicio } from "../lib/servicioExterno.ts";

// La ficha de la raza sale de TheDogAPI o TheCatAPI, con la llave que se pegó en Integraciones. Sin llave, solo se dice cómo ponerla.

const SERVICIOS: Record<string, { nombre: string }> = { Perro: { nombre: "TheDogAPI" }, Gato: { nombre: "TheCatAPI" } };

type Estado = { t: "cargando" } | { t: "sin_llave" } | { t: "no_hay" } | { t: "error" } | { t: "lista"; raza: Raza };

export function FichaDeRaza({ especie, raza }: { especie: string; raza: string | null }) {
  const api = SERVICIOS[especie];
  const [estado, setEstado] = useState<Estado>({ t: "cargando" });
  useEffect(() => {
    if (!api || !raza) return;
    let vigente = true;
    setEstado({ t: "cargando" });
    void consultarServicio(api.nombre, "buscar_raza", { q: raza }).then((r) => {
      if (!vigente) return;
      const hallada = r.t === "ok" ? razaDe(r.contenido) : null;
      setEstado(r.t === "ok" ? (hallada ? { t: "lista", raza: hallada } : { t: "no_hay" }) : r);
    });
    return () => {
      vigente = false;
    };
  }, [api, raza]);
  if (!api || !raza) return null;
  const r = estado.t === "lista" ? estado.raza : null;
  return (
    <section className="hoja m-12" aria-labelledby="m-raza">
      <h2 id="m-raza">Su raza: {raza}</h2>
      {estado.t === "cargando" && <p className="gris">Buscando la ficha…</p>}
      {estado.t === "sin_llave" && (
        <>
          <p className="gris">Para ver la ficha de la raza pega tu llave de {api.nombre} en Integraciones.</p>
          <Link className="boton" href="/integraciones">Abrir Integraciones</Link>
        </>
      )}
      {estado.t === "no_hay" && <p className="gris">{api.nombre} no conoce «{raza}». Prueba con su nombre en inglés, en Editar.</p>}
      {estado.t === "error" && <p className="gris">No se pudo consultar {api.nombre} ahora.</p>}
      {r && (
        <dl className="m-hechos">
          {r.origin && <div><dt>Origen</dt><dd>{r.origin}</dd></div>}
          {r.temperament && <div><dt>Carácter</dt><dd>{r.temperament}</dd></div>}
          {r.life_span && <div><dt>Vida media</dt><dd>{r.life_span.replace(/years?/i, "años")}</dd></div>}
          {r.weight?.metric && <div><dt>Peso</dt><dd>{r.weight.metric} kg</dd></div>}
        </dl>
      )}
      <p className="m-chica">Datos de {api.nombre}, un servicio externo.</p>
    </section>
  );
}
