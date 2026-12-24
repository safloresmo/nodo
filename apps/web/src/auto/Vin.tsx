import { useState } from "react";
import { consultar } from "../lib/consulta.ts";

interface Vehiculo {
  marca: string | null;
  modelo: string | null;
  anio: number | null;
  motor: string | null;
  combustible: string | null;
}
interface Llamado {
  campana: string;
  fecha: string | null;
  componente: string | null;
  resumen: string | null;
}

/** El VIN (17 caracteres, en la tarjeta de circulación) llena marca, modelo y año con el catálogo de la NHTSA (EE. UU.); no se guarda. */
export function BuscadorDeVin({ alLlenar }: { alLlenar: (v: { marca: string | null; modelo: string | null; anio: number | null }) => void }) {
  const [vin, setVin] = useState("");
  const [buscando, setBuscando] = useState(false);
  const [mensaje, setMensaje] = useState<string | null>(null);
  const [auto, setAuto] = useState<Vehiculo | null>(null);
  const [llamados, setLlamados] = useState<Llamado[] | null>(null);
  const valido = /^[A-HJ-NPR-Z0-9]{17}$/i.test(vin.trim());

  async function buscar() {
    setBuscando(true);
    setMensaje(null);
    setAuto(null);
    setLlamados(null);
    const r = await consultar<Vehiculo>("vin", { vin: vin.trim() });
    if (!r.ok || !r.datos) {
      setBuscando(false);
      return setMensaje(r.ok ? "Ese VIN no dice nada en el catálogo de EE. UU. Escríbelo a mano." : r.error);
    }
    setAuto(r.datos);
    alLlenar({ marca: r.datos.marca, modelo: r.datos.modelo, anio: r.datos.anio });
    if (r.datos.marca && r.datos.modelo && r.datos.anio) {
      const l = await consultar<Llamado[]>("llamados", { marca: r.datos.marca, modelo: r.datos.modelo, anio: r.datos.anio });
      if (l.ok) setLlamados(l.datos ?? []);
    }
    setBuscando(false);
  }
  return (
    <div className="auto-vin">
      <div className="casa-anadir">
        <label className="campo">
          <span>VIN (opcional)</span>
          <input value={vin} onChange={(e) => setVin(e.target.value.toUpperCase())} maxLength={17} autoComplete="off" autoCapitalize="characters" placeholder="17 caracteres" />
        </label>
        <button type="button" className="boton" disabled={!valido || buscando} onClick={() => void buscar()}>
          {buscando ? "Buscando…" : "Llenar con el VIN"}
        </button>
      </div>
      {mensaje && (
        <small className="gris" role="status">
          {mensaje}
        </small>
      )}
      {auto && (
        <small className="gris" role="status">
          {[auto.marca, auto.modelo, auto.anio, auto.motor, auto.combustible].filter(Boolean).join(" · ")}. Del catálogo de la NHTSA (EE. UU.): puede no cubrir autos de México. El VIN no se guarda.
        </small>
      )}
      {llamados && (
        <details className="auto-llamados">
          <summary>{llamados.length ? `${llamados.length === 10 ? "10 o más" : llamados.length} llamados a revisión en EE. UU. para este modelo` : "Sin llamados a revisión en EE. UU. para este modelo"}</summary>
          <ul>
            {llamados.map((l) => (
              <li key={l.campana}>
                <b>{l.componente ?? l.campana}</b> <small className="gris">{[l.campana, l.fecha].filter(Boolean).join(" · ")}</small>
                {l.resumen && <small className="gris"> {l.resumen}</small>}
              </li>
            ))}
          </ul>
          <small className="gris">Son del modelo, no de tu auto en particular; confirma con la agencia.</small>
        </details>
      )}
    </div>
  );
}
