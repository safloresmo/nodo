import { type FormEvent, type ReactNode, useRef, useState } from "react";
import { CasillaDeFinanzas, type EnFinanzas, type Finanzas, dicho, useFinanzas } from "../dinero/Casilla.tsx";
import { fotoCambio, useFotoDeAuto } from "../auto/Dibujo.tsx";
import { subirTicket, reducirFoto } from "../lib/fotoDeTicket.ts";
import { hoyLocal } from "../lib/formato.ts";
import { CampoDeFoto } from "../ui/CampoDeFoto.tsx";
import { useAviso } from "../ui/Aviso.tsx";
import { Campo, Selector } from "../ui/Campo.tsx";
import { Dialogo } from "../ui/Dialogo.tsx";
import { escribir, aNumero, mensajeDe } from "./cambios.ts";
import { CADA, COLORES, ESPECIES, type FilaDeMascota, QUE_CUIDADOS, SEXOS } from "./datos.ts";

// Las hojas de Mascotas: añadir o editar una mascota, anotar un cuidado, un peso y un costal. Piden lo mínimo y escriben con las acciones
// del módulo; las reglas las pone el servidor. Con costo, una casilla ofrece anotarlo también en Finanzas.

const unico = () => (globalThis.crypto?.randomUUID?.() ?? String(Date.now()));

function Hoja({ abierto, onCerrar, titulo, children }: { abierto: boolean; onCerrar: () => void; titulo: string; children: ReactNode }) {
  return (
    <Dialogo abierto={abierto} onCerrar={onCerrar} titulo={titulo} clase="m-hoja" area="mascotas">
      {children}
    </Dialogo>
  );
}

function Pie({ ocupado, error, onCerrar, guardar = "Guardar", izquierda }: { ocupado: boolean; error: string | null; onCerrar: () => void; guardar?: string; izquierda?: ReactNode }) {
  return (
    <>
      {error && (
        <p role="alert" className="m-error">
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

/** Costo opcional y, si hay Finanzas donde escribir, la casilla para anotarlo también allá. */
function CostoConFinanzas({ areaId, costo, setCosto, f }: { areaId: string; costo: string; setCosto: (v: string) => void; f: Finanzas }) {
  return (
    <>
      <Campo etiqueta="Costo (opcional)" inputMode="decimal" value={costo} onChange={(e) => setCosto(e.target.value)} placeholder="450" />
      {costo.trim() !== "" && <CasillaDeFinanzas f={f} area={areaId} />}
    </>
  );
}

// ---------- la mascota ----------

export function HojaDeMascota({ areaId, mascota, abierto, onCerrar, alArchivar }: { areaId: string; mascota?: FilaDeMascota | undefined; abierto: boolean; onCerrar: () => void; alArchivar?: () => void }) {
  return (
    <Hoja abierto={abierto} onCerrar={onCerrar} titulo={mascota ? `Editar a ${mascota.nombre}` : "Añadir mascota"}>
      <FormularioDeMascota areaId={areaId} mascota={mascota} onCerrar={onCerrar} {...(alArchivar ? { alArchivar } : {})} />
    </Hoja>
  );
}

function FormularioDeMascota({ areaId, mascota, onCerrar, alArchivar }: { areaId: string; mascota: FilaDeMascota | undefined; onCerrar: () => void; alArchivar?: () => void }) {
  const [nombre, setNombre] = useState(mascota?.nombre ?? "");
  const [especie, setEspecie] = useState(mascota?.especie ?? "Perro");
  const [color, setColor] = useState(mascota?.color ?? "");
  const [raza, setRaza] = useState(mascota?.raza ?? "");
  const [sexo, setSexo] = useState(mascota?.sexo ?? "");
  const [meses, setMeses] = useState("");
  const [activa, setActiva] = useState(mascota?.activa ?? true);
  const [foto, setFoto] = useState<File | null>(null);
  const propia = useFotoDeAuto(mascota?.id ?? "00000000-0000-0000-0000-000000000000", false);
  const { ocupado, error, enviar } = useEnvio(onCerrar);
  return (
    <form
      className="m-formulario"
      onSubmit={(e) =>
        enviar(e, async () => {
          const m = aNumero(meses);
          const r = await escribir<{ mascota: string }>("mascotas.definir_mascota", {
            area: areaId,
            ...(mascota ? { mascota: mascota.id, version: mascota.version, activa } : {}),
            nombre: nombre.trim(),
            especie,
            raza: raza.trim() || null,
            color: color || null,
            sexo: sexo || null,
            ...(m !== undefined ? { edad_meses: Math.round(m * 12) } : {}),
          });
          if (foto) {
            try {
              await subirTicket(r.mascota, await reducirFoto(foto));
              fotoCambio(r.mascota);
            } catch (x) {
              throw new Error(`Se guardó a ${nombre.trim()}, pero no la foto: ${mensajeDe(x)}`);
            }
          }
          return mascota ? "Guardado" : `${nombre.trim()} ya está aquí`;
        })
      }
    >
      <Campo etiqueta="Nombre" value={nombre} onChange={(e) => setNombre(e.target.value)} required maxLength={60} />
      <CampoDeFoto etiqueta="Su foto (cámara o galería)" archivo={foto} alElegir={setFoto} actual={propia} />
      <Selector etiqueta="Especie" value={especie} onChange={(e) => setEspecie(e.target.value)}>
        {ESPECIES.map((x) => (
          <option key={x}>{x}</option>
        ))}
      </Selector>
      <Selector etiqueta="Color del pelaje" value={color} onChange={(e) => setColor(e.target.value)}>
        <option value="">Sin elegir</option>
        {COLORES.map((x) => (
          <option key={x}>{x}</option>
        ))}
      </Selector>
      <Campo etiqueta="Raza (opcional)" value={raza} onChange={(e) => setRaza(e.target.value)} maxLength={80} />
      <Selector etiqueta="Sexo (opcional)" value={sexo} onChange={(e) => setSexo(e.target.value)}>
        <option value="">Sin decir</option>
        {SEXOS.map((x) => (
          <option key={x}>{x}</option>
        ))}
      </Selector>
      <Campo etiqueta={mascota ? "Edad en años, si quieres corregirla" : "Edad en años (aproximada)"} inputMode="decimal" value={meses} onChange={(e) => setMeses(e.target.value)} placeholder="3" ayuda="Puedes poner decimales: 0.5 es medio año." />
      {mascota && (
        <label className="m-casilla">
          <input type="checkbox" checked={activa} onChange={(e) => setActiva(e.target.checked)} />
          <span>Sigue con nosotros</span>
        </label>
      )}
      <Pie
        ocupado={ocupado}
        error={error}
        onCerrar={onCerrar}
        izquierda={
          mascota && alArchivar ? (
            <button type="button" className="boton" onClick={alArchivar}>
              Archivar
            </button>
          ) : undefined
        }
      />
    </form>
  );
}

// ---------- un cuidado ----------

export function HojaDeCuidado({ areaId, mascotas, inicial, abierto, onCerrar }: { areaId: string; mascotas: FilaDeMascota[]; inicial?: string | undefined; abierto: boolean; onCerrar: () => void }) {
  return (
    <Hoja abierto={abierto} onCerrar={onCerrar} titulo="Anotar un cuidado">
      {mascotas.length > 0 && <FormularioDeCuidado areaId={areaId} mascotas={mascotas} inicial={inicial ?? mascotas[0]!.id} onCerrar={onCerrar} />}
    </Hoja>
  );
}

function FormularioDeCuidado({ areaId, mascotas, inicial, onCerrar }: { areaId: string; mascotas: FilaDeMascota[]; inicial: string; onCerrar: () => void }) {
  const [mascota, setMascota] = useState(inicial);
  const [que, setQue] = useState<string>("Vacuna");
  const [nombre, setNombre] = useState("");
  const [cuando, setCuando] = useState<"hecho" | "toca">("hecho");
  const [fecha, setFecha] = useState(hoyLocal());
  const [cada, setCada] = useState(0);
  const [siguiente, setSiguiente] = useState("");
  const [costo, setCosto] = useState("");
  const huella = useRef(unico());
  const f = useFinanzas({ area: areaId, clave: "cuidados", concepto: nombre.trim() ? `${que} ${nombre.trim()}` : que, monto: costo, fecha });
  const { ocupado, error, enviar } = useEnvio(onCerrar);
  return (
    <form
      className="m-formulario"
      onSubmit={(e) =>
        enviar(e, async () => {
          const c = aNumero(costo);
          const r = await escribir<{ en_finanzas?: EnFinanzas | null }>("mascotas.anotar_cuidado", {
            area: areaId,
            mascota,
            que,
            ...(nombre.trim() ? { nombre: nombre.trim() } : {}),
            ...(cuando === "hecho" ? { fecha, ...(cada ? { cada_dias: cada } : {}), ...(siguiente ? { siguiente } : {}) } : { siguiente: fecha }),
            ...(c !== undefined && cuando === "hecho" ? { costo: c, ...(c > 0 ? f.campo() : {}) } : {}),
            huella: huella.current,
          });
          return `Anotado${dicho(r)}`;
        })
      }
    >
      {mascotas.length > 1 && (
        <Selector etiqueta="Mascota" value={mascota} onChange={(e) => setMascota(e.target.value)}>
          {mascotas.map((m) => (
            <option key={m.id} value={m.id}>
              {m.nombre}
            </option>
          ))}
        </Selector>
      )}
      <Selector etiqueta="Qué" value={que} onChange={(e) => setQue(e.target.value)}>
        {QUE_CUIDADOS.map((x) => (
          <option key={x}>{x}</option>
        ))}
      </Selector>
      <Campo etiqueta="Cuál (opcional)" value={nombre} onChange={(e) => setNombre(e.target.value)} placeholder="La de la rabia" maxLength={80} />
      <div className="m-dos" role="group" aria-label="Cuándo">
        <button type="button" className={`boton${cuando === "hecho" ? " pri" : ""}`} aria-pressed={cuando === "hecho"} onClick={() => setCuando("hecho")}>
          Ya se hizo
        </button>
        <button type="button" className={`boton${cuando === "toca" ? " pri" : ""}`} aria-pressed={cuando === "toca"} onClick={() => setCuando("toca")}>
          Todavía toca
        </button>
      </div>
      <Campo etiqueta={cuando === "hecho" ? "Día en que se hizo" : "Día en que toca"} type="date" value={fecha} onChange={(e) => setFecha(e.target.value)} required />
      {cuando === "hecho" && (
        <>
          <Selector etiqueta="Se repite" value={String(cada)} onChange={(e) => setCada(Number(e.target.value))} ayuda="Con esto, el siguiente queda en lo que toca.">
            {CADA.map((c) => (
              <option key={c.dias} value={c.dias}>
                {c.texto}
              </option>
            ))}
          </Selector>
          {cada === 0 && <Campo etiqueta="O el día en que toca el siguiente (opcional)" type="date" value={siguiente} onChange={(e) => setSiguiente(e.target.value)} />}
          <CostoConFinanzas areaId={areaId} costo={costo} setCosto={setCosto} f={f} />
        </>
      )}
      <Pie ocupado={ocupado} error={error} onCerrar={onCerrar} />
    </form>
  );
}

// ---------- un peso ----------

export function HojaDePeso({ areaId, mascotas, inicial, abierto, onCerrar }: { areaId: string; mascotas: FilaDeMascota[]; inicial?: string | undefined; abierto: boolean; onCerrar: () => void }) {
  return (
    <Hoja abierto={abierto} onCerrar={onCerrar} titulo="Anotar su peso">
      {mascotas.length > 0 && <FormularioDePeso areaId={areaId} mascotas={mascotas} inicial={inicial ?? mascotas[0]!.id} onCerrar={onCerrar} />}
    </Hoja>
  );
}

function FormularioDePeso({ areaId, mascotas, inicial, onCerrar }: { areaId: string; mascotas: FilaDeMascota[]; inicial: string; onCerrar: () => void }) {
  const [mascota, setMascota] = useState(inicial);
  const [kilos, setKilos] = useState("");
  const [fecha, setFecha] = useState(hoyLocal());
  const { ocupado, error, enviar } = useEnvio(onCerrar);
  return (
    <form
      className="m-formulario"
      onSubmit={(e) =>
        enviar(e, async () => {
          const k = aNumero(kilos);
          if (k === undefined) throw new Error("Pon cuántos kilos pesa.");
          const r = await escribir<{ kilos: number; cambio: number | null }>("mascotas.anotar_peso", { area: areaId, mascota, kilos: k, fecha });
          return r.cambio ? `Pesa ${r.kilos} kg, ${Math.abs(r.cambio)} kg ${r.cambio > 0 ? "más" : "menos"} que la vez anterior` : `Pesa ${r.kilos} kg`;
        })
      }
    >
      {mascotas.length > 1 && (
        <Selector etiqueta="Mascota" value={mascota} onChange={(e) => setMascota(e.target.value)}>
          {mascotas.map((m) => (
            <option key={m.id} value={m.id}>
              {m.nombre}
            </option>
          ))}
        </Selector>
      )}
      <Campo etiqueta="Kilos" inputMode="decimal" value={kilos} onChange={(e) => setKilos(e.target.value)} placeholder="12.4" required ayuda="Un decimal: 12.46 se guarda como 12.5." />
      <Campo etiqueta="Día" type="date" value={fecha} onChange={(e) => setFecha(e.target.value)} required />
      <Pie ocupado={ocupado} error={error} onCerrar={onCerrar} />
    </form>
  );
}

// ---------- el alimento ----------

export function HojaDeAlimento({ areaId, mascotas, inicial, abierto, onCerrar }: { areaId: string; mascotas: FilaDeMascota[]; inicial?: string | undefined; abierto: boolean; onCerrar: () => void }) {
  return (
    <Hoja abierto={abierto} onCerrar={onCerrar} titulo="Abrí un costal">
      {mascotas.length > 0 && <FormularioDeAlimento areaId={areaId} mascotas={mascotas} inicial={inicial ?? mascotas[0]!.id} onCerrar={onCerrar} />}
    </Hoja>
  );
}

function FormularioDeAlimento({ areaId, mascotas, inicial, onCerrar }: { areaId: string; mascotas: FilaDeMascota[]; inicial: string; onCerrar: () => void }) {
  const [mascota, setMascota] = useState(inicial);
  const previo = mascotas.find((m) => m.id === mascota)?.alimento;
  const [nombre, setNombre] = useState(previo?.nombre ?? "");
  const [kg, setKg] = useState(previo ? String(previo.costal_kg) : "");
  const [gramos, setGramos] = useState(previo ? String(previo.gramos_dia) : "");
  const [abierto, setAbierto] = useState(hoyLocal());
  const [costo, setCosto] = useState("");
  const huella = useRef(unico());
  const f = useFinanzas({ area: areaId, clave: "alimento", concepto: nombre, monto: costo, fecha: abierto });
  const { ocupado, error, enviar } = useEnvio(onCerrar);
  const k = aNumero(kg);
  const g = aNumero(gramos);
  const dias = k && g && g > 0 ? Math.floor((k * 1000) / g) : null;
  return (
    <form
      className="m-formulario"
      onSubmit={(e) =>
        enviar(e, async () => {
          if (k === undefined || g === undefined) throw new Error("Pon el tamaño del costal y cuántos gramos come al día.");
          const c = aNumero(costo);
          const r = await escribir<{ dias: number; en_finanzas?: EnFinanzas | null }>("mascotas.abrir_alimento", { area: areaId, mascota, nombre: nombre.trim(), costal_kg: k, gramos_dia: Math.round(g), abierto, ...(c !== undefined ? { costo: c, ...(c > 0 ? f.campo() : {}) } : {}), huella: huella.current });
          return `Alcanza para ${r.dias} días${dicho(r)}`;
        })
      }
    >
      {mascotas.length > 1 && (
        <Selector etiqueta="Mascota" value={mascota} onChange={(e) => setMascota(e.target.value)}>
          {mascotas.map((m) => (
            <option key={m.id} value={m.id}>
              {m.nombre}
            </option>
          ))}
        </Selector>
      )}
      <Campo etiqueta="Alimento" value={nombre} onChange={(e) => setNombre(e.target.value)} required maxLength={80} placeholder="Croquetas" />
      <Campo etiqueta="Tamaño del costal (kg)" inputMode="decimal" value={kg} onChange={(e) => setKg(e.target.value)} required placeholder="15" />
      <Campo etiqueta="Gramos al día" inputMode="numeric" value={gramos} onChange={(e) => setGramos(e.target.value)} required placeholder="250" ayuda={dias ? `Con eso alcanza para ${dias} días.` : undefined} />
      <Campo etiqueta="Lo abriste el" type="date" value={abierto} onChange={(e) => setAbierto(e.target.value)} required />
      <CostoConFinanzas areaId={areaId} costo={costo} setCosto={setCosto} f={f} />
      <Pie ocupado={ocupado} error={error} onCerrar={onCerrar} />
    </form>
  );
}
