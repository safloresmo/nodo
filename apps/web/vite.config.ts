import { createHash } from "node:crypto";
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import react from "@vitejs/plugin-react";
import { type Plugin, defineConfig } from "vite";
import { NOVEDADES } from "./src/novedades.ts";

/** Al compilar, escribe en dist/sw.js la lista de archivos del cascarón y una versión que cambia con cualquiera de ellos. */
function trabajadorDeServicio(): Plugin {
  let salida = "";
  const recorrer = (dir: string, base = ""): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? recorrer(join(dir, e.name), `${base}/${e.name}`) : [`${base}/${e.name}`]));
  return {
    name: "nodo-sw",
    apply: "build",
    configResolved(c) {
      salida = resolve(c.root, c.build.outDir);
    },
    closeBundle() {
      const archivos = recorrer(salida).filter((f) => f !== "/sw.js" && f !== "/index.html" && f !== "/novedades.json" && !f.startsWith("/ayuda/")).sort();
      // los videos de ayuda pesan y casi nadie los abre: se piden al tocarlos, no se guardan con la aplicación
      // fuera del cascarón: la versión anterior lo pide a la red para contar lo que trae la nueva
      writeFileSync(join(salida, "novedades.json"), JSON.stringify(NOVEDADES));
      const hash = createHash("sha256");
      for (const f of [...archivos, "/index.html", "/sw.js"]) hash.update(f).update(readFileSync(join(salida, f)));
      const ruta = join(salida, "sw.js");
      writeFileSync(ruta, readFileSync(ruta, "utf8").replace('"__VERSION__"', JSON.stringify(hash.digest("hex").slice(0, 12))).replace('"__ARCHIVOS__"', JSON.stringify(archivos)));
    },
  };
}

// En desarrollo, la web reenvía /api a la API para que el navegador vea un solo origen,
// igual que en producción, donde la API sirve también estos archivos ya compilados.
const api = process.env.NODO_API_URL ?? "http://localhost:3001";

export default defineConfig({
  plugins: [react(), trabajadorDeServicio()],
  server: {
    port: Number(process.env.NODO_WEB_PORT ?? 3000),
    strictPort: true,
    proxy: { "/api": api, "/estado": api },
  },
});
