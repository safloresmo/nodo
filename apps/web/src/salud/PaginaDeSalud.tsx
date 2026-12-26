import { useState } from "react";
import { Atras } from "../ui/Atras.tsx";
import { Link, Redirect } from "wouter";
import { MenuArea } from "../editor/MenuArea.tsx";
import { BotonCompartir } from "../compartir/Compartir.tsx";
import { useAccion } from "../lib/api.ts";
import { useAreas } from "../marco/areas.tsx";
import { PaginaDeArea } from "../tablero/PaginaDeArea.tsx";
import { useNivel } from "../tablero/nivel.ts";
import { Alimentacion } from "./Alimentacion.tsx";
import { CapturaSalud } from "./Captura.tsx";
import { Pestanas } from "./comun.tsx";
import { Conexiones } from "./Conexiones.tsx";
import { type TipoDeCaptura, esSalud } from "./datos.ts";
import { Entrenos } from "./Entrenos.tsx";
import { Hoy } from "./Hoy.tsx";
import { PaginaDeAgenda } from "./PaginaDeAgenda.tsx";
import { Habitos } from "./PaginaDeHabitos.tsx";
import { Peso } from "./Peso.tsx";
import { Traer } from "./Traer.tsx";
import "./salud.css";

const VALIDAS = ["hoy", "peso", "entrenos", "alimentacion", "habitos", "agenda", "conexiones"];

/** `/a/:area` sin tablero: un área de Salud abre su página «Hoy»; cualquier otra, su primer tablero. */
export function RaizDeArea({ areaId }: { areaId: string }) {
  const { areas } = useAreas();
  const area = areas.find((a) => a.area === areaId);
  if (area && esSalud(area)) return <Redirect to={`/a/${areaId}/salud/hoy`} replace />;
  if (area?.modulo === "recetario") return <Redirect to={`/a/${areaId}/recetario/recetas`} replace />;
  return <PaginaDeArea areaId={areaId} />;
}

/** Las páginas del área de Salud: Hoy, Peso, Entrenos, Alimentación, Hábitos, Agenda y Conexiones. */
export function PaginaDeSalud({ areaId, pagina }: { areaId: string; pagina: string }) {
  const { areas, recargar } = useAreas();
  const area = areas.find((a) => a.area === areaId);
  const nivel = useNivel(areaId);
  const [captura, setCaptura] = useState<{ tipo: TipoDeCaptura; repetir?: string } | null>(null);
  const traer = pagina === "traer";
  if (!area || !esSalud(area) || (!VALIDAS.includes(pagina) && !traer)) {
    return (
      <div className="pagina">
        <div className="estado">
          <p>Esta página no existe, el área no es de Salud o no tienes acceso a ella.</p>
          <Link href="/" className="boton enlace-boton">
            Ir al inicio
          </Link>
        </div>
      </div>
    );
  }
  const abrir = (tipo: TipoDeCaptura, repetir?: string) => nivel.escribe && setCaptura({ tipo, ...(repetir ? { repetir } : {}) });
  return (
    <div className="pagina sal-pagina estilo-losa">
      {traer && <Atras a={`/a/${areaId}/salud/hoy`} nombre={area.nombre} />}
      <div className="cab-pagina">
        <h1 className="titulo-pagina">{area.nombre}</h1>
        <div className="acciones-area">
          <BotonCompartir areaId={areaId} />
          <MenuArea areaId={areaId} nombre={area.nombre} version={area.version} modulo={area.modulo} define={nivel.define} alCambiar={() => void recargar()} antes={<Link href={`/a/${areaId}/notas`}>Notas</Link>} organizar={<TablerosDelMenu areaId={areaId} />} />
        </div>
      </div>
      {!traer && <Pestanas areaId={areaId} actual={pagina} />}
      <div className="sal-contenido" key={pagina}>
        {pagina === "hoy" && <Hoy area={area} abrir={abrir} />}
        {pagina === "peso" && <Peso area={area} abrir={abrir} />}
        {pagina === "entrenos" && <Entrenos area={area} abrir={abrir} />}
        {pagina === "alimentacion" && <Alimentacion area={area} abrir={abrir} />}
        {pagina === "habitos" && <Habitos area={area} abrir={abrir} />}
        {pagina === "agenda" && <PaginaDeAgenda area={area} abrir={abrir} />}
        {pagina === "conexiones" && (
          <>
            <Conexiones area={area} />
            {nivel.escribe && (
              <p>
                <Link href={`/a/${areaId}/salud/traer`} className="enlace-texto">
                  Traer datos desde otra área
                </Link>
              </p>
            )}
          </>
        )}
        {traer && (nivel.escribe ? <Traer area={area} /> : <p>Para traer datos hace falta poder escribir en esta área.</p>)}
      </div>
      {captura && <CapturaSalud area={area} tipo={captura.tipo} repetir={captura.repetir} alCerrar={() => setCaptura(null)} />}
    </div>
  );
}

/** Lo de organizar del menú del área: colecciones y los tableros tal como están. */
function TablerosDelMenu({ areaId }: { areaId: string }) {
  const tableros = useAccion<{ tableros: { tablero: string; nombre: string }[] }>("nucleo.listar_tableros", { area: areaId });
  return (
    <>
      <Link href={`/a/${areaId}/colecciones`}>Colecciones</Link>
      {(tableros.datos?.tableros ?? []).map((t) => (
        <Link key={t.tablero} href={`/a/${areaId}/${t.tablero}`}>
          Tablero «{t.nombre}»
        </Link>
      ))}
      <Link href={`/a/${areaId}/salud/traer`}>Traer desde otra área</Link>
    </>
  );
}
