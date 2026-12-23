import { useAccion } from "../lib/api.ts";
import { ProveedorDeFormas } from "../bloques/forma.tsx";
import { Registros } from "../registros/Registros.tsx";
import { type Vista, Rejilla } from "../tablero/PaginaDeArea.tsx";
import { useNivel } from "../tablero/nivel.ts";
import { Cargando, ErrorCarga } from "../ui/Estados.tsx";
import { useCambiosDeSalud } from "./datos.ts";

/**
 * Un tablero del área con las gráficas del catálogo, calculado por el módulo. `sin` esconde bloques que hoy dirían
 * algo falso (una tendencia sin datos suficientes) y el resto de la página explica por qué.
 */
export function TableroDeSalud({ areaId, nombre, sin = [] }: { areaId: string; nombre: string; sin?: string[] }) {
  const nivel = useNivel(areaId);
  const lista = useAccion<{ tableros: { tablero: string; nombre: string }[] }>("nucleo.listar_tableros", { area: areaId });
  const id = lista.datos?.tableros.find((t) => t.nombre === nombre)?.tablero;
  const vista = useAccion<Vista>(id ? "salud.ver_tablero_salud" : null, { tablero: id });
  useCambiosDeSalud(vista.recargar);

  if (lista.error) return <ErrorCarga que="los tableros" error={lista.error} reintentar={lista.recargar} />;
  if (!lista.datos) return <Cargando que="las gráficas" />;
  if (!id) return null;
  if (vista.error) return <ErrorCarga que="las gráficas" error={vista.error} reintentar={vista.recargar} />;
  if (!vista.datos) return <Cargando que="las gráficas" />;
  const d = vista.datos;
  const bloques = d.definicion.bloques.filter((b) => !sin.includes(b.id));
  // todo lo del tablero ya lo dice la página: no es un tablero vacío
  if (d.definicion.bloques.length > 0 && bloques.length === 0) return null;
  const mostrar: Vista = { ...d, definicion: { ...d.definicion, bloques, orden_movil: (d.definicion.orden_movil ?? []).filter((x) => !sin.includes(x)) } };
  return (
    <Registros recargar={vista.recargar} escribe={nivel.escribe}>
      <ProveedorDeFormas tablero={d.tablero} version={d.version} puedeDefinir={false} recargar={vista.recargar}>
        <Rejilla key={d.tablero} vista={mostrar} />
      </ProveedorDeFormas>
    </Registros>
  );
}
