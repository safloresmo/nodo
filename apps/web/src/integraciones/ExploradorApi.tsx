import { useEffect, useMemo, useState } from "react";
import { accion } from "../lib/api.ts";
import { useCopiar } from "./Copiable.tsx";
import { type Esquema, camposDe, ejemploDe } from "./ejemplo-api.ts";

type Operacion = { id: string; resumen: string; grupo: string; permiso: "leer" | "datos" | "definicion"; entrada: Esquema };
const NIVEL = { leer: "Leer", datos: "Datos", definicion: "Definición" } as const;

type OpenApi = { paths: Record<string, { post: { summary: string; tags: string[]; "x-nodo-permiso": Operacion["permiso"]; requestBody: { content: { "application/json": { schema: Esquema } } } } }> };

function aOperaciones(doc: OpenApi): Operacion[] {
  return Object.entries(doc.paths)
    .map(([ruta, { post }]) => ({ id: ruta.replace("/api/v1/acciones/", ""), resumen: post.summary, grupo: post.tags[0] ?? "otras", permiso: post["x-nodo-permiso"], entrada: post.requestBody.content["application/json"].schema }))
    .sort((a, b) => a.id.localeCompare(b.id));
}

const sinAcentos = (t: string) => t.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

function Accion({ op, abierta }: { op: Operacion; abierta: boolean }) {
  const copiar = useCopiar();
  const [visible, setVisible] = useState(abierta);
  const ejemplo = useMemo(() => JSON.stringify(ejemploDe(op.entrada), null, 2), [op]);
  const [cuerpo, setCuerpo] = useState(ejemplo);
  const [confirmando, setConfirmando] = useState(false);
  const [resultado, setResultado] = useState<{ ok: boolean; texto: string } | null>(null);
  const [corriendo, setCorriendo] = useState(false);
  const url = `${location.origin}/api/v1/acciones/${op.id}`;
  const escribe = op.permiso !== "leer";
  const pideMotivo = op.entrada.required?.includes("motivo") ?? false;

  let valido: unknown;
  let errorDeCuerpo = "";
  try {
    valido = JSON.parse(cuerpo);
  } catch {
    errorDeCuerpo = "El JSON no es válido.";
  }
  const sinMotivo = pideMotivo && !errorDeCuerpo && !(typeof (valido as { motivo?: unknown })?.motivo === "string" && (valido as { motivo: string }).motivo.trim());

  const curl = `curl -X POST '${url}' \\\n  -H 'Authorization: Bearer TU_LLAVE' \\\n  -H 'Content-Type: application/json' \\\n  -d '${JSON.stringify(JSON.parse(cuerpo || "{}") as unknown).replaceAll("'", "'\\''")}'`;

  async function correr() {
    setConfirmando(false);
    setCorriendo(true);
    setResultado(null);
    try {
      setResultado({ ok: true, texto: JSON.stringify(await accion(op.id, valido), null, 2) });
    } catch (e) {
      setResultado({ ok: false, texto: e instanceof Error ? e.message : "No se pudo ejecutar." });
    } finally {
      setCorriendo(false);
    }
  }
  const probar = () => (escribe ? setConfirmando(true) : void correr());

  return (
    <details id={`accion-${op.id}`} className="api-accion" open={abierta || undefined} onToggle={(e) => e.currentTarget.open && setVisible(true)}>
      <summary>
        <span className="api-nombre">{op.id.replace(/_/g, "_\u200b")}</span>
        <span className={`api-nivel ${escribe ? "escribe" : ""}`}>{NIVEL[op.permiso]}</span>
      </summary>
      {visible && (
        <div className="api-cuerpo">
          <p>{op.resumen}</p>
          {camposDe(op.entrada).length > 0 ? (
            <ul className="api-campos">
              {camposDe(op.entrada).map((c) => (
                <li key={c.nombre}>
                  <code>{c.nombre}</code> · {c.tipo} · {c.obligatorio ? "obligatorio" : "opcional"}
                  {c.valores && <> · {c.valores.join(", ")}</>}
                </li>
              ))}
            </ul>
          ) : (
            <p className="gris">No lleva campos: manda {"{}"}.</p>
          )}
          <label className="api-cajon">
            <span>Cuerpo JSON (editable)</span>
            <textarea value={cuerpo} onChange={(e) => { setCuerpo(e.target.value); setConfirmando(false); }} rows={Math.min(12, cuerpo.split("\n").length + 1)} spellCheck={false} />
          </label>
          {errorDeCuerpo && <p role="alert" className="api-error">{errorDeCuerpo}</p>}
          <div className="api-botones">
            <button type="button" className="boton" disabled={!!errorDeCuerpo} onClick={() => copiar(curl, "curl copiado")}>Copiar curl</button>
            <button type="button" className="boton" onClick={() => copiar(cuerpo, "JSON copiado")}>Copiar JSON</button>
            <button type="button" className="boton" onClick={() => copiar(`${location.origin}${location.pathname}#accion-${op.id}`, "Enlace copiado")}>Copiar enlace</button>
            <button type="button" className="boton pri" disabled={!!errorDeCuerpo || corriendo} onClick={probar}>{corriendo ? "Probando…" : "Probar"}</button>
          </div>
          {confirmando && (
            <div role="alertdialog" aria-label="Confirmar" className="api-confirmar">
              <p>Esta acción cambia tus datos de verdad, con tu sesión. ¿La ejecuto?</p>
              {sinMotivo && <p role="alert" className="api-error">Escribe el campo «motivo» en el cuerpo para poder ejecutarla.</p>}
              <div className="api-botones">
                <button type="button" className="boton pri" disabled={sinMotivo} onClick={correr} autoFocus>Sí, ejecutar</button>
                <button type="button" className="boton" onClick={() => setConfirmando(false)}>Cancelar</button>
              </div>
            </div>
          )}
          {resultado && (
            <details open className="api-respuesta">
              <summary>{resultado.ok ? "Respuesta" : "Error"}</summary>
              <pre tabIndex={0} className={resultado.ok ? "" : "api-error"}>{resultado.texto}</pre>
            </details>
          )}
        </div>
      )}
    </details>
  );
}

/** Todas las acciones, por área, con búsqueda mientras se escribe, ejemplos para copiar y un botón para probarlas. */
export function ExploradorApi() {
  const [ops, setOps] = useState<Operacion[] | null>(null);
  const [fallo, setFallo] = useState(false);
  const [q, setQ] = useState("");
  const [hash, setHash] = useState(location.hash);
  useEffect(() => {
    fetch("/api/docs").then((r) => r.json() as Promise<OpenApi>).then((d) => setOps(aOperaciones(d)), () => setFallo(true));
    const f = () => { setHash(location.hash); setQ(""); };
    addEventListener("hashchange", f);
    return () => removeEventListener("hashchange", f);
  }, []);
  const elegida = decodeURIComponent(hash).replace(/^#accion-/, "");
  useEffect(() => {
    if (ops && hash.startsWith("#accion-")) document.getElementById(decodeURIComponent(hash).slice(1))?.scrollIntoView({ block: "start" });
  }, [ops, hash]);

  const grupos = useMemo(() => {
    const t = sinAcentos(q.trim());
    const m = new Map<string, Operacion[]>();
    for (const o of ops ?? []) if (!t || sinAcentos(`${o.id} ${o.resumen}`).includes(t)) m.set(o.grupo, [...(m.get(o.grupo) ?? []), o]);
    return [...m];
  }, [ops, q]);

  if (fallo) return <p role="alert" className="api-error">No se pudo cargar la lista de acciones.</p>;
  if (!ops) return <p className="gris" role="status">Cargando acciones…</p>;
  return (
    <div className="api-explorador">
      <label className="api-cajon">
        <span>Buscar una acción</span>
        <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="registrar, gasto, cuartos…" autoComplete="off" />
      </label>
      <p className="gris" role="status">{grupos.reduce((n, [, l]) => n + l.length, 0)} de {ops.length} acciones</p>
      {grupos.map(([grupo, lista]) => (
        <section key={grupo} aria-label={grupo}>
          <h3 className="api-grupo">{grupo}</h3>
          {lista.map((o) => <Accion key={o.id} op={o} abierta={o.id === elegida} />)}
        </section>
      ))}
    </div>
  );
}
