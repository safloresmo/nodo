import { Link } from "wouter";

/** La sección de inversiones de un área sin ninguna: en lugar de una rejilla de ceros, dice qué falta y cómo empezar. */
export function SinInversiones({ areaId }: { areaId: string }) {
  return (
    <div className="estado vacio-area vacio-ancho">
      <div>
        <p className="vacio-titulo">Todavía no tienes inversiones aquí.</p>
        <p>Aquí se ve lo que aportaste, lo que vale hoy y lo que has ganado. Sin una inversión no hay nada que sumar, por eso no se dibujan cifras en cero.</p>
      </div>
      <div>
        <ol className="pasos-vacio">
          <li>Crea una cuenta de clase «inversión» (en Cuentas, con Añadir).</li>
          <li>Aporta con un traspaso desde otra cuenta: no cuenta como gasto.</li>
          <li>Anota cuánto vale hoy: con dos valores aparece su evolución.</li>
        </ol>
        <div className="acciones-estado">
          <Link href={`/a/${areaId}/finanzas/inversiones`} className="boton pri enlace-boton">
            Administrar inversiones
          </Link>
        </div>
      </div>
    </div>
  );
}
