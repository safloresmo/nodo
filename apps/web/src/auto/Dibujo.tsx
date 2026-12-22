import { type CSSProperties, type ReactNode, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { PUNTOS } from "../lib/oculto.ts";
import { useOculto } from "../lib/useOculto.ts";
import { COLORES_DE_FRANJA, FONDOS_DE_PLACA, type FilaDeAuto, type Placa, dibujoDeTipo, iniciales, pinturaDe, tono } from "./datos.ts";
import { dibujar } from "./dibujos.ts";
import { claveDeMarcaDeAuto } from "./marcas.ts";
import "./auto.css";

/** La silueta de un auto en la pintura que se elija: la pintura viaja en la variable --pintura del propio dibujo. */
export function DibujoDeAuto({ tipo, color, titulo, className = "" }: { tipo: string | null | undefined; color: string | null | undefined; titulo?: string; className?: string }) {
  const forma = dibujoDeTipo(tipo);
  const d = useMemo(() => dibujar(forma), [forma]);
  return (
    <svg
      className={`auto-dibujo ${className}`.trim()}
      viewBox={d.caja}
      style={{ "--pintura": tono(pinturaDe(color).c) } as CSSProperties}
      role={titulo ? "img" : undefined}
      aria-label={titulo}
      aria-hidden={titulo ? undefined : true}
      dangerouslySetInnerHTML={{ __html: d.interior }}
    />
  );
}

export const Gota = () => (
  <svg className="glifo" viewBox="0 0 16 16" aria-hidden="true">
    <path d="M8 1C8 1 3 6.6 3 10.1A5 5 0 0 0 13 10.1C13 6.6 8 1 8 1Z" />
  </svg>
);
export const Rayo = () => (
  <svg className="glifo" viewBox="0 0 16 16" aria-hidden="true">
    <path d="M9.5 1L3 9.3H7.3L6.3 15L13 6.5H8.6Z" />
  </svg>
);

/** Qué mueve al auto, con sus glifos: gota por combustible y rayo por electricidad. */
export function Motor({ motor }: { motor: string }) {
  const gota = motor !== "Eléctrico";
  const rayo = motor === "Eléctrico" || motor === "Híbrido enchufable";
  return (
    <span className="motor">
      {gota && <Gota />}
      {rayo && <Rayo />}
      {motor}
    </span>
  );
}

/**
 * El logotipo de la marca, que sale del sistema de logotipos del servidor (/api/logo/<marca o sitio>), dentro del óvalo; mientras llega, o si
 * no lo hay (la marca no se conoce, o el servidor aún no lo tiene), las iniciales del nombre del auto.
 */
export function Emblema({ auto }: { auto: Pick<FilaDeAuto, "marca" | "nombre"> }) {
  const clave = claveDeMarcaDeAuto(auto.marca);
  const [listo, setListo] = useState<string | null>(null);
  const [fallo, setFallo] = useState<string | null>(null);
  const tema = document.documentElement.dataset.tema === "oscuro" ? "oscuro" : "claro";
  const logo = clave && fallo !== clave;
  return (
    <span className={`emblema${logo && listo === clave ? " con-logo" : ""}`} aria-hidden="true">
      {!(logo && listo === clave) && iniciales(auto.nombre)}
      {logo && <img src={`/api/logo/${encodeURIComponent(clave)}?t=${tema}`} alt="" width={24} height={24} draggable={false} hidden={listo !== clave} onLoad={() => setListo(clave)} onError={() => setFallo(clave)} />}
    </span>
  );
}

// ---------- la placa ----------

/** La placa: genérica, con su franja y su número. Con «ocultar datos» el número se tapa y deja de estar en el árbol. */
export function PlacaDeAuto({ placa, className = "" }: { placa: Pick<Placa, "numero" | "franja" | "fondo" | "color_franja" | "posicion">; className?: string }) {
  const oculto = useOculto();
  const fondo = FONDOS_DE_PLACA[placa.fondo ?? "Crema"] ?? FONDOS_DE_PLACA.Crema!;
  const franja = COLORES_DE_FRANJA[placa.color_franja ?? "Verde"] ?? COLORES_DE_FRANJA.Verde!;
  const modo = placa.posicion === "Abajo" ? "abajo" : placa.posicion === "Sin franja" ? "sin" : "";
  const numero = placa.numero.trim() || "—";
  return (
    <span
      className={`placa ${modo} ${className}`.trim()}
      role="img"
      aria-label={oculto ? "Placa, oculta" : `Placa ${placa.numero}`}
      style={{ "--fondo": tono(fondo.c), "--franja": tono(franja.c), "--letras": tono(fondo.letras), "--sobre-franja": tono(franja.texto) } as CSSProperties}
    >
      <u />
      <u />
      <i>{placa.franja}</i>
      <b>{oculto ? PUNTOS : numero.replace(/-/g, "·")}</b>
    </span>
  );
}

// ---------- la foto propia ----------
// Se guarda por el camino de la foto del ticket (/api/ticket/<auto>): la propia web la reduce antes de subirla. Una foto que viene del
// campo «foto» (una dirección que bajó el servidor) sirve de segunda opción.

interface Estado {
  hay: boolean;
  huella: string | null;
}
const estados = new Map<string, Promise<Estado>>();
let version = 0;
const oyentes = new Set<() => void>();
const suscribir = (f: () => void) => (oyentes.add(f), () => void oyentes.delete(f));

/** Se cambió o se quitó la foto de un auto: las escenas la vuelven a pedir. */
export function fotoCambio(auto: string) {
  estados.delete(auto);
  version++;
  for (const o of oyentes) o();
}

async function estadoDeFoto(auto: string): Promise<Estado> {
  try {
    const r = await fetch(`/api/ticket/${auto}/estado`, { credentials: "same-origin" });
    if (!r.ok) return { hay: false, huella: null };
    return (await r.json()) as Estado;
  } catch {
    return { hay: false, huella: null };
  }
}

/** La dirección de la foto del auto, o null si no tiene y se dibuja. */
export function useFotoDeAuto(auto: string, delCampo = false): string | null {
  const v = useSyncExternalStore(suscribir, () => version, () => 0);
  const [estado, setEstado] = useState<Estado | null>(null);
  useEffect(() => {
    let vigente = true;
    if (!estados.has(auto)) estados.set(auto, estadoDeFoto(auto));
    void estados.get(auto)!.then((e) => vigente && setEstado(e));
    return () => {
      vigente = false;
    };
  }, [auto, v]);
  if (estado?.hay) return `/api/ticket/${auto}?v=${estado.huella ?? ""}`;
  if (estado && delCampo) return `/api/imagen/${auto}/foto`;
  return null;
}

/** El fondo con el color del auto, su dibujo (o su foto) y, encima, lo que se le ponga. */
export function Escena({ auto, clase = "", foto: delAuto, titulo, children }: { auto: Pick<FilaDeAuto, "auto" | "tipo" | "color" | "nombre" | "con_foto">; clase?: string; foto?: string | null | undefined; titulo?: string; children?: ReactNode }) {
  const propia = useFotoDeAuto(auto.auto, auto.con_foto);
  const foto = delAuto === undefined ? propia : delAuto;
  const [rota, setRota] = useState<string | null>(null);
  const verFoto = foto && rota !== foto ? foto : null;
  return (
    <div className={`auto-escena${verFoto ? " foto-propia" : ""} ${clase}`.trim()} style={{ "--pintura": tono(pinturaDe(auto.color).c) } as CSSProperties}>
      {verFoto ? <img src={verFoto} alt={`Foto de ${auto.nombre}`} decoding="async" onError={() => setRota(verFoto)} /> : <DibujoDeAuto tipo={auto.tipo} color={auto.color} {...(titulo ? { titulo } : {})} />}
      {children}
    </div>
  );
}
