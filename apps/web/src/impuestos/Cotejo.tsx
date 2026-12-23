import { type ReactNode, useRef, useState } from "react";
import { ErrorDeAccion, accion, useAccion } from "../lib/api.ts";
import { hoyLocal } from "../lib/formato.ts";
import { useNivel } from "../tablero/nivel.ts";
import { useAviso } from "../ui/Aviso.tsx";
import { Dialogo } from "../ui/Dialogo.tsx";
import { Cargando } from "../ui/Estados.tsx";
import { DibujoDeArchivo, DibujoDeLibreta } from "./CotejoDibujos.tsx";
import { DialogoDeRecibo, DialogoDeTotales, DialogoDeXml, type ItemDeRecibo } from "./CotejoDialogos.tsx";
import { CabeceraDeEjercicio, Hoja, aniosPosibles, fechaLargaConAnio, peso, plural, useEjercicio } from "./comun.tsx";
import "./impuestos.css";
import "./cotejo.css";

// «Cotejo con el SAT»: lo que Nodo tiene frente a lo que la persona trajo del SAT. Nodo no entra al SAT ni pide contraseña, CIEC ni
// e.firma; no decide qué es deducible, lo explica. Estimado, no asesoría fiscal.

export interface ItemDeFactura {
  clave: string;
  estado: "cuadra" | "sin_clasificar" | "efectivo" | "falta_en_nodo" | "falta_en_sat" | "no_dicen_lo_mismo" | "nota_de_credito";
  fecha: string;
  concepto: string;
  monto: string;
  monto_sat: string | null;
  uso_cfdi: string | null;
  explica: string;
  fundamento: string | null;
  nota: { estado: "pedido" | "entendido"; fecha: string } | null;
}
interface Totales {
  recibos: number;
  ganado: string;
  retenido: string;
}
export interface VistaCotejo {
  al_dia: boolean;
  hoy: string;
  ejercicio: number;
  hay_datos: boolean;
  titular: "sin_datos" | "cuadra" | "sat_retuvo_menos" | "faltan_en_archivos" | "sat_retuvo_mas" | "revisar";
  nodo: Totales;
  sat: (Totales & { corte: string | null; de: "totales" | "comprobantes" }) | null;
  diferencia_retenido: string;
  comparados: { corte: string } | null;
  recibos: ItemDeRecibo[];
  cuadran: { recibos: number; de: number; facturas: number; facturas_de: number };
  facturas: ItemDeFactura[];
  hay_facturas_del_sat: boolean;
  arreglados: { clave: string; etiqueta: string; detalle: string; fecha: string; monto: string | null }[];
  avisos: string[];
  ejercicios?: number[];
  area_trabajo: string | null;
  rfc_en_perfil: boolean;
  reglas: { titulo: string; valor: string; detalle: string; fuente: string }[];
}

const MESES = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];
const utc = (iso: string) => new Date(`${iso}T00:00:00Z`);
export const diaMesLargo = (iso: string) => new Intl.DateTimeFormat("es-MX", { day: "numeric", month: "long", timeZone: "UTC" }).format(utc(iso));
const AVISO_ERROR = "No se pudo. Inténtalo otra vez.";
const MOTIVO = "desde el cotejo";

const GLIFO: Record<ItemDeRecibo["estado"], string> = { cuadra: "ok", falta_en_sat: "falta", no_dicen_lo_mismo: "mal", aun: "espera", falta_en_nodo: "nodo", sin_emparejar: "duda" };
const DICE_BASE: Record<ItemDeRecibo["estado"], string> = { cuadra: "cuadra", falta_en_sat: "falta en el SAT", no_dicen_lo_mismo: "no dicen lo mismo", aun: "todavía no aparece", falta_en_nodo: "falta en Nodo", sin_emparejar: "no se pudo emparejar" };
/** Con XML solo se sabe qué archivos se trajeron: «falta en el SAT» se dice cuando la persona confirmó que tampoco está en el visor. */
const dice = (i: ItemDeRecibo): string => (i.estado === "falta_en_sat" && !i.confirmado ? "no está en tus archivos" : DICE_BASE[i.estado]);
const DE_FACTURA: Record<ItemDeFactura["estado"], string> = { cuadra: "Cuadra", sin_clasificar: "Sin clasificar", efectivo: "En efectivo", falta_en_nodo: "Falta en Nodo", falta_en_sat: "Falta en el SAT", no_dicen_lo_mismo: "No dicen lo mismo", nota_de_credito: "Nota de crédito" };
const BAJO_FACTURA = (f: ItemDeFactura): string =>
  ({ cuadra: "La tienen los dos", sin_clasificar: `Su uso del CFDI es ${f.uso_cfdi ?? "desconocido"}, no de deducción personal`, efectivo: "Pagada en efectivo", falta_en_nodo: "El SAT la tiene y tú no", falta_en_sat: "Entre lo que trajiste del SAT no está", no_dicen_lo_mismo: f.monto_sat ? `El SAT dice ${peso(f.monto_sat)}` : "Los montos no coinciden", nota_de_credito: "Resta de lo que deduces" })[f.estado];

const Par = ({ estado, extra = false }: { estado: ItemDeRecibo["estado"]; extra?: boolean }) => <i className={`cot-par ${GLIFO[estado]}${extra ? " extra" : ""}`} aria-hidden="true" />;

function Papel({ clase, titulo, sub, filas }: { clase: string; titulo: string; sub: string; filas: { que: string; valor: string; marca: boolean }[] }) {
  return (
    <div className={`cot-papel ${clase}`}>
      <p>
        <b>{titulo}</b>
        <small>{sub}</small>
      </p>
      <dl>
        {filas.map((f) => (
          <div key={f.que}>
            <dt>{f.que}</dt>
            <dd>{f.marca ? <mark>{f.valor}</mark> : f.valor}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

function Via({ dibujo, titulo, etiqueta, texto, boton, principal, alElegir, puede }: { dibujo: ReactNode; titulo: string; etiqueta: string; texto: string; boton: string; principal: boolean; alElegir: () => void; puede: boolean }) {
  return (
    <section className="hoja imp-bloque cot-via">
      <div className="cot-escena">{dibujo}</div>
      <h2 className="imp-h2">
        {titulo} <span>{etiqueta}</span>
      </h2>
      <p className="imp-gris">{texto}</p>
      {puede && (
        <div className="imp-botones">
          <button type="button" className={`boton${principal ? " pri" : ""}`} onClick={alElegir}>
            {boton}
          </button>
        </div>
      )}
    </section>
  );
}

function DondeSeBajan({ ejercicio }: { ejercicio: number }) {
  return (
    <>
      <Hoja titulo="Dónde se bajan" clase="cot-seis">
        <ol className="imp-renglones cot-numerada">
          <li>
            <span className="imp-crece">
              <b>Entra tú a sat.gob.mx</b>
              <small>Declaraciones para personas, luego Visores</small>
            </span>
          </li>
          <li>
            <span className="imp-crece">
              <b>Abre Nómina trabajador y elige {ejercicio}</b>
              <small>Fíjate en la fecha de corte: lo reciente puede tardar en aparecer</small>
            </span>
          </li>
          <li>
            <span className="imp-crece">
              <b>Descarga los XML y tráelos aquí</b>
              <small>Para las facturas, abre Deducciones personales</small>
            </span>
          </li>
        </ol>
      </Hoja>
      <Hoja titulo="Lo que Nodo no hace" clase="cot-cinco">
        <ul className="imp-renglones">
          <li>
            <span className="imp-crece">
              <b>No pide tu contraseña, tu CIEC ni tu e.firma</b>
              <small>Ni las guarda. Si alguien te las pide aquí, no las des</small>
            </span>
          </li>
          <li>
            <span className="imp-crece">
              <b>No entra al SAT por ti</b>
              <small>Tampoco cambia nada allá</small>
            </span>
          </li>
          <li>
            <span className="imp-crece">
              <b>No copia los datos personales del archivo</b>
              <small>Solo guarda fechas, montos y folios</small>
            </span>
          </li>
        </ul>
      </Hoja>
    </>
  );
}

/** Los renglones de un mes: arriba el de Nodo, abajo el del SAT, en un disco partido. */
function Cinta({ recibos }: { recibos: ItemDeRecibo[] }) {
  const porMes = MESES.map((m, k) => ({ m, items: recibos.filter((i) => Number(i.fecha.slice(5, 7)) === k + 1) }));
  return (
    <ol className="cot-cinta">
      {porMes.map(({ m, items }) => (
        <li key={m} aria-label={`${m}: ${items.length ? items.map((i) => dice(i)).join(", ") : "sin recibos"}`}>
          <span>{items.map((i, n) => <Par key={i.clave} estado={i.estado} extra={n >= 2} />)}</span>
          <b>{m}</b>
          <small>{items.length > 2 ? `${items.length} recibos` : ""}</small>
        </li>
      ))}
    </ol>
  );
}

function Leyenda({ recibos }: { recibos: ItemDeRecibo[] }) {
  const hay = (e: ItemDeRecibo["estado"]) => recibos.some((i) => i.estado === e);
  return (
    <p className="cot-claves">
      <span><Par estado="cuadra" />Arriba el tuyo, abajo el del SAT: cuadran</span>
      <span><Par estado="falta_en_sat" />No está en lo que trajiste del SAT</span>
      <span><Par estado="no_dicen_lo_mismo" />No dicen lo mismo</span>
      <span><Par estado="aun" />Aún no aparece o no te lo pagan</span>
      {hay("falta_en_nodo") && <span><Par estado="falta_en_nodo" />Falta en Nodo</span>}
      {hay("sin_emparejar") && <span><Par estado="sin_emparejar" />Hay varios iguales</span>}
    </p>
  );
}

export function Cotejo({ areaId, alCambiar, alDeclaracion }: { areaId: string; alCambiar?: () => void; alDeclaracion?: () => void }) {
  const [ejercicio, poner] = useEjercicio(areaId);
  const lectura = useAccion<VistaCotejo>("impuestos.cotejo", { area: areaId, ejercicio });
  const nivel = useNivel(areaId);
  const avisar = useAviso();
  const [abierta, setAbierta] = useState<"reglas" | "traer" | "xml" | "totales" | { recibo: string } | null>(null);
  const [ocupado, setOcupado] = useState(false);
  // mientras se vuelve a leer, lo último que se vio se queda en pantalla: así un cuadro abierto no pierde lo que lleva
  const ultima = useRef<VistaCotejo | null>(null);
  if (lectura.datos) ultima.current = lectura.datos;
  const v = lectura.datos ?? (ultima.current?.ejercicio === ejercicio ? ultima.current : undefined);
  if (lectura.error) return <p className="imp-aviso">No se pudo leer el cotejo. Inténtalo otra vez.</p>;
  if (!v) return <Cargando que="tu cotejo" />;

  const recargar = () => {
    lectura.recargar();
    alCambiar?.();
  };
  const anotar = async (clave: string, estado: "pedido" | "entendido" | "confirmado", etiqueta: string) => {
    setOcupado(true);
    try {
      const r = await accion<{ lote: string }>("impuestos.anotar_cotejo", { area: areaId, ejercicio, clave, estado, motivo: MOTIVO });
      avisar(estado === "pedido" ? "Anotado: ya lo pediste" : estado === "confirmado" ? "Anotado: tampoco está en el visor" : "Anotado: entendido", () => void accion("impuestos.deshacer_impuestos", { area: areaId, lote: r.lote, motivo: `deshecho: ${etiqueta}` }).then(recargar));
    } catch (e) {
      avisar(e instanceof ErrorDeAccion ? e.message : AVISO_ERROR);
    } finally {
      setOcupado(false);
      recargar();
    }
  };
  const copiar = async (texto: string) => {
    try {
      await navigator.clipboard.writeText(texto);
      avisar("Mensaje copiado");
    } catch {
      avisar("No se pudo copiar: selecciona el texto y cópialo");
    }
  };

  const anios = aniosPosibles([Number(hoyLocal().slice(0, 4)) - 1, ...(v.ejercicios ?? [])], ejercicio);
  const encabezado = <CabeceraDeEjercicio anios={anios} ejercicio={ejercicio} alCambiar={poner} hoy={v.hoy} incompleto={false} alReglas={() => setAbierta("reglas")} />;
  const pie = <p className="imp-pie">Nodo no entra al SAT ni pide tu contraseña, tu CIEC ni tu e.firma. Tú bajas los archivos y aquí se comparan. Un XML demuestra que el comprobante existe; no avisa si después se canceló.</p>;
  const dialogos = (
    <>
      <Dialogo abierto={abierta === "reglas"} onCerrar={() => setAbierta(null)} titulo="Con qué reglas se compara" clase="imp-ficha">
        <ul className="imp-renglones imp-reglas">
          {v.reglas.map((r) => (
            <li key={r.titulo}>
              <span className="imp-crece">
                <b>{r.titulo}</b>
                <small>{r.valor}</small>
              </span>
              <span className="imp-fuente">
                <b>{r.detalle}</b>
                <small>{r.fuente}</small>
              </span>
            </li>
          ))}
        </ul>
        <p className="imp-aviso">Lo que tenga el SAT manda al declarar. Si algo no te cuadra, pregúntale a tu patrón, al SAT o a un contador.</p>
        <button type="button" className="boton imp-cerrar" onClick={() => setAbierta(null)}>
          Cerrar
        </button>
      </Dialogo>
      <Dialogo abierto={abierta === "traer"} onCerrar={() => setAbierta(null)} titulo="Traer lo nuevo del SAT" clase="imp-ficha">
        <div className="cot-dos-vias">
          <Via dibujo={<DibujoDeArchivo sigla="XML" />} titulo="Tus recibos y facturas" etiqueta="Lo más exacto" texto="Cada comprobante con su detalle. Puedes elegir muchos a la vez." boton="Elegir archivos" principal alElegir={() => setAbierta("xml")} puede={nivel.escribe} />
          <Via dibujo={<DibujoDeLibreta />} titulo="Escribirlo a mano" etiqueta="Sin archivos" texto="Copia tres números del visor: recibos, lo que ganaste y lo que te quitaron." boton="Escribir los totales" principal={false} alElegir={() => setAbierta("totales")} puede={nivel.escribe} />
        </div>
        <button type="button" className="boton imp-cerrar" onClick={() => setAbierta(null)}>
          Cerrar
        </button>
      </Dialogo>
      <DialogoDeXml abierto={abierta === "xml"} areaId={areaId} hoy={v.hoy} tienePerfilConRfc={v.rfc_en_perfil} onCerrar={() => setAbierta(null)} alTerminar={recargar} />
      <DialogoDeTotales abierto={abierta === "totales"} areaId={areaId} ejercicio={ejercicio} hoy={v.hoy} previos={v.sat?.de === "totales" ? v.sat : null} onCerrar={() => setAbierta(null)} alTerminar={recargar} />
      {typeof abierta === "object" && abierta !== null && (
        <DialogoDeRecibo
          item={v.recibos.find((i) => i.clave === abierta.recibo)}
          areaId={areaId}
          areaTrabajo={v.area_trabajo}
          ejercicio={ejercicio}
          onCerrar={() => setAbierta(null)}
          alQuererXml={() => setAbierta("xml")}
          alTerminar={recargar}
        />
      )}
    </>
  );

  if (!v.al_dia)
    return (
      <>
      <section className="imp-pagina cot-pagina" aria-label="Cotejo con el SAT">
        {encabezado}
        <Hoja>
          <p className="imp-dicho">Tu área de Impuestos necesita ponerse al día</p>
          <p className="imp-gris">Para guardar lo que traigas del SAT hace falta ponerla al día. Quien administra el espacio lo hace desde el menú del área, en «Poner al día».</p>
        </Hoja>
        {pie}
      </section>
      {dialogos}
      </>
    );

  // ---- sin nada traído
  if (!v.hay_datos)
    return (
      <>
      <section className="imp-pagina cot-pagina" aria-label="Cotejo con el SAT">
        {encabezado}
        <Hoja clase="cot-vacio">
          <p className="imp-dicho">Todavía no hay nada del SAT que comparar</p>
          <p className="imp-gris">{nivel.escribe ? "Baja tus datos y tráelos de una de estas dos formas. Con cualquiera basta para empezar." : "Quien puede escribir en esta área trae los datos del SAT. Tú puedes mirar."}</p>
        </Hoja>
        <div className="cot-fila">
          <Via dibujo={<DibujoDeArchivo sigla="XML" />} titulo="Tus recibos y facturas" etiqueta="Lo más exacto" texto="Cada comprobante con su detalle. Puedes elegir muchos a la vez." boton="Elegir archivos" principal alElegir={() => setAbierta("xml")} puede={nivel.escribe} />
          <Via dibujo={<DibujoDeLibreta />} titulo="Escribirlo a mano" etiqueta="Sin archivos" texto="Copia tres números del visor: recibos, lo que ganaste y lo que te quitaron." boton="Escribir los totales" principal={false} alElegir={() => setAbierta("totales")} puede={nivel.escribe} />
        </div>
        <div className="cot-fila">
          <DondeSeBajan ejercicio={ejercicio} />
        </div>
        {pie}
      </section>
      {dialogos}
      </>
    );

  const pendientes = v.recibos.filter((i) => ["falta_en_sat", "no_dicen_lo_mismo", "falta_en_nodo", "sin_emparejar"].includes(i.estado));
  const porAtender = pendientes.filter((i) => i.nota?.estado !== "entendido");
  const entendidos = pendientes.filter((i) => i.nota?.estado === "entendido");
  const aun = v.recibos.filter((i) => i.estado === "aun");
  const malos = v.recibos.filter((i) => i.estado !== "cuadra" && i.estado !== "aun").length;
  const dif = Math.abs(Number(v.diferencia_retenido));
  const fecha = (iso: string) => diaMesLargo(iso);
  const titulo =
    v.titular === "cuadra"
      ? "Todo cuadra. El SAT tiene lo mismo que tú"
      : v.titular === "faltan_en_archivos"
        ? `Entre lo que trajiste del SAT faltan ${peso(String(dif))} de lo que ya te quitaron`
        : v.titular === "sat_retuvo_menos"
          ? `Al SAT le faltan ${peso(String(dif))} de lo que ya te quitaron`
        : v.titular === "sat_retuvo_mas"
          ? `El SAT dice que te quitaron ${peso(String(dif))} más de lo que tú tienes`
          : `Hay ${malos + v.facturas.filter((f) => !["cuadra", "nota_de_credito"].includes(f.estado)).length} cosas que revisar`;
  const detalle =
    v.titular === "cuadra"
      ? `${v.recibos.length ? (v.cuadran.de === 1 ? `El recibo de ${ejercicio}` : `Los ${v.cuadran.de} recibos de ${ejercicio}`) : "Los totales de lo que ganaste y lo que te quitaron"}${v.cuadran.facturas_de ? (v.cuadran.facturas_de === 1 ? " y tu factura" : ` y tus ${v.cuadran.facturas_de} facturas`) : ""} ${v.cuadran.de === 1 && !v.cuadran.facturas_de ? "coincide" : "coinciden"}. Quedó revisado el ${fechaLargaConAnio(v.hoy)}.`
      : v.titular === "faltan_en_archivos"
        ? "Es impuesto retenido (ISR). Quizá solo falta traer esos recibos: búscalos en el visor del SAT y trae su XML. Hasta confirmarlo no se sabe si el SAT los tiene."
        : v.titular === "sat_retuvo_menos"
          ? `Es impuesto retenido (ISR). Si no se aclara, ese dinero no contaría a tu favor al declarar.${malos ? ` Viene de ${malos === 1 ? "un recibo" : `${malos} recibos`}${v.cuadran.de ? `; ${v.cuadran.recibos === 1 ? "el otro cuadra" : `los otros ${v.cuadran.recibos} cuadran`}` : ""}.` : ""}`
        : v.titular === "sat_retuvo_mas"
          ? "Revisa tus recibos en Trabajo: puede faltar uno, o tener mal escrito el impuesto retenido."
          : "Mira abajo cada renglón: para cada uno hay qué hacer.";
  const sat = v.sat;
  const marca = (a: string, b?: string) => b !== undefined && a !== b;

  return (
    <>
    <section className="imp-pagina cot-pagina" aria-label="Cotejo con el SAT">
      {encabezado}

      <section className="hoja imp-bloque cot-hero">
        {sat ? (
          <div className="cot-mesa" role="img" aria-label={`Tus recibos dicen ${peso(v.nodo.retenido)} de impuesto retenido; el SAT, ${peso(sat.retenido)}`}>
            <Papel clase="p1" titulo="Tus recibos" sub={`al ${diaMesLargo(v.hoy)}`} filas={[{ que: "Recibos", valor: String(v.nodo.recibos), marca: false }, { que: "Ganaste", valor: peso(v.nodo.ganado), marca: false }, { que: "Te quitaron de impuestos", valor: peso(v.nodo.retenido), marca: false }]} />
            <Papel
              clase="p2"
              titulo="Lo que dice el SAT"
              sub={sat.corte ? `${sat.de === "totales" ? "visor" : "tus archivos"} del ${diaMesLargo(sat.corte)}` : "tus archivos"}
              filas={[
                { que: "Recibos", valor: String(sat.recibos), marca: v.nodo.recibos !== sat.recibos },
                { que: "Ganaste", valor: peso(sat.ganado), marca: marca(v.nodo.ganado, sat.ganado) },
                { que: "Te quitaron de impuestos", valor: peso(sat.retenido), marca: marca(v.nodo.retenido, sat.retenido) },
              ]}
            />
          </div>
        ) : null}
        <div className="cot-hero-texto">
          <p className="imp-dicho">{titulo}</p>
          <p className="imp-gris">{detalle}</p>
          <div className="imp-botones">
            {v.titular === "cuadra" ? (
              <>
                {alDeclaracion && (
                  <button type="button" className="boton pri" onClick={alDeclaracion}>
                    Seguir con la declaración
                  </button>
                )}
                {nivel.escribe && (
                  <button type="button" className={`boton${alDeclaracion ? "" : " pri"}`} onClick={() => setAbierta("traer")}>
                    Traer otra vez
                  </button>
                )}
              </>
            ) : (
              <>
                {nivel.escribe && (
                  <button type="button" className="boton pri" onClick={() => setAbierta("traer")}>
                    Traer lo nuevo del SAT
                  </button>
                )}
                {porAtender.length > 0 && (
                  <a className="boton" href="#cot-por-ver">
                    {porAtender.length === 1 ? "Ver el recibo" : `Ver los ${porAtender.length} recibos`}
                  </a>
                )}
              </>
            )}
          </div>
        </div>
      </section>

      {v.recibos.some((i) => i.sin_xml) && <p className="imp-aviso">{plural(v.recibos.filter((i) => i.sin_xml).length, "Un recibo no tiene", "Algunos recibos no tienen")} su XML, pero los totales del visor que escribiste cuadran con los de Nodo: no es un pendiente.</p>}
      {v.avisos.map((a) => (
        <p className="imp-aviso" key={a}>
          {a}
        </p>
      ))}

      {v.recibos.length > 0 && (
        <Hoja titulo="Recibo por recibo" extra={`${v.cuadran.recibos} de ${v.cuadran.de} cuadran`}>
          <Cinta recibos={v.recibos} />
          <Leyenda recibos={v.recibos} />
        </Hoja>
      )}
      {v.recibos.length === 0 && v.sat && v.comparados && (
        <Hoja titulo="Totales del año" extra={v.sat.corte ? `corte del ${diaMesLargo(v.sat.corte)}` : undefined}>
          <table className="cot-tabla">
            <thead>
              <tr>
                <th scope="col">Hasta el corte</th>
                <th scope="col">Tú</th>
                <th scope="col">El SAT</th>
              </tr>
            </thead>
            <tbody>
              <tr><th scope="row">Recibos</th><td>{v.nodo.recibos}</td><td>{v.sat.recibos}</td></tr>
              <tr><th scope="row">Lo que ganaste</th><td>{peso(v.nodo.ganado)}</td><td>{peso(v.sat.ganado)}</td></tr>
              <tr className={marca(v.nodo.retenido, v.sat.retenido) ? "dif" : undefined}><th scope="row">Lo que te quitaron</th><td>{marca(v.nodo.retenido, v.sat.retenido) ? <mark>{peso(v.nodo.retenido)}</mark> : peso(v.nodo.retenido)}</td><td>{marca(v.nodo.retenido, v.sat.retenido) ? <mark>{peso(v.sat.retenido)}</mark> : peso(v.sat.retenido)}</td></tr>
            </tbody>
          </table>
        </Hoja>
      )}

      <div className="cot-fila" id="cot-por-ver">
        {porAtender.map((i) => (
          <TarjetaDeRecibo key={i.clave} i={i} ocupado={ocupado} puede={nivel.escribe} fecha={fecha} copiar={copiar} anotar={anotar} comparar={() => setAbierta({ recibo: i.clave })} traer={() => setAbierta("xml")} />
        ))}
      </div>

      {aun.length > 0 && (
        <Hoja titulo="Todavía no aparecen" extra={`${aun.length}`}>
          <ul className="imp-renglones cot-pares">
            {aun.map((i) => (
              <li key={i.clave}>
                <span className="imp-crece">
                  <b>{diaMesLargo(i.fecha)}</b>
                  <small>{i.motivo === "futuro" ? "Aún no te lo pagan" : "Es posterior al corte del SAT: todavía no aparece"}</small>
                </span>
                <span className="imp-der">
                  <b>{peso(i.isr_nodo ?? "0")}</b>
                  <small>de impuesto</small>
                </span>
              </li>
            ))}
          </ul>
        </Hoja>
      )}
      {entendidos.length > 0 && (
        <Hoja titulo="Lo que ya entendiste" extra={`${entendidos.length}`}>
          <ul className="imp-renglones cot-pares">
            {entendidos.map((i) => (
              <li key={i.clave}>
                <span className="imp-crece">
                  <b>{diaMesLargo(i.fecha)}</b>
                  <small>{dice(i)[0]!.toUpperCase() + dice(i).slice(1)}. Entendido el {diaMesLargo(i.nota!.fecha)}</small>
                </span>
              </li>
            ))}
          </ul>
        </Hoja>
      )}

      <Hoja titulo="Tus facturas para deducir" extra={v.hay_facturas_del_sat ? `${v.cuadran.facturas} de ${v.cuadran.facturas_de} cuadran` : undefined}>
        {v.hay_facturas_del_sat ? (
          <>
            <ul className="imp-renglones cot-pares">
              {v.facturas.map((f) => (
                <li key={f.clave}>
                  <span className="imp-crece">
                    <b>{f.concepto}</b>
                    <small>{BAJO_FACTURA(f)}</small>
                  </span>
                  <span className="imp-der">
                    <b>{peso(f.monto)}</b>
                    <small>
                      <b className={f.estado === "cuadra" ? "imp-bien" : "cot-ojo"}>{DE_FACTURA[f.estado]}</b>
                    </small>
                  </span>
                </li>
              ))}
            </ul>
            {v.facturas
              .filter((f) => f.estado !== "cuadra")
              .map((f) => (
                <div className="imp-aparte cot-aparte" key={f.clave}>
                  <span className="imp-crece">
                    <b>
                      {f.concepto}, {diaMesLargo(f.fecha)}, {peso(f.monto)}
                    </b>
                    <small>{f.explica}</small>
                    {f.fundamento && <small>{f.fundamento}</small>}
                    {f.nota && <small>{f.nota.estado === "pedido" ? `Ya lo pediste el ${diaMesLargo(f.nota.fecha)}` : `Entendido el ${diaMesLargo(f.nota.fecha)}`}</small>}
                  </span>
                  {nivel.escribe && f.nota?.estado !== "entendido" && (
                    <span className="cot-botones-fila">
                      {f.estado === "sin_clasificar" && f.nota?.estado !== "pedido" && (
                        <button type="button" className="boton" disabled={ocupado} onClick={() => void anotar(f.clave, "pedido", f.concepto)}>
                          Ya lo pedí
                        </button>
                      )}
                      <button type="button" className="boton" disabled={ocupado} onClick={() => void anotar(f.clave, "entendido", f.concepto)}>
                        Entendido
                      </button>
                    </span>
                  )}
                </div>
              ))}
          </>
        ) : (
          <>
            <p className="imp-gris">Todavía no has traído facturas del SAT. Bájalas en XML (en el portal, Deducciones personales) y tráelas para ver cuáles cuadran con las que registraste.</p>
            {nivel.escribe && (
              <button type="button" className="boton cot-solo" onClick={() => setAbierta("xml")}>
                Elegir archivos
              </button>
            )}
          </>
        )}
      </Hoja>

      {v.arreglados.length > 0 && (
        <Hoja titulo="Lo que se arregló">
          <ul className="imp-renglones cot-pares">
            {v.arreglados.map((a) => (
              <li key={`${a.clave}-${a.fecha}`}>
                <span className="imp-crece">
                  <b>{a.etiqueta}</b>
                  <small>Se arregló el {fechaLargaConAnio(a.fecha)}</small>
                </span>
                <span className="imp-der">
                  {a.monto && <b>{peso(a.monto)}</b>}
                  <small>
                    <b className="imp-bien">{a.detalle}</b>
                  </small>
                </span>
              </li>
            ))}
          </ul>
        </Hoja>
      )}

      {pie}
    </section>
    {dialogos}
    </>
  );
}

function TarjetaDeRecibo({ i, ocupado, puede, fecha, copiar, anotar, comparar, traer }: { i: ItemDeRecibo; ocupado: boolean; puede: boolean; fecha: (f: string) => string; copiar: (t: string) => Promise<void>; anotar: (c: string, e: "pedido" | "entendido" | "confirmado", n: string) => Promise<void>; comparar: () => void; traer: () => void }) {
  const mensaje = `Hola. Mi recibo de nómina del ${fecha(i.fecha)} no aparece en el visor del SAT. ¿Pueden revisar si quedó timbrado? Gracias.`;
  const dif = i.difiere;
  const cifra = i.estado === "no_dicen_lo_mismo" ? (dif.includes("retenido") ? i.diferencia : String(Number(i.ganado_nodo ?? 0) - Number(i.ganado_sat ?? 0))) : null;
  const nombre = `Recibo del ${fecha(i.fecha)}`;
  const entendido = puede && (
    <button type="button" className="boton" disabled={ocupado} onClick={() => void anotar(i.clave, "entendido", nombre)}>
      Entendido
    </button>
  );
  return (
    <section className="hoja imp-bloque cot-tarjeta" aria-label={nombre}>
      <h2 className="imp-h2">
        {fecha(i.fecha)} <span>{dice(i)}</span>
      </h2>
      {i.estado === "falta_en_sat" && !i.confirmado && (
        <>
          <p className="cot-cifra">
            {peso(i.isr_nodo ?? "0")} <small>de impuesto que no está entre tus archivos</small>
          </p>
          <p>Tienes el recibo en Nodo, pero no está entre los archivos que trajiste del SAT. Antes de decir que el SAT no lo tiene, búscalo en el visor.</p>
          {puede && (
            <div className="imp-botones cot-abajo">
              <button type="button" className="boton pri" onClick={traer}>
                Traer su XML
              </button>
              <button type="button" className="boton" disabled={ocupado} onClick={() => void anotar(i.clave, "confirmado", nombre)}>
                Tampoco está en el visor
              </button>
              {entendido}
            </div>
          )}
        </>
      )}
      {i.estado === "falta_en_sat" && i.confirmado && (
        <>
          <p className="cot-cifra">
            {peso(i.isr_nodo ?? "0")} <small>de impuesto que no aparece</small>
          </p>
          <p>Tienes el recibo, pero el SAT no: ya lo buscaste en el visor y tampoco está. Quizá tu patrón no lo timbró.</p>
          <blockquote className="cot-mensaje">{mensaje}</blockquote>
          {i.nota?.estado === "pedido" && <p className="imp-chica">Ya lo pediste el {fecha(i.nota.fecha)}.</p>}
          {puede && (
            <div className="imp-botones cot-abajo">
              <button type="button" className="boton pri" onClick={() => void copiar(mensaje)}>
                Copiar mensaje
              </button>
              {i.nota?.estado !== "pedido" && (
                <button type="button" className="boton" disabled={ocupado} onClick={() => void anotar(i.clave, "pedido", nombre)}>
                  Ya lo pedí
                </button>
              )}
              {entendido}
            </div>
          )}
        </>
      )}
      {i.estado === "no_dicen_lo_mismo" && (
        <>
          <p className="cot-cifra">
            {peso(String(Math.abs(Number(cifra))))} <small>de diferencia</small>
          </p>
          <p>{i.folio_nodo ? "Nodo y el SAT dicen cosas distintas de este recibo." : "Este lo escribiste a mano. Primero revisa el recibo: puede ser un error de dedo."}{dif.includes("folio") ? " Su folio no es el mismo: quizá tu patrón lo volvió a timbrar." : ""}</p>
          <div className="cot-versus">
            <div>
              <span>{dif.includes("retenido") ? "Lo que anotaste" : "Lo que ganaste, anotado"}</span>
              <b>{peso(dif.includes("retenido") ? (i.isr_nodo ?? "0") : (i.ganado_nodo ?? "0"))}</b>
            </div>
            <div className="otro">
              <span>El SAT</span>
              <b>{peso(dif.includes("retenido") ? (i.isr_sat ?? "0") : (i.ganado_sat ?? "0"))}</b>
            </div>
          </div>
          {dif.includes("retenido") && dif.includes("ganado") && <p className="imp-chica">También difiere lo que ganaste: {peso(i.ganado_nodo ?? "0")} en Nodo y {peso(i.ganado_sat ?? "0")} en el SAT.</p>}
          {i.nota?.estado === "pedido" && <p className="imp-chica">Ya lo pediste el {fecha(i.nota.fecha)}.</p>}
          {puede && (
            <div className="imp-botones cot-abajo">
              <button type="button" className="boton pri" onClick={comparar}>
                Comparar el recibo
              </button>
              {entendido}
            </div>
          )}
        </>
      )}
      {i.estado === "falta_en_nodo" && (
        <>
          <p className="cot-cifra">
            {peso(i.isr_sat ?? "0")} <small>de impuesto que solo tiene el SAT</small>
          </p>
          <p>El SAT tiene un recibo de este día y en Nodo no está. Si es tuyo, regístralo en Trabajo; si ya lo tienes con otra fecha, revisa la fecha de pago.</p>
          {puede && <div className="imp-botones cot-abajo">{entendido}</div>}
        </>
      )}
      {i.estado === "sin_emparejar" && (
        <>
          <p className="cot-cifra">
            {peso(i.ganado_nodo ?? "0")} <small>sin emparejar</small>
          </p>
          <p>Hay varios recibos iguales ese día y, sin el folio fiscal, Nodo no adivina cuál es cuál. Trae el XML de cada uno: así se emparejan solos.</p>
          {puede && (
            <div className="imp-botones cot-abajo">
              <button type="button" className="boton pri" onClick={traer}>
                Elegir archivos
              </button>
              {entendido}
            </div>
          )}
        </>
      )}
    </section>
  );
}
