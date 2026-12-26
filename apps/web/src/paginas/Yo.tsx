import { useState } from "react";
import { Link, useLocation } from "wouter";
import { Atras } from "../ui/Atras.tsx";
import { useSesion, useYo } from "../sesion/SesionProvider.tsx";
import { Avisos } from "../avisos/Avisos.tsx";
import { ErrorDeAccion } from "../lib/api.ts";
import { MisDatos } from "../cuenta/MisDatos.tsx";
import { Seguridad } from "../cuenta/Seguridad.tsx";
import { RecetasReportadas } from "../recetario/Reportadas.tsx";
import { PanelDeUso } from "../cuenta/PanelDeUso.tsx";
import { SoporteDeOperador } from "../cuenta/SoporteDeOperador.tsx";
import { telefonoActual } from "../lib/telefono.ts";
import { useAreas } from "../marco/areas.tsx";
import { useComparte } from "../compartir/comparte.ts";
import { SolicitudesDeAcceso } from "./SolicitudesDeAcceso.tsx";
import { InvitarANodo } from "./InvitarANodo.tsx";
import { useAviso } from "../ui/Aviso.tsx";
import { NovedadesDialogo } from "../NovedadesDialogo.tsx";
import { useSinConexion } from "../sinconexion/motor.ts";
import { SoporteDeDueno } from "../cuenta/SoporteDeDueno.tsx";
import { ZonaHoraria } from "../cuenta/PerfilEditable.tsx";
import { FotoDePerfil } from "../cuenta/FotoDePerfil.tsx";
import "../cuenta/cuenta.css";
import "./paginas.css";

type Seccion = "perfil" | "seguridad" | "datos" | "operador";
const SECCIONES: { clave: Seccion; texto: string; ruta: string }[] = [
  { clave: "perfil", texto: "Perfil", ruta: "/yo" },
  { clave: "seguridad", texto: "Seguridad", ruta: "/yo/seguridad" },
  { clave: "datos", texto: "Mis datos", ruta: "/yo/datos" },
  { clave: "operador", texto: "Administrar", ruta: "/yo/operador" },
];

function TemaDeLaApp() {
  const [tema, setTema] = useState(document.documentElement.dataset.tema === "oscuro" ? "oscuro" : "claro");
  const poner = (t: string) => {
    document.documentElement.dataset.tema = t;
    try {
      localStorage.setItem("tema", t);
    } catch {
      // sin almacenamiento, el tema solo dura esta visita
    }
    setTema(t);
  };
  return (
    <div className="fila">
      <span className="crece gris">Tema</span>
      <button type="button" className={tema === "claro" ? "boton pri" : "boton"} aria-pressed={tema === "claro"} onClick={() => poner("claro")}>Claro</button>
      <button type="button" className={tema === "oscuro" ? "boton pri" : "boton"} aria-pressed={tema === "oscuro"} onClick={() => poner("oscuro")}>Oscuro</button>
    </div>
  );
}

function Perfil() {
  const { cerrarSesion } = useSesion();
  const yo = useYo();
  const [, ir] = useLocation();
  const avisar = useAviso();
  const comparte = useComparte();
  const { versionNueva } = useSinConexion();
  const [novedades, setNovedades] = useState(false);
  const finanzas = useAreas().areas.find((a) => a.modulo === "finanzas" && a.nivel !== "leer");
  const telefono = telefonoActual();
  return (
    <div className="dos-columnas">
      <div className="columna">
        <section className="hoja">
          <h2>Tu cuenta</h2>
          <FotoDePerfil />
          {yo.nombre !== yo.nombre_de_usuario && (
            <div className="fila">
              <span className="crece gris">Usuario</span>
              <span>{yo.nombre_de_usuario}</span>
            </div>
          )}
          <ZonaHoraria />
          <TemaDeLaApp />
          <div className="pie-hoja pie-cuenta">
            {!comparte && (
              <Link href="/espacios" className="boton enlace-boton">
                Compartir con alguien
              </Link>
            )}
            <button type="button" className="boton" onClick={() => setNovedades(true)} aria-haspopup="dialog">
              Qué hay de nuevo
            </button>
            {novedades && <NovedadesDialogo abierto deLaNueva={versionNueva} onCerrar={() => setNovedades(false)} />}
          </div>
          <div className="pie-hoja" style={{ marginTop: 28, paddingTop: 16, borderTop: "1px solid var(--raya)" }}>
            <button
              type="button"
              className="boton peligro-suave"
              onClick={async () => {
                try {
                  await cerrarSesion();
                  ir("/entrar");
                } catch (e) {
                  // con envíos pendientes se abre la hoja «Por enviar» en lugar de un mensaje
                  if (!(e instanceof ErrorDeAccion && e.codigo === "pendientes")) avisar(e instanceof Error ? e.message : "No se pudo cerrar la sesión.");
                }
              }}
            >
              Cerrar sesión
            </button>
          </div>
        </section>
        {comparte && (
          <section className="hoja">
            <h2>Espacios</h2>
            <p className="gris">Comparte áreas con otras personas, o revisa a qué espacios perteneces.</p>
            <div className="pie-hoja">
              <Link href="/espacios" className="boton enlace-boton">
                Mis espacios
              </Link>
            </div>
          </section>
        )}
        <Avisos />
        <section className="hoja">
          <h2>Avanzado</h2>
          <SoporteDeDueno />
        </section>
      </div>
      <div className="columna">
        {telefono && finanzas && (
          <section className="hoja">
            <h2>{telefono === "iphone" ? "Atajo de Apple Pay" : "Pagos con Google Pay"}</h2>
            <p className="gris">{telefono === "iphone" ? "Agrégalo a tu iPhone y cada pago se anota solo en Finanzas." : "Conéctalo y cada pago se anota solo en Finanzas."}</p>
            <div className="pie-hoja">
              <Link href={`/a/${finanzas.area}/finanzas/telefono`} className="boton pri enlace-boton">
                {telefono === "iphone" ? "Agregar atajo" : "Conectar Google Pay"}
              </Link>
            </div>
          </section>
        )}
        <section className="hoja">
          <h2>Documentos</h2>
          <Link href="/documentos" className="renglon-enlace">
            <span>
              Licencia, INE, pasaporte y más
              <small className="gris">Cuándo vencen y qué hace falta para renovar. Solo tú los ves.</small>
            </span>
            <span aria-hidden="true">›</span>
          </Link>
        </section>
        <section className="hoja">
          <h2>Personas</h2>
          <Link href="/personas" className="renglon-enlace">
            <span>
              La gente que te importa
              <small className="gris">A quién quieres hablarle y cada cuánto, sus cumpleaños y lo que no quieres olvidar. Solo tú lo ves.</small>
            </span>
            <span aria-hidden="true">›</span>
          </Link>
        </section>
        <section className="hoja">
          <h2>Recuerdos</h2>
          <Link href="/recuerdos" className="renglon-enlace">
            <span>
              Un día como hoy
              <small className="gris">Una línea al día, con foto si quieres, y lo que escribiste este mismo día en años anteriores. Solo tú lo ves.</small>
            </span>
            <span aria-hidden="true">›</span>
          </Link>
        </section>
        <section className="hoja">
          <h2>Conectar</h2>
          <Link href="/integraciones" className="renglon-enlace">
            <span>
              Integraciones
              <small className="gris">Llaves, asistentes, widgets y otras apps</small>
            </span>
            <span aria-hidden="true">›</span>
          </Link>
          <Link href="/siri" className="renglon-enlace">
            <span>
              Siri
              <small className="gris">Anota y escucha tu día con la voz, desde el iPhone</small>
            </span>
            <span aria-hidden="true">›</span>
          </Link>
          <Link href="/apple-salud" className="renglon-enlace">
            <span>
              Apple Salud
              <small className="gris">Manda cada mañana tus pasos, sueño y pulso del Apple Watch, desde el iPhone</small>
            </span>
            <span aria-hidden="true">›</span>
          </Link>
        </section>
      </div>
    </div>
  );
}

export function Yo({ seccion }: { seccion?: string }) {
  const yo = useYo();
  const visibles = SECCIONES.filter((s) => s.clave !== "operador" || yo.operador);
  const actual = visibles.find((s) => s.clave === seccion)?.clave ?? "perfil";
  return (
    <div className="pagina">
      {actual !== "perfil" && <Atras a="/yo" nombre="Yo" />}
      <h1 className="titulo-pagina">Yo</h1>
      <nav className="secciones-yo" aria-label="Secciones de tu cuenta">
        {visibles.map((s) => (
          <Link key={s.clave} href={s.ruta} aria-current={s.clave === actual ? "page" : undefined}>
            {s.texto}
          </Link>
        ))}
      </nav>
      {actual === "perfil" && <Perfil />}
      {actual === "seguridad" && <Seguridad />}
      {actual === "datos" && <MisDatos />}
      {actual === "operador" && (
        <>
          <SolicitudesDeAcceso />
          <PanelDeUso />
          <div className="dos-columnas">
            <InvitarANodo />
            <SoporteDeOperador />
            <RecetasReportadas />
          </div>
        </>
      )}
    </div>
  );
}
