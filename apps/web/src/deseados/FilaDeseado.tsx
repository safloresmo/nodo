import { resolverMarca } from "@nodo/core";
import { type FormEvent, useState } from "react";
import { fotoCambio, useFotoDeAuto } from "../auto/Dibujo.tsx";
import "../regalos/regalos.css";
import { Objeto } from "../ui/objetos/Objeto.tsx";
import { objetoDeMovimiento } from "../ui/objetos/nombres.ts";
import { Campo } from "../ui/Campo.tsx";
import { CampoDeFoto } from "../ui/CampoDeFoto.tsx";
import { FotoDeRegistro } from "../ui/FotoDeRegistro.tsx";
import { LogoDeMarca } from "../ui/LogoDeMarca.tsx";
import { reducirFoto, subirTicket } from "../lib/fotoDeTicket.ts";
import { montoTexto } from "../lib/formato.ts";
import { Mascara } from "../lib/Mascara.tsx";
import { PALABRA } from "../lib/oculto.ts";
import { useOculto } from "../lib/useOculto.ts";

export interface Fila {
  deseado: string;
  version: number;
  cosa: string;
  prioridad: string | null;
  precio: string | null;
  normal: string | null;
  moneda: string;
  tienda: string | null;
  para: string | null;
  cuando: string | null;
  enlace: string | null;
  con_foto: boolean;
  descuento: number | null;
  objetivo: string | null;
  llego_al_objetivo: boolean;
  precio_sin_confirmar: boolean;
  ahorrado?: string;
  falta?: string | null;
}

export const PRIORIDADES = ["Alta", "Media", "Baja"] as const;
const dinero = (monto: string, moneda: string) => montoTexto(monto, moneda);
const https = (u: string | null): u is string => Boolean(u && /^https:\/\//i.test(u));

interface Props {
  d: Fila;
  /** Por ciento que bajó contra el precio anterior visto, si bajó. */
  bajo: number | null;
  escribe: boolean;
  ocupado: boolean;
  editando: boolean;
  alPrioridad: (p: string | null) => void;
  alFoto: (url: string) => Promise<boolean>;
  alComprado: () => void;
  alDescartar: () => void;
  alPrecio: () => void;
  /** «20 horas de tu trabajo» y lo que abre; null si esta persona no las ve. */
  horas?: { texto: string; abrir: () => void } | null;
  /** El formulario del precio de hoy, que vive en el panel. */
  precio: React.ReactNode;
}

/** Un deseo: foto cuadrada, lo que cuesta, la tienda, la prioridad a un toque y el enlace a la tienda. */
export function FilaDeseado({ d, bajo, escribe, ocupado, editando, alPrioridad, alFoto, alComprado, alDescartar, alPrecio, horas, precio }: Props) {
  const oculto = useOculto();
  const [pidiendoFoto, setPidiendoFoto] = useState(false);
  const [foto2, setFoto] = useState("");
  const [archivo, setArchivo] = useState<File | null>(null);
  const [falloFoto, setFalloFoto] = useState<string | null>(null);
  const propia = useFotoDeAuto(d.deseado, false);
  const marca = resolverMarca(null, d.tienda, d.enlace && https(d.enlace) ? new URL(d.enlace).hostname : null);

  async function guardarFoto(ev: FormEvent) {
    ev.preventDefault();
    setFalloFoto(null);
    if (archivo) {
      try {
        await subirTicket(d.deseado, await reducirFoto(archivo));
        fotoCambio(d.deseado);
        setPidiendoFoto(false);
        setArchivo(null);
      } catch (x) {
        setFalloFoto(x instanceof Error ? x.message : "No se pudo guardar la foto.");
      }
      return;
    }
    if (foto2.trim() && (await alFoto(foto2.trim()))) {
      setPidiendoFoto(false);
      setFoto("");
    }
  }

  const objeto = ((o) => (o === "monedas" ? "bolsa" : o))(objetoDeMovimiento(null, d.cosa));
  const abrir = https(d.enlace) ? d.enlace : null;
  const foto = propia ? (
    <img src={propia} alt={d.cosa} className="des-foto-propia" loading="lazy" />
  ) : d.con_foto ? (
    <FotoDeRegistro registro={d.deseado} campo="foto" alt={d.cosa} version={d.version} puedeReintentar={escribe} proporcion="1 / 1" ajuste="contain" />
  ) : null;

  return (
    <li className="des-fila">
      <div className="des-cabeza">
        {foto ? (
          <span className="des-foto">{abrir ? <a href={abrir} target="_blank" rel="noopener noreferrer" aria-label={`Abrir ${d.cosa} en la tienda`}>{foto}</a> : foto}</span>
        ) : escribe ? (
          <button type="button" className="des-foto des-sin-foto dibujo" onClick={() => setPidiendoFoto((v) => !v)} aria-expanded={pidiendoFoto} aria-label={`Poner foto: ${d.cosa}`} title="Poner foto">
            <Objeto que={objeto} />
          </button>
        ) : (
          <span className="des-foto des-sin-foto dibujo" role="img" aria-label="Sin foto"><Objeto que={objeto} /></span>
        )}
        <div className="des-texto">
          <strong className="des-nombre">{d.cosa}</strong>
          <span className="des-precio">
            {d.precio === null ? <span className="gris">sin precio</span> : <b>{dinero(d.precio, d.moneda)}</b>}
            {d.descuento !== null && <span className="des-desc">{`−${Math.round(d.descuento)} %`}</span>}
            {d.descuento !== null && d.normal && <s className="gris">{dinero(d.normal, d.moneda)}</s>}
          </span>
          {horas && (
            <button type="button" className="des-horas" onClick={horas.abrir}>
              <Mascara texto={oculto ? PALABRA : horas.texto} /> de tu trabajo
            </button>
          )}
          {bajo !== null && <span className="des-desc">{`Bajó ${bajo} % desde la última vez`}</span>}
          {d.llego_al_objetivo && <span className="des-objetivo">Llegó a tu precio</span>}
          {d.objetivo && !d.llego_al_objetivo && <span className="gris">{`Te aviso si baja a ${dinero(d.objetivo, d.moneda)}`}</span>}
          {d.precio_sin_confirmar && <span className="aviso-precio">Precio sin confirmar</span>}
          <span className="des-tienda gris">
            {d.tienda && <LogoDeMarca clave={marca?.clave} nombre={d.tienda} tamano="chico" />}
            {[d.tienda, d.para].filter(Boolean).join(" · ") || "Sin tienda"}
          </span>
        </div>
      </div>
        <span className="des-info">
          {abrir && (
            <a className="des-ver" href={abrir} target="_blank" rel="noopener noreferrer">
              Ver en la tienda
            </a>
          )}
          {escribe ? (
            <select className="des-prio" aria-label={`Prioridad de ${d.cosa}`} value={d.prioridad ?? ""} disabled={ocupado} onChange={(e) => alPrioridad(e.target.value || null)}>
              <option value="">Prioridad</option>
              {PRIORIDADES.map((p) => (
                <option key={p} value={p}>{`Prioridad ${p.toLowerCase()}`}</option>
              ))}
            </select>
          ) : (
            d.prioridad && <span className="gris">{`Prioridad ${d.prioridad.toLowerCase()}`}</span>
          )}
        </span>
      {pidiendoFoto && (
        <form className="des-editor" onSubmit={(ev) => void guardarFoto(ev)}>
          <CampoDeFoto etiqueta="Tu foto (cámara o galería)" archivo={archivo} alElegir={setArchivo} />
          {falloFoto && <p role="alert" className="gris">{falloFoto}</p>}
          <Campo etiqueta="O la dirección de una foto" type="url" inputMode="url" autoCapitalize="none" value={foto2} onChange={(e) => setFoto(e.target.value)} placeholder="https://…/foto.jpg" maxLength={2000} ayuda="Mantén pulsada la foto en la tienda y copia su dirección." />
          <div className="des-acciones">
            <button type="submit" className="boton pri" disabled={(!foto2.trim() && !archivo) || ocupado}>
              Guardar foto
            </button>
            <button type="button" className="boton" onClick={() => setPidiendoFoto(false)}>
              Cancelar
            </button>
          </div>
        </form>
      )}
      {escribe && (
        <div className="des-acciones">
          {foto && (
            <button type="button" className="boton" onClick={() => setPidiendoFoto((v) => !v)} aria-expanded={pidiendoFoto} aria-label={`Cambiar foto: ${d.cosa}`}>
              Cambiar foto
            </button>
          )}
          <button type="button" className="boton pri" disabled={ocupado} onClick={alComprado} aria-label={`Lo compré: ${d.cosa}`}>
            Lo compré
          </button>
          <button type="button" className="boton" disabled={ocupado} onClick={alPrecio} aria-expanded={editando} aria-label={`Anotar precio: ${d.cosa}`}>
            Precio
          </button>
          <button type="button" className="boton" disabled={ocupado} onClick={alDescartar} aria-label={`Descartar: ${d.cosa}`}>
            Descartar
          </button>
        </div>
      )}
      {editando && precio}
    </li>
  );
}
