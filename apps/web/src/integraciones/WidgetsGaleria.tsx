import { type CSSProperties, type FormEvent, type ReactNode, useEffect, useRef, useState } from "react";
import { type Area, acentoDe, useAreas } from "../marco/areas.tsx";
import { ErrorDeAccion, accion } from "../lib/api.ts";
import { Dialogo } from "../ui/Dialogo.tsx";
import { Selector } from "../ui/Campo.tsx";
import { type Dib, dibAuto, dibCanasta, dibPastillas, dibPlatillo, dibTira, diasPara, diasTexto, encajar, estadoPuedes, horaCorta, limpiarEvento, lineasDeBloqueo, plural, recorta } from "@nodo/ui/widgets-dibujos";
import "./widgets-galeria.css";

// La galería de los ocho widgets del iPhone, con la vista previa hecha con los datos de la persona: el servidor da el mismo JSON que dará
// el enlace (`/api/widgets-nodo/vista`) y aquí se dibuja con la misma forma que el guion de Scriptable.

export type Clase = "puedes" | "dia" | "toma" | "pagos" | "super" | "comida" | "auto" | "segun_hora";
export type Tam = "small" | "medium" | "large" | "bloqueo";

export interface WidgetNodo {
  clase: Clase;
  nombre: string;
  estado: "ok" | "vacio" | "sin_acceso" | "error";
  actualizado: string;
  oculto: { importes: boolean; medicinas: boolean };
  mensaje: { titulo: string; detalle: string } | null;
  foto: boolean;
  datos: any;
}

export const SIETE: { clase: Clase; nombre: string; pregunta: string; modulo: string | null; area: string; importes: boolean; medicinas: boolean }[] = [
  { clase: "puedes", nombre: "Puedes gastar", pregunta: "Cuánto cabe hoy sin quedarte corto antes de tu pago", modulo: "finanzas", area: "finanzas", importes: true, medicinas: false },
  { clase: "dia", nombre: "Tu día", pregunta: "Lo que sigue en tu día y lo que falta por hacer", modulo: null, area: "trabajo", importes: true, medicinas: true },
  { clase: "toma", nombre: "Sigue tu toma", pregunta: "Qué toca, a qué hora y cuáles ya tomaste", modulo: "salud", area: "salud", importes: false, medicinas: true },
  { clase: "pagos", nombre: "Próximos pagos", pregunta: "Qué se cobra, cuándo y cuánto suma", modulo: "finanzas", area: "finanzas", importes: true, medicinas: false },
  { clase: "super", nombre: "Súper", pregunta: "Lo que falta comprar, para verlo en la tienda", modulo: "casa", area: "casa", importes: false, medicinas: false },
  { clase: "comida", nombre: "Hoy comes", pregunta: "Qué se come hoy y qué sigue", modulo: "casa", area: "recetario", importes: false, medicinas: false },
  { clase: "auto", nombre: "Tu auto", pregunta: "El trámite o servicio que sigue", modulo: "auto", area: "auto", importes: false, medicinas: false },
  { clase: "segun_hora", nombre: "Según la hora", pregunta: "Cambia solo: medicina en la mañana, comida a mediodía, súper en la tarde y tu día en la noche", modulo: null, area: "trabajo", importes: true, medicinas: true },
];
const TAMANOS: [Tam, string][] = [["small", "Chico"], ["medium", "Mediano"], ["large", "Grande"], ["bloqueo", "Bloqueo"]];
const cuando = (iso: string) => new Date(iso).toLocaleTimeString("es-MX", { hour: "numeric", minute: "2-digit" });

/** Lo que daría el enlace, para este área y con estas casillas; null mientras llega. */
export function useVista(clase: Clase, area: string | null, pantalla: "inicio" | "bloqueo", importes: boolean, medicinas: boolean) {
  const [estado, setEstado] = useState<{ v: WidgetNodo | null; error: boolean; cargando: boolean }>({ v: null, error: false, cargando: true });
  useEffect(() => {
    if (clase !== "dia" && clase !== "segun_hora" && !area) {
      setEstado({ v: null, error: false, cargando: false });
      return;
    }
    let vigente = true;
    setEstado((s) => ({ ...s, cargando: true }));
    const q = new URLSearchParams({ clase, ...(area ? { area } : {}), p: pantalla, importes: importes ? "1" : "0", medicinas: medicinas ? "1" : "0" });
    fetch(`/api/widgets-nodo/vista?${q}`, { credentials: "same-origin" })
      .then((r) => (r.ok ? (r.json() as Promise<WidgetNodo>) : Promise.reject(new Error(String(r.status)))))
      .then((v) => vigente && setEstado({ v, error: false, cargando: false }))
      .catch(() => vigente && setEstado({ v: null, error: true, cargando: false }));
    return () => {
      vigente = false;
    };
  }, [clase, area, pantalla, importes, medicinas]);
  return estado;
}

// ---- los dibujos (los mismos del guion: salen de @nodo/ui/widgets-dibujos) ----------------------------------------------------------

const H = "#";
const CLARO_Y_OSCURO: Record<string, string> = { blanco: `${H}fff`, negro: `${H}000` };
const areaDe = (c: string | null) => (c && c.includes(":") ? c.slice(2) : undefined);
/** De un nombre de color de los dibujos a un valor CSS: un token, el tono de un área (con su `data-area`) o el de la persona */
const colorCss = (c: string | null) => (!c ? "none" : (CLARO_Y_OSCURO[c] ?? (c[0] === "#" ? c : c.includes(":") ? `var(--${c[0] === "a" ? "acento" : "suave"})` : `var(--${c})`)));

/** Pinta un dibujo en ancho × alto px, centrado y a escala, igual que el guion con DrawContext */
function Dibujo({ dib, ancho, alto, fondo = false, className = "" }: { dib: Dib; ancho: number; alto: number; fondo?: boolean; className?: string }) {
  const k = Math.min(ancho / dib.w, alto / dib.h), ox = (ancho - dib.w * k) / 2, oy = (alto - dib.h * k) / 2;
  return (
    <svg className={`wg-dib ${className}`} width={ancho} height={alto} viewBox={`0 0 ${ancho} ${alto}`} aria-hidden="true" focusable="false">
      {fondo && <rect width={ancho} height={alto} rx="10" style={{ fill: "var(--suave)" }} />}
      {dib.ops.map((o, i) => {
        const pts = o.p.map(([x, y]) => `${(ox + x * k).toFixed(1)},${(oy + y * k).toFixed(1)}`).join(" ");
        const Forma = o.c === false ? "polyline" : "polygon";
        return <Forma key={i} points={pts} data-area={areaDe(o.f) ?? areaDe(o.s)} style={{ fill: colorCss(o.f), stroke: colorCss(o.s), strokeWidth: o.s ? Math.max(1.2, o.lw * k) : 0, fillOpacity: o.a, strokeOpacity: o.f ? 1 : o.a, strokeLinejoin: "round", strokeLinecap: "round" }} />;
      })}
    </svg>
  );
}

/** Texto que nunca se parte a media palabra: baja de tamaño o recorta con «…» (lo mismo que hace el guion) */
function Fit({ t, ancho, tam, peso = "r", lineas = 1, minimo, className = "" }: { t: string; ancho: number; tam: number; peso?: "r" | "m" | "s" | "b"; lineas?: number; minimo?: number; className?: string }) {
  const e = encajar(t, ancho, tam, lineas, peso === "b", minimo);
  return (
    <span className={`wg-fit p-${peso} ${className}`} style={{ fontSize: e.tam, maxWidth: ancho }}>
      {e.t}
    </span>
  );
}

function Puntos({ hechas, total }: { hechas: number; total: number }) {
  const n = Math.min(total, 8);
  return (
    <svg className="wg-puntos" viewBox={`0 0 ${n * 12} 10`} aria-hidden="true">
      {Array.from({ length: n }, (_, i) => (
        <circle key={i} cx={i * 12 + 5} cy="5" r="4" className={i < hechas ? "wg-s-lleno" : "wg-s-vacio"} />
      ))}
    </svg>
  );
}
function Arco({ eventos }: { eventos: { hora: string }[] }) {
  const f = (h: string) => Math.min(1, Math.max(0, (Number(h.slice(0, 2)) * 60 + Number(h.slice(3)) - 360) / 1080));
  const ahora = new Date();
  const fa = Math.min(1, Math.max(0, (ahora.getHours() * 60 + ahora.getMinutes() - 360) / 1080));
  const pt = (x: number): [number, number] => [125 - 117 * Math.cos(Math.PI * x), 46 - 38 * Math.sin(Math.PI * x)];
  const [ax, ay] = pt(fa);
  return (
    <svg className="wg-arco" viewBox="0 0 250 52" aria-hidden="true">
      <path d={`M${pt(0).join(" ")}A117 38 0 0 1 ${pt(1).join(" ")}`} className="wg-s-trazo" />
      {eventos.map((e, i) => {
        const [x, y] = pt(f(e.hora));
        return <circle key={i} cx={x} cy={y} r="4" className="wg-s-punto" />;
      })}
      <circle cx={ax} cy={ay} r="6" className="wg-s-ahora" />
    </svg>
  );
}

// ---- cada widget en cada tamaño -------------------------------------------------------------------------------------------------------
// Las medidas (ancho útil de 134, 314 y 314 puntos) y los textos son los del guion de Scriptable.

const AN = { small: 134, medium: 314, large: 314 };
const hoyIso = () => {
  const h = new Date();
  return `${h.getFullYear()}-${String(h.getMonth() + 1).padStart(2, "0")}-${String(h.getDate()).padStart(2, "0")}`;
};

function Contenido({ v, tam, foto }: { v: WidgetNodo; tam: "small" | "medium" | "large"; foto: string | null }) {
  const d = v.datos;
  const otc = v.oculto.importes;
  const ancho = AN[tam];
  switch (v.clase) {
    case "puedes": {
      const estado = estadoPuedes(d), sin = estado === "No alcanza";
      const grande = otc || sin ? estado : (d.por_dia ?? "—");
      const chico = otc ? `${plural(d.dias_al_pago, "día", "días")} para tu pago` : sin ? `hasta el ${d.hasta_texto}` : "hoy";
      const pie = otc ? `Cobras el ${d.hasta_texto}` : sin ? `${plural(d.dias_al_pago, "día", "días")} para tu pago` : `${d.total} hasta el ${d.hasta_texto}`;
      if (tam === "small")
        return (
          <>
            <p className="wg-rotulo">{v.nombre}</p>
            <Fit t={grande} ancho={ancho} tam={34} peso="b" minimo={0.55} className="wg-gr" />
            <Fit t={chico} ancho={ancho} tam={13} />
            <Dibujo dib={dibTira(d.forma, ancho, 36)} ancho={ancho} alto={36} className="wg-abajo" />
            <Fit t={pie} ancho={ancho} tam={11} />
          </>
        );
      const wt = Math.round(ancho * 0.42), ht = 86;
      return (
        <>
          <p className="wg-rotulo acento">{v.nombre}</p>
          <div className="wg-par wg-centro">
            <div>
              <Fit t={grande} ancho={ancho * 0.52} tam={38} peso="b" className="wg-gr" />
              <Fit t={chico} ancho={ancho * 0.52} tam={13} className="gris" />
              <Fit t={pie} ancho={ancho * 0.52} tam={11} lineas={2} className="gris wg-sube" />
            </div>
            <Dibujo dib={dibTira(d.forma, wt, ht)} ancho={wt} alto={ht} />
          </div>
        </>
      );
    }
    case "dia": {
      const porHacer = d.por_hacer ? `${d.por_hacer} por hacer` : "Nada por hacer";
      const e0 = d.eventos[0];
      if (tam === "small")
        return (
          <>
            <p className="wg-rotulo acento">{d.semana}</p>
            <p className="wg-grande wg-num">{d.dia}</p>
            {e0 && (
              <div className="wg-abajo">
                <Fit t={horaCorta(e0.hora)} ancho={ancho} tam={12} peso="m" className="acento" />
                <Fit t={limpiarEvento(e0.texto, e0.hora)} ancho={ancho} tam={13} peso="s" lineas={2} />
              </div>
            )}
            <p className={`wg-chico gris ${e0 ? "" : "wg-abajo"}`}>{porHacer}</p>
          </>
        );
      const n = tam === "large" ? 5 : 4, lado = ancho - 92 - 12;
      const filas = [
        ...d.eventos.slice(0, n).map((e: any) => ({ h: horaCorta(e.hora), t: limpiarEvento(e.texto, e.hora), s: tam === "large" ? (e.detalle as string | undefined) : "" })),
        ...d.pendientes.slice(0, Math.max(0, tam === "large" ? 0 : n - d.eventos.length)).map((p: any) => ({ h: "○", t: p.texto as string, s: "" })),
      ];
      return (
        <>
          <div className="wg-dia-fila">
            <div className="wg-dia-izq">
              <p className="wg-rotulo acento">{d.semana}</p>
              <p className="wg-grande wg-num">{d.dia}</p>
              <p className="wg-chico gris">{tam === "large" ? d.mes : ""}</p>
              <p className="wg-chico gris wg-abajo">{porHacer}</p>
            </div>
            <div className="wg-dia-der">
              {!filas.length && <p className="gris wg-nada">Nada con hora hoy</p>}
              {filas.map((r, i) => (
                <div key={i} className="wg-fila">
                  <span className="gris wg-hora">{r.h}</span>
                  <span>
                    <Fit t={r.t} ancho={lado - 48} tam={13.5} peso="s" />
                    {r.s && <Fit t={r.s} ancho={lado - 48} tam={11} className="gris" />}
                  </span>
                </div>
              ))}
            </div>
          </div>
          {tam === "large" && (
            <>
              {d.eventos.length > 0 && <Arco eventos={d.eventos} />}
              <div className="wg-pend">
                {d.pendientes.slice(0, 5).map((p: any, i: number) => (
                  <p key={i} className="wg-fila">
                    <span className="gris">○</span>
                    <Fit t={p.texto} ancho={ancho - 24} tam={13} />
                  </p>
                ))}
              </div>
            </>
          )}
        </>
      );
    }
    case "toma": {
      const horas: string[] = [...new Set<string>(d.tomas.map((t: any) => t.hora))];
      const porHora = (h: string) => d.tomas.filter((t: any) => t.hora === h);
      const nombre = (ts: any[]) => (ts[0].nombre ? (ts.length > 1 ? `${ts[0].nombre} y ${ts.length - 1} más` : ts[0].nombre) : plural(ts.reduce((a: number, t: any) => a + t.piezas, 0), "pieza", "piezas"));
      if (tam === "small")
        return (
          <>
            <p className="wg-rotulo acento">{v.nombre}</p>
            {d.listo ? (
              <div className="wg-abajo">
                <Fit t="Listo por hoy" ancho={ancho} tam={20} peso="b" lineas={2} />
                <p className="wg-chico">{`${d.hechas} de ${d.horas} tomas`}</p>
              </div>
            ) : (
              <>
                <p className="wg-grande wg-hora-g wg-abajo">{d.siguiente.hora}</p>
                <Fit t={d.siguiente.tarde ? `Ya toca · ${nombre(porHora(d.siguiente.hora))}` : nombre(porHora(d.siguiente.hora))} ancho={ancho} tam={12} lineas={2} />
                <div className="wg-par wg-centro">
                  <Dibujo dib={dibPastillas(porHora(d.siguiente.hora), 72, 34)} ancho={72} alto={34} />
                  <Puntos hechas={d.hechas} total={d.horas} />
                </div>
              </>
            )}
          </>
        );
      const celda = (ancho - 12) / 3;
      return (
        <>
          <div className="wg-par wg-cab">
            <p className="wg-rotulo acento">Medicinas</p>
            <p className="wg-chico gris">{`${d.hechas} de ${d.horas} tomas`}</p>
          </div>
          <div className="wg-slots">
            {horas.slice(0, 3).map((h) => {
              const ts = porHora(h);
              const hecha = ts.every((t: any) => t.estado !== "pendiente");
              return (
                <div key={h} className={`wg-slot${hecha ? " wg-hecha" : ""}`}>
                  <b>{h}</b>
                  <Dibujo dib={dibPastillas(ts, celda - 14, 44)} ancho={celda - 14} alto={44} />
                  <Fit t={hecha ? "Listas" : nombre(ts)} ancho={celda - 12} tam={11} />
                </div>
              );
            })}
          </div>
        </>
      );
    }
    case "pagos": {
      const hoy = hoyIso();
      const cuando = (p: any) => (p.vencido ? "Vencido" : diasTexto(diasPara(p.fecha, hoy)));
      const cola = (p: any) => (otc ? cuando(p) : (p.monto ?? cuando(p)));
      const rojo = (p: any) => (p.vencido ? "rojo" : otc ? "gris" : "");
      if (tam === "small") {
        const p = d.pagos[0];
        return (
          <>
            <p className="wg-rotulo acento">Siguiente pago</p>
            <div className="wg-par wg-centro wg-pegado">
              <div className={`wg-hoja-cal ${p.vencido ? "rojo" : ""}`}>
                <b>{p.dia}</b>
                <span>{p.mes}</span>
              </div>
              <Fit t={p.concepto} ancho={ancho - 64} tam={14} peso="b" lineas={3} />
            </div>
            <Fit t={cola(p)} ancho={ancho} tam={22} peso="b" className={`wg-abajo ${p.vencido ? "rojo" : ""}`} />
            <p className="wg-chico gris">{d.n_semana > 1 ? `${d.n_semana} esta semana` : "Luego nada esta semana"}</p>
          </>
        );
      }
      const ver = d.pagos.slice(0, tam === "large" ? 7 : 3);
      return (
        <>
          <div className="wg-par wg-cab">
            <p className="wg-rotulo acento">{v.nombre}</p>
            <p className="wg-chico gris">{otc ? `${plural(d.n_semana, "pago", "pagos")} esta semana` : d.total_semana ? `${d.total_semana} esta semana` : `${plural(d.n_semana, "pago", "pagos")} esta semana`}</p>
          </div>
          <div className={`wg-lista ${ver.length < 5 ? "wg-fijo" : ""}`}>
            {ver.map((p: any, i: number) => (
              <p key={i} className="wg-fila pago">
                <span className={`wg-dia ${p.vencido ? "rojo" : ""}`}>
                  <b>{p.dia}</b> <small>{p.mes}</small>
                </span>
                <Fit t={p.concepto} ancho={ancho - 54 - 84} tam={14} className="crece" />
                <Fit t={cola(p)} ancho={80} tam={14} peso="m" className={rojo(p)} />
              </p>
            ))}
          </div>
        </>
      );
    }
    case "super": {
      const lista = (tope: number, conCantidad: boolean) => {
        const ver = d.cosas.slice(0, tope);
        return (
          <>
            {ver.map((c: any, i: number) => (
              <p key={i} className="wg-fila">
                <span>○</span>
                <Fit t={c.cosa} ancho={conCantidad ? ancho - 90 : 160} tam={14} className="crece" />
                {conCantidad && c.cantidad && <small>{c.cantidad}</small>}
              </p>
            ))}
            {d.n > ver.length && <p className="wg-chico">{`y ${d.n - ver.length} más`}</p>}
          </>
        );
      };
      if (tam === "small") {
        const nombres = d.cosas.slice(0, 3).map((c: any) => c.cosa).join(", ");
        return (
          <>
            <p className="wg-rotulo">{v.nombre}</p>
            <div className="wg-par">
              <div>
                <p className="wg-grande wg-num wg-n40">{d.n}</p>
                <Fit t="por comprar" ancho={64} tam={11} />
              </div>
              <Dibujo dib={dibCanasta(d.n, d.cosas)} ancho={68} alto={58} />
            </div>
            <Fit t={d.n > 3 ? `${nombres} y ${d.n - 3} más` : nombres} ancho={ancho} tam={11} lineas={2} className="wg-abajo" />
          </>
        );
      }
      if (tam === "medium")
        return (
          <div className="wg-par wg-super-m">
            <div>
              <p className="wg-rotulo">{v.nombre}</p>
              <Dibujo dib={dibCanasta(d.n, d.cosas)} ancho={118} alto={98} />
            </div>
            <div className="wg-lista-m">
              <p className="wg-chico wg-der">
                <b>{`${d.n} por comprar`}</b>
              </p>
              {lista(5, false)}
            </div>
          </div>
        );
      return (
        <>
          <div className="wg-par">
            <div>
              <p className="wg-rotulo">{v.nombre}</p>
              <p className="wg-grande wg-n52">{d.n}</p>
              <p className="wg-chico">por comprar</p>
            </div>
            <Dibujo dib={dibCanasta(d.n, d.cosas)} ancho={150} alto={125} />
          </div>
          <div className="wg-lista-g">{lista(8, true)}</div>
        </>
      );
    }
    case "comida": {
      const titulo = d.hoy?.titulo ?? "Hoy comes";
      const nombre = d.hoy?.nombre ?? "Sin plan para hoy";
      const imagen = (a: number, h: number) => (foto ? <img className="wg-foto" src={foto} alt="" style={{ width: a, height: h }} /> : <Dibujo dib={dibPlatillo(nombre, titulo)} ancho={a} alto={h} fondo />);
      if (tam === "small")
        return (
          <>
            {imagen(ancho, 78)}
            <p className="wg-rotulo acento">{titulo}</p>
            <Fit t={nombre} ancho={ancho} tam={15} peso="b" lineas={2} />
          </>
        );
      if (tam === "large")
        return (
          <>
            {imagen(ancho, 150)}
            <p className="wg-rotulo acento">{titulo}</p>
            <Fit t={nombre} ancho={ancho} tam={22} peso="b" lineas={2} />
            <div className="wg-lista">
              {d.despues.map((x: any, i: number) => (
                <p key={i} className="wg-fila">
                  <span className="gris">{x.dia}</span>
                  <Fit t={x.nombre} ancho={ancho - 40} tam={14} />
                </p>
              ))}
            </div>
          </>
        );
      return (
        <div className="wg-par wg-comida-m">
          {imagen(116, 116)}
          <div>
            <p className="wg-rotulo acento">{titulo}</p>
            <Fit t={nombre} ancho={ancho - 128} tam={20} peso="b" lineas={2} />
            <div className="wg-despues">
              {d.despues.slice(0, 3).map((x: any, i: number) => (
                <p key={i} className="wg-fila">
                  <span className="gris">{x.dia}</span>
                  <Fit t={x.nombre} ancho={ancho - 128 - 36} tam={13} />
                </p>
              ))}
            </div>
          </div>
        </div>
      );
    }
    case "auto": {
      const s = d.siguiente;
      const titulo = s ? (s.dias != null ? `${s.texto} ${diasTexto(s.dias)}` : s.faltan_km != null ? `${s.texto} en ${s.faltan_km} km` : s.texto) : d.nombre;
      const coche = (a: number, h: number) => (foto ? <img className="wg-foto" src={foto} alt="" style={{ width: a, height: h }} /> : <Dibujo dib={dibAuto(d.tipo, d.color)} ancho={a} alto={h} />);
      if (tam === "small")
        return (
          <>
            <Fit t={titulo} ancho={ancho} tam={15} peso="b" lineas={3} />
            <div className="wg-abajo">{coche(ancho, 62)}</div>
          </>
        );
      return (
        <div className="wg-par wg-auto-m">
          <div>
            <Fit t={titulo} ancho={116} tam={19} peso="b" lineas={4} />
            {s && <Fit t={d.nombre} ancho={116} tam={12} />}
          </div>
          <div className="wg-abajo">{coche(ancho - 124, 96)}</div>
        </div>
      );
    }
  }
}

function Bloqueo({ v }: { v: WidgetNodo }) {
  const [titulo, dato, extra, corto] = v.estado === "ok" ? lineasDeBloqueo(v) : [v.nombre, v.mensaje?.titulo ?? (v.estado === "sin_acceso" ? "Sin acceso" : "Sin datos"), "", "—"];
  return (
    <div className="wg-pantalla-bloqueo">
      <p className="wg-en-linea">{recorta(`${titulo}: ${dato}`, 32)}</p>
      <div className="wg-bloqueo-fila">
        <div className="wg-circular" aria-label="Circular">
          <b style={{ fontSize: corto.length > 3 ? 13 : 20 }}>{corto}</b>
        </div>
        <div className="wg-rectangular" aria-label="Rectangular">
          <Fit t={titulo} ancho={150} tam={12} peso="s" />
          <Fit t={dato} ancho={150} tam={15} peso="b" lineas={2} />
          {extra && <Fit t={extra} ancho={150} tam={11} />}
          {v.clase === "toma" && v.estado === "ok" && !v.datos.listo && <Puntos hechas={v.datos.hechas} total={v.datos.horas} />}
        </div>
      </div>
    </div>
  );
}

const FONDO: Record<Clase, (tam: string, v: WidgetNodo) => string> = {
  puedes: (t) => (t === "small" ? "wg-relleno" : ""),
  dia: () => "",
  toma: (t) => (t === "small" ? "wg-suave" : ""),
  pagos: () => "",
  super: () => "wg-suave",
  comida: () => "",
  auto: () => "wg-suave",
  segun_hora: () => "",
};

/** Un widget tal como lo pinta el guion: el tamaño y el estado de verdad, con sus mensajes si no hay datos. */
export const SIN_GRANDE: Clase[] = ["puedes", "toma", "auto"];
export function VistaDeWidget({ v, tam: pedido, foto }: { v: WidgetNodo; tam: Tam; foto: string | null }) {
  // de estos tres no hay tamaño grande: en uno grande se ven como en el mediano
  const tam: Tam = pedido === "large" && SIN_GRANDE.includes(v.clase) ? "medium" : pedido;
  const area = acentoDe(SIETE.find((s) => s.clase === v.clase)?.area);
  if (tam === "bloqueo") return <Bloqueo v={v} />;
  const falla = v.estado === "sin_acceso" ? { titulo: "Ya no tienes acceso a esta área", detalle: "Pídelo a quien la administra." } : v.estado === "error" ? { titulo: "Aún no llegan tus datos", detalle: "Se intenta de nuevo en unos minutos." } : null;
  const mensaje = falla ?? (v.estado === "vacio" ? v.mensaje : null);
  const relleno = v.clase === "puedes" && tam === "small" && v.estado === "vacio";
  const fondo = mensaje ? (relleno ? "wg-relleno" : "") : FONDO[v.clase](tam, v);
  return (
    <article className={`wg wg-${tam} ${fondo}`} data-area={area} data-clase={v.clase} aria-label={`${v.nombre}, tamaño ${TAMANOS.find(([t]) => t === tam)?.[1].toLowerCase()}`}>
      {mensaje ? (
        <>
          <p className="wg-rotulo">{v.nombre}</p>
          <Fit t={mensaje.titulo} ancho={AN[tam]} tam={tam === "small" ? 16 : 20} peso="b" lineas={3} className="wg-msj" />
          {mensaje.detalle && <Fit t={mensaje.detalle} ancho={AN[tam]} tam={tam === "small" ? 11 : 13} lineas={3} />}
        </>
      ) : (
        <Contenido v={v} tam={tam} foto={foto} />
      )}
      {(v.estado === "ok" || v.estado === "vacio") && tam !== "small" && <p className="wg-actualizado">{`Actualizado ${cuando(v.actualizado)}`}</p>}
    </article>
  );
}

/** La caja gris de la muestra: si no cabe el tamaño de un iPhone (338 de ancho en el mediano), reduce el widget entero sin reacomodar nada */
function Muestra({ tam, children, ...resto }: { tam: Tam; children: ReactNode; "aria-busy"?: boolean; "aria-live"?: "polite" }) {
  const caja = useRef<HTMLDivElement>(null);
  const [zoom, setZoom] = useState(1);
  const natural = tam === "small" ? 158 : tam === "bloqueo" ? 300 : 338;
  useEffect(() => {
    const e = caja.current;
    if (!e) return;
    const medir = () => setZoom(Math.min(1, Math.max(0.5, (e.clientWidth - 28) / natural)));
    medir();
    const o = new ResizeObserver(medir);
    o.observe(e);
    return () => o.disconnect();
  }, [natural]);
  return (
    <div ref={caja} className="wg-muestra" style={{ "--wg-zoom": zoom } as CSSProperties} {...resto}>
      {children}
    </div>
  );
}

/** La muestra de cuando la persona no tiene un área de ese módulo: lo dice y deja crearla. */
function SinArea({ nombre, modulo }: { nombre: string; modulo: string }) {
  const area = SIETE.find((s) => s.nombre === nombre)!.area;
  return (
    <article className="wg wg-small" data-area={acentoDe(area)} role="status">
      <p className="wg-rotulo">{nombre}</p>
      <Fit t={`Aún no tienes un área de ${modulo[0]!.toUpperCase()}${modulo.slice(1)}`} ancho={134} tam={16} peso="b" lineas={3} className="wg-msj" />
    </article>
  );
}

// ---- la galería --------------------------------------------------------------------------------------------------------------------

function Tarjeta({ s, tam, area, alPoner }: { s: (typeof SIETE)[number]; tam: Tam; area: Area | undefined; alPoner: (s: (typeof SIETE)[number], area: Area | undefined) => void }) {
  const ok = s.modulo === null || !!area;
  const { v, error, cargando } = useVista(s.clase, area?.area ?? null, tam === "bloqueo" ? "bloqueo" : "inicio", false, false);
  return (
    <li className="wg-tarjeta">
      <div className="wg-tarjeta-cab">
        <h3>{s.nombre}</h3>
        <p className="gris">{s.pregunta}</p>
      </div>
      <Muestra tam={tam} aria-busy={cargando}>
        {!ok ? <SinArea nombre={s.nombre} modulo={s.modulo!} /> : v ? <VistaDeWidget v={v} tam={tam} foto={null} /> : error ? <p className="gris" role="alert">No se pudo preparar la vista previa.</p> : <div className="wg wg-small cargando" aria-hidden="true" />}
      </Muestra>
      {tam === "large" && SIN_GRANDE.includes(s.clase) && <p className="gris wg-nota-tam">Este widget no tiene tamaño grande: se ve como el mediano.</p>}
      <div className="acciones">
        <button type="button" className="boton pri" onClick={() => alPoner(s, area)} disabled={!ok}>
          Poner en mi iPhone
        </button>
      </div>
    </li>
  );
}

export interface Creado {
  nombre: string;
  url: string;
  clase: Clase;
}

function Poner({ s, areas, area, onCerrar, alCrear }: { s: (typeof SIETE)[number] | null; areas: Area[]; area: Area | undefined; onCerrar: () => void; alCrear: (c: Creado) => void }) {
  const delModulo = s?.modulo ? areas.filter((a) => a.modulo === s.modulo) : [];
  const [elegida, setElegida] = useState("");
  const [importes, setImportes] = useState(false);
  const [medicinas, setMedicinas] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  useEffect(() => {
    setElegida(area?.area ?? delModulo[0]?.area ?? "");
    setImportes(false);
    setMedicinas(false);
    setError(null);
  }, [s?.clase]);
  const { v } = useVista(s?.clase ?? "puedes", s && !s.modulo ? null : elegida || null, "inicio", importes, medicinas);

  async function crear(e: FormEvent) {
    e.preventDefault();
    if (!s) return;
    setOcupado(true);
    setError(null);
    try {
      const r = await accion<{ nombre: string; direcciones: { json: string } }>("nucleo.crear_widget_nodo", { clase: s.clase, ...(s.modulo ? { area: elegida } : {}), con_importes: importes, con_medicinas: medicinas });
      alCrear({ nombre: r.nombre, url: location.origin + r.direcciones.json.replace(/\.json$/, ""), clase: s.clase });
    } catch (err) {
      setError(err instanceof ErrorDeAccion ? err.message : "No se pudo crear el widget.");
    }
    setOcupado(false);
  }

  return (
    <Dialogo abierto={!!s} onCerrar={onCerrar} titulo={s ? `Poner «${s.nombre}»` : ""}>
      {s && (
        <form className="formulario wg-poner" onSubmit={crear} noValidate>
          {s.modulo && (
            <Selector etiqueta="Área" value={elegida} onChange={(e) => setElegida(e.target.value)} ayuda={delModulo.length === 0 ? `Aún no tienes un área de ${s.modulo}.` : undefined}>
              {delModulo.map((a) => (
                <option key={a.area} value={a.area}>
                  {a.nombre} · {a.espacio}
                </option>
              ))}
            </Selector>
          )}
          {!s.modulo && <p className="gris">{s.clase === "segun_hora" ? "Lee todas tus áreas y elige por la hora de tu zona: medicina de 5 a 11, comida de 11 a 16, súper de 16 a 21 (o pagos de la semana si no falta nada) y tu día en la noche." : "Lee todas tus áreas: lo que tiene hora y lo que falta por hacer."}</p>}
          <fieldset className="wg-casillas">
            <legend>Qué muestra en la pantalla de inicio</legend>
            {s.importes && (
              <label className="casilla">
                <input type="checkbox" checked={importes} onChange={(e) => setImportes(e.target.checked)} />
                <span>Con importes</span>
              </label>
            )}
            {s.medicinas && (
              <label className="casilla">
                <input type="checkbox" checked={medicinas} onChange={(e) => setMedicinas(e.target.checked)} />
                <span>Con nombres de medicinas</span>
              </label>
            )}
            {!s.importes && !s.medicinas && <p className="gris">No lleva importes ni nombres de medicinas.</p>}
            <p className="gris wg-ayuda">En la pantalla de bloqueo nunca salen: cualquiera puede ver esa pantalla.</p>
          </fieldset>
          <Muestra tam="medium" aria-live="polite">
            {v ? <VistaDeWidget v={v} tam="medium" foto={null} /> : <div className="wg wg-medium cargando" aria-hidden="true" />}
          </Muestra>
          {error && (
            <p className="error-formulario" role="alert">
              {error}
            </p>
          )}
          <div className="acciones">
            <button type="button" className="boton" onClick={onCerrar}>
              Cancelar
            </button>
            <button type="submit" className="boton pri" disabled={ocupado || (!!s.modulo && !elegida)}>
              Crear enlace
            </button>
          </div>
        </form>
      )}
    </Dialogo>
  );
}

export function GaleriaDeWidgets({ alCrear }: { alCrear: (c: Creado) => void }) {
  const { areas } = useAreas();
  const [tam, setTam] = useState<Tam>("small");
  const [poner, setPoner] = useState<{ s: (typeof SIETE)[number]; area: Area | undefined } | null>(null);
  const primera = (modulo: string | null) => (modulo ? areas.find((a) => a.modulo === modulo) : undefined);
  return (
    <section className="hoja" aria-labelledby="int-galeria">
      <h2 id="int-galeria">Ocho widgets para tu iPhone</h2>
      <p className="gris">Cada uno contesta una sola pregunta, con tus datos. Elige el tamaño para verlos y toca «Poner en mi iPhone».</p>
      <div className="wg-tamanos" role="group" aria-label="Tamaño de la vista previa">
        {TAMANOS.map(([t, nombre]) => (
          <button key={t} type="button" className="boton" aria-pressed={tam === t} onClick={() => setTam(t)}>
            {nombre}
          </button>
        ))}
      </div>
      <ul className="wg-galeria">
        {SIETE.map((s) => (
          <Tarjeta key={s.clase} s={s} tam={tam} area={primera(s.modulo)} alPoner={(x, a) => setPoner({ s: x, area: a })} />
        ))}
      </ul>
      <Poner
        s={poner?.s ?? null}
        areas={areas}
        area={poner?.area}
        onCerrar={() => setPoner(null)}
        alCrear={(c) => {
          setPoner(null);
          alCrear(c);
        }}
      />
    </section>
  );
}
