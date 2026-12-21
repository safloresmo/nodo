import { type ReactNode, useCallback, useState } from "react";
import { ErrorDeAccion, accion } from "../lib/api.ts";
import { pesos } from "../lib/formato.ts";
import { Confirmar } from "../ui/Dialogo.tsx";

/** Quien cancela la confirmación: no es un error que mostrar. */
export class Cancelada extends Error {}

interface Pedido {
  monto: number;
  resolver: (ok: boolean) => void;
}

/**
 * Corre una acción de dinero. Si el servidor pide confirmación (una operación de $5,000 o más), muestra el diálogo
 * y, si la persona confirma, repite la llamada con el código. Devuelve el diálogo para pintarlo junto al formulario.
 */
export function useDinero(): [<T>(id: string, entrada: Record<string, unknown>) => Promise<T>, ReactNode] {
  const [pedido, setPedido] = useState<Pedido | null>(null);
  const ejecutar = useCallback(async <T,>(id: string, entrada: Record<string, unknown>): Promise<T> => {
    try {
      return await accion<T>(id, entrada);
    } catch (e) {
      const detalle = e instanceof ErrorDeAccion && e.codigo === "invalido" ? (e.detalle as { confirmacion?: string; monto?: number } | undefined) : undefined;
      if (!detalle?.confirmacion) throw e;
      const ok = await new Promise<boolean>((resolver) => setPedido({ monto: detalle.monto ?? 0, resolver }));
      setPedido(null);
      if (!ok) throw new Cancelada();
      return accion<T>(id, { ...entrada, confirmacion: detalle.confirmacion });
    }
  }, []);
  const dialogo = pedido && (
    <Confirmar
      abierto
      titulo="Confirma este movimiento"
      texto={`Mueve ${pesos(pedido.monto)} pesos. ¿Lo registro?`}
      accion="Sí, registrar"
      onConfirmar={() => pedido.resolver(true)}
      onCerrar={() => pedido.resolver(false)}
    />
  );
  return [ejecutar, dialogo];
}
