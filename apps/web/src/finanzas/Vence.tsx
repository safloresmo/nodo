import { pesosToCents } from "@nodo/core";
import { Link } from "wouter";
import { Atras } from "../ui/Atras.tsx";
import { ErrorDeAccion, accion, useAccion } from "../lib/api.ts";
import { diaMes, hoyLocal, pesos } from "../lib/formato.ts";
import { cuandoEs } from "../bloques/Lista.tsx";
import { Mascara } from "../lib/Mascara.tsx";
import { type Area } from "../marco/areas.tsx";
import { useNivel } from "../tablero/nivel.ts";
import { useAviso } from "../ui/Aviso.tsx";
import { Cargando, ErrorCarga } from "../ui/Estados.tsx";
import { Objeto } from "../ui/objetos/Objeto.tsx";
import { MarcaDeFila } from "../ui/objetos/MarcaDeFila.tsx";
import { Cancelada, useDinero } from "./dinero.tsx";
import { CostoDeSuscripciones } from "./PanelFinanzas.tsx";
import { SaldoPorDia } from "./SaldoPorDia.tsx";
import "./finanzas.css";
import "./vence.css";

interface Vence {
  tipo: "cuota" | "recurrente" | "tanda";
  fecha: string;
  concepto: string;
  monto: string | null;
  moneda: string | null;
  registro: string;
  version: number;
  vencido: boolean;
  logo: string | null;
  termina?: string;
}
interface Tarjeta {
  cuenta: string;
  nombre: string;
  proximo_pago: string;
  estado_de_cuenta: { a_pagar: string };
  logo: string | null;
}

/** Pesos con centavos y tabulares: el monto ya viene exacto del servidor como texto. */
const importe = (monto: string | null, moneda: string | null) => {
  const centavos = monto === null ? null : pesosToCents(monto);
  return centavos === null ? "Sin monto" : moneda && moneda !== "MXN" ? `${pesos(centavos)} ${moneda}` : pesos(centavos);
};

const hastaDias = (fecha: string, dias: number) => {
  const limite = new Date();
  limite.setDate(limite.getDate() + dias);
  return fecha <= new Intl.DateTimeFormat("en-CA").format(limite);
};

/** Lo que vence de un área de Finanzas, con «Registrar» en los cargos fijos. Los registra la persona: no se registran solos. */
export function PorVencer({ area, dias, conTarjetas }: { area: Area; dias: number; conTarjetas?: boolean }) {
  const datos = useAccion<{ vence: Vence[]; tarjetas: Tarjeta[] }>("finanzas.resumen", { area: area.area, campos: ["vence", "tarjetas"] });
  const { escribe } = useNivel(area.area);
  const avisar = useAviso();
  const [dinero, dialogo] = useDinero();

  if (datos.error) return <ErrorCarga que="lo que vence" error={datos.error} reintentar={datos.recargar} />;
  if (!datos.datos) return <Cargando que="lo que vence" />;
  const lista = datos.datos.vence.filter((v) => hastaDias(v.fecha, dias));

  async function registrar(v: Vence) {
    try {
      const r = await dinero<{ movimiento: string }>("finanzas.registrar_recurrente", { area: area.area, recurrente: v.registro, version: v.version, motivo: "registrado desde «Lo que vence»" });
      datos.recargar();
      avisar(`Registrado: ${v.concepto}`, async () => {
        try {
          await accion("finanzas.deshacer_operacion", { movimiento: r.movimiento, motivo: "deshecho desde la web" });
          datos.recargar();
          avisar("Registro deshecho");
        } catch (e) {
          avisar((e as Error).message);
        }
      });
    } catch (e) {
      if (e instanceof Cancelada) return;
      datos.recargar();
      avisar(e instanceof ErrorDeAccion && e.codigo === "conflicto" ? "Alguien ya registró ese cargo. Ya se actualizó." : (e as Error).message);
    }
  }

  const hoy = hoyLocal();
  type Hoja = { clave: string; fecha: string; concepto: string; monto: string | null; moneda: string | null; logo: string | null; vencido: boolean; termina?: string; v?: Vence; tarjeta?: boolean };
  const hojas: Hoja[] = [
    ...lista.map((v) => ({ clave: `${v.tipo}-${v.registro}`, fecha: v.fecha, concepto: v.concepto, monto: v.monto, moneda: v.moneda, logo: v.logo, vencido: v.vencido, ...(v.termina ? { termina: v.termina } : {}), v })),
    ...(conTarjetas ? datos.datos.tarjetas.map((t) => ({ clave: `tarjeta-${t.cuenta}`, fecha: t.proximo_pago, concepto: `${t.nombre} · pago estimado`, monto: t.estado_de_cuenta.a_pagar, moneda: "MXN", logo: t.logo, vencido: false, tarjeta: true })) : []),
  ].sort((x, y) => Number(y.vencido) - Number(x.vencido) || (x.fecha < y.fecha ? -1 : x.fecha > y.fecha ? 1 : 0));
  const proxima = hojas.findIndex((h) => !h.vencido);
  const hayTarjeta = hojas.some((h) => h.tarjeta);

  return (
    <>
      {hojas.length === 0 ? (
        <div className="vc-vacio">
          <div className="vc-hoja vacia" aria-hidden="true">
            <b>—</b>
            <span>sin pendientes</span>
          </div>
          <div>
            <p className="gris">No hay nada por vencer en los próximos {dias} días.</p>
            <Link className="boton pri" href={`/a/${area.area}/colecciones`}>
              Ver mis cargos fijos
            </Link>
          </div>
        </div>
      ) : (
        <ul className="vc">
          {hojas.map((h, i) => (
            <li key={h.clave} className={`vc-hoja${h.vencido ? " vencida" : ""}${i === proxima ? " proxima" : ""}`}>
              <time dateTime={h.fecha}>
                <span className="vc-mes">{mesCorto(h.fecha)}</span>
                <b className="vc-dia">{Number(h.fecha.slice(8))}</b>
                <span className="vc-semana">{h.vencido ? "atrasado" : cuandoEs(h.fecha, hoy)}</span>
              </time>
              <div className="vc-cuerpo">
                <span className="vc-concepto">
                  <MarcaDeFila clave={h.logo} nombre={h.concepto} />
                  <span>{h.concepto}</span>
                </span>
                {h.termina && <small className="gris">Termina el {diaMes(h.termina)}</small>}
                <Mascara className="vc-monto" texto={importe(h.monto, h.moneda)} />
                {h.v?.tipo === "recurrente" && escribe ? (
                  <button type="button" className="boton" onClick={() => void registrar(h.v!)}>
                    Registrar
                  </button>
                ) : h.v?.tipo === "tanda" ? (
                  <Link className="boton" href={`/a/${area.area}/finanzas/tandas`}>
                    Ver tanda
                  </Link>
                ) : null}
              </div>
            </li>
          ))}
        </ul>
      )}
      {hayTarjeta && <p className="pie">El banco puede correr la fecha de una tarjeta si cae en fin de semana y redondear distinto: es una estimación.</p>}
      {dialogo}
    </>
  );
}

const MES = new Intl.DateTimeFormat("es-MX", { month: "short", timeZone: "UTC" });
const mesCorto = (fecha: string) => MES.format(new Date(`${fecha}T00:00:00Z`)).replace(".", "");

/** La página «Lo que vence» de un área de Finanzas. */
export function PaginaVence({ area }: { area: Area }) {
  return (
    <div className="pagina estilo-losa">
      <Atras a={`/a/${area.area}`} nombre={area.nombre} />
      <div className="cab-pagina">
        <h1 className="titulo-pagina">Lo que vence</h1>
      </div>
      <section className="hoja pat" data-area="finanzas" aria-label="Lo que vence en 30 días">
        <div className="pat-cab">
          <h2 className="pat-titulo">Próximos 30 días</h2>
          <Objeto que="foco" tamano="grande" />
        </div>
        <PorVencer area={area} dias={30} conTarjetas />
      </section>
      <SaldoPorDia area={area} />
      <CostoDeSuscripciones area={area} />
    </div>
  );
}
