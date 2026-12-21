import { type FormEvent, useState } from "react";
import { Atras } from "../ui/Atras.tsx";
import { Link, useLocation } from "wouter";
import { ErrorDeAccion, accion } from "../lib/api.ts";
import { Bandeja } from "../compartir/Bandeja.tsx";
import { type Espacio, useAreas } from "../marco/areas.tsx";
import { Campo } from "../ui/Campo.tsx";
import { AreasArchivadas } from "./Archivadas.tsx";
import "./paginas.css";

export const ROL: Record<Espacio["rol"], string> = { dueno: "Dueño", administrador: "Administrador", miembro: "Miembro" };

export function Espacios() {
  const { espacios, recargar } = useAreas();
  const [, ir] = useLocation();
  const [nombre, setNombre] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const compartidos = espacios.filter((e) => e.tipo === "compartido");
  const personal = espacios.find((e) => e.tipo === "personal");

  async function crear(e: FormEvent) {
    e.preventDefault();
    setOcupado(true);
    setError(null);
    try {
      const r = await accion<{ espacio: string }>("nucleo.crear_espacio", { nombre: nombre.trim() });
      recargar();
      ir(`/espacios/${r.espacio}`);
    } catch (err) {
      setError(err instanceof ErrorDeAccion ? err.message : "No se pudo crear el espacio.");
      setOcupado(false);
    }
  }

  return (
    <div className="pagina">
      <Atras a="/yo" nombre="Yo" />
      <h1 className="titulo-pagina">Espacios</h1>
      <Bandeja vacio={false} />
      <div className="dos-columnas">
        <section className="hoja">
          <h2>Mis espacios</h2>
          {personal && (
            <div className="fila">
              <span className="crece">
                {personal.nombre}
                <span className="gris"> · tu espacio personal</span>
              </span>
              <span className="gris">{ROL[personal.rol]}</span>
            </div>
          )}
          {compartidos.length === 0 ? (
            <div className="estado">
              <p>Aún no compartes nada. Crea un espacio compartido para invitar a alguien a ver o editar algunas de tus áreas.</p>
            </div>
          ) : (
            compartidos.map((e) => (
              <div key={e.espacio} className="fila">
                <Link href={`/espacios/${e.espacio}`} className="crece enlace-texto">
                  {e.nombre}
                </Link>
                <span className="gris">{ROL[e.rol]}</span>
              </div>
            ))
          )}
        </section>
        <section className="hoja">
          <h2>Nuevo espacio compartido</h2>
          <form className="formulario" onSubmit={crear} noValidate>
            <Campo etiqueta="Nombre" value={nombre} onChange={(e) => setNombre(e.target.value)} maxLength={100} ayuda="Por ejemplo, el nombre de tu familia o de tu equipo." required />
            {error && (
              <p className="error-formulario" role="alert">
                {error}
              </p>
            )}
            <div className="acciones">
              <button type="submit" className="boton pri" disabled={ocupado || !nombre.trim()}>
                Crear espacio
              </button>
            </div>
          </form>
        </section>
      </div>
      <AreasArchivadas />
    </div>
  );
}
