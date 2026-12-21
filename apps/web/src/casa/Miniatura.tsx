import { useEffect, useState } from "react";

/**
 * La foto chica de un campo «imagen» (del servidor, nunca de otro sitio). Mientras se descarga reintenta unas veces; hasta que
 * llega no ocupa lugar, así que una fila sin foto (todavía o nunca) no deja hueco. Con `alTocar` es un botón de 44 px.
 */
export function Miniatura({ registro, version, etiqueta, alTocar, abierto, desactivado }: { registro: string; version: number; etiqueta?: string; alTocar?: () => void; abierto?: boolean; desactivado?: boolean }) {
  const [intento, setIntento] = useState(0);
  const [estado, setEstado] = useState<"espera" | "lista" | "rota">("espera");
  useEffect(() => {
    setIntento(0);
    setEstado("espera");
  }, [registro, version]);
  useEffect(() => {
    if (estado !== "rota" || intento >= 6) return;
    const t = window.setTimeout(() => {
      setIntento((n) => n + 1);
      setEstado("espera");
    }, 4000);
    return () => window.clearTimeout(t);
  }, [estado, intento]);
  const img = <img className="miniatura" src={`/api/imagen/${registro}/imagen?v=${version}&n=${intento}`} alt="" width={40} height={40} decoding="async" onLoad={() => setEstado("lista")} onError={() => setEstado("rota")} />;
  const visible = estado === "lista";
  if (!alTocar) return <span className={visible ? "miniatura-caja" : "miniatura-caja oculta"}>{img}</span>;
  return (
    <button type="button" className={visible ? "super-foto" : "super-foto oculta"} aria-label={etiqueta} aria-expanded={abierto} disabled={desactivado} tabIndex={visible ? 0 : -1} aria-hidden={!visible} onClick={alTocar}>
      {img}
    </button>
  );
}
