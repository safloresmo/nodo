import { Link } from "wouter";
import { useAccion } from "../lib/api.ts";
import { fechaLarga } from "../lib/formato.ts";
import { useOculto } from "../lib/useOculto.ts";
import { M, mesesDelCiclo } from "./FondoDeAhorro.tsx";
import { Frasco } from "./FondoDibujos.tsx";
import { type LecturaDeFondo, centavos, cuandoEntrega } from "./fondo.ts";
import "./fondo.css";

/** «Tu fondo de ahorro» en la pestaña de Nómina: en qué punto va, con el frasco, y un toque para abrirlo. */
export function TarjetaDelFondo({ areaId }: { areaId: string }) {
  const lectura = useAccion<LecturaDeFondo>("trabajo.fondo_de_ahorro", { area: areaId });
  const oculto = useOculto();
  if (!lectura.datos) return lectura.error ? null : <section className="hoja trabajo-bloque fondo-tarjeta" aria-label="Tu fondo de ahorro" aria-busy="true"><h2>Tu fondo de ahorro</h2><p className="gris">Cargando…</p></section>;
  const f = lectura.datos.empleos[0];
  const hoy = lectura.datos.hoy;
  const meses = f ? mesesDelCiclo(f, hoy, f.aportaciones) : Array.from({ length: 12 }, () => ({ tuyo: 0, empresa: 0 }));
  let texto = "Déjalo preparado para cuando te empiecen a retener una parte del sueldo. No cuenta en nada hasta que empiece.";
  if (f?.estado === "preparado") texto = "Preparado, aún no empieza. No cuenta en ningún total hasta que te empiecen a retener.";
  if (f?.estado === "por_empezar" && f.empieza) texto = `Empieza el ${fechaLarga(f.empieza)}.`;
  if (f?.estado === "pausado") texto = "En pausa: ya no se descuenta.";
  if (f?.estado === "entregado") texto = "Ya te lo entregaron.";
  const saldo = f?.saldo && f.saldo.recibos > 0 ? f.saldo : null;
  const lleva = saldo ? centavos(saldo.total) : 0;
  return (
    <section className="hoja trabajo-bloque fondo-tarjeta" aria-label="Tu fondo de ahorro">
      <h2>Tu fondo de ahorro</h2>
      <div className="fondo-tarjeta-cuerpo">
        <Frasco meses={meses} oculto={oculto} />
        <div>
          {f?.estado === "en_marcha" && saldo ? (
            <>
              <p className="fondo-tarjeta-cifra">
                <M c={lleva} moneda={f.moneda} />
              </p>
              <p className="gris">
                Llevas esto{saldo.estimado ? " (con lo de la empresa estimado)" : ""}
                {f.proxima_entrega ? `; se entrega ${f.proxima_entrega.fecha ? `el ${fechaLarga(f.proxima_entrega.fecha)}` : cuandoEntrega(f.proxima_entrega.mes, f.proxima_entrega.dia)}` : ""}.
              </p>
            </>
          ) : f?.estado === "en_marcha" ? (
            <p>Ya empezó: falta tu primer recibo con el descuento.</p>
          ) : (
            <p>{texto}</p>
          )}
        </div>
      </div>
      <Link href={`/a/${areaId}/trabajo/fondo`} className="boton pri">
        {f && f.estado !== "sin_configurar" ? "Abrir mi fondo" : "Prepararlo"}
      </Link>
    </section>
  );
}
