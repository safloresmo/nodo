import { cifraTexto, esFecha, fechaCorta, monedaTexto, numero, pesos } from "../lib/formato.ts";
import { taparImportes } from "../lib/oculto.ts";
import { Mascara } from "../lib/Mascara.tsx";
import { FotoDeRegistro } from "../ui/FotoDeRegistro.tsx";

/** De dónde sale la foto de un campo «imagen»: la sirve Nodo por registro y campo, nunca su dirección de origen. */
export interface FotoDe {
  registro: string;
  campo: string;
  version: number | string;
  alt?: string;
}

/** Un valor de un campo, con el formato de su tipo. Lo que falta se dice: «Sin registrar». */
export function Valor({ tipo, valor, moneda, foto }: { tipo: string; valor: unknown; moneda?: unknown; foto?: FotoDe }) {
  if (valor === null || valor === undefined || valor === "") return <span className="sin-registrar">Sin registrar</span>;
  if (tipo === "dinero" && typeof valor === "number") return <Mascara className="dinero" texto={typeof moneda === "string" && moneda !== "MXN" ? monedaTexto(valor, moneda) : pesos(valor)} />;
  if (tipo === "medida" && typeof valor === "number") return <Mascara texto={cifraTexto(valor, "medida")} />;
  if (tipo === "fecha" && esFecha(valor)) return <time dateTime={valor}>{fechaCorta(valor)}</time>;
  if (tipo === "booleano") return <>{valor ? "Sí" : "No"}</>;
  // una foto se ve como foto, en miniatura cuadrada; la dirección no se muestra
  if (tipo === "imagen" && foto) {
    return (
      <span className="foto-mini">
        <FotoDeRegistro registro={foto.registro} campo={foto.campo} alt={foto.alt ?? "Foto"} version={foto.version} puedeReintentar={false} proporcion="1 / 1" />
      </span>
    );
  }
  // solo https: aunque el servidor ya lo exige al escribir, un valor viejo o importado no debe llegar a un href con otro esquema
  if ((tipo === "enlace" || tipo === "imagen") && typeof valor === "string" && /^https:\/\//i.test(valor)) {
    return (
      <a className="enlace-celda" href={valor} target="_blank" rel="noopener noreferrer">
        {valor.replace(/^https:\/\//, "")}
      </a>
    );
  }
  if (Array.isArray(valor)) return <>{taparImportes(valor.join(", "))}</>;
  if (typeof valor === "number") return <span>{numero(valor)}</span>;
  return <>{taparImportes(String(valor))}</>;
}
