import { pesosCortos } from "@nodo/core";
import { useState } from "react";
import { Link } from "wouter";
import { taparImportes } from "../lib/oculto.ts";
import { useOculto } from "../lib/useOculto.ts";
import { DIFICULTADES, etiquetaDe, minutosTexto, viaje } from "./datos.ts";
import type { Resumen } from "./tipos.ts";

/** La foto de una receta, siempre del propio servidor; sin foto, o si no carga, un fondo con el nombre: nunca un hueco ni un icono roto. */
export function FotoDeReceta({ r, grande, alRomper }: { r: Pick<Resumen, "id" | "nombre" | "con_foto" | "version">; grande?: boolean; alRomper?: () => void }) {
  const [rota, setRota] = useState(false);
  const hay = r.con_foto && !rota;
  return (
    <div className={`rec-foto${grande ? " grande" : ""}${hay ? "" : " sin-foto"}`}>
      {hay ? (
        <img
          src={`/api/receta/${r.id}/foto?v=${r.version}`}
          alt={grande ? `Foto de ${r.nombre}` : ""}
          loading="lazy"
          onError={() => (setRota(true), alRomper?.())}
        />
      ) : (
        <span>{r.nombre}</span>
      )}
    </div>
  );
}

/** Una receta en la lista: abre su ficha y se guarda con un toque, sin abrirla. Sin foto, el nombre va en el fondo y no se repite abajo. */
/** «$25 por porción», «$25 por porción, faltan 2 precios» o «Sin precios todavía»; sin el dato (otras listas), nada. */
export function textoDeCosto(c: Resumen["costo"]): string | null {
  if (!c) return null;
  if (c.por_porcion_centavos === null) return "Sin precios todavía";
  const base = `${c.completo ? "" : "Al menos "}${pesosCortos(c.por_porcion_centavos)} por porción`;
  return c.completo ? base : `${base}, ${c.faltan === 1 ? "falta 1 precio" : `faltan ${c.faltan} precios`}`;
}

export function Tarjeta({ r, href, ocupada, alGuardar }: { r: Resumen; href: string; ocupada: boolean; alGuardar: (() => void) | null }) {
  const [rota, setRota] = useState(false);
  const foto = r.con_foto && !rota;
  useOculto();
  const costo = textoDeCosto(r.costo);
  return (
    <li className="rec-item">
      <Link href={href} className="rec-tarjeta" onClick={() => (viaje.adentro = true)}>
        <FotoDeReceta r={r} alRomper={() => setRota(true)} />
        <span className="rec-tarjeta-texto">
          {foto && <strong>{r.nombre}</strong>}
          <small>
            {r.minutos_total > 0 && `${minutosTexto(r.minutos_total)} · `}
            {etiquetaDe(DIFICULTADES, r.dificultad)}
          </small>
          {costo && <small className="rec-costo-nota">{taparImportes(costo)}</small>}
          {r.extra?.map((t) => (
            <small key={t} className="rec-casa-nota">
              {t}
            </small>
          ))}
        </span>
      </Link>
      {alGuardar && <button type="button" className="rec-guardar" aria-pressed={r.guardada} disabled={ocupada} aria-label={r.guardada ? `Quitar «${r.nombre}» de guardadas` : `Guardar «${r.nombre}»`} onClick={alGuardar}>
        {r.guardada ? "Guardada" : "Guardar"}
      </button>}
    </li>
  );
}
