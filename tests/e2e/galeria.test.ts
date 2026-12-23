import { mkdirSync, writeFileSync } from "node:fs";
import { after, before, test } from "node:test";
import type { BrowserContext, Page } from "playwright-core";
import { type Entorno, accion, levantar, registrarse, usuarioNuevo } from "./entorno.ts";
import { type Galeria, sembrarGaleria } from "./galeria-datos.ts";

// La galería: una foto de cada pantalla de la app con datos inventados, para comparar antes y después de un cambio visual,
// y un informe de acomodo de tarjetas. Solo corre con CAPTURAS=<carpeta>; SOLO=finanzas,salud limita las áreas fotografiadas.
// No falla por lo que encuentra: deja <CAPTURAS>/acomodo.json, acomodo.txt y fallos.txt.
const CAPTURAS = process.env.CAPTURAS ?? "";
const SOLO = (process.env.SOLO ?? "").split(",").map((x) => x.trim()).filter(Boolean);

let entorno: Entorno | undefined;
before(async () => {
  if (CAPTURAS) entorno = await levantar();
});
after(() => entorno?.parar());

interface Pantalla {
  area: string;
  nombre: string;
  ruta: string;
  /** Un botón que se pulsa al llegar (la ficha de un proyecto es un panel). */
  clic?: string;
}
interface Hallazgo {
  pantalla: string;
  ancho: number;
  tipo: string;
  tarjeta: string;
  detalle: string;
}

const slug = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

/** Lo que mide el acomodo de las tarjetas en la página abierta; devuelve los hallazgos. */
function medir({ telefono }: { telefono: boolean }) {
  const hallazgos: { tipo: string; tarjeta: string; detalle: string }[] = [];
  const px = (n: number) => `${Math.round(n)} px`;
  const raiz = (document.getElementById("contenido") ?? document.querySelector("main") ?? document.body) as HTMLElement;
  const visible = (e: Element) => {
    const r = e.getBoundingClientRect();
    return r.width > 0 && r.height > 0 && (e as HTMLElement).checkVisibility?.() !== false && !e.closest("[inert], [hidden]");
  };
  // un carrusel o tira que se desliza a propósito
  const desliza = (e: Element | null) => {
    for (let x = e; x && x !== document.body; x = x.parentElement) {
      const cs = getComputedStyle(x);
      if (/(auto|scroll)/.test(cs.overflowX) && x.scrollWidth > x.clientWidth + 1) return true;
    }
    return false;
  };
  const SEL = ".hoja, .auto-tarjeta, .vistazo > section, .vistazo-hojas > section";
  const todas = [...raiz.querySelectorAll<HTMLElement>(SEL)].filter((e) => visible(e) && !desliza(e));
  const cartas = todas.filter((e) => !todas.some((o) => o !== e && o.contains(e)));
  const titulo = (e: HTMLElement) => {
    const h = e.querySelector("h1, h2, h3, h4, legend, [class*=titulo]");
    return (e.getAttribute("aria-label") || h?.textContent || e.textContent || "").replace(/\s+/g, " ").trim().slice(0, 40) || e.className.toString().slice(0, 30);
  };
  const hay = (tipo: string, e: HTMLElement, detalle: string) => hallazgos.push({ tipo, tarjeta: titulo(e), detalle });

  // grupos de hermanas dentro del mismo contenedor
  const grupos = new Map<Element, HTMLElement[]>();
  for (const c of cartas) if (c.parentElement) grupos.set(c.parentElement, [...(grupos.get(c.parentElement) ?? []), c]);
  for (const [padre, hijas] of grupos) {
    if (hijas.length < 2) continue;
    const cp = padre.getBoundingClientRect();
    const ps = getComputedStyle(padre);
    const derecha = cp.right - parseFloat(ps.paddingRight) - parseFloat(ps.borderRightWidth);
    const cajas = hijas.map((e) => ({ e, r: e.getBoundingClientRect() })).sort((a, b) => a.r.top - b.r.top || a.r.left - b.r.left);
    const filas: typeof cajas[] = [];
    for (const c of cajas) {
      const fila = filas.find((f) => Math.abs(f[0]!.r.top - c.r.top) <= 2);
      if (fila) fila.push(c);
      else filas.push([c]);
    }
    for (const f of filas) f.sort((a, b) => a.r.left - b.r.left);
    // 1. fila sin llenar
    if (innerWidth >= 900) {
      for (const f of filas) {
        const ultima = f[f.length - 1]!;
        const libre = derecha - ultima.r.right;
        if (libre > 24) hay("fila-sin-llenar", ultima.e, `quedan ${px(libre)} libres a la derecha (contenedor ${px(derecha - cp.left)}, fila de ${f.length})`);
      }
    }
    // 2. alto dispar
    for (const f of filas) {
      if (f.length < 2) continue;
      const altos = f.map((c) => c.r.height);
      if (Math.max(...altos) - Math.min(...altos) > 2) hay("alto-disparejo", f[altos.indexOf(Math.min(...altos))]!.e, `altos ${altos.map(px).join(" / ")} en la misma fila`);
    }
    // 4. separación dispareja y tarjetas encimadas
    const hor: number[] = [];
    const ver: number[] = [];
    for (const f of filas) for (let i = 1; i < f.length; i++) hor.push(f[i]!.r.left - f[i - 1]!.r.right);
    for (let i = 1; i < filas.length; i++) ver.push(Math.min(...filas[i]!.map((c) => c.r.top)) - Math.max(...filas[i - 1]!.map((c) => c.r.bottom)));
    const rango = (xs: number[]) => (xs.length ? Math.max(...xs) - Math.min(...xs) : 0);
    const nombre = hijas[0]!;
    if (rango(hor) > 2) hay("separacion-dispareja", nombre, `separación horizontal entre ${px(Math.min(...hor))} y ${px(Math.max(...hor))}`);
    if (rango(ver) > 2) hay("separacion-dispareja", nombre, `separación vertical entre ${px(Math.min(...ver))} y ${px(Math.max(...ver))}`);
    if (hor.length && ver.length && Math.abs(Math.min(...hor) - Math.min(...ver)) > 2) hay("separacion-dispareja", nombre, `horizontal ${px(Math.min(...hor))} contra vertical ${px(Math.min(...ver))}`);
    if (Math.min(...hor, ...ver, 0) < -1) hay("separacion-dispareja", nombre, `tarjetas encimadas (${px(Math.min(...hor, ...ver))})`);
  }

  // 3. hueco interior
  for (const hoja of cartas) {
    const caja = hoja.getBoundingClientRect();
    if (caja.height < 140) continue;
    const cs = getComputedStyle(hoja);
    const ini = caja.top + parseFloat(cs.paddingTop) + parseFloat(cs.borderTopWidth);
    const fin0 = caja.bottom - parseFloat(cs.paddingBottom) - parseFloat(cs.borderBottomWidth);
    const tramos: [number, number][] = [];
    const ver = (r: DOMRect) => r.height > 0 && r.width > 0 && tramos.push([r.top, r.bottom]);
    for (const e of hoja.querySelectorAll<HTMLElement>("*")) {
      if (!visible(e)) continue;
      const estilo = getComputedStyle(e);
      if (estilo.position === "absolute" && !e.matches("svg, img")) continue;
      if (e.matches("svg, img, canvas, button, input, select, textarea, progress, hr")) ver(e.getBoundingClientRect());
      else if (e.children.length === 0 && estilo.backgroundColor !== "rgba(0, 0, 0, 0)") ver(e.getBoundingClientRect());
      for (const n of e.childNodes) {
        if (n.nodeType !== Node.TEXT_NODE || !n.textContent?.trim()) continue;
        const rg = document.createRange();
        rg.selectNodeContents(n);
        ver(rg.getBoundingClientRect());
      }
    }
    if (!tramos.length) {
      hay("hueco-interior", hoja, `sin contenido visible en ${px(caja.height)} de alto`);
      continue;
    }
    tramos.sort((a, b) => a[0] - b[0]);
    let fin = ini;
    let mayor = 0;
    let donde = "arriba";
    tramos.forEach(([t, b], i) => {
      const g = t - fin;
      if (g > mayor) (mayor = g), (donde = i === 0 ? "arriba" : "en medio");
      fin = Math.max(fin, b);
    });
    if (fin0 - fin > mayor) (mayor = fin0 - fin), (donde = "al final");
    if (mayor > 72) hay("hueco-interior", hoja, `${px(mayor)} vacíos ${donde} de ${px(caja.height)}`);
  }

  // 5. desborde (de la página, de su tarjeta y texto cortado)
  if (document.documentElement.scrollWidth > innerWidth + 1) hallazgos.push({ tipo: "desborde", tarjeta: "página", detalle: `la página mide ${document.documentElement.scrollWidth} y la ventana ${innerWidth}` });
  const vistos = new Set<string>();
  for (const e of raiz.querySelectorAll<HTMLElement>("*")) {
    if (!visible(e) || e.closest("svg, .oculto-a-la-vista, .saltar") || desliza(e)) continue;
    const r = e.getBoundingClientRect();
    const carta = e.closest<HTMLElement>(SEL);
    const marca = (d: string, host: HTMLElement) => {
      const clave = `${titulo(host)}|${d}`;
      if (!vistos.has(clave)) (vistos.add(clave), hay("desborde", host, d));
    };
    if (r.right > innerWidth + 1 && getComputedStyle(e).position !== "fixed") marca(`<${e.tagName.toLowerCase()}.${String(e.className).split(" ")[0]}> llega a ${px(r.right)} con ventana de ${innerWidth}`, carta ?? e);
    else if (carta && e !== carta && r.right > carta.getBoundingClientRect().right + 1 && getComputedStyle(e).position !== "absolute") marca(`<${e.tagName.toLowerCase()}.${String(e.className).split(" ")[0]}> sobresale ${px(r.right - carta.getBoundingClientRect().right)} de su tarjeta`, carta);
    const cs = getComputedStyle(e);
    if (/(hidden|clip)/.test(cs.overflowX) && cs.textOverflow !== "ellipsis" && e.scrollWidth > e.clientWidth + 1 && e.textContent?.trim() && !e.matches("body, html")) marca(`texto cortado en <${e.tagName.toLowerCase()}.${String(e.className).split(" ")[0]}> (${e.scrollWidth} > ${e.clientWidth})`, carta ?? e);
  }

  // 6. toques chicos
  if (telefono) {
    for (const e of raiz.querySelectorAll<HTMLElement>("button, a[href], summary, [role=button]")) {
      if (!visible(e) || e.closest("svg, .saltar") || desliza(e)) continue;
      if (getComputedStyle(e).display === "inline" && e.closest("p, li, dd, span, label") && e.tagName === "A") continue;
      const r = e.getBoundingClientRect();
      // los enlaces «estirados» toman toda la tarjeta con un ::after: su zona táctil es la tarjeta
      const despues = getComputedStyle(e, "::after");
      if (despues.position === "absolute" && parseFloat(despues.height) > 40) continue;
      if (r.height < 43.5 || r.width < 43.5) hay("toque-chico", e.closest<HTMLElement>(SEL) ?? e, `«${(e.getAttribute("aria-label") || e.textContent || "").replace(/\s+/g, " ").trim().slice(0, 28)}» mide ${px(r.width)} × ${px(r.height)}`);
    }
  }
  return hallazgos;
}

/** Al final de la página: lo fijo (barra de abajo, avisos) que tape un botón o texto. */
function medirTapado() {
  const hallazgos: { tipo: string; tarjeta: string; detalle: string }[] = [];
  scrollTo(0, document.documentElement.scrollHeight);
  const fijos = [...document.querySelectorAll<HTMLElement>("body *")].filter((e) => ["fixed", "sticky"].includes(getComputedStyle(e).position) && e.checkVisibility() && e.getBoundingClientRect().height > 0 && e.getBoundingClientRect().bottom > innerHeight - 200 && e.getBoundingClientRect().top > innerHeight / 2);
  const raiz = document.getElementById("contenido") ?? document.body;
  for (const e of raiz.querySelectorAll<HTMLElement>("button, a[href], input, select, summary, h1, h2, h3, p, dd, td, li")) {
    // las etiquetas de gráficas y lo que está detrás de un diálogo abierto no cuentan
    if (e.closest("svg, figure, [class*=graf], [class*=vz-], dialog, [role=dialog]") || !e.checkVisibility() || document.querySelector("dialog[open]")) continue;
    if (fijos.some((f) => f.contains(e) || e.contains(f))) continue;
    const r = e.getBoundingClientRect();
    if (r.width === 0 || r.height === 0 || r.bottom < 0 || r.top > innerHeight) continue;
    // solo lo último de la página: lo demás se desliza por debajo de la barra y se puede subir
    if (r.bottom < innerHeight - 100) continue;
    const arriba = fijos.find((f) => {
      const c = f.getBoundingClientRect();
      return c.top < r.bottom - 2 && c.bottom > r.top + 2 && c.left < r.right - 2 && c.right > r.left + 2;
    });
    if (!arriba) continue;
    // solo cuenta si de verdad lo tapa en el centro del elemento
    const sobre = document.elementFromPoint(r.left + r.width / 2, Math.min(Math.max(r.top + r.height / 2, 1), innerHeight - 1));
    if (sobre && arriba.contains(sobre) && !e.contains(sobre)) hallazgos.push({ tipo: "tapado", tarjeta: (e.closest("section, article, .hoja")?.getAttribute("aria-label") ?? e.closest(".hoja, section, article")?.querySelector("h2, h3")?.textContent ?? "página").trim().slice(0, 40), detalle: `«${(e.textContent || e.getAttribute("aria-label") || "").replace(/\s+/g, " ").trim().slice(0, 28)}» queda bajo ${arriba.tagName.toLowerCase()}.${String(arriba.className).split(" ")[0]} (${Math.round(r.height)} px)` });
  }
  scrollTo(0, 0);
  return hallazgos;
}

async function esperarPantalla(page: Page) {
  await page.waitForLoadState("networkidle").catch(() => {});
  await page.waitForFunction(() => !/Cargando/.test(document.body.innerText) && !document.querySelector("[aria-busy=true], .esqueleto, .skeleton"), null, { timeout: 20_000 }).catch(() => {});
  await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => {})))).catch(() => {});
  await page.waitForTimeout(350);
}

async function foto(page: Page, ruta: string) {
  const v = page.viewportSize()!;
  if (v.width < 600) {
    // el teléfono crece hasta el contenido para que la barra de abajo quede al pie
    await page.setViewportSize({ width: v.width, height: Math.min(Math.max(v.height, await page.evaluate(() => document.documentElement.scrollHeight)), 12000) });
    await page.waitForTimeout(200);
    await page.screenshot({ path: ruta });
    await page.setViewportSize(v);
  } else await page.screenshot({ path: ruta, fullPage: true });
}

const CONFIGS = [
  { ancho: 1280, alto: 860, tema: "claro", foto: true, mide: true, movil: false },
  { ancho: 390, alto: 844, tema: "claro", foto: true, mide: true, movil: true },
  { ancho: 1280, alto: 860, tema: "oscuro", foto: true, mide: false, movil: false },
  { ancho: 1840, alto: 1000, tema: "claro", foto: false, mide: true, movil: false },
] as const;

test("galería de pantallas con datos inventados", { skip: !CAPTURAS, timeout: 55 * 60_000 }, async (t) => {
  mkdirSync(CAPTURAS, { recursive: true });
  const inicio = Date.now();
  const e = entorno!;
  // ---- la cuenta con datos
  const base = await e.contexto({ viewport: { width: 1280, height: 860 } });
  const p0 = await base.newPage();
  const usuario = usuarioNuevo("galeria");
  await registrarse(p0, usuario);
  await p0.waitForURL("**/");
  const g: Galeria = await sembrarGaleria(p0, usuario);
  const sesion = await base.storageState();
  const tableros = async (area: string) => (await accion<{ tableros: { tablero: string; nombre: string }[] }>(p0, "nucleo.listar_tableros", { area })).tableros;
  const A = g.areas;
  const pantallas: Pantalla[] = [
    { area: "inicio", nombre: "inicio", ruta: "/" },
    { area: "inicio", nombre: "tu-dia", ruta: "/tu-dia" },
    { area: "inicio", nombre: "cierre", ruta: "/tu-dia/cierre" },
    { area: "inicio", nombre: "semana", ruta: "/semana" },
    { area: "inicio", nombre: "anio", ruta: "/anio" },
    { area: "inicio", nombre: "soporte", ruta: "/soporte" },
  ];
  const enAreas = async (clave: string, extra: [string, string][]) => {
    const id = A[clave];
    if (!id) return;
    pantallas.push({ area: clave, nombre: "portada", ruta: `/a/${id}` });
    for (const tb of await tableros(id)) pantallas.push({ area: clave, nombre: `tablero-${slug(tb.nombre)}`, ruta: `/a/${id}/${tb.tablero}` });
    for (const [n, r] of extra) pantallas.push({ area: clave, nombre: n, ruta: `/a/${id}${r}` });
  };
  await enAreas("finanzas", [["movimientos", "/movimientos"], ["vence", "/vence"], ["mes", "/mes"], ["tarjeta", "/tarjeta"], ...["proyecciones", "deudas", "ingresos", "suscripciones", "inversiones", "rendimientos", "tandas", "amigos", "semanas", "historial", "telefono"].map((x): [string, string] => [x, `/finanzas/${x}`]), ["notas", "/notas"]]);
  await enAreas("trabajo", [["lo-que-te-toca", "/trabajo/toca"], ["notas", "/notas"]]);
  await enAreas("salud", [...["hoy", "peso", "entrenos", "alimentacion", "habitos", "agenda", "conexiones", "traer"].map((x): [string, string] => [x, `/salud/${x}`]), ["meta-de-comida", "/salud/meta-de-comida"], ["animo", "/salud/animo"], ["medicinas", "/salud/medicinas"], ["resumen-cita", "/resumen-cita"]]);
  await enAreas("casa", [["inventario", "/casa/inventario"], ["notas", "/notas"]]);
  await enAreas("proyectos", [["notas", "/notas"]]);
  if (A.proyectos) pantallas.push({ area: "proyectos", nombre: "ficha", ruta: `/a/${A.proyectos}`, clic: "button.proy-tarjeta" });
  await enAreas("deseados", [["regalar", "/regalar"]]);
  await enAreas("recetario", [["recetas", "/recetario/recetas"], ["mias", "/recetario/mias"], ["crear", "/recetario/crear"]]);
  await enAreas("impuestos", []);
  await enAreas("auto", []);
  await enAreas("mascotas", []);
  pantallas.push({ area: "documentos", nombre: "lista", ruta: "/documentos" }, { area: "yo", nombre: "portada", ruta: "/yo" }, { area: "espacios", nombre: "lista", ruta: "/espacios" }, { area: "espacios", nombre: "invitaciones", ruta: "/invitaciones" });
  for (const x of ["asistentes", "programacion", "aplicaciones", "widgets", "enlaces", "webhooks", "extensiones", "servicios", "api", "llaves"]) pantallas.push({ area: "integraciones", nombre: x, ruta: `/integraciones/${x}` });
  pantallas.push({ area: "integraciones", nombre: "portada", ruta: "/integraciones" });

  // ---- las páginas de detalle se buscan en los enlaces de su portada
  const buscar = async (area: string, desde: string, patron: RegExp, nombre: string, max = 1) => {
    if (SOLO.length && !SOLO.includes(area)) return;
    try {
      await p0.goto(desde);
      await esperarPantalla(p0);
      const hrefs = await p0.evaluate((s) => [...new Set([...document.querySelectorAll<HTMLAnchorElement>("a[href]")].map((a) => a.getAttribute("href")!).filter((h) => new RegExp(s).test(h)))], patron.source);
      hrefs.slice(0, max).forEach((h, i) => pantallas.push({ area, nombre: max > 1 ? `${nombre}-${i + 1}` : nombre, ruta: h }));
    } catch (x) {
      g.fallos.push(`detalle ${area}/${nombre}: ${(x as Error).message.slice(0, 120)}`);
    }
  };
  if (A.casa) await buscar("casa", `/a/${A.casa}/casa/inventario`, new RegExp(`/casa/inventario/[^/?]+$`), "cosa", 1);
  if (A.deseados) {
    await buscar("deseados", `/a/${A.deseados}/regalar`, new RegExp(`/regalar/[^/?]+$`), "regalar-persona", 1);
    await buscar("deseados", `/a/${A.deseados}`, /^\/regalos\/[^/?]+$/, "regalo", 1);
  }
  if (A.recetario) await buscar("recetario", `/a/${A.recetario}/recetario/recetas`, /\/recetario\/receta\/[^/?]+$/, "ficha", 1);
  if (A.auto) await buscar("auto", `/a/${A.auto}`, new RegExp(`/auto/[^/?]+$`), "uno", 1);
  if (A.mascotas) await buscar("mascotas", `/a/${A.mascotas}`, new RegExp(`/mascota/[^/?]+$`), "una", 3);
  await buscar("documentos", "/documentos", /^\/documentos\/[^/?]+$/, "ficha", 1);
  for (const x of ["seguridad", "datos", "operador"]) pantallas.push({ area: "yo", nombre: x, ruta: `/yo/${x}` });
  await buscar("espacios", "/espacios", /^\/espacios\/[^/?]+$/, "espacio", 1);
  await base.close();

  const seleccion = pantallas.filter((p) => !SOLO.length || SOLO.includes(p.area));
  const hallazgos: Hallazgo[] = [];
  const fallos: string[] = [...g.fallos.map((f) => `siembra ${f}`)];
  const archivos = new Map<string, string[]>();
  const notas: string[] = [];

  const recorrer = async (sesionDe: Awaited<ReturnType<BrowserContext["storageState"]>>, lista: Pantalla[], prefijo: string, configs: readonly (typeof CONFIGS)[number][]) => {
    for (const cfg of configs) {
      const ctx = await e.contexto({ storageState: sesionDe, viewport: { width: cfg.ancho, height: cfg.alto }, colorScheme: cfg.tema === "oscuro" ? "dark" : "light", ...(cfg.movil ? { isMobile: true, hasTouch: true, deviceScaleFactor: 2 } : {}) });
      const page = await ctx.newPage();
      let errores: string[] = [];
      page.on("pageerror", (x) => errores.push(`error de página: ${x.message.slice(0, 120)}`));
      page.on("response", (r) => r.status() >= 500 && errores.push(`${r.status()} ${r.url().replace(/^https?:\/\/[^/]+/, "").slice(0, 80)}`));
      for (const p of lista) {
        errores = [];
        const clave = `${prefijo}${p.area}-${p.nombre}`;
        try {
          await page.goto(p.ruta);
          await esperarPantalla(page);
          if (p.clic) {
            await page.locator(p.clic).first().click();
            await esperarPantalla(page);
          }
          if (/no existe|no encontrad|Algo salió mal/i.test(await page.locator("main, #contenido").first().innerText().catch(() => ""))) notas.push(`${clave} ${cfg.ancho}: la pantalla dice que no existe o falló`);
          if (cfg.mide) {
            for (const h of await page.evaluate(medir, { telefono: cfg.movil })) hallazgos.push({ pantalla: clave, ancho: cfg.ancho, ...h });
            for (const h of await page.evaluate(medirTapado)) hallazgos.push({ pantalla: clave, ancho: cfg.ancho, ...h });
          }
          if (cfg.foto) {
            const nombre = `${clave}-${cfg.ancho}-${cfg.tema}.png`;
            await foto(page, `${CAPTURAS}/${nombre}`);
            archivos.set(p.area, [...(archivos.get(p.area) ?? []), nombre]);
          }
          if (errores.length) notas.push(`${clave} ${cfg.ancho}: ${[...new Set(errores)].join("; ")}`);
        } catch (x) {
          fallos.push(`${clave} ${cfg.ancho} ${cfg.tema}: ${(x as Error).message.split("\n")[0]!.slice(0, 140)}`);
        }
      }
      await ctx.close();
    }
  };

  await recorrer(sesion, seleccion, "", CONFIGS);

  // ---- el estado vacío: otra cuenta recién creada, con un área de cada módulo y nada dentro
  if (!SOLO.length || SOLO.includes("vacio")) {
    const vac = await e.contexto({ viewport: { width: 1280, height: 860 } });
    const pv = await vac.newPage();
    await registrarse(pv, usuarioNuevo("vacia"));
    await pv.waitForURL("**/");
    const espacio = (await accion<{ espacios: { espacio: string; tipo: string }[] }>(pv, "nucleo.listar_espacios", {})).espacios.find((x) => x.tipo === "personal")!.espacio;
    const vacias: Pantalla[] = [{ area: "vacio", nombre: "inicio", ruta: "/" }, { area: "vacio", nombre: "tu-dia", ruta: "/tu-dia" }, { area: "vacio", nombre: "semana", ruta: "/semana" }, { area: "vacio", nombre: "anio", ruta: "/anio" }, { area: "vacio", nombre: "documentos", ruta: "/documentos" }];
    for (const [clave, id, extra] of [["finanzas", "finanzas.crear_finanzas", {}], ["trabajo", "trabajo.crear_trabajo", {}], ["salud", "salud.crear_salud", {}], ["casa", "casa.crear_casa", {}], ["proyectos", "proyectos.crear_proyectos", {}], ["deseados", "deseados.crear_deseados", {}], ["impuestos", "impuestos.crear_impuestos", {}], ["recetario", "recetario.agregar_recetario", { sinNombre: true }], ["auto", "auto.crear_auto", {}]] as const) {
      try {
        const r = await accion<{ area: string }>(pv, id, { espacio, ...("sinNombre" in extra ? {} : { nombre: clave[0]!.toUpperCase() + clave.slice(1), motivo: "cuenta vacía" }) });
        vacias.push({ area: "vacio", nombre: `${clave}-portada`, ruta: `/a/${r.area}` });
        const tb = await accion<{ tableros: { tablero: string; nombre: string }[] }>(pv, "nucleo.listar_tableros", { area: r.area });
        for (const x of tb.tableros) vacias.push({ area: "vacio", nombre: `${clave}-${slug(x.nombre)}`, ruta: `/a/${r.area}/${x.tablero}` });
        if (clave === "salud") for (const x of ["hoy", "peso", "entrenos", "alimentacion", "habitos", "agenda"]) vacias.push({ area: "vacio", nombre: `salud-${x}`, ruta: `/a/${r.area}/salud/${x}` });
        if (clave === "finanzas") for (const x of ["deudas", "ingresos", "suscripciones", "inversiones", "proyecciones"]) vacias.push({ area: "vacio", nombre: `finanzas-${x}`, ruta: `/a/${r.area}/finanzas/${x}` });
      } catch (x) {
        fallos.push(`vacio ${clave}: ${(x as Error).message.slice(0, 120)}`);
      }
    }
    const sesionVacia = await vac.storageState();
    await vac.close();
    await recorrer(sesionVacia, vacias, "", CONFIGS.slice(0, 3));
  }

  // ---- informe
  const unicos = [...new Map(hallazgos.map((h) => [`${h.pantalla}|${h.ancho}|${h.tipo}|${h.tarjeta}|${h.detalle}`, h])).values()];
  writeFileSync(`${CAPTURAS}/acomodo.json`, JSON.stringify(unicos, null, 1));
  writeFileSync(`${CAPTURAS}/acomodo.txt`, unicos.map((h) => `${h.pantalla} · ${h.ancho} · ${h.tipo} · ${h.tarjeta} · ${h.detalle}`).join("\n") + "\n");
  writeFileSync(`${CAPTURAS}/fallos.txt`, [...fallos, ...notas.map((n) => `nota ${n}`)].join("\n") + "\n");
  const porTipo: Record<string, number> = {};
  for (const h of unicos) porTipo[h.tipo] = (porTipo[h.tipo] ?? 0) + 1;
  const resumen = [...archivos].map(([a, l]) => `${a}: ${l.length}`).join(", ");
  t.diagnostic(`fotos por área: ${resumen}`);
  t.diagnostic(`hallazgos por tipo: ${JSON.stringify(porTipo)}`);
  t.diagnostic(`fallos: ${fallos.length}; notas: ${notas.length}; minutos: ${((Date.now() - inicio) / 60000).toFixed(1)}`);
  writeFileSync(`${CAPTURAS}/archivos.json`, JSON.stringify(Object.fromEntries(archivos), null, 1));
});
