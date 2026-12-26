import { resolverMarca } from "@nodo/core";
import { useEffect, useState } from "react";
import { esFecha, fechaCorta, hoyLocal, lunesDe, masDias } from "../lib/formato.ts";
import { useRegistros } from "../registros/contexto.ts";
import { LogoDeMarca } from "../ui/LogoDeMarca.tsx";
import type { Ok } from "./tipos.ts";
import { Valor } from "./Valor.tsx";

const DIAS_CORTOS = ["Lun", "Mar", "Mié", "Jue", "Vie", "Sáb", "Dom"];
const dias = (a: string, b: string) => Math.round((Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / 86_400_000);
const MIA = /^(yo|tú|tu)$/i;
// una columna que se llama «Horas» o «Minutos» dice su unidad junto al número
const UNIDAD = /^(horas|minutos|días|dias|semanas|meses)$/i;

/** «hoy», «mañana», «en 3 días», «hace 2 días»: lo que le falta o se le pasó a una fecha límite. */
export const cuandoEs = (fecha: string, hoy: string): string => {
  const d = dias(fecha, hoy);
  return d === 0 ? "hoy" : d === 1 ? "mañana" : d === -1 ? "ayer" : d > 0 ? `en ${d} días` : `hace ${-d} días`;
};

/** Cuánta prisa corre una fecha: llena la barra si es hoy o ya pasó y se vacía con la semana. */
const prisa = (fecha: string, hoy: string) => Math.max(8, Math.min(100, 100 - dias(fecha, hoy) * 14));

const Inicial = ({ nombre }: { nombre: string }) => (
  <span className={`inicial${MIA.test(nombre) ? " mia" : ""}`} title={nombre} aria-label={nombre}>
    {nombre.trim()[0]?.toUpperCase() ?? "?"}
  </span>
);

const fotoDe = (f: { registro: string; version: number }, c: { campo: string; etiqueta: string }) => ({ registro: f.registro, campo: c.campo, version: f.version, alt: c.etiqueta });

interface Propiedades {
  d: Ok<"lista">;
  coleccion: string;
  opciones?: Record<string, any>;
}

export function Lista({ d, coleccion, opciones = {} }: Propiedades) {
  const { editar, cambiar, escribe } = useRegistros();
  // la casilla responde al instante; cuando llegan los datos nuevos, mandan ellos
  const [pendiente, setPendiente] = useState<Record<string, boolean>>({});
  useEffect(() => setPendiente({}), [d]);

  const estilo: string = opciones.estilo ?? "filas";
  const vence: string | undefined = opciones.vence;
  const persona: string | undefined = opciones.persona;
  const hoy = hoyLocal();

  if (estilo === "turnos" && vence && persona) return <Turnos d={d} vence={vence} persona={persona} hoy={hoy} />;

  const casillas = d.columnas.filter((c) => c.tipo === "booleano");
  const otras = d.columnas.filter((c) => c.tipo !== "booleano");
  const principal = otras[0] ?? d.columnas[0]!;
  // la persona y la fecha límite de un estilo propio se dibujan aparte, no como columnas sueltas
  const aparte = estilo === "urgencia" ? [vence, persona] : [];
  const demas = otras.slice(1).filter((c) => !aparte.includes(c.campo) && !(estilo === "nota" && d.filas.every((f) => f.valores[c.campo] == null)));
  // movimientos, lo que vence y cuentas de Finanzas: el logotipo ayuda a reconocer la fila de un vistazo
  const reconoce = principal.campo === "concepto" || (principal.campo === "nombre" && principal.etiqueta === "Cuenta");

  // el resumen ya trae el logotipo guardado; en los movimientos se propone por el concepto, sin guardar nada
  const logoDe = (f: (typeof d.filas)[number]): string | null => {
    if (!reconoce) return null;
    const texto = principal.tipo === "booleano" ? null : (f.valores[principal.campo] as string | null);
    return typeof f.valores.logo === "string" ? f.valores.logo : "logo" in f.valores ? null : resolverMarca(null, texto)?.clave ?? null;
  };
  // si algún renglón lleva logotipo todos llevan la caja (con su inicial), para que los nombres queden alineados
  const conCaja = d.filas.some((f) => logoDe(f) !== null);

  return (
    <>
      <ul className={`lista-filas${estilo === "urgencia" ? " lista-urgencia" : ""}`}>
        {d.filas.map((f) => {
          const hecho = casillas.some((c) => (pendiente[`${f.registro}:${c.campo}`] ?? f.valores[c.campo]) === true);
          const texto = principal.tipo === "booleano" ? principal.etiqueta : (f.valores[principal.campo] as string | null);
          const limite = vence ? f.valores[vence] : undefined;
          const fecha = esFecha(limite) ? limite : null;
          const pasada = fecha !== null && fecha < hoy && !hecho;
          const quien = persona ? f.valores[persona] : undefined;
          return (
            <li key={f.registro} className={`fila fila-lista${hecho ? " hecha" : ""}${estilo === "urgencia" ? " fila-urgencia" : ""}${pasada ? " ya" : ""}`}>
              {casillas.map((c) => {
                const clave = `${f.registro}:${c.campo}`;
                return (
                  <label key={c.campo} className="casilla-fila">
                    <input
                      type="checkbox"
                      disabled={!escribe}
                      checked={(pendiente[clave] ?? f.valores[c.campo]) === true}
                      aria-label={`${c.etiqueta}: ${texto ?? "registro"}`}
                      onChange={(e) => {
                        const valor = e.target.checked;
                        setPendiente((p) => ({ ...p, [clave]: valor }));
                        void cambiar({ coleccion, registro: f.registro, version: f.version, campos: { [c.campo]: valor } });
                      }}
                    />
                  </label>
                );
              })}
              <div className="crece">
                {conCaja && <LogoDeMarca clave={logoDe(f)} nombre={texto ?? ""} tamano="chico" />}
                {estilo === "urgencia" ? (
                  <span className="urgencia-texto">
                    {coleccion ? (
                      <button type="button" className="abrir-fila" onClick={() => editar({ coleccion, registro: f.registro, version: f.version, valores: f.valores })}>
                        <Valor tipo={principal.tipo} valor={f.valores[principal.campo]} foto={fotoDe(f, principal)} />
                      </button>
                    ) : (
                      <span className="abrir-fila"><Valor tipo={principal.tipo} valor={f.valores[principal.campo]} foto={fotoDe(f, principal)} /></span>
                    )}
                    {fecha && <small className={pasada ? "rojo" : undefined}>{cuandoEs(fecha, hoy)}</small>}
                  </span>
                ) : coleccion ? (
                  <button type="button" className="abrir-fila" onClick={() => editar({ coleccion, registro: f.registro, version: f.version, valores: f.valores })}>
                    <Valor tipo={principal.tipo} valor={f.valores[principal.campo]} foto={fotoDe(f, principal)} />
                  </button>
                ) : (
                  // una tabla del resumen no es una colección: no hay registro que abrir
                  <span className="abrir-fila"><Valor tipo={principal.tipo} valor={f.valores[principal.campo]} foto={fotoDe(f, principal)} /></span>
                )}
              </div>
              {estilo === "urgencia" && typeof quien === "string" && quien && <Inicial nombre={quien} />}
              {estilo === "urgencia" && fecha && !hecho && (
                <span className={`prisa${pasada ? " ya" : ""}`} aria-hidden="true">
                  <i style={{ width: `${prisa(fecha, hoy)}%` }} />
                </span>
              )}
              <span className="celdas">
                {demas.filter((c) => c.tipo !== "dinero" && (c.campo === vence || (f.valores[c.campo] ?? "") !== "")).map((c) => (
                  <span key={c.campo} className={`celda celda-${c.tipo}${c.campo === vence && pasada ? " vencida" : ""}`} title={c.tipo === "texto" && typeof f.valores[c.campo] === "string" ? (f.valores[c.campo] as string) : undefined}>
                    <Valor tipo={c.tipo} valor={f.valores[c.campo]} foto={fotoDe(f, c)} />
                    {UNIDAD.test(c.etiqueta) && typeof f.valores[c.campo] === "number" && ` ${f.valores[c.campo] === 1 ? c.etiqueta.toLowerCase().replace(/(es|s)$/, "") : c.etiqueta.toLowerCase()}`}
                  </span>
                ))}
              </span>
              {f.autor && <span className="autor-fila" title="Quién lo añadió">{f.autor}</span>}
              {demas.filter((c) => c.tipo === "dinero").map((c) => (
                <span key={c.campo} className="celda celda-dinero">
                  {f.valores[c.campo] === 0 && c.etiqueta.startsWith("Costo") ? <span className="sin-registrar">sin costo</span> : <Valor tipo={c.tipo} valor={f.valores[c.campo]} moneda={f.valores.moneda} />}
                </span>
              ))}
            </li>
          );
        })}
      </ul>
      {d.total > d.filas.length && <p className="pie pie-lista">{d.filas.length} de {d.total}</p>}
    </>
  );
}

/** Quién tiene qué cada día de esta semana: una fila por persona, una columna por día; el día de hoy marcado. */
function Turnos({ d, vence, persona, hoy }: { d: Ok<"lista">; vence: string; persona: string; hoy: string }) {
  const lunes = lunesDe(hoy);
  const semana = Array.from({ length: 7 }, (_, i) => masDias(lunes, i));
  const titulo = d.columnas.find((c) => c.tipo !== "booleano" && c.tipo !== "fecha" && c.campo !== persona) ?? d.columnas[0]!;
  const gente = [...new Set(d.filas.map((f) => f.valores[persona]).filter((v): v is string => typeof v === "string" && v !== ""))].sort((a, b) => Number(MIA.test(b)) - Number(MIA.test(a)) || a.localeCompare(b, "es"));
  const de = (quien: string, dia: string) => d.filas.filter((f) => f.valores[persona] === quien && f.valores[vence] === dia).map((f) => String(f.valores[titulo.campo] ?? ""));
  const fuera = d.filas.filter((f) => !semana.includes(f.valores[vence] as string)).length;
  if (!gente.length) return <p className="gris">Nadie tiene turnos asignados todavía.</p>;
  // una casa de una persona no necesita la tabla: sus quehaceres salen en «Hacer ahora»
  if (gente.every((q) => MIA.test(q))) return null;
  return (
    <>
      <table className="turnos">
        <caption className="oculto-a-la-vista">Quién tiene qué, por día de esta semana</caption>
        <thead>
          <tr>
            <td />
            {semana.map((dia, i) => (
              <th key={dia} scope="col" className={dia === hoy ? "hoy" : undefined} aria-current={dia === hoy ? "date" : undefined}>
                {DIAS_CORTOS[i]}
                <span>{Number(dia.slice(8))}</span>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {gente.map((quien) => (
            <tr key={quien}>
              <th scope="row" className="turnos-quien">{quien}</th>
              {semana.map((dia) => {
                const tareas = de(quien, dia);
                return (
                  <td key={dia} className={`turno${tareas.length ? (MIA.test(quien) ? " mio" : " ajeno") : ""}${dia === hoy ? " hoy" : ""}`} title={tareas.join(", ") || undefined}>
                    {tareas.length > 0 && <span aria-label={tareas.join(", ")}>{tareas.length}</span>}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
      <p className="pie pie-lista">
        {d.filas
          .filter((f) => f.valores[vence] === hoy)
          .map((f) => `${f.valores[persona] ?? "Alguien"}: ${f.valores[titulo.campo]}`)
          .join(" · ") || `Hoy es ${fechaCorta(hoy)} y nadie tiene turno.`}
        {fuera > 0 && ` · ${fuera} fuera de esta semana.`}
      </p>
    </>
  );
}
