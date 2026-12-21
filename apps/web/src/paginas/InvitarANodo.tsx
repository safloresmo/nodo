import { type FormEvent, useState } from "react";
import { ErrorDeAccion, accion, useAccion } from "../lib/api.ts";
import { Campo } from "../ui/Campo.tsx";
import { Confirmar, Dialogo } from "../ui/Dialogo.tsx";
import { Cargable, Vacio } from "../ui/Estados.tsx";
import { useAviso } from "../ui/Aviso.tsx";
import "./paginas.css";

interface Codigo {
  id: string;
  nota: string | null;
  creado: string;
  vence: string;
  usos: number;
  maximo: number;
  estado: "abierto" | "vencido" | "agotado" | "revocado";
}
const ESTADO: Record<Codigo["estado"], string> = { abierto: "Abierto", vencido: "Vencido", agotado: "Agotado", revocado: "Revocado" };
const fecha = (iso: string) => new Date(iso).toLocaleDateString("es-MX", { day: "numeric", month: "short", year: "numeric" });

/** Solo para la cuenta operadora: genera los códigos con los que otras personas se registran. */
export function InvitarANodo() {
  const lista = useAccion<{ codigos: Codigo[] }>("nucleo.listar_codigos_de_registro");
  const avisar = useAviso();
  const [abierto, setAbierto] = useState(false);
  const [dias, setDias] = useState("7");
  const [usos, setUsos] = useState("1");
  const [nota, setNota] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [nuevo, setNuevo] = useState<{ codigo: string; url: string } | null>(null);
  const [revocando, setRevocando] = useState<Codigo | null>(null);

  async function generar(e: FormEvent) {
    e.preventDefault();
    setOcupado(true);
    setError(null);
    try {
      const r = await accion<{ codigo: string }>("nucleo.crear_codigo_de_registro", { dias: Number(dias), usos: Number(usos), ...(nota.trim() ? { nota: nota.trim() } : {}) });
      setNuevo({ codigo: r.codigo, url: `${location.origin}/registro?codigo=${encodeURIComponent(r.codigo)}` });
      setAbierto(false);
      setNota("");
      lista.recargar();
    } catch (err) {
      setError(err instanceof ErrorDeAccion ? err.message : "No se pudo generar el código.");
    }
    setOcupado(false);
  }

  async function copiar(texto: string, listo: string) {
    try {
      await navigator.clipboard.writeText(texto);
      avisar(listo);
    } catch {
      avisar("No se pudo copiar: selecciónalo y cópialo a mano");
    }
  }

  async function revocar(c: Codigo) {
    setRevocando(null);
    setOcupado(true);
    try {
      await accion("nucleo.revocar_codigo_de_registro", { id: c.id });
      lista.recargar();
      avisar("Código revocado");
    } catch (err) {
      avisar(err instanceof ErrorDeAccion ? err.message : "No se pudo revocar el código.");
    }
    setOcupado(false);
  }

  return (
    <section className="hoja">
      <h2>Invitar a Nodo</h2>
      <p className="gris">Genera un código para que otra persona pueda crear su cuenta.</p>
      {nuevo && (
        <div className="enlace-nuevo">
          <Campo etiqueta="Código de registro" readOnly value={nuevo.codigo} onFocus={(e) => e.currentTarget.select()} ayuda="No se volverá a mostrar. Compártelo por un medio privado." />
          <div className="acciones">
            <button type="button" className="boton pri" onClick={() => copiar(nuevo.codigo, "Código copiado")}>
              Copiar
            </button>
            <button type="button" className="boton" onClick={() => copiar(nuevo.url, "Enlace copiado")}>
              Copiar enlace
            </button>
          </div>
        </div>
      )}
      <Cargable lectura={lista} que="los códigos">
        {({ codigos }) =>
          codigos.length === 0 ? (
            <Vacio titulo="Aún no has generado códigos" />
          ) : (
            <ul className="filas">
              {codigos.map((c) => (
                <li key={c.id} className="fila fila-miembro">
                  <div className="crece">
                    <div>{c.nota || "Sin nota"}</div>
                    <div className="gris detalle">
                      {ESTADO[c.estado]} · {c.usos} de {c.maximo} usos · vale hasta el {fecha(c.vence)}
                    </div>
                  </div>
                  {c.estado === "abierto" && (
                    <button type="button" className="boton" disabled={ocupado} onClick={() => setRevocando(c)}>
                      Revocar
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )
        }
      </Cargable>
      <div className="pie-hoja">
        <button type="button" className="boton pri" onClick={() => setAbierto(true)}>
          Generar código
        </button>
      </div>

      <Dialogo abierto={abierto} onCerrar={() => setAbierto(false)} titulo="Generar código">
        <form className="formulario" onSubmit={generar} noValidate>
          <Campo etiqueta="Días de vigencia" type="number" min={1} max={30} value={dias} onChange={(e) => setDias(e.target.value)} ayuda="De 1 a 30." />
          <Campo etiqueta="Cuántas personas" type="number" min={1} max={20} value={usos} onChange={(e) => setUsos(e.target.value)} ayuda="De 1 a 20 cuentas con el mismo código." />
          <Campo etiqueta="Nota" value={nota} onChange={(e) => setNota(e.target.value)} maxLength={80} ayuda="Opcional: para quién es. Solo la ves tú." />
          {error && (
            <p className="error-formulario" role="alert">
              {error}
            </p>
          )}
          <div className="acciones">
            <button type="button" className="boton" onClick={() => setAbierto(false)}>
              Cancelar
            </button>
            <button type="submit" className="boton pri" disabled={ocupado || !Number(dias) || !Number(usos)}>
              Generar
            </button>
          </div>
        </form>
      </Dialogo>
      <Confirmar
        abierto={!!revocando}
        titulo="Revocar código"
        texto="Nadie podrá registrarse con este código. Las cuentas que ya se crearon con él se quedan."
        accion="Revocar"
        ocupado={ocupado}
        onCerrar={() => setRevocando(null)}
        onConfirmar={() => revocando && void revocar(revocando)}
      />
    </section>
  );
}
