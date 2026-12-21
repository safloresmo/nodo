import { useState } from "react";
import { Link } from "wouter";
import { ErrorDeAccion, accion, useAccion } from "../lib/api.ts";
import { Cancelada, useDinero } from "../finanzas/dinero.tsx";
import { acentoDe, useAreas } from "../marco/areas.tsx";
import { sinRepetidos } from "./hoy-repetidos.ts";
import { taparImportes } from "../lib/oculto.ts";
import { Mascara } from "../lib/Mascara.tsx";
import { useAviso } from "../ui/Aviso.tsx";

type Urgencia = "ahora" | "hoy" | "pronto" | "info";
interface Renglon {
  area: string;
  nombre: string;
  modulo: string;
  tipo: string;
  texto: string;
  detalle?: string;
  monto?: string;
  fecha: string;
  urgencia: Urgencia;
  ir: string;
  accion?: { nombre: string; entrada: Record<string, unknown> };
}
interface Lectura {
  fecha: string;
  omitidos: number;
  renglones: Renglon[];
}

const RANGO: Record<Urgencia, number> = { ahora: 0, hoy: 1, pronto: 2, info: 3 };

/** «Martes 15 de diciembre»: la fecha abre la línea, así que lleva mayúscula; el resto, en minúsculas y sin coma. */
export function fechaLarga(iso: string): string {
  const texto = new Intl.DateTimeFormat("es-MX", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" }).format(new Date(`${iso}T12:00:00Z`)).replace(",", "");
  return texto.charAt(0).toUpperCase() + texto.slice(1);
}

/** Cuánto falta (o cuánto se pasó) de algo que no es de hoy; de hoy no se dice nada. */
function cuando(fecha: string, hoy: string, urgencia: Urgencia): string | null {
  const dias = Math.round((Date.parse(`${fecha}T00:00:00Z`) - Date.parse(`${hoy}T00:00:00Z`)) / 86_400_000);
  if (urgencia === "ahora" && dias < 0) return dias === -1 ? "Atrasado desde ayer" : `Atrasado ${-dias} días`;
  if (urgencia === "pronto" && dias > 0) return dias === 1 ? "Mañana" : `En ${dias} días`;
  return null;
}

/** Lo que el día tiene que decir, junto de todas las áreas: una línea por cosa y nada de lo que no dice nada. */
export function ResumenHoy() {
  const lectura = useAccion<Lectura>("nucleo.hoy", {});
  const { areas } = useAreas();
  const [dinero, dialogo] = useDinero();
  const avisar = useAviso();
  const [ocupado, setOcupado] = useState<string | null>(null);

  if (lectura.error) {
    return (
      <p className="hoy-linea" role="alert">
        <strong>Hoy</strong> <span>No se pudo leer el resumen.</span>
        <button type="button" className="boton texto" onClick={lectura.recargar}>
          Reintentar
        </button>
      </p>
    );
  }
  if (!lectura.datos) {
    return (
      <section className="hoja hoy hoy-esqueleto" aria-busy="true" aria-label="Hoy">
        <span className="oculto-a-la-vista" role="status">Cargando el resumen de hoy</span>
        <i /><i /><i />
      </section>
    );
  }
  const { fecha, omitidos } = lectura.datos;
  const renglones = sinRepetidos(lectura.datos.renglones, areas.map((a) => a.area));
  const dia = fechaLarga(fecha);
  if (renglones.length === 0) {
    return (
      <p className="hoy-linea">
        <strong>Hoy</strong> <span>{dia}</span> <span className="gris">Nada pendiente en tus áreas.</span>
      </p>
    );
  }

  // las áreas con algo urgente primero; entre iguales, el orden de la persona
  const grupos = [...renglones.reduce((mapa, r) => mapa.set(r.area, [...(mapa.get(r.area) ?? []), r]), new Map<string, Renglon[]>())].sort(([, a], [, b]) => Math.min(...a.map((r) => RANGO[r.urgencia])) - Math.min(...b.map((r) => RANGO[r.urgencia])));

  async function registrar(r: Renglon) {
    const clave = `${r.area}:${r.texto}`;
    setOcupado(clave);
    try {
      const hecho = await dinero<{ movimiento?: string }>(r.accion!.nombre, r.accion!.entrada);
      lectura.recargar();
      avisar(`Registrado: ${r.texto}`, hecho.movimiento ? async () => {
        try {
          await accion("finanzas.deshacer_operacion", { movimiento: hecho.movimiento, motivo: "deshecho desde «Hoy»" });
          lectura.recargar();
          avisar("Registro deshecho");
        } catch (e) {
          avisar((e as Error).message);
        }
      } : undefined);
    } catch (e) {
      if (e instanceof Cancelada) return;
      lectura.recargar();
      avisar(e instanceof ErrorDeAccion && e.codigo === "conflicto" ? "Alguien ya registró ese cargo. Ya se actualizó." : (e as Error).message);
    } finally {
      setOcupado(null);
    }
  }

  return (
    <section className="hoja hoy" aria-labelledby="hoy-titulo">
      <header>
        <h2 id="hoy-titulo">Hoy</h2>
        <span>{dia}</span>
      </header>
      <div className="hoy-areas">
        {grupos.map(([area, items]) => (
          <section className="hoy-area" key={area} data-area={acentoDe(items[0]!.modulo)} aria-labelledby={`hoy-${area}`}>
            <h3 id={`hoy-${area}`}>{items[0]!.nombre}</h3>
            <ul>
              {items.map((r, i) => {
                const hasta = cuando(r.fecha, fecha, r.urgencia);
                return (
                  <li key={`${r.tipo}-${i}`} className={`hoy-${r.urgencia}`}>
                    <Link href={r.ir} className="hoy-enlace">
                      <span className="hoy-cuerpo">
                        <span className="hoy-texto">{taparImportes(r.texto)}</span>
                        {(hasta || r.detalle) && (
                          <small>
                            {hasta && <b className={r.urgencia === "ahora" ? "rojo" : undefined}>{hasta}</b>}
                            {hasta && r.detalle ? " · " : ""}
                            {r.detalle ? taparImportes(r.detalle) : null}
                          </small>
                        )}
                      </span>
                      {r.monto && (
                        <strong>
                          <Mascara texto={taparImportes(r.monto)} />
                        </strong>
                      )}
                    </Link>
                    {r.accion && (
                      <button type="button" className="boton hoy-accion" disabled={ocupado !== null} aria-label={`Registrar ${r.texto}`} onClick={() => void registrar(r)}>
                        Registrar
                      </button>
                    )}
                  </li>
                );
              })}
            </ul>
          </section>
        ))}
      </div>
      {omitidos > 0 && <p className="hoy-mas gris">Y {omitidos} {omitidos === 1 ? "cosa más" : "cosas más"} en tus áreas.</p>}
      {dialogo}
    </section>
  );
}
