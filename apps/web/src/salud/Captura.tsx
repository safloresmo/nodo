import { type Area } from "../marco/areas.tsx";
import { Dialogo } from "../ui/Dialogo.tsx";
import { MarcarAgenda } from "./Agenda.tsx";
import { RegistrarComida } from "./Comidas.tsx";
import { type TipoDeCaptura } from "./datos.ts";
import { RegistrarEntreno } from "./Entreno.tsx";
import { MarcarHabitos } from "./Habitos.tsx";
import { Pesarme } from "./Pesarme.tsx";
import "./salud.css";

const TITULO: Record<TipoDeCaptura, string> = { pesarme: "Pesarme", habitos: "Hábitos de hoy", entreno: "Entrenamiento", comidas: "Comida", agenda: "Citas y medicamentos" };

/** La captura rápida de Salud, en una hoja con el acento del área. */
export function CapturaSalud({ area, tipo, alCerrar, repetir }: { area: Area; tipo: TipoDeCaptura; alCerrar: () => void; repetir?: string | undefined }) {
  return (
    <Dialogo abierto onCerrar={alCerrar} titulo={TITULO[tipo]} clase="captura captura-salud" area="salud">
      {tipo === "pesarme" && <Pesarme area={area} alCerrar={alCerrar} />}
      {tipo === "habitos" && <MarcarHabitos area={area} alCerrar={alCerrar} />}
      {tipo === "entreno" && <RegistrarEntreno area={area} alCerrar={alCerrar} repetir={repetir} />}
      {tipo === "comidas" && <RegistrarComida area={area} alCerrar={alCerrar} />}
      {tipo === "agenda" && <MarcarAgenda area={area} alCerrar={alCerrar} />}
    </Dialogo>
  );
}
