import { LogoDeMarca } from "../LogoDeMarca.tsx";
import { Objeto } from "./Objeto.tsx";
import { type NombreDeObjeto, objetoDeMovimiento } from "./nombres.ts";

/** Lo que va al inicio de una fila: el logotipo de la marca si lo hay; si no, un objeto dibujado (nunca una inicial en un cuadro). */
export function MarcaDeFila({ clave, nombre, que }: { clave: string | null | undefined; nombre: string; que?: NombreDeObjeto }) {
  return clave ? <LogoDeMarca clave={clave} nombre={nombre} tamano="grande" /> : <Objeto que={que ?? objetoDeMovimiento(null, nombre)} />;
}
