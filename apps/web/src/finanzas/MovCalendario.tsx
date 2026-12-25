import { useEffect, useState } from "react";
import { accion } from "../lib/api.ts";
import { diaMes, hoyLocal, masDias } from "../lib/formato.ts";
import { Mascara } from "../lib/Mascara.tsx";
import { useOculto } from "../lib/useOculto.ts";
import { PALABRA } from "../lib/oculto.ts";
import { CalendarioDeMes } from "../ui/CalendarioDeMes.tsx";
import { Rodillo } from "../ui/Rodillo.tsx";
import { pesos } from "../lib/formato.ts";
import { nivelDe, resumenDeGasto } from "./dibujos.ts";
import "./movimientos.css";

const CLASES_DE_GASTO = ["gasto", "compra_meses", "reembolso"];

interface Fila {
  fecha: string;
  importe: string;
  moneda: string;
  clase: string;
}
interface Pagina {
  movimientos: Fila[];
  siguiente: string | null;
}

/** Lo gastado en cada día del periodo (solo pesos), pidiendo las páginas que haga falta; se vuelve a pedir cuando cambian los filtros. */
export function useGastoPorDia(entrada: object): { porDia: Map<string, number> | null; completo: boolean } {
  const clave = JSON.stringify(entrada);
  const [estado, setEstado] = useState<{ clave: string; porDia: Map<string, number>; completo: boolean } | null>(null);
  useEffect(() => {
    let vivo = true;
    void (async () => {
      const porDia = new Map<string, number>();
      let cursor: string | null = null;
      let paginas = 0;
      try {
        do {
          const r: Pagina = await accion<Pagina>("finanzas.movimientos", { ...entrada, limite: 200, ...(cursor ? { cursor } : {}) });
          // las mismas clases que suma la lista (un reembolso resta) y nada de lo que aún no pasa
          for (const f of r.movimientos) if (CLASES_DE_GASTO.includes(f.clase) && f.moneda === "MXN" && f.fecha <= hoyLocal()) porDia.set(f.fecha, (porDia.get(f.fecha) ?? 0) - Math.round(Number(f.importe) * 100));
          cursor = r.siguiente;
          paginas++;
        } while (cursor && paginas < 10 && vivo);
        if (vivo) setEstado({ clave, porDia, completo: cursor === null });
      } catch {
        if (vivo) setEstado({ clave, porDia, completo: false });
      }
    })();
    return () => {
      vivo = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clave]);
  return estado && estado.clave === clave ? { porDia: estado.porDia, completo: estado.completo } : { porDia: null, completo: false };
}

const lunes = (iso: string) => (new Date(`${iso}T00:00:00Z`).getUTCDay() + 6) % 7;
const finDeMes = (mes: string) => new Date(Date.UTC(Number(mes.slice(0, 4)), Number(mes.slice(5, 7)), 0)).toISOString().slice(0, 10);
/** Un periodo que es justo un mes del calendario (del día 1 al último). */
export const esMesCompleto = (desde: string, hasta: string) => desde.slice(8) === "01" && hasta === finDeMes(desde.slice(0, 7));

/** Un cuadro por día del periodo, más intenso cuanto más se gastó; tocar uno filtra la lista a ese día. Si el periodo es un mes completo, va en la hoja de calendario y sus flechas cambian de mes. */
export function CalendarioDeGasto({ desde, hasta, porDia, completo, elegido, alElegir, hoy, alCambiarMes }: { desde: string; hasta: string; porDia: Map<string, number> | null; completo: boolean; elegido: string | null; alElegir: (dia: string | null) => void; hoy?: string; alCambiarMes?: (mes: string) => void }) {
  const oculto = useOculto();
  const mesCompleto = !!hoy && !!alCambiarMes && esMesCompleto(desde, hasta);
  if (!porDia && !mesCompleto) return <div className="movcal-cargando" aria-hidden="true" />;
  const nivelEn = (d: string, tope: number) => {
    const v = porDia?.get(d) ?? 0;
    return oculto ? (v > 0 ? 2 : 0) : nivelDe(v, tope);
  };
  const textoDe = (d: string) => {
    const v = porDia?.get(d) ?? 0;
    return v > 0 ? (oculto ? "hubo gasto" : pesos(v)) : "";
  };
  const tope = Math.max(1, ...(porDia?.values() ?? []));
  if (mesCompleto) {
    return (
      <div className="movcal-mes" role="group" aria-label="Gasto por día del periodo" aria-busy={!porDia} aria-describedby={completo ? undefined : "movcal-aviso"}>
        <CalendarioDeMes
          mes={desde.slice(0, 7)}
          alCambiarMes={alCambiarMes}
          hoy={hoy}
          hasta={hoy.slice(0, 7)}
          etiquetaDeDia={(f) => textoDe(f) || "sin gasto"}
          elegido={elegido}
          alElegir={(f) => alElegir(elegido === f ? null : f)}
          dia={(d) => (d.delMes ? <span className={`movcal-dia n${nivelEn(d.fecha, tope)}`}>{d.numero}</span> : d.numero)}
        />
      </div>
    );
  }
  const dias: string[] = [];
  for (let d = desde; d <= hasta && dias.length < 400; d = masDias(d, 1)) dias.push(d);
  const tocable = dias.length <= 92;
  const modo = dias.length <= 42 ? "mes" : "tira";
  const relleno = lunes(dias[0]!);
  return (
    <div className={`movcal ${modo}`} role="group" aria-label="Gasto por día del periodo" aria-describedby={completo ? undefined : "movcal-aviso"}>
      {modo === "mes" && ["L", "M", "M", "J", "V", "S", "D"].map((l, i) => <span key={i} className="movcal-letra" aria-hidden="true">{l}</span>)}
      {Array.from({ length: relleno }, (_, i) => <span key={`v${i}`} className="movcal-vacio" aria-hidden="true" />)}
      {dias.map((d) => {
        const nivel = nivelEn(d, tope);
        const texto = `${diaMes(d)}: ${textoDe(d) || "sin gasto"}`;
        const contenido = modo === "mes" ? Number(d.slice(8)) : null;
        return tocable ? (
          <button key={d} type="button" className={`movcal-dia n${nivel}${elegido === d ? " elegido" : ""}`} aria-pressed={elegido === d} aria-label={texto} title={texto} onClick={() => alElegir(elegido === d ? null : d)}>
            {contenido}
          </button>
        ) : (
          <span key={d} className={`movcal-dia n${nivel}`} role="img" aria-label={texto} title={texto} />
        );
      })}
    </div>
  );
}

/** La frase de cuánto se fue en el periodo, con el día más fuerte. */
export function FraseDeGasto({ desde, hasta, hoy, porDia }: { desde: string; hasta: string; hoy: string; porDia: Map<string, number> }) {
  const r = resumenDeGasto(porDia, desde, hasta, hoy);
  if (r.total === 0) return <p className="movcal-frase">No hay gasto en estos días.</p>;
  return (
    <>
      <p className="movcal-cifra">
        {pesos(r.total) === PALABRA ? <Mascara texto={PALABRA} /> : (
          <>
            <Rodillo texto={pesos(r.total).trim()} />
            <span className="solo-lectores">{pesos(r.total)}</span>
          </>
        )}
      </p>
      <p className="movcal-frase">
        se fue en {r.dias === 1 ? "1 día" : `${r.dias} días`}: unos <b><Mascara texto={pesos(r.alDia)} /></b> al día.
      </p>
      {r.fuerte && r.dias > 1 && (
        <p className="movcal-fuerte">
          El día más fuerte fue el {diaMes(r.fuerte[0])}: <b><Mascara texto={pesos(r.fuerte[1])} /></b>.
        </p>
      )}
    </>
  );
}
