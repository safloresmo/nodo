import { type FormEvent, useState } from "react";
import { ErrorDeAccion, accion } from "../lib/api.ts";
import { useAreas } from "../marco/areas.tsx";
import { Campo } from "../ui/Campo.tsx";
import { Dialogo } from "../ui/Dialogo.tsx";

/** «Súper de la semana» pasa a `super_de_la_semana`: la clave de una colección es para siempre y sin acentos. */
const claveDe = (nombre: string): string => {
  const base = nombre.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "");
  return /^[a-z]/.test(base) ? base.slice(0, 40) : `lista_${base}`.replace(/_$/, "");
};

/** El camino corto de un área vacía: una colección con un texto y una casilla, y un tablero que la muestra. */
export function EmpezarConLista({ areaId, abierto, alCerrar, alCrear }: { areaId: string; abierto: boolean; alCerrar: () => void; alCrear: (tablero: string) => void }) {
  const { recargar } = useAreas();
  const [nombre, setNombre] = useState("Lista");
  const [error, setError] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);

  async function crear(e: FormEvent) {
    e.preventDefault();
    const limpio = nombre.trim();
    if (!limpio) return setError("Escribe un nombre para la lista.");
    setOcupado(true);
    setError(null);
    try {
      const motivo = "lista creada desde la web";
      const { coleccion } = await accion<{ coleccion: string }>("nucleo.crear_coleccion", {
        area: areaId,
        clave: claveDe(limpio),
        nombre: limpio,
        campos: { cosa: { tipo: "texto", requerido: true, etiqueta: "Nombre" }, hecho: { tipo: "booleano", etiqueta: "Hecho" } },
        motivo,
      });
      const { tablero } = await accion<{ tablero: string }>("nucleo.crear_tablero", {
        area: areaId,
        nombre: limpio,
        definicion: { bloques: [{ id: "lista", tipo: "lista", opciones: { titulo: limpio, coleccion, campos: ["cosa", "hecho"], limite: 50 } }] },
        motivo,
      });
      await recargar();
      setNombre("Lista");
      alCrear(tablero);
    } catch (err) {
      setError(err instanceof ErrorDeAccion ? (err.codigo === "repetido" ? "Ya hay una lista con ese nombre en esta área. Elige otro." : err.message) : "No se pudo crear la lista.");
    }
    setOcupado(false);
  }

  return (
    <Dialogo abierto={abierto} onCerrar={alCerrar} titulo="Empezar con una lista">
      <form onSubmit={crear} noValidate>
        <p>Crea una lista donde apuntas cosas y las marcas como hechas, con su pantalla ya armada. Después puedes cambiarla.</p>
        <Campo etiqueta="Nombre de la lista" value={nombre} onChange={(e) => setNombre(e.target.value)} maxLength={80} autoComplete="off" error={error} ayuda="Por ejemplo, «Súper» o «Pendientes»." autoFocus />
        <div className="acciones">
          <button type="button" className="boton" onClick={alCerrar}>
            Cancelar
          </button>
          <button type="submit" className="boton pri" disabled={ocupado}>
            {ocupado ? "Creando…" : "Crear lista"}
          </button>
        </div>
      </form>
    </Dialogo>
  );
}
