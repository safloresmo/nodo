import { type CSSProperties, type FormEvent, useRef, useState } from "react";
import { reducirFoto, subirTicket, vistaPrevia } from "../lib/fotoDeTicket.ts";
import { useAviso } from "../ui/Aviso.tsx";
import { Campo } from "../ui/Campo.tsx";
import { Dialogo } from "../ui/Dialogo.tsx";
import { DibujoDeAuto, Emblema, Escena, PlacaDeAuto, fotoCambio, useFotoDeAuto } from "./Dibujo.tsx";
import { Recorte } from "./Recorte.tsx";
import { escribir, mensajeDe } from "./cambios.ts";
import { COLORES, COLORES_DE_FRANJA, FONDOS, FONDOS_DE_PLACA, FRANJAS, type FilaDeAuto, POSICIONES, PINTURAS, TIPOS, tono } from "./datos.ts";

/** Un grupo de colores para elegir: el color no es la única señal, cada uno lleva su nombre y el elegido, su palomita. */
function Colores({ nombre, elegido, lista, alElegir }: { nombre: string; elegido: string; lista: { nombre: string; c: string; sobre: string }[]; alElegir: (n: string) => void }) {
  return (
    <fieldset>
      <legend>
        {nombre} <span className="auto-elegido">{elegido}</span>
      </legend>
      <div className="auto-colores" role="group" aria-label={nombre}>
        {lista.map((c) => (
          <button key={c.nombre} type="button" aria-label={c.nombre} title={c.nombre} aria-pressed={c.nombre === elegido} onClick={() => alElegir(c.nombre)}>
            <i style={{ "--c": tono(c.c), "--t": tono(c.sobre) } as CSSProperties} />
          </button>
        ))}
      </div>
    </fieldset>
  );
}

/** Aspecto y placa: dibujo o foto propia, tipo, color y la placa con su vista previa en vivo. */
export function HojaAspecto({ areaId, auto, abierto, onCerrar }: { areaId: string; auto: FilaDeAuto; abierto: boolean; onCerrar: () => void }) {
  return (
    <Dialogo abierto={abierto} onCerrar={onCerrar} titulo="Aspecto y placa" clase="auto-hoja ancha" area="auto">
      <Formulario areaId={areaId} auto={auto} onCerrar={onCerrar} />
    </Dialogo>
  );
}

function Formulario({ areaId, auto, onCerrar }: { areaId: string; auto: FilaDeAuto; onCerrar: () => void }) {
  const avisar = useAviso();
  const guardada = useFotoDeAuto(auto.auto, false);
  const [tipo, setTipo] = useState(auto.tipo ?? "Sedán");
  const [color, setColor] = useState(auto.color ?? "Plata");
  const [numero, setNumero] = useState(auto.placa?.numero ?? "");
  const [franja, setFranja] = useState(auto.placa?.franja ?? "");
  const [fondo, setFondo] = useState(auto.placa?.fondo ?? "Crema");
  const [colorFranja, setColorFranja] = useState(auto.placa?.color_franja ?? "Verde");
  const [posicion, setPosicion] = useState(auto.placa?.posicion ?? "Arriba");
  // lo que se ve: el dibujo o la foto. La foto nueva espera aquí hasta guardar; «quitar» también.
  const [verFoto, setVerFoto] = useState<boolean | null>(null);
  const [nueva, setNueva] = useState<{ blob: Blob; vista: string } | null>(null);
  const [quitada, setQuitada] = useState(false);
  const [recortando, setRecortando] = useState<string | null>(null);
  const [leyendo, setLeyendo] = useState(false);
  const [ocupado, setOcupado] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const entrada = useRef<HTMLInputElement>(null);

  const fotoActual = quitada ? null : (nueva?.vista ?? guardada);
  const enFoto = verFoto ?? Boolean(fotoActual);
  const mostrada = enFoto ? fotoActual : null;

  async function elegirArchivo(archivo: File | undefined) {
    if (!archivo) return;
    setLeyendo(true);
    setError(null);
    try {
      setRecortando(await vistaPrevia(await reducirFoto(archivo)));
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudo abrir esa imagen.");
    } finally {
      setLeyendo(false);
      if (entrada.current) entrada.current.value = "";
    }
  }

  async function alRecortar(blob: Blob) {
    setNueva({ blob, vista: await vistaPrevia(blob) });
    setQuitada(false);
    setVerFoto(true);
    setRecortando(null);
  }

  async function guardar(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setOcupado(true);
    try {
      const antes = auto.placa;
      const placa: Record<string, string | null> = {};
      if (numero.trim() !== (antes?.numero ?? "")) placa.numero = numero.trim();
      if ((franja.trim() || null) !== (antes?.franja ?? null)) placa.franja = franja.trim() || null;
      if (fondo !== (antes?.fondo ?? "Crema") && (numero.trim() || antes)) placa.fondo = fondo;
      if (colorFranja !== (antes?.color_franja ?? "Verde") && (numero.trim() || antes)) placa.color_franja = colorFranja;
      if (posicion !== (antes?.posicion ?? "Arriba") && (numero.trim() || antes)) placa.posicion = posicion;
      const dato: Record<string, unknown> = {};
      if (tipo !== (auto.tipo ?? "Sedán")) dato.tipo = tipo;
      if (color !== (auto.color ?? "Plata")) dato.color = color;
      // sin número no hay placa: si había una, se quita; si no, no se guarda una a medias
      if (!numero.trim() && antes) dato.placa = null;
      else if (Object.keys(placa).length && (numero.trim() || antes)) dato.placa = placa;
      if (Object.keys(dato).length) await escribir("auto.definir_auto", { area: areaId, auto: auto.auto, version: auto.version, ...dato });
      let fotoFallo: string | null = null;
      try {
        if (enFoto && nueva) {
          await subirTicket(auto.auto, nueva.blob);
          fotoCambio(auto.auto);
        } else if ((!enFoto || quitada) && guardada) {
          await fetch(`/api/ticket/${auto.auto}`, { method: "DELETE", credentials: "same-origin" });
          fotoCambio(auto.auto);
        }
      } catch (x) {
        fotoFallo = x instanceof Error ? x.message : "intenta de nuevo";
      }
      if (fotoFallo) throw new Error(`Se guardó el aspecto, pero no la foto: ${fotoFallo}`);
      avisar("Cambios guardados");
      onCerrar();
    } catch (x) {
      setError(mensajeDe(x));
      setOcupado(false);
    }
  }

  const placaEnVivo = { numero, franja: franja.trim() || null, fondo, color_franja: colorFranja, posicion };
  const alta = { ...auto, tipo, color };

  return (
    <form className="auto-form" onSubmit={(e) => void guardar(e)}>
      <div className="auto-editor">
        <div className="auto-editor-vista">
          {recortando ? (
            <Recorte fuente={recortando} alTerminar={(b) => void alRecortar(b)} alCancelar={() => setRecortando(null)} />
          ) : (
            <>
              <Escena auto={alta} foto={mostrada} clase="auto-escena-editor">
                <Emblema auto={auto} />
              </Escena>
              <PlacaDeAuto placa={placaEnVivo} />
            </>
          )}
        </div>
        <div className="auto-editor-controles">
          <div className="segmentos ancho" role="group" aria-label="Qué se ve">
            <button type="button" aria-pressed={!enFoto} onClick={() => setVerFoto(false)}>
              Dibujo
            </button>
            <button type="button" aria-pressed={enFoto} onClick={() => setVerFoto(true)}>
              Mi foto
            </button>
          </div>
          {enFoto ? (
            <div className="auto-botones">
              <input ref={entrada} type="file" accept="image/*" hidden onChange={(e) => void elegirArchivo(e.target.files?.[0])} />
              <button type="button" className="boton" disabled={leyendo} onClick={() => entrada.current?.click()}>
                {leyendo ? "Preparando la foto…" : fotoActual ? "Cambiar foto" : "Elegir una foto"}
              </button>
              {fotoActual && (
                <>
                  <button type="button" className="boton" onClick={() => setRecortando(fotoActual)}>
                    Mover o recortar
                  </button>
                  <button type="button" className="boton texto" onClick={() => (setNueva(null), setQuitada(true), setVerFoto(false))}>
                    Quitar
                  </button>
                </>
              )}
            </div>
          ) : (
            <>
              {guardada && !quitada && <p className="auto-chica">Al guardar se quita tu foto y se ve el dibujo.</p>}
              <fieldset>
                <legend>Tipo</legend>
                <div className="auto-tipos" role="group" aria-label="Tipo">
                  {TIPOS.map((t) => (
                    <button key={t} type="button" aria-pressed={t === tipo} onClick={() => setTipo(t)}>
                      <DibujoDeAuto tipo={t} color={color} />
                      {t}
                    </button>
                  ))}
                </div>
              </fieldset>
              <Colores nombre="Color del auto" elegido={color} lista={COLORES.map((n) => ({ nombre: n, ...PINTURAS[n]! }))} alElegir={setColor} />
            </>
          )}
          <div className="auto-dos-campos">
            <Campo etiqueta="Número de placa" value={numero} onChange={(e) => setNumero(e.target.value)} maxLength={20} placeholder="ABC-123" autoCapitalize="characters" />
            <Campo etiqueta="Texto de la franja" value={franja} onChange={(e) => setFranja(e.target.value)} maxLength={30} placeholder="Tu estado" />
          </div>
          <Colores nombre="Fondo de la placa" elegido={fondo} lista={FONDOS.map((n) => ({ nombre: n, c: FONDOS_DE_PLACA[n]!.c, sobre: FONDOS_DE_PLACA[n]!.sobre }))} alElegir={setFondo} />
          <Colores nombre="Franja" elegido={colorFranja} lista={FRANJAS.map((n) => ({ nombre: n, c: COLORES_DE_FRANJA[n]!.c, sobre: COLORES_DE_FRANJA[n]!.texto }))} alElegir={setColorFranja} />
          <div className="segmentos ancho" role="group" aria-label="Dónde va la franja">
            {POSICIONES.map((p) => (
              <button key={p} type="button" aria-pressed={p === posicion} onClick={() => setPosicion(p)}>
                {p === "Arriba" ? "Franja arriba" : p === "Abajo" ? "Abajo" : "Sin franja"}
              </button>
            ))}
          </div>
        </div>
      </div>
      {error && (
        <p role="alert" className="auto-error">
          {error}
        </p>
      )}
      <div className="acciones">
        <button type="button" className="boton" onClick={onCerrar}>
          Cancelar
        </button>
        <button type="submit" className="boton pri" disabled={ocupado || Boolean(recortando)}>
          {ocupado ? "Guardando…" : "Guardar"}
        </button>
      </div>
    </form>
  );
}
