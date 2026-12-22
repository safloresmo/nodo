import { diasEntre, intervalosDeCombustible, intervalosElectricos, lecturasQueBajan, ordenarCargas, esEnchufable, usaCombustible, usaElectricidad, costoDeCarga } from "./calculos.ts";
import type { Datos } from "./leer.ts";

export interface Hallazgo {
  mensaje: string;
  registro?: string;
}

/** Lo raro de un área, sin cambiar nada: lo que hace que una cuenta no salga, y por qué. Sobre datos ya leídos. */
export function validarDatos(datos: Datos, hoy: string): { errores: Hallazgo[]; avisos: Hallazgo[] } {
  const errores: Hallazgo[] = [];
  const avisos: Hallazgo[] = [];
  const cargas = datos.cargas.map((r) => r.d);
  const gastos = datos.gastos.map((r) => r.d);
  const servicios = datos.servicios.map((r) => r.d);
  const vivos = new Set(datos.autos.map((a) => a.id));
  for (const c of datos.cargas) if (!vivos.has(c.d.auto)) errores.push({ mensaje: "una carga apunta a un auto que ya no está", registro: c.id });
  for (const g of datos.gastos) if (!vivos.has(g.d.auto)) errores.push({ mensaje: "un gasto apunta a un auto que ya no está", registro: g.id });
  for (const s of datos.servicios) if (!vivos.has(s.d.auto)) errores.push({ mensaje: "un servicio apunta a un auto que ya no está", registro: s.id });
  for (const t of datos.tramites) if (!vivos.has(t.d.auto)) errores.push({ mensaje: "un trámite apunta a un auto que ya no está", registro: t.id });
  for (const p of datos.placas) if (!vivos.has(p.d.auto)) errores.push({ mensaje: "una placa apunta a un auto que ya no está", registro: p.id });

  for (const { id, d: a } of datos.autos) {
    const dice = (mensaje: string, registro = id) => avisos.push({ mensaje: `${a.nombre}: ${mensaje}`, registro });
    const propias = cargas.filter((c) => c.auto === id);
    if (usaElectricidad(a) && !a.bateria_kwh) dice("falta la capacidad de la batería (kWh): sin ella no se corrige el gasto eléctrico por el nivel de carga");
    if (esEnchufable(a) && !a.consumo_ref) dice("falta el gasto de referencia (kWh cada 100 km): sin él no se estiman los km hechos con batería que no anotes");
    if (usaElectricidad(a) && propias.some((c) => c.energia === "Carga en casa" && c.costo === null) && !a.tarifa_luz) dice("hay cargas en casa sin costo y no hay tarifa de luz para calcularlo");
    for (const m of lecturasQueBajan(id, cargas, gastos, servicios)) dice(`el kilometraje del ${m.fecha} (${m.km}) es menor que uno anterior (${m.antes}): esa lectura no cuenta`);
    const c1 = usaCombustible(a) ? intervalosDeCombustible(propias, a) : null;
    const c2 = usaElectricidad(a) ? intervalosElectricos(propias, a) : null;
    for (const x of [...(c1?.anomalias ?? []), ...(c2?.anomalias ?? [])]) dice(`el kilometraje de la carga del ${x.fecha} ${x.tipo === "baja" ? "baja" : "se repite"} (${x.km}, antes ${x.antes}): ese intervalo no cuenta`, x.carga);
    for (const x of [...(c1?.ignorados ?? []), ...(esEnchufable(a) ? [] : (c2?.ignorados ?? []))]) dice(`el intervalo que cierra la carga del ${x.fecha} no cuenta: ${x.porque}`, x.hasta);
    for (const c of propias) {
      if (!usaCombustible(a) && (c.energia === "Gasolina" || c.energia === "Diésel")) dice(`la carga del ${c.fecha} es de ${c.energia} y este motor no la usa`, c.id);
      if (!usaElectricidad(a) && (c.energia === "Carga en casa" || c.energia === "Carga pública")) dice(`la carga del ${c.fecha} es eléctrica y este motor no la usa`, c.id);
      if (!esEnchufable(a) && c.km_bateria !== null) dice(`la carga del ${c.fecha} trae km con batería y solo los enchufables los usan`, c.id);
      if (c.moneda !== a.moneda) dice(`la carga del ${c.fecha} está en ${c.moneda} y el auto en ${a.moneda}: no se suma`, c.id);
      if (costoDeCarga(c, a).centavos === null) dice(`la carga del ${c.fecha} no tiene costo y no hay cómo calcularlo: no entra en lo gastado`, c.id);
      if (c.bateria_ini !== null && c.bateria_fin !== null && c.bateria_fin < c.bateria_ini) dice(`la carga del ${c.fecha} termina con menos batería de la que empezó`, c.id);
    }
    for (const g of gastos.filter((x) => x.auto === id && x.moneda !== a.moneda)) dice(`el gasto del ${g.fecha} está en ${g.moneda} y el auto en ${a.moneda}: no se suma`, g.id);
    // kilometraje al que le caben las cargas de enchufable con más km de batería que de camino
    for (const x of ordenarCargas(propias)) if (x.km_bateria !== null && x.km !== null && esEnchufable(a)) {
      const antes = ordenarCargas(propias).filter((y) => y.km !== null && (y.fecha < x.fecha || (y.fecha === x.fecha && y.id < x.id))).at(-1);
      if (antes && x.km_bateria > x.km - antes.km!) dice(`la carga del ${x.fecha} dice ${x.km_bateria} km con batería y entre cargas solo hay ${x.km - antes.km!} km`, x.id);
    }
  }

  for (const { id, d: s } of datos.servicios) {
    const auto = datos.autos.find((a) => a.id === s.auto)?.d.nombre ?? "";
    if (!s.activo) continue;
    if (s.cada_km === null && s.cada_meses === null) avisos.push({ mensaje: `${auto}: el servicio «${s.que}» no dice cada cuántos km ni cada cuántos meses`, registro: id });
    else if (s.ultimo_fecha === null && s.ultimo_km === null) avisos.push({ mensaje: `${auto}: al servicio «${s.que}» le falta cuándo se hizo la última vez`, registro: id });
    else if (s.cada_km !== null && s.ultimo_km === null) avisos.push({ mensaje: `${auto}: al servicio «${s.que}» le falta con cuántos km se hizo la última vez`, registro: id });
  }
  for (const { id, d: t } of datos.tramites) {
    const auto = datos.autos.find((a) => a.id === t.auto)?.d.nombre ?? "";
    const nombre = t.nombre ?? t.tipo;
    if (t.estado === "Pendiente" && t.vence === null) avisos.push({ mensaje: `${auto}: el trámite «${nombre}» está pendiente y no dice cuándo vence`, registro: id });
    if (t.estado === "Pendiente" && t.vence !== null && t.vence < hoy) avisos.push({ mensaje: `${auto}: el trámite «${nombre}» venció hace ${diasEntre(hoy, t.vence)} días`, registro: id });
    if (t.moneda !== datos.autos.find((a) => a.id === t.auto)?.d.moneda && t.costo !== null) avisos.push({ mensaje: `${auto}: el trámite «${nombre}» está en otra moneda que el auto`, registro: id });
  }
  return { errores, avisos };
}
