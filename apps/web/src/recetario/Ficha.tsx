import { esEnlaceHttps, ingredienteTexto } from "@nodo/core";
import { type FormEvent, useState } from "react";
import { Link, useLocation } from "wouter";
import { ErrorDeAccion, accion, useAccion } from "../lib/api.ts";
import { useAviso } from "../ui/Aviso.tsx";
import { Campo, Selector } from "../ui/Campo.tsx";
import { Confirmar, Dialogo } from "../ui/Dialogo.tsx";
import { Cargando, ErrorCarga } from "../ui/Estados.tsx";
import { DIFICULTADES, MOTIVOS, TIPOS, escalar, etiquetaDe, minutosTexto, rutas, viaje } from "./datos.ts";
import { PonerEnMenu } from "../casa/Menu.tsx";
import { AlSuper } from "./AlSuper.tsx";
import { Cocinar } from "./Cocinar.tsx";
import { FotoDeReceta } from "./Tarjeta.tsx";
import type { Receta } from "./tipos.ts";

/** Una receta completa: porciones que escalan en pantalla, ingredientes para llevar al súper, pasos y lo que se hace con ella. */
export function Ficha({ area, id, cocinando }: { area: string; id: string; cocinando: boolean }) {
  const [, irA] = useLocation();
  const rt = rutas(area);
  const volver = () => (viaje.adentro ? ((viaje.adentro = false), history.back()) : irA(rt.recetas));
  const lectura = useAccion<Receta>("recetario.ver_receta", { receta: id });
  const avisar = useAviso();
  const [porciones, setPorciones] = useState<number | null>(null);
  const [marcados, setMarcados] = useState<Set<number>>(new Set());
  const [dlg, setDlg] = useState<"reportar" | "archivar" | null>(null);
  const [motivo, setMotivo] = useState("spam");
  const [detalle, setDetalle] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);

  if (lectura.error) return <ErrorCarga que="la receta" error={lectura.error} reintentar={lectura.recargar} />;
  const r = lectura.datos;
  if (!r) return <Cargando que="la receta" />;
  const original = r.porciones_originales;
  const ahora = porciones ?? original;

  async function hacer(f: () => Promise<string | void>, alTerminar?: () => void) {
    setOcupado(true);
    setError(null);
    try {
      const m = await f();
      if (m) avisar(m);
      alTerminar?.();
    } catch (e) {
      const m = e instanceof ErrorDeAccion ? e.message : "No se pudo. Inténtalo otra vez.";
      if (dlg) setError(m);
      else avisar(m);
    }
    setOcupado(false);
  }
  const guardar = () =>
    hacer(async () => {
      await accion("recetario.guardar_receta", { receta: id, guardada: !r.guardada });
      lectura.recargar();
    });
  const restaurar = () =>
    hacer(async () => {
      await accion("recetario.restaurar_receta", { receta: id });
      lectura.recargar();
      return `«${r.nombre}» vuelve a verla todo el Recetario.`;
    });
  const archivar = () =>
    hacer(
      async () => {
        await accion("recetario.archivar_receta", { receta: id });
        return `Se archivó «${r.nombre}». Ya no la ve nadie más.`;
      },
      () => (setDlg(null), volver()),
    );
  const reportar = (ev: FormEvent) => {
    ev.preventDefault();
    void hacer(
      async () => {
        await accion("recetario.reportar_receta", { receta: id, motivo, ...(detalle.trim() ? { detalle: detalle.trim() } : {}) });
        return "Gracias: quien administra Nodo revisará la receta.";
      },
      () => (setDlg(null), setDetalle("")),
    );
  };
  const abrir = (que: "reportar" | "archivar") => (setError(null), setDlg(que));

  const datos = [r.minutos_total > 0 ? minutosTexto(r.minutos_total) : null, etiquetaDe(DIFICULTADES, r.dificultad), etiquetaDe(TIPOS, r.tipo_comida), r.cocina].filter(Boolean).join(" · ");
  const cierra = (e: React.MouseEvent) => ((e.currentTarget.closest("details") as HTMLDetailsElement).open = false);
  const lineas = r.ingredientes.map((i) => ingredienteTexto({ ...i, cantidad: i.cantidad == null ? null : escalar(i.cantidad, i.unidad, original, ahora) }));

  return (
    <article className="rec-ficha">
      <div className="rec-ficha-barra">
        <button type="button" className="boton" onClick={volver}>
          Volver a las recetas
        </button>
        <details className="menu-area rec-ajustes">
          <summary className="boton" aria-label="Más acciones de la receta">
            ⋯
          </summary>
          <div className="menu-area-lista">
            {r.mia ? (
              <>
                <Link href={rt.editar(id)}>Editar</Link>
                {r.archivada ? (
                  <button type="button" onClick={(e) => (cierra(e), void restaurar())}>
                    Restaurar
                  </button>
                ) : (
                  <button type="button" onClick={(e) => (cierra(e), abrir("archivar"))}>
                    Archivar
                  </button>
                )}
              </>
            ) : (
              <button type="button" onClick={(e) => (cierra(e), abrir("reportar"))}>
                Reportar
              </button>
            )}
          </div>
        </details>
      </div>
      <FotoDeReceta r={r} grande />
      <h2>{r.nombre}</h2>
      <p className="gris rec-autor">{r.fuente_nombre ? (r.mia ? "La subiste tú" : `La subió ${r.autor ?? "alguien"}`) : r.mia ? "Receta tuya" : `De ${r.autor ?? "alguien"}`}</p>
      {r.fuente_nombre && (
        <p className="rec-fuente">
          Fuente:{" "}
          {r.fuente_url && esEnlaceHttps(r.fuente_url) ? (
            <a href={r.fuente_url} target="_blank" rel="noreferrer noopener">
              {r.fuente_nombre}
              <span className="solo-lectores"> (abre otra pestaña)</span>
            </a>
          ) : (
            r.fuente_nombre
          )}
          {r.fuente_licencia && ` · ${r.fuente_licencia}`}
        </p>
      )}
      {r.archivada && <p className="rec-archivada">Archivada: nadie más la ve. Puedes restaurarla desde ⋯.</p>}
      <p className="rec-linea">{datos}</p>
      {r.etiquetas.length > 0 && (
        <ul className="rec-fichas" aria-label="Etiquetas">
          {r.etiquetas.map((e) => (
            <li key={e}>
              <span>{e}</span>
            </li>
          ))}
        </ul>
      )}
      <div className="rec-acciones">
        <Link href={rt.cocinar(id)} className="boton pri enlace-boton" onClick={() => (viaje.cocina = true)}>
          Cocinar
        </Link>
        <button type="button" className="boton" aria-pressed={r.guardada} disabled={ocupado} onClick={() => void guardar()}>
          {r.guardada ? "Guardada" : "Guardar"}
        </button>
        <AlSuper receta={id} porciones={ahora} renglones={r.ingredientes.map((i, n) => ({ nombre: i.nombre, frase: lineas[n]! }))} />
        <PonerEnMenu receta={id} nombre={r.nombre} porciones={ahora} tipoComida={r.tipo_comida} />
      </div>

      <section aria-labelledby="rec-ing">
        <div className="rec-porciones">
          <h3 id="rec-ing">Ingredientes</h3>
          <div role="group" aria-label="Porciones">
            <button type="button" className="boton" aria-label="Una porción menos" disabled={ahora <= 1} onClick={() => setPorciones(ahora - 1)}>
              −
            </button>
            <output aria-live="polite">
              {ahora} {ahora === 1 ? "porción" : "porciones"}
            </output>
            <button type="button" className="boton" aria-label="Una porción más" disabled={ahora >= 100} onClick={() => setPorciones(ahora + 1)}>
              +
            </button>
          </div>
        </div>
        <ul className="rec-ingredientes-lista">
          {r.ingredientes.map((i, n) => (
            <li key={`${n}-${i.nombre}`}>
              <label>
                <input
                  type="checkbox"
                  checked={marcados.has(n)}
                  onChange={(e) =>
                    setMarcados((m) => {
                      const s = new Set(m);
                      e.target.checked ? s.add(n) : s.delete(n);
                      return s;
                    })
                  }
                />
                <span>{lineas[n]}</span>
              </label>
            </li>
          ))}
        </ul>
        <p className="gris rec-ayuda">Las casillas son para ir tachando mientras cocinas.</p>
      </section>

      <section aria-labelledby="rec-pasos">
        <h3 id="rec-pasos">Preparación</h3>
        <ol className="rec-pasos">
          {r.pasos.map((p, n) => (
            <li key={`${n}-${p.slice(0, 12)}`}>{p}</li>
          ))}
        </ol>
      </section>

      {cocinando && <Cocinar nombre={r.nombre} pasos={r.pasos} ingredientes={lineas} cerrar={() => (viaje.cocina ? ((viaje.cocina = false), history.back()) : irA(rt.ficha(id), { replace: true }))} />}
      <Confirmar abierto={dlg === "archivar"} titulo="¿Archivar esta receta?" texto={`«${r.nombre}» deja de verla el resto de las personas. Nada se borra y puedes restaurarla.`} accion="Archivar receta" ocupado={ocupado} onCerrar={() => setDlg(null)} onConfirmar={() => void archivar()} />
      <Dialogo abierto={dlg === "reportar"} onCerrar={() => setDlg(null)} titulo="Reportar esta receta">
        <form onSubmit={reportar} noValidate>
          <Selector etiqueta="Motivo" value={motivo} onChange={(e) => setMotivo(e.target.value)}>
            {MOTIVOS.map(([k, t]) => (
              <option key={k} value={k}>
                {t}
              </option>
            ))}
          </Selector>
          <Campo etiqueta="Más detalle (opcional)" value={detalle} onChange={(e) => setDetalle(e.target.value)} maxLength={500} />
          {error && (
            <p className="error-formulario" role="alert">
              {error}
            </p>
          )}
          <div className="acciones">
            <button type="button" className="boton" onClick={() => setDlg(null)}>
              Cancelar
            </button>
            <button type="submit" className="boton pri" disabled={ocupado}>
              Enviar reporte
            </button>
          </div>
        </form>
      </Dialogo>
    </article>
  );
}
