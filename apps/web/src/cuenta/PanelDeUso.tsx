import { useEffect, useState } from "react";
import { useAccion } from "../lib/api.ts";
import { Campo, Selector } from "../ui/Campo.tsx";
import { Cargable } from "../ui/Estados.tsx";
import { fechaCorta, numero } from "../lib/formato.ts";
import { GraficaDeUso, type Serie } from "./GraficaDeUso.tsx";

interface Persona {
  nombre: string;
  usuario: string;
  creada: string;
  ultimo_uso: string | null;
  dias_activos: number;
  cambios: number;
  cambios_antes: number;
  con_llaves: number;
  areas: number;
  se_borra: boolean;
}
interface Uso {
  hoy: string;
  periodo: number;
  totales: { cuentas: number; nuevas: number; nuevas_antes: number; activas_hoy: number; activas: number; vuelven: number; sin_estrenar: number; cambios: number; cambios_antes: number; con_llaves: number };
  dias: { fecha: string; personas: number; cambios: number; con_llaves: number; altas: number; cuentas: number }[];
  modulos: { modulo: string; cuentas: number | null }[];
  contenido: { areas: number; espacios_compartidos: number; registros: number; recetas: number; enlaces_publicos: number };
  conexiones: { servicios: number; servicios_con_error: number; dispositivos_con_avisos: number };
  invitaciones: { abiertas: number; usadas: number };
  servidor: { base_bytes: number; trabajos_pendientes: number; trabajos_fallidos: { tipo: string; cuantos: number; ultimo: string }[] };
  personas: Persona[];
}

const PERIODOS = [7, 30, 90] as const;
const CLAVE_PERIODO = "nodo.periodo.uso";
const GRAFICAS = { personas: "Personas", cambios: "Cambios", cuentas: "Cuentas en total" } as const;
type Grafica = keyof typeof GRAFICAS;
const ORDENES = { uso: "Uso reciente", cambios: "Más cambios", registro: "Registro reciente" } as const;
type Orden = keyof typeof ORDENES;
const MODULOS: Record<string, string> = { libre: "Libre", finanzas: "Finanzas", salud: "Salud", trabajo: "Trabajo", casa: "Casa", proyectos: "Proyectos", deseados: "Por comprar", auto: "Auto", mascotas: "Mascotas", estudio: "Estudio", impuestos: "Impuestos", recetario: "Recetario", ver: "Ver y jugar" };

const TRABAJOS: Record<string, string> = {
  resumen: "Resumen del día",
  sincronizar: "Sincronizar un servicio",
  logo: "Buscar un logo",
  imagen: "Bajar una foto",
  receta_foto: "Bajar la foto de una receta",
  vista: "Vista previa de un enlace",
  ubicar: "Ubicar en el mapa",
  exportar: "Exportar datos",
  limpiar_exportacion: "Limpiar una exportación",
  borrar_cuenta: "Borrar una cuenta",
  webhook: "Entregar un webhook",
  webhook_leer: "Preparar webhooks",
  aviso_reporte: "Avisar de un reporte",
};

const plural = (n: number, uno: string, varios: string) => `${numero(n)} ${n === 1 ? uno : varios}`;
const dias = (a: string, b: string) => Math.round((Date.parse(a) - Date.parse(b)) / 86_400_000);
const comparar: Record<Orden, (a: Persona, b: Persona) => number> = {
  // sin uso al final; las fechas AAAA-MM-DD se ordenan como texto
  uso: (a, b) => (b.ultimo_uso ?? "").localeCompare(a.ultimo_uso ?? "") || b.creada.localeCompare(a.creada),
  registro: (a, b) => b.creada.localeCompare(a.creada),
  cambios: (a, b) => b.cambios - a.cambios || (b.ultimo_uso ?? "").localeCompare(a.ultimo_uso ?? ""),
};

/** Contra el periodo anterior, en palabras; el porcentaje solo con una base de 10 o más: con menos exagera. */
function frase(ahora: number, antes: number, periodo: number): string {
  const d = ahora - antes;
  const contra = `los ${periodo} días anteriores`;
  if (d === 0) return `Igual que ${contra}`;
  const pct = antes >= 10 ? ` (${d > 0 ? "+" : "−"}${numero(Math.round((Math.abs(d) / antes) * 100))} %)` : "";
  return `${numero(Math.abs(d))} ${d > 0 ? "más" : "menos"} que ${contra}${pct}`;
}

const tamano = (bytes: number) => (bytes >= 1024 ** 3 ? `${numero(Math.round((bytes / 1024 ** 3) * 100) / 100)} GB` : `${numero(Math.round((bytes / 1024 ** 2) * 10) / 10)} MB`);

function Cifra({ etiqueta, valor, nota }: { etiqueta: string; valor: number; nota?: string | false | undefined }) {
  return (
    <div className="uso-cifra">
      <span className="gris">{etiqueta}</span>
      <strong>{numero(valor)}</strong>
      <small className="gris">{nota || " "}</small>
    </div>
  );
}

function Lista({ titulo, filas }: { titulo?: string; filas: [string, number | string][] }) {
  return (
    <dl className="uso-lista" aria-label={titulo}>
      {filas.map(([k, v]) => (
        <div key={k}>
          <dt>{k}</dt>
          <dd>{typeof v === "number" ? numero(v) : v}</dd>
        </div>
      ))}
    </dl>
  );
}

function Areas({ modulos }: { modulos: Uso["modulos"] }) {
  const mayor = Math.max(1, ...modulos.map((m) => m.cuentas ?? 0));
  if (!modulos.length) return <p className="estado">Todavía no hay áreas.</p>;
  return (
    <>
      <ul className="uso-barras">
        {modulos.map((m) => (
          <li key={m.modulo}>
            <span className="fila-etiqueta">{MODULOS[m.modulo] ?? m.modulo}</span>
            <span className="fila-valor">{m.cuentas === null ? "menos de 3" : plural(m.cuentas, "cuenta", "cuentas")}</span>
            {m.cuentas !== null && <span className="fila-pista"><i style={{ width: `${(m.cuentas / mayor) * 100}%` }} /></span>}
          </li>
        ))}
      </ul>
      <p className="gris uso-pie">Cuántas cuentas tienen un área de cada tipo. Con menos de 3 no se da la cifra, para no señalar a nadie.</p>
    </>
  );
}

function Cuentas({ d }: { d: Uso }) {
  const [orden, setOrden] = useState<Orden>("uso");
  const [q, setQ] = useState("");
  const buscable = d.personas.length > 5;
  const t = q.trim().toLocaleLowerCase("es");
  const filas = d.personas.filter((p) => !t || `${p.nombre} ${p.usuario}`.toLocaleLowerCase("es").includes(t)).sort(comparar[orden]);
  const ultimo = (u: string | null) => {
    if (!u) return "Aún no la usa";
    const n = dias(d.hoy, u);
    return n <= 0 ? "Hoy" : n === 1 ? "Ayer" : `Hace ${n} días`;
  };
  const etiquetas = (p: Persona) => {
    const e: string[] = [];
    if (p.se_borra) e.push("Pidió borrarse");
    if (dias(d.hoy, p.creada) < d.periodo) e.push("Nueva");
    if (!p.ultimo_uso) e.push("Sin estrenar");
    else if (dias(d.hoy, p.ultimo_uso) > 30) e.push("Inactiva hace más de 30 días");
    return e;
  };
  const tendencia = (p: Persona) => {
    const dif = p.cambios - p.cambios_antes;
    if (dif === 0) return p.cambios === 0 ? "sin cambios" : "igual que antes";
    return `${dif > 0 ? "▲" : "▼"} ${numero(Math.abs(dif))} ${dif > 0 ? "más" : "menos"} que antes`;
  };
  return (
    <>
      <div className="uso-filtros">
        {buscable && <Campo etiqueta="Buscar cuenta" type="search" value={q} onChange={(e) => setQ(e.target.value)} />}
        <Selector etiqueta="Ordenar por" value={orden} onChange={(e) => setOrden(e.target.value as Orden)}>
          {(Object.keys(ORDENES) as Orden[]).map((k) => (
            <option key={k} value={k}>
              {ORDENES[k]}
            </option>
          ))}
        </Selector>
      </div>
      {filas.length === 0 ? (
        <p className="estado">Ninguna cuenta coincide con la búsqueda.</p>
      ) : (
        <table className="uso-tabla" role="table">
          <caption className="oculto-a-la-vista">Cuentas de esta instalación</caption>
          <thead role="rowgroup">
            <tr role="row">
              {["Cuenta", "Último uso", "Días activos", "Áreas", "Cambios", "Se registró"].map((c) => (
                <th key={c} role="columnheader" scope="col">
                  {c}
                </th>
              ))}
            </tr>
          </thead>
          <tbody role="rowgroup">
            {filas.map((p) => (
              <tr key={p.usuario} role="row">
                <th role="rowheader" scope="row" className="uso-nombre">
                  <span>{p.nombre}</span> <small className="gris">@{p.usuario}</small>
                  <span className="uso-etiquetas">
                    {etiquetas(p).map((e) => (
                      <small key={e} className={e === "Pidió borrarse" ? "uso-borra" : undefined}>{e}</small>
                    ))}
                  </span>
                </th>
                <td role="cell" data-et="Último uso">{ultimo(p.ultimo_uso)}</td>
                <td role="cell" data-et="Días activos">{numero(p.dias_activos)} de {d.periodo}</td>
                <td role="cell" data-et="Áreas">{numero(p.areas)}</td>
                <td role="cell" data-et="Cambios">
                  {numero(p.cambios)}
                  <small className="gris"> {tendencia(p)}</small>
                  {p.con_llaves > 0 && <small className="gris"> · {numero(p.con_llaves)} con llaves</small>}
                </td>
                <td role="cell" data-et="Se registró">{fechaCorta(p.creada, d.hoy)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {d.personas.length >= 500 && <p className="gris uso-pie">Se muestran las 500 cuentas de uso más reciente.</p>}
    </>
  );
}

function Grafica({ d }: { d: Uso }) {
  const [cual, setCual] = useState<Grafica>("cambios");
  const t = d.totales;
  const col = (k: keyof Uso["dias"][number]) => d.dias.map((x) => x[k] as number);
  const series: Serie[] =
    cual === "cambios" ? [{ nombre: "A mano", valores: col("cambios") }, { nombre: "Con llaves", valores: col("con_llaves"), rayada: true }] : cual === "personas" ? [{ nombre: "Personas", valores: col("personas") }] : [{ nombre: "Cuentas", valores: col("cuentas") }];
  const ultima = d.dias[d.dias.length - 1];
  const resumen =
    cual === "cambios" ? `${plural(t.cambios, "cambio", "cambios")} a mano y ${numero(t.con_llaves)} con llaves en ${d.periodo} días.` : cual === "personas" ? `Hoy cambiaron algo ${plural(ultima?.personas ?? 0, "persona", "personas")}.` : `${plural(t.cuentas, "cuenta", "cuentas")} hoy, ${numero(t.nuevas)} ${t.nuevas === 1 ? "nueva" : "nuevas"} en ${d.periodo} días.`;
  return (
    <section className="hoja" aria-labelledby="t-uso-dias">
      <h2 id="t-uso-dias">Actividad por día</h2>
      <div className="segmentos" role="group" aria-label="Qué ver en la gráfica">
        {(Object.keys(GRAFICAS) as Grafica[]).map((k) => (
          <button key={k} type="button" aria-pressed={cual === k} onClick={() => setCual(k)}>
            {GRAFICAS[k]}
          </button>
        ))}
      </div>
      <GraficaDeUso titulo={`${GRAFICAS[cual]} por día, últimos ${d.periodo} días`} fechas={d.dias.map((x) => x.fecha)} series={series} resumen={resumen} />
    </section>
  );
}

/** El panel de quien administra la instalación: cuántas cuentas hay y cuánto se usan, sin tocar lo que guarda cada persona. */
export function PanelDeUso() {
  const [periodo, setPeriodo] = useState<number>(() => {
    const v = Number(localStorage.getItem(CLAVE_PERIODO));
    return PERIODOS.includes(v as 7) ? v : 30;
  });
  const lectura = useAccion<Uso>("nucleo.uso_de_la_instalacion", { dias: periodo });
  // al cambiar de periodo se queda lo anterior en pantalla mientras llega lo nuevo
  const [previo, setPrevio] = useState<Uso>();
  useEffect(() => {
    if (lectura.datos) setPrevio(lectura.datos);
  }, [lectura.datos]);
  const d = lectura.datos ?? previo;
  const elegir = (p: number) => {
    setPeriodo(p);
    localStorage.setItem(CLAVE_PERIODO, String(p));
  };
  const t = d?.totales;
  return (
    <div className="panel-uso" aria-busy={lectura.cargando}>
      <section className="hoja uso-cabeza" aria-labelledby="t-uso">
        <h2 id="t-uso">Uso de Nodo</h2>
        <div className="segmentos" role="group" aria-label="Periodo">
          {PERIODOS.map((p) => (
            <button key={p} type="button" aria-pressed={periodo === p} onClick={() => elegir(p)}>
              {p} días
            </button>
          ))}
        </div>
      </section>
      {(!d || lectura.error || lectura.espera != null) && <Cargable lectura={lectura} que="el uso de la instalación">{() => null}</Cargable>}
      {d && t && (
        <div className={`uso-cuerpo${lectura.cargando ? " cargando" : ""}`}>
          <section className="hoja" aria-label="Cifras principales">
            <div className="uso-cifras">
              <Cifra etiqueta={t.cuentas === 1 ? "Cuenta" : "Cuentas"} valor={t.cuentas} nota={t.sin_estrenar > 0 && `${numero(t.sin_estrenar)} sin estrenar`} />
              <Cifra etiqueta={t.nuevas === 1 ? "Nueva" : "Nuevas"} valor={t.nuevas} nota={frase(t.nuevas, t.nuevas_antes, d.periodo)} />
              <Cifra etiqueta="Activas hoy" valor={t.activas_hoy} />
              <Cifra etiqueta={`Activas en ${d.periodo} días`} valor={t.activas} nota={`${t.cuentas > 0 ? Math.round((t.activas / t.cuentas) * 100) : 0} % del total`} />
              <Cifra etiqueta="Vuelven" valor={t.vuelven} nota="Cambiaron algo en 2 días o más" />
              <Cifra etiqueta={t.cambios === 1 ? "Cambio" : "Cambios"} valor={t.cambios} nota={frase(t.cambios, t.cambios_antes, d.periodo)} />
            </div>
          </section>
          <Grafica d={d} />
          <div className="uso-tarjetas">
            <section className="hoja" aria-labelledby="t-uso-areas">
              <h2 id="t-uso-areas">Tipos de área más usados</h2>
              <Areas modulos={d.modulos} />
            </section>
            <section className="hoja" aria-labelledby="t-uso-cont">
              <h2 id="t-uso-cont">Contenido</h2>
              <Lista titulo="Contenido" filas={[["Áreas", d.contenido.areas], ["Espacios compartidos", d.contenido.espacios_compartidos], ["Registros", d.contenido.registros], ["Recetas", d.contenido.recetas], ["Enlaces públicos", d.contenido.enlaces_publicos]]} />
            </section>
            <section className="hoja" aria-labelledby="t-uso-con">
              <h2 id="t-uso-con">Conexiones e invitaciones</h2>
              <Lista titulo="Conexiones" filas={[["Servicios conectados", d.conexiones.servicios], ["Servicios con error", d.conexiones.servicios_con_error], ["Dispositivos con avisos", d.conexiones.dispositivos_con_avisos]]} />
              <Lista titulo="Invitaciones" filas={[["Códigos abiertos", d.invitaciones.abiertas], ["Cuentas creadas con código", d.invitaciones.usadas]]} />
            </section>
            <section className="hoja" aria-labelledby="t-uso-serv">
              <h2 id="t-uso-serv">Servidor</h2>
              <Lista titulo="Servidor" filas={[["Tamaño de la base", tamano(d.servidor.base_bytes)], ["Trabajos pendientes", d.servidor.trabajos_pendientes]]} />
              <h3 className="uso-sub">Trabajos fallidos</h3>
              {d.servidor.trabajos_fallidos.length === 0 ? (
                <p className="gris uso-pie">Ningún trabajo ha fallado.</p>
              ) : (
                <Lista titulo="Trabajos fallidos" filas={d.servidor.trabajos_fallidos.map((f) => [`${TRABAJOS[f.tipo] ?? f.tipo}, el ${fechaCorta(f.ultimo, d.hoy)}`, f.cuantos])} />
              )}
            </section>
          </div>
          <section className="hoja" aria-labelledby="t-uso-cuentas">
            <h2 id="t-uso-cuentas">{plural(t.cuentas, "cuenta", "cuentas")}</h2>
            <Cuentas d={d} />
            <p className="gris uso-pie">Solo ves cuentas, conteos y fechas: nunca correos, direcciones IP, nombres de áreas ni lo que guarda cada persona. Un tipo de área con menos de 3 cuentas sale sin cifra. El último uso puede tardar un día en actualizarse.</p>
          </section>
        </div>
      )}
    </div>
  );
}
