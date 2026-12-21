import { type FormEvent, useState } from "react";
import { ErrorDeAccion, accion } from "../lib/api.ts";
import { useSesion, useYo } from "../sesion/SesionProvider.tsx";
import { useAviso } from "../ui/Aviso.tsx";
import { Campo, Selector } from "../ui/Campo.tsx";

/** Las zonas que casi todos buscan primero: México y el resto de América. */
const COMUNES = [
  "America/Mexico_City", "America/Cancun", "America/Merida", "America/Monterrey", "America/Chihuahua", "America/Mazatlan",
  "America/Hermosillo", "America/Tijuana", "America/Bogota", "America/Lima", "America/Santiago", "America/Argentina/Buenos_Aires",
  "America/Sao_Paulo", "America/New_York", "America/Chicago", "America/Denver", "America/Phoenix", "America/Los_Angeles", "America/Toronto",
];
const TODAS: string[] = (() => {
  try {
    return (Intl as unknown as { supportedValuesOf: (k: string) => string[] }).supportedValuesOf("timeZone");
  } catch {
    return COMUNES;
  }
})();
const legible = (z: string) => z.replace(/_/g, " ");

function useGuardar() {
  const { recargar } = useSesion();
  const avisar = useAviso();
  return async (cambio: { nombre?: string; zona_horaria?: string }, listo: string) => {
    try {
      await accion("nucleo.cambiar_perfil", cambio);
      await recargar();
      avisar(listo);
      return true;
    } catch (e) {
      avisar(e instanceof ErrorDeAccion ? e.message : "No se pudo guardar. Inténtalo otra vez.");
      return false;
    }
  };
}

/** El nombre: un toque lo vuelve un campo. */
export function NombreEditable() {
  const yo = useYo();
  const guardar = useGuardar();
  const [editando, setEditando] = useState(false);
  const [texto, setTexto] = useState(yo.nombre);
  const [ocupado, setOcupado] = useState(false);
  async function enviar(e: FormEvent) {
    e.preventDefault();
    const limpio = texto.trim();
    if (!limpio || limpio === yo.nombre) return setEditando(false);
    setOcupado(true);
    if (await guardar({ nombre: limpio }, "Nombre guardado")) setEditando(false);
    setOcupado(false);
  }
  if (!editando)
    return (
      <button type="button" className="nombre-editable" aria-label={`Nombre: ${yo.nombre}. Tocar para cambiarlo`} onClick={() => { setTexto(yo.nombre); setEditando(true); }}>
        <strong>{yo.nombre}</strong> <span className="gris" aria-hidden="true">Editar</span>
      </button>
    );
  return (
    <form onSubmit={(e) => void enviar(e)} className="nombre-form">
      <Campo etiqueta="Nombre" value={texto} onChange={(e) => setTexto(e.target.value)} maxLength={80} autoFocus />
      <div className="pie-hoja">
        <button type="submit" className="boton pri" disabled={ocupado || !texto.trim()}>Guardar</button>
        <button type="button" className="boton" onClick={() => setEditando(false)}>Cancelar</button>
      </div>
    </form>
  );
}

/** La zona horaria: las comunes arriba y un buscador sobre todas. */
export function ZonaHoraria() {
  const yo = useYo();
  const guardar = useGuardar();
  const [abierta, setAbierta] = useState(false);
  const [busca, setBusca] = useState("");
  const q = busca.trim().toLowerCase().replace(/ /g, "_");
  const hallar = (z: string) => !q || z.toLowerCase().includes(q);
  const comunes = COMUNES.filter(hallar);
  const otras = TODAS.filter((z) => !COMUNES.includes(z) && hallar(z));
  async function elegir(z: string) {
    if (z && z !== yo.zona_horaria && (await guardar({ zona_horaria: z }, "Zona horaria guardada"))) setAbierta(false);
  }
  return (
    <>
      <div className="fila">
        <span className="crece gris">Zona horaria</span>
        <button type="button" className="boton" aria-expanded={abierta} onClick={() => setAbierta((a) => !a)}>
          {legible(yo.zona_horaria)}
        </button>
      </div>
      {abierta && (
        <div className="zona-panel">
          <Campo etiqueta="Buscar zona" type="search" value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Madrid, Lima…" />
          <Selector etiqueta="Zona horaria" value={yo.zona_horaria} onChange={(e) => void elegir(e.target.value)}>
            {!comunes.concat(otras).includes(yo.zona_horaria) && <option value={yo.zona_horaria}>{legible(yo.zona_horaria)}</option>}
            {comunes.length > 0 && (
              <optgroup label="México y América">
                {comunes.map((z) => <option key={z} value={z}>{legible(z)}</option>)}
              </optgroup>
            )}
            {otras.length > 0 && (
              <optgroup label="Todas">
                {otras.map((z) => <option key={z} value={z}>{legible(z)}</option>)}
              </optgroup>
            )}
          </Selector>
        </div>
      )}
    </>
  );
}
