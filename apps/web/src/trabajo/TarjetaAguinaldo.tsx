import { useId } from "react";
import { Link } from "wouter";
import { Mascara } from "../lib/Mascara.tsx";
import { montoTexto } from "../lib/formato.ts";

// «Aguinaldo y vacaciones»: un estimado BRUTO con la Ley Federal del Trabajo (arts. 76, 80, 81, 87 y 89). Lo calcula el servidor
// (resumen_trabajo); aquí solo se cuenta. Antes de impuestos: lo exento y lo que retengan lo dice el recibo.

export interface AguinaldoYVacaciones {
  falta: "ingreso" | null;
  sin_sueldo: boolean;
  sueldo_diario: string | null;
  sueldo_periodo: string | null;
  dias_del_periodo: number;
  terminado: boolean;
  aguinaldo: { dias_al_anio: number; dias_trabajados: number; dias_del_anio: number; cuenta_hasta: string; monto_al_cierre: string | null; monto_acumulado: string | null; monto_registrado: string | null } | null;
  prima: { dias: number; porcentaje: number; monto: string | null; fecha: string; ya_toco: boolean } | null;
  vacaciones: { restantes: number; derecho: number; aniversario: string | null; proximo_aniversario: string; proximo_derecho: number; limite: string | null } | null;
  nota: string;
}

const fecha = (f: string) => new Date(`${f}T12:00:00`).toLocaleDateString("es-MX", { day: "numeric", month: "long", year: "numeric" });
const dias = (n: number) => `${n} ${n === 1 ? "día" : "días"}`;

export function TarjetaAguinaldo({ areaId, nombre, moneda, hoy, datos }: { areaId: string; nombre: string; moneda: string; hoy: string; datos: AguinaldoYVacaciones }) {
  const titulo = useId();
  const m = (monto: string | null) => (monto === null ? null : <Mascara texto={montoTexto(monto, moneda)} />);
  const { aguinaldo: a, prima: p, vacaciones: v } = datos;
  const verVacaciones = v !== null && !datos.terminado;
  const cierre = datos.terminado && a ? `hasta el ${fecha(a.cuenta_hasta)}` : "al 31 de diciembre";
  // en noviembre y diciembre manda el aguinaldo; el resto del año, las vacaciones
  const aguinaldoPrimero = !datos.sin_sueldo && a !== null && (Number(hoy.slice(5, 7)) >= 11 || !verVacaciones);
  const vacacionesPrimero = verVacaciones && !aguinaldoPrimero;
  const editar = (
    <Link href={`/a/${areaId}/colecciones`} className="boton">
      Editar el empleo
    </Link>
  );

  if (datos.falta === "ingreso")
    return (
      <section className="hoja trabajo-bloque trabajo-aguinaldo" aria-labelledby={titulo}>
        <h2 id={titulo}>Aguinaldo y vacaciones</h2>
        <p>Para estimarlo falta la fecha de ingreso de «{nombre}».</p>
        {editar}
      </section>
    );

  // lo que dice de las vacaciones; la cifra grande ya dice cuántos días quedan cuando van primero
  const quedan = (n: number) => (vacacionesPrimero ? "" : `Te quedan ${dias(n)} de vacaciones. `);
  const vacacionesTexto = !v || datos.terminado
    ? null
    : v.aniversario === null
      ? `Todavía no cumples un año de servicio. El ${fecha(v.proximo_aniversario)} te tocarán ${dias(v.proximo_derecho)}${v.limite ? ` y tu patrón debe dártelos antes del ${fecha(v.limite)}` : ""}.`
      : v.restantes === 0
        ? `Ya tomaste tus ${dias(v.derecho)} de este año de servicio. El ${fecha(v.proximo_aniversario)} te tocan ${dias(v.proximo_derecho)}.`
        : v.limite !== null && v.limite < hoy
          ? `${quedan(v.restantes)}Tocaba tomarlas antes del ${fecha(v.limite)}; si ya las tomaste, anótalas en tus días libres.`
          : `${quedan(v.restantes)}Tu patrón debe dártelas antes del ${fecha(v.limite ?? v.proximo_aniversario)}.`;

  return (
    <section className="hoja trabajo-bloque trabajo-aguinaldo" aria-labelledby={titulo}>
      <h2 id={titulo}>
        Aguinaldo y vacaciones <span className="gris">estimado bruto</span>
      </h2>
      {aguinaldoPrimero && a ? (
        <>
          <p className="trabajo-aguinaldo-cifra">{m(a.monto_al_cierre)}</p>
          <p className="gris">
            de aguinaldo {cierre}
            {!datos.terminado && a.monto_acumulado !== a.monto_al_cierre && <>; llevas acumulado a hoy {m(a.monto_acumulado)}</>}
          </p>
        </>
      ) : (
        <>
          <p className="trabajo-aguinaldo-cifra">{v && verVacaciones ? dias(v.restantes) : "—"}</p>
          <p className="gris">de vacaciones que te quedan</p>
        </>
      )}
      {vacacionesPrimero && a && !datos.sin_sueldo && (
        <p>
          Aguinaldo {m(a.monto_al_cierre)} {cierre}; llevas acumulado a hoy {m(a.monto_acumulado)}.
        </p>
      )}
      {a?.monto_registrado != null && <p>Ya registraste {m(a.monto_registrado)} de aguinaldo este año.</p>}
      {p && !datos.terminado && !datos.sin_sueldo && (
        <p>
          {p.ya_toco ? "Prima vacacional" : `Prima vacacional que te tocará el ${fecha(p.fecha)}`}: {m(p.monto)} ({dias(p.dias)} al {p.porcentaje} %).
        </p>
      )}
      {vacacionesTexto && <p>{vacacionesTexto}</p>}
      {datos.terminado && a && <p className="gris">Este empleo terminó el {fecha(a.cuenta_hasta)}: el aguinaldo cuenta hasta ese día.</p>}
      {datos.sin_sueldo && (
        <>
          <p className="gris">Para ver el aguinaldo y la prima en pesos falta el sueldo por periodo de «{nombre}».</p>
          {editar}
        </>
      )}
      <p className="gris">{datos.nota}</p>

      <details className="trabajo-otro-dia">
        <summary>Cómo se calcula</summary>
        <ul className="trabajo-lista">
          {datos.sueldo_diario !== null && datos.sueldo_periodo !== null && (
            <li>
              Salario diario: {m(datos.sueldo_periodo)} del periodo ÷ {dias(datos.dias_del_periodo)} = {m(datos.sueldo_diario)} (art. 89: por semana ÷ 7, por mes ÷ 30).
            </li>
          )}
          {a && datos.sueldo_diario !== null && (
            <li>
              Aguinaldo: {dias(a.dias_al_anio)} × {m(datos.sueldo_diario)} × {a.dias_trabajados} de {a.dias_del_anio} días del año = {m(a.monto_al_cierre)} (art. 87: no menos de 15 días de salario, antes del 20 de diciembre; quien no cumplió el año recibe la parte proporcional al tiempo trabajado).
            </li>
          )}
          {p && !datos.terminado && datos.sueldo_diario !== null && (
            <li>
              Prima vacacional: {dias(p.dias)} × {m(datos.sueldo_diario)} × {p.porcentaje} % = {m(p.monto)} (art. 80: no menor de 25 % sobre los salarios de las vacaciones).
            </li>
          )}
          {verVacaciones && <li>Vacaciones: los días por año de servicio cumplido (art. 76), que se conceden dentro de los seis meses siguientes al cumplimiento del año de servicios (art. 81).</li>}
          <li>No incluye el bono por día, impuestos, PTU ni finiquito.</li>
        </ul>
      </details>
    </section>
  );
}
