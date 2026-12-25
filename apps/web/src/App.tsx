import { type ReactNode, Suspense, lazy } from "react";
import { Redirect, Route, Switch, useLocation, useRoute, useSearch } from "wouter";
import { PaginaInvitaciones } from "./compartir/Bandeja.tsx";
import { GuardiaDeBorrado } from "./cuenta/EnBorrado.tsx";
import { FranjaDeSoporte } from "./cuenta/FranjaDeSoporte.tsx";
import { LogoVivo } from "./marco/LogoVivo.tsx";
import { Marco, MarcoPublico } from "./marco/Marco.tsx";
import { Inicio } from "./paginas/Inicio.tsx";
import { rutaSegura } from "./sesion/ruta.ts";
import { SesionProvider, useSesion } from "./sesion/SesionProvider.tsx";
import { useOculto } from "./lib/useOculto.ts";
import { PaginaDeGastosDeSalud } from "./salud/GastosDeSalud.tsx";
import { PreguntasDeDinero } from "./dinero/Preguntas.tsx";
import { AvisoProvider } from "./ui/Aviso.tsx";
import { Cargando, ErrorCarga, EsperaDeTope } from "./ui/Estados.tsx";
import { Respaldo } from "./ui/Respaldo.tsx";
import { esTopeDeMinuto } from "./lib/reintento.ts";

/** Cada pantalla se baja al visitarla: el guion inicial lleva solo el marco y el inicio. */
const Actividad = lazy(() => import("./integraciones/Actividad.tsx").then((m) => ({ default: m.Actividad })));
const Autorizar = lazy(() => import("./integraciones/Autorizar.tsx").then((m) => ({ default: m.Autorizar })));
const Integraciones = lazy(() => import("./integraciones/Integraciones.tsx").then((m) => ({ default: m.Integraciones })));
const PaginaGrupo = lazy(() => import("./integraciones/Integraciones.tsx").then((m) => ({ default: m.PaginaGrupo })));
const PaginaAsistente = lazy(() => import("./integraciones/Conectar.tsx").then((m) => ({ default: m.PaginaAsistente })));
const PaginaHerramienta = lazy(() => import("./integraciones/Conectar.tsx").then((m) => ({ default: m.PaginaHerramienta })));
const PaginaMuse = lazy(() => import("./integraciones/Muse.tsx").then((m) => ({ default: m.PaginaMuse })));
const PaginaWidgets = lazy(() => import("./integraciones/Widgets.tsx").then((m) => ({ default: m.PaginaWidgets })));
const PaginaEnlaces = lazy(() => import("./integraciones/EnlacesPublicos.tsx").then((m) => ({ default: m.PaginaEnlaces })));
const PaginaHomeAssistant = lazy(() => import("./integraciones/HomeAssistant.tsx").then((m) => ({ default: m.PaginaHomeAssistant })));
const PaginaWebhooks = lazy(() => import("./integraciones/Webhooks.tsx").then((m) => ({ default: m.PaginaWebhooks })));
const PaginaExtensiones = lazy(() => import("./extensiones/Extensiones.tsx").then((m) => ({ default: m.PaginaExtensiones })));
const PaginaServicios = lazy(() => import("./integraciones/Biblioteca.tsx").then((m) => ({ default: m.PaginaServicios })));
const PaginaApi = lazy(() => import("./integraciones/Api.tsx").then((m) => ({ default: m.PaginaApi })));
const PaginaLlaves = lazy(() => import("./integraciones/Llaves.tsx").then((m) => ({ default: m.PaginaLlaves })));
const Colecciones = lazy(() => import("./editor/Colecciones.tsx").then((m) => ({ default: m.Colecciones })));
const PaginaDeFinanzas = lazy(() => import("./finanzas/PaginaDeFinanzas.tsx").then((m) => ({ default: m.PaginaDeFinanzas })));
const FondoDeAhorroDeArea = lazy(() => import("./trabajo/FondoDeAhorro.tsx").then((m) => ({ default: m.FondoDeAhorroDeArea })));
const LoQueTeTocaDeArea = lazy(() => import("./trabajo/LoQueTeToca.tsx").then((m) => ({ default: m.LoQueTeTocaDeArea })));
const MovimientosDeArea = lazy(() => import("./finanzas/MovimientosDeArea.tsx").then((m) => ({ default: m.MovimientosDeArea })));
const MesDeArea = lazy(() => import("./finanzas/MesDeArea.tsx").then((m) => ({ default: m.MesDeArea })));
const MetaDeComidaDeArea = lazy(() => import("./salud/MetaDeComida.tsx").then((m) => ({ default: m.MetaDeComidaDeArea })));
const ResumenDeCitaDeArea = lazy(() => import("./salud/ResumenDeCita.tsx").then((m) => ({ default: m.ResumenDeCitaDeArea })));
const AnimoDeArea = lazy(() => import("./salud/Animo.tsx").then((m) => ({ default: m.AnimoDeArea })));
const BotiquinDeArea = lazy(() => import("./salud/Botiquin.tsx").then((m) => ({ default: m.BotiquinDeArea })));
const MedicinasDeArea = lazy(() => import("./salud/Medicinas.tsx").then((m) => ({ default: m.MedicinasDeArea })));
const TarjetaDeHoy = lazy(() => import("./finanzas/TarjetaDeHoy.tsx").then((m) => ({ default: m.TarjetaDeHoy })));
const VenceDeArea = lazy(() => import("./finanzas/VenceDeArea.tsx").then((m) => ({ default: m.VenceDeArea })));
const PaginaDeRecetario = lazy(() => import("./recetario/PaginaDeRecetario.tsx").then((m) => ({ default: m.PaginaDeRecetario })));
const PaginaDeSalud = lazy(() => import("./salud/PaginaDeSalud.tsx").then((m) => ({ default: m.PaginaDeSalud })));
const RaizDeArea = lazy(() => import("./salud/PaginaDeSalud.tsx").then((m) => ({ default: m.RaizDeArea })));
const Notas = lazy(() => import("./notas/Notas.tsx").then((m) => ({ default: m.Notas })));
const Espacio = lazy(() => import("./paginas/Espacio.tsx").then((m) => ({ default: m.Espacio })));
const AppleSalud = lazy(() => import("./paginas/AppleSalud.tsx").then((m) => ({ default: m.AppleSalud })));
const Siri = lazy(() => import("./paginas/Siri.tsx").then((m) => ({ default: m.Siri })));
const Espacios = lazy(() => import("./paginas/Espacios.tsx").then((m) => ({ default: m.Espacios })));
const Recibir = lazy(() => import("./recibir/Recibir.tsx").then((m) => ({ default: m.Recibir })));
const TuAnio = lazy(() => import("./paginas/TuAnio.tsx").then((m) => ({ default: m.TuAnio })));
const Semana = lazy(() => import("./paginas/Semana.tsx").then((m) => ({ default: m.Semana })));
const TuDia = lazy(() => import("./paginas/TuDia.tsx").then((m) => ({ default: m.TuDia })));
const PaginaDeDocumentos = lazy(() => import("./documentos/Documentos.tsx").then((m) => ({ default: m.PaginaDeDocumentos })));
const FichaDeDocumento = lazy(() => import("./documentos/Documentos.tsx").then((m) => ({ default: m.FichaDeDocumento })));
const PaginaDePersonas = lazy(() => import("./personas/Personas.tsx").then((m) => ({ default: m.PaginaDePersonas })));
const FichaDePersona = lazy(() => import("./personas/Ficha.tsx").then((m) => ({ default: m.FichaDePersona })));
const PaginaDeRecuerdos = lazy(() => import("./recuerdos/Recuerdos.tsx").then((m) => ({ default: m.PaginaDeRecuerdos })));
const PaginaDeRegalos = lazy(() => import("./regalos/Regalos.tsx").then((m) => ({ default: m.PaginaDeRegalos })));
const PaginaDePersona = lazy(() => import("./regalos/Regalos.tsx").then((m) => ({ default: m.PaginaDePersona })));
const IrAPersona = lazy(() => import("./regalos/Regalos.tsx").then((m) => ({ default: m.IrAPersona })));
const Yo = lazy(() => import("./paginas/Yo.tsx").then((m) => ({ default: m.Yo })));
const Entrar = lazy(() => import("./sesion/Entrar.tsx").then((m) => ({ default: m.Entrar })));
const SolicitarAcceso = lazy(() => import("./sesion/SolicitarAcceso.tsx").then((m) => ({ default: m.SolicitarAcceso })));
const Invitacion = lazy(() => import("./sesion/Invitacion.tsx").then((m) => ({ default: m.Invitacion })));
const Registro = lazy(() => import("./sesion/Registro.tsx").then((m) => ({ default: m.Registro })));
const PlantillaEnlazada = lazy(() => import("./publico/PlantillaEnlazada.tsx").then((m) => ({ default: m.PlantillaEnlazada })));
const EnlacePublico = lazy(() => import("./publico/EnlacePublico.tsx").then((m) => ({ default: m.EnlacePublico })));
const CuentaPublica = lazy(() => import("./publico/CuentaPublica.tsx").then((m) => ({ default: m.CuentaPublica })));
const Privacidad = lazy(() => import("./publico/Privacidad.tsx").then((m) => ({ default: m.Privacidad })));
const PaginaDeCuartos = lazy(() => import("./casa/PaginaDeCuartos.tsx").then((m) => ({ default: m.PaginaDeCuartos })));
const PaginaDePlantas = lazy(() => import("./casa/plantas/PaginaDePlantas.tsx").then((m) => ({ default: m.PaginaDePlantas })));
const PaginaDeInventario = lazy(() => import("./casa/inventario/PaginaDeInventario.tsx").then((m) => ({ default: m.PaginaDeInventario })));
const PaginaDeViaje = lazy(() => import("./viajes/PaginaDeViaje.tsx").then((m) => ({ default: m.PaginaDeViaje })));
const PaginaDeAuto = lazy(() => import("./auto/PaginaDeAuto.tsx").then((m) => ({ default: m.PaginaDeAuto })));
const PaginaDeMascota = lazy(() => import("./mascotas/PaginaDeMascota.tsx").then((m) => ({ default: m.PaginaDeMascota })));
const PaginaDeArea = lazy(() => import("./tablero/PaginaDeArea.tsx").then((m) => ({ default: m.PaginaDeArea })));
const VisorDeSoporte = lazy(() => import("./cuenta/VisorDeSoporte.tsx").then((m) => ({ default: m.VisorDeSoporte })));

/** Sigue al dibujo de index.html, ya trazado: al montar React no vuelve a empezar. */
function Arranque() {
  return (
    <div className="arranque sigue">
      <LogoVivo espera />
      <span className="oculto-a-la-vista" role="status">Cargando tu sesión…</span>
    </div>
  );
}

/** Rutas con sesión: sin ella llevan a /entrar y, al entrar, de vuelta a donde se iba. */
function Privada({ children }: { children: ReactNode }) {
  const [ruta] = useLocation();
  const { sesion, recargar, reintentarAhora } = useSesion();
  if (sesion.estado === "cargando") return <Arranque />;
  if (sesion.estado === "esperando")
    return (
      <MarcoPublico>
        <EsperaDeTope segundos={sesion.segundos} ahora={reintentarAhora} />
      </MarcoPublico>
    );
  if (sesion.estado === "error")
    return (
      <MarcoPublico>
        <ErrorCarga que="tu sesión" error={sesion.error} reintentar={() => void recargar()} />
      </MarcoPublico>
    );
  if (sesion.estado === "fuera") return <Redirect to={`/entrar?volver=${encodeURIComponent(location.pathname + location.search)}`} replace />;
  return (
    <Marco>
      <Respaldo ruta={ruta}>
        <Suspense fallback={<Cargando que="la pantalla" />}>{children}</Suspense>
      </Respaldo>
    </Marco>
  );
}

/** Entrar con sesión abierta no tiene sentido: lleva a donde se iba (`?volver=`) o al inicio. */
function Publica({ children }: { children: ReactNode }) {
  const { sesion, recargar, reintentarAhora } = useSesion();
  const volver = new URLSearchParams(useSearch()).get("volver");
  if (sesion.estado === "dentro") return <Redirect to={rutaSegura(volver)} replace />;
  if (sesion.estado === "esperando")
    return (
      <MarcoPublico>
        <EsperaDeTope segundos={sesion.segundos} ahora={reintentarAhora} />
      </MarcoPublico>
    );
  if (sesion.estado === "error" && esTopeDeMinuto(sesion.error.message))
    return (
      <MarcoPublico>
        <ErrorCarga que="tu sesión" error={sesion.error} reintentar={() => void recargar()} />
      </MarcoPublico>
    );
  return (
    <MarcoPublico>
      <Suspense fallback={<Cargando que="la pantalla" />}>{children}</Suspense>
    </MarcoPublico>
  );
}

function Rutas() {
  return (
    <Suspense fallback={<Cargando que="la pantalla" />}>
    <Switch>
      <Route path="/entrar">
        <Publica>
          <Entrar />
        </Publica>
      </Route>
      <Route path="/registro">
        <MarcoPublico>
          <Registro />
        </MarcoPublico>
      </Route>
      <Route path="/solicitar-acceso">
        <MarcoPublico>
          <SolicitarAcceso />
        </MarcoPublico>
      </Route>
      <Route path="/privacidad">
        <MarcoPublico>
          <Privacidad />
        </MarcoPublico>
      </Route>
      <Route path="/invitacion/:token">
        {({ token }) => (
          <MarcoPublico>
            <Invitacion token={token} />
          </MarcoPublico>
        )}
      </Route>
      <Route path="/a/:area/regalar">
        {({ area }) => (
          <Privada>
            <PaginaDeRegalos areaId={area} />
          </Privada>
        )}
      </Route>
      <Route path="/a/:area/regalar/:persona">
        {({ area, persona }) => (
          <Privada>
            <PaginaDePersona areaId={area} id={persona} />
          </Privada>
        )}
      </Route>
      <Route path="/regalos/:id">
        {({ id }) => (
          <Privada>
            <IrAPersona id={id} />
          </Privada>
        )}
      </Route>
      <Route path="/a/:area/colecciones">
        {({ area }) => (
          <Privada>
            <Colecciones areaId={area} />
          </Privada>
        )}
      </Route>
      <Route path="/a/:area/vence">
        {({ area }) => (
          <Privada>
            <VenceDeArea areaId={area} />
          </Privada>
        )}
      </Route>
      <Route path="/a/:area/mes">
        {({ area }) => (
          <Privada>
            <MesDeArea areaId={area} />
          </Privada>
        )}
      </Route>
      <Route path="/a/:area/tarjeta">
        {({ area }) => (
          <Privada>
            <TarjetaDeHoy areaId={area} />
          </Privada>
        )}
      </Route>
      <Route path="/a/:area/movimientos">
        {({ area }) => (
          <Privada>
            <MovimientosDeArea areaId={area} />
          </Privada>
        )}
      </Route>
      <Route path="/a/:area/finanzas/:pagina">
        {({ area, pagina }) => (
          <Privada>
            <PaginaDeFinanzas areaId={area} pagina={pagina} />
          </Privada>
        )}
      </Route>
      <Route path="/a/:area/resumen-cita">
        {({ area }) => (
          <Privada>
            <ResumenDeCitaDeArea areaId={area} />
          </Privada>
        )}
      </Route>
      <Route path="/a/:area/salud/meta-de-comida">
        {({ area }) => (
          <Privada>
            <MetaDeComidaDeArea areaId={area} />
          </Privada>
        )}
      </Route>
      <Route path="/a/:area/salud/animo">
        {({ area }) => (
          <Privada>
            <AnimoDeArea areaId={area} />
          </Privada>
        )}
      </Route>
      <Route path="/a/:area/salud/medicinas">
        {({ area }) => (
          <Privada>
            <MedicinasDeArea areaId={area} />
          </Privada>
        )}
      </Route>
      <Route path="/a/:area/salud/gastos">
        {({ area }) => (
          <Privada>
            <PaginaDeGastosDeSalud areaId={area} />
          </Privada>
        )}
      </Route>
      <Route path="/a/:area/salud/botiquin">
        {({ area }) => (
          <Privada>
            <BotiquinDeArea areaId={area} />
          </Privada>
        )}
      </Route>
      <Route path="/a/:area/salud/:pagina">
        {({ area, pagina }) => (
          <Privada>
            <PaginaDeSalud areaId={area} pagina={pagina} />
          </Privada>
        )}
      </Route>
      <Route path="/a/:area/recetario/*?">
        {(p) => (
          <Privada>
            <PaginaDeRecetario areaId={p.area!} resto={p["*"] ?? ""} />
          </Privada>
        )}
      </Route>
      <Route path="/a/:area/casa/cuartos">
        {({ area }) => (
          <Privada>
            <PaginaDeCuartos areaId={area} />
          </Privada>
        )}
      </Route>
      <Route path="/a/:area/casa/plantas/:planta?">
        {({ area, planta }) => (
          <Privada>
            <PaginaDePlantas areaId={area} plantaId={planta} />
          </Privada>
        )}
      </Route>
      <Route path="/a/:area/casa/inventario/:cosa?">
        {({ area, cosa }) => (
          <Privada>
            <PaginaDeInventario areaId={area} cosaId={cosa} />
          </Privada>
        )}
      </Route>
      <Route path="/a/:area/viajes/:viaje">
        {({ area, viaje }) => (
          <Privada>
            <PaginaDeViaje areaId={area} viajeId={viaje} />
          </Privada>
        )}
      </Route>
      <Route path="/a/:area/auto/:auto">
        {({ area, auto }) => (
          <Privada>
            <PaginaDeAuto areaId={area} autoId={auto} />
          </Privada>
        )}
      </Route>
      <Route path="/a/:area/mascota/:mascota">
        {({ area, mascota }) => (
          <Privada>
            <PaginaDeMascota areaId={area} mascotaId={mascota} />
          </Privada>
        )}
      </Route>
      <Route path="/a/:area/trabajo/fondo">
        {(p) => (
          <Privada>
            <FondoDeAhorroDeArea areaId={p.area!} />
          </Privada>
        )}
      </Route>
      <Route path="/a/:area/trabajo/toca/:pestana?">
        {(p) => (
          <Privada>
            <LoQueTeTocaDeArea areaId={p.area!} pestana={p.pestana} />
          </Privada>
        )}
      </Route>
      <Route path="/a/:area/notas">
        {({ area }) => (
          <Privada>
            <Notas areaId={area} />
          </Privada>
        )}
      </Route>
      <Route path="/a/:area/:tablero">
        {({ area, tablero }) => (
          <Privada>
            <PaginaDeArea areaId={area} tableroId={tablero} />
          </Privada>
        )}
      </Route>
      <Route path="/a/:area">
        {({ area }) => (
          <Privada>
            <RaizDeArea areaId={area} />
          </Privada>
        )}
      </Route>
      <Route path="/invitaciones">
        <Privada>
          <PaginaInvitaciones />
        </Privada>
      </Route>
      <Route path="/espacios/:espacio">
        {({ espacio }) => (
          <Privada>
            <Espacio id={espacio} />
          </Privada>
        )}
      </Route>
      <Route path="/apple-salud">
        <Privada>
          <AppleSalud />
        </Privada>
      </Route>
      <Route path="/siri">
        <Privada>
          <Siri />
        </Privada>
      </Route>
      <Route path="/espacios">
        <Privada>
          <Espacios />
        </Privada>
      </Route>
      <Route path="/integraciones/autorizar">
        <Privada>
          <Autorizar />
        </Privada>
      </Route>
      <Route path="/integraciones/asistentes">
        <Privada>
          <PaginaGrupo grupo="asistentes" />
        </Privada>
      </Route>
      <Route path="/integraciones/programacion">
        <Privada>
          <PaginaGrupo grupo="programacion" />
        </Privada>
      </Route>
      <Route path="/integraciones/aplicaciones">
        <Privada>
          <PaginaGrupo grupo="aplicaciones" />
        </Privada>
      </Route>
      <Route path="/integraciones/asistentes/muse">
        <Privada>
          <PaginaMuse />
        </Privada>
      </Route>
      <Route path="/integraciones/asistentes/:id">
        {({ id }) => (
          <Privada>
            <PaginaAsistente id={id} />
          </Privada>
        )}
      </Route>
      <Route path="/integraciones/programacion/:id">
        {({ id }) => (
          <Privada>
            <PaginaHerramienta id={id} />
          </Privada>
        )}
      </Route>
      <Route path="/integraciones/widgets">
        <Privada>
          <PaginaWidgets />
        </Privada>
      </Route>
      <Route path="/integraciones/enlaces">
        <Privada>
          <PaginaEnlaces />
        </Privada>
      </Route>
      <Route path="/integraciones/homeassistant">
        <Privada>
          <PaginaHomeAssistant />
        </Privada>
      </Route>
      <Route path="/integraciones/webhooks">
        <Privada>
          <PaginaWebhooks />
        </Privada>
      </Route>
      <Route path="/integraciones/extensiones">
        <Privada>
          <PaginaExtensiones />
        </Privada>
      </Route>
      <Route path="/integraciones/servicios">
        <Privada>
          <PaginaServicios />
        </Privada>
      </Route>
      <Route path="/integraciones/api">
        <Privada>
          <PaginaApi />
        </Privada>
      </Route>
      <Route path="/integraciones/llaves">
        <Privada>
          <PaginaLlaves />
        </Privada>
      </Route>
      <Route path="/integraciones/llaves/:llave">
        {({ llave }) => (
          <Privada>
            <Actividad llave={llave} />
          </Privada>
        )}
      </Route>
      <Route path="/integraciones">
        <Privada>
          <Integraciones />
        </Privada>
      </Route>
      <Route path="/compartir">
        <Privada>
          <Recibir />
        </Privada>
      </Route>
      <Route path="/yo/:seccion?">
        {({ seccion }) => (
          <Privada>
            <Yo seccion={seccion} />
          </Privada>
        )}
      </Route>
      <Route path="/documentos">
        <Privada>
          <PaginaDeDocumentos />
        </Privada>
      </Route>
      <Route path="/documentos/:id">
        {({ id }) => (
          <Privada>
            <FichaDeDocumento id={id} />
          </Privada>
        )}
      </Route>
      <Route path="/personas">
        <Privada>
          <PaginaDePersonas />
        </Privada>
      </Route>
      <Route path="/personas/:id">
        {({ id }) => (
          <Privada>
            <FichaDePersona id={id} />
          </Privada>
        )}
      </Route>
      <Route path="/recuerdos">
        <Privada>
          <PaginaDeRecuerdos />
        </Privada>
      </Route>
      <Route path="/soporte">
        <Privada>
          <VisorDeSoporte />
        </Privada>
      </Route>
      <Route path="/tu-dia">
        <Privada>
          <TuDia cierre={false} />
        </Privada>
      </Route>
      <Route path="/tu-dia/cierre">
        <Privada>
          <TuDia cierre />
        </Privada>
      </Route>
      <Route path="/anio">
        <Privada>
          <TuAnio />
        </Privada>
      </Route>
      <Route path="/semana">
        <Privada>
          <Semana />
        </Privada>
      </Route>
      <Route path="/">
        <Privada>
          <Inicio />
        </Privada>
      </Route>
      <Route>
        <Redirect to="/" replace />
      </Route>
    </Switch>
    </Suspense>
  );
}

export function App() {
  // un enlace público se abre sin sesión: ni se pregunta por ella ni se pone ninguna cookie
  const [esEnlace, enlace] = useRoute("/e/:token");
  const [esCuenta, cuenta] = useRoute("/c/:token");
  const [esPlantilla, plantilla] = useRoute("/p/:token");
  // antes del return: si no, al tapar no se vuelven a pintar las cifras
  useOculto();
  if (esEnlace && enlace) return (
      <Suspense fallback={<Cargando que="el enlace" />}>
        <EnlacePublico token={enlace.token} />
      </Suspense>
    );
  if (esPlantilla && plantilla) return (
      <Suspense fallback={<Cargando que="la plantilla" />}>
        <PlantillaEnlazada token={plantilla.token} />
      </Suspense>
    );
  if (esCuenta && cuenta) return (
      <Suspense fallback={<Cargando que="la cuenta" />}>
        <CuentaPublica token={cuenta.token} />
      </Suspense>
    );
  return (
    <SesionProvider>
      <AvisoProvider>
        <FranjaDeSoporte />
        <GuardiaDeBorrado>
          <Rutas />
        </GuardiaDeBorrado>
        <PreguntasDeDinero />
      </AvisoProvider>
    </SesionProvider>
  );
}
