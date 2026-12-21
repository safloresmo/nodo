import { useEffect, useState } from "react";
import "./vista-de-enlace.css";

// La vista previa de un campo «enlace»: miniatura, título y sitio, siempre del propio servidor (/api/vista/<registro>/<campo>).
// Mientras se prepara, o si no hay vista, se muestra el dominio como un enlace normal: nunca un icono roto ni un hueco.

interface Vista {
  estado: string;
  titulo: string | null;
  sitio: string | null;
  imagen: boolean;
}
const ESPERA_MS = 4_000;
const VUELTAS = 45;

const dominioDe = (url: string): string | null => (/^https:\/\//i.test(url) && URL.canParse(url) ? new URL(url).hostname.replace(/^www\./, "") : null);
// cambia con la dirección: una miniatura nueva no se confunde con la que el navegador guardó
const huellaDe = (t: string) => [...t].reduce((h, c) => (Math.imul(h, 31) + c.charCodeAt(0)) >>> 0, 7).toString(36);

interface Props {
  registro: string;
  campo: string;
  url: string;
  /** En tablas y listas densas: solo el dominio, con una miniatura pequeña. */
  compacto?: boolean;
}

export function VistaDeEnlace({ registro, campo, url, compacto = false }: Props) {
  const dominio = dominioDe(url);
  const [vista, setVista] = useState<Vista | null>(null);
  const [imagenRota, setImagenRota] = useState(false);

  useEffect(() => {
    if (!dominio) return;
    let vivo = true;
    let t: ReturnType<typeof setTimeout> | undefined;
    setVista(null);
    setImagenRota(false);
    const pedir = async (vuelta: number) => {
      try {
        const r = await fetch(`/api/vista/${registro}/${campo}`, { credentials: "same-origin" });
        if (!r.ok) return;
        const v = (await r.json()) as Vista;
        if (!vivo) return;
        setVista(v);
        // la fila de la vista nace al guardar: un instante después puede no estar aún
        if ((v.estado === "pendiente" || v.estado === "ninguna") && vuelta < VUELTAS) t = setTimeout(() => void pedir(vuelta + 1), ESPERA_MS);
      } catch {
        /* sin conexión: queda el enlace con su dominio */
      }
    };
    void pedir(0);
    return () => {
      vivo = false;
      clearTimeout(t);
    };
  }, [registro, campo, url, dominio]);

  if (!dominio) return <span className="vista-enlace-texto">{url}</span>;
  const lista = vista?.estado === "lista" ? vista : null;
  const miniatura = lista?.imagen && !imagenRota ? `/api/vista/${registro}/${campo}/imagen?v=${huellaDe(url)}` : null;
  const sitio = lista?.sitio || dominio;
  const nombre = `${lista?.titulo || sitio} (se abre en otra pestaña)`;

  const imagen = (tam: string) =>
    miniatura && <img className={`vista-enlace-img ${tam}`} src={miniatura} alt="" loading="lazy" decoding="async" width={tam === "chica" ? 20 : 64} height={tam === "chica" ? 20 : 64} onError={() => setImagenRota(true)} />;

  if (compacto || !lista) {
    return (
      <a className="vista-enlace-simple enlace-celda" href={url} target="_blank" rel="noopener noreferrer" aria-label={`${sitio}: ${nombre}`}>
        {compacto && imagen("chica")}
        <span>{dominio}</span>
      </a>
    );
  }
  return (
    <a className="vista-enlace" href={url} target="_blank" rel="noopener noreferrer" aria-label={nombre}>
      {imagen("grande")}
      <span className="vista-enlace-texto">
        {lista.titulo && <strong>{lista.titulo}</strong>}
        <small>{sitio}</small>
      </span>
    </a>
  );
}
