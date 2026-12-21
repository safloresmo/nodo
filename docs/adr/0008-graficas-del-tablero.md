# 0008 — Gráficas del tablero

Estado: propuesto · 2026-12-13

## Contexto

El catálogo de bloques era cerrado en ocho tipos y los tableros salían casi todos en listas: el de Finanzas tenía seis listas, una cifra y ninguna gráfica. Una lista dice qué hay; no dice cómo va. Se pidió expresamente ampliar el catálogo y poder cambiar una gráfica por otra.

## Decisión

Cada tipo nuevo responde una pregunta que antes no se podía ver; el resto son formas de los que ya había.

| Bloque | Pregunta | Formas |
|---|---|---|
| `composicion` (nuevo) | ¿de qué se compone este total? | dona, filas, barra apilada |
| `comparacion` (nuevo) | ¿voy mejor o peor que el periodo anterior, a esta misma fecha? | acumulado día a día, barras |
| `mapa` (nuevo) | ¿qué días pasó algo, y con qué fuerza? (constancia, gasto diario) | una |
| `linea` | ¿hacia dónde va? | área, línea, barras; con serie de referencia punteada |
| `barras` | ¿cuánto en cada uno, también negativo? | columnas, filas ordenadas |
| `progreso` | ¿cuánto falta para la meta? | barra, anillo, medidor; varias metas a la vez |
| `cifra` | ¿cómo está ahora? | con minigráfica (`tendencia`) y hoja principal (`foco`) |

No se añadieron barras apiladas por periodo, dispersión ni minigráficas dentro de las filas de una lista: las filas de `composicion` y de `progreso` ya muestran un valor contra el total en cada renglón, y cada tipo extra es otro formulario, otra prueba y otra forma de equivocarse.

Las gráficas leen de una colección o de un resumen del módulo del área. Un resumen puede ser ahora una cifra, una tabla o una serie por fecha; así Finanzas entrega ya calculados el gasto por día, el saldo semana a semana, la proyección y el rendimiento de cada inversión, sin duplicar sus reglas en el bloque.

La forma se elige en el propio bloque (control discreto en su encabezado). Quien puede editar el tablero la guarda en su definición (`forma`); quien no, en el dispositivo. El editor la fija también.

Cada gráfica cumple lo mismo:
- Ejes y etiquetas legibles; el valor visible sin depender del color (en la marca, en la leyenda o en la lectura).
- Leyenda directa sobre la gráfica y lectura del valor al pasar el cursor, tocar o recorrerla con el teclado (flechas, Inicio, Fin, Escape).
- Un resumen en texto, una región de lectura anunciada y una tabla para lector de pantalla con los mismos datos.
- Estados vacío y de pocos datos que dicen qué falta.
- Entrada breve con la curva del proyecto, solo con `transform`, `opacity` y `clip-path`, y nada con «reducir movimiento».

Color: un solo trazo usa el acento del área. Los repartos usan seis categorías (`--cat-1` a `--cat-6`, en `packages/ui`) que alternan claras y oscuras: cada una pasa 3 a 1 contra la hoja y contra la siguiente, también de la última a la primera, en claro y oscuro (lo comprueba `packages/ui/test/contraste.test.ts`). Los valores negativos van rayados, no en otro color: el rojo sigue significando solo «vencido».

## Alternativas

- Una biblioteca de gráficas: aporta tipos de más, un estilo propio que hay que deshacer y peso; el ADR 0004 pide SVG propio.
- Un tipo por forma (dona, área, anillo…): multiplica el catálogo y no deja cambiar de una a otra sin rehacer el bloque.

## Consecuencias

- Los tableros de las plantillas y el de Finanzas se rehacen con gráficas; las áreas ya creadas conservan los suyos (que siguen funcionando) y el de Finanzas se pone al día con `finanzas.actualizar_area`, que reemplaza el de siempre solo si nadie lo editó y, si no, añade el nuevo aparte.
- El catálogo tiene once bloques; `nucleo.catalogo`, el editor y los widgets los conocen.
- Las filas de la rejilla ya no se reparten la altura sobrante de la ventana (ADR 0004): con gráficas de alturas distintas, una fila corta crecía hasta dejar un hueco. Cada fila mide lo que pide.
- Un tablero con cifras y listas válido hoy lo sigue siendo: las opciones nuevas son opcionales.

## Actualización (2026-12-14): la hoja principal dice algo y lo secundario se pliega

- La cifra con `foco` admite `frase`: un texto con huecos que se llenan con los datos del propio tablero (`{valor}`, `{bloque.total}`, `{bloque.primero}`, `{bloque.cuando}`; `{bloque.total?uno|otros}` elige la palabra por el número), un texto `sin` cuando a un hueco le falta el dato y un `hecho` que añade el botón «Hecho» a la primera fila de una lista. Sin `frase`, la hoja dice la tendencia en una línea. Lo resuelve `resolverFrase` en `@nodo/blocks`, puro y con su prueba.
- La lista admite `estilo` (`urgencia`, `turnos`, `nota`), `vence` (la fecha límite: en rojo si ya pasó y la fila no está hecha) y `persona`. Son opciones de presentación: los datos son los de siempre.
- Un bloque puede ir `plegado`: en el teléfono espera detrás de «Más gráficas»; en pantalla grande se ve siempre.
- Una dona, una barra apilada o filas con barra solo se dibujan con 4 partes o más, sin que una pase de 80 % ni valgan todas lo mismo; si no, el reparto sale como lista o como fichas con su conteo.
- El control para cambiar la forma de una gráfica sale de la vista: un botón discreto con la forma actual abre las demás. El editor del tablero conserva el selector a la vista.
- En el tema oscuro la hoja principal usa el tono suave del área, con la cifra y la línea en el acento.
- Las áreas ya creadas se ponen al día con `nucleo.actualizar_tableros_de_plantilla` (Finanzas, con `finanzas.actualizar_area`): reemplaza el tablero de plantilla si no se editó (sigue en su versión 1) y, si no, añade el nuevo aparte.
