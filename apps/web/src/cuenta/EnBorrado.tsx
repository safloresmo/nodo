import { type ReactNode, Suspense, lazy, useState } from "react";
import { MarcoPublico } from "../marco/Marco.tsx";
import { accion, useAccion } from "../lib/api.ts";
import { useSesion } from "../sesion/SesionProvider.tsx";
import { useAviso } from "../ui/Aviso.tsx";
import { Cargable } from "../ui/Estados.tsx";
import { fecha, textoDeError } from "./mensajes.ts";

const Exportar = lazy(() => import("./Exportar.tsx").then((m) => ({ default: m.Exportar })));

interface Estado {
  estado: "activa" | "borrado_solicitado";
  usuario: string;
  solicitado: string | null;
  se_borra_el: string | null;
  espacios_que_se_eliminan: { espacio: string; nombre: string }[];
}

function Pantalla({ e, alCancelar }: { e: Estado; alCancelar: () => void }) {
  const avisar = useAviso();
  const { cerrarSesion } = useSesion();
  const [ocupado, setOcupado] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function cancelar() {
    setOcupado(true);
    setError(null);
    try {
      await accion("nucleo.cancelar_borrado_de_cuenta", {});
      avisar("Borrado cancelado: tu cuenta vuelve a estar activa");
      alCancelar();
    } catch (x) {
      setError(textoDeError(x, "No se pudo cancelar el borrado."));
      setOcupado(false);
    }
  }

  return (
    <MarcoPublico>
      <div className="pagina pagina-en-borrado">
        <h1 className="titulo-pagina">Tu cuenta se borrará el {e.se_borra_el ? fecha(e.se_borra_el) : "pronto"}</h1>
        <section className="hoja" aria-labelledby="t-cancelar">
          <h2 id="t-cancelar">¿Cambiaste de opinión?</h2>
          <p className="gris">Hasta esa fecha puedes cancelar el borrado y tu cuenta vuelve a estar activa, con tus llaves, conexiones y avisos. Lo que ya pasaste a otra persona no se revierte.</p>
          {e.espacios_que_se_eliminan.length > 0 && (
            <>
              <p className="gris">Se eliminarán con ella estos espacios:</p>
              <ul className="consecuencias">
                {e.espacios_que_se_eliminan.map((w) => (
                  <li key={w.espacio}>{w.nombre}</li>
                ))}
              </ul>
            </>
          )}
          {error && (
            <p className="error-formulario" role="alert">
              {error}
            </p>
          )}
          <div className="pie-hoja">
            <button type="button" className="boton pri" disabled={ocupado} onClick={cancelar}>
              Cancelar el borrado
            </button>
            <button type="button" className="boton" onClick={() => void cerrarSesion()}>
              Cerrar sesión
            </button>
          </div>
        </section>
        <Suspense fallback={null}>
          <Exportar />
        </Suspense>
      </div>
    </MarcoPublico>
  );
}

/**
 * Con el borrado pedido, el servidor rechaza todo salvo esto: se muestra solo esta pantalla, sin navegación.
 * Si no se puede saber (sin conexión), se deja pasar: quien manda es el servidor.
 */
export function GuardiaDeBorrado({ children }: { children: ReactNode }) {
  const { sesion } = useSesion();
  const dentro = sesion.estado === "dentro";
  const lectura = useAccion<Estado>(dentro ? "nucleo.estado_de_cuenta" : null, {});
  if (!dentro) return <>{children}</>;
  if (lectura.error) return <>{children}</>;
  return (
    <Cargable lectura={lectura} que="tu cuenta">
      {(e) => (e.estado === "borrado_solicitado" ? <Pantalla e={e} alCancelar={lectura.recargar} /> : <>{children}</>)}
    </Cargable>
  );
}
