import { useEffect, useState } from "react";
import { ErrorDeAccion, accion, useAccion } from "../lib/api.ts";
import { useAviso } from "../ui/Aviso.tsx";
import { Cargable } from "../ui/Estados.tsx";
import { fechaHora, textoDeError } from "./mensajes.ts";
import { useReautenticacion } from "./reautenticar.tsx";

interface Exportacion {
  exportacion: string;
  estado: "pendiente" | "lista" | "bajada" | "fallida" | "caducada";
  pedida: string;
  lista_el: string | null;
  caduca: string | null;
  bytes: number | null;
  sha256: string | null;
  error: string | null;
}

const tamano = (b: number | null) => (b === null ? "" : b < 1024 * 1024 ? `${Math.max(1, Math.round(b / 1024))} KB` : `${(b / 1024 / 1024).toFixed(1)} MB`);

function estadoDe(e: Exportacion): string {
  if (e.estado === "pendiente") return "Preparándose. Puedes seguir usando Nodo; aquí aparecerá cuando esté lista.";
  if (e.estado === "lista") return `Lista · ${tamano(e.bytes)}${e.caduca ? ` · caduca ${fechaHora(e.caduca)}` : ""}`;
  if (e.estado === "bajada") return "Ya la descargaste. Es de un solo uso: pide otra si la necesitas.";
  if (e.estado === "caducada") return "Caducó. Pide otra si la necesitas.";
  return `No se pudo preparar${e.error ? `: ${e.error}` : ""}. Inténtalo más tarde.`;
}

/** El navegador baja el archivo directo a disco por un formulario en un marco oculto: nada pasa por la memoria de la página. */
function bajarDirecto(url: string) {
  const marco = Object.assign(document.createElement("iframe"), { name: `descarga-${Date.now()}`, hidden: true });
  const form = Object.assign(document.createElement("form"), { method: "POST", action: url, target: marco.name });
  document.body.append(marco, form);
  form.submit();
  setTimeout(() => (marco.remove(), form.remove()), 60_000);
}

export function Exportar() {
  const lectura = useAccion<{ exportaciones: Exportacion[] }>("nucleo.ver_mis_exportaciones", {});
  const avisar = useAviso();
  const { asegurar, dialogo } = useReautenticacion();
  const [error, setError] = useState<string | null>(null);
  const [ocupada, setOcupada] = useState<string | null>(null);
  const hayPendiente = lectura.datos?.exportaciones.some((e) => e.estado === "pendiente") ?? false;

  // mientras se prepara, se vuelve a preguntar sin tapar la pantalla
  const { recargar } = lectura;
  useEffect(() => {
    if (!hayPendiente) return;
    const reloj = setInterval(recargar, 3000);
    return () => clearInterval(reloj);
  }, [hayPendiente, recargar]);

  async function pedir() {
    setOcupada("pedir");
    setError(null);
    try {
      await accion("nucleo.exportar_mis_datos", {});
      avisar("Se está preparando tu exportación");
    } catch (e) {
      setError(textoDeError(e, "No se pudo pedir la exportación."));
    }
    recargar();
    setOcupada(null);
  }

  async function bajar(e: Exportacion) {
    setOcupada(e.exportacion);
    setError(null);
    try {
      const url = `/api/v1/exportaciones/${e.exportacion}/descargar`;
      await asegurar(async () => {
        // el sondeo comprueba la sesión sin gastar la descarga; si hace falta, se pide la contraseña antes
        let res: Response;
        try {
          res = await fetch(url, { method: "POST", credentials: "same-origin", headers: { "x-nodo-sondeo": "1" } });
        } catch {
          throw new ErrorDeAccion("no_disponible", "No hay conexión con Nodo. Revisa tu red e inténtalo otra vez.");
        }
        if (!res.ok) {
          const c = await res.json().catch(() => null);
          throw new ErrorDeAccion(c?.error ?? "no_disponible", c?.mensaje ?? "No se pudo bajar el archivo.", c?.detalle);
        }
      });
      bajarDirecto(url);
      avisar("Descarga iniciada");
      setTimeout(recargar, 3000); // el servidor la marca como bajada al empezar
    } catch (x) {
      setError(x instanceof ErrorDeAccion && x.codigo === "no_existe" ? "Esa exportación ya se bajó o caducó. Pide otra." : textoDeError(x, "No se pudo bajar el archivo."));
    }
    recargar();
    setOcupada(null);
  }

  return (
    <section className="hoja" aria-labelledby="t-exportar">
      <h2 id="t-exportar">Exportar mis datos</h2>
      <p className="gris">
        Un archivo .zip con todo lo tuyo: áreas, registros, notas y ajustes, en formatos que se abren sin Nodo. Tus llaves van solo como referencia, nunca sus secretos.
      </p>
      <p className="gris">Se prepara solo, se baja una vez y caduca a las 24 horas. Hasta 3 por día.</p>
      <Cargable lectura={lectura} que="tus exportaciones">
        {({ exportaciones }) =>
          exportaciones.length === 0 ? (
            <p className="estado">Todavía no has pedido ninguna exportación.</p>
          ) : (
            <ul className="filas" aria-live="polite">
              {exportaciones.slice(0, 5).map((e) => (
                <li key={e.exportacion} className="fila fila-exportacion">
                  <div className="crece">
                    <strong>Pedida el {fechaHora(e.pedida)}</strong>
                    <div className="detalle gris">{estadoDe(e)}</div>
                    {e.estado === "lista" && e.sha256 && <div className="detalle gris huella">SHA-256: {e.sha256}</div>}
                  </div>
                  {e.estado === "lista" && (
                    <button type="button" className="boton pri" disabled={ocupada !== null} onClick={() => bajar(e)}>
                      Descargar
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )
        }
      </Cargable>
      {error && (
        <p className="error-formulario" role="alert">
          {error}
        </p>
      )}
      <div className="pie-hoja">
        <button type="button" className="boton pri" disabled={ocupada !== null || hayPendiente} onClick={pedir}>
          {hayPendiente ? "Preparando…" : "Pedir exportación"}
        </button>
      </div>
      {dialogo}
    </section>
  );
}
