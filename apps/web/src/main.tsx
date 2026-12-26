import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
// la letra viaja con la aplicación: no se pide a terceros
import "@fontsource-variable/onest";
import "@nodo/ui/tokens.css";
import "./estilos.css";
import "./ui/base.css";
import "./ui/losa.css";
import "./ui/objetos/losa-de-area.css";
import { App } from "./App.tsx";
import { Respaldo } from "./ui/Respaldo.tsx";
import { registrarTrabajador } from "./sinconexion/registro.ts";

createRoot(document.getElementById("raiz")!).render(
  <StrictMode>
    <Respaldo>
      <App />
    </Respaldo>
  </StrictMode>,
);

registrarTrabajador();

// El teclado de iOS no cambia 100dvh: se mide con la ventana visual para que las hojas queden dentro de lo visible.
// Con la página ampliada (scale distinto de 1) la ventana visual también se encoge: eso no es el teclado y no se mide.
const ventana = window.visualViewport;
if (ventana) {
  const medir = () => {
    const raiz = document.documentElement;
    const tapado = innerHeight - ventana.height - ventana.offsetTop;
    const teclado = ventana.scale === 1 && tapado > 100;
    raiz.toggleAttribute("data-teclado", teclado);
    if (teclado) {
      raiz.style.setProperty("--teclado", `${tapado}px`);
      raiz.style.setProperty("--vv-alto", `${ventana.height}px`);
      raiz.style.setProperty("--vv-top", `${ventana.offsetTop}px`);
    } else {
      for (const v of ["--teclado", "--vv-alto", "--vv-top"]) raiz.style.removeProperty(v);
    }
  };
  medir();
  ventana.addEventListener("resize", medir);
  ventana.addEventListener("scroll", medir);
}

// Instalada, la aplicación no se amplía: touch-action cubre el doble toque y, en iOS, el gesto de pellizco se cancela aquí.
// En el navegador normal el zoom queda intacto por accesibilidad.
if ((navigator as { standalone?: boolean }).standalone || matchMedia("(display-mode: standalone)").matches) {
  document.addEventListener("gesturestart", (e) => e.preventDefault());
}
