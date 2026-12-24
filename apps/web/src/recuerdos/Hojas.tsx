import { type FormEvent, type ReactNode, useRef, useState } from "react";
import { Link } from "wouter";
import { reducirFoto, vistaPrevia } from "../lib/fotoDeTicket.ts";
import { useAviso } from "../ui/Aviso.tsx";
import { Dialogo } from "../ui/Dialogo.tsx";
import { Cargable } from "../ui/Estados.tsx";
import { escribir, guardarFoto, mensajeDe, useCuenta, useDia } from "./cambios.ts";
import { direccionDeFoto, diaLargo } from "./datos.ts";

// Las hojas de Recuerdos: el día (su línea, su foto y lo que pasó en otras áreas) y quién lo ve. Escriben con las acciones del módulo;
// las reglas las pone el servidor.

const MAX = 280;

function Hoja({ abierto, onCerrar, titulo, children }: { abierto: boolean; onCerrar: () => void; titulo: string; children: ReactNode }) {
  return (
    <Dialogo abierto={abierto} onCerrar={onCerrar} titulo={titulo} clase="re-hoja" area="recuerdos">
      {children}
    </Dialogo>
  );
}

export function HojaDelDia({ dia, onCerrar }: { dia: string | null; onCerrar: () => void }) {
  return (
    <Hoja abierto={dia !== null} onCerrar={onCerrar} titulo={dia ? diaLargo(dia) : "Recuerdos"}>
      {dia && <ContenidoDelDia dia={dia} onCerrar={onCerrar} />}
    </Hoja>
  );
}

function ContenidoDelDia({ dia, onCerrar }: { dia: string; onCerrar: () => void }) {
  const lectura = useDia(dia);
  return (
    <Cargable lectura={lectura} que="el día">
      {(d) => (
        <>
          <FormularioDelDia dia={dia} recuerdo={d.recuerdo} onCerrar={onCerrar} />
          {d.de_otras_areas.length > 0 && (
            <section className="re-otras" aria-labelledby="re-otras-titulo">
              <h3 id="re-otras-titulo">Ese día, en tus otras áreas</h3>
              <ul>
                {d.de_otras_areas.map((o, i) => (
                  <li key={i}>
                    <Link href={o.ir}>{o.texto}</Link>
                    <small>{o.area_nombre}</small>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </>
      )}
    </Cargable>
  );
}

function FormularioDelDia({ dia, recuerdo, onCerrar }: { dia: string; recuerdo: { id: string; texto: string; foto: boolean } | null; onCerrar: () => void }) {
  const avisar = useAviso();
  const rev = useCuenta();
  const entrada = useRef<HTMLInputElement>(null);
  const [texto, setTexto] = useState(recuerdo?.texto ?? "");
  const [foto, setFoto] = useState<Blob | "quitar" | null>(null);
  const [vista, setVista] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const hay = foto === "quitar" ? false : foto !== null || recuerdo?.foto === true;

  async function elegir(archivo: File | undefined) {
    if (!archivo) return;
    setError(null);
    try {
      const blob = await reducirFoto(archivo);
      setVista(await vistaPrevia(blob));
      setFoto(blob);
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudo abrir esa imagen.");
    } finally {
      if (entrada.current) entrada.current.value = "";
    }
  }

  async function guardar(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setOcupado(true);
    try {
      const r = await escribir<{ recuerdo: { id: string } }>("recuerdos.anotar_dia", { texto: texto.trim(), fecha: dia });
      const falla = foto === null ? null : await guardarFoto(r.recuerdo.id, foto);
      avisar(falla ? `Guardado, pero ${falla.charAt(0).toLowerCase()}${falla.slice(1)}` : "Guardado");
      onCerrar();
    } catch (x) {
      setError(mensajeDe(x));
      setOcupado(false);
    }
  }

  async function quitar() {
    if (!recuerdo) return;
    setOcupado(true);
    try {
      await escribir("recuerdos.quitar_dia", { recuerdo: recuerdo.id });
      avisar("Quitado");
      onCerrar();
    } catch (x) {
      setError(mensajeDe(x));
      setOcupado(false);
    }
  }

  return (
    <form className="re-formulario" onSubmit={guardar}>
      <label className="campo">
        <span>¿Qué pasó este día?</span>
        <textarea value={texto} onChange={(e) => setTexto(e.target.value)} rows={3} maxLength={MAX} required placeholder="Comimos con mi abuela" />
        <small className="gris">{texto.length} de {MAX}. Una línea basta; si ya había una, esta la corrige.</small>
      </label>
      <div className="re-foto">
        {hay && (vista && foto !== "quitar" ? <img src={vista} alt="Tu foto nueva" /> : recuerdo?.foto && foto !== "quitar" ? <img src={direccionDeFoto(recuerdo.id, rev)} alt="Tu foto de ese día" /> : null)}
        <div className="re-foto-botones">
          <button type="button" className="boton" onClick={() => entrada.current?.click()}>
            {hay ? "Cambiar foto" : "Añadir foto"}
          </button>
          {hay && (
            <button type="button" className="boton texto" onClick={() => (setVista(null), setFoto(recuerdo?.foto ? "quitar" : null))}>
              Quitar foto
            </button>
          )}
        </div>
        <input ref={entrada} type="file" accept="image/*" hidden onChange={(e) => void elegir(e.target.files?.[0])} aria-label="Elegir una foto" />
        <small className="gris">Solo la ves tú.</small>
      </div>
      {error && (
        <p role="alert" className="re-error">
          {error}
        </p>
      )}
      <div className="acciones">
        {recuerdo && (
          <button type="button" className="boton texto" disabled={ocupado} onClick={() => void quitar()}>
            Quitar este día
          </button>
        )}
        <button type="button" className="boton" onClick={onCerrar}>
          Cancelar
        </button>
        <button type="submit" className="boton pri" disabled={ocupado || texto.trim() === ""}>
          {ocupado ? "Guardando…" : "Guardar"}
        </button>
      </div>
    </form>
  );
}

// ---------- quién lo ve ----------

export function HojaDePrivacidad({ abierta, recordatorio, abierto, onCerrar }: { abierta: boolean; recordatorio: boolean; abierto: boolean; onCerrar: () => void }) {
  return (
    <Hoja abierto={abierto} onCerrar={onCerrar} titulo="Quién ve tus recuerdos">
      <FormularioDePrivacidad abierta={abierta} recordatorio={recordatorio} onCerrar={onCerrar} />
    </Hoja>
  );
}

function FormularioDePrivacidad({ abierta, recordatorio, onCerrar }: { abierta: boolean; recordatorio: boolean; onCerrar: () => void }) {
  const avisar = useAviso();
  const [llaves, setLlaves] = useState(abierta);
  const [noche, setNoche] = useState(recordatorio);
  const [ocupado, setOcupado] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function guardar(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setOcupado(true);
    try {
      if (llaves !== abierta) await escribir("recuerdos.abrir_recuerdos_a_llaves", { abierta: llaves });
      if (noche !== recordatorio) await escribir("recuerdos.ajustar_recordatorio", { activo: noche });
      avisar(llaves && llaves !== abierta ? "Tus llaves y conexiones ya pueden ver Recuerdos" : "Guardado");
      onCerrar();
    } catch (x) {
      setError(mensajeDe(x));
      setOcupado(false);
    }
  }
  return (
    <form className="re-formulario" onSubmit={guardar}>
      <p>Recuerdos es solo tuyo: no se comparte con quienes comparten tus áreas ni con nadie más. Lo que se completa solo con tus otras áreas se lee de ellas y no se copia aquí.</p>
      <label className="re-casilla">
        <input type="checkbox" checked={llaves} onChange={(e) => setLlaves(e.target.checked)} />
        <span>
          Abrir a mis llaves y conexiones
          <small>Si lo activas, las llaves y conexiones que tú creaste podrán leer y anotar tus líneas, sin tus fotos. Los widgets y los enlaces públicos nunca.</small>
        </span>
      </label>
      <label className="re-casilla">
        <input type="checkbox" checked={noche} onChange={(e) => setNoche(e.target.checked)} />
        <span>
          Recordarme en la noche
          <small>En «Hoy», desde las 8 de la noche, si ese día aún no escribes nada. Sin rachas ni reproches.</small>
        </span>
      </label>
      {error && (
        <p role="alert" className="re-error">
          {error}
        </p>
      )}
      <div className="acciones">
        <button type="button" className="boton" onClick={onCerrar}>
          Cancelar
        </button>
        <button type="submit" className="boton pri" disabled={ocupado}>
          {ocupado ? "Guardando…" : "Guardar"}
        </button>
      </div>
    </form>
  );
}
