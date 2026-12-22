import { Component, type ReactNode } from "react";

/** Si una pantalla falla al pintarse o su código no se pudo bajar, se dice aquí en vez de dejar todo en blanco. Al cambiar de `ruta` se vuelve a intentar. */
export class Respaldo extends Component<{ ruta?: string; children: ReactNode }, { fallo: boolean }> {
  override state = { fallo: false };
  static getDerivedStateFromError() {
    return { fallo: true };
  }
  override componentDidUpdate(antes: { ruta?: string }) {
    if (this.state.fallo && antes.ruta !== this.props.ruta) this.setState({ fallo: false });
  }
  override render() {
    if (!this.state.fallo) return this.props.children;
    return (
      <div className="estado" role="alert">
        <p>Esta pantalla no se pudo abrir. Lo que ya guardaste sigue ahí.</p>
        <button type="button" className="boton pri" onClick={() => location.reload()}>
          Volver a cargar
        </button>
      </div>
    );
  }
}
