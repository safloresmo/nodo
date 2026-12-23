import { useMemo } from "react";
import { accion } from "../lib/api.ts";
import { useAreas } from "../marco/areas.tsx";
import { Ficha } from "../registros/Ficha.tsx";
import { useAviso } from "../ui/Aviso.tsx";

/** La hoja de un gasto ya anotado: corregirlo, quitarlo y ver o cambiar su conexión con Finanzas. Es la de cualquier registro. */
export function HojaDelGasto({ areaId, clave, registro, alCambiar, alCerrar }: { areaId: string; clave: string; registro: string; alCambiar: () => void; alCerrar: () => void }) {
  const area = useAreas().areas.find((a) => a.area === areaId);
  const coleccion = area?.colecciones.find((c) => c.clave === clave)?.coleccion;
  const avisar = useAviso();
  const pedida = useMemo(() => (coleccion ? { modo: "editar" as const, coleccion, registro, version: 0, valores: {} } : null), [coleccion, registro]);
  if (!pedida) return null;
  return (
    <Ficha
      pedida={pedida}
      escribe={area!.nivel !== "leer"}
      alCerrar={alCerrar}
      alConflicto={alCambiar}
      alHecho={(r) => {
        alCerrar();
        alCambiar();
        avisar(r.texto, r.renglon ? () => void accion("nucleo.deshacer", { renglon: r.renglon, motivo: "deshecho desde la web" }).then(alCambiar, (e: Error) => avisar(e.message)) : undefined);
      }}
    />
  );
}
