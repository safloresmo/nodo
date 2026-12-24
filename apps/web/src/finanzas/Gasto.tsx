import { type FormEvent, useEffect, useMemo, useRef, useState } from "react";
import { centsToPesos } from "@nodo/core";
import { ErrorDeAccion, accion, useAccion } from "../lib/api.ts";
import { hoyLocal, montoTexto } from "../lib/formato.ts";
import { reducirFoto, subirTicket, vistaPrevia } from "../lib/fotoDeTicket.ts";
import { PALABRA, estaOculto } from "../lib/oculto.ts";
import { type Area } from "../marco/areas.tsx";
import { type FraseLeida, categoriaAprendida, leerFrase } from "@nodo/finanzas/frase";
import { type Cosas, OpcionesDeCosas, deQueEs } from "../dinero/Conexion.tsx";
import { useAviso } from "../ui/Aviso.tsx";
import { Campo, Selector } from "../ui/Campo.tsx";
import { Dialogo } from "../ui/Dialogo.tsx";
import { dejarParaDespues } from "../sinconexion/motor.ts";
import { Cancelada, useDinero } from "./dinero.tsx";
import "./finanzas.css";

interface Datos {
  cuentas: { cuenta: string; nombre: string; clase: string; moneda: string; tanda?: boolean }[];
  categorias_disponibles: { categoria: string; nombre: string; tipo: string | null }[];
}
const ULTIMA = "nodo.finanzas.cuenta";

/** Captura rápida de un gasto: con el monto y el concepto basta; la cuenta que se usó la última vez va primero. */
export function Gasto({ area, clase: claseInicial, concepto, frase, desde, alCerrar, alGuardar }: { area: Area; clase?: "gasto" | "ingreso" | undefined; concepto?: string | undefined; frase?: string | undefined; desde?: FraseLeida | undefined; alCerrar: () => void; alGuardar: () => void }) {
  const datos = useAccion<Datos>("finanzas.resumen", { area: area.area, campos: ["cuentas", "categorias_disponibles"] });
  const movimientos = area.colecciones.find((c) => c.clave === "movimientos")?.coleccion;
  // lo último capturado con cada comercio sugiere su categoría (vienen del más nuevo al más viejo)
  const previos = useAccion<{ registros: { datos: { concepto?: string; categoria?: string } }[] }>(movimientos ? "nucleo.leer_registros" : null, { coleccion: movimientos, campos: ["concepto", "categoria"], limite: 100 });
  // el título sigue a «Es un»: si se cambia a Ingreso, la hoja deja de decir Gasto
  const [clase, setClase] = useState<"gasto" | "ingreso">(claseInicial ?? desde?.clase ?? "gasto");
  return (
    <Dialogo abierto onCerrar={alCerrar} titulo={clase === "ingreso" ? "Ingreso" : "Gasto"} clase="captura">
      {datos.error ? (
        <div className="estado" role="alert">
          <p>{datos.error.message}</p>
          <button type="button" className="boton" onClick={alCerrar}>
            Cerrar
          </button>
        </div>
      ) : !datos.datos ? (
        <p className="gris">Cargando tus cuentas…</p>
      ) : (
        <Formulario area={area} datos={datos.datos} claseInicial={claseInicial} alClase={setClase} concepto={concepto} frase={frase} desde={desde} previos={previos.datos?.registros.map((r) => r.datos) ?? []} alCerrar={alCerrar} alGuardar={alGuardar} />
      )}
    </Dialogo>
  );
}

function Formulario({ area, datos, claseInicial, alClase, concepto: inicial, frase: fraseInicial, desde, previos, alCerrar, alGuardar }: { area: Area; datos: Datos; claseInicial?: "gasto" | "ingreso" | undefined; alClase: (c: "gasto" | "ingreso") => void; concepto?: string | undefined; frase?: string | undefined; desde?: FraseLeida | undefined; previos: { concepto?: string; categoria?: string }[]; alCerrar: () => void; alGuardar: () => void }) {
  const avisar = useAviso();
  const [dinero, dialogo] = useDinero();
  const cuentas = useMemo(() => {
    const ultima = localStorage.getItem(ULTIMA);
    return [...datos.cuentas.filter((c) => c.clase !== "inversion" && c.clase !== "retiro" && !c.tanda)].sort((a, b) => Number(b.cuenta === ultima) - Number(a.cuenta === ultima));
  }, [datos.cuentas]);
  const leer = (texto: string) => leerFrase(texto, { hoy: hoyLocal(), cuentas: cuentas.map((c) => ({ cuenta: c.cuenta, nombre: c.nombre })), categorias: datos.categorias_disponibles, movimientos: previos });
  // sin cuenta en la frase va la de la última vez; si coinciden dos, se elige a mano
  const cuentaDe = (l: FraseLeida) => (l.cuenta ? (cuentas.some((c) => c.cuenta === l.cuenta) ? l.cuenta : "") : l.cuentaDudosa ? "" : (cuentas[0]?.cuenta ?? ""));
  // «desde» es una frase ya leída (por ejemplo, otra vez un movimiento): llena la hoja por el mismo camino
  const [leida] = useState(() => desde ?? (fraseInicial?.trim() ? leer(fraseInicial) : null));
  const [frase, setFrase] = useState(fraseInicial ?? "");
  const [dudas, setDudas] = useState<string[]>(leida?.dudas ?? []);
  const [clase, setClase] = useState<"gasto" | "ingreso">(leida?.clase ?? claseInicial ?? "gasto");
  useEffect(() => alClase(clase), [clase, alClase]);
  const [monto, setMonto] = useState(leida?.monto ? centsToPesos(leida.monto) : "");
  const [concepto, setConcepto] = useState(leida ? (leida.concepto ?? "") : (inicial ?? ""));
  const [cuenta, setCuenta] = useState(leida ? cuentaDe(leida) : (cuentas[0]?.cuenta ?? ""));
  const [categoria, setCategoria] = useState(leida?.categoria ?? "");
  const [elegidaAMano, setElegidaAMano] = useState(desde?.categoria != null);
  const [fecha, setFecha] = useState(leida?.fecha ?? hoyLocal());
  const [esDe, setEsDe] = useState("");
  const cosas = useAccion<Cosas>("finanzas.cosas_para_conectar", { area: area.area });
  const [error, setError] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  const [ticket, setTicket] = useState<{ foto: Blob; nombre: string; vista: string } | null>(null);
  const [leyendoTicket, setLeyendoTicket] = useState(false);
  const entradaTicket = useRef<HTMLInputElement>(null);
  // un mismo toque dos veces no duplica el gasto: la huella viaja con el formulario
  const huella = useRef(`web|${crypto.randomUUID()}`);
  const monedaDe = cuentas.find((c) => c.cuenta === cuenta)?.moneda;

  async function elegirTicket(archivo: File | undefined) {
    if (!archivo) return;
    setLeyendoTicket(true);
    setError(null);
    try {
      const foto = await reducirFoto(archivo);
      setTicket({ foto, nombre: archivo.name, vista: await vistaPrevia(foto) });
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudo abrir esa imagen.");
    } finally {
      setLeyendoTicket(false);
      if (entradaTicket.current) entradaTicket.current.value = "";
    }
  }

  useEffect(() => {
    if (elegidaAMano || !concepto.trim()) return;
    const id = datos.categorias_disponibles.find((c) => c.categoria === categoriaAprendida(concepto, previos))?.categoria;
    if (id) setCategoria(id);
  }, [concepto, previos, elegidaAMano, datos.categorias_disponibles]);

  function escribirFrase(texto: string) {
    setFrase(texto);
    if (!texto.trim()) return setDudas([]);
    const l = leer(texto);
    setClase(l.clase);
    setMonto(l.monto ? centsToPesos(l.monto) : "");
    setConcepto(l.concepto ?? "");
    setCuenta(cuentaDe(l));
    setCategoria(l.categoria ?? "");
    setElegidaAMano(false);
    setFecha(l.fecha ?? hoyLocal());
    setDudas(l.dudas);
  }
  const faltan = [!monto && "el monto", !concepto.trim() && "en qué fue", !cuenta && "la cuenta"].filter(Boolean);

  async function guardar(ev: FormEvent) {
    ev.preventDefault();
    if (!monto.trim() || !concepto.trim()) return setError("Escribe el monto y en qué fue.");
    setEnviando(true);
    setError(null);
    const entrada = {
      area: area.area,
      cuenta,
      monto: monto.trim(),
      concepto: concepto.trim(),
      fecha,
      ...(categoria ? { categoria } : {}),
      ...(clase === "ingreso" ? { clase } : esDe ? { es_de: deQueEs(esDe) } : {}),
      huella: huella.current,
      motivo: "captura rápida desde la web",
    };
    try {
      const r = await dinero<{ movimiento: string; saldo: string; posible_repetido: boolean; renglon: string | null }>("finanzas.registrar_movimiento", entrada);
      localStorage.setItem(ULTIMA, cuenta);
      // la foto sube después de registrar, con el id del movimiento; si falla, el gasto ya quedó guardado
      let foto = "";
      if (ticket) {
        try {
          await subirTicket(r.movimiento, ticket.foto);
          foto = ". Foto del ticket guardada";
        } catch (x) {
          foto = `. Pero la foto del ticket no se guardó (${(x as Error).message}): ábrelo y agrégala de nuevo`;
        }
      }
      alCerrar();
      alGuardar();
      const renglon = r.renglon;
      avisar(
        `${clase === "ingreso" ? "Ingreso" : "Gasto"} registrado. Saldo de ${cuentas.find((c) => c.cuenta === cuenta)?.nombre}: ${estaOculto() ? PALABRA : montoTexto(r.saldo)}${r.posible_repetido ? ". Ojo: ya había uno igual" : ""}${foto}`,
        renglon
          ? async () => {
              try {
                await accion("nucleo.deshacer", { renglon, motivo: "deshecho desde la web" });
                alGuardar();
                avisar(clase === "ingreso" ? "Ingreso deshecho" : "Gasto deshecho");
              } catch (e) {
                avisar((e as Error).message);
              }
            }
          : undefined,
      );
    } catch (e) {
      setEnviando(false);
      if (e instanceof Cancelada) return;
      // sin conexión: queda por enviar (con la misma huella) y sale solo al volver la señal
      if (e instanceof ErrorDeAccion && e.codigo === "no_disponible") {
        try {
          const centavos = Math.round(Number(monto.trim().replace(/[$,\s]/g, "")) * 100);
          await dejarParaDespues("finanzas.registrar_movimiento", entrada, { titulo: concepto.trim(), detalle: cuentas.find((c) => c.cuenta === cuenta)?.nombre, ...(Number.isFinite(centavos) && centavos ? { monto: clase === "ingreso" ? Math.abs(centavos) : -Math.abs(centavos) } : {}) });
          localStorage.setItem(ULTIMA, cuenta);
          alCerrar();
          return avisar(`Sin conexión: el ${clase} se enviará cuando vuelva la señal${ticket ? ". La foto del ticket no se guardó: agrégala después desde el movimiento" : ""}`);
        } catch (x) {
          return setError((x as Error).message);
        }
      }
      setError(e instanceof ErrorDeAccion ? e.message : "No se pudo guardar.");
    }
  }

  return (
    <form onSubmit={guardar} noValidate>
      {error && (
        <p className="error-formulario" role="alert">
          {error}
        </p>
      )}
      <Campo etiqueta={clase === "ingreso" ? "Escribe el ingreso, como: nómina 12000 nu" : "Escribe el gasto, como: súper 350 nu"} autoComplete="off" value={frase} onChange={(e) => escribirFrase(e.target.value)} ayuda={frase.trim() ? [...dudas, faltan.length ? `Falta ${faltan.join(", ")}: llénalo abajo.` : ""].filter(Boolean).join(" ") || "Revisa lo de abajo y toca Registrar." : "Se llena la hoja de abajo; tú confirmas."} />
      <Campo etiqueta={`Monto${monedaDe ? ` (${monedaDe})` : ""}`} inputMode="decimal" autoComplete="off" autoFocus={!fraseInicial || !monto} placeholder="0.00" value={monto} onChange={(e) => setMonto(e.target.value)} className="monto-gasto" />
      <Campo etiqueta="¿En qué fue?" autoComplete="off" value={concepto} onChange={(e) => setConcepto(e.target.value)} />
      <Selector etiqueta="Es un" value={clase} onChange={(e) => setClase(e.target.value as "gasto" | "ingreso")}>
        <option value="gasto">Gasto</option>
        <option value="ingreso">Ingreso</option>
      </Selector>
      <Selector etiqueta="Cuenta" value={cuenta} onChange={(e) => setCuenta(e.target.value)}>
        {!cuenta && <option value="">Elige una cuenta</option>}
        {cuentas.map((c) => (
          <option key={c.cuenta} value={c.cuenta}>
            {c.nombre}
          </option>
        ))}
      </Selector>
      <Selector etiqueta="Categoría" value={categoria} onChange={(e) => (setCategoria(e.target.value), setElegidaAMano(true))}>
        <option value="">Sin categoría</option>
        {datos.categorias_disponibles.filter((c) => (clase === "ingreso" ? c.tipo !== "gasto" : c.tipo !== "ingreso")).map((c) => (
          <option key={c.categoria} value={c.categoria}>
            {c.nombre}
          </option>
        ))}
      </Selector>
      {clase === "gasto" && !!cosas.datos?.areas.length && (
        <Selector etiqueta="¿De qué es?" value={esDe} onChange={(e) => setEsDe(e.target.value)} {...(esDe ? { ayuda: "Queda anotado también allá, conectado." } : {})}>
          <option value="">De nada en particular</option>
          <OpcionesDeCosas areas={cosas.datos.areas} />
        </Selector>
      )}
      <Campo etiqueta="Fecha" type="date" value={fecha} onChange={(e) => setFecha(e.target.value)} />
      <div className="ticket-foto">
        {ticket && (
          <div className="ticket-elegido">
            <img src={ticket.vista} alt="" />
            <span>{ticket.nombre}</span>
          </div>
        )}
        <div className="acciones-registro">
          <button type="button" className="boton ticket-boton" disabled={leyendoTicket || enviando} onClick={() => entradaTicket.current?.click()}>
            {leyendoTicket ? "Preparando la foto…" : ticket ? "Cambiar la foto del ticket" : "Agregar foto del ticket"}
          </button>
          {ticket && (
            <button type="button" className="boton ticket-boton" disabled={enviando} onClick={() => setTicket(null)}>
              Quitar la foto
            </button>
          )}
          <input ref={entradaTicket} type="file" accept="image/*" hidden onChange={(e) => void elegirTicket(e.currentTarget.files?.[0])} />
        </div>
      </div>
      <div className="acciones">
        <button type="button" className="boton" onClick={alCerrar}>
          Cancelar
        </button>
        <button type="submit" className="boton pri" disabled={enviando || !cuenta}>
          {enviando ? "Guardando…" : "Registrar"}
        </button>
      </div>
      {dialogo}
    </form>
  );
}
