import { useState } from "react";
import { ErrorDeAccion, accion, useAccion } from "../lib/api.ts";
import { useAviso } from "../ui/Aviso.tsx";
import { Campo } from "../ui/Campo.tsx";
import { Confirmar } from "../ui/Dialogo.tsx";
import { Cargable, Vacio } from "../ui/Estados.tsx";
import "./paginas.css";

interface Solicitud {
  id: string;
  nombre: string;
  correo: string;
  mensaje: string | null;
  creada: string;
  respondida: string | null;
  entro: boolean;
}
const fecha = (iso: string) => new Date(iso).toLocaleDateString("es-MX", { day: "numeric", month: "short" });

/** Quién pidió una cuenta desde la página pública. Nodo no manda correos: el enlace se abre en el correo de quien administra. */
export function SolicitudesDeAcceso() {
  const lista = useAccion<{ solicitudes: Solicitud[] }>("nucleo.listar_solicitudes_de_acceso");
  const avisar = useAviso();
  const [ocupado, setOcupado] = useState(false);
  const [quitando, setQuitando] = useState<Solicitud | null>(null);
  const [nuevo, setNuevo] = useState<{ id: string; correo: string; url: string; escribir: string } | null>(null);

  async function hacer(f: () => Promise<void>) {
    setOcupado(true);
    try {
      await f();
    } catch (err) {
      avisar(err instanceof ErrorDeAccion ? err.message : "No se pudo. Inténtalo otra vez.");
    }
    lista.recargar();
    setOcupado(false);
  }
  const aceptar = (s: Solicitud) =>
    hacer(async () => {
      const r = await accion<{ codigo: string; nombre: string; correo: string }>("nucleo.aceptar_solicitud_de_acceso", { id: s.id });
      const url = `${location.origin}/registro?codigo=${encodeURIComponent(r.codigo)}`;
      const cuerpo = `Hola, ${r.nombre}:\n\nYa puedes crear tu cuenta en Nodo con este enlace. Sirve una sola vez y vale 7 días:\n\n${url}`;
      setNuevo({ id: s.id, correo: r.correo, url, escribir: `mailto:${encodeURIComponent(r.correo)}?subject=${encodeURIComponent("Tu acceso a Nodo")}&body=${encodeURIComponent(cuerpo)}` });
    });
  const quitar = (s: Solicitud) => {
    setQuitando(null);
    void hacer(async () => {
      await accion("nucleo.quitar_solicitud_de_acceso", { id: s.id });
      if (nuevo?.id === s.id) setNuevo(null);
      avisar("Solicitud borrada");
    });
  };
  async function copiar(texto: string) {
    try {
      await navigator.clipboard.writeText(texto);
      avisar("Enlace copiado");
    } catch {
      avisar("No se pudo copiar: selecciónalo y cópialo a mano");
    }
  }

  return (
    <section className="hoja" aria-label="Solicitudes de acceso">
      <h2>Solicitudes de acceso</h2>
      <Cargable lectura={lista} que="las solicitudes">
        {({ solicitudes }) =>
          solicitudes.length === 0 ? (
            <Vacio titulo="Nadie ha pedido acceso" />
          ) : (
            <ul className="filas">
              {solicitudes.map((s) => (
                <li key={s.id} className="fila fila-miembro">
                  <div className="crece">
                    <div>{s.nombre}</div>
                    <div className="gris detalle">
                      {s.correo} · {fecha(s.creada)} · {s.entro ? "Ya creó su cuenta" : s.respondida ? "Con acceso, aún sin cuenta" : "Sin responder"}
                    </div>
                    {s.mensaje && <p>{s.mensaje}</p>}
                    {nuevo?.id === s.id && (
                      <div className="enlace-nuevo">
                        <Campo etiqueta="Enlace para crear su cuenta" readOnly value={nuevo.url} onFocus={(e) => e.currentTarget.select()} ayuda="Sirve una vez y vale 7 días. No se volverá a mostrar." />
                        <div className="acciones">
                          <a className="boton pri enlace-boton" href={nuevo.escribir}>
                            Escribirle
                          </a>
                          <button type="button" className="boton" onClick={() => void copiar(nuevo.url)}>
                            Copiar enlace
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                  <div className="acciones">
                    {!s.entro && nuevo?.id !== s.id && (
                      <button type="button" className={s.respondida ? "boton" : "boton pri"} disabled={ocupado} onClick={() => void aceptar(s)}>
                        {s.respondida ? "Dar otro enlace" : "Dar acceso"}
                      </button>
                    )}
                    <button type="button" className="boton" disabled={ocupado} onClick={() => setQuitando(s)}>
                      Quitar
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )
        }
      </Cargable>
      <Confirmar
        abierto={!!quitando}
        titulo="Quitar solicitud"
        texto="Se borran su nombre, su correo y su mensaje. Si ya le diste un enlace, sigue valiendo hasta que venza."
        accion="Quitar"
        ocupado={ocupado}
        onCerrar={() => setQuitando(null)}
        onConfirmar={() => quitando && quitar(quitando)}
      />
    </section>
  );
}
