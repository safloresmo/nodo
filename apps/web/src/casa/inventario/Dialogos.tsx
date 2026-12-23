import { type FormEvent, type ReactNode, useRef, useState } from "react";
import { pesosToCents } from "@nodo/core";
import { ErrorDeAccion, accion } from "../../lib/api.ts";
import { reducirFoto, subirTicket, vistaPrevia } from "../../lib/fotoDeTicket.ts";
import { hoyLocal } from "../../lib/formato.ts";
import { Mascara } from "../../lib/Mascara.tsx";
import { useAviso } from "../../ui/Aviso.tsx";
import { Campo, Selector } from "../../ui/Campo.tsx";
import { Dialogo } from "../../ui/Dialogo.tsx";
import { type Ficha, diaMesAnio, dinero0, fotoCambiada, urlDeFoto } from "./datos.ts";

export const MOTIVO = "inventario de la casa, desde Casa";
export const TIPOS = ["Refrigerador", "Estufa", "Cafetera", "Licuadora", "Televisión", "Mesa", "Lavadora", "Cama", "Sillón", "Computadora", "Herramienta", "Bicicleta", "Otro"];
export const mensajeDe = (e: unknown) => (e instanceof ErrorDeAccion ? e.message : e instanceof Error ? e.message : "No se pudo. Inténtalo otra vez.");
const PLAZOS = [{ meses: 3, texto: "3 meses" }, { meses: 6, texto: "6 meses" }, { meses: 12, texto: "1 año" }, { meses: 24, texto: "2 años" }, { meses: 36, texto: "3 años" }, { meses: 60, texto: "5 años" }];

/** Por ahora solo fotos: un PDF se dice con claridad y no se intenta. */
export async function prepararFoto(archivo: File): Promise<Blob> {
  if (archivo.type === "application/pdf" || /\.pdf$/i.test(archivo.name)) throw new Error("Por ahora solo se guardan fotos, no PDF. Toma una foto de la hoja o pega el enlace.");
  return reducirFoto(archivo);
}
export async function guardarFoto(registro: string, archivo: File): Promise<void> {
  await subirTicket(registro, await prepararFoto(archivo));
  fotoCambiada(registro);
}

const FormaDeFoto = ({ etiqueta, archivo, alElegir, error }: { etiqueta: string; archivo: File | null; alElegir: (f: File | null) => void; error: string | null }) => {
  const entrada = useRef<HTMLInputElement>(null);
  const [vista, setVista] = useState<string | null>(null);
  async function elegir(f: File | undefined) {
    if (!f) return;
    alElegir(f);
    setVista(null);
    try {
      setVista(await vistaPrevia(await prepararFoto(f)));
    } catch {
      // el error de PDF o de una imagen rota sale al guardar, con su mensaje
    }
  }
  return (
    <div className="inv-foto-campo">
      <span className="inv-etiqueta">{etiqueta}</span>
      <div className="inv-foto-fila">
        {vista && <img src={vista} alt="Vista previa de la foto" />}
        <button type="button" className="boton" onClick={() => entrada.current?.click()}>
          {archivo ? "Elegir otra foto" : "Elegir una foto"}
        </button>
        {archivo && (
          <button type="button" className="boton" onClick={() => { alElegir(null); setVista(null); if (entrada.current) entrada.current.value = ""; }}>
            Quitar
          </button>
        )}
        <input ref={entrada} type="file" accept="image/*" hidden onChange={(e) => void elegir(e.currentTarget.files?.[0])} />
      </div>
      {error && <small role="alert" className="inv-error">{error}</small>}
    </div>
  );
};

const Acciones = ({ ocupado, enviar, cancelar, deshabilitado }: { ocupado: boolean; enviar: string; cancelar: () => void; deshabilitado?: boolean }) => (
  <div className="acciones">
    <button type="button" className="boton" onClick={cancelar}>Cancelar</button>
    <button type="submit" className="boton pri" disabled={ocupado || deshabilitado}>{ocupado ? "Guardando…" : enviar}</button>
  </div>
);

const costoValido = (t: string) => t.trim() === "" || (pesosToCents(t) !== null && pesosToCents(t)! > 0);

/** Añadir una cosa (rápido: nombre, cuarto y foto; lo demás, si se quiere) o cambiar sus datos. */
export function DialogoDeCosa({ areaId, cosa, cuartos, cuartoInicial, compartida, conGarantias, alCerrar, alTerminar }: { areaId: string; cosa?: Ficha["cosa"]; cuartos: { nombre: string }[]; cuartoInicial?: string | null; compartida: boolean; conGarantias: boolean; alCerrar: () => void; alTerminar: (id: string | null, nombre: string) => void }) {
  const editar = cosa !== undefined;
  const avisar = useAviso();
  const [nombre, setNombre] = useState(cosa?.nombre ?? "");
  const [cuarto, setCuarto] = useState(cosa?.cuarto ?? cuartoInicial ?? "");
  const [foto, setFoto] = useState<File | null>(null);
  const [mas, setMas] = useState(editar);
  const [tipo, setTipo] = useState(cosa?.tipo ?? "");
  const [costo, setCosto] = useState(cosa?.costo ? String(Number(cosa.costo)) : "");
  const [compra, setCompra] = useState(cosa?.compra_el ?? "");
  const [tienda, setTienda] = useState(cosa?.tienda ?? "");
  const [modelo, setModelo] = useState(cosa?.modelo ?? "");
  const [serie, setSerie] = useState(cosa?.serie ?? "");
  const [nota, setNota] = useState(cosa?.nota ?? "");
  const [garantia, setGarantia] = useState<string>(editar ? "igual" : "sin");
  const [hasta, setHasta] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [errorFoto, setErrorFoto] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);

  async function guardar(ev: FormEvent) {
    ev.preventDefault();
    setError(null);
    if (!nombre.trim()) return setError("Escribe qué es.");
    if (!cuarto) return setError("Elige en qué cuarto está.");
    if (!costoValido(costo)) return setError("El costo va en pesos, por ejemplo 1200.50.");
    const meses = /^\d+$/.test(garantia) ? Number(garantia) : null;
    if (garantia === "fecha" && !hasta) return setError("Elige la fecha en que termina la garantía.");
    if (meses && !compra) return setError("Para contar los meses de garantía, pon la fecha de compra.");
    setOcupado(true);
    try {
      const comun = { garantia_meses: meses ?? undefined, garantia_hasta: garantia === "fecha" ? hasta : undefined };
      let id = cosa?.cosa ?? null;
      if (!editar) {
        const r = await accion<{ cosa: string }>("casa.anadir_cosa", { area: areaId, nombre: nombre.trim(), cuarto, ...(tipo ? { tipo } : {}), ...(costo.trim() ? { costo: costo.trim() } : {}), ...(compra ? { compra_el: compra } : {}), ...(tienda.trim() ? { tienda: tienda.trim() } : {}), ...comun, motivo: MOTIVO });
        id = r.cosa;
      } else {
        const cambios: Record<string, unknown> = {};
        if (nombre.trim() !== cosa.nombre) cambios.nombre = nombre.trim();
        if (cuarto !== cosa.cuarto) cambios.cuarto = cuarto;
        if (tipo !== (cosa.tipo ?? "")) cambios.tipo = tipo || null;
        if ((costo.trim() || null) !== (cosa.costo ? String(Number(cosa.costo)) : null)) cambios.costo = costo.trim() || null;
        if (compra !== (cosa.compra_el ?? "")) cambios.compra_el = compra || null;
        if (tienda.trim() !== (cosa.tienda ?? "")) cambios.tienda = tienda.trim() || null;
        if (modelo.trim() !== (cosa.modelo ?? "")) cambios.modelo = modelo.trim() || null;
        if (serie.trim() !== (cosa.serie ?? "")) cambios.serie = serie.trim() || null;
        if (nota.trim() !== (cosa.nota ?? "")) cambios.nota = nota.trim() || null;
        if (Object.keys(cambios).length || garantia !== "igual") await accion("casa.cambiar_cosa", { area: areaId, cosa: cosa.cosa, version: cosa.version, ...cambios, ...(garantia === "igual" ? {} : comun), motivo: MOTIVO });
      }
      if (foto && id) {
        try {
          await guardarFoto(id, foto);
        } catch (e) {
          setErrorFoto(null);
          avisar(`«${nombre.trim()}» quedó guardada, pero no la foto: ${mensajeDe(e)}`);
        }
      }
      avisar(editar ? "Cambios guardados" : `«${nombre.trim()}» ya está en el inventario`);
      alTerminar(id, nombre.trim());
    } catch (e) {
      setError(mensajeDe(e));
    } finally {
      setOcupado(false);
    }
  }
  return (
    <Dialogo abierto onCerrar={alCerrar} titulo={editar ? "Cambiar datos" : "Añadir una cosa"} area="casa" clase="inv-ficha">
      <form onSubmit={(ev) => void guardar(ev)}>
        <Campo etiqueta="Qué es" value={nombre} onChange={(e) => setNombre(e.target.value)} placeholder="Refrigerador" maxLength={200} autoFocus={!editar} />
        <Selector etiqueta="Cuarto" value={cuarto} onChange={(e) => setCuarto(e.target.value)}>
          <option value="" disabled>Elige un cuarto</option>
          {cuartos.map((c) => <option key={c.nombre} value={c.nombre}>{c.nombre}</option>)}
        </Selector>
        {!editar && <FormaDeFoto etiqueta="Foto (si quieres)" archivo={foto} alElegir={(f) => { setFoto(f); setErrorFoto(null); }} error={errorFoto} />}
        {!editar && !mas && <button type="button" className="boton" onClick={() => setMas(true)}>Añadir más datos</button>}
        {!editar && mas && <p className="gris chica">Lo demás también puedes completarlo después.</p>}
        {mas && (
          <>
            <Selector etiqueta="Tipo (para su dibujo)" value={tipo} onChange={(e) => setTipo(e.target.value)}>
              <option value="">Que Nodo lo adivine</option>
              {TIPOS.map((t) => <option key={t} value={t}>{t}</option>)}
            </Selector>
            <Campo etiqueta="Lo que costó (en pesos)" value={costo} onChange={(e) => setCosto(e.target.value)} inputMode="decimal" placeholder="16000" />
            <Campo etiqueta="Fecha de compra" type="date" value={compra} max={hoyLocal()} onChange={(e) => setCompra(e.target.value)} />
            <Campo etiqueta="Tienda" value={tienda} onChange={(e) => setTienda(e.target.value)} maxLength={120} />
            {editar && (
              <>
                <Campo etiqueta="Modelo" value={modelo} onChange={(e) => setModelo(e.target.value)} maxLength={120} />
                <Campo etiqueta="Número de serie" value={serie} onChange={(e) => setSerie(e.target.value)} maxLength={120} ayuda={compartida ? "La ven todas las personas que ven esta Casa." : "Solo la ves tú."} />
                <Campo etiqueta="Nota" value={nota} onChange={(e) => setNota(e.target.value)} maxLength={500} />
              </>
            )}
            {conGarantias && (
              <>
                <Selector etiqueta="Garantía" value={garantia} onChange={(e) => setGarantia(e.target.value)}>
                  {editar ? <option value="igual">Dejarla como está</option> : <option value="sin">Sin garantía</option>}
                  {PLAZOS.map((p) => <option key={p.meses} value={p.meses}>{p.texto}, desde la compra</option>)}
                  <option value="fecha">Hasta una fecha</option>
                </Selector>
                {garantia === "fecha" && <Campo etiqueta="La garantía termina el" type="date" value={hasta} onChange={(e) => setHasta(e.target.value)} />}
              </>
            )}
          </>
        )}
        {error && <p role="alert" className="inv-error">{error}</p>}
        <Acciones ocupado={ocupado} enviar={editar ? "Guardar" : "Añadir"} cancelar={alCerrar} />
      </form>
    </Dialogo>
  );
}

export function DialogoDeCuarto({ areaId, cosa, cuartos, alCerrar, alTerminar }: { areaId: string; cosa: Ficha["cosa"]; cuartos: { nombre: string }[]; alCerrar: () => void; alTerminar: () => void }) {
  const avisar = useAviso();
  const [cuarto, setCuarto] = useState(cosa.cuarto ?? "");
  const [ocupado, setOcupado] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function mover(ev: FormEvent) {
    ev.preventDefault();
    setOcupado(true);
    try {
      await accion("casa.cambiar_cosa", { area: areaId, cosa: cosa.cosa, version: cosa.version, cuarto, motivo: MOTIVO });
      avisar(`«${cosa.nombre}» pasó a ${cuarto}`);
      alTerminar();
    } catch (e) {
      setError(mensajeDe(e));
    } finally {
      setOcupado(false);
    }
  }
  return (
    <Dialogo abierto onCerrar={alCerrar} titulo="Mover de cuarto" area="casa" clase="inv-ficha">
      <form onSubmit={(ev) => void mover(ev)}>
        <Selector etiqueta="Cuarto" value={cuarto} onChange={(e) => setCuarto(e.target.value)}>
          {cuartos.map((c) => <option key={c.nombre} value={c.nombre}>{c.nombre}</option>)}
        </Selector>
        {error && <p role="alert" className="inv-error">{error}</p>}
        <Acciones ocupado={ocupado} enviar="Mover" cancelar={alCerrar} deshabilitado={cuarto === cosa.cuarto} />
      </form>
    </Dialogo>
  );
}

/** Añadir un papel (recibo, manual…): su propio registro con su foto, o su enlace. */
export function DialogoDePapel({ areaId, cosa, tipoInicial, compartida, alCerrar, alTerminar }: { areaId: string; cosa: Ficha["cosa"]; tipoInicial?: string; compartida: boolean; alCerrar: () => void; alTerminar: () => void }) {
  const avisar = useAviso();
  const [tipo, setTipo] = useState(tipoInicial ?? "Recibo");
  const [fecha, setFecha] = useState("");
  const [texto, setTexto] = useState("");
  const [enlace, setEnlace] = useState("");
  const [foto, setFoto] = useState<File | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function guardar(ev: FormEvent) {
    ev.preventDefault();
    setError(null);
    if (!foto && !enlace.trim() && !texto.trim()) return setError("Pon la foto del papel, su enlace o lo que dice.");
    if (enlace.trim() && !/^https?:\/\/\S+$/.test(enlace.trim())) return setError("El enlace debe empezar con http:// o https://.");
    setOcupado(true);
    try {
      // la foto se prepara antes de crear el papel: si es un PDF o no se abre, no queda un papel vacío
      const lista = foto ? await prepararFoto(foto) : null;
      const r = await accion<{ papel: string }>("casa.anadir_papel", { area: areaId, cosa: cosa.cosa, tipo, ...(fecha ? { fecha } : {}), ...(texto.trim() ? { texto: texto.trim() } : {}), ...(enlace.trim() ? { enlace: enlace.trim() } : {}), motivo: MOTIVO });
      if (lista) {
        try {
          await subirTicket(r.papel, lista);
          fotoCambiada(r.papel);
        } catch (e) {
          avisar(`El papel quedó guardado, pero no su foto: ${mensajeDe(e)}`);
        }
      }
      avisar(`${tipo} añadido a «${cosa.nombre}»`);
      alTerminar();
    } catch (e) {
      setError(mensajeDe(e));
    } finally {
      setOcupado(false);
    }
  }
  return (
    <Dialogo abierto onCerrar={alCerrar} titulo="Añadir un papel" area="casa" clase="inv-ficha">
      <form onSubmit={(ev) => void guardar(ev)}>
        <Selector etiqueta="Qué papel es" value={tipo} onChange={(e) => setTipo(e.target.value)}>
          {["Recibo", "Manual", "Garantía", "Otro"].map((t) => <option key={t} value={t}>{t}</option>)}
        </Selector>
        <FormaDeFoto etiqueta="Foto del papel" archivo={foto} alElegir={setFoto} error={null} />
        <Campo etiqueta="Enlace (un manual en línea)" value={enlace} onChange={(e) => setEnlace(e.target.value)} placeholder="https://" inputMode="url" />
        <Campo etiqueta="Lo que dice (para encontrarlo al buscar)" value={texto} onChange={(e) => setTexto(e.target.value)} maxLength={2000} placeholder="Cafetera de filtro, 22 de junio" />
        <Campo etiqueta="Fecha del papel" type="date" value={fecha} max={hoyLocal()} onChange={(e) => setFecha(e.target.value)} />
        <p className="gris chica">Por ahora se guardan fotos, no PDF.{compartida ? " Lo verá quien ve esta Casa." : ""}</p>
        {error && <p role="alert" className="inv-error">{error}</p>}
        <Acciones ocupado={ocupado} enviar="Añadir" cancelar={alCerrar} />
      </form>
    </Dialogo>
  );
}

/** Un papel: su foto en grande, lo que dice, su enlace; cambiar la foto o quitarlo. */
export function DialogoVerPapel({ areaId, papel, escribe, oculto, alCerrar, alCambiar }: { areaId: string; papel: Ficha["papeles"][number]; escribe: boolean; oculto: boolean; alCerrar: () => void; alCambiar: () => void }) {
  const avisar = useAviso();
  const entrada = useRef<HTMLInputElement>(null);
  const [ocupado, setOcupado] = useState(false);
  const [revelada, setRevelada] = useState(false);
  async function cambiarFoto(f: File | undefined) {
    if (!f) return;
    setOcupado(true);
    try {
      await guardarFoto(papel.papel, f);
      avisar("Foto guardada");
      alCambiar();
    } catch (e) {
      avisar(mensajeDe(e));
    } finally {
      setOcupado(false);
      if (entrada.current) entrada.current.value = "";
    }
  }
  async function quitar() {
    setOcupado(true);
    try {
      await accion("casa.quitar_papel", { area: areaId, papel: papel.papel, version: papel.version, motivo: MOTIVO });
      avisar(`${papel.tipo} quitado`);
      alCambiar();
      alCerrar();
    } catch (e) {
      avisar(mensajeDe(e));
    } finally {
      setOcupado(false);
    }
  }
  return (
    <Dialogo abierto onCerrar={alCerrar} titulo={papel.tipo} area="casa" clase="inv-ficha inv-papel-grande">
      {papel.con_foto &&
        (oculto && !revelada ? (
          <button type="button" className="boton" onClick={() => setRevelada(true)}>Mostrar la foto</button>
        ) : (
          <img className="inv-papel-foto" src={urlDeFoto(papel.papel)} alt={`Foto del papel: ${papel.tipo}`} />
        ))}
      {papel.fecha && <p>Fecha: {diaMesAnio(papel.fecha)}</p>}
      {papel.texto && <p>{oculto ? <Mascara texto="oculto" /> : papel.texto}</p>}
      {papel.enlace && !oculto && <p><a href={papel.enlace} target="_blank" rel="noopener noreferrer">Abrir el enlace</a></p>}
      <div className="acciones">
        {escribe && <button type="button" className="boton" disabled={ocupado} onClick={() => entrada.current?.click()}>{papel.con_foto ? "Cambiar la foto" : "Añadir la foto"}</button>}
        {escribe && <button type="button" className="boton" disabled={ocupado} onClick={() => void quitar()}>Quitar este papel</button>}
        <button type="button" className="boton pri" onClick={alCerrar}>Cerrar</button>
        <input ref={entrada} type="file" accept="image/*" hidden onChange={(e) => void cambiarFoto(e.currentTarget.files?.[0])} />
      </div>
    </Dialogo>
  );
}

export function DialogoDeFoto({ cosa, alCerrar, alTerminar }: { cosa: Ficha["cosa"]; alCerrar: () => void; alTerminar: () => void }) {
  const avisar = useAviso();
  const [foto, setFoto] = useState<File | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function guardar(ev: FormEvent) {
    ev.preventDefault();
    if (!foto) return setError("Elige una foto.");
    setOcupado(true);
    try {
      await guardarFoto(cosa.cosa, foto);
      avisar("Foto guardada");
      alTerminar();
    } catch (e) {
      setError(mensajeDe(e));
    } finally {
      setOcupado(false);
    }
  }
  async function quitar() {
    setOcupado(true);
    try {
      const r = await fetch(`/api/ticket/${cosa.cosa}`, { method: "DELETE", credentials: "same-origin" });
      if (!r.ok && r.status !== 404) throw new Error("No se pudo quitar la foto.");
      fotoCambiada(cosa.cosa);
      avisar("Foto quitada: vuelve su dibujo");
      alTerminar();
    } catch (e) {
      setError(mensajeDe(e));
    } finally {
      setOcupado(false);
    }
  }
  return (
    <Dialogo abierto onCerrar={alCerrar} titulo={cosa.con_foto ? "Cambiar la foto" : "Añadir una foto"} area="casa" clase="inv-ficha">
      <form onSubmit={(ev) => void guardar(ev)}>
        <FormaDeFoto etiqueta="Foto de la cosa" archivo={foto} alElegir={setFoto} error={null} />
        {error && <p role="alert" className="inv-error">{error}</p>}
        <div className="acciones">
          {cosa.con_foto && <button type="button" className="boton" disabled={ocupado} onClick={() => void quitar()}>Quitar la foto</button>}
          <button type="button" className="boton" onClick={alCerrar}>Cancelar</button>
          <button type="submit" className="boton pri" disabled={ocupado || !foto}>{ocupado ? "Guardando…" : "Guardar"}</button>
        </div>
      </form>
    </Dialogo>
  );
}

export function DialogoDeSalida({ areaId, cosa, alCerrar, alTerminar, alQuitada }: { areaId: string; cosa: Ficha["cosa"]; alCerrar: () => void; alTerminar: () => void; alQuitada: () => void }) {
  const avisar = useAviso();
  const [como, setComo] = useState("dada");
  const [fecha, setFecha] = useState(hoyLocal());
  const [precio, setPrecio] = useState("");
  const [ocupado, setOcupado] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function guardar(ev: FormEvent) {
    ev.preventDefault();
    if (como === "vendida" && !costoValido(precio)) return setError("El precio va en pesos, por ejemplo 500.");
    setOcupado(true);
    try {
      if (como === "error") {
        await accion("casa.quitar_cosa", { area: areaId, cosa: cosa.cosa, version: cosa.version, motivo: MOTIVO });
        avisar(`«${cosa.nombre}» se quitó del inventario`);
        return alQuitada();
      }
      await accion("casa.sacar_cosa", { area: areaId, cosa: cosa.cosa, version: cosa.version, como, fecha, ...(como === "vendida" && precio.trim() ? { precio: precio.trim() } : {}), motivo: MOTIVO });
      avisar(`«${cosa.nombre}» ya no está en lo que tienes; queda guardada`);
      alTerminar();
    } catch (e) {
      setError(mensajeDe(e));
    } finally {
      setOcupado(false);
    }
  }
  return (
    <Dialogo abierto onCerrar={alCerrar} titulo="Ya no la tengo" area="casa" clase="inv-ficha">
      <form onSubmit={(ev) => void guardar(ev)}>
        <p className="gris chica">{como === "error" ? "Se quita del inventario con sus papeles y su mantenimiento. Su garantía y sus quehaceres no se borran." : "No se borra: sale del total y queda en «Lo que salió», por si la quieres recuperar."}</p>
        <Selector etiqueta="Qué pasó" value={como} onChange={(e) => setComo(e.target.value)}>
          <option value="dada">La di</option>
          <option value="vendida">La vendí</option>
          <option value="error">La anoté por error</option>
        </Selector>
        {como !== "error" && <Campo etiqueta="Cuándo" type="date" value={fecha} max={hoyLocal()} onChange={(e) => setFecha(e.target.value)} />}
        {como === "vendida" && <Campo etiqueta="En cuánto la vendiste (en pesos)" value={precio} onChange={(e) => setPrecio(e.target.value)} inputMode="decimal" />}
        {error && <p role="alert" className="inv-error">{error}</p>}
        <Acciones ocupado={ocupado} enviar={como === "error" ? "Quitarla" : "Guardar"} cancelar={alCerrar} />
      </form>
    </Dialogo>
  );
}

/** Poner o corregir la garantía de una cosa, por meses o por fecha. */
export function DialogoDeGarantia({ areaId, cosa, alCerrar, alTerminar }: { areaId: string; cosa: Ficha["cosa"]; alCerrar: () => void; alTerminar: () => void }) {
  const avisar = useAviso();
  const [modo, setModo] = useState("24");
  const [compra, setCompra] = useState(cosa.compra_el ?? "");
  const [hasta, setHasta] = useState("");
  const [ocupado, setOcupado] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function guardar(ev: FormEvent) {
    ev.preventDefault();
    if (modo !== "fecha" && !compra) return setError("Para contar los meses, pon la fecha de compra.");
    if (modo === "fecha" && !hasta) return setError("Elige la fecha en que termina.");
    setOcupado(true);
    try {
      await accion("casa.cambiar_cosa", { area: areaId, cosa: cosa.cosa, version: cosa.version, ...(compra !== (cosa.compra_el ?? "") ? { compra_el: compra || null } : {}), ...(modo === "fecha" ? { garantia_hasta: hasta } : { garantia_meses: Number(modo) }), motivo: MOTIVO });
      avisar("Garantía guardada");
      alTerminar();
    } catch (e) {
      setError(mensajeDe(e));
    } finally {
      setOcupado(false);
    }
  }
  return (
    <Dialogo abierto onCerrar={alCerrar} titulo="Garantía" area="casa" clase="inv-ficha">
      <form onSubmit={(ev) => void guardar(ev)}>
        <Campo etiqueta="Fecha de compra" type="date" value={compra} max={hoyLocal()} onChange={(e) => setCompra(e.target.value)} />
        <Selector etiqueta="Cuánto dura" value={modo} onChange={(e) => setModo(e.target.value)}>
          {PLAZOS.map((p) => <option key={p.meses} value={p.meses}>{p.texto}</option>)}
          <option value="fecha">Hasta una fecha</option>
        </Selector>
        {modo === "fecha" && <Campo etiqueta="Termina el" type="date" value={hasta} onChange={(e) => setHasta(e.target.value)} />}
        <p className="gris chica">Nodo te avisa 30 días antes de que termine.</p>
        {error && <p role="alert" className="inv-error">{error}</p>}
        <Acciones ocupado={ocupado} enviar="Guardar" cancelar={alCerrar} />
      </form>
    </Dialogo>
  );
}

/** Lo que se necesita a la mano para pedir la garantía. No contacta a nadie. */
export function DialogoUsarGarantia({ ficha, oculto, alCerrar, alVerPapel }: { ficha: Ficha; oculto: boolean; alCerrar: () => void; alVerPapel: (papel: string) => void }) {
  const u = ficha.para_usar_la_garantia;
  const fila = (que: string, valor: ReactNode) => (
    <div><dt>{que}</dt><dd>{valor}</dd></div>
  );
  return (
    <Dialogo abierto onCerrar={alCerrar} titulo="Usar la garantía" area="casa" clase="inv-ficha">
      <p className="gris chica">Estos son tus datos para llevarlos a la tienda o a la marca. Nodo no contacta a nadie.</p>
      <dl className="inv-datos">
        {fila("Cosa", ficha.cosa.nombre)}
        {fila("Tienda", u.tienda ?? "Sin anotar")}
        {fila("Comprada el", u.compra_el ? diaMesAnio(u.compra_el) : "Sin anotar")}
        {fila("Número de serie", u.serie ? (oculto ? <Mascara texto="oculto" /> : u.serie) : "Sin anotar")}
        {fila("Garantía hasta", ficha.garantia.hasta ? diaMesAnio(ficha.garantia.hasta) : "Sin anotar")}
        {fila("Recibo", u.recibo ? <button type="button" className="inv-enlace" onClick={() => alVerPapel(u.recibo!.papel)}>Ver el recibo</button> : "No lo has guardado")}
        {ficha.cosa.costo && fila("Costó", <Mascara texto={dinero0(ficha.cosa.costo)} />)}
      </dl>
      <div className="acciones"><button type="button" className="boton pri" onClick={alCerrar}>Listo</button></div>
    </Dialogo>
  );
}

export function DialogoDeArreglo({ areaId, cosa, quehaceres, alCerrar, alTerminar }: { areaId: string; cosa: Ficha["cosa"]; quehaceres: { quehacer: string; tarea: string }[]; alCerrar: () => void; alTerminar: () => void }) {
  const avisar = useAviso();
  const [que, setQue] = useState("");
  const [fecha, setFecha] = useState(hoyLocal());
  const [costo, setCosto] = useState("");
  const [quehacer, setQuehacer] = useState("");
  const [ocupado, setOcupado] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function guardar(ev: FormEvent) {
    ev.preventDefault();
    if (!que.trim()) return setError("Escribe qué le hiciste.");
    if (!costoValido(costo)) return setError("El costo va en pesos, por ejemplo 500.");
    setOcupado(true);
    try {
      await accion("casa.anotar_arreglo", { area: areaId, cosa: cosa.cosa, que: que.trim(), fecha, ...(costo.trim() ? { costo: costo.trim() } : {}), ...(quehacer ? { quehacer } : {}), motivo: MOTIVO });
      avisar("Anotado");
      alTerminar();
    } catch (e) {
      setError(mensajeDe(e));
    } finally {
      setOcupado(false);
    }
  }
  return (
    <Dialogo abierto onCerrar={alCerrar} titulo="Anotar lo que le hiciste" area="casa" clase="inv-ficha">
      <form onSubmit={(ev) => void guardar(ev)}>
        <Campo etiqueta="Qué le hiciste" value={que} onChange={(e) => setQue(e.target.value)} placeholder="Cambiar el filtro de agua" maxLength={200} autoFocus />
        <Campo etiqueta="Cuándo" type="date" value={fecha} max={hoyLocal()} onChange={(e) => setFecha(e.target.value)} />
        <Campo etiqueta="Lo que costó (en pesos, si costó)" value={costo} onChange={(e) => setCosto(e.target.value)} inputMode="decimal" />
        {quehaceres.length > 0 && (
          <Selector etiqueta="Es el quehacer de la casa…" value={quehacer} onChange={(e) => setQuehacer(e.target.value)}>
            <option value="">Ninguno, fue algo suelto</option>
            {quehaceres.map((q) => <option key={q.quehacer} value={q.quehacer}>{q.tarea}</option>)}
          </Selector>
        )}
        {error && <p role="alert" className="inv-error">{error}</p>}
        <Acciones ocupado={ocupado} enviar="Anotar" cancelar={alCerrar} />
      </form>
    </Dialogo>
  );
}

export function DialogoLigarQuehacer({ areaId, cosa, quehaceres, alCerrar, alTerminar }: { areaId: string; cosa: Ficha["cosa"]; quehaceres: { quehacer: string; tarea: string }[]; alCerrar: () => void; alTerminar: () => void }) {
  const avisar = useAviso();
  const [q, setQ] = useState(quehaceres[0]?.quehacer ?? "");
  const [ocupado, setOcupado] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function guardar(ev: FormEvent) {
    ev.preventDefault();
    setOcupado(true);
    try {
      await accion("casa.ligar_quehacer", { area: areaId, cosa: cosa.cosa, quehacer: q, motivo: MOTIVO });
      avisar("Quehacer ligado");
      alTerminar();
    } catch (e) {
      setError(mensajeDe(e));
    } finally {
      setOcupado(false);
    }
  }
  return (
    <Dialogo abierto onCerrar={alCerrar} titulo="Ligar un quehacer" area="casa" clase="inv-ficha">
      <form onSubmit={(ev) => void guardar(ev)}>
        <p className="gris chica">Un quehacer que ya tienes en Casa, como limpiar o cambiar el filtro, saldrá aquí. No cambia a quién le toca ni cuándo.</p>
        <Selector etiqueta="Quehacer" value={q} onChange={(e) => setQ(e.target.value)}>
          {quehaceres.map((x) => <option key={x.quehacer} value={x.quehacer}>{x.tarea}</option>)}
        </Selector>
        {error && <p role="alert" className="inv-error">{error}</p>}
        <Acciones ocupado={ocupado} enviar="Ligar" cancelar={alCerrar} />
      </form>
    </Dialogo>
  );
}
