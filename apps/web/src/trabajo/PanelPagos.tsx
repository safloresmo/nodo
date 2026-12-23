import { montoTexto } from "../lib/formato.ts";
import { Mascara } from "../lib/Mascara.tsx";
import { PALABRA } from "../lib/oculto.ts";
import { useAccion } from "../lib/api.ts";
import "./trabajo.css";

// «Horas y pago»: el sobre del periodo (lo ganado, lo cobrado y lo que te deben) y un sobre por cada periodo atrasado. Todo viene
// del resumen del servidor; las cifras son estimadas.

interface Fila {
  desde: string;
  hasta: string;
  horas: number;
  ganado: string;
  cobrado: string;
  falta: string;
  paga_el: string;
  estado: string;
}
interface Resumen {
  partes: { turnos: boolean };
  sin_horas?: boolean;
  empleos: { empleo: string; nombre: string; moneda: string; sueldo_fijo?: boolean; periodos?: Fila[]; cuenta?: { te_deben: string; atrasado: string } }[];
}

const fecha = (f: string) => new Intl.DateTimeFormat("es-MX", { day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(`${f}T00:00:00Z`));

/** Un sobre: la solapa y, adentro, una franja que se llena con lo cobrado de lo ganado. Oculto, la franja es neutra. */
function Sobre({ parte, oculto, chico }: { parte: number; oculto: boolean; chico?: boolean }) {
  const lleno = oculto ? 0.5 : Math.min(1, Math.max(0, parte));
  return (
    <svg className={chico ? "pagos-sobre chico" : "pagos-sobre"} viewBox="0 0 160 110" aria-hidden="true" focusable="false">
      <rect x="6" y="14" width="148" height="90" rx="12" className="papel" />
      <path d="M10 20 L80 66 L150 20" className="solapa" />
      <rect x="26" y="78" width="108" height="10" rx="5" className="vacia" />
      <rect x="26" y="78" width={108 * lleno} height="10" rx="5" className="llena" />
    </svg>
  );
}

export function PanelPagos({ areaId }: { areaId: string }) {
  const r = useAccion<Resumen>("trabajo.resumen_trabajo", { area: areaId, campos: ["empleos"] });
  const datos = r.datos;
  if (!datos || !datos.partes.turnos || datos.sin_horas) return null;
  return (
    <section className="pagos" aria-label="Tu pago">
      {datos.empleos.filter((e) => !e.sueldo_fijo && e.periodos?.length).map((e) => {
        const [actual, ...antes] = e.periodos!;
        const m = (v: string) => <Mascara texto={montoTexto(v, e.moneda)} />;
        const oculto = montoTexto("1", e.moneda) === PALABRA;
        const atrasados = antes.filter((p) => p.estado === "Atrasado");
        const ganado = Number(actual!.ganado);
        const debe = Number(actual!.falta);
        return (
          <div className="pagos-fila" key={e.empleo}>
            <div className="hoja pagos-sobre-hoja">
              <h2>
                Tu pago de {fecha(actual!.desde)} al {fecha(actual!.hasta)} <span className="gris">{e.nombre}</span>
              </h2>
              <div className="pagos-cuerpo">
                <Sobre parte={ganado > 0 ? Number(actual!.cobrado) / ganado : 0} oculto={oculto} />
                <dl>
                  <div><dt>Lo ganado</dt><dd>{m(actual!.ganado)}</dd></div>
                  <div><dt>Lo cobrado</dt><dd>{m(actual!.cobrado)}</dd></div>
                  <div className="grande"><dt>{debe < 0 ? "De este periodo, te pagaron de más" : "De este periodo, te deben"}</dt><dd>{m(String(Math.abs(debe).toFixed(2)))}</dd></div>
                </dl>
              </div>
              <p className="gris">Te pagan el {fecha(actual!.paga_el)}. Es un estimado con lo que has anotado.</p>
            </div>
            <div className="hoja pagos-atrasado">
              <h2>
                Lo atrasado <span className="gris">{atrasados.length ? `${atrasados.length} ${atrasados.length === 1 ? "periodo" : "periodos"}` : "al corriente"}</span>
              </h2>
              {atrasados.length > 0 && e.cuenta && <p className="pagos-total">{m(e.cuenta.atrasado)} <span className="gris">en total</span></p>}
              {atrasados.length ? (
                <ul className="pagos-sobres">
                  {atrasados.map((p) => (
                    <li key={p.desde}>
                      <Sobre parte={Number(p.ganado) > 0 ? Number(p.cobrado) / Number(p.ganado) : 0} oculto={oculto} chico />
                      <span>{fecha(p.desde)} al {fecha(p.hasta)}</span>
                      <b>{m(p.falta)}</b>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="pagos-vacio">
                  <Sobre parte={1} oculto={false} chico />
                  <span>Nada atrasado: todo lo que ya debieron pagarte, te lo pagaron.</span>
                </p>
              )}
            </div>
          </div>
        );
      })}
    </section>
  );
}
