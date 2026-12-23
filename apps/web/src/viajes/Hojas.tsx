import { type FormEvent, type ReactNode, useRef, useState } from "react";
import { hoyLocal } from "../lib/formato.ts";
import { useAviso } from "../ui/Aviso.tsx";
import { Campo, Selector } from "../ui/Campo.tsx";
import { Dialogo } from "../ui/Dialogo.tsx";
import { accion } from "../lib/api.ts";
import { CasillaDeFinanzas, type EnFinanzas, dicho, useFinanzas } from "../dinero/Casilla.tsx";
import { MOTIVO, escribir, huboCambioDeViajes, mensajeDe } from "./cambios.ts";
import { CATEGORIAS_DE_EQUIPAJE, CATEGORIAS_DE_GASTO, DESTINOS, ESTADOS, type FilaDeViaje, type Parada, TIPOS_DE_PARADA } from "./datos.ts";
import "./viajes.css";

// Las hojas de Viajes: añadir o cambiar un viaje, una parada, una cosa de la maleta y un gasto. Con lo mínimo obligatorio; el servidor repite
// sus reglas (fechas, monedas, repetidos) y aquí solo se muestra lo que dice.

function Hoja({ abierto, onCerrar, titulo, children }: { abierto: boolean; onCerrar: () => void; titulo: string; children: ReactNode }) {
  return (
    <Dialogo abierto={abierto} onCerrar={onCerrar} titulo={titulo} clase="vj-hoja" area="viajes">
      {children}
    </Dialogo>
  );
}

function Pie({ ocupado, error, onCerrar, guardar = "Guardar", izquierda }: { ocupado: boolean; error: string | null; onCerrar: () => void; guardar?: string; izquierda?: ReactNode }) {
  return (
    <>
      {error && (
        <p role="alert" className="vj-error">
          {error}
        </p>
      )}
      <div className="acciones">
        {izquierda}
        <button type="button" className="boton" onClick={onCerrar}>
          Cancelar
        </button>
        <button type="submit" className="boton pri" disabled={ocupado}>
          {ocupado ? "Guardando…" : guardar}
        </button>
      </div>
    </>
  );
}

function useEnvio(onCerrar: () => void) {
  const avisar = useAviso();
  const [ocupado, setOcupado] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function enviar(e: FormEvent, hacer: () => Promise<string | void>) {
    e.preventDefault();
    setError(null);
    setOcupado(true);
    try {
      const texto = await hacer();
      if (texto) avisar(texto);
      onCerrar();
    } catch (x) {
      setError(mensajeDe(x));
      setOcupado(false);
    }
  }
  return { ocupado, error, enviar };
}

const texto = (t: string) => (t.trim() ? t.trim() : null);

// ---------- el viaje ----------

export function HojaDeViaje({ areaId, viaje, abierto, onCerrar, alArchivar }: { areaId: string; viaje?: FilaDeViaje | undefined; abierto: boolean; onCerrar: () => void; alArchivar?: () => void }) {
  return (
    <Hoja abierto={abierto} onCerrar={onCerrar} titulo={viaje ? "Editar viaje" : "Añadir viaje"}>
      <FormularioDeViaje areaId={areaId} viaje={viaje} onCerrar={onCerrar} {...(alArchivar ? { alArchivar } : {})} />
    </Hoja>
  );
}

function FormularioDeViaje({ areaId, viaje, onCerrar, alArchivar }: { areaId: string; viaje: FilaDeViaje | undefined; onCerrar: () => void; alArchivar?: () => void }) {
  const [destino, setDestino] = useState(viaje?.destino ?? "");
  const [pais, setPais] = useState(viaje?.pais ?? "");
  const [como, setComo] = useState(viaje?.tipo_destino ?? "");
  const [salida, setSalida] = useState(viaje?.salida ?? "");
  const [regreso, setRegreso] = useState(viaje?.regreso ?? "");
  const [estado, setEstado] = useState(viaje?.estado ?? "");
  const [moneda, setMoneda] = useState(viaje?.moneda ?? "MXN");
  const [presupuesto, setPresupuesto] = useState(viaje?.presupuesto.presupuesto ?? "");
  const huella = useRef(crypto.randomUUID());
  const { ocupado, error, enviar } = useEnvio(onCerrar);
  const avisar = useAviso();
  const [archivando, setArchivando] = useState(false);

  const guardar = (e: FormEvent) =>
    enviar(e, async () => {
      if (!destino.trim()) throw new Error("Escribe a dónde vas.");
      if (salida && regreso && regreso < salida) throw new Error("El regreso no puede ser antes de la salida.");
      const dato = { destino: destino.trim(), pais: texto(pais), tipo_destino: como || null, salida: salida || null, regreso: regreso || null, moneda, presupuesto: texto(presupuesto), ...(estado ? { estado } : {}) };
      if (!viaje) {
        await escribir("viajes.definir_viaje", { area: areaId, ...Object.fromEntries(Object.entries(dato).filter(([, v]) => v !== null)), huella: huella.current });
        return "Viaje añadido";
      }
      await escribir("viajes.definir_viaje", { area: areaId, viaje: viaje.id, version: viaje.version, ...dato });
      return "Viaje guardado";
    });

  async function archivar() {
    if (!viaje) return;
    setArchivando(true);
    try {
      const r = await escribir<{ lote: string }>("viajes.archivar_viaje", { area: areaId, viaje: viaje.id });
      avisar(`«${viaje.destino}» se archivó`, () => {
        void accion("nucleo.deshacer_carga", { lote: r.lote, motivo: MOTIVO }).then(huboCambioDeViajes, () => avisar("No se pudo deshacer. Inténtalo otra vez."));
      });
      onCerrar();
      alArchivar?.();
    } catch (x) {
      avisar(mensajeDe(x));
      setArchivando(false);
    }
  }

  return (
    <form onSubmit={guardar} className="vj-form">
      <Campo etiqueta="Destino" value={destino} onChange={(e) => setDestino(e.target.value)} required autoFocus />
      <div className="vj-dos">
        <Campo etiqueta="Salida" type="date" value={salida} onChange={(e) => setSalida(e.target.value)} />
        <Campo etiqueta="Regreso" type="date" value={regreso} min={salida || undefined} onChange={(e) => setRegreso(e.target.value)} />
      </div>
      <Selector etiqueta="Cómo es el destino" value={como} onChange={(e) => setComo(e.target.value)} ayuda="Escoge su dibujo.">
        <option value="">Sin elegir</option>
        {DESTINOS.map((d) => (
          <option key={d}>{d}</option>
        ))}
      </Selector>
      <details className="vj-mas" open={Boolean(viaje)}>
        <summary>Más datos</summary>
        <Campo etiqueta="País o ciudad" value={pais} onChange={(e) => setPais(e.target.value)} />
        <Selector etiqueta="Estado" value={estado} onChange={(e) => setEstado(e.target.value)} ayuda="Sin elegir, sale de las fechas.">
          <option value="">{viaje ? viaje.estado : "Según las fechas"}</option>
          {ESTADOS.map((x) => (
            <option key={x}>{x}</option>
          ))}
        </Selector>
        <div className="vj-dos">
          <Campo etiqueta="Presupuesto" inputMode="decimal" value={presupuesto} onChange={(e) => setPresupuesto(e.target.value)} placeholder="12000.00" />
          <Selector etiqueta="Moneda" value={moneda} onChange={(e) => setMoneda(e.target.value)} disabled={Boolean(viaje && (viaje.presupuesto.por_categoria.length > 0 || viaje.paradas > 0))}>
            <option>MXN</option>
            <option>USD</option>
          </Selector>
        </div>
      </details>
      <Pie
        ocupado={ocupado || archivando}
        error={error}
        onCerrar={onCerrar}
        izquierda={
          viaje && (
            <button type="button" className="boton vj-archivar" onClick={archivar} disabled={archivando}>
              Archivar
            </button>
          )
        }
      />
    </form>
  );
}

// ---------- una parada ----------

export function HojaDeParada({ areaId, viaje, parada, abierto, onCerrar }: { areaId: string; viaje: FilaDeViaje; parada?: Parada | undefined; abierto: boolean; onCerrar: () => void }) {
  return (
    <Hoja abierto={abierto} onCerrar={onCerrar} titulo={parada ? "Editar parada" : "Añadir parada"}>
      <FormularioDeParada areaId={areaId} viaje={viaje} parada={parada} onCerrar={onCerrar} />
    </Hoja>
  );
}

function FormularioDeParada({ areaId, viaje, parada, onCerrar }: { areaId: string; viaje: FilaDeViaje; parada: Parada | undefined; onCerrar: () => void }) {
  const [dia, setDia] = useState(parada?.dia ?? viaje.salida ?? "");
  const [que, setQue] = useState(parada?.que ?? "");
  const [hora, setHora] = useState(parada?.hora ?? "");
  const [tipo, setTipo] = useState(parada?.tipo ?? "actividad");
  const [lugar, setLugar] = useState(parada?.lugar ?? "");
  const [clave, setClave] = useState(parada?.clave ?? "");
  const [costo, setCosto] = useState(parada?.costo ?? "");
  const [enlace, setEnlace] = useState(parada?.enlace ?? "");
  const huella = useRef(crypto.randomUUID());
  const { ocupado, error, enviar } = useEnvio(onCerrar);
  const guardar = (e: FormEvent) =>
    enviar(e, async () => {
      if (!dia) throw new Error("Escoge el día.");
      if (!que.trim()) throw new Error("Escribe qué haces.");
      const dato = { dia, que: que.trim(), hora: hora || null, tipo, lugar: texto(lugar), clave: texto(clave), costo: texto(costo), enlace: texto(enlace) };
      if (!parada) {
        await escribir("viajes.anotar_itinerario", { area: areaId, viaje: viaje.id, ...Object.fromEntries(Object.entries(dato).filter(([, v]) => v !== null)), huella: huella.current });
        return "Parada añadida";
      }
      await escribir("viajes.anotar_itinerario", { area: areaId, viaje: viaje.id, parada: parada.id, version: parada.version, ...dato });
      return "Parada guardada";
    });
  return (
    <form onSubmit={guardar} className="vj-form">
      <div className="vj-dos">
        <Campo etiqueta="Día" type="date" value={dia} min={viaje.salida ?? undefined} max={viaje.regreso ?? undefined} onChange={(e) => setDia(e.target.value)} required />
        <Campo etiqueta="Hora" type="time" value={hora} onChange={(e) => setHora(e.target.value)} />
      </div>
      <Campo etiqueta="Qué haces" value={que} onChange={(e) => setQue(e.target.value)} required autoFocus />
      <Selector etiqueta="Tipo" value={tipo} onChange={(e) => setTipo(e.target.value)}>
        {TIPOS_DE_PARADA.map((t) => (
          <option key={t} value={t}>
            {t.charAt(0).toUpperCase() + t.slice(1)}
          </option>
        ))}
      </Selector>
      <details className="vj-mas" open={Boolean(parada && (parada.lugar || parada.clave || parada.costo || parada.enlace))}>
        <summary>Más datos</summary>
        <Campo etiqueta="Lugar" value={lugar} onChange={(e) => setLugar(e.target.value)} />
        <div className="vj-dos">
          <Campo etiqueta="Clave de reserva" value={clave} onChange={(e) => setClave(e.target.value)} autoCapitalize="characters" />
          <Campo etiqueta={`Costo previsto (${viaje.moneda})`} inputMode="decimal" value={costo} onChange={(e) => setCosto(e.target.value)} />
        </div>
        <Campo etiqueta="Enlace" type="url" value={enlace} onChange={(e) => setEnlace(e.target.value)} placeholder="https://" />
      </details>
      <Pie ocupado={ocupado} error={error} onCerrar={onCerrar} />
    </form>
  );
}

// ---------- una cosa de la maleta ----------

export function HojaDeCosa({ areaId, viaje, abierto, onCerrar, hayLista }: { areaId: string; viaje: FilaDeViaje; abierto: boolean; onCerrar: () => void; hayLista: boolean }) {
  return (
    <Hoja abierto={abierto} onCerrar={onCerrar} titulo="Añadir a la maleta">
      <FormularioDeCosa areaId={areaId} viaje={viaje} onCerrar={onCerrar} hayLista={hayLista} />
    </Hoja>
  );
}

function FormularioDeCosa({ areaId, viaje, onCerrar, hayLista }: { areaId: string; viaje: FilaDeViaje; onCerrar: () => void; hayLista: boolean }) {
  const [cosa, setCosa] = useState("");
  const [categoria, setCategoria] = useState("Otro");
  const [cantidad, setCantidad] = useState("1");
  const { ocupado, error, enviar } = useEnvio(onCerrar);
  const guardar = (e: FormEvent) =>
    enviar(e, async () => {
      if (!cosa.trim()) throw new Error("Escribe qué llevas.");
      const n = Math.round(Number(cantidad) || 1);
      await escribir("viajes.anadir_equipaje", { area: areaId, viaje: viaje.id, cosas: [{ cosa: cosa.trim(), categoria, cantidad: Math.min(99, Math.max(1, n)) }] });
      return "Añadido a la maleta";
    });
  const sugerida = (e: FormEvent) =>
    enviar(e, async () => {
      const r = await escribir<{ anadidas: unknown[] }>("viajes.anadir_equipaje", { area: areaId, viaje: viaje.id, sugerida: true });
      return r.anadidas.length ? `Se añadieron ${r.anadidas.length} cosas` : "Ya tenías todo eso en la lista";
    });
  return (
    <form onSubmit={guardar} className="vj-form">
      {!hayLista && (
        <div className="vj-sugerida">
          <p>¿Empiezas de cero? Te dejo una lista corta según los días y cómo es el destino. La cambias como quieras.</p>
          <button type="button" className="boton" onClick={sugerida} disabled={ocupado}>
            Poner la lista sugerida
          </button>
        </div>
      )}
      <Campo etiqueta="Qué llevas" value={cosa} onChange={(e) => setCosa(e.target.value)} required autoFocus />
      <div className="vj-dos">
        <Selector etiqueta="Categoría" value={categoria} onChange={(e) => setCategoria(e.target.value)}>
          {CATEGORIAS_DE_EQUIPAJE.map((c) => (
            <option key={c}>{c}</option>
          ))}
        </Selector>
        <Campo etiqueta="Cantidad" type="number" inputMode="numeric" min={1} max={99} value={cantidad} onChange={(e) => setCantidad(e.target.value)} />
      </div>
      <Pie ocupado={ocupado} error={error} onCerrar={onCerrar} guardar="Añadir" />
    </form>
  );
}

// ---------- un gasto ----------

export function HojaDeGasto({ areaId, viaje, abierto, onCerrar }: { areaId: string; viaje: FilaDeViaje; abierto: boolean; onCerrar: () => void }) {
  return (
    <Hoja abierto={abierto} onCerrar={onCerrar} titulo="Anotar gasto">
      <FormularioDeGasto areaId={areaId} viaje={viaje} onCerrar={onCerrar} />
    </Hoja>
  );
}

function FormularioDeGasto({ areaId, viaje, onCerrar }: { areaId: string; viaje: FilaDeViaje; onCerrar: () => void }) {
  const [concepto, setConcepto] = useState("");
  const [monto, setMonto] = useState("");
  const [categoria, setCategoria] = useState("Otro");
  const [moneda, setMoneda] = useState(viaje.moneda);
  const [fecha, setFecha] = useState(hoyLocal());
  const huella = useRef(crypto.randomUUID());
  const { ocupado, error, enviar } = useEnvio(onCerrar);
  const f = useFinanzas({ area: areaId, clave: "gastos", concepto, monto, moneda, fecha });
  const guardar = (e: FormEvent) =>
    enviar(e, async () => {
      if (!concepto.trim()) throw new Error("Escribe en qué fue.");
      if (!monto.trim()) throw new Error("Escribe cuánto fue.");
      const r = await escribir<{ en_finanzas?: EnFinanzas | null }>("viajes.anotar_gasto", { area: areaId, viaje: viaje.id, concepto: concepto.trim(), monto: monto.trim(), categoria, moneda, fecha, huella: huella.current, ...f.campo() });
      return `Gasto anotado${dicho(r)}`;
    });
  return (
    <form onSubmit={guardar} className="vj-form">
      <div className="vj-dos">
        <Campo etiqueta="En qué fue" value={concepto} onChange={(e) => setConcepto(e.target.value)} required autoFocus />
        <Campo etiqueta="Monto" inputMode="decimal" value={monto} onChange={(e) => setMonto(e.target.value)} placeholder="450.00" required />
      </div>
      <div className="vj-dos">
        <Selector etiqueta="Categoría" value={categoria} onChange={(e) => setCategoria(e.target.value)}>
          {CATEGORIAS_DE_GASTO.map((c) => (
            <option key={c}>{c}</option>
          ))}
        </Selector>
        <Campo etiqueta="Fecha" type="date" value={fecha} onChange={(e) => setFecha(e.target.value)} />
      </div>
      <Selector etiqueta="Moneda" value={moneda} onChange={(e) => setMoneda(e.target.value)} ayuda={moneda !== viaje.moneda ? `Va aparte: no se suma al presupuesto en ${viaje.moneda}.` : undefined}>
        <option>MXN</option>
        <option>USD</option>
      </Selector>
      <CasillaDeFinanzas f={f} area={areaId} />
      <Pie ocupado={ocupado} error={error} onCerrar={onCerrar} guardar="Anotar" />
    </form>
  );
}
