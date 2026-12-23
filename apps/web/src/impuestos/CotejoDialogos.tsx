import { type FormEvent, useRef, useState } from "react";
import { ErrorDeAccion, accion } from "../lib/api.ts";
import { useNivel } from "../tablero/nivel.ts";
import { useAviso } from "../ui/Aviso.tsx";
import { Campo } from "../ui/Campo.tsx";
import { Dialogo } from "../ui/Dialogo.tsx";
import { fechaLargaConAnio, peso } from "./comun.tsx";
import "./impuestos.css";
import "./cotejo.css";

// Los tres cuadros del cotejo: traer comprobantes en XML, escribir los totales del visor y comparar un recibo. Nodo no entra al SAT:
// la persona baja los archivos y aquí se leen. Del archivo solo se guardan fechas, montos y folios.

export interface ItemDeRecibo {
  clave: string;
  estado: "cuadra" | "falta_en_sat" | "no_dicen_lo_mismo" | "falta_en_nodo" | "aun" | "sin_emparejar";
  fecha: string;
  recibo: string | null;
  version: number | null;
  folio_sat: string | null;
  folio_nodo: string | null;
  empleo: string | null;
  ganado_nodo: string | null;
  ganado_sat: string | null;
  isr_nodo: string | null;
  isr_sat: string | null;
  diferencia: string;
  difiere: ("ganado" | "retenido" | "folio")[];
  motivo: "futuro" | "despues_del_corte" | null;
  candidatos: number;
  confirmado: boolean;
  sin_xml: boolean;
  nota: { estado: "pedido" | "entendido"; fecha: string } | null;
  efecto?: { antes: { sentido: string; neto: string } | null; despues: { sentido: string; neto: string } | null } | null;
  correccion?: { recibo: string; version: number; deducciones: Record<string, unknown>[] } | null;
}

const MOTIVO = "desde el cotejo";
const AVISO_ERROR = "No se pudo. Inténtalo otra vez.";
// la petición entera cabe en 1 MB: se manda en lotes bien por debajo, contando lo que escapa el JSON
const LOTE_BYTES = 600_000;
const LOTE_ARCHIVOS = 100;
const ARCHIVO_MAX = 1_000_000;
const SENTIDO: Record<string, string> = { a_favor: "a favor", a_cargo: "a cargo", sin_saldo: "sin saldo" };
const ultimos = (folio: string | null) => (folio ? folio.slice(-4).toUpperCase() : null);

interface Rechazo {
  archivo: string;
  motivo: string;
}
interface Resultado {
  guardados: number;
  repetidos: number;
  arreglados: number;
  rechazados: Rechazo[];
  lotes: string[];
}

/** Parte los archivos buenos en lotes que quepan en una petición. */
export function partirEnLotes<T extends { xml: string }>(archivos: T[]): T[][] {
  const lotes: T[][] = [];
  let actual: T[] = [];
  let peso = 0;
  for (const a of archivos) {
    const tam = JSON.stringify(a.xml).length + 200;
    if (actual.length && (peso + tam > LOTE_BYTES || actual.length >= LOTE_ARCHIVOS)) {
      lotes.push(actual);
      actual = [];
      peso = 0;
    }
    actual.push(a);
    peso += tam;
  }
  if (actual.length) lotes.push(actual);
  return lotes;
}

export function DialogoDeXml({ abierto, areaId, hoy, tienePerfilConRfc, onCerrar, alTerminar }: { abierto: boolean; areaId: string; hoy: string; tienePerfilConRfc: boolean; onCerrar: () => void; alTerminar: () => void }) {
  const avisar = useAviso();
  const entrada = useRef<HTMLInputElement>(null);
  const [corte, setCorte] = useState(hoy);
  const [fase, setFase] = useState<"elegir" | "leyendo" | "listo">("elegir");
  const [progreso, setProgreso] = useState("");
  const [r, setR] = useState<Resultado | null>(null);

  const cerrar = () => {
    if (fase === "leyendo") return;
    setFase("elegir");
    setR(null);
    onCerrar();
  };
  const elegir = async (archivos: FileList | null) => {
    if (!archivos?.length) return;
    setFase("leyendo");
    const rechazados: Rechazo[] = [];
    const buenos: { nombre: string; xml: string }[] = [];
    const lista = Array.from(archivos);
    for (const f of lista) {
      const nombre = f.name.slice(0, 80);
      if (!/\.xml$/i.test(f.name)) rechazados.push({ archivo: nombre, motivo: "no es un archivo XML" });
      else if (f.size > ARCHIVO_MAX) rechazados.push({ archivo: nombre, motivo: "pesa más de 1 MB: un comprobante no es tan grande" });
      else buenos.push({ nombre, xml: await f.text() });
    }
    const total: Resultado = { guardados: 0, repetidos: 0, arreglados: 0, rechazados, lotes: [] };
    const lotes = partirEnLotes(buenos);
    for (const [n, lote] of lotes.entries()) {
      setProgreso(lotes.length > 1 ? `Leyendo la parte ${n + 1} de ${lotes.length}…` : "Leyendo…");
      try {
        const x = await accion<{ lote: string | null; guardados: number; repetidos: number; arreglados: number; rechazados: Rechazo[] }>("impuestos.traer_cotejo_xml", { area: areaId, archivos: lote, ...(corte !== hoy ? { corte } : {}), motivo: MOTIVO });
        total.guardados += x.guardados;
        total.repetidos += x.repetidos;
        total.arreglados += x.arreglados;
        total.rechazados.push(...x.rechazados);
        if (x.lote) total.lotes.push(x.lote);
      } catch (e) {
        const motivo = e instanceof ErrorDeAccion ? e.message : AVISO_ERROR;
        for (const a of lote) total.rechazados.push({ archivo: a.nombre, motivo });
      }
    }
    if (entrada.current) entrada.current.value = "";
    setR(total);
    setFase("listo");
    alTerminar();
  };
  const deshacer = async () => {
    if (!r) return;
    try {
      for (const lote of [...r.lotes].reverse()) await accion("impuestos.deshacer_impuestos", { area: areaId, lote, motivo: "deshecho desde el cotejo" });
      avisar("Lo que trajiste se quitó");
      setR({ ...r, lotes: [] });
    } catch (e) {
      avisar(e instanceof ErrorDeAccion ? e.message : AVISO_ERROR);
    } finally {
      alTerminar();
    }
  };

  return (
    <Dialogo abierto={abierto} onCerrar={cerrar} titulo="Tus recibos y facturas del SAT" clase="imp-ficha">
      {fase !== "listo" && (
        <>
          <p className="imp-gris">Elige los archivos XML que bajaste del SAT: recibos de nómina, facturas que te hicieron o notas de crédito. Puedes elegir muchos a la vez. Nodo solo guarda fechas, montos y folios; no guarda el archivo ni tus datos personales.</p>
          {tienePerfilConRfc && <p className="imp-aviso">Si un comprobante no es del RFC de tu perfil, se deja fuera.</p>}
          <Campo etiqueta="¿Hasta qué día tienen datos?" ayuda="Por omisión, hoy. Lo que Nodo tenga después de esa fecha todavía no aparece en el SAT." type="date" value={corte} max={hoy} onChange={(e) => setCorte(e.target.value || hoy)} disabled={fase === "leyendo"} />
          <input ref={entrada} className="cot-oculto" type="file" accept=".xml,text/xml,application/xml" multiple aria-label="Archivos XML" tabIndex={-1} onChange={(e) => void elegir(e.target.files)} />
          <div className="imp-botones">
            <button type="button" className="boton pri" disabled={fase === "leyendo"} onClick={() => entrada.current?.click()}>
              {fase === "leyendo" ? progreso || "Leyendo…" : "Elegir archivos"}
            </button>
            <button type="button" className="boton" disabled={fase === "leyendo"} onClick={cerrar}>
              Cancelar
            </button>
          </div>
        </>
      )}
      {fase === "listo" && r && (
        <>
          <p className="imp-sub-grande">{r.guardados ? `Se guardaron ${r.guardados} ${r.guardados === 1 ? "comprobante" : "comprobantes"}` : "No se guardó nada nuevo"}</p>
          <ul className="cot-resumen">
            {r.repetidos > 0 && <li>{r.repetidos} {r.repetidos === 1 ? "ya estaba guardado" : "ya estaban guardados"} y no se repite.</li>}
            {r.arreglados > 0 && <li>{r.arreglados} {r.arreglados === 1 ? "cosa se arregló" : "cosas se arreglaron"}: míralas en «Lo que se arregló».</li>}
            {r.rechazados.length > 0 && <li>{r.rechazados.length} {r.rechazados.length === 1 ? "archivo no se pudo leer" : "archivos no se pudieron leer"}.</li>}
          </ul>
          {r.rechazados.length > 0 && (
            <ul className="imp-renglones cot-rechazados" aria-label="Archivos que no se pudieron leer">
              {r.rechazados.map((x, i) => (
                // el nombre lo escribió quien bajó el archivo: se muestra como texto
                <li key={`${x.archivo}-${i}`}>
                  <span className="imp-crece">
                    <b>{x.archivo}</b>
                    <small>{x.motivo}</small>
                  </span>
                </li>
              ))}
            </ul>
          )}
          <p className="imp-aviso">Un XML demuestra que el comprobante existe; no avisa si después se canceló.</p>
          <div className="imp-botones">
            <button type="button" className="boton pri" onClick={cerrar}>
              Listo
            </button>
            {r.lotes.length > 0 && (
              <button type="button" className="boton" onClick={() => void deshacer()}>
                Deshacer lo que traje
              </button>
            )}
          </div>
        </>
      )}
    </Dialogo>
  );
}

export function DialogoDeTotales({ abierto, areaId, ejercicio, hoy, previos, onCerrar, alTerminar }: { abierto: boolean; areaId: string; ejercicio: number; hoy: string; previos: { recibos: number; ganado: string; retenido: string; corte: string | null } | null; onCerrar: () => void; alTerminar: () => void }) {
  const avisar = useAviso();
  const [recibos, setRecibos] = useState(previos ? String(previos.recibos) : "");
  const [ganado, setGanado] = useState(previos?.ganado ?? "");
  const [retenido, setRetenido] = useState(previos?.retenido ?? "");
  const [corte, setCorte] = useState(previos?.corte ?? hoy);
  const [ocupado, setOcupado] = useState(false);
  const valido = /^\d{1,6}$/.test(recibos.trim()) && ganado.trim() !== "" && retenido.trim() !== "" && corte !== "" && corte <= hoy;
  const guardar = async (ev: FormEvent) => {
    ev.preventDefault();
    if (!valido) return;
    setOcupado(true);
    try {
      const r = await accion<{ lote: string; actualizada: boolean }>("impuestos.traer_cotejo_totales", { area: areaId, ejercicio, recibos: Number(recibos), ganado: ganado.trim().replaceAll(",", ""), retenido: retenido.trim().replaceAll(",", ""), corte, motivo: MOTIVO });
      avisar(r.actualizada ? "Totales actualizados" : "Totales guardados", () => void accion("impuestos.deshacer_impuestos", { area: areaId, lote: r.lote, motivo: "deshecho desde el cotejo" }).then(alTerminar));
      onCerrar();
    } catch (e) {
      avisar(e instanceof ErrorDeAccion ? e.message : AVISO_ERROR);
    } finally {
      setOcupado(false);
      alTerminar();
    }
  };
  return (
    <Dialogo abierto={abierto} onCerrar={onCerrar} titulo="Los totales del visor" clase="imp-ficha">
      <p className="imp-gris">Copia del visor de nómina del SAT los totales de {ejercicio}. Con ellos Nodo compara totales; para ver recibo por recibo, trae sus XML.</p>
      <form className="imp-form" onSubmit={(ev) => void guardar(ev)}>
        <Campo etiqueta="Recibos" value={recibos} onChange={(e) => setRecibos(e.target.value)} inputMode="numeric" placeholder="24" />
        <Campo etiqueta="Fecha de corte del visor" type="date" value={corte} max={hoy} onChange={(e) => setCorte(e.target.value)} />
        <Campo etiqueta="Lo que ganaste" value={ganado} onChange={(e) => setGanado(e.target.value)} inputMode="decimal" placeholder="524250.00" />
        <Campo etiqueta="Lo que te quitaron de impuestos" value={retenido} onChange={(e) => setRetenido(e.target.value)} inputMode="decimal" placeholder="92500.00" />
        <div className="imp-botones imp-ancho">
          <button type="submit" className="boton pri" disabled={ocupado || !valido}>
            Guardar totales
          </button>
          <button type="button" className="boton" onClick={onCerrar}>
            Cancelar
          </button>
        </div>
      </form>
    </Dialogo>
  );
}

type Camino = "corregir" | "patron" | "no";

export function DialogoDeRecibo({ item, areaId, areaTrabajo, ejercicio, onCerrar, alQuererXml, alTerminar }: { item: ItemDeRecibo | undefined; areaId: string; areaTrabajo: string | null; ejercicio: number; onCerrar: () => void; alQuererXml: () => void; alTerminar: () => void }) {
  const avisar = useAviso();
  const trabajo = useNivel(areaTrabajo ?? "");
  const [camino, setCamino] = useState<Camino>("corregir");
  const [ocupado, setOcupado] = useState(false);
  if (!item) return null;
  const puedeCorregir = item.correccion != null && areaTrabajo !== null && trabajo.escribe && item.version !== null;
  const eleccion: Camino = camino === "corregir" && !puedeCorregir ? "patron" : camino;
  const titulo = `Recibo del ${new Intl.DateTimeFormat("es-MX", { day: "numeric", month: "long", timeZone: "UTC" }).format(new Date(`${item.fecha}T00:00:00Z`))}`;
  const dice = (v: string | null) => (v === null ? "—" : peso(v));
  const marca = (a: string | null, b: string | null) => a !== null && b !== null && a !== b;
  const antes = item.efecto?.antes;
  const despues = item.efecto?.despues;
  const rotuloSaldo = (x: { sentido: string; neto: string }) => `${peso(String(Math.abs(Number(x.neto))))} ${SENTIDO[x.sentido] ?? ""}`.trim();

  const confirmar = async () => {
    setOcupado(true);
    try {
      if (eleccion === "corregir" && item.correccion) {
        const c = await accion<{ lote: string }>("trabajo.corregir_recibo", { area: areaTrabajo, recibo: item.correccion.recibo, version: item.correccion.version, deducciones: item.correccion.deducciones, motivo: "corregido desde el cotejo con el SAT" });
        let nota: string | null = null;
        try {
          nota = (await accion<{ lote: string }>("impuestos.anotar_cotejo", { area: areaId, ejercicio, clave: item.clave, estado: "arreglado", detalle: "Corregiste tu recibo", motivo: MOTIVO })).lote;
        } catch {
          // el recibo ya quedó corregido; la nota es solo el recuerdo
        }
        avisar("Recibo corregido en Trabajo", () => {
          void (async () => {
            try {
              if (nota) await accion("impuestos.deshacer_impuestos", { area: areaId, lote: nota, motivo: "deshecho desde el cotejo" });
              await accion("nucleo.deshacer_carga", { lote: c.lote, motivo: "deshecho desde el cotejo" });
            } catch (e) {
              avisar(e instanceof ErrorDeAccion ? e.message : AVISO_ERROR);
            } finally {
              alTerminar();
            }
          })();
        });
      } else if (eleccion === "patron") {
        await accion("impuestos.anotar_cotejo", { area: areaId, ejercicio, clave: item.clave, estado: "pedido", motivo: MOTIVO });
        avisar("Anotado: ya lo pediste");
      } else {
        onCerrar();
        alQuererXml();
        return;
      }
      onCerrar();
    } catch (e) {
      avisar(e instanceof ErrorDeAccion ? e.message : AVISO_ERROR);
    } finally {
      setOcupado(false);
      alTerminar();
    }
  };

  const opciones: { clave: Camino; titulo: string; texto: string; apagada?: string }[] = [
    { clave: "corregir", titulo: `Dice ${dice(item.isr_sat)}`, texto: "Se corrige tu recibo en Trabajo y queda igual que el SAT", ...(puedeCorregir ? {} : { apagada: item.correccion == null ? "Este recibo no se puede corregir desde aquí" : "Necesitas permiso para escribir en Trabajo" }) },
    { clave: "patron", titulo: `Dice ${dice(item.isr_nodo)}`, texto: "Pídele a tu patrón que corrija el recibo ante el SAT" },
    { clave: "no", titulo: "No lo encuentro", texto: "Bájalo del visor en XML y súbelo: se llena solo" },
  ];
  const boton = eleccion === "corregir" ? `Corregir a ${dice(item.isr_sat)}` : eleccion === "patron" ? "Ya lo pedí" : "Elegir el XML";

  return (
    <Dialogo abierto onCerrar={onCerrar} titulo={titulo} clase="imp-ficha cot-ficha">
      <table className="cot-compara">
        <thead>
          <tr>
            <th scope="col">{item.empleo ? `Pago de ${item.empleo}` : "Pago"}</th>
            <th scope="col">Tu recibo</th>
            <th scope="col">El SAT</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <th scope="row">Lo que ganaste<small>Percepciones</small></th>
            <td>{marca(item.ganado_nodo, item.ganado_sat) ? <mark>{dice(item.ganado_nodo)}</mark> : dice(item.ganado_nodo)}</td>
            <td>{marca(item.ganado_nodo, item.ganado_sat) ? <mark>{dice(item.ganado_sat)}</mark> : dice(item.ganado_sat)}</td>
          </tr>
          <tr>
            <th scope="row">Lo que te quitaron de impuestos<small>ISR retenido</small></th>
            <td>{marca(item.isr_nodo, item.isr_sat) ? <mark>{dice(item.isr_nodo)}</mark> : dice(item.isr_nodo)}</td>
            <td>{marca(item.isr_nodo, item.isr_sat) ? <mark>{dice(item.isr_sat)}</mark> : dice(item.isr_sat)}</td>
          </tr>
          <tr>
            <th scope="row">Folio, termina en<small>Folio fiscal</small></th>
            <td>{ultimos(item.folio_nodo) ?? "Sin anotar"}</td>
            <td>{ultimos(item.folio_sat) ?? "—"}</td>
          </tr>
        </tbody>
      </table>
      {item.difiere.includes("ganado") && <p className="imp-aviso">También difiere lo que ganaste. Eso se revisa en Trabajo: desde aquí solo se corrige el impuesto retenido.</p>}
      <fieldset className="cot-opciones">
        <legend>¿Qué dice el papel?</legend>
        {opciones.map((o) => (
          <label key={o.clave} className={`cot-opcion${eleccion === o.clave ? " elegida" : ""}${o.apagada ? " apagada" : ""}`}>
            <input type="radio" name="camino" value={o.clave} checked={eleccion === o.clave} disabled={!!o.apagada} onChange={() => setCamino(o.clave)} />
            <span className="imp-crece">
              <b>{o.titulo}</b>
              <small>{o.apagada ?? o.texto}</small>
            </span>
            <i aria-hidden="true" />
          </label>
        ))}
      </fieldset>
      <div className="cot-resultado" aria-live="polite">
        <span className="cot-rotulo">En tu declaración</span>
        {eleccion === "corregir" && antes && despues ? (
          <>
            <strong>
              {rotuloSaldo(despues)} <small>en vez de {rotuloSaldo(antes)}</small>
            </strong>
            <p className="imp-chica">Es mejor que Nodo diga lo mismo que el SAT, aunque sea menos. Es un estimado, no asesoría fiscal.</p>
          </>
        ) : eleccion === "corregir" ? (
          <p className="imp-chica">Todavía no se puede calcular cómo cambia tu saldo: faltan datos en Impuestos. El recibo sí se corrige.</p>
        ) : (
          <p className="imp-chica">{eleccion === "patron" ? "Tu estimado se queda como está hasta que el recibo cambie." : "Con el XML del recibo, Nodo lo compara solo."}</p>
        )}
      </div>
      <div className="imp-botones cot-pie">
        <button type="button" className="boton" onClick={onCerrar}>
          Cancelar
        </button>
        <button type="button" className="boton pri" disabled={ocupado} onClick={() => void confirmar()}>
          {boton}
        </button>
      </div>
      {item.nota && <p className="imp-chica">{item.nota.estado === "pedido" ? `Ya lo pediste el ${fechaLargaConAnio(item.nota.fecha)}.` : `Entendido el ${fechaLargaConAnio(item.nota.fecha)}.`}</p>}
    </Dialogo>
  );
}
