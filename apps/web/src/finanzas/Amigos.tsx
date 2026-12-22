import { type FormEvent, useRef, useState } from "react";
import { Link, useLocation } from "wouter";
import { useAccion } from "../lib/api.ts";
import { reducirFoto, subirTicket } from "../lib/fotoDeTicket.ts";
import { Mascara } from "../lib/Mascara.tsx";
import { type Area, useAreas } from "../marco/areas.tsx";
import { useSesion } from "../sesion/SesionProvider.tsx";
import { Atras } from "../ui/Atras.tsx";
import { useAviso } from "../ui/Aviso.tsx";
import { Campo } from "../ui/Campo.tsx";
import { Dialogo } from "../ui/Dialogo.tsx";
import { Cargable } from "../ui/Estados.tsx";
import { Cancelada, useDinero } from "./dinero.tsx";
import { SinActualizar } from "./comun.tsx";
import { DetalleDeCuenta } from "./AmigosDetalle.tsx";
import { type CuentaDeAmigos, type LecturaDeAmigos, Portada, estadoDe, m, mensajeDe, rango, rutaDeAmigos, useQuien } from "./AmigosComun.tsx";
import { DibujoSinCuentas } from "./AmigosDibujos.tsx";
import "./tandas.css";
import "./amigos.css";

// Cuentas entre amigos: un viaje, una cena o un depa con gente que no usa Nodo. Aquí solo se lleva la cuenta; nadie recibe nada de Nodo.

/** La lista (`/a/:area/amigos`) y el detalle de una cuenta (`/a/:area/amigos/:grupo`). */
export function PaginaDeAmigos({ areaId, grupo }: { areaId: string; grupo?: string | undefined }) {
  const { areas } = useAreas();
  const area = areas.find((a) => a.area === areaId);
  if (!area || area.modulo !== "finanzas") {
    return (
      <div className="pagina">
        <div className="estado">
          <p>Esta página no existe, el área no es de Finanzas o no tienes acceso a ella.</p>
        </div>
      </div>
    );
  }
  return (
    <div className="pagina">
      <Amigos area={area} grupo={grupo} />
    </div>
  );
}

function Amigos({ area, grupo }: { area: Area; grupo: string | undefined }) {
  const lectura = useAccion<LecturaDeAmigos>("finanzas.ver_cuentas_de_amigos", { area: area.area });
  const [nueva, setNueva] = useState(false);
  const [, ir] = useLocation();
  const escribe = area.nivel !== "leer";
  const x = grupo ? lectura.datos?.cuentas.find((y) => y.grupo === grupo) : undefined;
  return (
    <div className="am">
      <Atras a={grupo ? rutaDeAmigos(area.area) : `/a/${area.area}`} nombre={grupo ? "Entre amigos" : area.nombre} />
      {!grupo && (
        <div className="cab-pagina">
          <h1 className="titulo-pagina">Entre amigos</h1>
          {escribe && lectura.datos?.area_al_dia && (
            <div className="botones">
              <button type="button" className="boton pri" onClick={() => setNueva(true)}>
                Nueva cuenta
              </button>
            </div>
          )}
        </div>
      )}
      <Cargable lectura={lectura} que={grupo ? "la cuenta" : "tus cuentas"}>
        {(d) => {
          if (!d.area_al_dia) return <SinActualizar area={area} alActualizar={lectura.recargar} />;
          if (grupo) {
            if (!x) return <NoExiste area={area} />;
            return <DetalleDeCuenta key={x.grupo} x={x} area={area} escribe={escribe} recargar={lectura.recargar} alQuitar={() => ir(rutaDeAmigos(area.area))} />;
          }
          return (
            <>
              {d.cuentas.length === 0 ? <SinCuentas escribe={escribe} alCrear={() => setNueva(true)} /> : <Lista area={area} cuentas={d.cuentas} />}
              <p className="pie-pagina">Nodo lleva la cuenta: no guarda el dinero ni le escribe a nadie. En tu gasto del mes cuenta solo tu parte.</p>
              {nueva && <NuevaCuenta area={area} alCerrar={() => setNueva(false)} alCrear={(id) => { setNueva(false); lectura.recargar(); ir(rutaDeAmigos(area.area, id)); }} />}
            </>
          );
        }}
      </Cargable>
    </div>
  );
}

function NoExiste({ area }: { area: Area }) {
  return (
    <div className="estado">
      <p className="estado-titulo">Esta cuenta no existe o ya se quitó.</p>
      <Link className="boton" href={rutaDeAmigos(area.area)}>
        Ver todas las cuentas
      </Link>
    </div>
  );
}

function SinCuentas({ escribe, alCrear }: { escribe: boolean; alCrear: () => void }) {
  return (
    <section className="hoja am-vacio" aria-label="Todavía no tienes cuentas entre amigos">
      <DibujoSinCuentas />
      <div>
        <h2>Todavía no tienes cuentas entre amigos</h2>
        <p className="gris">Para un viaje, una cena o el depa. Anotas lo que cada quien puso, Nodo dice quién le paga a quién con los menos pagos posibles, y tus amigos lo ven con un enlace, sin crear cuenta.</p>
        {escribe ? (
          <button type="button" className="boton pri" onClick={alCrear}>
            Abrir mi primera cuenta
          </button>
        ) : (
          <p className="gris">Quien administra el área puede abrirlas.</p>
        )}
      </div>
    </section>
  );
}

function Lista({ area, cuentas }: { area: Area; cuentas: CuentaDeAmigos[] }) {
  return (
    <ul className="am-lista" aria-label="Tus cuentas entre amigos">
      {cuentas.map((x) => (
        <li key={x.grupo}>
          <Tarjeta area={area} x={x} />
        </li>
      ))}
    </ul>
  );
}

function Tarjeta({ area, x }: { area: Area; x: CuentaDeAmigos }) {
  const e = estadoDe(x);
  const q = useQuien(x);
  const fechas = rango(x.desde, x.hasta);
  const otros = x.personas.filter((p) => !p.tuyo).map((p) => q.nombre(p.persona));
  return (
    <Link href={rutaDeAmigos(area.area, x.grupo)} className="am-tarjeta">
      <div className="am-portada">
        <Portada grupo={x.grupo} semilla={x.grupo} />
      </div>
      <div className="am-tarjeta-texto">
        <b>{x.nombre}</b>
        <small>{[fechas, `${x.personas.length} personas`].filter(Boolean).join(", ")}</small>
        <small className="am-gente">{otros.join(", ")}</small>
        <span className={`am-estado ${e.clase}`}>
          {e.texto}
          {e.monto > 0 && (
            <>
              {" "}
              <Mascara texto={m(e.monto)} />
            </>
          )}
        </span>
      </div>
    </Link>
  );
}

// ---------------------------------------------------------------- nueva cuenta

interface Fila { nombre: string; clave: number }

function NuevaCuenta({ area, alCerrar, alCrear }: { area: Area; alCerrar: () => void; alCrear: (grupo: string) => void }) {
  const { sesion } = useSesion();
  const yo = sesion.estado === "dentro" ? (sesion.yo.nombre ?? "").trim().split(/\s+/)[0] ?? "" : "";
  const [nombre, setNombre] = useState("");
  const [tuNombre, setTuNombre] = useState(yo);
  const clave = useRef(2);
  const [filas, setFilas] = useState<Fila[]>([{ nombre: "", clave: 0 }, { nombre: "", clave: 1 }]);
  const [desde, setDesde] = useState("");
  const [hasta, setHasta] = useState("");
  const [foto, setFoto] = useState<File | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const entrada = useRef<HTMLInputElement>(null);
  const avisar = useAviso();
  const [correr, confirmacion] = useDinero();
  async function crear(ev: FormEvent) {
    ev.preventDefault();
    if (ocupado) return;
    setError(null);
    const amigos = filas.map((f) => f.nombre.trim()).filter(Boolean);
    if (!nombre.trim()) return setError("Ponle un nombre a la cuenta, como «Fin de semana en la playa».");
    if (!tuNombre.trim()) return setError("Escribe tu nombre: así te verán tus amigos.");
    if (amigos.length === 0) return setError("Añade al menos a un amigo.");
    const todos = [tuNombre.trim(), ...amigos].map((n) => n.toLocaleLowerCase("es-MX"));
    if (new Set(todos).size !== todos.length) return setError("Dos personas no pueden llamarse igual. Añade una letra o un apellido.");
    if (desde && hasta && hasta < desde) return setError("No puede terminar antes de empezar.");
    setOcupado(true);
    try {
      const r = await correr<{ grupo: string }>("finanzas.crear_cuenta_de_amigos", { area: area.area, nombre: nombre.trim(), tu_nombre: tuNombre.trim(), amigos, ...(desde ? { desde } : {}), ...(hasta ? { hasta } : {}), motivo: "cuenta entre amigos nueva" });
      if (foto) {
        try {
          await subirTicket(r.grupo, await reducirFoto(foto));
        } catch (e) {
          avisar(`La cuenta se abrió, pero no se guardó la foto: ${e instanceof Error ? e.message : "intenta de nuevo"}.`);
          alCrear(r.grupo);
          return;
        }
      }
      avisar("Cuenta abierta");
      alCrear(r.grupo);
    } catch (e) {
      if (!(e instanceof Cancelada)) setError(mensajeDe(e));
    }
    setOcupado(false);
  }
  return (
    <Dialogo abierto onCerrar={alCerrar} titulo="Nueva cuenta" clase="ficha-tanda ficha-amigos" area="finanzas">
      <form className="ficha-tanda" onSubmit={(e) => void crear(e)} noValidate>
        <Campo etiqueta="Cómo se llama" value={nombre} maxLength={40} placeholder="Fin de semana en la playa" onChange={(e) => setNombre(e.target.value)} />
        <Campo etiqueta="Tu nombre" value={tuNombre} maxLength={30} ayuda="Así te verán tus amigos." onChange={(e) => setTuNombre(e.target.value)} />
        <fieldset className="am-grupo">
          <legend className="mini-titulo">Tus amigos</legend>
          {filas.map((f, k) => (
            <div className="fila-nombre am-fila-amigo" key={f.clave}>
              <input type="text" aria-label={`Nombre del amigo ${k + 1}`} value={f.nombre} maxLength={30} autoComplete="off" placeholder="Nombre" onChange={(e) => setFilas(filas.map((y) => (y.clave === f.clave ? { ...y, nombre: e.target.value } : y)))} />
              <button type="button" className="boton" aria-label={`Quitar al amigo ${k + 1}`} disabled={filas.length <= 1} onClick={() => setFilas(filas.filter((y) => y.clave !== f.clave))}>
                ×
              </button>
            </div>
          ))}
          <div className="acciones" style={{ justifyContent: "flex-start" }}>
            <button type="button" className="boton" disabled={filas.length >= 19} onClick={() => setFilas([...filas, { nombre: "", clave: clave.current++ }])}>
              Añadir amigo
            </button>
          </div>
        </fieldset>
        <div className="am-dos">
          <Campo etiqueta="Del (opcional)" type="date" value={desde} onChange={(e) => setDesde(e.target.value)} />
          <Campo etiqueta="Al (opcional)" type="date" value={hasta} onChange={(e) => setHasta(e.target.value)} />
        </div>
        <div className="am-foto-campo">
          <span className="mini-titulo">Foto (opcional)</span>
          <div className="botones">
            <button type="button" className="boton" onClick={() => entrada.current?.click()}>
              {foto ? "Cambiar foto" : "Elegir foto"}
            </button>
            {foto && <small className="chica">{foto.name}</small>}
          </div>
          <input ref={entrada} type="file" accept="image/*" hidden onChange={(e) => setFoto(e.currentTarget.files?.[0] ?? null)} />
        </div>
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        <div className="acciones">
          <button type="button" className="boton" onClick={alCerrar}>
            Cancelar
          </button>
          <button type="submit" className="boton pri" disabled={ocupado}>
            Abrir cuenta
          </button>
        </div>
      </form>
      {confirmacion}
    </Dialogo>
  );
}
