import type { AvisosDeModulo, Pendiente } from "@nodo/plugin-sdk";
import { lecturasDeKm, loQueSigue } from "./calculos.ts";
import { type Datos, leer } from "./leer.ts";
import { dinero } from "./resumen.ts";

// Lo que Auto aporta al resumen de la mañana. El aviso al teléfono solo cuenta lo de hoy, lo de mañana y lo atrasado (como el resto de
// los módulos): un trámite o un servicio por fecha entra con su fecha real desde el día anterior, y un servicio por kilómetros cuando
// faltan 500 km o menos. El resumen del Inicio (`completo`) suma además lo que viene a 30 y a 7 días, como renglones informativos.
// Nunca lleva la placa.

const ATRASO_MAXIMO = 7;
const KM_DE_AVISO = 500;

export const avisosAuto: AvisosDeModulo = {
  tipos: [
    { id: "auto_servicio", nombre: "Servicios del auto que se acercan", cosa: ["servicio del auto", "servicios del auto"] },
    { id: "auto_tramite", nombre: "Trámites del auto que vencen", cosa: ["trámite del auto", "trámites del auto"] },
  ],

  async hoy({ tx, area, hoy, completo }) {
    return pendientesDe(await leer(tx, area), hoy, completo === true);
  },
};

const cuandoVence = (dias: number, verbo: string): string => {
  const pasado = verbo === "Vence" ? "Venció" : "Tocaba";
  return dias < 0 ? `${pasado} hace ${-dias} ${dias === -1 ? "día" : "días"}` : dias === 0 ? `${verbo} hoy` : dias === 1 ? `${verbo} mañana` : `${verbo} en ${dias} días`;
};

/** Los pendientes del día para unos datos ya leídos (sin base, para poder probarlo). */
export function pendientesDe(datos: Datos, hoy: string, completo = false): Pendiente[] {
  const cargas = datos.cargas.map((r) => r.d);
  const gastos = datos.gastos.map((r) => r.d);
  const servicios = datos.servicios.map((r) => r.d);
  const nombres = new Map(datos.autos.map((a) => [a.id, a.d.nombre]));
  const monedas = new Map(datos.autos.map((a) => [a.id, a.d.moneda]));
  const tramites = datos.tramites.map((r) => r.d).filter((t) => nombres.has(t.auto));
  const sigue = loQueSigue(servicios.filter((s) => nombres.has(s.auto)), tramites, (auto) => lecturasDeKm(auto, cargas, gastos, servicios), hoy);
  const pendientes: Pendiente[] = [];
  for (const s of sigue) {
    const texto = `${s.texto} de ${nombres.get(s.auto)!}`;
    const tipo = s.tipo === "tramite" ? "auto_tramite" : "auto_servicio";
    if (s.tipo === "tramite" || s.por === "fecha") {
      if (s.dias === null || s.fecha === null) continue;
      const verbo = s.tipo === "tramite" ? "Vence" : "Toca";
      const monto = s.tipo === "tramite" && s.costo !== null && s.costo > 0 ? { monto: dinero(s.costo, monedas.get(s.auto)) } : {};
      if (s.dias <= 1 && s.dias >= -ATRASO_MAXIMO) pendientes.push({ clave: `auto:${s.tipo}:${s.id}:${s.fecha}`, tipo, fecha: s.fecha, texto, ...monto, detalle: cuandoVence(s.dias, verbo) });
      else if (completo && s.dias <= 30) pendientes.push({ clave: `auto:${s.tipo}:${s.id}:${s.fecha}:${s.dias < 0 ? "atrasado" : s.dias <= 7 ? "7" : "30"}`, tipo, fecha: hoy, texto, ...monto, urgencia: s.dias < 0 ? "ahora" : "info", detalle: cuandoVence(s.dias, verbo) });
      continue;
    }
    if (s.faltan_km === null || s.faltan_km > KM_DE_AVISO) continue;
    const km = s.faltan_km.toLocaleString("es-MX");
    const detalle = s.faltan_km <= 0 ? `Ya pasaste ${(-s.faltan_km).toLocaleString("es-MX")} km de lo que tocaba` : `Faltan ${km} km`;
    // el aviso al teléfono no insiste con lo que se pasó por mucho: eso queda en el Inicio
    if (s.faltan_km >= -KM_DE_AVISO) pendientes.push({ clave: `auto:servicio:${s.id}:${s.en_km}:km${s.faltan_km <= 0 ? "vencido" : KM_DE_AVISO}`, tipo, fecha: hoy, texto, urgencia: s.faltan_km <= 0 ? "ahora" : "hoy", detalle });
    else if (completo) pendientes.push({ clave: `auto:servicio:${s.id}:${s.en_km}:kmatrasado`, tipo, fecha: hoy, texto, urgencia: "ahora", detalle });
  }
  return pendientes;
}
