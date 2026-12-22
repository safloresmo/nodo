import type { Page } from "playwright-core";

// La revisión de nombres, contraste y desbordes de accesibilidad.test.ts, para las pantallas nuevas.
/** Lo que una persona con lector de pantalla o teclado necesita de cualquier pantalla. */
export async function revisar(page: Page, donde: string): Promise<string[]> {
  // a mitad de una entrada animada el texto aún es casi transparente: se mide con todo asentado
  await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => {}))));
  return page.evaluate((donde) => {
    const faltas: string[] = [];
    const visible = (e: Element) => {
      const r = e.getBoundingClientRect();
      const cs = getComputedStyle(e);
      return r.width > 0 && r.height > 0 && cs.visibility !== "hidden" && !e.closest("[inert], [hidden]");
    };
    const texto = (e: Element): string => {
      const por = e.getAttribute("aria-labelledby");
      if (por) return por.split(/\s+/).map((id) => document.getElementById(id)?.textContent ?? "").join(" ").trim();
      const aria = e.getAttribute("aria-label");
      if (aria) return aria.trim();
      if (e instanceof HTMLInputElement || e instanceof HTMLSelectElement || e instanceof HTMLTextAreaElement) {
        if (e.labels?.length) return [...e.labels].map((l) => l.textContent).join(" ").trim();
        return e.getAttribute("title") ?? "";
      }
      // un bloque de texto que se puede enfocar necesita nombre propio: su contenido es el dato, no su etiqueta
      if (e.tagName === "PRE") return "";
      return (e.textContent ?? "").trim() || e.getAttribute("title") || "";
    };
    // lo que está debajo de un diálogo modal abierto no cuenta: está inerte
    const modal = document.querySelector("dialog[open]");
    for (const e of document.querySelectorAll("button, a[href], input:not([type=hidden]), select, textarea, summary, [role=button], pre[tabindex]")) {
      if (!visible(e) || (modal && !modal.contains(e))) continue;
      if (!texto(e)) faltas.push(`${donde}: sin nombre ${e.outerHTML.slice(0, 90)}`);
    }
    // contraste real de cada texto visible contra lo que tiene detrás (el tema y el acento ya aplicados)
    const lienzo = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!;
    const rgba = (c: string): number[] => {
      lienzo.clearRect(0, 0, 1, 1);
      lienzo.fillStyle = "#000";
      lienzo.fillStyle = c;
      lienzo.fillRect(0, 0, 1, 1);
      const [r, g, b, a] = lienzo.getImageData(0, 0, 1, 1).data;
      return [r!, g!, b!, a! / 255];
    };
    const sobre = (f: number[], d: number[]) => [0, 1, 2].map((i) => f[i]! * f[3]! + d[i]! * (1 - f[3]!)).concat(1);
    const lum = ([r, g, b]: number[]) => [r!, g!, b!].map((v) => ((v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((t, v, i) => t + v * [0.2126, 0.7152, 0.0722][i]!, 0);
    const fondoDe = (e: Element): number[] => {
      const capas: number[][] = [];
      for (let x: Element | null = e; x; x = x.parentElement) capas.push(rgba(getComputedStyle(x).backgroundColor));
      return capas.reverse().reduce((abajo, capa) => sobre(capa, abajo), rgba(getComputedStyle(document.documentElement).backgroundColor).slice(0, 3).concat(1));
    };
    for (const e of document.querySelectorAll("body *")) {
      if (!visible(e) || (modal && !modal.contains(e) && !e.closest("dialog"))) continue;
      if (![...e.childNodes].some((n) => n.nodeType === 3 && n.textContent!.trim())) continue;
      if (e.closest("svg, .oculto-a-la-vista, [disabled], [aria-disabled=true], .aviso:not(.ver), .saltar")) continue;
      const cs = getComputedStyle(e);
      let opacidad = 1;
      for (let x: Element | null = e; x; x = x.parentElement) opacidad *= Number(getComputedStyle(x).opacity);
      const fondo = fondoDe(e);
      const t = rgba(cs.color);
      const texto = sobre([t[0]!, t[1]!, t[2]!, t[3]! * opacidad], fondo);
      const [a, b] = [lum(texto), lum(fondo)].sort((p, q) => q - p);
      const razon = (a! + 0.05) / (b! + 0.05);
      const grande = Number.parseFloat(cs.fontSize) >= 24 || (Number.parseFloat(cs.fontSize) >= 18.66 && Number(cs.fontWeight) >= 700);
      if (razon < (grande ? 3 : 4.5)) faltas.push(`${donde}: contraste ${razon.toFixed(2)} en «${(e.textContent ?? "").trim().slice(0, 30)}» (${e.tagName.toLowerCase()}.${e.className})`);
    }
    const ids = new Map<string, number>();
    for (const e of document.querySelectorAll("[id]")) ids.set(e.id, (ids.get(e.id) ?? 0) + 1);
    for (const [id, n] of ids) if (n > 1) faltas.push(`${donde}: id repetido «${id}»`);
    if (!modal) {
      if (document.querySelectorAll("main").length !== 1) faltas.push(`${donde}: debe haber un solo main`);
      if (document.querySelectorAll("h1").length !== 1) faltas.push(`${donde}: debe haber un solo h1 (hay ${document.querySelectorAll("h1").length})`);
    }
    if (document.documentElement.scrollWidth > innerWidth) faltas.push(`${donde}: desborda ${document.documentElement.scrollWidth} > ${innerWidth}`);
    for (const d of document.querySelectorAll("dialog[open]")) if (!texto(d)) faltas.push(`${donde}: diálogo sin título`);
    return faltas;
  }, donde);
}

