import { type FormEvent, type ReactNode, useRef, useState } from "react";
import { CasillaDeFinanzas, type EnFinanzas, dicho, useFinanzas } from "../dinero/Casilla.tsx";
import { hoyLocal } from "../lib/formato.ts";
import { useAviso } from "../ui/Aviso.tsx";
import { Campo, Selector } from "../ui/Campo.tsx";
import { Dialogo } from "../ui/Dialogo.tsx";
import { MOTIVO, aEntero, aKm, aNumero, escribir, huboCambioDeAuto, mensajeDe } from "./cambios.ts";
import { type FichaDeServicio, type FichaDeTramite, type FilaDeAuto, MOTORES, QUE_GASTOS, TIPOS, TIPOS_DE_TRAMITE, usaCombustible, usaElectricidad } from "./datos.ts";
import { accion } from "../lib/api.ts";
import { BuscadorDeVin } from "./Vin.tsx";

// Las hojas de Auto que cambian datos: el auto, un servicio y lo que se hizo, un trámite y su renovación, y un gasto. Todas escriben
// con las acciones del módulo; con «prueba» el servidor comprueba lo mismo antes, así que aquí no se repite ninguna regla.

function Hoja({ abierto, onCerrar, titulo, children }: { abierto: boolean; onCerrar: () => void; titulo: string; children: ReactNode }) {
  return (
    <Dialogo abierto={abierto} onCerrar={onCerrar} titulo={titulo} clase="auto-hoja" area="auto">
      {children}
    </Dialogo>
  );
}

function Pie({ ocupado, error, onCerrar, guardar = "Guardar", izquierda }: { ocupado: boolean; error: string | null; onCerrar: () => void; guardar?: string; izquierda?: ReactNode }) {
  return (
    <>
      {error && (
        <p role="alert" className="auto-error">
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

/** Corre un envío: ocupado mientras dura, el error a la vista y, si salió bien, el aviso y el cierre. */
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
  return { ocupado, error, enviar, avisar };
}

// ---------- el auto ----------

const MONEDAS = ["MXN", "USD"];

export function HojaDeAuto({ areaId, auto, abierto, onCerrar, alArchivar }: { areaId: string; auto?: FilaDeAuto | undefined; abierto: boolean; onCerrar: () => void; alArchivar?: () => void }) {
  return (
    <Hoja abierto={abierto} onCerrar={onCerrar} titulo={auto ? "Editar auto" : "Añadir auto"}>
      <FormularioDeAuto areaId={areaId} auto={auto} onCerrar={onCerrar} {...(alArchivar ? { alArchivar } : {})} />
    </Hoja>
  );
}

function FormularioDeAuto({ areaId, auto, onCerrar, alArchivar }: { areaId: string; auto: FilaDeAuto | undefined; onCerrar: () => void; alArchivar?: () => void }) {
  const [nombre, setNombre] = useState(auto?.nombre ?? "");
  const [marca, setMarca] = useState(auto?.marca ?? "");
  const [modelo, setModelo] = useState(auto?.modelo ?? "");
  const [variante, setVariante] = useState(auto?.variante ?? "");
  const [anio, setAnio] = useState(auto?.anio?.toString() ?? "");
  const [tipo, setTipo] = useState(auto?.tipo ?? "");
  const [motor, setMotor] = useState(auto?.motor ?? "Gasolina");
  const [moneda, setMoneda] = useState(auto?.moneda ?? "MXN");
  const [desde, setDesde] = useState(auto?.desde ?? "");
  const [tanque, setTanque] = useState(auto?.tanque_l?.toString() ?? "");
  const [bateria, setBateria] = useState(auto?.bateria_kwh?.toString() ?? "");
  const [consumo, setConsumo] = useState(auto?.consumo_ref?.toString() ?? "");
  const [tarifa, setTarifa] = useState(auto?.tarifa_luz ?? "");
  const huella = useRef(crypto.randomUUID());
  const { ocupado, error, enviar, avisar } = useEnvio(onCerrar);
  const [archivando, setArchivando] = useState(false);
  const electrico = usaElectricidad(motor);
  const texto = (t: string) => (t.trim() ? t.trim() : null);

  const guardar = (e: FormEvent) =>
    enviar(e, async () => {
      if (!nombre.trim()) throw new Error("Ponle un nombre o apodo.");
      const dato = {
        nombre: nombre.trim(),
        marca: texto(marca),
        modelo: texto(modelo),
        variante: texto(variante),
        anio: aEntero(anio) ?? null,
        tipo: tipo || null,
        motor,
        moneda,
        desde: desde || null,
        // lo que el motor no usa se quita; lo que usa, solo si se escribió
        tanque_l: usaCombustible(motor) ? (aNumero(tanque) ?? null) : null,
        bateria_kwh: electrico ? (aNumero(bateria) ?? null) : null,
        consumo_ref: electrico ? (aNumero(consumo) ?? null) : null,
        tarifa_luz: electrico ? (tarifa.trim() || null) : null,
      };
      if (!auto) {
        // al crear no se manda lo vacío
        const limpio = Object.fromEntries(Object.entries(dato).filter(([, v]) => v !== null));
        await escribir("auto.definir_auto", { area: areaId, ...limpio, huella: huella.current });
        return "Auto añadido";
      }
      const igual = (a: unknown, b: unknown) => (a ?? null) === (b ?? null);
      const previo: Record<string, unknown> = { ...auto, tarifa_luz: auto.tarifa_luz };
      const cambios = Object.fromEntries(Object.entries(dato).filter(([k, v]) => !igual(previo[k], v)));
      if (!Object.keys(cambios).length) return;
      await escribir("auto.definir_auto", { area: areaId, auto: auto.auto, version: auto.version, ...cambios });
      return "Cambios guardados";
    });

  async function archivar() {
    if (!auto) return;
    try {
      const r = await accion<{ lote: string }>("auto.archivar_auto", { area: areaId, auto: auto.auto, motivo: MOTIVO });
      huboCambioDeAuto();
      avisar(`«${auto.nombre}» se archivó`, () => {
        void accion("nucleo.deshacer_carga", { lote: r.lote, motivo: MOTIVO }).then(huboCambioDeAuto, () => avisar("No se pudo deshacer. Inténtalo otra vez."));
      });
      onCerrar();
      alArchivar?.();
    } catch (x) {
      avisar(mensajeDe(x));
    }
  }

  return (
    <form className="auto-form" onSubmit={(e) => void guardar(e)}>
      <Campo etiqueta="Nombre o apodo" value={nombre} onChange={(e) => setNombre(e.target.value)} maxLength={200} required />
      <BuscadorDeVin
        alLlenar={(v) => {
          if (v.marca) setMarca(v.marca);
          if (v.modelo) setModelo(v.modelo);
          if (v.anio) setAnio(String(v.anio));
        }}
      />
      <div className="auto-dos-campos">
        <Campo etiqueta="Marca" value={marca} onChange={(e) => setMarca(e.target.value)} maxLength={200} />
        <Campo etiqueta="Modelo" value={modelo} onChange={(e) => setModelo(e.target.value)} maxLength={200} />
      </div>
      <div className="auto-dos-campos">
        <Campo etiqueta="Versión" value={variante} onChange={(e) => setVariante(e.target.value)} maxLength={200} />
        <Campo etiqueta="Año" inputMode="numeric" value={anio} onChange={(e) => setAnio(e.target.value)} />
      </div>
      <div className="auto-dos-campos">
        <Selector etiqueta="Motor" value={motor} onChange={(e) => setMotor(e.target.value)}>
          {MOTORES.map((m) => (
            <option key={m}>{m}</option>
          ))}
        </Selector>
        <Selector etiqueta="Tipo" value={tipo} onChange={(e) => setTipo(e.target.value)}>
          <option value="">Sin decir</option>
          {TIPOS.map((t) => (
            <option key={t}>{t}</option>
          ))}
        </Selector>
      </div>
      {usaCombustible(motor) && <Campo etiqueta="Tanque (litros)" inputMode="decimal" value={tanque} onChange={(e) => setTanque(e.target.value)} />}
      {electrico && (
        <>
          <div className="auto-dos-campos">
            <Campo etiqueta="Batería (kWh)" inputMode="decimal" value={bateria} onChange={(e) => setBateria(e.target.value)} ayuda="Con ella, Nodo calcula los kWh de una carga con los porcentajes." />
            <Campo etiqueta="Gasto de referencia (kWh cada 100 km)" inputMode="decimal" value={consumo} onChange={(e) => setConsumo(e.target.value)} ayuda="Lo que esperas del auto: solo sirve para estimar." />
          </div>
          <Campo etiqueta="Tarifa de luz en casa (por kWh)" inputMode="decimal" value={tarifa} onChange={(e) => setTarifa(e.target.value)} placeholder="3.00" ayuda="Con ella se calcula lo que cuesta cargar en casa (estimado)." />
        </>
      )}
      <div className="auto-dos-campos">
        <Campo etiqueta="Lo tengo desde" type="date" value={desde} max={hoyLocal()} onChange={(e) => setDesde(e.target.value)} />
        <Selector etiqueta="Moneda" value={moneda} onChange={(e) => setMoneda(e.target.value)} ayuda="No se cambia si el auto ya tiene gastos.">
          {MONEDAS.map((m) => (
            <option key={m}>{m}</option>
          ))}
        </Selector>
      </div>
      {archivando ? (
        <div className="auto-aviso-fuerte" role="alert">
          <p>{`Se archivan «${auto?.nombre}» y todo lo suyo: cargas, gastos, servicios, trámites y placa. Puedes deshacerlo justo después.`}</p>
          <div className="acciones">
            <button type="button" className="boton" onClick={() => setArchivando(false)}>
              No archivar
            </button>
            <button type="button" className="boton pri" onClick={() => void archivar()}>
              Archivar
            </button>
          </div>
        </div>
      ) : (
        <Pie ocupado={ocupado} error={error} onCerrar={onCerrar} guardar={auto ? "Guardar" : "Añadir auto"} izquierda={auto && <button type="button" className="boton auto-archivar" onClick={() => setArchivando(true)}>Archivar este auto</button>} />
      )}
    </form>
  );
}

// ---------- un servicio ----------

export function HojaDeServicio({ areaId, auto, servicio, abierto, onCerrar }: { areaId: string; auto: FilaDeAuto; servicio?: FichaDeServicio | undefined; abierto: boolean; onCerrar: () => void }) {
  return (
    <Hoja abierto={abierto} onCerrar={onCerrar} titulo={servicio ? "Editar servicio" : "Añadir servicio"}>
      <FormularioDeServicio areaId={areaId} auto={auto} servicio={servicio} onCerrar={onCerrar} />
    </Hoja>
  );
}

function FormularioDeServicio({ areaId, auto, servicio, onCerrar }: { areaId: string; auto: FilaDeAuto; servicio: FichaDeServicio | undefined; onCerrar: () => void }) {
  const [que, setQue] = useState(servicio?.que ?? "");
  const [cadaKm, setCadaKm] = useState(servicio?.cada_km?.toString() ?? "");
  const [cadaMeses, setCadaMeses] = useState(servicio?.cada_meses?.toString() ?? "");
  const [fecha, setFecha] = useState(servicio?.ultimo_fecha ?? "");
  const [km, setKm] = useState(servicio?.ultimo_km?.toString() ?? "");
  const [nota, setNota] = useState(servicio?.nota ?? "");
  const huella = useRef(crypto.randomUUID());
  const { ocupado, error, enviar } = useEnvio(onCerrar);

  const guardar = (e: FormEvent) =>
    enviar(e, async () => {
      if (!que.trim()) throw new Error("Di qué servicio es, por ejemplo «Cambio de aceite».");
      const dato = { que: que.trim(), cada_km: aKm(cadaKm) ?? null, cada_meses: aEntero(cadaMeses) ?? null, ultimo_fecha: fecha || null, ultimo_km: aKm(km) ?? null, nota: nota.trim() || null };
      if (!servicio) {
        await escribir("auto.definir_servicio", { area: areaId, auto: auto.auto, ...Object.fromEntries(Object.entries(dato).filter(([, v]) => v !== null)), huella: huella.current });
        return "Servicio añadido";
      }
      const previo = servicio as unknown as Record<string, unknown>;
      const cambios = Object.fromEntries(Object.entries(dato).filter(([k, v]) => (previo[k] ?? null) !== v));
      if (Object.keys(cambios).length) await escribir("auto.definir_servicio", { area: areaId, auto: auto.auto, servicio: servicio.servicio, version: servicio.version, ...cambios });
      return "Cambios guardados";
    });

  async function apagar() {
    if (!servicio) return;
    await escribir("auto.definir_servicio", { area: areaId, auto: auto.auto, servicio: servicio.servicio, version: servicio.version, activo: !servicio.activo });
    onCerrar();
  }

  return (
    <form className="auto-form" onSubmit={(e) => void guardar(e)}>
      <Campo etiqueta="Qué servicio" value={que} onChange={(e) => setQue(e.target.value)} placeholder="Cambio de aceite" maxLength={200} required />
      <div className="auto-dos-campos">
        <Campo etiqueta="Cada cuántos km" inputMode="numeric" value={cadaKm} onChange={(e) => setCadaKm(e.target.value)} placeholder="10,000" />
        <Campo etiqueta="Cada cuántos meses" inputMode="numeric" value={cadaMeses} onChange={(e) => setCadaMeses(e.target.value)} placeholder="12" />
      </div>
      <p className="auto-chica">Toca por kilómetros o por fecha, lo que ocurra primero. Pon uno o los dos.</p>
      <div className="auto-dos-campos">
        <Campo etiqueta="La última vez" type="date" value={fecha} max={hoyLocal()} onChange={(e) => setFecha(e.target.value)} />
        <Campo etiqueta="Con cuántos km" inputMode="numeric" value={km} onChange={(e) => setKm(e.target.value)} />
      </div>
      <Campo etiqueta="Nota" value={nota} onChange={(e) => setNota(e.target.value)} maxLength={2000} />
      <Pie ocupado={ocupado} error={error} onCerrar={onCerrar} izquierda={servicio && <button type="button" className="boton auto-archivar" onClick={() => void apagar()}>{servicio.activo ? "Dejar de avisar" : "Volver a avisar"}</button>} />
    </form>
  );
}

/** «Ya lo hice»: deja la última vez y, si hubo costo, el gasto del auto (una sola vez). */
export function HojaServicioHecho({ areaId, auto, servicio, abierto, onCerrar }: { areaId: string; auto: FilaDeAuto; servicio: FichaDeServicio; abierto: boolean; onCerrar: () => void }) {
  return (
    <Hoja abierto={abierto} onCerrar={onCerrar} titulo="Ya lo hice">
      <FormularioHecho areaId={areaId} auto={auto} servicio={servicio} onCerrar={onCerrar} />
    </Hoja>
  );
}
function FormularioHecho({ areaId, auto, servicio, onCerrar }: { areaId: string; auto: FilaDeAuto; servicio: FichaDeServicio; onCerrar: () => void }) {
  const [fecha, setFecha] = useState(hoyLocal());
  const [km, setKm] = useState("");
  const [costo, setCosto] = useState("");
  const f = useFinanzas({ area: areaId, clave: "gastos", concepto: servicio.que, monto: costo, moneda: auto.moneda, fecha });
  const { ocupado, error, enviar } = useEnvio(onCerrar);
  const guardar = (e: FormEvent) =>
    enviar(e, async () => {
      const k = aKm(km);
      const r = await escribir<{ en_finanzas?: EnFinanzas | null; siguiente: { dias: number | null; faltan_km: number | null; fecha: string | null } | null }>("auto.hacer_servicio", { area: areaId, auto: auto.auto, servicio: servicio.servicio, fecha, ...(k !== undefined ? { km: k } : {}), ...(costo.trim() ? { costo: costo.trim(), ...f.campo() } : {}) });
      return `«${servicio.que}» hecho${dicho(r)}${r.siguiente ? ". Ya quedó anotado cuándo toca el siguiente" : ""}`;
    });
  return (
    <form className="auto-form" onSubmit={(e) => void guardar(e)}>
      <p className="auto-chica">{servicio.que}</p>
      <Campo etiqueta="Cuándo" type="date" value={fecha} max={hoyLocal()} onChange={(e) => setFecha(e.target.value)} />
      <Campo etiqueta="Kilómetros del tablero" inputMode="numeric" value={km} onChange={(e) => setKm(e.target.value)} placeholder={auto.km_actual !== null ? auto.km_actual.toLocaleString("es-MX") : ""} ayuda="Sin ellos se usa la última lectura del auto." />
      <Campo etiqueta="Lo que costó (opcional)" inputMode="decimal" value={costo} onChange={(e) => setCosto(e.target.value)} placeholder="1,500" ayuda="Si lo pones, queda también en los gastos del auto." />
      {costo.trim() && <CasillaDeFinanzas f={f} area={areaId} />}
      <Pie ocupado={ocupado} error={error} onCerrar={onCerrar} guardar="Ya lo hice" />
    </form>
  );
}

// ---------- un trámite ----------

export function HojaDeTramite({ areaId, auto, tramite, abierto, onCerrar }: { areaId: string; auto: FilaDeAuto; tramite?: FichaDeTramite | undefined; abierto: boolean; onCerrar: () => void }) {
  return (
    <Hoja abierto={abierto} onCerrar={onCerrar} titulo={tramite ? "Editar trámite" : "Añadir trámite"}>
      <FormularioDeTramite areaId={areaId} auto={auto} tramite={tramite} onCerrar={onCerrar} />
    </Hoja>
  );
}
function FormularioDeTramite({ areaId, auto, tramite, onCerrar }: { areaId: string; auto: FilaDeAuto; tramite: FichaDeTramite | undefined; onCerrar: () => void }) {
  const [tipo, setTipo] = useState(tramite?.tipo ?? "Seguro");
  const [nombre, setNombre] = useState(tramite?.nombre ?? "");
  const [vence, setVence] = useState(tramite?.vence ?? "");
  const [costo, setCosto] = useState(tramite?.costo ?? "");
  const [quien, setQuien] = useState(tramite?.quien ?? "");
  const [nota, setNota] = useState(tramite?.nota ?? "");
  const [estado, setEstado] = useState(tramite?.estado === "No le toca" ? "No le toca" : "Pendiente");
  const huella = useRef(crypto.randomUUID());
  const { ocupado, error, enviar } = useEnvio(onCerrar);
  const guardar = (e: FormEvent) =>
    enviar(e, async () => {
      const dato = { tipo, nombre: nombre.trim() || null, vence: vence || null, costo: costo.trim() || null, quien: quien.trim() || null, nota: nota.trim() || null, estado };
      if (!tramite) {
        await escribir("auto.definir_tramite", { area: areaId, auto: auto.auto, ...Object.fromEntries(Object.entries(dato).filter(([, v]) => v !== null)), huella: huella.current });
        return "Trámite añadido";
      }
      const previo = tramite as unknown as Record<string, unknown>;
      const cambios = Object.fromEntries(Object.entries(dato).filter(([k, v]) => (previo[k] ?? null) !== v));
      if (Object.keys(cambios).length) await escribir("auto.definir_tramite", { area: areaId, auto: auto.auto, tramite: tramite.tramite, version: tramite.version, ...cambios });
      return "Cambios guardados";
    });
  return (
    <form className="auto-form" onSubmit={(e) => void guardar(e)}>
      <div className="auto-dos-campos">
        <Selector etiqueta="Qué trámite" value={tipo} onChange={(e) => setTipo(e.target.value)}>
          {TIPOS_DE_TRAMITE.map((t) => (
            <option key={t}>{t}</option>
          ))}
        </Selector>
        <Selector etiqueta="Estado" value={estado} onChange={(e) => setEstado(e.target.value)}>
          <option>Pendiente</option>
          <option>No le toca</option>
        </Selector>
      </div>
      {(tipo === "Otro" || tipo === "Licencia") && <Campo etiqueta="Nombre" value={nombre} onChange={(e) => setNombre(e.target.value)} maxLength={200} />}
      <Campo etiqueta={estado === "No le toca" ? "No le toca hasta (opcional)" : "Vence el"} type="date" value={vence} onChange={(e) => setVence(e.target.value)} ayuda="La fecha la pones tú: Nodo no trae calendarios ni reglas de verificación o tenencia." />
      <div className="auto-dos-campos">
        <Campo etiqueta="Cuesta" inputMode="decimal" value={costo} onChange={(e) => setCosto(e.target.value)} placeholder="12,000" />
        <Campo etiqueta="Quién" value={quien} onChange={(e) => setQuien(e.target.value)} maxLength={200} placeholder="Aseguradora o dependencia" />
      </div>
      <Campo etiqueta="Nota" value={nota} onChange={(e) => setNota(e.target.value)} maxLength={2000} />
      <Pie ocupado={ocupado} error={error} onCerrar={onCerrar} />
    </form>
  );
}

/** «Ya lo renové»: lo marca pagado y pide cuándo vence el siguiente (la fecha la dice la persona). */
export function HojaRenovar({ areaId, auto, tramite, abierto, onCerrar }: { areaId: string; auto: FilaDeAuto; tramite: FichaDeTramite; abierto: boolean; onCerrar: () => void }) {
  return (
    <Hoja abierto={abierto} onCerrar={onCerrar} titulo="Ya lo renové">
      <FormularioRenovar areaId={areaId} auto={auto} tramite={tramite} onCerrar={onCerrar} />
    </Hoja>
  );
}
function FormularioRenovar({ areaId, auto, tramite, onCerrar }: { areaId: string; auto: FilaDeAuto; tramite: FichaDeTramite; onCerrar: () => void }) {
  const [fecha, setFecha] = useState(hoyLocal());
  const [costo, setCosto] = useState(tramite.costo ?? "");
  const [siguiente, setSiguiente] = useState("");
  const [ignoro, setIgnoro] = useState(false);
  const f = useFinanzas({ area: areaId, clave: "gastos", concepto: tramite.nombre ?? tramite.tipo, monto: costo, moneda: auto.moneda, fecha });
  const { ocupado, error, enviar } = useEnvio(onCerrar);
  const guardar = (e: FormEvent) =>
    enviar(e, async () => {
      if (!ignoro && !siguiente) throw new Error("Di cuándo vence el siguiente, o marca que todavía no lo sabes.");
      const r = await escribir<{ en_finanzas?: EnFinanzas | null }>("auto.cumplir_tramite", { area: areaId, auto: auto.auto, tramite: tramite.tramite, fecha, ...(costo.trim() ? { costo: costo.trim(), ...f.campo() } : {}), ...(!ignoro && siguiente ? { siguiente_vence: siguiente } : {}) });
      return `«${tramite.nombre ?? tramite.tipo}» renovado${dicho(r)}`;
    });
  return (
    <form className="auto-form" onSubmit={(e) => void guardar(e)}>
      <p className="auto-chica">{tramite.nombre ?? tramite.tipo}</p>
      <Campo etiqueta="Lo hiciste el" type="date" value={fecha} max={hoyLocal()} onChange={(e) => setFecha(e.target.value)} />
      <Campo etiqueta="Lo que costó" inputMode="decimal" value={costo} onChange={(e) => setCosto(e.target.value)} placeholder="12,000" ayuda="Si lo pones, queda también en los gastos del auto." />
      {costo.trim() && <CasillaDeFinanzas f={f} area={areaId} />}
      <Campo etiqueta="¿Cuándo vence el siguiente?" type="date" value={siguiente} min={fecha} disabled={ignoro} onChange={(e) => setSiguiente(e.target.value)} />
      <label className="auto-casilla">
        <input type="checkbox" checked={ignoro} onChange={(e) => setIgnoro(e.target.checked)} /> Todavía no lo sé
      </label>
      <Pie ocupado={ocupado} error={error} onCerrar={onCerrar} guardar="Ya lo renové" />
    </form>
  );
}

// ---------- un gasto ----------

export function HojaDeGasto({ areaId, auto, abierto, onCerrar }: { areaId: string; auto: FilaDeAuto; abierto: boolean; onCerrar: () => void }) {
  return (
    <Hoja abierto={abierto} onCerrar={onCerrar} titulo="Anotar un gasto">
      <FormularioDeGasto areaId={areaId} auto={auto} onCerrar={onCerrar} />
    </Hoja>
  );
}
function FormularioDeGasto({ areaId, auto, onCerrar }: { areaId: string; auto: FilaDeAuto; onCerrar: () => void }) {
  const [que, setQue] = useState("Lavado");
  const [costo, setCosto] = useState("");
  const [fecha, setFecha] = useState(hoyLocal());
  const [km, setKm] = useState("");
  const [nota, setNota] = useState("");
  const huella = useRef(crypto.randomUUID());
  const f = useFinanzas({ area: areaId, clave: "gastos", concepto: que, monto: costo, moneda: auto.moneda, fecha });
  const { ocupado, error, enviar } = useEnvio(onCerrar);
  const guardar = (e: FormEvent) =>
    enviar(e, async () => {
      if (!costo.trim()) throw new Error("Pon cuánto costó.");
      const k = aKm(km);
      const r = await escribir<{ en_finanzas?: EnFinanzas | null }>("auto.anotar_gasto_auto", { area: areaId, auto: auto.auto, que, costo: costo.trim(), fecha, ...(k !== undefined ? { km: k } : {}), ...(nota.trim() ? { nota: nota.trim() } : {}), huella: huella.current, ...f.campo() });
      return `Gasto anotado${dicho(r)}`;
    });
  return (
    <form className="auto-form" onSubmit={(e) => void guardar(e)}>
      <div className="auto-dos-campos">
        <Selector etiqueta="Qué fue" value={que} onChange={(e) => setQue(e.target.value)}>
          {QUE_GASTOS.map((q) => (
            <option key={q}>{q}</option>
          ))}
        </Selector>
        <Campo etiqueta="Cuánto costó" inputMode="decimal" value={costo} onChange={(e) => setCosto(e.target.value)} placeholder="120" />
      </div>
      <div className="auto-dos-campos">
        <Campo etiqueta="Cuándo" type="date" value={fecha} max={hoyLocal()} onChange={(e) => setFecha(e.target.value)} />
        <Campo etiqueta="Kilómetros (opcional)" inputMode="numeric" value={km} onChange={(e) => setKm(e.target.value)} />
      </div>
      <Campo etiqueta="Nota" value={nota} onChange={(e) => setNota(e.target.value)} maxLength={2000} />
      <CasillaDeFinanzas f={f} area={areaId} />
      <Pie ocupado={ocupado} error={error} onCerrar={onCerrar} guardar="Anotar gasto" />
    </form>
  );
}

