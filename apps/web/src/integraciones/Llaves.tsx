import { type FormEvent, type ReactNode, useState } from "react";
import { Link, useLocation } from "wouter";
import { ErrorDeAccion, accion, useAccion } from "../lib/api.ts";
import { Campo } from "../ui/Campo.tsx";
import { Confirmar, Dialogo } from "../ui/Dialogo.tsx";
import { useReautenticacion } from "../cuenta/reautenticar.tsx";
import { Cargable, Vacio } from "../ui/Estados.tsx";
import { useAviso } from "../ui/Aviso.tsx";
import { useCopiar } from "./Copiable.tsx";
import { Pagina } from "./Pagina.tsx";
import { EliminarFuerte } from "./Eliminar.tsx";
import { PermisoCrearAreas } from "../extensiones/PermisoCrearAreas.tsx";
import { AreasConNivel, type Nivel, elegidas as soloElegidas } from "./AreasConNivel.tsx";
import "../paginas/paginas.css";
import "./integraciones.css";
import "./conectar.css";

export interface Llave {
  llave: string;
  nombre: string;
  tipo: "llave" | "oauth";
  prefijo: string | null;
  estado: "vigente" | "caducada" | "revocada";
  creada: string;
  caduca: string | null;
  ultimo_uso: string | null;
  areas: { area: string; nombre: string | null; espacio: string | null; nivel: Nivel }[];
  crear_areas: { espacio: string; nombre: string | null }[];
  conexiones: { conexion: string; nombre: string }[];
}

export const fecha = (iso: string) => new Date(iso).toLocaleDateString("es-MX", { day: "numeric", month: "short", year: "numeric" });
export const fechaHora = (iso: string) => new Date(iso).toLocaleString("es-MX", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
export const ESTADO_LLAVE: Record<Llave["estado"], string> = { vigente: "Vigente", caducada: "Caducada", revocada: "Revocada" };

/** Quién entra: una llave que se pega, o un asistente que inició sesión con tu cuenta. */
export const quienEntra = (l: Llave) => (l.tipo === "oauth" ? "Entró con tu cuenta" : "Usa una llave");

/** Crear una llave: el formulario y, en el mismo diálogo, la llave una sola vez con su siguiente paso. No se cierra tocando fuera. */
export function NuevaLlave({ abierto, onCerrar, alTerminar, nombreInicial = "", siguiente }: { abierto: boolean; onCerrar: () => void; alTerminar?: () => void; nombreInicial?: string; siguiente?: ReactNode }) {
  const copiar = useCopiar();
  const [nombre, setNombre] = useState(nombreInicial);
  const [dias, setDias] = useState("");
  const [niveles, setNiveles] = useState<Record<string, Nivel | "">>({});
  const [crearAreas, setCrearAreas] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [creada, setCreada] = useState<{ token: string; nombre: string } | null>(null);
  const elegidas = soloElegidas(niveles);

  async function crear(e: FormEvent) {
    e.preventDefault();
    setOcupado(true);
    setError(null);
    try {
      setCreada(
        await accion<{ token: string; nombre: string }>("nucleo.crear_llave", {
          nombre: nombre.trim(),
          areas: elegidas.map(([area, nivel]) => ({ area, nivel })),
          ...(Number(dias) > 0 ? { dias: Number(dias) } : {}),
          ...(crearAreas.length ? { crear_areas: crearAreas } : {}),
        }),
      );
      setNombre(nombreInicial);
      setDias("");
      setNiveles({});
      setCrearAreas([]);
      alTerminar?.();
    } catch (err) {
      setError(err instanceof ErrorDeAccion ? err.message : "No se pudo crear la llave.");
    }
    setOcupado(false);
  }

  if (creada)
    return (
      <Dialogo abierto={abierto} onCerrar={() => undefined} titulo="Llave creada">
        <div className="llave-creada">
          <div className="secreto-grande">
            <Campo etiqueta={`Llave «${creada.nombre}»`} readOnly value={creada.token} onFocus={(e) => e.currentTarget.select()} ayuda="Se muestra una sola vez: si la pierdes, tendrás que crear otra. Quien la tenga puede hacer lo que ella permite." />
          </div>
          <button type="button" className="boton pri" onClick={() => copiar(creada.token, "Llave copiada")}>
            Copiar llave
          </button>
          {siguiente && (
            <div className="que-cambia">
              <h3>Siguiente paso</h3>
              {siguiente}
            </div>
          )}
          <div className="acciones">
            <button
              type="button"
              className="boton"
              onClick={() => {
                setCreada(null);
                onCerrar();
              }}
            >
              Ya la guardé
            </button>
          </div>
        </div>
      </Dialogo>
    );

  return (
    <Dialogo abierto={abierto} onCerrar={onCerrar} titulo="Nueva llave">
      <form className="formulario" onSubmit={crear} noValidate>
        <p className="gris">Una llave deja que una app o un asistente entre a las áreas que tú elijas.</p>
        <Campo etiqueta="Nombre" value={nombre} onChange={(e) => setNombre(e.target.value)} maxLength={40} ayuda="Para reconocerla, por ejemplo «mandados»." />
        <AreasConNivel niveles={niveles} alCambiar={setNiveles} />
        <details className="mas-opciones">
          <summary>Más opciones</summary>
          <Campo etiqueta="Días que vale" type="number" min={1} max={3650} value={dias} onChange={(e) => setDias(e.target.value)} ayuda="Opcional: sin él no caduca." />
          <PermisoCrearAreas elegidos={crearAreas} alCambiar={setCrearAreas} />
        </details>
        {error && (
          <p className="error-formulario" role="alert">
            {error}
          </p>
        )}
        <div className="acciones">
          <button type="button" className="boton" onClick={onCerrar}>
            Cancelar
          </button>
          <button type="submit" className="boton pri" disabled={ocupado || !nombre.trim() || elegidas.length === 0}>
            Crear llave
          </button>
        </div>
      </form>
    </Dialogo>
  );
}

/** Un botón que abre el diálogo de llave nueva, con el nombre puesto, y dice dónde pegarla al terminar. */
export function CrearLlave({ etiqueta = "Crear llave", nombre, siguiente, principal = true, alTerminar }: { etiqueta?: string; nombre?: string; siguiente?: ReactNode; principal?: boolean; alTerminar?: () => void }) {
  const [abierto, setAbierto] = useState(false);
  return (
    <>
      <button type="button" className={principal ? "boton pri" : "boton"} onClick={() => setAbierto(true)}>
        {etiqueta}
      </button>
      <NuevaLlave abierto={abierto} onCerrar={() => setAbierto(false)} nombreInicial={nombre} siguiente={siguiente} alTerminar={alTerminar} />
    </>
  );
}

/** La llave de una rotación: se ve una sola vez y no se va hasta que se confirma. */
export function LlaveNueva({ nueva, alCerrar }: { nueva: { token: string; nombre: string }; alCerrar: () => void }) {
  const copiar = useCopiar();
  return (
    <div className="enlace-nuevo secreto-grande" role="status">
      <Campo etiqueta={`Llave «${nueva.nombre}»`} readOnly value={nueva.token} onFocus={(e) => e.currentTarget.select()} ayuda="Cópiala ahora: no se volverá a mostrar. Quien la tenga puede hacer lo que ella permite; si se pierde, revócala." />
      <div className="acciones">
        <button type="button" className="boton pri" onClick={() => copiar(nueva.token, "Llave copiada")}>
          Copiar llave
        </button>
        <button type="button" className="boton" onClick={alCerrar}>
          Ya la guardé
        </button>
      </div>
    </div>
  );
}

/** Rotar el secreto, revocar o eliminar una llave, cada cosa con su confirmación. Va al final de la página de la llave. */
export function AccionesDeLlave({ l, alCambiar }: { l: Llave; alCambiar: () => void }) {
  const avisar = useAviso();
  const [, irA] = useLocation();
  const [nueva, setNueva] = useState<{ token: string; nombre: string } | null>(null);
  const [revocando, setRevocando] = useState(false);
  const [rotando, setRotando] = useState(false);
  const [eliminando, setEliminando] = useState(false);
  const [ocupado, setOcupado] = useState(false);
  const { asegurar, dialogo } = useReautenticacion();

  async function rotar() {
    setRotando(false);
    setOcupado(true);
    try {
      setNueva(await asegurar(() => accion<{ token: string; nombre: string }>("nucleo.rotar_llave", { llave: l.llave })));
      alCambiar();
      avisar("Secreto nuevo: el anterior ya no sirve");
    } catch (err) {
      avisar(err instanceof ErrorDeAccion ? err.message : "No se pudo rotar la llave.");
    }
    setOcupado(false);
  }

  async function revocar() {
    setRevocando(false);
    setOcupado(true);
    try {
      await accion("nucleo.revocar_llave", { llave: l.llave });
      alCambiar();
      avisar("Llave revocada");
    } catch (err) {
      avisar(err instanceof ErrorDeAccion ? err.message : "No se pudo revocar la llave.");
    }
    setOcupado(false);
  }

  async function eliminar() {
    await accion("nucleo.eliminar_llave", { llave: l.llave });
    setEliminando(false);
    avisar(`«${l.nombre}» eliminada`);
    irA("/integraciones/llaves");
  }

  return (
    <section className="hoja" aria-labelledby="acciones-llave">
      <h2 id="acciones-llave">Rotar, revocar o eliminar</h2>
      {nueva && <LlaveNueva nueva={nueva} alCerrar={() => setNueva(null)} />}
      <div className="acciones-conector">
        {l.estado !== "revocada" && l.tipo === "llave" && (
          <button type="button" className="boton" disabled={ocupado} onClick={() => setRotando(true)} aria-label={`Rotar el secreto de «${l.nombre}»`}>
            Rotar
          </button>
        )}
        {l.estado === "vigente" && (
          <button type="button" className="boton" disabled={ocupado} onClick={() => setRevocando(true)} aria-label={`Revocar «${l.nombre}»`}>
            Revocar
          </button>
        )}
        <button type="button" className="boton peligro-suave" disabled={ocupado} onClick={() => setEliminando(true)} aria-label={`Eliminar «${l.nombre}»`}>
          Eliminar
        </button>
      </div>
      <Confirmar
        abierto={rotando}
        titulo="Rotar secreto"
        texto={`Se genera un secreto nuevo para «${l.nombre}» y el actual deja de servir al instante: tendrás que poner el nuevo donde la uses. El nombre, los permisos y lo que ya hizo no cambian. El secreto nuevo se muestra una sola vez.`}
        accion="Rotar"
        ocupado={ocupado}
        onCerrar={() => setRotando(false)}
        onConfirmar={() => void rotar()}
      />
      <EliminarFuerte
        abierto={eliminando}
        nombre={l.nombre}
        titulo={`Eliminar «${l.nombre}»`}
        borra={[
          l.tipo === "llave" ? "El secreto de la llave: lo que la use dejará de funcionar." : "Los tokens de esta conexión y, si ninguna otra la usa, el registro de ese cliente: para volver a conectarlo tendrá que iniciar sesión otra vez.",
          "Sus topes en cada área, su permiso de crear áreas y sus conexiones con servicios.",
          "La fila en esta lista.",
          ...(l.estado === "revocada" ? [] : ["Se revoca en el mismo paso: deja de servir al instante."]),
        ]}
        conserva={[`Lo que hizo sigue en el libro con el nombre «${l.nombre}» y se puede deshacer.`, "Los datos que escribió: registros, colecciones y tableros."]}
        boton="Eliminar para siempre"
        onCerrar={() => setEliminando(false)}
        onConfirmar={eliminar}
      />
      {dialogo}
      <Confirmar
        abierto={revocando}
        titulo="Revocar llave"
        texto={`«${l.nombre}» dejará de servir en su siguiente petición, para siempre. Lo que ya hizo se queda en el libro.`}
        accion="Revocar"
        ocupado={ocupado}
        onCerrar={() => setRevocando(false)}
        onConfirmar={() => void revocar()}
      />
    </section>
  );
}

function RenglonDeLlave({ l }: { l: Llave }) {
  return (
    <li>
      <Link href={`/integraciones/llaves/${l.llave}`} className="renglon-enlace" aria-label={`Abrir «${l.nombre}»`}>
        <span>
          {l.nombre} <span className={`etiqueta ${l.estado}`}>{ESTADO_LLAVE[l.estado]}</span>
          <small className="gris">
            {quienEntra(l)} · {l.ultimo_uso ? `último uso ${fechaHora(l.ultimo_uso)}` : "sin usar"}
          </small>
        </span>
        <span aria-hidden="true">›</span>
      </Link>
    </li>
  );
}

/** Mis llaves: un renglón por llave, que abre su página. */
export function PaginaLlaves() {
  const lista = useAccion<{ llaves: Llave[] }>("nucleo.listar_llaves");
  return (
    <Pagina titulo="Mis llaves">
      <section className="hoja" aria-labelledby="llaves-titulo">
        <h2 id="llaves-titulo">Llaves y conexiones</h2>
        <p className="gris">Una llave deja que una app o un asistente entre a las áreas que tú elijas. Toca una para cambiarla o revocarla.</p>
        <div className="pie-hoja arriba">
          <CrearLlave alTerminar={lista.recargar} siguiente={<p>Pégala en la app o el asistente que la pide. Si no sabes dónde, mira su página en <Link href="/integraciones">Integraciones</Link>.</p>} />
        </div>
        <Cargable lectura={lista} que="las llaves">
          {({ llaves: todas }) => {
            const revocadas = todas.filter((l) => l.estado === "revocada");
            const vivas = todas.filter((l) => l.estado !== "revocada");
            return todas.length === 0 ? (
              <Vacio titulo="Aún no tienes llaves">
                <p>Crea una para conectar un agente o un script a las áreas que quieras.</p>
              </Vacio>
            ) : (
              <>
                <ul className="lista-int">
                  {vivas.map((l) => (
                    <RenglonDeLlave key={l.llave} l={l} />
                  ))}
                </ul>
                {revocadas.length > 0 && (
                  <details className="plegable">
                    <summary>Revocadas ({revocadas.length})</summary>
                    <ul className="lista-int">
                      {revocadas.map((l) => (
                        <RenglonDeLlave key={l.llave} l={l} />
                      ))}
                    </ul>
                  </details>
                )}
              </>
            );
          }}
        </Cargable>
      </section>
      <p className="gris">
        ¿Buscas la dirección del servidor o la API? Están en <Link href="/integraciones/api">API y servidor</Link>.
      </p>
    </Pagina>
  );
}
