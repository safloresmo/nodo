import { type FormEvent, useState } from "react";
import { Link } from "wouter";
import { ErrorDeAccion, accion, useAccion } from "../lib/api.ts";
import { hoyLocal, mesDe, numero } from "../lib/formato.ts";
import { type Area } from "../marco/areas.tsx";
import { useNivel } from "../tablero/nivel.ts";
import { useAviso } from "../ui/Aviso.tsx";
import { Campo, Selector } from "../ui/Campo.tsx";
import { Dialogo } from "../ui/Dialogo.tsx";
import { Cargable } from "../ui/Estados.tsx";
import { Diana } from "./dibujos.tsx";
import { type Meta, aNumero, avisarCambioDeSalud, coleccionDe, useCambiosDeSalud, useResumen } from "./datos.ts";

export const TIPOS_DE_META: Record<string, { nombre: string; unidad: string }> = {
  peso: { nombre: "Peso", unidad: "kg" },
  calorias: { nombre: "Calorías al día", unidad: "kcal" },
  proteina: { nombre: "Proteína al día", unidad: "g" },
  carbohidratos: { nombre: "Carbohidratos al día", unidad: "g" },
  grasa: { nombre: "Grasa al día", unidad: "g" },
  fuerza_semana: { nombre: "Días de fuerza por semana", unidad: "días" },
  pasos: { nombre: "Pasos por día", unidad: "pasos" },
  sueno_horas: { nombre: "Horas de sueño", unidad: "h" },
};

interface Reg {
  registro: string;
  version: number;
  datos: { tipo?: string; valor?: number; inicio?: number | null; desde?: string | null; hasta?: string | null };
}

/** Las metas del área: cada una con su avance, y alta, cambio y baja para quien puede escribir. */
export function Metas({ area }: { area: Area }) {
  const coleccion = coleccionDe(area, "metas");
  const { escribe } = useNivel(area.area);
  const lista = useAccion<{ registros: Reg[] }>(coleccion ? "nucleo.leer_registros" : null, { coleccion, campos: ["tipo", "valor", "inicio", "desde", "hasta"], limite: 50 });
  const avances = useResumen<{ metas: Meta[] }>(area.area, ["metas"]);
  useCambiosDeSalud(lista.recargar);
  const [editando, setEditando] = useState<Reg | "nueva" | null>(null);
  return (
    <>
      <Cargable lectura={lista} que="tus metas">
        {({ registros: todos }) => {
          // la propuesta de comida deja una meta nueva por semana: aquí solo la que rige y las que vienen
          const hoy = hoyLocal();
          const registros = todos.filter((r) => !todos.some((o) => o !== r && o.datos.tipo === r.datos.tipo && (o.datos.desde ?? "") > (r.datos.desde ?? "") && (o.datos.desde ?? "") <= hoy));
          return registros.length === 0 ? (
            <div className="sal-vacio">
              <Diana />
              <div>
                <h3>Sin metas todavía</h3>
                <p>Una meta le da sentido a las gráficas: tu peso objetivo, las calorías de cada día, cuántos días de fuerza por semana.</p>
                {escribe && (
                  <div className="sal-metas-botones">
                    <button type="button" className="boton pri" onClick={() => setEditando("nueva")}>
                      Añadir una meta
                    </button>
                    <Link href={`/a/${area.area}/salud/meta-de-comida`} className="boton enlace-boton">
                      Tu meta de comida
                    </Link>
                  </div>
                )}
              </div>
            </div>
          ) : (
            <ul className="sal-metas">
              {registros.map((r) => {
                const t = TIPOS_DE_META[r.datos.tipo ?? ""];
                const a = avances.datos?.metas.find((m) => m.meta === r.registro);
                return (
                  <li key={r.registro}>
                    <div className="sal-meta-cab">
                      <strong>{t?.nombre ?? r.datos.tipo}</strong>
                      <span>
                        {numero(r.datos.valor ?? 0)} {t?.unidad}
                      </span>
                      {escribe && (
                        <button type="button" className="boton" onClick={() => setEditando(r)} aria-label={`Cambiar la meta de ${t?.nombre ?? r.datos.tipo}`}>
                          Cambiar
                        </button>
                      )}
                    </div>
                    {a && a.avance !== null && (
                      <div className="sal-barra" role="img" aria-label={`${a.nombre}: ${a.avance} por ciento`}>
                        <span style={{ transform: `scaleX(${a.avance / 100})` }} />
                      </div>
                    )}
                    {a && <small className="gris">{a.nombre}{a.fecha_estimada ? ` · a este ritmo, hacia ${mesDe(a.fecha_estimada)}` : ""}</small>}
                  </li>
                );
              })}
            </ul>
          );
        }}
      </Cargable>
      {escribe && (lista.datos?.registros.length ?? 0) > 0 && (
        <div className="sal-metas-botones">
          <button type="button" className="boton pri" onClick={() => setEditando("nueva")}>
            Añadir una meta
          </button>
          <Link href={`/a/${area.area}/salud/meta-de-comida`} className="boton enlace-boton">
            Tu meta de comida
          </Link>
        </div>
      )}
      {editando && coleccion && <FormularioDeMeta coleccion={coleccion} meta={editando === "nueva" ? null : editando} alCerrar={() => setEditando(null)} />}
    </>
  );
}

/** Un botón que abre el alta de una meta de cierto tipo (por ejemplo, desde un estado vacío). */
export function BotonDeMeta({ area, tipo, texto }: { area: Area; tipo: string; texto: string }) {
  const coleccion = coleccionDe(area, "metas");
  const { escribe } = useNivel(area.area);
  const [abierto, setAbierto] = useState(false);
  if (!coleccion || !escribe) return null;
  return (
    <>
      <button type="button" className="boton pri" onClick={() => setAbierto(true)}>
        {texto}
      </button>
      {abierto && <FormularioDeMeta coleccion={coleccion} meta={null} tipoInicial={tipo} alCerrar={() => setAbierto(false)} />}
    </>
  );
}

function FormularioDeMeta({ coleccion, meta, tipoInicial, alCerrar }: { coleccion: string; meta: Reg | null; tipoInicial?: string; alCerrar: () => void }) {
  const avisar = useAviso();
  const [tipo, setTipo] = useState(meta?.datos.tipo ?? tipoInicial ?? "peso");
  const [valor, setValor] = useState(meta?.datos.valor != null ? String(meta.datos.valor) : "");
  const [inicio, setInicio] = useState(meta?.datos.inicio != null ? String(meta.datos.inicio) : "");
  const [hasta, setHasta] = useState(meta?.datos.hasta ?? "");
  const [error, setError] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const previas = useAccion<{ registros: Reg[] }>("nucleo.leer_registros", { coleccion, campos: ["tipo", "valor", "inicio", "desde", "hasta"], limite: 50 });
  const repetida = !meta && previas.datos?.registros.some((r) => r.datos.tipo === tipo);

  async function guardar(ev: FormEvent) {
    ev.preventDefault();
    if (repetida) return setError("Ya tienes una meta de ese tipo: cámbiala en vez de añadir otra.");
    const v = aNumero(valor);
    if (v === null || v <= 0) return setError("Escribe la meta como un número mayor que cero.");
    const i0 = inicio.trim() ? aNumero(inicio) : null;
    const i = i0 === null ? null : Math.round(i0 * 10) / 10;
    if (inicio.trim() && i0 === null) return setError("El punto de partida es un número.");
    setOcupado(true);
    setError(null);
    try {
      const datos = { tipo, valor: v, ...(tipo === "peso" && i !== null ? { inicio: i } : {}), ...(hasta ? { hasta } : {}), ...(meta?.datos.desde ? { desde: meta.datos.desde } : {}) };
      const r = meta
        ? await accion<{ renglon: string | null }>("nucleo.cambiar_registro", { coleccion, registro: meta.registro, version: meta.version, campos: datos, motivo: "meta cambiada desde la web" })
        : await accion<{ renglon: string | null }>("nucleo.crear_registro", { coleccion, datos, motivo: "meta creada desde la web", huella: `web|${crypto.randomUUID()}` });
      alCerrar();
      avisarCambioDeSalud();
      avisar(meta ? "Meta cambiada" : "Meta guardada", r.renglon ? async () => { await accion("nucleo.deshacer", { renglon: r.renglon, motivo: "deshecho desde la web" }).catch((e: Error) => avisar(e.message)); avisarCambioDeSalud(); } : undefined);
    } catch (e) {
      setOcupado(false);
      setError(e instanceof ErrorDeAccion ? e.message : "No se pudo guardar.");
    }
  }

  async function quitar() {
    if (!meta) return;
    setOcupado(true);
    try {
      const r = await accion<{ renglon: string | null }>("nucleo.archivar_registro", { coleccion, registro: meta.registro, version: meta.version, motivo: "meta quitada desde la web" });
      alCerrar();
      avisarCambioDeSalud();
      avisar("Meta quitada", r.renglon ? async () => { await accion("nucleo.deshacer", { renglon: r.renglon, motivo: "deshecho desde la web" }).catch((e: Error) => avisar(e.message)); avisarCambioDeSalud(); } : undefined);
    } catch (e) {
      setOcupado(false);
      setError(e instanceof ErrorDeAccion ? e.message : "No se pudo quitar.");
    }
  }

  return (
    <Dialogo abierto onCerrar={alCerrar} titulo={meta ? "Cambiar la meta" : "Nueva meta"} clase="captura captura-salud" area="salud">
      <form onSubmit={guardar} noValidate>
        {error && (
          <p className="error-formulario" role="alert">
            {error}
          </p>
        )}
        <Selector etiqueta="Qué quieres lograr" value={tipo} disabled={!!meta} error={repetida ? "Ya tienes una meta de este tipo: cámbiala." : null} onChange={(e) => setTipo(e.target.value)}>
          {Object.entries(TIPOS_DE_META).map(([k, t]) => (
            <option key={k} value={k}>
              {t.nombre}
            </option>
          ))}
        </Selector>
        <Campo etiqueta={`Meta (${TIPOS_DE_META[tipo]?.unidad})`} inputMode="decimal" autoFocus value={valor} onChange={(e) => setValor(e.target.value)} />
        {tipo === "peso" && <Campo etiqueta="Peso de partida (kg)" inputMode="decimal" ayuda="Opcional: sin él se toma tu primer pesaje." value={inicio} onChange={(e) => setInicio(e.target.value)} />}
        <Campo etiqueta="Fecha límite" type="date" value={hasta} onChange={(e) => setHasta(e.target.value)} ayuda="Opcional." />
        <div className="acciones">
          {meta && (
            <button type="button" className="boton" disabled={ocupado} onClick={() => void quitar()}>
              Quitar
            </button>
          )}
          <button type="button" className="boton" onClick={alCerrar}>
            Cancelar
          </button>
          <button type="submit" className="boton pri" disabled={ocupado}>
            {ocupado ? "Guardando…" : "Guardar"}
          </button>
        </div>
      </form>
    </Dialogo>
  );
}
