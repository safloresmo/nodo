import type { BlockData, DashboardDef } from "@nodo/blocks";
import { type ReactNode, Suspense, lazy } from "react";
import { Link, useLocation } from "wouter";
import { Bloque } from "../bloques/Bloque.tsx";
import { Mini } from "../bloques/Mini.tsx";
import { type Lectura, useAccion } from "../lib/api.ts";
import { centsToPesos, pesosToCents } from "@nodo/core";
import { conMenos, fechaCorta, montoTexto } from "../lib/formato.ts";
import { Mascara } from "../lib/Mascara.tsx";
import { estaOculto, taparKilosEnTexto } from "../lib/oculto.ts";
import { useOculto } from "../lib/useOculto.ts";
import { type Area, acentoDe, useAreas } from "../marco/areas.tsx";
import { impuestosDe } from "../marco/dentro-de-finanzas.ts";
import { rutas } from "../recetario/datos.ts";
import { FotoDeReceta } from "../recetario/Tarjeta.tsx";
import type { Resumen as Receta } from "../recetario/tipos.ts";
import { Registros } from "../registros/Registros.tsx";
import { cambioDePeso, esSalud, hace, pesoTexto } from "../salud/datos.ts";
import { FotoDeRegistro } from "../ui/FotoDeRegistro.tsx";
import { Objeto, repetir } from "../ui/objetos/Objeto.tsx";
import { CifraRodante } from "../ui/Rodillo.tsx";
import { abrirLosa } from "../lib/transicion.ts";
import { objetoDeModulo } from "../ui/objetos/nombres.ts";
import "../recetario/recetario.css";
import type { FilaDeAuto, PorHacer } from "../auto/datos.ts";
import type { FilaDeViaje } from "../viajes/datos.ts";
import { type FilaDeMascota, subtitulo } from "../mascotas/datos.ts";

// Cómo va un área de un vistazo: una cosa principal, a lo más dos más y, si ayuda, algo pequeño que ver.
// Cada módulo pide a su acción de resumen solo los campos que usa; lo que se calcula (y todo el dinero) viene ya hecho del servidor.

const plural = (n: number, uno: string, varios: string) => `${n} ${n === 1 ? uno : varios}`;
const dinero = (monto: string, moneda: string) => <Mascara texto={montoTexto(monto, moneda)} />;
const mayuscula = (t: string) => t.charAt(0).toLocaleUpperCase("es-MX") + t.slice(1);
const dentroDe = (dias: number) => (dias === 0 ? "hoy" : dias === 1 ? "mañana" : dias === -1 ? "ayer" : dias < 0 ? `hace ${-dias} días` : `en ${dias} días`);
const horaLocal = (instante: string) => new Date(instante).toLocaleTimeString("es-MX", { hour: "2-digit", minute: "2-digit", hour12: false });

const PRIMER_PASO: Record<string, string> = {
  casa: "Agrega a quienes viven contigo y anota el primer quehacer o pendiente del hogar.",
  finanzas: "Agrega una cuenta y registra tu primer movimiento.",
  salud: "Conecta una fuente de salud o registra tu primer peso.",
  trabajo: "Agrega un empleo y define tu horario.",
  proyectos: "Crea un proyecto y anota el siguiente paso.",
  deseados: "Agrega algo que quieras y cuándo te gustaría tenerlo.",
  auto: "Agrega tu auto y anota la primera carga.",
  viajes: "Añade un viaje: a dónde vas y, si ya lo sabes, cuándo.",
  mascotas: "Agrega a tu mascota y anota su primera vacuna o su alimento.",
  estudio: "Añade un libro con sus páginas o un curso con sus lecciones.",
  ver: "Anota una serie, una película o un juego y toca cada vez que veas o juegues.",
};
const PASO_GENERICO = "Agrega el primer dato que quieras consultar aquí.";

/** Rótulo, valor y, si hace falta, dónde se ve: `vz-amplio` (no en el teléfono) o `vz-telefono` (solo ahí). */
type Fila = [string, ReactNode, string?] | false | null;
function Filas({ filas }: { filas: Fila[] }) {
  const hay = filas.filter((f): f is [string, ReactNode, string?] => Boolean(f));
  return hay.length === 0 ? null : (
    <dl className="vz-filas">
      {hay.map(([k, v, donde], i) => (
        <div key={i} className={donde}>
          <dt>{k}</dt>
          <dd>{v}</dd>
        </div>
      ))}
    </dl>
  );
}

function PrimerPaso({ area, texto, boton = "Empezar" }: { area: Area; texto: string; boton?: string }) {
  return (
    <>
      <p className="vz-principal vz-largo">{texto}</p>
      <Link className="boton vz-paso" href={`/a/${area.area}`}>
        {boton}
      </Link>
    </>
  );
}

/** La hoja de una tarjeta: mientras se lee, dice que carga; si falla, que no se pudo leer, con «Reintentar». */
function Hoja({ error, espera, cargando, recargar, children }: { error: unknown; espera?: number | undefined; cargando: boolean; recargar: () => void; children: ReactNode }) {
  return (
    <div className="hoja vz-cuerpo">
      {error ? (
        <>
          <p role="alert">No se pudo leer esta área ahora.</p>
          <button type="button" className="boton vz-paso" onClick={recargar}>
            Reintentar
          </button>
        </>
      ) : espera != null ? (
        <p className="gris" role="status">Hay muchas peticiones a la vez. Reintentando…</p>
      ) : cargando ? (
        <p className="gris" role="status">Cargando…</p>
      ) : (
        children
      )}
    </div>
  );
}

/** Una lectura en su hoja; un área que aún no es del módulo (la acción dice «inválido») se ve como cualquier otra. */
function Lee<T>({ lectura, area, children }: { lectura: Lectura<T>; area: Area; children: (d: T) => ReactNode }) {
  if (lectura.error?.codigo === "invalido") return <Generica area={area} />;
  return (
    <Hoja error={lectura.error} espera={lectura.espera} cargando={!lectura.datos} recargar={lectura.recargar}>
      {lectura.datos && children(lectura.datos)}
    </Hoja>
  );
}

// Recetario ---------------------------------------------------------------------------------------------------------

function DeRecetario({ area }: { area: Area }) {
  const lectura = useAccion<{ recetas: Receta[]; siguiente: string | null }>("recetario.buscar_recetas", {});
  return (
    <Lee lectura={lectura} area={area}>
      {({ recetas, siguiente }) =>
        recetas.length === 0 ? (
          <PrimerPaso area={area} texto="Aún no hay recetas. Sube la primera." boton="Subir una receta" />
        ) : (
          <>
            <p className="vz-principal">{siguiente ? "Tus recetas" : plural(recetas.length, "receta", "recetas")}</p>
            <ul className="vz-fotos">
              {recetas.slice(0, 4).map((r) => (
                <li key={r.id}>
                  <Link href={rutas(area.area).ficha(r.id)}>
                    <FotoDeReceta r={r} />
                    <span className={r.con_foto ? undefined : "oculto-a-la-vista"}>{r.nombre}</span>
                  </Link>
                </li>
              ))}
            </ul>
          </>
        )
      }
    </Lee>
  );
}

// Trabajo -----------------------------------------------------------------------------------------------------------

interface ResTrabajo {
  hoy: string;
  sin_horas?: boolean;
  moneda_principal: string;
  totales: { total_periodo: string; proyectado_periodo: string; te_deben: string };
  empleos: { nombre: string; moneda: string; pago_esperado: { fecha: string; monto: string } | null }[];
  festivos_proximos: { fecha: string; nombre: string }[];
  en_curso: { empleo_nombre: string; desde: string } | null;
  proximo: { empleo_nombre: string; hora_entrada: string; hora_salida: string; cuando: string } | null;
}

function DeTrabajo({ area }: { area: Area }) {
  const lectura = useAccion<ResTrabajo>("trabajo.resumen_trabajo", { area: area.area, campos: ["totales", "en_curso", "proximo", "empleos", "festivos_proximos"] });
  return (
    <Lee lectura={lectura} area={area}>
      {(r) => {
        if (r.empleos.length === 0) return <PrimerPaso area={area} texto={PRIMER_PASO.trabajo!} />;
        const varios = r.empleos.length > 1;
        const periodo = Number(r.totales.total_periodo) > 0;
        const debe = Number(r.totales.te_deben) > 0;
        const paga = r.empleos.filter((e) => e.pago_esperado).sort((a, b) => a.pago_esperado!.fecha.localeCompare(b.pago_esperado!.fecha))[0];
        const proyectado = Number(r.totales.proyectado_periodo) > Number(r.totales.total_periodo);
        const festivo = r.festivos_proximos[0];
        return (
          <>
            {r.en_curso ? (
              <>
                <p className="vz-etiqueta">En turno{varios ? `, ${r.en_curso.empleo_nombre}` : ""}</p>
                <p className="vz-principal">Desde las {horaLocal(r.en_curso.desde)}</p>
              </>
            ) : r.proximo ? (
              <>
                <p className="vz-etiqueta">Próximo turno{varios ? `, ${r.proximo.empleo_nombre}` : ""}</p>
                <p className="vz-principal">{mayuscula(r.proximo.cuando)}, {r.proximo.hora_entrada} a {r.proximo.hora_salida}</p>
              </>
            ) : periodo ? (
              <>
                <p className="vz-etiqueta">Llevas este periodo (estimado)</p>
                <p className="vz-principal vz-cifra">{dinero(r.totales.total_periodo, r.moneda_principal)}</p>
              </>
            ) : (
              <p className="vz-principal gris">Sin turnos próximos</p>
            )}
            {proyectado && (
              <div className="vz-barra" role="img" aria-label={estaOculto() ? "Lo ganado del periodo, oculto" : `Llevas ${Math.round((Number(r.totales.total_periodo) / Number(r.totales.proyectado_periodo)) * 100)} % de lo proyectado del periodo`}>
                <span style={{ width: `${estaOculto() ? 50 : Math.min(100, (Number(r.totales.total_periodo) / Number(r.totales.proyectado_periodo)) * 100)}%` }} />
              </div>
            )}
            <Filas
              filas={[
                periodo && (r.en_curso || r.proximo) ? ["Este periodo (estimado)", dinero(r.totales.total_periodo, r.moneda_principal)] : null,
                proyectado ? ["Al cerrar el periodo (estimado)", dinero(r.totales.proyectado_periodo, r.moneda_principal)] : null,
                paga ? ["Te pagan (estimado)", <>{fechaCorta(paga.pago_esperado!.fecha, r.hoy)}, {dinero(paga.pago_esperado!.monto, paga.moneda)}</>] : null,
                debe ? ["Te deben", dinero(r.totales.te_deben, r.moneda_principal)] : null,
                festivo ? ["Próximo festivo", `${festivo.nombre}, ${fechaCorta(festivo.fecha, r.hoy)}`] : null,
              ]}
            />
          </>
        );
      }}
    </Lee>
  );
}

// Finanzas ----------------------------------------------------------------------------------------------------------

interface ResFinanzas {
  hoy: string;
  cuentas: { cuenta: string; nombre: string; clase: string; moneda: string; saldo: string }[];
  por_moneda: Record<string, { disponible: string; deuda: string; gasto_mes: string }>;
  vence: { fecha: string; concepto: string; monto: string; moneda: string; vencido: boolean }[];
}

const DISPONIBLES = ["efectivo", "corriente", "ahorro"];

function DeFinanzas({ area, lectura, conGrafica, impuestos }: { area: Area; lectura: Lectura<ResFinanzas>; conGrafica: boolean; impuestos: Fila[] }) {
  return (
    <Lee lectura={lectura} area={area}>
      {(r) => {
        const moneda = "MXN" in r.por_moneda ? "MXN" : (Object.keys(r.por_moneda)[0] ?? "MXN");
        const m = r.por_moneda[moneda];
        if (!m || r.cuentas.length === 0) return <><PrimerPaso area={area} texto={PRIMER_PASO.finanzas!} /><Filas filas={impuestos} /></>;
        const conSaldo = r.cuentas.filter((x) => DISPONIBLES.includes(x.clase) && x.moneda === moneda && Number(x.saldo) > 0).sort((a, b) => Number(b.saldo) - Number(a.saldo));
        const [sigue, ...despues] = r.vence.slice(0, 3);
        // la misma cuenta que «Libre después de deudas» del tablero: lo que tienes no es todo para gastar si debes
        const debe = Number(m.deuda) > 0;
        const libre = (pesosToCents(m.disponible) ?? 0) - (pesosToCents(m.deuda) ?? 0);
        return (
          <>
            <p className="vz-etiqueta">{debe ? "Libre después de deudas" : "Disponible"}</p>
            <p className={libre < 0 ? "vz-principal vz-cifra neg" : "vz-principal vz-cifra"}><CifraRodante texto={conMenos(montoTexto(centsToPesos(libre), moneda))} /></p>
            <Filas
              filas={[
                debe ? ["En cuentas y ahorro", dinero(m.disponible, moneda)] : null,
                debe ? ["Debes", dinero(m.deuda, moneda)] : null,
                ...(conSaldo.length > 1 ? conSaldo.slice(0, 3) : []).map((x): Fila => [x.nombre, dinero(x.saldo, moneda), "vz-amplio"]),
                // la gráfica de al lado ya lo dice; en el teléfono la gráfica no se ve
                Number(m.gasto_mes) > 0 ? ["Gastado este mes", <>{dinero(m.gasto_mes, moneda)}<Link className="vz-enlace boton vz-junto" href={`/a/${area.area}/mes`}>Ver el mes</Link></>, conGrafica ? "vz-telefono" : undefined] : null,
                Number(m.gasto_mes) > 0 && conGrafica ? ["Cierre de mes", <Link key="mes" className="vz-enlace boton" href={`/a/${area.area}/mes`}>Ver el mes</Link>, "vz-amplio"] : null,
                sigue ? [sigue.vencido ? "Venció" : "Sigue", <Link key="v" className="vz-enlace" href={`/a/${area.area}/vence`}>{sigue.concepto}, {fechaCorta(sigue.fecha, r.hoy)}, {dinero(sigue.monto, sigue.moneda)}</Link>] : null,
                ...despues.map((v): Fila => [v.vencido ? "Venció" : "Después", <>{v.concepto}, {fechaCorta(v.fecha, r.hoy)}, {dinero(v.monto, v.moneda)}</>, "vz-amplio"]),
                ...impuestos,
              ]}
            />
          </>
        );
      }}
    </Lee>
  );
}

// Salud -------------------------------------------------------------------------------------------------------------

interface ResSalud {
  peso: {
    ultimo: { fecha: string; kg: number } | null;
    cambio_semanal_kg: number | null;
    dias_desde_ultimo: number | null;
    puntos: { fecha: string; kg: number }[];
    meta: { nombre: string; avance: number | null } | null;
  };
  metas: { nombre: string; avance: number | null }[];
  agenda: { fecha: string; hora: string | null; que: string; vencido: boolean }[];
}

function DeSalud({ area }: { area: Area }) {
  const lectura = useAccion<ResSalud>("salud.resumen_salud", { area: area.area, campos: ["peso", "metas", "agenda"] });
  return (
    <Lee lectura={lectura} area={area}>
      {({ peso, metas, agenda }) => {
        const meta = peso.meta ?? metas.find((m) => m.avance !== null);
        const cita = agenda.find((a) => !a.vencido);
        if (!peso.ultimo && !meta && !cita) return <PrimerPaso area={area} texto={PRIMER_PASO.salud!} />;
        return (
          <>
            {peso.ultimo && (
              <>
                <p className="vz-etiqueta">Tu último peso</p>
                <p className="vz-principal vz-cifra">
                  <Mascara texto={pesoTexto(peso.ultimo.kg)} /> kg
                  <small>{peso.cambio_semanal_kg !== null ? <> · <Mascara texto={cambioDePeso(peso.cambio_semanal_kg)} /> kg por semana</> : ` · ${hace(peso.dias_desde_ultimo)}`}</small>
                </p>
                <Mini puntos={peso.puntos.slice(-30).map((p) => ({ fecha: p.fecha, valor: p.kg }))} descripcion="Tus últimos pesajes" alto={40} />
              </>
            )}
            {meta && (
              <div className="vz-meta">
                <span>{taparKilosEnTexto(meta.nombre)}{meta.avance !== null && `: ${meta.avance} %`}</span>
                {meta.avance !== null && (
                  <div className="vz-barra" role="img" aria-label={`${meta.avance} por ciento de tu meta`}>
                    <span style={{ transform: `scaleX(${Math.min(1, Math.max(0, meta.avance / 100))})` }} />
                  </div>
                )}
              </div>
            )}
            <Filas filas={[cita ? ["Próxima cita", `${cita.que}, ${fechaCorta(cita.fecha)}${cita.hora ? `, ${cita.hora}` : ""}`] : null]} />
          </>
        );
      }}
    </Lee>
  );
}

// Proyectos ---------------------------------------------------------------------------------------------------------

interface ResProyectos {
  hoy: string;
  proyectos: { nombre: string; etapa: string; actividad_real: string | null }[];
  proximas: { que: string; proyecto: string; vence: string | null }[];
  atrasado: { tareas: unknown[]; hitos: unknown[] };
  por_etapa: Record<string, number>;
}

/** Cuántos proyectos hay en cada etapa: una barra repartida y sus cuentas en texto. */
function Etapas({ por }: { por: Record<string, number> }) {
  const hay = Object.entries(por).filter(([, n]) => n > 0);
  return (
    <div className="vz-etapas">
      <div aria-hidden="true">
        {hay.map(([etapa, n], i) => <i key={etapa} className={`cat-${i + 1}`} style={{ flexGrow: n }} />)}
      </div>
      <ul>
        {hay.map(([etapa, n], i) => (
          <li key={etapa}>
            <i className={`cat-${i + 1}`} aria-hidden="true" />
            {etapa} {n}
          </li>
        ))}
      </ul>
    </div>
  );
}

function DeProyectos({ area }: { area: Area }) {
  const lectura = useAccion<ResProyectos>("proyectos.resumen_proyectos", { area: area.area, campos: ["proyectos", "proximas", "atrasado", "por_etapa"] });
  return (
    <Lee lectura={lectura} area={area}>
      {(r) => {
        if (r.proyectos.length === 0) return <PrimerPaso area={area} texto={PRIMER_PASO.proyectos!} />;
        const vivos = r.proyectos.filter((p) => p.etapa !== "Lanzado" && p.etapa !== "En pausa");
        const activos = vivos.length;
        const atrasadas = r.atrasado.tareas.length + r.atrasado.hitos.length;
        const sigue = r.proximas[0];
        const recientes = [...(activos > 0 ? vivos : r.proyectos)].sort((a, b) => (b.actividad_real ?? "").localeCompare(a.actividad_real ?? "") || a.nombre.localeCompare(b.nombre, "es")).slice(0, 3);
        return (
          <>
            <p className="vz-principal">{activos > 0 ? (activos < r.proyectos.length ? `${activos} de ${r.proyectos.length} proyectos activos` : plural(activos, "proyecto activo", "proyectos activos")) : plural(r.proyectos.length, "proyecto", "proyectos")}</p>
            <Etapas por={r.por_etapa} />
            <Filas
              filas={[
                atrasadas > 0 ? ["Atrasado", <span key="a" className="rojo">{plural(atrasadas, "pendiente", "pendientes")}</span>] : null,
                sigue ? ["Sigue", `${sigue.que}, ${sigue.proyecto}${sigue.vence ? `, ${fechaCorta(sigue.vence, r.hoy)}` : ""}`] : null,
                ...recientes.map((p): Fila => [p.nombre.replace(/[-_]+/g, " "), p.etapa]),
              ]}
            />
          </>
        );
      }}
    </Lee>
  );
}

// «Por comprar» ----------------------------------------------------------------------------------------------------------

interface ResDeseados {
  moneda_principal: string;
  deseados: { deseado: string; version: number; cosa: string; estado: string; cuando: string | null; con_foto: boolean }[];
  pendientes: Record<string, { n: number; total: string }>;
  ahorro: Record<string, { ahorrado: string; falta: string }>;
}

function DeDeseados({ area }: { area: Area }) {
  const lectura = useAccion<ResDeseados>("deseados.resumen_deseados", { area: area.area, campos: ["deseados", "pendientes", "ahorro"] });
  return (
    <Lee lectura={lectura} area={area}>
      {(r) => {
        const pend = r.pendientes[r.moneda_principal];
        if (!pend || pend.n === 0) return <PrimerPaso area={area} texto={PRIMER_PASO.deseados!} />;
        const ahorro = r.ahorro[r.moneda_principal];
        const proximos = r.deseados.filter((d) => d.estado === "Deseado").sort((a, b) => (a.cuando ?? "9999").localeCompare(b.cuando ?? "9999")).slice(0, 4);
        return (
          <>
            <p className="vz-principal">
              {plural(pend.n, "cosa por comprar", "cosas por comprar")}
              {Number(pend.total) > 0 && <small> · {dinero(pend.total, r.moneda_principal)}</small>}
            </p>
            <ul className="vz-fotos">
              {proximos.map((d) => (
                <li key={d.deseado}>
                  <div className="rec-foto sin-foto">{d.con_foto ? <FotoDeRegistro registro={d.deseado} campo="foto" alt="" version={d.version} puedeReintentar={false} proporcion="4 / 3" /> : <span aria-hidden="true">{d.cosa}</span>}</div>
                  <span className={d.con_foto ? undefined : "oculto-a-la-vista"}>{d.cosa}</span>
                </li>
              ))}
            </ul>
            <Filas filas={[ahorro && Number(ahorro.ahorrado) > 0 && Number(ahorro.falta) > 0 ? ["Falta ahorrar", dinero(ahorro.falta, r.moneda_principal)] : null]} />
          </>
        );
      }}
    </Lee>
  );
}

// Impuestos ---------------------------------------------------------------------------------------------------------

interface ResImpuestos {
  ejercicio: number;
  ingresos: { gravado: string };
  estimado: { faltan: { que: string }[]; saldo: { impuesto: string; retenido: string; pagos: string; neto: string; sentido: "a_cargo" | "a_favor" | "sin_saldo" } | null };
  deducciones: { registradas: number; aplicado: string };
}
const SENTIDO = { a_cargo: "Saldo a cargo (estimado)", a_favor: "Saldo a favor (estimado)", sin_saldo: "Sin saldo (estimado)" };

/** El saldo estimado de un área de Impuestos dentro de la tarjeta de Finanzas: si la lectura falla o tarda, queda el enlace. */
function EstimadoEnFila({ area }: { area: Area }) {
  const lectura = useAccion<ResImpuestos>("impuestos.resumen_impuestos", { area: area.area, campos: ["estimado"] });
  const saldo = lectura.datos?.estimado.saldo;
  return (
    <Link className="vz-enlace" href={`/a/${area.area}`}>
      {saldo ? <>{SENTIDO[saldo.sentido]} {dinero(String(Math.abs(Number(saldo.neto))), "MXN")}</> : lectura.datos ? "Todavía sin estimado" : "Ver Impuestos"}
    </Link>
  );
}

function DeImpuestos({ area }: { area: Area }) {
  const lectura = useAccion<ResImpuestos>("impuestos.resumen_impuestos", { area: area.area, campos: ["estimado", "deducciones", "ingresos"] });
  return (
    <Lee lectura={lectura} area={area}>
      {({ estimado: e, deducciones, ingresos, ejercicio }) =>
        e.saldo ? (
          <>
            <p className="vz-etiqueta">{SENTIDO[e.saldo.sentido]}</p>
            <p className="vz-principal vz-cifra">{dinero(String(Math.abs(Number(e.saldo.neto))), "MXN")}</p>
            <Filas
              filas={[
                [`Impuesto de ${ejercicio} (estimado)`, dinero(e.saldo.impuesto, "MXN")],
                Number(e.saldo.retenido) > 0 ? ["Ya te retuvieron", dinero(e.saldo.retenido, "MXN")] : null,
                Number(e.saldo.pagos) > 0 ? ["Ya pagaste", dinero(e.saldo.pagos, "MXN")] : null,
                Number(ingresos.gravado) > 0 ? ["Ingresos que pagan impuesto", dinero(ingresos.gravado, "MXN")] : null,
                Number(deducciones.aplicado) > 0 ? ["Deducciones aplicadas", dinero(deducciones.aplicado, "MXN")] : null,
              ]}
            />
          </>
        ) : (
          <>
            <p className="vz-etiqueta">Estimado</p>
            <p className="vz-principal">Todavía sin estimado</p>
            <Filas filas={[e.faltan[0] ? ["Falta", `${e.faltan[0].que}${e.faltan.length > 1 ? ` y ${plural(e.faltan.length - 1, "dato más", "datos más")}` : ""}`] : null, deducciones.registradas > 0 ? ["Deducciones", plural(deducciones.registradas, "registrada", "registradas")] : null]} />
          </>
        )
      }
    </Lee>
  );
}

// Casa --------------------------------------------------------------------------------------------------------------

interface ResCasa {
  yo: { persona: string };
  para_empezar: string[];
  te_toca: { tarea: string; cuarto?: string | null }[];
  super: { pendientes: unknown[] };
  vence: { concepto: string; dias: number }[];
  saldos: { moneda_principal: string; por_moneda: Record<string, { pagos: { de: string; a: string; de_nombre: string; a_nombre: string; monto: string }[] }> };
}

function DeCasa({ area }: { area: Area }) {
  const lectura = useAccion<ResCasa>("casa.resumen_casa", { area: area.area, campos: ["te_toca", "super", "vence", "saldos", "para_empezar"] });
  return (
    <Lee lectura={lectura} area={area}>
      {(r) => {
        const pago = (r.saldos.por_moneda[r.saldos.moneda_principal]?.pagos ?? []).find((p) => p.de === r.yo.persona || p.a === r.yo.persona);
        const sigue = r.vence[0];
        const toca = r.te_toca[0];
        const pendientes = r.super.pendientes.length;
        const cuartosPendientes = [...new Set(r.te_toca.map((t) => t.cuarto).filter((c): c is string => Boolean(c)))];
        if (!toca && !pendientes && !sigue && !pago) return <PrimerPaso area={area} texto={r.para_empezar[0] ?? PRIMER_PASO.casa!} />;
        return (
          <>
          {cuartosPendientes.length > 0 && (
            <div className="vz-casita">
              <svg viewBox="0 0 120 60" aria-hidden="true" focusable="false">
                <path d="M6 24 L60 4 L114 24 Z" className="techo" />
                {cuartosPendientes.slice(0, 4).map((_, i, todos) => (
                  <rect key={i} x={10 + i * (100 / todos.length)} y="26" width={100 / todos.length - 4} height="28" rx="3" className="cuarto" />
                ))}
              </svg>
              <span className="gris">Pendiente en {cuartosPendientes.join(", ")}</span>
            </div>
          )}
          <Filas
            filas={[
              toca ? ["Te toca", `${toca.tarea}${r.te_toca.length > 1 ? ` y ${r.te_toca.length - 1} más` : ""}`] : null,
              pendientes > 0 ? ["Súper pendiente", String(pendientes)] : null,
              sigue ? [sigue.dias < 0 ? "Venció" : "Vence", `${sigue.concepto}, ${dentroDe(sigue.dias)}`] : null,
              pago ? ["Cuentas", <>{pago.de === r.yo.persona ? `Le debes a ${pago.a_nombre}` : `${pago.de_nombre} te debe`} {dinero(pago.monto, r.saldos.moneda_principal)}</>] : null,
            ]}
          />
          </>
        );
      }}
    </Lee>
  );
}

// Auto ----------------------------------------------------------------------------------------------------------------------

// el dibujo del auto se baja aparte: el Inicio solo lleva su texto
const MiniAuto = lazy(() => import("../auto/MiniAuto.tsx"));
interface ResAuto {
  moneda_principal: string;
  autos: FilaDeAuto[];
  lo_que_sigue: PorHacer[];
  mes_total: { moneda: string; costo: string }[];
}

function DeAuto({ area }: { area: Area }) {
  const lectura = useAccion<ResAuto>("auto.resumen_auto", { area: area.area, campos: ["autos", "lo_que_sigue", "mes_total"] });
  return (
    <Lee lectura={lectura} area={area}>
      {(r) => {
        const a = r.autos[0];
        if (!a) return <PrimerPaso area={area} texto={PRIMER_PASO.auto!} boton="Añadir auto" />;
        const total = r.mes_total.find((t) => t.moneda === r.moneda_principal);
        const sigue = r.lo_que_sigue[0];
        const cuando = sigue ? (sigue.dias !== null && (sigue.tipo === "tramite" || sigue.por === "fecha" || !sigue.estimada) ? dentroDe(sigue.dias) : sigue.faltan_km !== null ? (sigue.faltan_km <= 0 ? "ya toca" : `faltan ${sigue.faltan_km.toLocaleString("es-MX")} km`) : "sin fecha") : "";
        return (
          <>
            <div className="auto-vz">
              <Suspense fallback={<div className="auto-mini-hueco" />}>
                <MiniAuto auto={a} />
              </Suspense>
              <div>
                <p className="vz-principal">{r.autos.length > 1 ? `${a.nombre} y ${r.autos.length - 1} más` : a.nombre}</p>
                <p className="gris">{a.motor}</p>
              </div>
            </div>
            <Filas filas={[total ? ["Este mes", dinero(total.costo, total.moneda)] : null, sigue ? ["Sigue", `${sigue.texto}${r.autos.length > 1 ? `, ${sigue.auto_nombre}` : ""}: ${cuando}`] : null]} />
          </>
        );
      }}
    </Lee>
  );
}

// Viajes ----------------------------------------------------------------------------------------------------------------------

const MiniPase = lazy(() => import("../viajes/MiniPase.tsx"));
interface ResViajes {
  hoy: string;
  proximo: string | null;
  viajes: FilaDeViaje[];
}

/** El viaje que sigue como pase en pequeño y lo primero que falta; un área de la plantilla de antes (responde «invalido») sigue con la genérica. */
function DeViajes({ area }: { area: Area }) {
  const lectura = useAccion<ResViajes>("viajes.resumen_viajes", { area: area.area });
  return (
    <Lee lectura={lectura} area={area}>
      {(r) => {
        const v = r.viajes.find((x) => x.id === r.proximo);
        if (r.viajes.length === 0) return <PrimerPaso area={area} texto={PRIMER_PASO.viajes!} boton="Añadir viaje" />;
        if (!v) return <p className="vz-principal vz-largo">{r.viajes.length === 1 ? "Tu viaje no tiene fechas por delante." : `Tus ${r.viajes.length} viajes no tienen fechas por delante.`}</p>;
        return (
          <>
            <Suspense fallback={<div className="vj-vz-hueco" />}>
              <MiniPase v={v} hoy={r.hoy} areaId={area.area} />
            </Suspense>
            <p className="vj-vz-falta"><span>Falta</span>{v.falta[0] ? v.falta[0].texto : "Nada de lo que Nodo sabe de este viaje."}</p>
          </>
        );
      }}
    </Lee>
  );
}

// Mascotas ------------------------------------------------------------------------------------------------------------------

const MiniMascota = lazy(() => import("../mascotas/MiniMascota.tsx"));
interface ResMascotas {
  mascotas: FilaDeMascota[];
  archivadas: FilaDeMascota[];
  lo_que_toca: { id: string; texto: string; mascota_nombre: string; cuando: string; dias: number }[];
}

function DeMascotas({ area }: { area: Area }) {
  const lectura = useAccion<ResMascotas>("mascotas.resumen_mascotas", { area: area.area });
  return (
    <Lee lectura={lectura} area={area}>
      {(r) => {
        const m = r.mascotas[0];
        if (!m) return <PrimerPaso area={area} texto={PRIMER_PASO.mascotas!} boton="Añadir mascota" />;
        const toca = r.lo_que_toca[0];
        return (
          <>
            <div className="m-vz">
              <Suspense fallback={<div className="m-mini m-mini-hueco" />}>
                <MiniMascota mascota={m} />
              </Suspense>
              <div>
                <p className="vz-principal">{r.mascotas.length > 1 ? `${m.nombre} y ${r.mascotas.length - 1} más` : m.nombre}</p>
                <p className="gris">{subtitulo(m)}</p>
              </div>
            </div>
            <Filas filas={[toca ? ["Toca", `${toca.texto}, ${toca.mascota_nombre}: ${toca.cuando}`] : null, m.alimento ? ["Alimento", `${m.alimento.quedan} ${m.alimento.quedan === 1 ? "día" : "días"} de ${m.nombre}`] : null]} />
          </>
        );
      }}
    </Lee>
  );
}

// Estudio -------------------------------------------------------------------------------------------------------------

interface ResEstudio {
  libros: { id: string; titulo: string; porcentaje: number; estado: string; color: string; leidas: number; paginas: number; ritmo: { frase: string | null } | null }[];
  materias: { id: string; materia: string; avance: number | null }[];
  entregas: { entrega: string; cuando: string; dias: number }[];
  estudio: { semana_min: number; semana_texto: string };
}

function DeEstudio({ area }: { area: Area }) {
  const lectura = useAccion<ResEstudio>("estudio.resumen_estudio", { area: area.area });
  return (
    <Lee lectura={lectura} area={area}>
      {(r) => {
        const leyendo = r.libros.find((l) => l.estado === "Leyendo");
        if (!leyendo && r.materias.length === 0 && r.libros.length === 0) return <PrimerPaso area={area} texto={PRIMER_PASO.estudio!} boton="Añadir libro" />;
        const sigue = r.entregas[0];
        return (
          <>
            {leyendo && (
              <>
                <p className="vz-principal">{leyendo.titulo}</p>
                <p className="gris">{leyendo.porcentaje}% leído · {leyendo.leidas} de {leyendo.paginas} páginas</p>
              </>
            )}
            <Filas filas={[leyendo?.ritmo?.frase ? ["Ritmo", leyendo.ritmo.frase] : null, sigue ? ["Viene", `${sigue.entrega}: ${sigue.cuando}`] : null, r.estudio.semana_min > 0 ? ["Estudio", `${r.estudio.semana_texto} esta semana`] : null, !leyendo ? ["Libros", `${r.libros.length}`] : null]} />
          </>
        );
      }}
    </Lee>
  );
}

// Ver y jugar ---------------------------------------------------------------------------------------------------------

interface ResVer {
  frase: string;
  titulos: unknown[];
  seguir_viendo: { id: string; nombre: string; tipo: string; plataforma: string | null; avance: string | null; hace: string | null }[];
  mes: { vistos: number; jugados: number };
}

function DeVer({ area }: { area: Area }) {
  const lectura = useAccion<ResVer>("ver.resumen_ver", { area: area.area });
  return (
    <Lee lectura={lectura} area={area}>
      {(r) => {
        if (r.titulos.length === 0) return <PrimerPaso area={area} texto={PRIMER_PASO.ver!} boton="Añadir título" />;
        const sigue = r.seguir_viendo[0];
        return (
          <>
            <p className="vz-principal">{sigue ? sigue.nombre : r.frase}</p>
            {sigue && <p className="gris">{[sigue.plataforma, sigue.avance, sigue.hace ? `último ${sigue.hace}` : null].filter(Boolean).join(" · ")}</p>}
            <Filas filas={[r.seguir_viendo.length > 1 ? ["Sigues con", `${r.seguir_viendo.length} títulos`] : null, r.mes.vistos + r.mes.jugados > 0 ? ["Este mes", `${Math.round(((r.mes.vistos + r.mes.jugados) / 60) * 10) / 10} horas`] : null]} />
          </>
        );
      }}
    </Lee>
  );
}

// Cualquier otra área, y las de un módulo que todavía no lo son --------------------------------------------------------

interface Vista {
  definicion: DashboardDef;
  datos: Record<string, BlockData>;
}
type Bloques = Vista["definicion"]["bloques"];

const GRAFICAS = ["composicion", "linea", "barras", "comparacion", "mapa", "progreso"];
/** Un bloque sin nada que mostrar (un reparto sin partes, una serie sin puntos) no merece un lugar en el Inicio. */
function conAlgo(d: BlockData | undefined): boolean {
  if (d?.estado !== "ok") return false;
  switch (d.tipo) {
    case "cifra": return d.valor !== null;
    case "composicion": return d.partes.length > 0;
    case "barras": return d.barras.length > 0;
    case "linea": return d.puntos.length > 0;
    case "comparacion": return [...d.actual, ...d.anterior].some(Boolean);
    case "mapa": return d.valores.some(Boolean);
    case "progreso": return d.meta > 0;
    default: return true;
  }
}

/** Lo de hoy del primer tablero del área: su cifra principal y una gráfica, tal como se ven allí. */
function useDelTablero(area: Area) {
  const tableros = useAccion<{ tableros: { tablero: string }[] }>("nucleo.listar_tableros", { area: area.area });
  const primero = tableros.datos?.tableros[0]?.tablero;
  const vista = useAccion<Vista>(primero ? (["finanzas", "trabajo", "proyectos", "deseados", "impuestos", "auto"].includes(area.modulo) ? `${area.modulo}.ver_tablero_${area.modulo}` : esSalud(area) ? "salud.ver_tablero_salud" : "nucleo.ver_tablero") : null, { tablero: primero });
  let escogidos: Bloques = [];
  if (vista.datos) {
    const { bloques } = vista.datos.definicion;
    const bien = (id: string) => conAlgo(vista.datos!.datos[id]);
    const principal = bloques.find((b) => b.opciones.foco && bien(b.id)) ?? bloques.find((b) => ["cifra", ...GRAFICAS].includes(b.tipo) && bien(b.id));
    const grafica = bloques.find((b) => b !== principal && GRAFICAS.includes(b.tipo) && bien(b.id));
    escogidos = [principal, grafica].filter((b): b is Bloques[number] => Boolean(b));
  }
  return { escogidos, vista, tableros, listo: Boolean(tableros.datos) && (!primero || Boolean(vista.datos)) };
}
type DelTablero = ReturnType<typeof useDelTablero>;

function Bloquecitos({ g, bloques }: { g: DelTablero; bloques: Bloques }) {
  return (
    <Registros recargar={g.vista.recargar} escribe={false}>
      {bloques.map((b, i) => (
        <Bloque key={b.id} def={{ ...b, ancho: 12 }} datos={g.vista.datos!.datos[b.id]!} indice={i} ordenMovil={i} selector="ninguno" tablero={{ defs: g.vista.datos!.definicion.bloques, datos: g.vista.datos!.datos }} />
      ))}
    </Registros>
  );
}

/** Sin nada en el tablero: la última nota del área y, si no hay, cuántos registros tiene su primera colección. */
function Respaldo({ area }: { area: Area }) {
  const notas = useAccion<{ areas: { notas: { texto: string | null }[] }[] }>("nucleo.leer_notas", { area: area.area });
  const ultima = notas.datos?.areas[0]?.notas.find((n) => n.texto)?.texto;
  const propia = area.colecciones.find((c) => c.clave !== "notas");
  const registros = useAccion<{ registros: unknown[]; siguiente: string | null }>(notas.datos && !ultima && propia ? "nucleo.leer_registros" : null, { coleccion: propia?.coleccion, limite: 100, campos: [] });
  const lectura = ultima || !propia ? notas : registros;
  return (
    <Hoja error={lectura.error} espera={lectura.espera} cargando={!lectura.datos} recargar={lectura.recargar}>
      {ultima ? (
        <>
          <p className="vz-etiqueta">Última nota</p>
          <p className="vz-nota">{ultima}</p>
        </>
      ) : registros.datos && registros.datos.registros.length > 0 ? (
        <>
          <p className="vz-etiqueta">{propia!.nombre}</p>
          <p className="vz-principal">{registros.datos.siguiente ? "Más de 100 registros" : plural(registros.datos.registros.length, "registro", "registros")}</p>
        </>
      ) : (
        <PrimerPaso area={area} texto={PRIMER_PASO[area.modulo] ?? PASO_GENERICO} />
      )}
    </Hoja>
  );
}

function Generica({ area }: { area: Area }) {
  const g = useDelTablero(area);
  if (g.escogidos.length > 0) return <Bloquecitos g={g} bloques={g.escogidos} />;
  if (g.listo && !g.tableros.error && !g.vista.error) return <Respaldo area={area} />;
  const { error, recargar } = g.tableros.error ? g.tableros : g.vista;
  return <Hoja error={error} cargando recargar={recargar}>{null}</Hoja>;
}

/** Finanzas conserva, junto a su resumen, una gráfica de su primer tablero; con una sola cuenta nueva y sin movimientos no hay nada que graficar. */
function ConGrafica({ area }: { area: Area }) {
  const contenidas = impuestosDe(useAreas().areas, area);
  const impuestos = contenidas.map((i): Fila => [contenidas.length > 1 ? i.nombre : "Impuestos", <EstimadoEnFila key={i.area} area={i} />]);
  const lectura = useAccion<ResFinanzas>("finanzas.resumen", { area: area.area, campos: ["cuentas", "por_moneda", "vence"] });
  const g = useDelTablero(area);
  const grafica = g.escogidos.filter((b) => {
    const d = g.vista.datos?.datos[b.id];
    return GRAFICAS.includes(b.tipo) && !(d?.estado === "ok" && d.tipo === "linea" && d.puntos.length < 2);
  }).slice(0, 1);
  const conGrafica = (lectura.datos?.cuentas.length ?? 0) > 0 && grafica.length > 0;
  return (
    <>
      <DeFinanzas area={area} lectura={lectura} conGrafica={conGrafica} impuestos={impuestos} />
      {conGrafica && <Bloquecitos g={g} bloques={grafica} />}
    </>
  );
}

const PIEZAS: Record<string, (p: { area: Area }) => ReactNode> = {
  recetario: DeRecetario,
  trabajo: DeTrabajo,
  finanzas: ConGrafica,
  proyectos: DeProyectos,
  deseados: DeDeseados,
  impuestos: DeImpuestos,
  casa: DeCasa,
  auto: DeAuto,
  viajes: DeViajes,
  mascotas: DeMascotas,
  estudio: DeEstudio,
  ver: DeVer,
};

/** La tarjeta de un área en el Inicio: el título la lleva al área y cada módulo pone lo suyo debajo. */
export function Vistazo({ area }: { area: Area }) {
  useOculto();
  const [, ir] = useLocation();
  const Pieza = area.modulo === "salud" && esSalud(area) ? DeSalud : (PIEZAS[area.modulo] ?? Generica);
  return (
    <section
      className="vistazo"
      data-area={acentoDe(area.modulo)}
      aria-label={`${area.nombre}, de un vistazo`}
      // el enlace cubre la losa: el gesto se repite al pasar el ratón por ella; tocarla la abre y el objeto viaja a la cabecera
      onPointerEnter={(e) => e.pointerType === "mouse" && repetir(e.currentTarget.querySelector<SVGSVGElement>(".obj-grande"))}
    >
      <header>
        <h2>
          <Link className="vistazo-enlace" href={`/a/${area.area}`} onClick={(e) => abrirLosa(e, ir, `/a/${area.area}`)}>
            {area.nombre}
          </Link>
        </h2>
        {!area.personal && <span className="gris">{area.espacio}</span>}
        <Objeto que={objetoDeModulo(area.modulo)} tamano="grande" />
      </header>
      <div className="vistazo-hojas">
        <Pieza area={area} />
      </div>
    </section>
  );
}
