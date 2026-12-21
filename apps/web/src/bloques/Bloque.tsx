import type { BlockData } from "@nodo/blocks";
import { FORMAS, resolverFrase } from "@nodo/blocks/cliente";
import { type ReactNode, useState } from "react";
import { cifraTexto, fechaCorta, hoyLocal } from "../lib/formato.ts";
import { taparImportes, taparKilosEnTexto } from "../lib/oculto.ts";
import { useRegistros } from "../registros/contexto.ts";
import { Barras } from "./Barras.tsx";
import { Calendario } from "./Calendario.tsx";
import { Cifra } from "./Cifra.tsx";
import { Comparacion } from "./Comparacion.tsx";
import { Composicion, sePuedeDibujar } from "./Composicion.tsx";
import { ControlDeForma, SelectorDeForma } from "./graficas/Comunes.tsx";
import { tieneForma, useForma } from "./forma.tsx";
import { Fichas } from "./Fichas.tsx";
import { Galeria } from "./Galeria.tsx";
import { BotonAnadir, Hoja, Vacio } from "./Hoja.tsx";
import { Linea } from "./Linea.tsx";
import { Lista } from "./Lista.tsx";
import { Mapa } from "./Mapa.tsx";
import { Progreso } from "./Progreso.tsx";
import { Tira } from "./Tira.tsx";
import { medidasDe } from "./medidas.ts";
import type { BloqueDef } from "./tipos.ts";
import "./bloques.css";

const ROTULO: Record<string, string> = { cifra: "Cifra", tira: "", lista: "Lista", fichas: "Fichas", galeria: "Galería", linea: "Línea", barras: "Barras", progreso: "Progreso", calendario: "Calendario", composicion: "", comparacion: "", mapa: "" };

/** Lo que dice una gráfica de un resumen cuando aún no tiene con qué dibujarse: por qué y cómo empezar. */
const SIN_DATOS: Record<string, { texto: string; falta: string }> = {
  rendimientos_cuentas: { texto: "Ninguna cuenta tiene condiciones de rendimiento.", falta: "Abre una cuenta de ahorro o inversión en «Tus cuentas», más abajo, y anota su tasa para ver cuánto rinde cada mes." },
  faltan: { texto: "No falta nada para el estimado.", falta: "" },
  sin_asignar: { texto: "Todos los ingresos de Finanzas de este ejercicio están asignados.", falta: "" },
  fuentes: { texto: "Todavía no hay fuentes de ingreso asignadas a un régimen.", falta: "" },
  deduccion_tope: { texto: "Aún no hay deducciones con las que medir un tope.", falta: "Regístralas en el formulario de esta página; el tope sale de las reglas del ejercicio." },
  quehaceres: { texto: "Aún no hay quehaceres en casa.", falta: "Define el primero con su frecuencia y las dos personas que se turnan." },
  turnos: { texto: "Esta semana no hay turnos anotados.", falta: "Define un quehacer y quiénes se turnan para ver aquí el calendario." },
  super: { texto: "La lista del súper está vacía.", falta: "Añade el primer producto que haga falta; cualquiera de las dos personas puede hacerlo." },
  gastos: { texto: "Aún no hay gastos compartidos.", falta: "Anota una compra pagada por alguien y el reparto entre quienes viven aquí." },
  pagos: { texto: "No hay pagos pendientes entre ustedes.", falta: "Al registrar gastos compartidos aparecerá aquí quién le paga a quién." },
  despensa_falta: { texto: "Aún no hay productos por reponer.", falta: "Añade un producto a la despensa y fija su mínimo para que aparezca cuando falte." },
  caduca: { texto: "No hay productos por caducar.", falta: "Anota la fecha de caducidad al añadir algo a la despensa." },
  vence: { texto: "No hay vencimientos próximos.", falta: "Añade un servicio, garantía o pago fijo con su fecha y aviso." },
  gastos_recientes: { texto: "Aún no hay gastos de la casa.", falta: "Registra el primer gasto compartido para empezar a calcular saldos." },
};

/** El resto del tablero, para lo que una hoja dice con datos de otra (la frase de la hoja principal). */
export interface Tablero {
  defs: BloqueDef[];
  datos: Record<string, BlockData>;
}

interface Propiedades {
  def: BloqueDef;
  datos: BlockData;
  indice: number;
  ordenMovil: number;
  tablero?: Tablero | undefined;
  /** Cómo se ofrece cambiar la forma de una gráfica: en un menú discreto (lo normal), a la vista (el editor) o no se ofrece (Inicio). */
  selector?: "menu" | "visible" | "ninguno";
}

/** «Hecho» de la hoja principal: marca la primera fila de una lista del tablero. */
function BotonHecho({ de, tablero }: { de: string; tablero: Tablero }) {
  const { cambiar, escribe } = useRegistros();
  const lista = tablero.datos[de];
  const origen = tablero.defs.find((b) => b.id === de);
  if (!escribe || !origen || lista?.estado !== "ok" || lista.tipo !== "lista") return null;
  const casilla = lista.columnas.find((c) => c.tipo === "booleano");
  const fila = lista.filas[0];
  const coleccion: string | undefined = origen.opciones.coleccion;
  if (!casilla || !fila || !coleccion) return null;
  return (
    <button type="button" className="boton pri" onClick={() => void cambiar({ coleccion, registro: fila.registro, version: fila.version, campos: { [casilla.campo]: true } })}>
      Hecho
    </button>
  );
}

/** Un bloque del tablero: su hoja y, según el tipo, lo que pinta con los datos que ya calculó el servidor. */
const decir = (texto: string | null): string | null => (texto === null ? null : taparKilosEnTexto(taparImportes(texto)));

export function Bloque({ def, datos: crudos, indice, ordenMovil, tablero, selector: modoSelector = "menu" }: Propiedades) {
  const datos = medidasDe(def, crudos);
  const tableroListo = tablero && { defs: tablero.defs, datos: Object.fromEntries(tablero.defs.map((b) => [b.id, medidasDe(b, tablero.datos[b.id] ?? { estado: "sin_acceso" })])) };
  const o = def.opciones;
  const periodos = datos.estado === "ok" && datos.tipo === "composicion" ? datos.periodos : undefined;
  // con el selector de periodo, el lapso ya no va en el título de los tableros que lo traen escrito
  const titulo: string = (o.titulo ?? ROTULO[def.tipo] ?? "").replace(periodos ? / \(90 días\)$/ : "", "");
  const coleccion: string = o.coleccion ?? "";
  let contenido: ReactNode = null;
  let encabezado: ReactNode;
  const [forma, cambiarForma] = useForma(def.id, def.tipo, o.forma);
  const [periodo, setPeriodo] = useState(() => localStorage.getItem(`nodo.periodo.${def.id}`));
  const conForma = tieneForma(def.tipo) && modoSelector !== "ninguno";
  const selector = conForma ? modoSelector === "visible" ? <SelectorDeForma formas={FORMAS[def.tipo as keyof typeof FORMAS]} valor={forma} onChange={cambiarForma} /> : <ControlDeForma formas={FORMAS[def.tipo as keyof typeof FORMAS]} valor={forma} onChange={cambiarForma} /> : null;

  if (datos.estado === "ok") {
    switch (datos.tipo) {
      case "cifra": {
        let frase: string | null | undefined;
        let pie: string | null = null;
        if (o.foco === true && o.frase && tableroListo) {
          const propia = cifraTexto(datos.valor ?? 0, datos.formato, datos.moneda);
          const hueco = { valor: datos.valor === null ? null : propia, datos: tableroListo.datos, hoy: hoyLocal(), formato: (v: number | null, f: "dinero" | "numero" | "porcentaje", m?: string) => cifraTexto(v ?? 0, f, m), fecha: fechaCorta };
          frase = decir(resolverFrase(o.frase.texto, hueco) ?? o.frase.sin ?? null);
          pie = o.frase.pie ? decir(resolverFrase(o.frase.pie, hueco)) : null;
        }
        contenido = <Cifra d={datos} titulo={titulo} foco={o.foco === true} frase={frase} pie={pie ?? (datos.nota ? decir(datos.nota) : null)} accion={o.foco === true && o.frase?.hecho && tableroListo ? <BotonHecho de={o.frase.hecho} tablero={tableroListo} /> : undefined} />;
        break;
      }
      case "tira":
        contenido = <Tira d={datos} />;
        break;
      case "progreso":
        contenido = <Progreso d={datos} titulo={titulo} forma={forma} />;
        // con dos filas, anillo o medidor no dicen más que la barra
        if (!datos.filas || datos.filas.length >= 3) encabezado = selector;
        break;
      case "lista":
        if (datos.filas.length) {
          contenido = <Lista d={datos} coleccion={coleccion} opciones={o} />;
          encabezado = <BotonAnadir coleccion={coleccion} />;
        } else {
          const vacio = SIN_DATOS[o.resumen?.clave ?? ""];
          contenido = <Vacio texto={o.estilo === "nota" ? "Sin pendientes anotados." : vacio?.texto ?? "Todavía no hay registros que mostrar aquí."} falta={vacio?.falta} coleccion={coleccion} />;
        }
        break;
      case "fichas":
        if (datos.fichas.length) {
          contenido = <Fichas d={datos} coleccion={coleccion} campoTitulo={o.campo_titulo} filtrada={(o.filtro?.length ?? 0) > 0} />;
          encabezado = <BotonAnadir coleccion={coleccion} />;
        } else contenido = <Vacio texto="Todavía no hay registros que mostrar aquí." coleccion={coleccion} />;
        break;
      case "galeria":
        if (datos.tarjetas.length) {
          contenido = <Galeria d={datos} coleccion={coleccion} campoTitulo={o.campo_titulo} />;
          encabezado = <BotonAnadir coleccion={coleccion} />;
        } else contenido = <Vacio texto="Todavía no hay registros que mostrar aquí." coleccion={coleccion} />;
        break;
      case "linea":
        contenido = <Linea d={datos} titulo={titulo} agrupar={o.agrupar ?? "dia"} coleccion={coleccion} forma={forma} desdeCero={o.desde_cero} />;
        if (datos.nota) contenido = <>{contenido}<p className="pie">{decir(datos.nota)}</p></>;
        if (datos.puntos.length >= 2) encabezado = selector;
        break;
      case "barras":
        contenido = <Barras d={datos} titulo={titulo} coleccion={coleccion} forma={forma} periodo={o.agrupar_por?.periodo} vacio={SIN_DATOS[o.resumen?.clave ?? ""]} />;
        if (datos.nota) contenido = <>{contenido}<p className="pie">{decir(datos.nota)}</p></>;
        if (datos.barras.length) encabezado = selector;
        break;
      case "composicion": {
        const elegido = periodos?.find((p) => p.etiqueta === periodo);
        const d = elegido ? { ...datos, ...elegido } : datos;
        contenido = (
          <>
            {periodos && (
              <div className="segmentos periodos" role="group" aria-label="Periodo">
                {periodos.map((p) => (
                  <button
                    key={p.etiqueta}
                    type="button"
                    aria-pressed={p.etiqueta === (elegido ?? periodos.at(-1)!).etiqueta}
                    onClick={() => {
                      setPeriodo(p.etiqueta);
                      localStorage.setItem(`nodo.periodo.${def.id}`, p.etiqueta);
                    }}
                  >
                    {p.etiqueta}
                  </button>
                ))}
              </div>
            )}
            <Composicion d={d} titulo={titulo} coleccion={coleccion} forma={forma} />
          </>
        );
        if (sePuedeDibujar(d)) encabezado = selector;
        break;
      }
      case "comparacion":
        contenido = <Comparacion d={datos} titulo={titulo} coleccion={coleccion} forma={forma} />;
        if (datos.actual.some((v) => v > 0) || datos.anterior.some((v) => v > 0)) encabezado = selector;
        break;
      case "mapa":
        contenido = <Mapa d={datos} titulo={titulo} coleccion={coleccion} />;
        break;
      case "calendario":
        // la barra del calendario (periodo, navegación, vistas) y el «Añadir en esta fecha» van dentro del bloque
        contenido = <Calendario id={def.id} d={datos} o={o as never} coleccion={coleccion} />;
        break;
    }
  }

  return (
    <Hoja datos={datos} titulo={titulo} indice={indice} ancho={def.ancho} ordenMovil={ordenMovil} foco={o.foco === true} nota={def.tipo === "lista" && o.estilo === "nota"} plegado={def.plegado === true} encabezado={encabezado}>
      {contenido}
    </Hoja>
  );
}
