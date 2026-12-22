import { type FormEvent, useState } from "react";
import type { PasoDeLista } from "@nodo/core";
import { useOculto } from "../lib/useOculto.ts";

/** La lista de lo que hace falta para renovar: cada paso se marca con un toque, y se pueden añadir los propios. */
export function ListaDeRenovar({ lista, editable, completa = true, ocupado, alCambiar }: { lista: PasoDeLista[]; editable: boolean; /** Con «completa» también se pueden quitar pasos y añadir otros; sin ella solo se marcan. */ completa?: boolean; ocupado: boolean; alCambiar: (nueva: PasoDeLista[]) => void }) {
  const [texto, setTexto] = useState("");
  const oculto = useOculto();
  const marcar = (id: string) => alCambiar(lista.map((p) => (p.id === id ? { ...p, hecho: !p.hecho } : p)));
  const quitar = (id: string) => alCambiar(lista.filter((p) => p.id !== id));
  function anadir(e: FormEvent) {
    e.preventDefault();
    const t = texto.trim();
    if (!t) return;
    alCambiar([...lista, { id: "", texto: t, detalle: null, hecho: false }]);
    setTexto("");
  }
  return (
    <>
      {lista.length === 0 ? (
        <p className="gris">No hay pasos todavía. Añade lo que necesitas llevar o hacer.</p>
      ) : (
        <ul className="cosas">
          {lista.map((p) => (
            <li key={p.id} className="cosa-fila">
              <button type="button" className="cosa" aria-pressed={p.hecho} disabled={!editable || ocupado} onClick={() => marcar(p.id)}>
                <span>
                  {p.texto}
                  {p.detalle && <small>{p.detalle}</small>}
                </span>
                <i className="sal-tilde" aria-hidden="true" />
              </button>
              {editable && completa && (
                <button type="button" className="boton texto quitar-paso" disabled={ocupado} aria-label={`Quitar «${oculto ? "paso" : p.texto}» de la lista`} onClick={() => quitar(p.id)}>
                  Quitar
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {editable && completa && (
        <form className="anadir-linea" onSubmit={anadir}>
          <input aria-label="Añadir a la lista" placeholder="Añadir algo a la lista" maxLength={80} value={texto} onChange={(e) => setTexto(e.target.value)} />
          <button type="submit" className="boton" disabled={ocupado || !texto.trim() || lista.length >= 12}>
            Añadir
          </button>
        </form>
      )}
    </>
  );
}
