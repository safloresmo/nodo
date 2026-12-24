import { type FormEvent, type ReactNode, useState } from "react";
import { useAviso } from "../ui/Aviso.tsx";
import { Campo, Selector } from "../ui/Campo.tsx";
import { Dialogo } from "../ui/Dialogo.tsx";
import { escribir, mensajeDe, usarOpciones } from "./cambios.ts";
import { CIRCULOS, NOMBRE_DE_LIGA, type Opcion, type Persona, TIPOS_DE_RECUERDO, type TipoDeRecuerdo } from "./datos.ts";

// Las hojas de Personas: añadir o editar a alguien, apuntar algo que recordar, ligar y abrir a las llaves. Piden lo mínimo y escriben con
// las acciones del módulo; las reglas las pone el servidor.

const MESES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];

function Hoja({ abierto, onCerrar, titulo, children }: { abierto: boolean; onCerrar: () => void; titulo: string; children: ReactNode }) {
  return (
    <Dialogo abierto={abierto} onCerrar={onCerrar} titulo={titulo} clase="pe-hoja" area="personas">
      {children}
    </Dialogo>
  );
}

function Pie({ ocupado, error, onCerrar, guardar = "Guardar", izquierda }: { ocupado: boolean; error: string | null; onCerrar: () => void; guardar?: string; izquierda?: ReactNode }) {
  return (
    <>
      {error && (
        <p role="alert" className="pe-error">
          {error}
        </p>
      )}
      <div className="acciones">
        {izquierda}
        <button type="button" className="boton" onClick={onCerrar}>
          Cancelar
        </button>
        <button type="submit" className="boton pri" disabled={ocupado}>
          {ocupado ? "Guardando…" : guardar}
        </button>
      </div>
    </>
  );
}

function useEnvio(onCerrar: () => void) {
  const avisar = useAviso();
  const [ocupado, setOcupado] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function enviar(e: FormEvent, hacer: () => Promise<string | void>) {
    e.preventDefault();
    setError(null);
    setOcupado(true);
    try {
      const texto = await hacer();
      if (texto) avisar(texto);
      onCerrar();
    } catch (x) {
      setError(mensajeDe(x));
      setOcupado(false);
    }
  }
  return { ocupado, error, enviar };
}

// ---------- la persona ----------

export function HojaDePersona({ persona, abierto, onCerrar, alAnadir }: { persona?: Persona | undefined; abierto: boolean; onCerrar: () => void; alAnadir?: (id: string) => void }) {
  return (
    <Hoja abierto={abierto} onCerrar={onCerrar} titulo={persona ? `Editar a ${persona.nombre}` : "Añadir persona"}>
      <FormularioDePersona persona={persona} onCerrar={onCerrar} {...(alAnadir ? { alAnadir } : {})} />
    </Hoja>
  );
}

function FormularioDePersona({ persona, onCerrar, alAnadir }: { persona: Persona | undefined; onCerrar: () => void; alAnadir?: (id: string) => void }) {
  const [nombre, setNombre] = useState(persona?.nombre ?? "");
  const [relacion, setRelacion] = useState(persona?.relacion ?? "");
  const [circulo, setCirculo] = useState(persona?.circulo ?? 2);
  const propio = persona?.cumple?.de === "propio" ? persona.cumple : null;
  const [mes, setMes] = useState(propio ? String(propio.mes) : "");
  const [dia, setDia] = useState(propio ? String(propio.dia) : "");
  const [anio, setAnio] = useState(propio?.anio ? String(propio.anio) : "");
  const { ocupado, error, enviar } = useEnvio(onCerrar);
  const deRegalos = persona?.cumple?.de === "regalos";
  return (
    <form
      className="pe-formulario"
      onSubmit={(e) =>
        enviar(e, async () => {
          const cumple = mes && dia ? { mes: Number(mes), dia: Number(dia), ...(anio.trim() ? { anio: Number(anio) } : {}) } : null;
          const r = await escribir<{ persona: Persona }>("personas.guardar_persona", {
            ...(persona ? { persona: persona.id, version: persona.version } : {}),
            nombre: nombre.trim(),
            relacion: relacion.trim() || null,
            circulo,
            // sin tocar la fecha, una ya ligada de «Para regalar» no se pisa
            ...(deRegalos && !mes && !dia ? {} : { cumple }),
          });
          if (!persona) alAnadir?.(r.persona.id);
          return persona ? "Guardado" : `${nombre.trim()} ya está en tu gente`;
        })
      }
    >
      <Campo etiqueta="Nombre" value={nombre} onChange={(e) => setNombre(e.target.value)} required maxLength={60} />
      <Campo etiqueta="Quién es (opcional)" value={relacion} onChange={(e) => setRelacion(e.target.value)} maxLength={40} placeholder="Tu hermana, tu amigo de la prepa" />
      <fieldset className="pe-circulos">
        <legend>¿Cada cuánto quieres hablarle?</legend>
        {CIRCULOS.map((c) => (
          <label key={c.circulo} className={circulo === c.circulo ? "marcado" : undefined}>
            <input type="radio" name="circulo" checked={circulo === c.circulo} onChange={() => setCirculo(c.circulo)} />
            {c.nombre}
          </label>
        ))}
      </fieldset>
      <fieldset className="pe-cumple">
        <legend>Cumpleaños (opcional)</legend>
        <Selector etiqueta="Mes" value={mes} onChange={(e) => setMes(e.target.value)}>
          <option value="">—</option>
          {MESES.map((m, i) => (
            <option key={m} value={i + 1}>
              {m}
            </option>
          ))}
        </Selector>
        <Campo etiqueta="Día" inputMode="numeric" value={dia} onChange={(e) => setDia(e.target.value.replace(/\D/g, "").slice(0, 2))} />
        <Campo etiqueta="Año (opcional)" inputMode="numeric" value={anio} onChange={(e) => setAnio(e.target.value.replace(/\D/g, "").slice(0, 4))} ayuda="Solo si quieres que diga cuántos cumple." />
      </fieldset>
      {deRegalos && !propio && <p className="gris pe-chica">Su cumpleaños viene de «Para regalar». Si lo escribes aquí, vale este.</p>}
      <Pie ocupado={ocupado} error={error} onCerrar={onCerrar} guardar={persona ? "Guardar" : "Añadir"} />
    </form>
  );
}

// ---------- lo que recordar ----------

export function HojaDeRecuerdo({ persona, recuerdo, abierto, onCerrar }: { persona: Persona; recuerdo?: { id: string; tipo: TipoDeRecuerdo; texto: string } | undefined; abierto: boolean; onCerrar: () => void }) {
  return (
    <Hoja abierto={abierto} onCerrar={onCerrar} titulo={recuerdo ? "Cambiar lo que recordar" : `Algo que recordar de ${persona.nombre}`}>
      <FormularioDeRecuerdo persona={persona} recuerdo={recuerdo} onCerrar={onCerrar} />
    </Hoja>
  );
}

function FormularioDeRecuerdo({ persona, recuerdo, onCerrar }: { persona: Persona; recuerdo: { id: string; tipo: TipoDeRecuerdo; texto: string } | undefined; onCerrar: () => void }) {
  const [tipo, setTipo] = useState<TipoDeRecuerdo>(recuerdo?.tipo ?? "familia");
  const [texto, setTexto] = useState(recuerdo?.texto ?? "");
  const { ocupado, error, enviar } = useEnvio(onCerrar);
  const ejemplo = { familia: "Sus hijos: Leo y Mía", no_come: "Nada con camarón", gusta: "El café sin azúcar", otro: "" }[tipo];
  return (
    <form className="pe-formulario" onSubmit={(e) => enviar(e, async () => (await escribir("personas.anotar_recuerdo", { persona: persona.id, tipo, texto: texto.trim(), ...(recuerdo ? { recuerdo: recuerdo.id } : {}) }), "Anotado"))}>
      <fieldset className="pe-circulos">
        <legend>Es sobre…</legend>
        {TIPOS_DE_RECUERDO.map((t) => (
          <label key={t.tipo} className={tipo === t.tipo ? "marcado" : undefined}>
            <input type="radio" name="tipo" checked={tipo === t.tipo} onChange={() => setTipo(t.tipo)} />
            {t.etiqueta}
          </label>
        ))}
      </fieldset>
      <Campo etiqueta="Qué recordar" value={texto} onChange={(e) => setTexto(e.target.value)} required maxLength={200} placeholder={ejemplo} />
      <Pie ocupado={ocupado} error={error} onCerrar={onCerrar} />
    </form>
  );
}

// ---------- «Hablamos»: la línea de qué ----------

export function HojaDeLinea({ persona, charla, abierto, onCerrar }: { persona: Pick<Persona, "id" | "nombre"> | null; charla: string | null; abierto: boolean; onCerrar: () => void }) {
  return (
    <Hoja abierto={abierto && persona !== null && charla !== null} onCerrar={onCerrar} titulo={persona ? `Hablaste con ${persona.nombre}` : "Hablamos"}>
      {persona && charla && <FormularioDeLinea persona={persona} charla={charla} onCerrar={onCerrar} />}
    </Hoja>
  );
}

function FormularioDeLinea({ persona, charla, onCerrar }: { persona: Pick<Persona, "id" | "nombre">; charla: string; onCerrar: () => void }) {
  const [nota, setNota] = useState("");
  const { ocupado, error, enviar } = useEnvio(onCerrar);
  return (
    <form className="pe-formulario" onSubmit={(e) => enviar(e, async () => (nota.trim() ? (await escribir("personas.hablamos", { persona: persona.id, charla, nota: nota.trim() }), "Anotado") : undefined))}>
      <p className="gris pe-chica">Ya quedó anotado. Si quieres, deja una línea de qué hablaron.</p>
      <Campo etiqueta="¿De qué hablaron? (opcional)" value={nota} onChange={(e) => setNota(e.target.value)} maxLength={120} autoFocus placeholder="Me contó de su mudanza" />
      <Pie ocupado={ocupado} error={error} onCerrar={onCerrar} guardar="Listo" />
    </form>
  );
}

// ---------- ligar ----------

export function HojaDeLigas({ persona, abierto, onCerrar }: { persona: Persona; abierto: boolean; onCerrar: () => void }) {
  return (
    <Hoja abierto={abierto} onCerrar={onCerrar} titulo={`Ligar a ${persona.nombre}`}>
      <ListaDeOpciones persona={persona} onCerrar={onCerrar} />
    </Hoja>
  );
}

function ListaDeOpciones({ persona, onCerrar }: { persona: Persona; onCerrar: () => void }) {
  const o = usarOpciones(persona.id);
  const avisar = useAviso();
  const [ocupado, setOcupado] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  async function ligar(x: Opcion) {
    setOcupado(JSON.stringify(x.ref));
    setError(null);
    try {
      await escribir("personas.ligar", { persona: persona.id, tipo: x.tipo, ref: x.ref });
      avisar(`Ligada con ${x.nombre}`);
      onCerrar();
    } catch (e) {
      setError(mensajeDe(e));
      setOcupado(null);
    }
  }
  if (o.error) return <p role="alert" className="pe-error">No se pudo leer lo que hay para ligar.</p>;
  if (!o.datos) return <p className="gris">Buscando…</p>;
  const grupos = (["regalos", "casa", "amigos"] as const).map((t) => ({ t, lista: o.datos!.opciones.filter((x) => x.tipo === t).sort((a, b) => Number(b.nombre.toLowerCase() === persona.nombre.toLowerCase()) - Number(a.nombre.toLowerCase() === persona.nombre.toLowerCase())) })).filter((g) => g.lista.length > 0);
  return (
    <div className="pe-ligas-hoja">
      <p className="gris pe-chica">Ligar no copia nada: solo apunta a lo que ya tienes. Tú decides con quién.</p>
      {grupos.length === 0 && <p>No hay nada que ligar todavía: aparecen quienes ya tienes en «Para regalar», en tus cuentas entre amigos o en tu casa.</p>}
      {grupos.map((g) => (
        <section key={g.t} aria-label={NOMBRE_DE_LIGA[g.t]}>
          <h3>{NOMBRE_DE_LIGA[g.t]}</h3>
          <ul className="pe-renglones">
            {g.lista.map((x) => (
              <li key={JSON.stringify(x.ref)}>
                <span className="crece">
                  <b>{x.nombre}</b>
                  {x.detalle && <small>{x.detalle}</small>}
                </span>
                <button type="button" className="boton" disabled={ocupado !== null} onClick={() => ligar(x)}>
                  {ocupado === JSON.stringify(x.ref) ? "Ligando…" : "Ligar"}
                </button>
              </li>
            ))}
          </ul>
        </section>
      ))}
      {error && (
        <p role="alert" className="pe-error">
          {error}
        </p>
      )}
      <div className="acciones">
        <button type="button" className="boton" onClick={onCerrar}>
          Cerrar
        </button>
      </div>
    </div>
  );
}

// ---------- privacidad ----------

export function HojaDePrivacidad({ abierta, abierto, onCerrar }: { abierta: boolean; abierto: boolean; onCerrar: () => void }) {
  return (
    <Hoja abierto={abierto} onCerrar={onCerrar} titulo="Quién ve a tu gente">
      <FormularioDePrivacidad abierta={abierta} onCerrar={onCerrar} />
    </Hoja>
  );
}

function FormularioDePrivacidad({ abierta, onCerrar }: { abierta: boolean; onCerrar: () => void }) {
  const [v, setV] = useState(abierta);
  const { ocupado, error, enviar } = useEnvio(onCerrar);
  return (
    <form className="pe-formulario" onSubmit={(e) => enviar(e, async () => (await escribir("personas.abrir_a_llaves", { abierta: v }), v ? "Tus llaves y conexiones ya pueden ver Personas" : "Personas queda solo para ti"))}>
      <p>Personas es solo tuya: no se comparte con quienes comparten tus áreas ni con nadie más, y no lee tus contactos ni tus mensajes. Todo lo escribes tú.</p>
      <label className="pe-casilla">
        <input type="checkbox" checked={v} onChange={(e) => setV(e.target.checked)} />
        <span>
          Abrir a mis llaves y conexiones
          <small>Si lo activas, las llaves y conexiones que tú creaste podrán leer y anotar aquí. Los widgets y los enlaces públicos nunca.</small>
        </span>
      </label>
      <Pie ocupado={ocupado} error={error} onCerrar={onCerrar} />
    </form>
  );
}
