import { useEffect, useState } from "react";
import type { Titulo } from "./datos.ts";
import { esJuego } from "./datos.ts";

// La portada de un título: la imagen que Nodo guardó (nunca la dirección de origen) o, si no hay o no carga, una carátula dibujada con
// las iniciales sobre un degradado que sale del nombre. La caja reserva su proporción desde el principio: la rejilla no salta.

const iniciales = (nombre: string): string => {
  const palabras = nombre.replace(/[^\p{L}\p{N}\s]/gu, " ").split(/\s+/).filter(Boolean);
  return (palabras.length > 1 ? palabras[0]![0]! + palabras[1]![0]! : (palabras[0] ?? "?").slice(0, 2)).toUpperCase();
};
const matiz = (nombre: string): number => [...nombre].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 7);

export function Caratula({ t }: { t: Pick<Titulo, "id" | "version" | "nombre" | "tipo" | "portada"> }) {
  const [fallo, setFallo] = useState(false);
  useEffect(() => setFallo(false), [t.id, t.version, t.portada]);
  const juego = esJuego(t);
  const clase = `v-car${juego ? " v-car-juego" : ""}`;
  if (t.portada && !fallo)
    return (
      <div className={clase}>
        <img src={`/api/imagen/${t.id}/portada?v=${t.version}`} alt={t.nombre} loading="lazy" decoding="async" width={juego ? 460 : 200} height={juego ? 215 : 300} onError={() => setFallo(true)} />
      </div>
    );
  return (
    <div className={`${clase} v-car-dibujo`} style={{ "--matiz": matiz(t.nombre) } as React.CSSProperties} role="img" aria-label={t.nombre}>
      <b aria-hidden="true">{iniciales(t.nombre)}</b>
      <small aria-hidden="true">{t.tipo}</small>
    </div>
  );
}
