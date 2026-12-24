import { Link } from "wouter";
import "./regalos.css";

/** «Para mí» (la lista de siempre) y «Para regalar», una junto a otra dentro de «Por comprar». */
export function PestanasDeDeseados({ areaId, actual }: { areaId: string; actual: "mi" | "regalar" }) {
  return (
    <nav className="reg-tabs" aria-label="Por comprar" data-pestanas>
      <Link href={`/a/${areaId}`} aria-current={actual === "mi" ? "page" : undefined}>
        Para mí
      </Link>
      <Link href={`/a/${areaId}/regalar`} aria-current={actual === "regalar" ? "page" : undefined}>
        Para regalar
      </Link>
    </nav>
  );
}
