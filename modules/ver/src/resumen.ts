import { centsToPesos } from "@nodo/core";
import { type Cargo, DIAS_SIN_TOCAR, avanceTexto, costoPorHora, diasHasta, haceDias, horasTexto, mesDe, nombreDeMes } from "./calculos.ts";
import type { Datos, Reg, TituloD } from "./leer.ts";

// Lo que Ver y jugar le cuenta a la persona, ya calculado con lo que anotó. El dinero sale en pesos («13.40»); adentro todo es centavos.

export interface FilaDeTitulo {
  id: string;
  version: number;
  nombre: string;
  tipo: string;
  plataforma: string | null;
  estado: string;
  avance: string | null;
  temporada: number | null;
  capitulo: number | null;
  minutos_capitulo: number | null;
  minutos_total: number;
  tiempo: string;
  ultimo: string | null;
  hace: string | null;
  nota: string | null;
  portada: string | null;
  total_capitulos: number | null;
  proximo: string | null;
}

function fila(t: Reg<TituloD>, minutos: number, hoy: string): FilaDeTitulo {
  const d = t.d;
  return {
    id: t.id,
    version: t.version,
    nombre: d.nombre,
    tipo: d.tipo,
    plataforma: d.plataforma,
    estado: d.estado,
    avance: d.tipo === "Serie" ? avanceTexto(d) : null,
    temporada: d.temporada,
    capitulo: d.capitulo,
    minutos_capitulo: d.minutos_capitulo,
    minutos_total: minutos,
    tiempo: horasTexto(minutos),
    ultimo: d.tocado,
    hace: d.tocado ? haceDias(diasHasta(d.tocado, hoy)) : null,
    nota: d.nota,
    portada: d.portada,
    total_capitulos: d.total_capitulos,
    proximo: d.proximo,
  };
}

/** Lo último tocado primero; lo que nunca se tocó, al final y por nombre. */
const porTocado = (a: FilaDeTitulo, b: FilaDeTitulo) => (b.ultimo ?? "").localeCompare(a.ultimo ?? "") || a.nombre.localeCompare(b.nombre);

/** Los minutos de cada día del mes de `hoy` (el día 1 primero), para dibujarlos. */
function porDia(ratos: Datos["ratos"], hoy: string): number[] {
  const dias = new Date(Date.UTC(Number(hoy.slice(0, 4)), Number(hoy.slice(5, 7)), 0)).getUTCDate();
  const salida = Array<number>(dias).fill(0);
  for (const r of ratos) salida[Number(r.d.fecha.slice(8, 10)) - 1]! += r.d.minutos;
  return salida;
}

export function calcularResumen(datos: Datos, hoy: string, cargos: Cargo[] = []) {
  const minutosDe = new Map<string, number>();
  for (const r of datos.ratos) minutosDe.set(r.d.titulo, (minutosDe.get(r.d.titulo) ?? 0) + r.d.minutos);
  // las horas que cuenta Steam y los ratos anotados a mano son el mismo tiempo: vale el mayor, no la suma
  const titulos = datos.titulos.map((t) => fila(t, Math.max(minutosDe.get(t.id) ?? 0, t.d.minutos_steam ?? 0), hoy)).sort(porTocado);
  const seguir = titulos.filter((t) => t.estado === "Viendo");
  const olvidados = seguir.filter((t) => t.ultimo !== null && diasHasta(t.ultimo, hoy) > DIAS_SIN_TOCAR);

  const delMes = datos.ratos.filter((r) => mesDe(r.d.fecha) === mesDe(hoy));
  const delAnio = datos.ratos.filter((r) => r.d.fecha.slice(0, 4) === hoy.slice(0, 4));
  const tituloDe = new Map(datos.titulos.map((t) => [t.id, t.d]));
  const suma = (rs: typeof datos.ratos, juego: boolean) => rs.filter((r) => (tituloDe.get(r.d.titulo)?.tipo === "Juego") === juego).reduce((a, r) => a + r.d.minutos, 0);
  const mes = delMes.reduce((a, r) => a + r.d.minutos, 0);

  const plataformas = new Map<string, number>();
  const deJuego = new Map<string, number>();
  for (const r of delMes) {
    const t = tituloDe.get(r.d.titulo);
    if (!t?.plataforma) continue;
    plataformas.set(t.plataforma, (plataformas.get(t.plataforma) ?? 0) + r.d.minutos);
    if (t.tipo === "Juego") deJuego.set(t.plataforma, (deJuego.get(t.plataforma) ?? 0) + r.d.minutos);
  }
  const ratosDe = (juego: boolean) => delMes.filter((r) => (tituloDe.get(r.d.titulo)?.tipo === "Juego") === juego);
  const por_plataforma = [...plataformas]
    .sort((a, b) => b[1] - a[1])
    .map(([plataforma, minutos]) => {
      const c = costoPorHora(plataforma, minutos, cargos);
      return { plataforma, minutos_mes: minutos, minutos_juego: deJuego.get(plataforma) ?? 0, tiempo_mes: horasTexto(minutos), costo_por_hora: c ? centsToPesos(c.centavos_por_hora) : null, cargo_mes: c ? centsToPesos(c.cargo_mes) : null, cargos: c?.cargos ?? [] };
    });
  const conCosto = por_plataforma.find((p) => p.costo_por_hora !== null);

  const frase = !titulos.length
    ? "Aún no anotas nada que ver o jugar."
    : mes > 0
      ? `En ${nombreDeMes(hoy)} llevas ${horasTexto(mes)} entre series, películas y juegos.`
      : seguir.length
        ? `Sigues con ${seguir.length} ${seguir.length === 1 ? "título" : "títulos"}: ${seguir[0]!.nombre}${seguir.length > 1 ? " y más" : ""}.`
        : `Tienes ${titulos.length} ${titulos.length === 1 ? "título anotado" : "títulos anotados"} y ningún rato este mes.`;

  return {
    hoy,
    frase,
    seguir_viendo: seguir,
    titulos,
    por_estado: Object.fromEntries(["Quiero ver", "Viendo", "En pausa", "Terminado", "Lo dejé"].map((e) => [e, titulos.filter((t) => t.estado === e).length])),
    olvidados: olvidados.map((t) => ({ id: t.id, nombre: t.nombre, dias: diasHasta(t.ultimo!, hoy), hace: t.hace })),
    mes: { minutos: mes, tiempo: horasTexto(mes), ratos: delMes.length, vistos: suma(delMes, false), jugados: suma(delMes, true), por_dia: porDia(delMes, hoy), por_dia_vistos: porDia(ratosDe(false), hoy), por_dia_jugados: porDia(ratosDe(true), hoy), ratos_vistos: ratosDe(false).length, ratos_jugados: ratosDe(true).length },
    plataformas: { coleccion: datos.colecciones.titulos ?? null, version: datos.versionTitulos, lista: datos.plataformas, propias: datos.plataformasPropias },
    por_plataforma,
    costo_por_hora: conCosto ? { plataforma: conCosto.plataforma, pesos: conCosto.costo_por_hora, frase: `${conCosto.plataforma} te costó $${conCosto.costo_por_hora} cada hora este mes.` } : null,
    anio: {
      horas_vistas: Math.round((suma(delAnio, false) / 60) * 10) / 10,
      horas_jugadas: Math.round((suma(delAnio, true) / 60) * 10) / 10,
      terminados: datos.titulos.filter((t) => t.d.estado === "Terminado" && t.d.tocado?.slice(0, 4) === hoy.slice(0, 4)).length,
      terminados_juegos: datos.titulos.filter((t) => t.d.estado === "Terminado" && t.d.tipo === "Juego" && t.d.tocado?.slice(0, 4) === hoy.slice(0, 4)).length,
    },
  };
}

export type Resumen = ReturnType<typeof calcularResumen>;
