import { useState } from "react";
import { consultar } from "../lib/consulta.ts";

interface Lugar {
  nombre: string;
  lat: number;
  lon: number;
  pais: string | null;
}
interface Aire {
  indice: number;
  nivel: string;
  pm25: number | null;
  pm10: number | null;
}
interface Festivo {
  fecha: string;
  nombre: string;
}

/** El destino en el mapa (Nominatim), el aire de hoy allí (Open-Meteo) y, si es en México, los festivos oficiales que caen en el viaje (Nager.Date). Solo al tocar. */
export function AlrededorDelDestino({ destino, pais, salida, regreso }: { destino: string; pais: string | null; salida: string | null; regreso: string | null }) {
  const [cargando, setCargando] = useState(false);
  const [lugar, setLugar] = useState<Lugar | null>(null);
  const [aire, setAire] = useState<Aire | null>(null);
  const [festivos, setFestivos] = useState<Festivo[] | null>(null);
  const [mensaje, setMensaje] = useState<string | null>(null);

  async function ver() {
    setCargando(true);
    setMensaje(null);
    setAire(null);
    setFestivos(null);
    const l = await consultar<Lugar[]>("lugar", { q: [destino, pais].filter(Boolean).join(", ") });
    const donde = l.ok ? l.datos?.[0] : null;
    if (!donde) {
      setCargando(false);
      setLugar(null);
      return setMensaje(l.ok ? "No encontré ese destino en el mapa." : l.error);
    }
    setLugar(donde);
    const [a, f] = await Promise.all([
      consultar<Aire>("aire", { lat: donde.lat, lon: donde.lon }),
      donde.pais === "MX" && salida ? consultar<Festivo[]>("festivos", { anio: Number(salida.slice(0, 4)) }) : Promise.resolve(null),
    ]);
    if (a.ok) setAire(a.datos);
    else setMensaje(a.error);
    if (f?.ok) setFestivos((f.datos ?? []).filter((x) => x.fecha >= salida! && x.fecha <= (regreso ?? salida!)));
    setCargando(false);
  }
  return (
    <section className="hoja vj-alrededor" aria-labelledby="vj-alrededor-titulo">
      <h2 id="vj-alrededor-titulo">El destino hoy</h2>
      <button type="button" className="boton" disabled={cargando} onClick={() => void ver()}>
        {cargando ? "Consultando…" : lugar ? "Volver a consultar" : "Ver el aire y los festivos"}
      </button>
      {lugar && <p className="gris">{lugar.nombre}</p>}
      {aire && (
        <p role="status">
          <b>Aire: {aire.nivel}</b> <small className="gris">índice {aire.indice}{aire.pm25 !== null ? ` · PM2.5 ${aire.pm25} µg/m³` : ""}{aire.pm10 !== null ? ` · PM10 ${aire.pm10} µg/m³` : ""}</small>
        </p>
      )}
      {festivos && (festivos.length ? <p>Festivos en el viaje: {festivos.map((f) => `${f.nombre} (${f.fecha})`).join(", ")}.</p> : <p className="gris">Ningún festivo oficial cae en tus fechas.</p>)}
      {mensaje && (
        <small className="gris" role="status">
          {mensaje}
        </small>
      )}
      {lugar && <small className="gris">Mapa: © colaboradores de OpenStreetMap. Aire: Open-Meteo (CC BY 4.0). Es una lectura de hoy, no un pronóstico del viaje.</small>}
    </section>
  );
}
