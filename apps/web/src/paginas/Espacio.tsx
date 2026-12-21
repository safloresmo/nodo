import { type FormEvent, useState } from "react";
import { Atras } from "../ui/Atras.tsx";
import { Link, useLocation } from "wouter";
import { ErrorDeAccion, accion, useAccion } from "../lib/api.ts";
import { type Area, useAreas } from "../marco/areas.tsx";
import { useYo } from "../sesion/SesionProvider.tsx";
import { Avatar } from "../ui/Avatar.tsx";
import { useAviso } from "../ui/Aviso.tsx";
import { Campo, Selector } from "../ui/Campo.tsx";
import { Confirmar, Dialogo } from "../ui/Dialogo.tsx";
import { Cargable, Vacio } from "../ui/Estados.tsx";
import { CompartirEspacio } from "../compartir/Cuentas.tsx";
import { CrearArea } from "./CrearArea.tsx";
import { ROL } from "./Espacios.tsx";
import "./paginas.css";

type Nivel = "leer" | "datos" | "definicion";
type Rol = "dueno" | "administrador" | "miembro";
interface Miembro {
  usuario: string;
  nombre: string;
  nombre_de_usuario: string;
  rol: Rol;
  invitado: boolean;
  areas?: { area: string; nivel: Nivel }[];
}
interface Invitacion {
  invitacion: string;
  rol: "administrador" | "miembro";
  areas: { area: string; nivel: Nivel }[];
  correo: string | null;
  estado: "pendiente" | "caducada";
  caduca: string;
}

const NIVELES: [Nivel, string][] = [
  ["leer", "Leer"],
  ["datos", "Leer y editar datos"],
  ["definicion", "Todo, incluida la estructura"],
];
const fecha = (iso: string) => new Date(iso).toLocaleDateString("es-MX", { day: "numeric", month: "short" });

/** Un selector por área: sin acceso, o uno de los tres niveles. */
function NivelesPorArea({ areas, valor, onCambio }: { areas: Area[]; valor: Record<string, Nivel | "">; onCambio: (area: string, n: Nivel | "") => void }) {
  return (
    <fieldset className="niveles">
      <legend>Áreas</legend>
      {areas.map((a) => (
        <Selector key={a.area} etiqueta={a.nombre} value={valor[a.area] ?? ""} onChange={(e) => onCambio(a.area, e.target.value as Nivel | "")}>
          <option value="">Sin acceso</option>
          {NIVELES.map(([v, t]) => (
            <option key={v} value={v}>
              {t}
            </option>
          ))}
        </Selector>
      ))}
    </fieldset>
  );
}

/** `enlace` vive en la página para poder quitarlo cuando esa invitación se revoca. */
function Invitar({ espacio, areas, alCrear, enlace, ponerEnlace }: { espacio: string; areas: Area[]; alCrear: () => void; enlace: { invitacion: string; url: string } | null; ponerEnlace: (e: { invitacion: string; url: string } | null) => void }) {
  const [rol, setRol] = useState<"miembro" | "administrador">("miembro");
  const [niveles, setNiveles] = useState<Record<string, Nivel | "">>({});
  const [error, setError] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const avisar = useAviso();
  const elegidas = Object.entries(niveles).filter(([, n]) => n);

  async function enviar(e: FormEvent) {
    e.preventDefault();
    setOcupado(true);
    setError(null);
    try {
      const r = await accion<{ invitacion: string; token: string }>("nucleo.invitar", {
        espacio,
        rol,
        ...(rol === "miembro" ? { areas: elegidas.map(([area, nivel]) => ({ area, nivel })) } : {}),
        motivo: "invitación creada desde la web",
      });
      ponerEnlace({ invitacion: r.invitacion, url: `${location.origin}/invitacion/${r.token}` });
      setNiveles({});
      alCrear();
    } catch (err) {
      setError(err instanceof ErrorDeAccion ? err.message : "No se pudo crear la invitación.");
    }
    setOcupado(false);
  }

  async function copiar() {
    if (!enlace) return;
    try {
      await navigator.clipboard.writeText(enlace.url);
      avisar("Enlace copiado");
    } catch {
      avisar("No se pudo copiar: selecciona el enlace y cópialo a mano");
    }
  }

  return (
    <section className="hoja">
      <h2>Invitar</h2>
      {areas.length === 0 && rol === "miembro" ? (
        <Vacio titulo="Este espacio aún no tiene áreas">
          <p>Un miembro entra a las áreas que le des. Crea al menos una, o invita a un administrador, que ve todo.</p>
        </Vacio>
      ) : null}
      <form className="formulario" onSubmit={enviar} noValidate>
        <Selector etiqueta="Rol" value={rol} onChange={(e) => setRol(e.target.value as typeof rol)} ayuda={rol === "administrador" ? "Ve todas las áreas y administra el espacio." : "Solo ve las áreas que marques."}>
          <option value="miembro">Miembro</option>
          <option value="administrador">Administrador</option>
        </Selector>
        {rol === "miembro" && areas.length > 0 && <NivelesPorArea areas={areas} valor={niveles} onCambio={(a, n) => setNiveles((v) => ({ ...v, [a]: n }))} />}
        {error && (
          <p className="error-formulario" role="alert">
            {error}
          </p>
        )}
        <div className="acciones">
          <button type="submit" className="boton pri" disabled={ocupado || (rol === "miembro" && elegidas.length === 0)}>
            Crear enlace de invitación
          </button>
        </div>
      </form>
      {enlace && (
        <div className="enlace-nuevo">
          <Campo etiqueta="Enlace de invitación" readOnly value={enlace.url} onFocus={(e) => e.currentTarget.select()} ayuda="Se muestra una sola vez. Compártelo por un medio privado; sirve para una sola persona." />
          <button type="button" className="boton pri" onClick={copiar}>
            Copiar enlace
          </button>
        </div>
      )}
    </section>
  );
}

function CambiarPermiso({ espacio, miembro, areas, onCerrar, alGuardar }: { espacio: string; miembro: Miembro; areas: Area[]; onCerrar: () => void; alGuardar: () => void }) {
  const [rol, setRol] = useState<"administrador" | "miembro">(miembro.rol === "administrador" ? "administrador" : "miembro");
  const [niveles, setNiveles] = useState<Record<string, Nivel | "">>(Object.fromEntries((miembro.areas ?? []).map((g) => [g.area, g.nivel])));
  const [error, setError] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);

  async function guardar(e: FormEvent) {
    e.preventDefault();
    setOcupado(true);
    setError(null);
    try {
      await accion("nucleo.cambiar_permiso", {
        espacio,
        usuario: miembro.usuario,
        rol,
        ...(rol === "miembro" ? { areas: areas.map((a) => ({ area: a.area, nivel: niveles[a.area] || null })) } : {}),
        motivo: "permiso cambiado desde la web",
      });
      alGuardar();
      onCerrar();
    } catch (err) {
      setError(err instanceof ErrorDeAccion ? err.message : "No se pudo cambiar el permiso.");
    }
    setOcupado(false);
  }

  return (
    <form onSubmit={guardar} noValidate>
      <Selector etiqueta="Rol" value={rol} onChange={(e) => setRol(e.target.value as typeof rol)}>
        <option value="miembro">Miembro</option>
        <option value="administrador">Administrador</option>
      </Selector>
      {rol === "miembro" && <NivelesPorArea areas={areas} valor={niveles} onCambio={(a, n) => setNiveles((v) => ({ ...v, [a]: n }))} />}
      {error && (
        <p className="error-formulario" role="alert">
          {error}
        </p>
      )}
      <div className="acciones">
        <button type="button" className="boton" onClick={onCerrar}>
          Cancelar
        </button>
        <button type="submit" className="boton pri" disabled={ocupado}>
          Guardar
        </button>
      </div>
    </form>
  );
}

export function Espacio({ id }: { id: string }) {
  const { espacios, areas, recargar: recargarAreas } = useAreas();
  const yo = useYo();
  const [, ir] = useLocation();
  const avisar = useAviso();
  const espacio = espacios.find((e) => e.espacio === id);
  const administra = espacio?.rol === "dueno" || espacio?.rol === "administrador";
  const miembros = useAccion<{ miembros: Miembro[] }>(espacio ? "nucleo.listar_miembros" : null, { espacio: id });
  const invitaciones = useAccion<{ invitaciones: Invitacion[] }>(administra ? "nucleo.listar_invitaciones" : null, { espacio: id });
  const [editando, setEditando] = useState<Miembro | null>(null);
  const [quitando, setQuitando] = useState<Miembro | null>(null);
  const [saliendo, setSaliendo] = useState(false);
  const [creandoArea, setCreandoArea] = useState(false);
  const [ocupado, setOcupado] = useState(false);
  const [enlace, setEnlace] = useState<{ invitacion: string; url: string } | null>(null);

  if (!espacio) {
    return (
      <div className="pagina">
        <Atras a="/espacios" nombre="Espacios" />
        <h1 className="titulo-pagina">Espacio</h1>
        <Vacio titulo="No encontramos este espacio">
          <p>No existe o ya no eres miembro.</p>
          <Link href="/espacios" className="boton">
            Ver mis espacios
          </Link>
        </Vacio>
      </div>
    );
  }

  // el nombre del espacio es lo único que trae la lista de áreas para ligarlas
  const delEspacio = areas.filter((a) => a.espacio_id === espacio.espacio);
  const nombreDe = (area: string) => areas.find((a) => a.area === area)?.nombre ?? "área que ya no existe";

  async function hacer(f: () => Promise<unknown>, ok: string) {
    setOcupado(true);
    try {
      await f();
      avisar(ok);
    } catch (err) {
      avisar(err instanceof ErrorDeAccion ? err.message : "No se pudo completar la acción.");
    }
    setOcupado(false);
  }

  return (
    <div className="pagina">
      <Atras a="/espacios" nombre="Espacios" />
      <div className="cab-pagina">
        <div>
          <h1 className="titulo-pagina">{espacio.nombre}</h1>
        </div>
        <div className="acciones-cab">
          {administra && (
            <button type="button" className="boton" onClick={() => setCreandoArea(true)}>
              Nueva área
            </button>
          )}
          {espacio.rol !== "dueno" && (
            <button type="button" className="boton" onClick={() => setSaliendo(true)}>
              Salir del espacio
            </button>
          )}
        </div>
      </div>

      <div className="dos-columnas">
        <section className="hoja">
          <h2>
            Miembros <span>tu rol: {ROL[espacio.rol].toLowerCase()}</span>
          </h2>
          <Cargable lectura={miembros} que="los miembros">
            {({ miembros: lista }) =>
              lista.map((m) => (
                <div key={m.usuario} className="fila fila-miembro">
                  <Avatar usuario={m.usuario} nombre={m.nombre} />
                  <div className="crece">
                    <div>
                      {m.nombre}
                      {m.usuario === yo.usuario && <span className="gris"> (tú)</span>}
                    </div>
                    <div className="gris detalle">
                      @{m.nombre_de_usuario} · {m.invitado ? "Invitado a áreas sueltas" : ROL[m.rol]}
                      {m.areas && m.areas.length > 0 && ` · ${m.areas.map((g) => nombreDe(g.area)).join(", ")}`}
                    </div>
                  </div>
                  {administra && m.rol !== "dueno" && m.usuario !== yo.usuario && (
                    <div className="acciones-fila">
                      <button type="button" className="boton" onClick={() => setEditando(m)}>
                        Cambiar permiso
                      </button>
                      <button type="button" className="boton" onClick={() => setQuitando(m)}>
                        Quitar
                      </button>
                    </div>
                  )}
                </div>
              ))
            }
          </Cargable>
        </section>

        {administra && (
          <div className="columna">
            <CompartirEspacio espacio={espacio} areas={delEspacio} miembros={miembros.datos?.miembros ?? []} alCambiar={miembros.recargar} />
            <Invitar espacio={id} areas={delEspacio} alCrear={invitaciones.recargar} enlace={enlace} ponerEnlace={setEnlace} />
            <section className="hoja">
              <h2>Invitaciones pendientes</h2>
              <Cargable lectura={invitaciones} que="las invitaciones">
                {({ invitaciones: lista }) =>
                  lista.length === 0 ? (
                    <Vacio titulo="No hay invitaciones pendientes">
                      <p>Las que crees aparecen aquí hasta que se usen o caduquen.</p>
                    </Vacio>
                  ) : (
                    lista.map((i) => (
                      <div key={i.invitacion} className="fila fila-miembro">
                        <div className="crece">
                          <div>{i.rol === "administrador" ? "Administrador" : "Miembro"}</div>
                          <div className="gris detalle">
                            {i.estado === "caducada" ? `Caducó el ${fecha(i.caduca)}` : `Vale hasta el ${fecha(i.caduca)}`}
                            {i.areas.length > 0 && ` · ${i.areas.map((g) => nombreDe(g.area)).join(", ")}`}
                          </div>
                        </div>
                        <button
                          type="button"
                          className="boton"
                          disabled={ocupado}
                          onClick={() =>
                            hacer(async () => {
                              await accion("nucleo.revocar_invitacion", { invitacion: i.invitacion, motivo: "revocada desde la web" });
                              setEnlace((e) => (e?.invitacion === i.invitacion ? null : e));
                              invitaciones.recargar();
                            }, "Invitación revocada")
                          }
                        >
                          Revocar
                        </button>
                      </div>
                    ))
                  )
                }
              </Cargable>
            </section>
          </div>
        )}
      </div>

      <Dialogo abierto={!!editando} onCerrar={() => setEditando(null)} titulo={editando ? `Permisos de ${editando.nombre}` : ""}>
        {editando && (
          <CambiarPermiso
            espacio={id}
            miembro={editando}
            areas={delEspacio}
            onCerrar={() => setEditando(null)}
            alGuardar={() => {
              miembros.recargar();
              avisar("Permiso actualizado");
            }}
          />
        )}
      </Dialogo>
      <Confirmar
        abierto={!!quitando}
        titulo="Quitar del espacio"
        texto={quitando ? `${quitando.nombre} dejará de ver las áreas de «${espacio.nombre}». Podrás invitarle de nuevo.` : ""}
        accion="Quitar"
        ocupado={ocupado}
        onCerrar={() => setQuitando(null)}
        onConfirmar={() => {
          const m = quitando;
          setQuitando(null);
          if (m)
            void hacer(async () => {
              await accion("nucleo.quitar_miembro", { espacio: id, usuario: m.usuario, motivo: "quitado desde la web" });
              miembros.recargar();
            }, `${m.nombre} ya no es miembro`);
        }}
      />
      <Confirmar
        abierto={saliendo}
        titulo="Salir del espacio"
        texto={`Dejarás de ver las áreas de «${espacio.nombre}». Para volver necesitarás otra invitación.`}
        accion="Salir"
        ocupado={ocupado}
        onCerrar={() => setSaliendo(false)}
        onConfirmar={async () => {
          setSaliendo(false);
          setOcupado(true);
          try {
            await accion("nucleo.salir_de_espacio", { espacio: id });
            recargarAreas();
            ir("/espacios");
          } catch (err) {
            avisar(err instanceof ErrorDeAccion ? err.message : "No se pudo salir del espacio.");
          }
          setOcupado(false);
        }}
      />
      <CrearArea abierto={creandoArea} onCerrar={() => setCreandoArea(false)} espacioFijo={id} />
    </div>
  );
}
