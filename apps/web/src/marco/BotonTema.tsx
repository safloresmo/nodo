import { useRef } from "react";

const sinMovimiento = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Alterna el tema como en la maqueta: se abre en círculo desde el botón, o cambia al instante. */
export function BotonTema() {
  const ref = useRef<HTMLButtonElement>(null);
  function alternar() {
    const raiz = document.documentElement;
    const nuevo = raiz.dataset.tema === "oscuro" ? "claro" : "oscuro";
    const cambiar = () => {
      raiz.dataset.tema = nuevo;
    };
    try {
      localStorage.setItem("tema", nuevo);
    } catch {
      // sin almacenamiento, el tema solo dura esta visita
    }
    if (sinMovimiento() || !document.startViewTransition || !ref.current) return cambiar();
    const r = ref.current.getBoundingClientRect();
    raiz.style.setProperty("--tx", `${r.left + r.width / 2}px`);
    raiz.style.setProperty("--ty", `${r.top + r.height / 2}px`);
    raiz.classList.add("cambia-tema");
    document.startViewTransition(cambiar).finished.finally(() => raiz.classList.remove("cambia-tema"));
  }
  return (
    <button ref={ref} type="button" className="tema" aria-label="Cambiar tema" onClick={alternar}>
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M11 2h1v1h-1zM12 2h1v1h-1zM11 3h1v1h-1zM12 3h1v1h-1zM11 4h1v1h-1zM12 4h1v1h-1zM5 5h1v1h-1zM6 5h1v1h-1zM17 5h1v1h-1zM18 5h1v1h-1zM5 6h1v1h-1zM6 6h1v1h-1zM17 6h1v1h-1zM18 6h1v1h-1zM9 8h1v1h-1zM10 8h1v1h-1zM11 8h1v1h-1zM12 8h1v1h-1zM13 8h1v1h-1zM14 8h1v1h-1zM8 9h1v1h-1zM9 9h1v1h-1zM10 9h1v1h-1zM11 9h1v1h-1zM12 9h1v1h-1zM13 9h1v1h-1zM14 9h1v1h-1zM15 9h1v1h-1zM8 10h1v1h-1zM9 10h1v1h-1zM10 10h1v1h-1zM11 10h1v1h-1zM12 10h1v1h-1zM13 10h1v1h-1zM14 10h1v1h-1zM15 10h1v1h-1zM2 11h1v1h-1zM3 11h1v1h-1zM4 11h1v1h-1zM8 11h1v1h-1zM9 11h1v1h-1zM10 11h1v1h-1zM11 11h1v1h-1zM12 11h1v1h-1zM13 11h1v1h-1zM14 11h1v1h-1zM15 11h1v1h-1zM19 11h1v1h-1zM20 11h1v1h-1zM21 11h1v1h-1zM2 12h1v1h-1zM3 12h1v1h-1zM4 12h1v1h-1zM8 12h1v1h-1zM9 12h1v1h-1zM10 12h1v1h-1zM11 12h1v1h-1zM12 12h1v1h-1zM13 12h1v1h-1zM14 12h1v1h-1zM15 12h1v1h-1zM19 12h1v1h-1zM20 12h1v1h-1zM21 12h1v1h-1zM8 13h1v1h-1zM9 13h1v1h-1zM10 13h1v1h-1zM11 13h1v1h-1zM12 13h1v1h-1zM13 13h1v1h-1zM14 13h1v1h-1zM15 13h1v1h-1zM8 14h1v1h-1zM9 14h1v1h-1zM10 14h1v1h-1zM11 14h1v1h-1zM12 14h1v1h-1zM13 14h1v1h-1zM14 14h1v1h-1zM15 14h1v1h-1zM9 15h1v1h-1zM10 15h1v1h-1zM11 15h1v1h-1zM12 15h1v1h-1zM13 15h1v1h-1zM14 15h1v1h-1zM5 17h1v1h-1zM6 17h1v1h-1zM17 17h1v1h-1zM18 17h1v1h-1zM5 18h1v1h-1zM6 18h1v1h-1zM17 18h1v1h-1zM18 18h1v1h-1zM11 19h1v1h-1zM12 19h1v1h-1zM11 20h1v1h-1zM12 20h1v1h-1zM11 21h1v1h-1zM12 21h1v1h-1z"/>
        <path opacity=".45" d="M5 4h1v1h-1zM18 4h1v1h-1zM4 5h1v1h-1zM19 5h1v1h-1zM7 6h1v1h-1zM16 6h1v1h-1zM6 7h1v1h-1zM11 7h1v1h-1zM12 7h1v1h-1zM17 7h1v1h-1zM7 11h1v1h-1zM16 11h1v1h-1zM7 12h1v1h-1zM16 12h1v1h-1zM6 16h1v1h-1zM11 16h1v1h-1zM12 16h1v1h-1zM17 16h1v1h-1zM7 17h1v1h-1zM16 17h1v1h-1zM4 18h1v1h-1zM19 18h1v1h-1zM5 19h1v1h-1zM18 19h1v1h-1z"/>
      </svg>
    </button>
  );
}
