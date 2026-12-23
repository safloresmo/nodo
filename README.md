<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/diseno/logo/nodo-oscuro.gif">
    <img src="docs/diseno/logo/nodo-claro.gif" width="140" alt="Logo de Nodo: cuatro puntos se vuelven barras, una línea, una dona y al final la letra n">
  </picture>
</p>

<h1 align="center">Nodo</h1>

<p align="center">
  Tu dinero, tu casa, tu trabajo y tu salud en tableros que tú armas.
</p>

<p align="center">
  <a href="https://nodo.safloresmo.com"><strong>nodo.safloresmo.com</strong></a>
  ·
  <a href="https://nodo.safloresmo.com/solicitar-acceso"><strong>Solicitar acceso</strong></a>
</p>

![El área de Finanzas en la computadora, con datos inventados](docs/capturas/finanzas.png)

Nodo es una aplicación web, para computadora y teléfono, donde cada parte de tu vida tiene su área. Cada área trae sus tableros, y puedes cambiarlos o armar los tuyos con listas, cifras, calendarios y gráficas.

## Entrar

La instancia de [nodo.safloresmo.com](https://nodo.safloresmo.com) es por invitación. Si quieres probarla, [deja tu nombre y tu correo](https://nodo.safloresmo.com/solicitar-acceso): cuando se apruebe, te llega un enlace para crear tu cuenta. Qué se guarda y quién puede verlo está en el [aviso de privacidad](https://nodo.safloresmo.com/privacidad).

También puedes [instalarla en tu computadora](#probarla-en-tu-computadora).

## Qué hay

- **Finanzas:** cuentas, tarjetas y compras a meses, plan de gasto, deudas, inversiones, retiro y cuánto dinero tendrás cada día.
- **Trabajo:** turnos o sueldo fijo, horas extra, vacaciones y recibos de nómina.
- **Casa:** súper, despensa, quehaceres por turnos, vencimientos y gastos compartidos.
- **Salud:** peso, hábitos, comidas y entrenos.
- **Impuestos, Proyectos, «Por comprar» y Recetario.**
- **Compartir** un área con otra cuenta, con el permiso que elijas.
- **Conectar** asistentes por MCP, scripts por API, widgets y calendarios, cada uno con su propia llave y su alcance.
- **Sin conexión:** abre con lo último que viste y guarda lo que anotes hasta que vuelva la red.

Está en español y pensada para México: pesos, ISR, UMA, afore y recibos del SAT. Las cifras fiscales y de inversión son estimaciones, no asesoría.

## Probarla en tu computadora

Hace falta Linux y Node 24 o superior. No hace falta Docker ni tener Postgres instalado.

```bash
git clone https://github.com/safloresmo/nodo.git
cd nodo
npm install
npm run dev
```

Abre <http://localhost:3000> y crea tu cuenta con el código `desarrollo`. Para llenarla con datos de ejemplo, en otra terminal: `npm run sembrar -w @nodo/api`; deja la cuenta `demo@ejemplo.test`.

## Configuración

Las variables están descritas en [`.env.schema`](.env.schema) y se pueden fijar en `.env.local` o como variables de entorno. Lo que hace cada una, y cómo correr las pruebas, está en [`docs/desarrollo.md`](docs/desarrollo.md).

## Cómo está hecha

TypeScript de punta a punta: React en la web, Hono en la API y PostgreSQL 18. Tres reglas sostienen lo demás:

- **La base separa las cuentas.** Cada fila lleva sus permisos con Row Level Security, así que un error en la aplicación no abre los datos de otra persona.
- **El dinero son centavos enteros** y los saldos se calculan de los movimientos; no se guardan totales.
- **Todo cambio queda en un libro** con quién, cuándo y por qué, y se puede deshacer.

El mapa completo está en [`docs/arquitectura.md`](docs/arquitectura.md) y el porqué de cada decisión en [`docs/adr/`](docs/adr/).

## Seguridad

Si encuentras una falla, repórtala en privado desde [Security › Report a vulnerability](https://github.com/safloresmo/nodo/security/advisories/new), no en un issue.

## Licencia

[AGPL-3.0](LICENSE). Puedes usarla, cambiarla y compartirla; si ofreces una versión modificada como servicio, tienes que publicar sus cambios.
