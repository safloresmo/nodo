# 0004 — Sistema de diseño

Estado: aceptado · 2026-12-13

## Contexto

El diseño se eligió entre varias propuestas: la «Mesa» sin barra lateral, con un acento por área, tema claro y oscuro, movimiento corto y el logo de la ene que termina en un nodo. Este ADR fija los valores para que `packages/ui` y `apps/web` salgan de una sola fuente y no de copiar las maquetas.

## Decisión

### Una sola fuente de valores

`packages/ui` define las variables CSS de abajo y nada más las repite. Los componentes y los bloques usan variables, nunca colores ni medidas escritos a mano. Una prueba recorre `apps/web` y `packages/blocks` y falla si encuentra un color hexadecimal fuera de `packages/ui`.

### Color

| Variable | Claro | Oscuro | Uso |
|---|---|---|---|
| `--mesa` | `#E3E6EA` | `#0E1012` | fondo de la página |
| `--hoja` | `#FFFFFF` | `#1A1D21` | fondo de cada bloque |
| `--tinta` | `#161616` | `#F1F3F5` | texto |
| `--gris` | `#555A61` | `#A3A9B1` | texto secundario |
| `--raya` | `#E2E5E9` | `#2A2F35` | separadores dentro de una hoja |
| `--borde` | `#868B93` | `#6A717A` | contorno de campos (3 a 1 sobre `--hoja`) |
| `--foco` | `#161616` | `#F1F3F5` | la hoja principal de un tablero |
| `--foco-texto` | `#F3F5F7` | `#111315` | texto sobre `--foco` |
| `--rojo` | `#BC3218` | `#F27456` | vencido o pasado, en cualquier área |
| `--nota` | `#FFD766` | `#FFD766` | notas, en cualquier área; su texto es siempre `#161616` |

Cada área fija dos variables, `--acento` y `--suave`, y una tercera para el texto sobre el acento:

| Área | `--acento` claro | `--suave` claro | `--acento` oscuro | `--suave` oscuro |
|---|---|---|---|---|
| Finanzas | `#0E6E7C` | `#D8EBEE` | `#56BAC8` | `#15353B` |
| Salud | `#A8326B` | `#F4DFE9` | `#E589B4` | `#3B1A2A` |
| Trabajo | `#2F5FA8` | `#DDE6F5` | `#8FB2EE` | `#1B2B47` |
| Casa | `#2A7349` | `#DCEDE2` | `#6FC492` | `#17341F` |
| Proyectos | `#8A5D0F` | `#F1E6CF` | `#DDB061` | `#3A2C0E` |
| Estudio | `#5A47A6` | `#E6E1F4` | `#B3A4F0` | `#28224A` |
| Viajes | `#9A490C` | `#F4E3D3` | `#EBA165` | `#3D2210` |
| Deseados | `#5F6B14` | `#E7EBCB` | `#BDCB5A` | `#2B3010` |
| Área sin módulo | `#3F4650` | `#E3E6EA` | `#B8C0CA` | `#2A2F35` |

`--sobre-acento` es `#FFFFFF` en claro y `#071417` en oscuro. Los acentos oscuros de Salud, Trabajo, Casa y Proyectos y el del área sin módulo son derivados aquí y aún no se han visto en pantalla: se revisan al pintar la primera pantalla de cada una.

Reglas:

- El rojo y el amarillo no pertenecen a ninguna área. Rojo siempre significa vencido o pasado; amarillo siempre es una nota.
- El acento va en la acción principal y en los datos, no en títulos ni en fondos de página.
- Todo par de texto y fondo cumple contraste AA (4.5 a 1; 3 a 1 en texto grande). Se mide en una prueba, no a ojo.
- Segmentos contiguos de una gráfica se distinguen entre sí con al menos 3 a 1.

### Tipografía

- **Onest**, pesos 400, 500 y 600, servida desde el propio sitio (sin pedirla a terceros).
- Texto 15 px con interlineado 1.4; secundario 13 y 14; título de hoja 16 en peso 500; título de página 38 en peso 400 con espaciado −0.03 em; la cifra principal 80 en escritorio y 64 en móvil, peso 500.
- Sin iconos junto a los títulos. Si un icono hace falta, va solo, sin fondo.

### Forma y medida

- Radio 18 en hojas, 9 en botones y campos, 7 en segmentos de un selector, 4 a 6 en marcas dentro de gráficas. Ningún otro.
- Rejilla de 12 columnas con 12 px de separación; margen de página 20 px en escritorio y 12 en móvil. Relleno de una hoja: 20 × 22.
- Sin sombras: la separación la da el contraste entre `--mesa` y `--hoja`. La única elevación es el aviso flotante.
- Botón principal: fondo `--acento`, texto `--sobre-acento`. Secundario: fondo `--suave`, texto `--acento`. Nunca gris sobre gris.
- Zona de toque mínima de 36 px de alto; 44 en la barra inferior.

### Estructura de una pantalla

- Escritorio: una fila con el logo, que es también el enlace al inicio (sin botón «Inicio»; el inicio es una página de la aplicación, no un área), las áreas (con lo pendiente de cada una), el buscador y el botón de tema; debajo, el nombre del área con sus tableros como pestañas; después la rejilla, que ocupa la altura de la ventana cuando el contenido cabe.
- Móvil (hasta 700 px): las hojas en una columna, en el orden propio del tablero; barra inferior fija con Inicio, Áreas, captura rápida, Buscar y Yo.
- Las áreas que no caben en la barra (se mide su ancho) pasan a un menú «Más», en el mismo orden. Cada persona ordena sus áreas arrastrando (ratón o dedo en la hoja «Áreas», con su modo «Ordenar») o con teclado (Alt+Mayús+flechas, o «Subir» y «Bajar»); el orden se guarda en el servidor por persona y vale en barra, «Más», hoja «Áreas», paleta e inicio. En el teléfono «Inicio» queda en la barra inferior porque es navegación con el pulgar; el logotipo también lleva al inicio.
- Cada tablero tiene como mucho una hoja `--foco`, que responde la pregunta principal de esa pantalla en una frase.

### Movimiento

- Curva de salida `cubic-bezier(.23, 1, .32, 1)` para lo que entra o sale; duraciones de 120 a 300 ms, con dos excepciones: trazar una línea (hasta 600) y el cambio de tema (1 s, abriéndose en círculo desde su botón).
- Solo se animan `transform`, `opacity` y `clip-path`.
- Se anima lo que ayuda a entender un cambio. Lo que se usa decenas de veces al día con el teclado (buscador, atajos) no se anima.
- Lo que se puede disparar varias veces seguidas usa transiciones o la API de animaciones del navegador, no `@keyframes`, para que no se encimen reinicios.
- Con «reducir movimiento» activo, todo cambia al instante. Los efectos de pasar el cursor solo existen donde hay cursor.

### Logo

`docs/diseno/logo/nodo.svg`, siempre en `--tinta` o en `--foco-texto`; nunca en un acento. Junto al nombre, «nodo» en Onest 600.

## Alternativas

- Tailwind con su tema por defecto: rápido, pero empuja hacia los valores que usa todo el mundo. Se usa Tailwind solo si se configura con estas variables como único origen; si no aporta, CSS con variables basta.
- Una biblioteca de componentes con estilo propio: habría que deshacer su aspecto. Se toman solo piezas sin estilo para lo que tiene accesibilidad difícil (diálogos, menús, selectores).

## Consecuencias

- Añadir un área nueva es añadir una fila a la tabla de acentos, no rediseñar.
- Los valores viven en un solo paquete: cambiar el tema no toca componentes.
- Hace falta una prueba de contraste y otra que prohíba colores sueltos; sin ellas estas reglas se pierden en semanas.
