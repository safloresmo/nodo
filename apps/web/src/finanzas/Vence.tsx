import { pesosToCents } from "@nodo/core";
import { Link } from "wouter";
import { Atras } from "../ui/Atras.tsx";
import { ErrorDeAccion, accion, useAccion } from "../lib/api.ts";
import { diaMes, pesos } from "../lib/formato.ts";
import { Mascara } from "../lib/Mascara.tsx";
import { type Area } from "../marco/areas.tsx";
import { useNivel } from "../tablero/nivel.ts";
import { useAviso } from "../ui/Aviso.tsx";
import { Cargando, ErrorCarga } from "../ui/Estados.tsx";
import { LogoDeMarca } from "../ui/LogoDeMarca.tsx";
import { Cancelada, useDinero } from "./dinero.tsx";
import { CostoDeSuscripciones } from "./PanelFinanzas.tsx";
import { SaldoPorDia } from "./SaldoPorDia.tsx";
import "./finanzas.css";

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

  return (
    <>
      {lista.length === 0 ? (
        <p className="gris">No hay nada por vencer en los próximos {dias} días.</p>
      ) : (
        <ul className="vence">
          {lista.map((v) => (
            <li key={`${v.tipo}-${v.registro}`} className={v.vencido ? "vencido" : undefined}>
              <time dateTime={v.fecha}>{diaMes(v.fecha)}</time>
              <span className="concepto">
                <LogoDeMarca clave={v.logo} nombre={v.concepto} tamano="chico" />
                {v.concepto}
                {v.vencido && <em> · atrasado</em>}
                {v.termina && <em className="termina"> · Termina el {diaMes(v.termina)}</em>}
              </span>
              <Mascara className="dinero" texto={importe(v.monto, v.moneda)} />
              {v.tipo === "recurrente" && escribe ? (
                <button type="button" className="boton" onClick={() => void registrar(v)}>
                  Registrar
                </button>
              ) : v.tipo === "tanda" ? (
                <Link className="boton" href={`/a/${area.area}/finanzas/tandas`}>
                  Ver tanda
                </Link>
              ) : (
                <span />
              )}
            </li>
          ))}
        </ul>
      )}
      {conTarjetas && datos.datos.tarjetas.length > 0 && (
        <>
          <h2 className="subtitulo">Tarjetas</h2>
          <ul className="vence">
            {[...datos.datos.tarjetas].sort((a, b) => a.proximo_pago.localeCompare(b.proximo_pago)).map((t) => (
              <li key={t.cuenta}>
                <time dateTime={t.proximo_pago}>{diaMes(t.proximo_pago)}</time>
                <span className="concepto"><LogoDeMarca clave={t.logo} nombre={t.nombre} tamano="chico" />{t.nombre} · pago estimado</span>
                <Mascara className="dinero" texto={importe(t.estado_de_cuenta.a_pagar, "MXN")} />
                <span />
              </li>
            ))}
          </ul>
          <p className="pie">El banco puede correr la fecha si cae en fin de semana y redondear distinto: es una estimación.</p>
        </>
      )}
      {dialogo}
    </>
  );
}

/** La página «Lo que vence» de un área de Finanzas. */
export function PaginaVence({ area }: { area: Area }) {
  return (
    <div className="pagina">
      <Atras a={`/a/${area.area}`} nombre={area.nombre} />
      <div className="cab-pagina">
        <h1 className="titulo-pagina">Lo que vence</h1>
      </div>
      <section className="hoja" data-area="finanzas">
        <PorVencer area={area} dias={30} conTarjetas />
      </section>
      <SaldoPorDia area={area} />
      <CostoDeSuscripciones area={area} />
    </div>
  );
}
