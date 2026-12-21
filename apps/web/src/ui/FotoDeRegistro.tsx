import { useCallback, useEffect, useRef, useState } from "react";
import "./foto.css";

// La foto de un campo «imagen»: siempre del propio servidor (/api/imagen/<registro>/<campo>), nunca de la dirección de origen.
// Mientras no está lista, o si falló, en su lugar va un texto con el motivo y, si se puede escribir, «Reintentar»: nunca un
// icono roto. La caja reserva su proporción desde el principio para que nada salte cuando llega.

type Estado = "pendiente" | "fallo" | "ninguna";
interface Falta {
  estado: Estado;
  motivo: string | null;
}

const TEXTO: Record<Estado, string> = {
  pendiente: "Descargando la foto…",
  fallo: "No se pudo guardar la foto.",
  ninguna: "La foto todavía no se ha descargado.",
};
const ESPERA_MS = 4_000;
const VUELTAS = 45;

interface Props {
  registro: string;
  campo: string;
  /** El texto alternativo; vacío solo si la foto es puro adorno. */
  alt: string;
  /** Cambia cuando el registro cambia: así una foto nueva no se confunde con la que el navegador guardó. */
  version: number | string;
  /** Si quien mira puede escribir en el registro: ofrece «Reintentar». */
  puedeReintentar: boolean;
  /** La proporción de la caja, por ejemplo «4 / 3». */
  proporcion?: string;
  /** «cover» llena la caja y recorta (la galería); «contain» la muestra entera (la ficha). */
  ajuste?: "cover" | "contain";
  alCargar?: () => void;
}

export function FotoDeRegistro({ registro, campo, alt, version, puedeReintentar, proporcion = "4 / 3", ajuste = "cover", alCargar }: Props) {
  const base = `/api/imagen/${registro}/${campo}`;
  const [falta, setFalta] = useState<Falta | null>(null);
  const [intento, setIntento] = useState(0);
  const [vueltas, setVueltas] = useState(0);
  const [pidiendo, setPidiendo] = useState(false);
  const vivo = useRef(true);
  useEffect(() => () => void (vivo.current = false), []);

  // una foto que cambió de registro o de versión parte de cero
  useEffect(() => {
    setFalta(null);
    setVueltas(0);
  }, [registro, campo, version]);

  const consultar = useCallback(async () => {
    try {
      const r = await fetch(`${base}/estado`, { credentials: "same-origin" });
      const e = (await r.json()) as { estado: string; motivo: string | null };
      if (!vivo.current) return;
      if (e.estado === "lista") {
        setFalta(null);
        setIntento((n) => n + 1);
      } else setFalta({ estado: e.estado === "pendiente" || e.estado === "fallo" ? e.estado : "ninguna", motivo: e.motivo });
    } catch {
      if (vivo.current) setFalta({ estado: "fallo", motivo: "No hay conexión con Nodo para saber de la foto." });
    }
  }, [base]);

  // mientras se descarga, se pregunta cada pocos segundos (hasta unos tres minutos)
  useEffect(() => {
    if (falta?.estado !== "pendiente" || vueltas >= VUELTAS) return;
    const t = setTimeout(() => {
      setVueltas((n) => n + 1);
      void consultar();
    }, ESPERA_MS);
    return () => clearTimeout(t);
  }, [falta, vueltas, consultar]);

  async function reintentar() {
    setPidiendo(true);
    try {
      const r = await fetch(`${base}/reintentar`, { method: "POST", credentials: "same-origin" });
      const { estado } = (await r.json().catch(() => ({ estado: "nada" }))) as { estado: string };
      if (!vivo.current) return;
      if (estado === "lista") {
        setFalta(null);
        setIntento((n) => n + 1);
      } else if (estado === "pendiente") {
        setVueltas(0);
        setFalta({ estado: "pendiente", motivo: null });
      } else if (estado === "fallo") await consultar();
      else setFalta({ estado: "fallo", motivo: "No se pudo pedir la foto de nuevo. Revisa que el campo tenga una dirección." });
    } catch {
      if (vivo.current) setFalta({ estado: "fallo", motivo: "No hay conexión con Nodo." });
    } finally {
      if (vivo.current) setPidiendo(false);
    }
  }

  return (
    <div className={`foto ${ajuste}${falta ? " sin-foto" : ""}`} style={{ aspectRatio: proporcion }}>
      {falta ? (
        <div className="foto-aviso" role="status" title={falta.motivo ?? TEXTO[falta.estado]}>
          <p>{falta.motivo ?? TEXTO[falta.estado]}</p>
          {puedeReintentar && falta.estado !== "pendiente" && (
            <button type="button" className="boton" disabled={pidiendo} onClick={() => void reintentar()}>
              {pidiendo ? "Pidiendo…" : "Reintentar"}
            </button>
          )}
        </div>
      ) : (
        <img
          key={`${version}-${intento}`}
          src={`${base}?v=${version}${intento ? `&n=${intento}` : ""}`}
          alt={alt}
          loading="lazy"
          decoding="async"
          // la caja ya reserva el lugar; estos valores solo dan la proporción antes de que el CSS cargue
          width={4}
          height={3}
          onLoad={alCargar}
          onError={() => void consultar()}
        />
      )}
    </div>
  );
}
