import { type FormEvent, useMemo, useState } from "react";
import { FORMAS_DE_BOTIQUIN, LUGARES_DEL_BOTIQUIN, TIPOS_DE_BOTIQUIN, UNIDADES_DE_BOTIQUIN } from "@nodo/core";
import { ErrorDeAccion, accion, useAccion } from "../lib/api.ts";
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
import { Botiquin, type CosaDibujada, Glifo, nivelDe } from "./BotiquinDibujos.tsx";
import { avisarCambioDeSalud, esSalud, useCambiosDeSalud } from "./datos.ts";
import { useCasa } from "./Medicinas.tsx";
import "./salud.css";

interface Cosa {
  registro: string;
  version: number;
  nombre: string;
  tipo: string;
  para_que: string | null;
  forma: string | null;
  cantidad: number | null;
  unidad: string;
  minimo: number | null;
  caducidad: string | null;
  abierto_el: string | null;
  lugar: string | null;
  nota: string | null;
  medicina: string | null;
  de_medicinas: boolean;
  trae: number | null;
  estado: "caducado" | "pronto" | "bien" | "sin_fecha";
  dias_para_caducar: number | null;
  por_reponer: boolean;
}
interface Resumen {
  disponible: boolean;
  hoy: string;
  total: number;
  caducadas: number;
  por_caducar: number;
  cosas: Cosa[];
  por_reponer: Cosa[];
}
interface MedicinaMin {
  registro: string;
  nombre: string;
}

const MOTIVO = "desde la web";
const mensajeDe = (e: unknown) => (e instanceof ErrorDeAccion ? (e.codigo === "no_disponible" ? "Sin conexión: esto necesita señal." : e.message) : "No se pudo. Inténtalo otra vez.");
const MES = new Intl.DateTimeFormat("es-MX", { month: "long", year: "numeric", timeZone: "UTC" });
const mesDe = (c: string) => MES.format(new Date(`${c}-01T00:00:00Z`));
const num = (n: number) => (n === 0.5 ? "½" : n % 1 === 0.5 ? `${Math.floor(n)} y ½` : String(n));
const cuanto = (c: Cosa) => (c.cantidad === null ? "Sin cantidad" : `${num(c.cantidad)} ${c.unidad === "piezas" && c.cantidad === 1 ? "pieza" : c.unidad === "cajas" && c.cantidad === 1 ? "caja" : c.unidad}`);
const limpio = (t: string) => t.normalize("NFD").replace(/\p{M}/gu, "").trim().toLowerCase();
const dibujada = (c: Cosa): CosaDibujada => ({ forma: c.forma, tipo: c.tipo, nivel: nivelDe(c), estado: c.estado });
const INICIO = [
  { nombre: "Curitas", tipo: "Curación", forma: "Curita", unidad: "piezas" },
  { nombre: "Gasas", tipo: "Curación", forma: "Gasa", unidad: "piezas" },
  { nombre: "Termómetro", tipo: "Instrumento", forma: "Termómetro", unidad: "piezas" },
  { nombre: "Alcohol", tipo: "Curación", forma: "Frasco", unidad: "ml" },
] as const;

/** La ruta «Botiquín»: busca el área y, si no es de Salud o no existe, lo dice. */
export function BotiquinDeArea({ areaId }: { areaId: string }) {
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
  const lectura = useAccion<Resumen>("salud.resumen_botiquin", { area: area.area });
  useCambiosDeSalud(lectura.recargar);
  return (
    <div className="pagina botiquin-pagina" data-area="salud">
      <Atras a={`/a/${area.area}/salud/hoy`} nombre={area.nombre} />
      <Cargable lectura={lectura} que="tu botiquín">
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
  const casa = useCasa(area);
  const [editando, setEditando] = useState<{ cosa?: Cosa; nombre?: string } | null>(null);
  const [busca, setBusca] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState<string | null>(null);
  const [elegidas, setElegidas] = useState<string[]>([]);
  const [confirmando, setConfirmando] = useState(false);
  const nombre = (t: string) => <Mascara texto={oculto ? PALABRA : t} />;

  const q = limpio(busca);
  const hallazgos = useMemo(() => (q ? r.cosas.filter((c) => limpio(c.nombre).includes(q) || limpio(c.para_que ?? "").includes(q)) : []), [q, r.cosas]);
  const caducadas = r.cosas.filter((c) => c.estado === "caducado");
  const porLugar = useMemo(() => {
    const g = new Map<string, Cosa[]>();
    const arriba = new Set([...caducadas, ...r.por_reponer].map((c) => c.registro));
    for (const c of r.cosas.filter((x) => !arriba.has(x.registro))) g.set(c.lugar ?? "Sin lugar", [...(g.get(c.lugar ?? "Sin lugar") ?? []), c]);
    return [...g].sort(([a], [b]) => (a === "Sin lugar" ? 1 : b === "Sin lugar" ? -1 : LUGARES_DEL_BOTIQUIN.indexOf(a as never) - LUGARES_DEL_BOTIQUIN.indexOf(b as never)));
  }, [r.cosas, r.por_reponer, caducadas]);

  async function correr(clave: string, hacer: () => Promise<void>) {
    setOcupado(clave);
    setError(null);
    try {
      await hacer();
    } catch (e) {
      setError(mensajeDe(e));
    }
    setOcupado(null);
  }
  const usar = (c: Cosa) =>
    correr(c.registro, async () => {
      const h = await accion<{ renglon: string | null; usada: number }>("salud.usar_del_botiquin", { area: area.area, registro: c.registro, cantidad: 1, motivo: MOTIVO });
      avisarCambioDeSalud();
      avisar(h.usada ? "Restada una pieza" : "Ya no quedaba", h.renglon ? async () => (await accion("nucleo.deshacer", { renglon: h.renglon, motivo: MOTIVO }), avisarCambioDeSalud()) : undefined);
    });
  const tirar = (c: Cosa, por: "caducado" | "ya_no_esta") =>
    correr(c.registro, async () => {
      const h = await accion<{ renglon: string }>("salud.tirar_del_botiquin", { area: area.area, registro: c.registro, por, motivo: MOTIVO });
      avisarCambioDeSalud();
      avisar("Quitado del botiquín", async () => (await accion("nucleo.deshacer", { renglon: h.renglon, motivo: MOTIVO }), avisarCambioDeSalud()));
    });
  const activar = () =>
    correr("activar", async () => {
      await accion("salud.actualizar_salud", { area: area.area, motivo: MOTIVO });
      await recargar();
      avisarCambioDeSalud();
    });
  const empezar = () =>
    correr("inicio", async () => {
      for (const n of elegidas) {
        const x = INICIO.find((i) => i.nombre === n)!;
        await accion("salud.guardar_en_botiquin", { area: area.area, nombre: x.nombre, tipo: x.tipo, forma: x.forma, unidad: x.unidad, lugar: "Baño", motivo: MOTIVO });
      }
      setElegidas([]);
      avisarCambioDeSalud();
      avisar("Añadido a tu botiquín");
    });
  const alSuper = () => {
    if (!casa) return;
    if (casa.compartida && !confirmando) return setConfirmando(true);
    return correr("super", async () => {
      let nuevas = 0;
      for (const c of r.por_reponer) if (!(await accion<{ repetido: boolean }>("casa.anadir_al_super", { area: casa.area, cosa: c.nombre, motivo: MOTIVO })).repetido) nuevas++;
      setConfirmando(false);
      avisar(nuevas ? "Añadido al súper" : "Ya estaba en el súper");
    });
  };

  if (!r.disponible) {
    return (
      <>
        <div className="cab-pagina">
          <h1 className="titulo-pagina">Botiquín</h1>
        </div>
        <section className="hoja">
          <h2>El botiquín todavía no está en esta área</h2>
          <p className="gris">{define ? "Ponlo al día para anotar qué tienes y cuándo caduca. No cambia nada de lo que ya tienes." : "Quien administra esta área puede ponerla al día para usar el botiquín."}</p>
          {error && <p className="error-formulario" role="alert">{error}</p>}
          {define && (
            <div className="botones">
              <button type="button" className="boton pri" disabled={ocupado !== null} onClick={() => void activar()}>
                Activar el botiquín
              </button>
            </div>
          )}
        </section>
        <Pie />
      </>
    );
  }

  const frase =
    r.total === 0
      ? "Tu botiquín está vacío"
      : r.caducadas > 0
        ? `${r.caducadas === 1 ? "Una cosa ya caducó" : `${r.caducadas} cosas ya caducaron`}`
        : r.por_caducar > 0
          ? `Todo sirve, y ${r.por_caducar === 1 ? "una cosa caduca pronto" : `${r.por_caducar} cosas caducan pronto`}`
          : "Todo lo que anotaste sirve";
  const fila = (c: Cosa, accionesExtra?: boolean) => (
    <li key={c.registro} className="bq-fila" data-estado={c.estado}>
      <Glifo cosa={dibujada(c)} neutra={oculto} />
      <div className="bq-texto">
        <button type="button" className="bq-nombre" disabled={!escribe} onClick={() => setEditando({ cosa: c })} aria-label={oculto ? "Editar" : `Editar ${c.nombre}`}>
          {nombre(c.nombre)}
        </button>
        <small>{[oculto ? null : c.para_que, c.lugar].filter(Boolean).join(" · ") || c.tipo}</small>
      </div>
      <div className="bq-datos">
        <strong>{oculto ? PALABRA : cuanto(c)}</strong>
        {c.caducidad && (
          <span className="bq-chip" data-estado={c.estado}>
            {c.estado === "caducado" ? "Ya caducó" : c.estado === "pronto" ? `Caduca ${c.dias_para_caducar === 0 ? "hoy" : `en ${c.dias_para_caducar} ${c.dias_para_caducar === 1 ? "día" : "días"}`}` : `Caduca ${mesDe(c.caducidad)}`}
          </span>
        )}
      </div>
      {escribe && (
        <div className="bq-botones">
          {accionesExtra && c.estado === "caducado" ? (
            <button type="button" className="boton" disabled={ocupado === c.registro} onClick={() => void tirar(c, "caducado")}>
              Ya la tiré
            </button>
          ) : (
            c.cantidad !== null && (
              <button type="button" className="boton" disabled={ocupado === c.registro || c.cantidad === 0} onClick={() => void usar(c)} aria-label={oculto ? "Usé una" : `Usé una de ${c.nombre}`}>
                Usé una
              </button>
            )
          )}
        </div>
      )}
    </li>
  );

  return (
    <>
      <div className="cab-pagina">
        <h1 className="titulo-pagina">Botiquín</h1>
        {escribe && (
          <div className="botones">
            <button type="button" className="boton pri" onClick={() => setEditando({})}>
              Añadir al botiquín
            </button>
          </div>
        )}
      </div>
      {error && <p className="error-formulario" role="alert">{error}</p>}

      <section className="sal-escena bq-escena" aria-label="Tu botiquín">
        <figure>
          <Botiquin cosas={r.cosas.map(dibujada)} neutro={oculto} />
        </figure>
        <div className="sal-escena-texto">
          <p className="bq-pregunta">¿Qué tengo y qué ya no sirve?</p>
          <h2>{frase}</h2>
          {r.caducadas > 0 && <p className="gris">{r.caducadas === 1 ? "Llévala a un punto de recolección de medicamentos; no la tires a la basura." : "Llévalas a un punto de recolección de medicamentos; no las tires a la basura."}</p>}
          {r.total > 0 && (
            <ul className="sal-fichas">
              <li>
                <span>Cosas anotadas</span>
                <b>{r.total}</b>
              </li>
              <li>
                <span>Ya caducaron</span>
                <b>{r.caducadas}</b>
              </li>
              <li>
                <span>Caducan en 60 días</span>
                <b>{r.por_caducar}</b>
              </li>
              <li>
                <span>Por reponer</span>
                <b>{r.por_reponer.length}</b>
              </li>
            </ul>
          )}
          {r.total > 0 && <Campo etiqueta="¿Tengo algo para…?" type="search" value={busca} onChange={(e) => setBusca(e.target.value)} placeholder={oculto ? PALABRA : "Una palabra de lo que anotaste"} disabled={oculto} />}
        </div>
      </section>

      {q ? (
        <section className="hoja" aria-live="polite">
          <h2>{hallazgos.length ? `Esto anotaste que coincide con «${busca.trim()}»` : `No anotaste nada con «${busca.trim()}»`}</h2>
          {hallazgos.length === 0 ? <p className="gris">La búsqueda mira los nombres y el «para qué» que escribiste tú. Nodo no sugiere nada más.</p> : <ul className="bq-lista">{hallazgos.map((c) => fila(c))}</ul>}
        </section>
      ) : r.total === 0 ? (
        <section className="hoja bq-inicio">
          <h2>Empieza por lo básico</h2>
          <p className="gris">Elige lo que tengas en casa. Solo material de curación e instrumentos: los medicamentos los anotas tú.</p>
          <div className="bq-elegir" role="group" aria-label="Lo que tienes en casa">
            {INICIO.map((i) => (
              <button key={i.nombre} type="button" aria-pressed={elegidas.includes(i.nombre)} disabled={!escribe} onClick={() => setElegidas((x) => (x.includes(i.nombre) ? x.filter((y) => y !== i.nombre) : [...x, i.nombre]))}>
                <Glifo cosa={{ forma: i.forma, tipo: i.tipo, nivel: null, estado: "sin_fecha" }} />
                {i.nombre}
              </button>
            ))}
          </div>
          {escribe && (
            <div className="botones">
              <button type="button" className="boton pri" disabled={elegidas.length === 0 || ocupado !== null} onClick={() => void empezar()}>
                Añadir lo que elegí
              </button>
              <button type="button" className="boton" onClick={() => setEditando({})}>
                Anotar otra cosa
              </button>
            </div>
          )}
        </section>
      ) : (
        <>
          {caducadas.length > 0 && (
            <section className="hoja bq-caducadas">
              <h2>Ya caducó</h2>
              <ul className="bq-lista">{caducadas.map((c) => fila(c, true))}</ul>
            </section>
          )}
          {r.por_reponer.length > 0 && (
            <section className="hoja">
              <h2>Por reponer</h2>
              <ul className="bq-lista">{r.por_reponer.map((c) => fila(c))}</ul>
              {casa && (
                <div className="botones">
                  <button type="button" className="boton pri" disabled={ocupado === "super"} onClick={() => void alSuper()}>
                    {confirmando ? `Confirmar: lo verán en ${casa.nombre}` : "Pasar al súper"}
                  </button>
                </div>
              )}
            </section>
          )}
          <div className="bq-lugares">
            {porLugar.map(([lugar, cosas]) => (
              <section key={lugar} className="hoja">
                <h2>{lugar}</h2>
                <ul className="bq-lista">{cosas.map((c) => fila(c))}</ul>
              </section>
            ))}
          </div>
        </>
      )}
      <Pie />
      {editando && <Editor area={area} cosa={editando.cosa} alCerrar={() => setEditando(null)} alTirar={(c) => tirar(c, "ya_no_esta")} />}
    </>
  );
}

const Pie = () => (
  <p className="pie-pagina bq-pie">Nodo solo guarda lo que tú anotas: no da consejos, dosis ni sustitutos, y no dice para qué sirve un medicamento.</p>
);

interface Borrador {
  nombre: string;
  tipo: string;
  para_que: string;
  forma: string;
  cantidad: string;
  unidad: string;
  minimo: string;
  caducidad: string;
  abierto_el: string;
  lugar: string;
  nota: string;
  medicina: string;
}
const aNumero = (t: string): number | null | undefined => {
  if (!t.trim()) return null;
  const n = Number(t.trim().replace(",", "."));
  return Number.isFinite(n) ? n : undefined;
};

function Editor({ area, cosa, alCerrar, alTirar }: { area: Area; cosa: Cosa | undefined; alCerrar: () => void; alTirar: (c: Cosa) => Promise<void> }) {
  const avisar = useAviso();
  const oculto = useOculto();
  const meds = useAccion<{ medicinas: MedicinaMin[] }>("salud.resumen_medicinas", { area: area.area });
  const [b, setB] = useState<Borrador>({
    nombre: cosa?.nombre ?? "",
    tipo: cosa?.tipo ?? "Curación",
    para_que: cosa?.para_que ?? "",
    forma: cosa?.forma ?? "",
    cantidad: cosa && !cosa.de_medicinas && cosa.cantidad !== null ? String(cosa.cantidad) : "",
    unidad: cosa?.unidad ?? "piezas",
    minimo: cosa?.minimo !== null && cosa?.minimo !== undefined ? String(cosa.minimo) : "",
    caducidad: cosa?.caducidad ?? "",
    abierto_el: cosa?.abierto_el ?? "",
    lugar: cosa?.lugar ?? "",
    nota: cosa?.nota ?? "",
    medicina: cosa?.de_medicinas ? (cosa.medicina ?? "") : "",
  });
  const [ocupado, setOcupado] = useState(false);
  const [quitando, setQuitando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const poner = <K extends keyof Borrador>(k: K, v: Borrador[K]) => setB((x) => ({ ...x, [k]: v }));
  const lista = meds.datos?.medicinas ?? [];

  async function guardar(ev: FormEvent) {
    ev.preventDefault();
    const nombre = b.nombre.trim();
    const cantidad = aNumero(b.cantidad);
    const minimo = aNumero(b.minimo);
    if (!nombre) return setError("Escribe cómo se llama.");
    for (const [n, que] of [[cantidad, "La cantidad"], [minimo, "El mínimo"]] as const) if (n === undefined || (n !== null && (n < 0 || n > 1000 || (n * 2) % 1 !== 0))) return setError(`${que} va de 0 a 1000, de medio en medio.`);
    if (b.caducidad && !/^\d{4}-(0[1-9]|1[0-2])$/.test(b.caducidad)) return setError("La caducidad va con mes y año.");
    setOcupado(true);
    setError(null);
    const datos = {
      nombre,
      tipo: b.tipo,
      para_que: b.para_que.trim() || null,
      forma: b.forma || null,
      ...(b.medicina ? { medicina: b.medicina } : { cantidad, unidad: b.unidad, medicina: null }),
      minimo,
      caducidad: b.caducidad || null,
      abierto_el: b.abierto_el || null,
      lugar: b.lugar || null,
      nota: b.nota.trim() || null,
    };
    try {
      const h = await accion<{ sumado: boolean }>("salud.guardar_en_botiquin", { area: area.area, ...(cosa ? { registro: cosa.registro } : {}), ...(cosa ? datos : Object.fromEntries(Object.entries(datos).filter(([, v]) => v !== null))), motivo: MOTIVO });
      avisarCambioDeSalud();
      avisar(cosa ? "Cambios guardados" : h.sumado ? "Ya la tenías: sumé la cantidad" : "Añadido al botiquín");
      alCerrar();
    } catch (e) {
      setError(mensajeDe(e));
      setOcupado(false);
    }
  }
  async function quitar() {
    if (!cosa) return;
    if (!quitando) return setQuitando(true);
    setOcupado(true);
    await alTirar(cosa);
    alCerrar();
  }

  return (
    <Dialogo abierto onCerrar={alCerrar} titulo={cosa ? "Editar" : "Añadir al botiquín"} clase="ficha-medicina" area="salud">
      <form onSubmit={(e) => void guardar(e)} noValidate>
        <div className="bq-editor">
          <Campo etiqueta="Nombre" value={oculto ? "" : b.nombre} placeholder={oculto ? PALABRA : "Gasas estériles"} onChange={(e) => poner("nombre", e.target.value)} maxLength={80} autoFocus />
          <Selector etiqueta="Tipo" value={b.tipo} onChange={(e) => poner("tipo", e.target.value)}>
            {TIPOS_DE_BOTIQUIN.map((t) => (
              <option key={t}>{t}</option>
            ))}
          </Selector>
          <Campo etiqueta="Para qué (lo que tú escribes)" value={oculto ? "" : b.para_que} onChange={(e) => poner("para_que", e.target.value)} maxLength={120} />
          <Selector etiqueta="Forma" value={b.forma} onChange={(e) => poner("forma", e.target.value)}>
            <option value="">Sin forma</option>
            {FORMAS_DE_BOTIQUIN.map((f) => (
              <option key={f}>{f}</option>
            ))}
          </Selector>
          {lista.length > 0 && (
            <Selector etiqueta="Es una medicina que ya tomas" value={b.medicina} onChange={(e) => poner("medicina", e.target.value)} ayuda={b.medicina ? "La cantidad es la de Medicinas." : "Si la eliges, no se cuenta dos veces."}>
              <option value="">No</option>
              {lista.map((m) => (
                <option key={m.registro} value={m.registro}>
                  {oculto ? PALABRA : m.nombre}
                </option>
              ))}
            </Selector>
          )}
          {!b.medicina && (
            <div className="dos-campos">
              <Campo etiqueta="Cantidad" inputMode="decimal" value={b.cantidad} onChange={(e) => poner("cantidad", e.target.value)} />
              <Selector etiqueta="Unidad" value={b.unidad} onChange={(e) => poner("unidad", e.target.value)}>
                {UNIDADES_DE_BOTIQUIN.map((u) => (
                  <option key={u}>{u}</option>
                ))}
              </Selector>
            </div>
          )}
          <Campo etiqueta="Reponer cuando quede (opcional)" inputMode="decimal" value={b.minimo} onChange={(e) => poner("minimo", e.target.value)} />
          <div className="dos-campos">
            <Campo etiqueta="Caduca (mes y año)" type="month" value={b.caducidad} onChange={(e) => poner("caducidad", e.target.value)} ayuda="Vence al fin de ese mes." />
            <Campo etiqueta="Abierto el (opcional)" type="date" value={b.abierto_el} onChange={(e) => poner("abierto_el", e.target.value)} />
          </div>
          <Selector etiqueta="Dónde está" value={b.lugar} onChange={(e) => poner("lugar", e.target.value)}>
            <option value="">Sin lugar</option>
            {LUGARES_DEL_BOTIQUIN.map((l) => (
              <option key={l}>{l}</option>
            ))}
          </Selector>
          <Campo etiqueta="Nota (opcional)" value={oculto ? "" : b.nota} onChange={(e) => poner("nota", e.target.value)} maxLength={300} />
        </div>
        {error && <p className="error-formulario" role="alert">{error}</p>}
        <div className="acciones">
          {cosa && (
            <button type="button" className="boton texto" disabled={ocupado} onClick={() => void quitar()}>
              {quitando ? "Confirmar: ya no está" : "Ya no está"}
            </button>
          )}
          <button type="button" className="boton" onClick={alCerrar}>
            Cancelar
          </button>
          <button type="submit" className="boton pri" disabled={ocupado}>
            {ocupado ? "Guardando…" : "Guardar"}
          </button>
        </div>
      </form>
    </Dialogo>
  );
}
