import { type FormEvent, useEffect, useMemo, useRef, useState } from "react";
import { ErrorDeAccion, accion, useAccion } from "../lib/api.ts";
import { hoyLocal } from "../lib/formato.ts";
import { PALABRA, estaOculto } from "../lib/oculto.ts";
import { type Area } from "../marco/areas.tsx";
import { normalizar } from "../paleta/contexto.ts";
import { useAviso } from "../ui/Aviso.tsx";
import { Campo, Selector } from "../ui/Campo.tsx";
import { Dialogo } from "../ui/Dialogo.tsx";
import { dejarParaDespues } from "../sinconexion/motor.ts";
import { Cancelada, useDinero } from "./dinero.tsx";
import "./finanzas.css";

interface Datos {
  cuentas: { cuenta: string; nombre: string; clase: string; moneda: string }[];
  categorias_disponibles: { categoria: string; nombre: string; tipo: string | null }[];
}
const ULTIMA = "nodo.finanzas.cuenta";

/** Captura rápida de un gasto: con el monto y el concepto basta; la cuenta que se usó la última vez va primero. */
export function Gasto({ area, concepto, alCerrar, alGuardar }: { area: Area; concepto?: string | undefined; alCerrar: () => void; alGuardar: () => void }) {
  const datos = useAccion<Datos>("finanzas.resumen", { area: area.area, campos: ["cuentas", "categorias_disponibles"] });
  const movimientos = area.colecciones.find((c) => c.clave === "movimientos")?.coleccion;
  // lo último capturado con cada concepto sugiere su categoría
  const previos = useAccion<{ registros: { datos: { concepto?: string; categoria?: string } }[] }>(movimientos ? "nucleo.leer_registros" : null, { coleccion: movimientos, campos: ["concepto", "categoria"], limite: 100 });
  return (
    <Dialogo abierto onCerrar={alCerrar} titulo="Gasto" clase="captura">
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
        <Formulario area={area} datos={datos.datos} concepto={concepto} previos={previos.datos?.registros.map((r) => r.datos) ?? []} alCerrar={alCerrar} alGuardar={alGuardar} />
      )}
    </Dialogo>
  );
}

function Formulario({ area, datos, concepto: inicial, previos, alCerrar, alGuardar }: { area: Area; datos: Datos; concepto?: string | undefined; previos: { concepto?: string; categoria?: string }[]; alCerrar: () => void; alGuardar: () => void }) {
  const avisar = useAviso();
  const [dinero, dialogo] = useDinero();
  const cuentas = useMemo(() => {
    const ultima = localStorage.getItem(ULTIMA);
    return [...datos.cuentas.filter((c) => c.clase !== "inversion" && c.clase !== "retiro")].sort((a, b) => Number(b.cuenta === ultima) - Number(a.cuenta === ultima));
  }, [datos.cuentas]);
  const [monto, setMonto] = useState("");
  const [concepto, setConcepto] = useState(inicial ?? "");
  const [cuenta, setCuenta] = useState(cuentas[0]?.cuenta ?? "");
  const [categoria, setCategoria] = useState("");
  const [elegidaAMano, setElegidaAMano] = useState(false);
  const [fecha, setFecha] = useState(hoyLocal());
  const [error, setError] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  // un mismo toque dos veces no duplica el gasto: la huella viaja con el formulario
  const huella = useRef(`web|${crypto.randomUUID()}`);
  const monedaDe = cuentas.find((c) => c.cuenta === cuenta)?.moneda;

  useEffect(() => {
    if (elegidaAMano || !concepto.trim()) return;
    const igual = previos.find((p) => p.concepto && normalizar(p.concepto) === normalizar(concepto) && p.categoria);
    const id = datos.categorias_disponibles.find((c) => c.categoria === igual?.categoria)?.categoria;
    if (id) setCategoria(id);
  }, [concepto, previos, elegidaAMano, datos.categorias_disponibles]);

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
      huella: huella.current,
      motivo: "captura rápida desde la web",
    };
    try {
      const r = await dinero<{ movimiento: string; saldo: string; posible_repetido: boolean; renglon: string | null }>("finanzas.registrar_movimiento", entrada);
      localStorage.setItem(ULTIMA, cuenta);
      alCerrar();
      alGuardar();
      const renglon = r.renglon;
      avisar(
        `Gasto registrado. Saldo de ${cuentas.find((c) => c.cuenta === cuenta)?.nombre}: ${estaOculto() ? PALABRA : r.saldo}${r.posible_repetido ? ". Ojo: ya había uno igual" : ""}`,
        renglon
          ? async () => {
              try {
                await accion("nucleo.deshacer", { renglon, motivo: "deshecho desde la web" });
                alGuardar();
                avisar("Gasto deshecho");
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
          await dejarParaDespues("finanzas.registrar_movimiento", entrada, { titulo: concepto.trim(), detalle: cuentas.find((c) => c.cuenta === cuenta)?.nombre, ...(Number.isFinite(centavos) && centavos ? { monto: -Math.abs(centavos) } : {}) });
          localStorage.setItem(ULTIMA, cuenta);
          alCerrar();
          return avisar("Sin conexión: el gasto se enviará cuando vuelva la señal");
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
      <Campo etiqueta={`Monto${monedaDe ? ` (${monedaDe})` : ""}`} inputMode="decimal" autoComplete="off" autoFocus placeholder="0.00" value={monto} onChange={(e) => setMonto(e.target.value)} className="monto-gasto" />
      <Campo etiqueta="¿En qué fue?" autoComplete="off" value={concepto} onChange={(e) => setConcepto(e.target.value)} />
      <Selector etiqueta="Cuenta" value={cuenta} onChange={(e) => setCuenta(e.target.value)}>
        {cuentas.map((c) => (
          <option key={c.cuenta} value={c.cuenta}>
            {c.nombre}
          </option>
        ))}
      </Selector>
      <Selector etiqueta="Categoría" value={categoria} onChange={(e) => (setCategoria(e.target.value), setElegidaAMano(true))}>
        <option value="">Sin categoría</option>
        {datos.categorias_disponibles.filter((c) => c.tipo !== "ingreso").map((c) => (
          <option key={c.categoria} value={c.categoria}>
            {c.nombre}
          </option>
        ))}
      </Selector>
      <Campo etiqueta="Fecha" type="date" value={fecha} onChange={(e) => setFecha(e.target.value)} />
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
