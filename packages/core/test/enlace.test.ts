import assert from "node:assert/strict";
import { test } from "node:test";
import { limpiarTexto, normalizarEnlace, precioInequivoco, proponerDeHtml } from "../src/enlace.ts";

const BASE = new URL("https://www.tienda.ejemplo.com/zapatos/rojos?color=1");
const leer = (html: string, base = BASE) => proponerDeHtml(html, base);
const ld = (obj: unknown) => `<script type="application/ld+json">${JSON.stringify(obj)}</script>`;

test("Open Graph: título, foto, sitio, descripción y precio de product:* y de og:price:*", () => {
  const r = leer(`<html><head>
    <meta property="og:title" content="Zapatos rojos">
    <meta property="og:image" content="https://cdn.ejemplo.com/zapatos.jpg">
    <meta property="og:site_name" content="Tienda Ejemplo">
    <meta property="og:description" content="Cuero de verdad">
    <meta property="product:price:amount" content="1499">
    <meta property="product:price:currency" content="mxn">
    <title>otra cosa</title></head></html>`);
  assert.deepEqual(r.propuesta, { titulo: "Zapatos rojos", imagen: "https://cdn.ejemplo.com/zapatos.jpg", precio: { monto: "1499.00", moneda: "MXN" }, sitio: "Tienda Ejemplo", descripcion: "Cuero de verdad" });
  assert.deepEqual(r.fuentes, { titulo: "open_graph", imagen: "open_graph", precio: "open_graph", descripcion: "open_graph" });
  const og = leer(`<meta property="og:price:amount" content="89.9"><meta property="og:price:currency" content="USD">`);
  assert.deepEqual(og.propuesta.precio, { monto: "89.90", moneda: "USD" });
});

test("JSON-LD: Product con name, image, description y offers; también dentro de @graph y en una lista", () => {
  const plano = leer(ld({ "@context": "https://schema.org", "@type": "Product", name: "Lámpara de mesa", image: ["https://cdn.ejemplo.com/1.jpg", "https://cdn.ejemplo.com/2.jpg"], description: "Luz cálida", offers: { "@type": "Offer", price: "620.00", priceCurrency: "MXN" } }));
  assert.deepEqual(plano.propuesta, { titulo: "Lámpara de mesa", imagen: "https://cdn.ejemplo.com/1.jpg", precio: { monto: "620.00", moneda: "MXN" }, sitio: "tienda.ejemplo.com", descripcion: "Luz cálida" });
  assert.deepEqual(plano.fuentes, { titulo: "json_ld", imagen: "json_ld", precio: "json_ld", descripcion: "json_ld" });
  const grafo = leer(ld({ "@graph": [{ "@type": "WebSite", name: "Tienda" }, { "@type": ["Product", "Thing"], name: "Mochila", image: { "@type": "ImageObject", url: "/img/mochila.png" }, offers: [{ price: 1299, priceCurrency: "MXN" }, { price: "1299.00", priceCurrency: "MXN" }] }] }));
  assert.deepEqual([grafo.propuesta.titulo, grafo.propuesta.imagen, grafo.propuesta.precio], ["Mochila", "https://www.tienda.ejemplo.com/img/mochila.png", { monto: "1299.00", moneda: "MXN" }]);
  const lista = leer(ld([{ "@type": "BreadcrumbList" }, { "@type": "Product", name: "Taza" }]));
  assert.equal(lista.propuesta.titulo, "Taza");
});

test("twitter y <title> son lo último: cada dato sale del primero que lo trae", () => {
  const r = leer(`<meta name="twitter:title" content="Desde twitter"><meta name="twitter:image" content="/t.png"><meta name="twitter:description" content="tw"><title>Solo el título</title>`);
  assert.deepEqual(r.propuesta, { titulo: "Desde twitter", imagen: "https://www.tienda.ejemplo.com/t.png", sitio: "tienda.ejemplo.com", descripcion: "tw" });
  const t = leer(`<html><head><title>  Solo   el
   título </title><meta name="description" content="la descripción"></head>`);
  assert.deepEqual(t.propuesta, { titulo: "Solo el título", imagen: null, sitio: "tienda.ejemplo.com", descripcion: "la descripción" });
  assert.deepEqual(t.fuentes, { titulo: "html", imagen: null, precio: null, descripcion: "html" });
});

test("el orden manda dato por dato: Open Graph gana al JSON-LD, y lo que falta lo pone el siguiente", () => {
  const r = leer(`<meta property="og:title" content="Título OG">${ld({ "@type": "Product", name: "Título LD", image: "https://cdn.ejemplo.com/ld.jpg", offers: { price: "10", priceCurrency: "USD" } })}<meta name="twitter:image" content="https://cdn.ejemplo.com/tw.jpg">`);
  assert.deepEqual([r.propuesta.titulo, r.propuesta.imagen, r.propuesta.precio], ["Título OG", "https://cdn.ejemplo.com/ld.jpg", { monto: "10.00", moneda: "USD" }]);
  assert.deepEqual(r.fuentes, { titulo: "open_graph", imagen: "json_ld", precio: "json_ld", descripcion: null });
});

test("las etiquetas <meta> valen en cualquier orden, con comillas simples, dobles o sin ellas, en mayúsculas y con name o property", () => {
  const r = leer(`<META CONTENT='Con comillas simples' PROPERTY="og:title"/>
    <meta content=https://cdn.ejemplo.com/sin-comillas.png property=og:image>
    <meta   name = "og:site_name"   content = "Sitio"  >
    <meta content="x" data-a='>' property="og:description">`);
  assert.deepEqual(r.propuesta, { titulo: "Con comillas simples", imagen: "https://cdn.ejemplo.com/sin-comillas.png", sitio: "Sitio", descripcion: "x" });
});

test("las entidades se decodifican una sola vez; las etiquetas y los caracteres de control no pasan", () => {
  const r = leer(`<meta property="og:title" content="Pan &amp; caf&eacute; &#241;&#x41; &lt;b&gt;negrita&lt;/b&gt; &amp;lt;">
    <meta property="og:image" content="https://cdn.ejemplo.com/a.png?x=1&amp;y=2">
    <meta property="og:description" content="Hola&#10;&#0;mundo&#x202e; <script>alert(1)</script> fin">`);
  assert.equal(r.propuesta.titulo, "Pan & café ñA negrita &lt;");
  assert.equal(r.propuesta.imagen, "https://cdn.ejemplo.com/a.png?x=1&y=2");
  assert.equal(r.propuesta.descripcion, "Hola mundo alert(1) fin");
  assert.equal(limpiarTexto("a < b <i>y</i> c", 50), "a b y c");
  assert.equal(limpiarTexto("<<<>>>", 10), null);
});

test("los textos tienen largo acotado y no parten un carácter doble", () => {
  const largo = leer(`<meta property="og:title" content="${"a".repeat(5000)}"><meta property="og:description" content="${"😀".repeat(400)}">`);
  assert.equal(largo.propuesta.titulo?.length, 200);
  assert.ok(largo.propuesta.titulo?.endsWith("…"));
  assert.ok(largo.propuesta.descripcion!.length <= 300);
  assert.doesNotMatch(largo.propuesta.descripcion!, /[\ud800-\udbff]…$/);
});

test("varias imágenes: la primera válida; una http, sin esquema o con usuario no se propone y pasa la siguiente", () => {
  const r = leer(`<meta property="og:image" content="http://cdn.ejemplo.com/vieja.jpg"><meta property="og:image" content="https://u:p@cdn.ejemplo.com/x.jpg"><meta property="og:image" content="javascript:alert(1)"><meta property="og:image" content="//cdn.ejemplo.com/protocolo.png"><meta property="og:image" content="https://cdn.ejemplo.com/otra.png">`);
  assert.equal(r.propuesta.imagen, "https://cdn.ejemplo.com/protocolo.png");
  assert.equal(leer(`<meta property="og:image" content="http://cdn.ejemplo.com/a.jpg">`).propuesta.imagen, null);
  assert.equal(leer(`<meta property="og:image" content="data:image/png;base64,AAAA">`).propuesta.imagen, null);
  assert.equal(leer(`<meta property="og:image" content="https://cdn.ejemplo.com/${"a".repeat(2100)}.png">`).propuesta.imagen, null);
  // una relativa se resuelve contra la página
  assert.equal(leer(`<meta property="og:image" content="../fotos/a.png">`).propuesta.imagen, "https://www.tienda.ejemplo.com/fotos/a.png");
});

test("el precio solo se propone si es un número inequívoco con una moneda conocida", () => {
  for (const [monto, moneda] of [["1,299.00", "MXN"], ["1.299,00", "EUR"], ["19.999", "USD"], ["$100", "MXN"], ["gratis", "MXN"], ["0", "MXN"], ["0.00", "USD"], ["-5", "MXN"], ["1e3", "MXN"], ["100", "XYZ"], ["100", "$"], ["100", ""], ["007", "MXN"]]) {
    assert.equal(precioInequivoco(monto, moneda), null, `${monto} ${moneda}`);
  }
  assert.deepEqual(precioInequivoco("0.5", "usd"), { monto: "0.50", moneda: "USD" });
  assert.deepEqual(precioInequivoco(1499, "MXN"), { monto: "1499.00", moneda: "MXN" });
  // dos montos distintos en la página: no se elige ninguno
  assert.equal(leer(`<meta property="product:price:amount" content="10"><meta property="product:price:amount" content="12"><meta property="product:price:currency" content="USD">`).propuesta.precio, undefined);
  // sin moneda no hay precio
  assert.equal(leer(`<meta property="product:price:amount" content="10">`).propuesta.precio, undefined);
  // ofertas distintas (tallas con precios distintos), o más de un Product: ambiguo
  assert.equal(leer(ld({ "@type": "Product", name: "A", offers: [{ price: "10", priceCurrency: "USD" }, { price: "12", priceCurrency: "USD" }] })).propuesta.precio, undefined);
  assert.equal(leer(ld([{ "@type": "Product", name: "A", offers: { price: "10", priceCurrency: "USD" } }, { "@type": "Product", name: "B", offers: { price: "99", priceCurrency: "USD" } }])).propuesta.precio, undefined);
  // un precio sin moneda en Open Graph deja pasar al JSON-LD, que sí lo dice
  assert.deepEqual(leer(`<meta property="product:price:amount" content="10">${ld({ "@type": "Product", offers: { price: "10", priceCurrency: "USD" } })}`).propuesta.precio, { monto: "10.00", moneda: "USD" });
});

test("el sitio sale de og:site_name o, si no, del nombre del servidor sin «www.»", () => {
  assert.equal(leer(`<title>x</title>`).propuesta.sitio, "tienda.ejemplo.com");
  assert.equal(leer(`<meta property="og:site_name" content="  Mi   Tienda ">`).propuesta.sitio, "Mi Tienda");
});

test("JSON-LD inválido, vacío, de otro tipo o gigante se ignora sin romper lo demás", () => {
  const roto = leer(`<script type="application/ld+json">{"@type": "Product", "name": </script><title>Plan B</title>`);
  assert.equal(roto.propuesta.titulo, "Plan B");
  assert.equal(leer(`<script type="application/ld+json"></script><script type="application/ld+json">null</script><script type="application/ld+json">[[[[[[[[[[{"@type":"Product","name":"hondo"}]]]]]]]]]]</script>`).propuesta.titulo, null);
  const gigante = `<script type="application/ld+json">{"@type":"Product","name":"${"x".repeat(300_000)}"}</script><title>Sigue</title>`;
  const t0 = Date.now();
  assert.equal(leer(gigante).propuesta.titulo, "Sigue");
  assert.ok(Date.now() - t0 < 1000);
  // el JSON-LD que no es de tipo ld+json no cuenta; un precio con la forma equivocada tampoco rompe
  assert.equal(leer(`<script type="text/javascript">{"@type":"Product","name":"no"}</script>`).propuesta.titulo, null);
  assert.equal(leer(ld({ "@type": "Product", name: 123, image: [null, 5, {}], offers: "caro" })).propuesta.titulo, null);
  // un meta dentro de un script o de un comentario no se lee
  assert.equal(leer(`<script>var a='<meta property="og:title" content="falso">';</script><!-- <meta property="og:title" content="falso"> --><meta property="og:title" content="bueno">`).propuesta.titulo, "bueno");
});

test("HTML roto: comillas sin cerrar, etiquetas a medias, anidadas mal y basura binaria no tumban el lector", () => {
  const roto = `<html><head><meta property="og:title content="roto><meta property='og:image' content='https://cdn.ejemplo.com/ok.png'>
    <meta <meta property="og:site_name" content="Sitio"><scr<ipt>x</scr<meta property="og:description" content="D">
    <title>Con título<meta property="og:price:amount" content="5"><meta property="og:price:currency" content="USD"`;
  const r = leer(roto);
  assert.equal(r.propuesta.imagen, "https://cdn.ejemplo.com/ok.png");
  assert.equal(r.propuesta.sitio, "Sitio");
  assert.equal(r.propuesta.descripcion, "D");
  assert.deepEqual(leer("").propuesta, { titulo: null, imagen: null, sitio: "www.tienda.ejemplo.com".replace(/^www\./, "") });
  assert.doesNotThrow(() => leer("\u0000�<<<<>>>>\ud800<meta<title<script<!--"));
  assert.doesNotThrow(() => leer("<meta property=og:title content=".repeat(1000)));
});

test("una página enorme o hecha para atascar termina pronto", () => {
  const casos: Record<string, string> = {
    "comillas sin cierre": '<meta content="'.repeat(60_000),
    "etiquetas sin cierre": "<meta ".repeat(150_000),
    "scripts sin cierre": '<script>'.repeat(100_000),
    "títulos sin cierre": "<title>".repeat(100_000),
    "comentarios": "<!--".repeat(100_000),
    "atributos sin fin": `<meta ${"a ".repeat(500_000)}`,
    "un millón de metas": `<meta property="x" content="y">`.repeat(40_000),
  };
  for (const [nombre, html] of Object.entries(casos)) {
    const t0 = Date.now();
    leer(html);
    assert.ok(Date.now() - t0 < 1500, `${nombre}: ${Date.now() - t0} ms`);
  }
  const enorme = `<head><meta property="og:title" content="Al principio">${"<p>relleno</p>".repeat(100_000)}</head>`;
  assert.equal(leer(enorme).propuesta.titulo, "Al principio");
});

test("normalizarEnlace quita el rastreo, el fragmento y la barra final, y deja lo que cambia el producto", () => {
  assert.equal(normalizarEnlace("https://Tienda.Ejemplo.com/zapatos/?utm_source=mail&utm_medium=x&talla=40#precio"), "tienda.ejemplo.com/zapatos?talla=40");
  assert.equal(normalizarEnlace("https://tienda.ejemplo.com/zapatos?fbclid=abc"), "tienda.ejemplo.com/zapatos");
  assert.equal(normalizarEnlace("https://tienda.ejemplo.com/zapatos?b=2&a=1"), "tienda.ejemplo.com/zapatos?a=1&b=2");
  assert.equal(normalizarEnlace("no es una dirección"), null);
});

test("página de producto de Mercado Libre: la foto sale del JSON-LD aunque og:image falte", () => {
  const ml = new URL("https://www.mercadolibre.com.mx/p/MLM12345678");
  const r = leer(
    `<html><head><title>Colchón Matrimonial | Mercado Libre</title>${ld({ "@context": "https://schema.org", "@type": "Product", name: "Colchón Matrimonial", image: [{ "@type": "ImageObject", url: "https://http2.mlstatic.com/D_NQ_NP_colchon.webp" }], offers: { "@type": "Offer", price: 4000, priceCurrency: "MXN" } })}</head></html>`,
    ml,
  );
  assert.equal(r.propuesta.imagen, "https://http2.mlstatic.com/D_NQ_NP_colchon.webp");
  assert.deepEqual(r.propuesta.precio, { monto: "4000.00", moneda: "MXN" });
  assert.equal(r.fuentes.imagen, "json_ld");
});

test("página de Walmart: un ProductGroup con la foto en data-src se lee sin og:image", () => {
  const wm = new URL("https://www.walmart.com.mx/ip/lavadora-carga-superior/00750");
  const r = leer(`<head><title>Lavadora Carga Superior</title>${ld({ "@type": "ProductGroup", name: "Lavadora Carga Superior", image: "https://i5.walmartimages.com.mx/lavadora.jpg" })}</head>`, wm);
  assert.equal(r.propuesta.imagen, "https://i5.walmartimages.com.mx/lavadora.jpg");
  const lazy = leer(`<head><title>Robot Aspirador</title><link rel="image_src" href="//http2.mlstatic.com/robot.jpg"></head><body><img class="logo" src="https://t.ejemplo.com/logo.png"><img class="ui-pdp-image ui-pdp-gallery__figure__image" src="data:image/gif;base64,R0lG" data-src="https://http2.mlstatic.com/robot-2.webp"></body>`);
  assert.equal(lazy.propuesta.imagen, "https://http2.mlstatic.com/robot.jpg");
  const solo = leer(`<head><title>Robot</title></head><body><img class="logo" src="https://t.ejemplo.com/logo.png"><img class="ui-pdp-image" src="data:image/gif;base64,R0lG" data-src="https://http2.mlstatic.com/robot-2.webp"></body>`);
  assert.equal(solo.propuesta.imagen, "https://http2.mlstatic.com/robot-2.webp");
  assert.equal(solo.fuentes.imagen, "html");
});

test("la verificación de Mercado Libre y de Walmart es un bloqueo, no un producto llamado «Mercado Libre»", () => {
  const ml = leer(`<html data-assets-prefix="https://http2.mlstatic.com/frontend-assets/suspicious-traffic-frontend/"><head><title>Mercado Libre</title></head></html>`, new URL("https://www.mercadolibre.com.mx/gz/account-verification?go=x"));
  assert.equal(ml.bloqueado, true);
  assert.equal(ml.propuesta.titulo, null);
  const mismaPaginaSinRuta = leer(`<html data-assets-prefix="https://x/suspicious-traffic-frontend/"><head><title>Mercado Libre</title></head></html>`);
  assert.equal(mismaPaginaSinRuta.bloqueado, true);
  const wm = leer(`<head><title>Verifica tu identidad</title></head>`, new URL("https://www.walmart.com.mx/blocked?url=x"));
  assert.equal(wm.bloqueado, true);
});
