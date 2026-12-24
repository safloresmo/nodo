import { useState } from "react";
import { Copiable } from "../integraciones/Copiable.tsx";
import { ErrorDeAccion, accion, useAccion } from "../lib/api.ts";
import { Confirmar, Dialogo } from "../ui/Dialogo.tsx";
import { Cargable } from "../ui/Estados.tsx";
import "./extensiones.css";

interface Vista {
  colecciones: { nombre: string; campos: { etiqueta: string }[] }[];
  tableros: { nombre: string; bloques: unknown[] }[];
  avisos: string[];
}
interface Compartida {
  enlace: string;
  titulo: string;
  area: string | null;
  colecciones: number;
  tableros: number;
  creado: string;
  aperturas: number;
  instalaciones: number;
  reportes: { motivo: string; detalle: string | null; cuando: string }[];
}

const MOTIVO: Record<string, string> = { spam: "spam", ofensivo: "ofensiva", datos_personales: "datos personales", otro: "otro motivo" };
const fecha = (iso: string) => new Date(iso).toLocaleDateString("es-MX", { day: "numeric", month: "short", year: "numeric" });

/** «Compartir esta área como plantilla»: ve primero lo que saldría (solo estructura), crea el enlace y lo muestra una vez. */
function Compartir({ areaId, abierto, onCerrar, alCrear }: { areaId: string; abierto: boolean; onCerrar: () => void; alCrear: (e: { titulo: string; url: string }) => void }) {
  const previa = useAccion<{ vista: Vista }>(abierto && areaId ? "nucleo.compartir_area_como_plantilla" : null, { area: areaId, motivo: "vista previa para compartir", prueba: true });
  const [ocupado, setOcupado] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function crear() {
    setOcupado(true);
    setError(null);
    try {
      const r = await accion<{ titulo: string; direccion: string }>("nucleo.compartir_area_como_plantilla", { area: areaId, motivo: "plantilla compartida desde Extensiones" });
      alCrear({ titulo: r.titulo, url: location.origin + r.direccion });
    } catch (e) {
      setError(e instanceof ErrorDeAccion ? e.message : "No se pudo crear el enlace.");
    }
    setOcupado(false);
  }

  return (
    <Dialogo abierto={abierto} onCerrar={onCerrar} titulo="Compartir esta área como plantilla" clase="ficha-ancha">
      <p>Quien abra el enlace verá esto y podrá instalarlo en su Nodo. Es una copia de hoy: solo la estructura, sin registros, notas ni personas.</p>
      <Cargable lectura={previa} que="la vista previa">
        {({ vista }) => (
          <section className="vista-previa" aria-label="Lo que se compartiría">
            <h3>Colecciones</h3>
            <ul>
              {vista.colecciones.map((c, i) => (
                <li key={i}>
                  <strong>{c.nombre}</strong>
                  <small>{c.campos.map((f) => f.etiqueta).join(", ")}</small>
                </li>
              ))}
            </ul>
            {vista.tableros.length > 0 && (
              <>
                <h3>Tableros</h3>
                <ul>
                  {vista.tableros.map((t, i) => (
                    <li key={i}>
                      <strong>{t.nombre}</strong>
                    </li>
                  ))}
                </ul>
              </>
            )}
            {vista.avisos.length > 0 && (
              <>
                <h3>Lo que se dejó fuera</h3>
                <ul>
                  {vista.avisos.map((a, i) => (
                    <li key={i}>{a}</li>
                  ))}
                </ul>
              </>
            )}
          </section>
        )}
      </Cargable>
      {error && (
        <p className="error-formulario" role="alert">
          {error}
        </p>
      )}
      <div className="acciones">
        <button type="button" className="boton" onClick={onCerrar}>
          Cancelar
        </button>
        <button type="button" className="boton pri" disabled={ocupado || !previa.datos} onClick={() => void crear()}>
          Crear enlace
        </button>
      </div>
    </Dialogo>
  );
}

export function PlantillasCompartidas({ areaId }: { areaId: string }) {
  const lista = useAccion<{ plantillas: Compartida[] }>("nucleo.listar_plantillas_compartidas");
  const [abierto, setAbierto] = useState(false);
  const [nuevo, setNuevo] = useState<{ titulo: string; url: string } | null>(null);
  const [quitando, setQuitando] = useState<Compartida | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function quitar(c: Compartida) {
    setQuitando(null);
    setOcupado(true);
    setError(null);
    try {
      await accion("nucleo.dejar_de_compartir_plantilla", { enlace: c.enlace });
      lista.recargar();
    } catch (e) {
      setError(e instanceof ErrorDeAccion ? e.message : "No se pudo dejar de compartir.");
    }
    setOcupado(false);
  }

  return (
    <div className="compartidas">
      <div className="acciones">
        <button type="button" className="boton" onClick={() => setAbierto(true)} disabled={!areaId}>
          Compartir con un enlace
        </button>
      </div>
      {nuevo && (
        <div className="enlace-nuevo" role="status">
          <Copiable etiqueta={`Enlace «${nuevo.titulo}»`} texto={nuevo.url} listo="Enlace copiado" />
          <p className="gris">Cópialo ahora: no se volverá a mostrar. Si se pierde, deja de compartirla y crea otro.</p>
          <div className="acciones">
            <button type="button" className="boton" onClick={() => setNuevo(null)}>
              Ya lo guardé
            </button>
          </div>
        </div>
      )}
      {error && (
        <p className="error-formulario" role="alert">
          {error}
        </p>
      )}
      <Cargable lectura={lista} que="las plantillas compartidas">
        {({ plantillas }) =>
          plantillas.length === 0 ? (
            <p className="gris">Aún no compartes ninguna.</p>
          ) : (
            <ul className="filas">
              {plantillas.map((c) => (
                <li key={c.enlace} className="fila">
                  <div className="crece">
                    <strong>{c.titulo}</strong>
                    <div className="gris detalle">
                      {c.colecciones} {c.colecciones === 1 ? "colección" : "colecciones"} · {c.tableros} {c.tableros === 1 ? "tablero" : "tableros"} · creada el {fecha(c.creado)}
                    </div>
                    <div className="gris detalle">
                      {c.aperturas} {c.aperturas === 1 ? "apertura" : "aperturas"} · {c.instalaciones} {c.instalaciones === 1 ? "instalación" : "instalaciones"}
                    </div>
                    {c.reportes.length > 0 && (
                      <ul className="reportes">
                        {c.reportes.map((r, i) => (
                          <li key={i}>
                            Reporte del {fecha(r.cuando)}: {MOTIVO[r.motivo] ?? r.motivo}
                            {r.detalle ? ` · ${r.detalle}` : ""}
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                  <div className="acciones-fila">
                    <button type="button" className="boton" disabled={ocupado} onClick={() => setQuitando(c)} aria-label={`Dejar de compartir «${c.titulo}»`}>
                      Dejar de compartir
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )
        }
      </Cargable>
      <Compartir
        areaId={areaId}
        abierto={abierto}
        onCerrar={() => setAbierto(false)}
        alCrear={(e) => {
          setAbierto(false);
          setNuevo(e);
          lista.recargar();
        }}
      />
      <Confirmar
        abierto={!!quitando}
        titulo="Dejar de compartir"
        texto={`«${quitando?.titulo ?? ""}» dejará de abrirse al instante, para siempre. Lo que otras personas ya instalaron no se toca.`}
        accion="Dejar de compartir"
        ocupado={ocupado}
        onCerrar={() => setQuitando(null)}
        onConfirmar={() => quitando && void quitar(quitando)}
      />
    </div>
  );
}
