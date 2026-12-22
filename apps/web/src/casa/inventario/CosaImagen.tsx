import { useState } from "react";
import { urlDeFoto } from "./datos.ts";
import { cosaSvg } from "./dibujos.ts";

/** Una foto o, sin ella, el dibujo del tipo: mismo recorte y mismo fondo para las dos. */
export function CosaImagen({ id, dibujo, conFoto, nombre, clase = "" }: { id: string; dibujo: string; conFoto: boolean; nombre: string; clase?: string }) {
  const [fallo, setFallo] = useState(false);
  const foto = conFoto && !fallo;
  return (
    <div className={`cosa-foto${foto ? "" : " dib"} ${clase}`.trim()}>
      {foto ? <img src={urlDeFoto(id)} alt={`Foto: ${nombre}`} loading="lazy" onError={() => setFallo(true)} /> : <span className="dibujo-cosa" role="img" aria-label={`Dibujo: ${nombre}`} dangerouslySetInnerHTML={{ __html: cosaSvg(dibujo) }} />}
    </div>
  );
}

