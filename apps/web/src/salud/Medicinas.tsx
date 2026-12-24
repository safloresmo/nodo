import { type CSSProperties, type FormEvent, useEffect, useRef, useState } from "react";
import { COLORES_DE_MEDICINA, FORMAS_DE_MEDICINA, DIAS_DE_SEMANA, MAX_HORARIOS, MOMENTOS_DE_TOMA, alcance, escribirHorario, horaCorta } from "@nodo/core";
import { fotoCambio, useFotoDeAuto } from "../auto/Dibujo.tsx";
import { Recorte } from "../auto/Recorte.tsx";
import { Link } from "wouter";
import { ErrorDeAccion, accion, useAccion } from "../lib/api.ts";
import { reducirFoto, subirTicket, vistaPrevia } from "../lib/fotoDeTicket.ts";
import { hoyLocal } from "../lib/formato.ts";
import { Mascara } from "../lib/Mascara.tsx";
import { PALABRA } from "../lib/oculto.ts";
import { useOculto } from "../lib/useOculto.ts";
import { type Area, useAreas } from "../marco/areas.tsx";
import { useNivel } from "../tablero/nivel.ts";
import { Atras } from "../ui/Atras.tsx";
import { useAviso } from "../ui/Aviso.tsx";
import { Campo, Selector } from "../ui/Campo.tsx";
import { Dialogo } from "../ui/Dialogo.tsx";
import { Cargable } from "../ui/Estados.tsx";
import { avisarCambioDeSalud, coleccionDe, esSalud, useCambiosDeSalud, useResumen, type ItemDeAgenda, type ResumenSalud } from "./datos.ts";
import { COLORES, Pastilla, cantidadTexto, colorDe, estiloDeBlister, piezasTexto, tono } from "./MedicinasDibujos.tsx";
import { SugerirGenerico } from "./Generico.tsx";
import "./salud.css";
import "./medicinas.css";

interface Programa {
  hora: string;
  momento: string;
}
interface Alcance {
  dias: number | null;
  hasta: string | null;
  se_acaba: string | null;
  termina_antes: boolean;
  sobran: number;
  sin_tomas: boolean;
}
interface Medicina {
  registro: string;
  version: number;
  nombre: string;
  forma: string | null;
  color: string | null;
  trae: number | null;
  quedan: number | null;
  por_toma: number | null;
  horarios: Programa[];
  dias: string[] | null;
  desde: string | null;
  hasta: string | null;
  avisar_dias: number | null;
  nota: string | null;
  activa: boolean;
  de_agenda: string | null;
  programa: string;
  alcance: Alcance;
  toca_surtir: boolean;
}
interface Toma {
  medicina: string;
  nombre: string;
  fecha: string;
  hora: string;
  momento: string;
  cantidad: number;
  estado: "pendiente" | "tomada" | "omitida";
  toma: string | null;
  tomada_en: string | null;
}
interface Resumen {
  disponible: boolean;
  hoy: string;
  medicinas: Medicina[];
  tomas_hoy: Toma[];
  tomas_ayer: Toma[];
  surtir: { medicina: string; nombre: string; quedan: number | null; dias: number | null; hasta: string | null; se_acaba: string | null; despues: { nombre: string; se_acaba: string } | null } | null;
}

const MOTIVO = "desde la web";
const dia = (iso: string, mes = false) => new Intl.DateTimeFormat("es-MX", mes ? { day: "numeric", month: "long", timeZone: "UTC" } : { weekday: "long", day: "numeric", timeZone: "UTC" }).format(new Date(`${iso}T00:00:00Z`));
const aNumero = (t: string): number | undefined => {
  const n = Number(t.trim().replace(",", "."));
  return t.trim() && Number.isFinite(n) ? n : undefined;
};
const mensajeDe = (e: unknown) => (e instanceof ErrorDeAccion ? (e.codigo === "no_disponible" ? "Sin conexión: esto necesita señal." : e.message) : "No se pudo. Inténtalo otra vez.");
const horaLocal = (instante: string | null) => (instante ? new Intl.DateTimeFormat("es-MX", { hour: "numeric", minute: "2-digit", hourCycle: "h23" }).format(new Date(instante)) : "");
const porDia = ["una", "dos", "tres", "cuatro", "cinco", "seis"];

/** La ruta «Medicinas»: busca el área y, si no es de Salud o no existe, lo dice. */
export function MedicinasDeArea({ areaId }: { areaId: string }) {
  const { areas } = useAreas();
  const area = areas.find((a) => a.area === areaId);
  if (!area || !esSalud(area)) {
    return (
      <div className="pagina">
        <div className="estado">
          <p>Esta área no existe, no es de Salud o no tienes acceso a ella.</p>
        </div>
      </div>
    );
  }
  return <Pagina area={area} />;
}

function Pagina({ area }: { area: Area }) {
  const lectura = useAccion<Resumen>("salud.resumen_medicinas", { area: area.area });
  useCambiosDeSalud(lectura.recargar);
  return (
    <div className="pagina medicinas-pagina" data-area="salud">
      <Atras a={`/a/${area.area}/salud/hoy`} nombre={area.nombre} />
      <Cargable lectura={lectura} que="tus medicinas">
        {(r) => <Contenido area={area} r={r} />}
      </Cargable>
    </div>
  );
}

function Contenido({ area, r }: { area: Area; r: Resumen }) {
  const { escribe, define } = useNivel(area.area);
  const { recargar } = useAreas();
  const avisar = useAviso();
  const oculto = useOculto();
  const [editando, setEditando] = useState<{ medicina?: Medicina; inicial?: Partial<Borrador>; deAgenda?: string; enfocar?: "quedan" } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState<string | null>(null);
  const [corregir, setCorregir] = useState<Medicina | null>(null);
  const agenda = useResumen<ResumenSalud>(area.area, ["agenda"]);
  const casa = useCasa(area);

  async function activar() {
    setOcupado("activar");
    try {
      await accion("salud.actualizar_salud", { area: area.area, motivo: MOTIVO });
      await recargar();
      avisarCambioDeSalud();
    } catch (e) {
      setError(mensajeDe(e));
    }
    setOcupado(null);
  }

  if (!r.disponible) {
    return (
      <>
        <div className="cab-pagina">
          <h1 className="titulo-pagina">Medicinas</h1>
        </div>
        <section className="hoja">
          <h2>Medicinas todavía no está en esta área</h2>
          <p className="gris">{define ? "Ponla al día para llevar la cuenta de lo que tomas y de cuánto te queda. No cambia nada de lo que ya tienes." : "Quien administra esta área puede ponerla al día para usar Medicinas."}</p>
          {error && <p className="error-formulario" role="alert">{error}</p>}
          {define && (
            <div className="botones">
              <button type="button" className="boton pri" disabled={ocupado !== null} onClick={() => void activar()}>
                Activar Medicinas
              </button>
            </div>
          )}
        </section>
        <Pie />
      </>
    );
  }

  const medicinas = r.medicinas;
  const tomadas = r.tomas_hoy.filter((t) => t.estado === "tomada").length;
  const porHorario = (tomas: Toma[]) => {
    const grupos = new Map<string, Toma[]>();
    for (const t of tomas) grupos.set(`${t.hora}|${t.momento}`, [...(grupos.get(`${t.hora}|${t.momento}`) ?? []), t]);
    return [...grupos];
  };
  const deAgenda = new Set(medicinas.map((m) => m.de_agenda).filter(Boolean));
  const porPasar = (agenda.datos?.agenda ?? []).filter((i: ItemDeAgenda) => i.tipo === "Medicamento" && !deAgenda.has(i.registro));

  async function marcar(t: Toma, omitida = false) {
    setOcupado(`${t.medicina}|${t.fecha}|${t.hora}`);
    setError(null);
    try {
      const h = await accion<{ toma: string; corregir_cuenta: boolean }>("salud.marcar_toma", { area: area.area, medicina: t.medicina, hora: t.hora, fecha: t.fecha, omitida, motivo: MOTIVO });
      avisarCambioDeSalud();
      if (h.corregir_cuenta) setCorregir(medicinas.find((m) => m.registro === t.medicina) ?? null);
      avisar(omitida ? "Anotada como omitida" : "Toma marcada", async () => {
        try {
          await accion("salud.deshacer_toma", { area: area.area, toma: h.toma, motivo: MOTIVO });
          avisarCambioDeSalud();
          setCorregir(null);
        } catch (e) {
          avisar(mensajeDe(e));
        }
      });
    } catch (e) {
      setError(mensajeDe(e));
    }
    setOcupado(null);
  }
  async function quitar(t: Toma) {
    setOcupado(`${t.medicina}|${t.fecha}|${t.hora}`);
    setError(null);
    try {
      await accion("salud.deshacer_toma", { area: area.area, toma: t.toma, motivo: MOTIVO });
      avisarCambioDeSalud();
    } catch (e) {
      setError(mensajeDe(e));
    }
    setOcupado(null);
  }

  const fila = (t: Toma) => {
    const m = medicinas.find((x) => x.registro === t.medicina);
    const clave = `${t.medicina}|${t.fecha}|${t.hora}`;
    const hecha = t.estado !== "pendiente";
    return (
      <div key={clave} className="toma-fila">
        <button type="button" className="sal-casilla toma" aria-pressed={t.estado === "tomada"} data-omitida={t.estado === "omitida" || undefined} disabled={!escribe || ocupado === clave} onClick={() => void (hecha ? quitar(t) : marcar(t))} aria-label={oculto ? `Toma de las ${horaCorta(t.hora)}: ${t.estado}` : `${t.nombre}, ${t.estado === "tomada" ? "tomada" : t.estado === "omitida" ? "omitida" : "sin marcar"}. ${hecha ? "Quitar la marca" : "Marcar como tomada"}`}>
          <Pastilla forma={oculto ? "Redonda" : m?.forma} color={oculto ? "Blanco" : m?.color} />
          <span className="sal-casilla-texto">
            <Mascara texto={oculto ? PALABRA : t.nombre} />
            <small>{piezasTexto(m?.forma, t.cantidad)}</small>
          </span>
          <span className="hora">{t.estado === "omitida" ? "Omitida" : t.estado === "tomada" ? horaLocal(t.tomada_en) : ""}</span>
          <span className="sal-tilde" aria-hidden="true" />
        </button>
        {!hecha && escribe && (
          <button type="button" className="boton omitir" disabled={ocupado === clave} onClick={() => void marcar(t, true)} aria-label={oculto ? `Omitir la toma de las ${horaCorta(t.hora)}` : `La omití: ${t.nombre}`}>
            La omití
          </button>
        )}
      </div>
    );
  };

  return (
    <>
      <div className="cab-pagina">
        <h1 className="titulo-pagina">Medicinas</h1>
        <div className="botones">
          <Link href={`/a/${area.area}/salud/botiquin`} className="boton">
            Mi botiquín
          </Link>
          {escribe && (
            <button type="button" className="boton pri" onClick={() => setEditando({})}>
              Añadir medicina
            </button>
          )}
        </div>
      </div>
      {error && <p className="error-formulario" role="alert">{error}</p>}
      {corregir && escribe && (
        <p className="medicinas-corregir" role="status">
          Ya no quedaban piezas de <Mascara texto={oculto ? PALABRA : corregir.nombre} /> en la cuenta. Si tienes más, corrige cuántas quedan.{" "}
          <button type="button" className="boton" onClick={() => setEditando({ medicina: corregir, enfocar: "quedan" })}>
            Corregir la cuenta
          </button>
        </p>
      )}
      {medicinas.length === 0 ? (
        <section className="hoja vacio-medicinas">
          <h2>Aún no tienes medicinas</h2>
          <p className="gris">Añade una con su caja y sus horarios: Nodo lleva la cuenta de las tomas y de cuántos días te alcanza.</p>
        </section>
      ) : (
        <div className="doce">
          <section className="hoja" style={{ "--n": r.surtir ? 7 : 12 } as CSSProperties}>
            <h2>
              Tomas de hoy <span>{r.tomas_hoy.length ? `${tomadas} de ${r.tomas_hoy.length}` : ""}</span>
            </h2>
            {r.tomas_hoy.length === 0 && r.tomas_ayer.length === 0 ? (
              <p className="gris">Hoy no te toca ninguna toma.</p>
            ) : (
              <div className="tomas">
                {r.tomas_ayer.length > 0 && (
                  <div>
                    <h3>De ayer, aún se pueden marcar</h3>
                    {r.tomas_ayer.map(fila)}
                  </div>
                )}
                {porHorario(r.tomas_hoy).map(([k, tomas]) => (
                  <div key={k}>
                    <h3>
                      {tomas[0]!.momento}, {horaCorta(tomas[0]!.hora)}
                    </h3>
                    {tomas.map(fila)}
                  </div>
                ))}
              </div>
            )}
          </section>
          {r.surtir && <Surtir area={area} r={r} medicinas={medicinas} escribe={escribe} casa={casa} />}
        </div>
      )}
      {medicinas.length > 0 && (
        <div className="medicinas" data-n={medicinas.length}>
          {medicinas.map((m) => (
            <Tarjeta key={m.registro} m={m} escribe={escribe} editar={() => setEditando({ medicina: m })} />
          ))}
        </div>
      )}
      {escribe && porPasar.length > 0 && (
        <section className="hoja pasar-a-medicinas">
          <h2>Medicamentos de tu agenda</h2>
          <p className="gris">Pásalos a Medicinas uno por uno. En la agenda no se borra nada; ahí dejan de avisarte para que no te llegue doble.</p>
          <ul className="sal-agenda">
            {porPasar.map((i) => (
              <li key={i.registro}>
                <span className="sal-agenda-texto">
                  <strong><Mascara texto={oculto ? PALABRA : i.que} /></strong>
                  <small>{i.hora ? `a las ${horaCorta(i.hora)}` : "sin hora"}</small>
                </span>
                <button type="button" className="boton" onClick={() => setEditando({ deAgenda: i.registro, inicial: { nombre: i.que, horas: [{ hora: i.hora ?? "08:00", momento: "Otro" }], nota: i.detalle ?? "" } })}>
                  Pasar a Medicinas
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
      <Pie />
      {editando && <Editor area={area} medicina={editando.medicina} inicial={editando.inicial} deAgenda={editando.deAgenda} enfocar={editando.enfocar} alCerrar={() => setEditando(null)} />}
    </>
  );
}

const Pie = () => (
  <div className="medicinas-pie">
    <p className="pie-pagina">Nodo lleva la cuenta de lo que tú anotas. No receta ni cambia dosis.</p>
    <p className="pie-pagina">Las tomas del día salen en tu resumen de la mañana y en Hoy; Nodo no avisa a la hora exacta de cada toma.</p>
  </div>
);

/** Una Casa donde esta persona puede escribir, para mandar al súper lo que toca surtir. */
export function useCasa(area: Area): Area | null {
  const { areas } = useAreas();
  const casas = areas.filter((a) => a.modulo === "casa" && (a.nivel === "datos" || a.nivel === "definicion"));
  return casas.find((a) => a.espacio_id === area.espacio_id) ?? casas[0] ?? null;
}

function Foto({ m, clase, oculto }: { m: Pick<Medicina, "registro" | "forma" | "color">; clase?: string; oculto: boolean }) {
  const foto = useFotoDeAuto(m.registro, false);
  const [rota, setRota] = useState<string | null>(null);
  if (oculto) return <Pastilla forma="Redonda" color="Blanco" />;
  if (foto && rota !== foto) return <img className={clase ?? "caja-foto"} src={foto} alt="Foto de la caja" decoding="async" onError={() => setRota(foto)} />;
  return <Pastilla forma={m.forma} color={m.color} />;
}
const conFoto = (clase: string, hay: boolean) => (hay ? `${clase} foto-caja` : clase);
function useHayFoto(id: string): boolean {
  return useFotoDeAuto(id, false) !== null;
}

function Surtir({ area, r, medicinas, escribe, casa }: { area: Area; r: Resumen; medicinas: Medicina[]; escribe: boolean; casa: Area | null }) {
  const s = r.surtir!;
  const m = medicinas.find((x) => x.registro === s.medicina)!;
  const oculto = useOculto();
  const avisar = useAviso();
  const [otra, setOtra] = useState(false);
  const [cantidad, setCantidad] = useState("");
  const [confirmando, setConfirmando] = useState(false);
  const [ocupado, setOcupado] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const hayFoto = useHayFoto(m.registro) && !oculto;
  const nombre = <Mascara texto={oculto ? PALABRA : s.nombre} />;
  const quedan = s.quedan ?? 0;

  async function surtir() {
    const c = otra ? aNumero(cantidad) : undefined;
    if (otra && (c === undefined || c < 0.5 || c > 1000 || (c * 2) % 1 !== 0)) return setError("Escribe cuántas piezas surtiste, de media en media.");
    setOcupado(true);
    setError(null);
    try {
      const h = await accion<{ quedan: number; sumadas: number }>("salud.surtir_medicina", { area: area.area, medicina: s.medicina, ...(c ? { cantidad: c } : {}), motivo: MOTIVO });
      avisarCambioDeSalud();
      setOtra(false);
      setCantidad("");
      avisar(`Sumé ${cantidadTexto(h.sumadas)} ${h.sumadas === 1 ? "pieza" : "piezas"}`);
    } catch (e) {
      setError(mensajeDe(e));
    }
    setOcupado(false);
  }
  async function alSuper() {
    if (!casa) return;
    if (casa.compartida && !confirmando) return setConfirmando(true);
    setOcupado(true);
    setError(null);
    try {
      const h = await accion<{ repetido: boolean }>("casa.anadir_al_super", { area: casa.area, cosa: s.nombre, lugar: "Farmacia", motivo: MOTIVO });
      avisar(h.repetido ? "Ya estaba en el súper" : "Añadido al súper");
    } catch (e) {
      setError(mensajeDe(e));
    }
    setConfirmando(false);
    setOcupado(false);
  }

  return (
    <section className="hoja surtir" style={{ "--n": 5 } as CSSProperties}>
      <h2 style={{ margin: 0 }}>Toca surtir</h2>
      <div className={conFoto("surtir-foto", hayFoto)}>
        <Foto m={m} oculto={oculto} />
      </div>
      <div>
        <p className="dicho">
          {nombre} {s.hasta ? `te alcanza hasta el ${dia(s.hasta)}` : "ya no te alcanza para hoy"}
        </p>
        <p className="gris" style={{ marginTop: 6 }}>
          Quedan {piezasTexto(m.forma, quedan)} y tomas {porDia[m.horarios.length - 1] ?? m.horarios.length} al día{m.dias && m.dias.length < 7 ? ` (${m.dias.join(", ")})` : ""}.
          {s.despues && (
            <>
              {" "}
              Después sigue <Mascara texto={oculto ? PALABRA : s.despues.nombre} />, el {dia(s.despues.se_acaba, true)}.
            </>
          )}
        </p>
      </div>
      {error && <p className="error-formulario" role="alert">{error}</p>}
      {escribe && (
        <>
          {otra && (
            <Campo etiqueta="Piezas que surtiste" inputMode="decimal" value={cantidad} onChange={(e) => setCantidad(e.target.value)} placeholder={m.trae ? String(m.trae) : ""} />
          )}
          <div className="botones">
            <button type="button" className="boton pri" disabled={ocupado} onClick={() => void surtir()}>
              Ya la surtí
            </button>
            <button type="button" className="boton" aria-pressed={otra} onClick={() => setOtra(!otra)}>
              Otra cantidad
            </button>
            {casa && (
              <button type="button" className="boton" disabled={ocupado} onClick={() => void alSuper()}>
                {confirmando ? `Confirmar: lo verán en ${casa.nombre}` : "Añadir al súper"}
              </button>
            )}
          </div>
        </>
      )}
    </section>
  );
}

function Tarjeta({ m, escribe, editar }: { m: Medicina; escribe: boolean; editar: () => void }) {
  const oculto = useOculto();
  const hayFoto = useHayFoto(m.registro) && !oculto;
  const a = m.alcance;
  const celdas = Math.min(60, Math.ceil(m.trae ?? m.quedan ?? 0));
  const llenas = m.trae ? Math.max(0, Math.min(celdas, Math.round(((m.quedan ?? 0) / m.trae) * celdas))) : celdas;
  const cuanto = !m.activa ? "En pausa" : a.sin_tomas ? "Sin tomas" : a.termina_antes ? `Termina el ${dia(m.hasta!, true)}` : a.dias === null ? "Más de un año" : `${a.dias} ${a.dias === 1 ? "día" : "días"}`;
  return (
    <article className="hoja medicina" data-pausada={!m.activa || undefined}>
      <div className={conFoto("medicina-arriba", hayFoto)}>
        <Foto m={m} oculto={oculto} />
      </div>
      <div className="medicina-cuerpo">
        <div>
          <h2>
            {escribe ? (
              <button type="button" className="medicina-editar" onClick={editar} aria-label={oculto ? "Editar medicina" : `Editar ${m.nombre}`}>
                <Mascara texto={oculto ? PALABRA : m.nombre} />
              </button>
            ) : (
              <Mascara texto={oculto ? PALABRA : m.nombre} />
            )}
          </h2>
          <p className="chica">{m.programa}</p>
        </div>
        <p className="quedan">
          <strong>
            {cantidadTexto(m.quedan ?? 0)} <small>{piezasTexto(m.forma, m.quedan ?? 0).replace(/^\S+ (y ½ )?/, "")}</small>
          </strong>
          <span>{cuanto}</span>
        </p>
        {celdas > 0 && (
          <div className="blister" role="img" aria-label={`Quedan ${cantidadTexto(m.quedan ?? 0)} de ${cantidadTexto(m.trae ?? m.quedan ?? 0)}`} style={estiloDeBlister(Math.min(20, Math.ceil(celdas / 2)), colorDe(m.color))}>
            {Array.from({ length: celdas }, (_, i) => (
              <i key={i} className={i < llenas ? undefined : "usada"} />
            ))}
          </div>
        )}
      </div>
    </article>
  );
}

// ---------- el editor ----------

interface Borrador {
  nombre: string;
  forma: string;
  color: string;
  trae: string;
  quedan: string;
  por_toma: string;
  horas: Programa[];
  dias: string[];
  desde: string;
  hasta: string;
  avisar: boolean;
  avisar_dias: string;
  nota: string;
  activa: boolean;
}
const HORAS = ["08:00", "14:00", "22:00", "10:00", "16:00", "20:00"];
const ORDINAL = ["Primera", "Segunda", "Tercera", "Cuarta", "Quinta", "Sexta"];
const momentoDe = (hora: string) => {
  const h = Number(hora.slice(0, 2));
  return h < 9 ? "Al despertar" : h < 12 ? "Con el desayuno" : h < 17 ? "Con la comida" : h < 21 ? "Con la cena" : "Antes de dormir";
};
const BORRADOR: Borrador = { nombre: "", forma: "Redonda", color: "Blanco", trae: "", quedan: "", por_toma: "1", horas: [{ hora: "08:00", momento: "Al despertar" }], dias: [], desde: "", hasta: "", avisar: true, avisar_dias: "5", nota: "", activa: true };

function borradorDe(m: Medicina | undefined, inicial: Partial<Borrador> | undefined): Borrador {
  if (!m) return { ...BORRADOR, ...inicial };
  return { nombre: m.nombre, forma: m.forma ?? "Redonda", color: m.color ?? "Blanco", trae: m.trae ? String(m.trae) : "", quedan: m.quedan != null ? String(m.quedan) : "", por_toma: String(m.por_toma ?? 1), horas: m.horarios, dias: m.dias ?? [], desde: m.desde ?? "", hasta: m.hasta ?? "", avisar: !!m.avisar_dias, avisar_dias: m.avisar_dias ? String(m.avisar_dias) : "5", nota: m.nota ?? "", activa: m.activa };
}

function Editor({ area, medicina, inicial, deAgenda, enfocar, alCerrar }: { area: Area; medicina: Medicina | undefined; inicial: Partial<Borrador> | undefined; deAgenda: string | undefined; enfocar: "quedan" | undefined; alCerrar: () => void }) {
  const avisar = useAviso();
  const oculto = useOculto();
  const coleccion = coleccionDe(area, "medicinas");
  const guardada = useFotoDeAuto(medicina?.registro ?? "00000000-0000-0000-0000-000000000000", false);
  const [b, setB] = useState<Borrador>(() => borradorDe(medicina, inicial));
  const [quedanTocado, setQuedanTocado] = useState(!!medicina);
  const [verFoto, setVerFoto] = useState<boolean | null>(null);
  const [nueva, setNueva] = useState<{ blob: Blob; vista: string } | null>(null);
  const [quitada, setQuitada] = useState(false);
  const [recortando, setRecortando] = useState<string | null>(null);
  const [leyendo, setLeyendo] = useState(false);
  const [ocupado, setOcupado] = useState(false);
  const [quitando, setQuitando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const entrada = useRef<HTMLInputElement>(null);
  const campoQuedan = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (enfocar) campoQuedan.current?.focus();
  }, [enfocar]);

  const poner = <K extends keyof Borrador>(k: K, v: Borrador[K]) => setB((x) => ({ ...x, [k]: v }));
  const fotoActual = oculto ? null : quitada ? null : (nueva?.vista ?? guardada);
  const enFoto = verFoto ?? Boolean(fotoActual);
  const trae = aNumero(b.trae);
  const por = aNumero(b.por_toma);
  const horarios = b.horas.map((h) => escribirHorario(h));
  const programa = { horarios, dias: b.dias.length && b.dias.length < 7 ? b.dias : null, desde: b.desde || null, hasta: b.hasta || null, por_toma: por && por > 0 ? por : 1, activa: true };
  const dura = trae ? alcance(programa, trae, hoyLocal()) : null;
  const duraTexto = dura && !dura.sin_tomas ? (dura.se_acaba && dura.dias !== null ? `Esta caja dura ${dura.dias}` : dura.termina_antes ? "Esta caja cubre todo el tratamiento" : "Esta caja dura más de un año") : "";
  const veces = b.horas.length;

  function cambiarVeces(n: number) {
    const k = Math.max(1, Math.min(MAX_HORARIOS, n));
    setB((x) => ({ ...x, horas: Array.from({ length: k }, (_, i) => x.horas[i] ?? { hora: HORAS.find((h) => !x.horas.some((y) => y.hora === h)) ?? "09:00", momento: "Otro" }) }));
  }
  function cambiarHora(i: number, hora: string) {
    setB((x) => ({ ...x, horas: x.horas.map((h, j) => (j === i ? { hora, momento: h.momento === momentoDe(h.hora) ? momentoDe(hora) : h.momento } : h)) }));
  }

  async function elegirArchivo(archivo: File | undefined) {
    if (!archivo) return;
    setLeyendo(true);
    setError(null);
    try {
      setRecortando(await vistaPrevia(await reducirFoto(archivo)));
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudo abrir esa imagen.");
    } finally {
      setLeyendo(false);
      if (entrada.current) entrada.current.value = "";
    }
  }
  async function alRecortar(blob: Blob) {
    setNueva({ blob, vista: await vistaPrevia(blob) });
    setQuitada(false);
    setVerFoto(true);
    setRecortando(null);
  }

  async function guardar(ev: FormEvent) {
    ev.preventDefault();
    if (!coleccion) return setError("Esta área aún no tiene Medicinas: ponla al día.");
    const nombre = b.nombre.trim();
    const enteroOMedio = (n: number | undefined) => n !== undefined && (n * 2) % 1 === 0;
    const quedan = quedanTocado || medicina ? aNumero(b.quedan) : trae;
    if (!nombre) return setError("Escribe cómo se llama.");
    if (!trae || trae < 0.5 || trae > 1000 || !enteroOMedio(trae)) return setError("«Trae la caja» son piezas, de media en media.");
    if (!por || por < 0.5 || por > 20 || !enteroOMedio(por)) return setError("Cada toma es de media a veinte piezas, de media en media.");
    if (quedan === undefined || quedan < 0 || quedan > 1000 || !enteroOMedio(quedan)) return setError("«Quedan» son piezas desde cero, de media en media.");
    if (new Set(b.horas.map((h) => h.hora)).size !== b.horas.length || b.horas.some((h) => !h.hora)) return setError("Cada toma lleva una hora distinta.");
    if (b.desde && b.hasta && b.hasta < b.desde) return setError("El tratamiento no puede terminar antes de empezar.");
    const dias = aNumero(b.avisar_dias);
    if (b.avisar && (dias === undefined || !Number.isInteger(dias) || dias < 1 || dias > 60)) return setError("Avisar con 1 a 60 días de anticipación.");
    setOcupado(true);
    setError(null);
    const campos = {
      nombre,
      forma: b.forma,
      color: b.color,
      trae,
      quedan,
      por_toma: por,
      horarios: [...b.horas].sort((x, y) => (x.hora < y.hora ? -1 : 1)).map(escribirHorario),
      dias: b.dias.length && b.dias.length < 7 ? b.dias : null,
      desde: b.desde || null,
      hasta: b.hasta || null,
      avisar_dias: b.avisar ? dias : 0,
      nota: b.nota.trim() || null,
      activa: b.activa,
      ...(deAgenda ? { de_agenda: deAgenda } : {}),
    };
    try {
      let id = medicina?.registro;
      if (medicina) await accion("nucleo.cambiar_registro", { coleccion, registro: medicina.registro, version: medicina.version, campos, motivo: MOTIVO });
      else {
        const sinNulos = Object.fromEntries(Object.entries(campos).filter(([, v]) => v !== null));
        const r = await accion<{ registro: string }>("nucleo.crear_registro", { coleccion, datos: sinNulos, motivo: MOTIVO, ...(deAgenda ? { huella: `agenda|${deAgenda}` } : {}) });
        id = r.registro;
      }
      let fotoFallo: string | null = null;
      try {
        if (id && enFoto && nueva) {
          await subirTicket(id, nueva.blob);
          fotoCambio(id);
        } else if (id && medicina && (!enFoto || quitada) && guardada) {
          await fetch(`/api/ticket/${id}`, { method: "DELETE", credentials: "same-origin" });
          fotoCambio(id);
        }
      } catch (x) {
        fotoFallo = x instanceof Error ? x.message : "intenta de nuevo";
      }
      avisarCambioDeSalud();
      if (fotoFallo) throw new Error(`Se guardó la medicina, pero no la foto: ${fotoFallo}`);
      avisar(medicina ? "Cambios guardados" : "Medicina añadida");
      alCerrar();
    } catch (e) {
      setError(mensajeDe(e));
      setOcupado(false);
    }
  }

  async function quitarMedicina() {
    if (!medicina || !coleccion) return;
    if (!quitando) return setQuitando(true);
    setOcupado(true);
    try {
      await accion("nucleo.archivar_registro", { coleccion, registro: medicina.registro, version: medicina.version, motivo: MOTIVO });
      avisarCambioDeSalud();
      avisar("Medicina quitada");
      alCerrar();
    } catch (e) {
      setError(mensajeDe(e));
      setOcupado(false);
    }
  }

  return (
    <Dialogo abierto onCerrar={alCerrar} titulo={medicina ? "Editar medicina" : "Añadir medicina"} clase="ancha ficha-medicina" area="salud">
      <form onSubmit={(e) => void guardar(e)} noValidate>
        <div className="editor">
          <div>
            <div className={conFoto("vista-pastilla", enFoto && !!fotoActual)}>
              {recortando ? <Recorte fuente={recortando} alTerminar={(x) => void alRecortar(x)} alCancelar={() => setRecortando(null)} /> : enFoto && fotoActual ? <img className="caja-foto" src={fotoActual} alt="Foto de la caja" /> : <Pastilla forma={b.forma} color={b.color} />}
            </div>
            <div className="segmentos ancho" role="group" aria-label="Cómo se ve">
              <button type="button" aria-pressed={!enFoto} onClick={() => setVerFoto(false)}>
                Dibujar la pastilla
              </button>
              <button type="button" aria-pressed={enFoto} onClick={() => setVerFoto(true)}>
                Foto de la caja
              </button>
            </div>
            {enFoto ? (
              <div className="botones">
                <input ref={entrada} type="file" accept="image/*" hidden onChange={(e) => void elegirArchivo(e.target.files?.[0])} />
                <button type="button" className="boton" disabled={leyendo} onClick={() => entrada.current?.click()}>
                  {leyendo ? "Preparando la foto…" : fotoActual ? "Cambiar foto" : "Elegir una foto"}
                </button>
                {fotoActual && (
                  <>
                    <button type="button" className="boton" onClick={() => setRecortando(fotoActual)}>
                      Mover o recortar
                    </button>
                    <button type="button" className="boton izq" onClick={() => (setNueva(null), setQuitada(true), setVerFoto(false))}>
                      Quitar
                    </button>
                  </>
                )}
              </div>
            ) : (
              <fieldset>
                <legend>Forma</legend>
                <div className="formas" role="group" aria-label="Forma">
                  {FORMAS_DE_MEDICINA.map((f) => (
                    <button key={f} type="button" aria-pressed={b.forma === f} onClick={() => poner("forma", f)}>
                      <Pastilla forma={f} color={b.color} />
                      {f}
                    </button>
                  ))}
                </div>
              </fieldset>
            )}
          </div>
          <div>
            {!enFoto && (
              <fieldset>
                <legend>
                  Color <span className="elegido">{b.color}</span>
                </legend>
                <div className="colores" role="group" aria-label="Color">
                  {COLORES_DE_MEDICINA.map((c) => (
                    <button key={c} type="button" aria-label={c} title={c} aria-pressed={b.color === c} onClick={() => poner("color", c)}>
                      <i style={{ "--c": tono(COLORES[c]!.c), "--t": tono(COLORES[c]!.sobre) } as CSSProperties} />
                    </button>
                  ))}
                </div>
              </fieldset>
            )}
            <Campo etiqueta="Nombre" value={oculto ? "" : b.nombre} placeholder={oculto ? PALABRA : "Presionil 50 mg"} onChange={(e) => poner("nombre", e.target.value)} maxLength={80} autoFocus={!enfocar} />
            {!oculto && <SugerirGenerico nombre={b.nombre} alAnotar={(linea) => poner("nota", b.nota ? `${b.nota}\n${linea}` : linea)} />}
            <div className="dos-campos">
              <Campo etiqueta="Trae la caja (piezas)" inputMode="decimal" value={b.trae} onChange={(e) => poner("trae", e.target.value)} />
              <Campo etiqueta="Piezas por toma" inputMode="decimal" value={b.por_toma} onChange={(e) => poner("por_toma", e.target.value)} ayuda="Admite medias: 0.5" />
            </div>
            {medicina && (
              <label className="campo">
                <span>Quedan ahora (piezas)</span>
                <input ref={campoQuedan} inputMode="decimal" value={b.quedan} onChange={(e) => (setQuedanTocado(true), poner("quedan", e.target.value))} />
              </label>
            )}
            <div className="dos-campos">
              <Campo etiqueta="Tomas al día" inputMode="numeric" value={String(veces)} onChange={(e) => aNumero(e.target.value) !== undefined && cambiarVeces(Math.round(aNumero(e.target.value)!))} />
              <div />
            </div>
            {b.horas.map((h, i) => (
              <div className="dos-campos" key={i}>
                <Campo etiqueta={`${ORDINAL[i]} toma`} type="time" value={h.hora} onChange={(e) => cambiarHora(i, e.target.value)} />
                <Selector etiqueta="Momento" value={h.momento} onChange={(e) => setB((x) => ({ ...x, horas: x.horas.map((y, j) => (j === i ? { ...y, momento: e.target.value } : y)) }))}>
                  {MOMENTOS_DE_TOMA.map((m) => (
                    <option key={m}>{m}</option>
                  ))}
                </Selector>
              </div>
            ))}
            <fieldset>
              <legend>
                Días <span className="elegido">{b.dias.length && b.dias.length < 7 ? b.dias.join(", ") : "todos"}</span>
              </legend>
              <div className="dias" role="group" aria-label="Días de la semana">
                {DIAS_DE_SEMANA.map((d) => (
                  <button key={d} type="button" aria-pressed={b.dias.includes(d)} onClick={() => poner("dias", b.dias.includes(d) ? b.dias.filter((x) => x !== d) : [...b.dias, d])}>
                    {d}
                  </button>
                ))}
              </div>
            </fieldset>
            <div className="dos-campos">
              <Campo etiqueta="Desde (opcional)" type="date" value={b.desde} onChange={(e) => poner("desde", e.target.value)} />
              <Campo etiqueta="Hasta (opcional)" type="date" value={b.hasta} onChange={(e) => poner("hasta", e.target.value)} />
            </div>
            <button type="button" className="interruptor" aria-pressed={b.avisar} onClick={() => poner("avisar", !b.avisar)}>
              <span>
                Avisarme para surtir
                <small>{`Cuando queden ${b.avisar ? b.avisar_dias || "…" : "…"} días.${duraTexto ? ` ${duraTexto}` : ""}`}</small>
              </span>
              <i aria-hidden="true" />
            </button>
            {b.avisar && <Campo etiqueta="Avisar con cuántos días" inputMode="numeric" value={b.avisar_dias} onChange={(e) => poner("avisar_dias", e.target.value)} />}
            <Campo etiqueta="Nota (opcional)" value={b.nota} onChange={(e) => poner("nota", e.target.value)} maxLength={300} />
            {medicina && (
              <button type="button" className="interruptor" aria-pressed={!b.activa} onClick={() => poner("activa", !b.activa)}>
                <span>
                  En pausa
                  <small>No cuenta tomas ni avisa mientras esté en pausa</small>
                </span>
                <i aria-hidden="true" />
              </button>
            )}
          </div>
        </div>
        {error && <p className="error-formulario" role="alert">{error}</p>}
        <div className="acciones">
          {medicina && (
            <button type="button" className="boton izq" disabled={ocupado} onClick={() => void quitarMedicina()}>
              {quitando ? "Confirmar: quitar la medicina" : "Quitar medicina"}
            </button>
          )}
          <button type="button" className="boton" onClick={alCerrar}>
            Cancelar
          </button>
          <button type="submit" className="boton pri" disabled={ocupado || Boolean(recortando)}>
            {ocupado ? "Guardando…" : "Guardar medicina"}
          </button>
        </div>
      </form>
    </Dialogo>
  );
}
