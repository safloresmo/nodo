import { useEffect, useState } from "react";
import "./avatar.css";

export function Avatar({ usuario, nombre, tamano = "medio", decorativo = true, version = 0 }: { usuario: string; nombre: string; tamano?: "chico" | "medio" | "grande"; decorativo?: boolean; version?: number }) {
  const [falla, setFalla] = useState(false);
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    const cambio = (event: Event) => { if ((event as CustomEvent<string>).detail === usuario) { setFalla(false); setRevision(n => n + 1); } };
    window.addEventListener("foto-perfil-cambio", cambio);
    return () => window.removeEventListener("foto-perfil-cambio", cambio);
  }, [usuario]);
  const inicial = nombre.match(/[\p{L}\p{N}]/u)?.[0]?.toLocaleUpperCase() ?? "?";
  return <span className={`avatar avatar-${tamano}`} role={decorativo ? undefined : "img"} aria-label={decorativo ? undefined : `Foto de ${nombre}`} aria-hidden={decorativo || undefined}>
    <span aria-hidden="true">{inicial}</span>{!falla && <img src={`/api/perfil/${usuario}/foto?v=${version + revision}`} alt="" width="40" height="40" onError={() => setFalla(true)} />}
  </span>;
}
