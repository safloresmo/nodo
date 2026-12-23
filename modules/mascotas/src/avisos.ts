import type { AvisosDeModulo, Pendiente, RenglonDeSemana } from "@nodo/plugin-sdk";
import { ventanasDeSemana } from "@nodo/plugin-sdk";
import { type Datos, leer } from "./leer.ts";
import { calcularResumen } from "./resumen.ts";

// Lo que Mascotas aporta al resumen de la mañana: los cuidados que tocan hoy, mañana o se atrasaron, y el alimento por acabarse. El
// resumen del Inicio (`completo`) suma además lo que viene en 30 días y el alimento a una semana, como renglones informativos. Lo ven
// quienes comparten el área (la seguridad por filas decide), y ningún aviso lleva dinero.

const ATRASO_MAXIMO = 7;

export function pendientesDe(datos: Datos, hoy: string, completo = false, escribe = false): Pendiente[] {
  const salida: Pendiente[] = [];
  for (const t of calcularResumen(datos, hoy).lo_que_toca) {
    if (t.tipo === "cuidado") {
      const accion = escribe ? { accion: { nombre: "mascotas.hecho", entrada: { area: datos.area, cuidado: t.id, motivo: "lo marqué desde Hoy" } } } : {};
      if (t.dias <= 1 && t.dias >= -ATRASO_MAXIMO) salida.push({ clave: `mascotas:cuidado:${t.id}:${t.fecha}`, tipo: "mascota_cuidado", fecha: t.fecha, texto: `${t.texto}, ${t.mascota_nombre}`, detalle: t.frase, ...accion });
      else if (completo && t.dias <= 30) salida.push({ clave: `mascotas:cuidado:${t.id}:${t.fecha}:${t.dias < 0 ? "atrasado" : t.dias <= 7 ? "7" : "30"}`, tipo: "mascota_cuidado", fecha: hoy, texto: `${t.texto}, ${t.mascota_nombre}`, urgencia: t.dias < 0 ? "ahora" : "info", detalle: t.frase });
      continue;
    }
    if (t.dias <= 3) salida.push({ clave: `mascotas:alimento:${t.id}:${t.fecha}`, tipo: "mascota_alimento", fecha: hoy, texto: `Alimento de ${t.mascota_nombre}`, urgencia: t.dias <= 0 ? "ahora" : "hoy", detalle: t.frase });
    else if (completo) salida.push({ clave: `mascotas:alimento:${t.id}:${t.fecha}:7`, tipo: "mascota_alimento", fecha: hoy, texto: `Alimento de ${t.mascota_nombre}`, urgencia: "info", detalle: t.frase });
  }
  return salida;
}

export function semanaDeMascotas(datos: Datos, hoy: string): RenglonDeSemana[] {
  const { desde, hasta } = ventanasDeSemana(hoy);
  const hechos = datos.cuidados.filter((c) => c.d.fecha !== null && c.d.fecha >= desde && c.d.fecha <= hasta && datos.mascotas.some((m) => m.id === c.d.mascota));
  const renglones: RenglonDeSemana[] = [];
  if (hechos.length) renglones.push({ texto: "Cuidados de tus mascotas", valor: `${hechos.length} ${hechos.length === 1 ? "cuidado" : "cuidados"}` });
  const pesos = datos.pesos.filter((p) => p.d.fecha >= desde && p.d.fecha <= hasta);
  if (pesos.length) renglones.push({ texto: "Veces que las pesaste", valor: String(pesos.length) });
  return renglones;
}

export const avisosMascotas: AvisosDeModulo = {
  tipos: [
    { id: "mascota_cuidado", nombre: "Cuidados de tus mascotas", cosa: ["cuidado de mascota", "cuidados de mascotas"] },
    { id: "mascota_alimento", nombre: "Alimento de tus mascotas por acabarse", cosa: ["alimento por acabarse", "alimentos por acabarse"] },
  ],

  async hoy({ tx, area, hoy, completo, escribe }) {
    return pendientesDe(await leer(tx, area), hoy, completo === true, escribe === true);
  },

  semana: async ({ tx, area, hoy }) => semanaDeMascotas(await leer(tx, area), hoy),
};
