import { ErrorDeToken, defineConnector, sincronizadorDe } from "@nodo/plugin-sdk";
import { z } from "zod";

// Withings, API pública de datos de salud. Fuentes (documentación oficial vigente):
//  - https://developer.withings.com/openapi.yaml (especificación autoritativa: autorización, canje y renovación, getmeas, estados)
//  - https://developer.withings.com/developer-guide/v3/integration-guide/public-health-data-api/get-access/oauth-authorization-url
//  - https://developer.withings.com/developer-guide/v3/integration-guide/public-health-data-api/get-access/access-and-refresh-tokens-no-recover
//  - https://developer.withings.com/developer-guide/v3/integration-guide/public-health-data-api/data-api/notifications/notification-overview
// El canje y la renovación admiten dos formas: con el secreto del cliente (la que se usa aquí) o firmando con `nonce`; la
// especificación dice «signing the call or using the secret». No hay PKCE documentado. Los tokens de renovación se
// usan una vez: cada renovación da uno nuevo y Nodo guarda siempre el nuevo, con candado, antes de usar el de acceso.

/** Estados de la respuesta que se arreglan esperando; los demás (credenciales, token, autorización) piden volver a autorizar. */
const TEMPORALES = new Set([522, 601, 602]);

function leerWithings(json: unknown, estadoHttp: number) {
  if (estadoHttp < 200 || estadoHttp >= 300) throw new ErrorDeToken(estadoHttp === 429 || estadoHttp >= 500 ? "temporal" : "definitivo", `Withings respondió ${estadoHttp}`);
  const j = (json && typeof json === "object" ? json : {}) as { status?: unknown; body?: Record<string, unknown> };
  // Withings contesta 200 aun con error: el resultado va en `status` (0 es bien)
  if (j.status !== 0) {
    const estado = typeof j.status === "number" ? j.status : -1;
    throw new ErrorDeToken(TEMPORALES.has(estado) ? "temporal" : "definitivo", `Withings rechazó la autorización (estado ${estado})`);
  }
  const b = j.body ?? {};
  if (typeof b.access_token !== "string" || b.access_token.length < 8) throw new ErrorDeToken("definitivo", "Withings no devolvió un token de acceso");
  return {
    access: b.access_token,
    refresh: typeof b.refresh_token === "string" && b.refresh_token ? b.refresh_token : undefined,
    expiraEnS: typeof b.expires_in === "number" && b.expires_in > 0 ? b.expires_in : undefined,
    externo: typeof b.userid === "string" || typeof b.userid === "number" ? String(b.userid).slice(0, 80) : undefined,
  };
}

const respuesta = z.looseObject({ status: z.number(), body: z.looseObject({}).optional() });
const fechaYmd = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

export default defineConnector({
  id: "withings",
  nombre: "Withings",
  descripcion: "Pesajes y composición corporal de tu báscula Withings. También trae tus pasos, tu sueño y tu energía activa de cada día.",
  autorizacion: "oauth",
  alcance: "persona",
  sitio: "https://developer.withings.com",
  dondeConseguirla: "No se pega una llave: se inicia sesión en Withings desde Nodo. Hace falta una aplicación registrada en developer.withings.com (la cuenta de desarrollador es gratuita).",
  credencial: { tipo: "oauth2" },
  base: "https://wbsapi.withings.net",
  dominios: ["wbsapi.withings.net"],
  oauth2: {
    autorizar: "https://account.withings.com/oauth2_user/authorize2",
    token: "https://wbsapi.withings.net/v2/oauth2",
    // medidas corporales (peso y composición) y actividad: la actividad y el sueño van a las medidas del reloj
    alcances: ["user.metrics", "user.activity"],
    separadorDeAlcances: ",",
    parametrosDeAutorizar: { response_type: "code" },
    cliente: "cuerpo",
    extra: { canje: { action: "requesttoken" }, renovar: { action: "requesttoken" } },
    leer: leerWithings,
    // el token de acceso dura 3 horas; el de renovación, un año, y rota en cada uso
    duracionPorOmisionS: 10800,
    margenS: 600,
    rotaElRefresh: true,
    // un token vencido o inválido llega como 200 con estado 401 (u otro de la familia 1xx/2xx de autenticación)
    esRechazo: (c) => {
      const s = (c as { status?: unknown } | null)?.status;
      return s === 401 || s === 100 || s === 101 || s === 102 || s === 200 || s === 343;
    },
  },
  configurarAplicacion: [
    "Entra en developer.withings.com con tu cuenta de Withings (la de desarrollador es gratuita) y abre el panel «Dashboard».",
    "Crea una aplicación de la API pública («Public API integration») con el nombre «Nodo».",
    "En «Callback URL» pon exactamente la dirección de retorno que se muestra arriba. Si ya tenías registrada la de otra aplicación, cámbiala por esta (la de Withings admite una lista separada por comas, pero cada dirección debe coincidir exacta).",
    "Guarda. Withings te da el «Client ID» y el «Consumer secret» (Client secret): pégalos en los campos de abajo.",
  ],
  avisoDeAplicacion: "Las notificaciones de datos nuevos de Withings no llevan firma y no se usan: Nodo sincroniza cada hora y con «Sincronizar ahora». Una aplicación nueva de Withings queda en modo restringido (hasta 10 cuentas); alcanza para uso personal.",
  limites: { porMinuto: 30, porDia: 2000 },
  // una lectura de lo cambiado desde ahora: no trae nada y comprueba que el token sirve
  probar: { operacion: "medidas", entrada: () => ({ lastupdate: Math.floor(Date.now() / 1000) }) },
  escribe: { modulo: "salud", colecciones: ["pesajes", "metricas"] },
  sincronizaciones: [
    {
      id: "pesajes",
      descripcion: "Tus pesajes y tu composición corporal, cada hora.",
      cadaMinutos: 60,
      coleccion: "pesajes",
      // lo migrado de otra aplicación trae el día pero no la hora: se adopta (o se repara si ya se duplicó) en vez de crear otro pesaje
      sinInstante: { vacio: "medido_en", claves: ["fecha", "origen"], medida: { campo: "kilos", tolerancia: 0.15 }, primero: true, reparar: true },
      traer: (ctx) => {
        const traer = sincronizadorDe("withings.pesajes");
        if (!traer) throw new Error("el módulo de Salud no está cargado: esta sincronización no tiene dónde escribir");
        return traer(ctx);
      },
    },
    {
      id: "reloj",
      descripcion: "Tus pasos, tu sueño y tu energía activa de cada día, cada hora.",
      cadaMinutos: 60,
      coleccion: "metricas",
      traer: (ctx) => {
        const traer = sincronizadorDe("withings.reloj");
        if (!traer) throw new Error("el módulo de Salud no está cargado: esta sincronización no tiene dónde escribir");
        return traer(ctx);
      },
    },
  ],
  verificacion: "Construido contra la documentación oficial y un Withings falso, sin probar con la aplicación real. Por confirmar: si http o localhost se admiten como dirección de retorno, cómo señala getmeas lo borrado (no se propaga) y la firma de la revocación (no se revoca; se borran los tokens de Nodo). La actividad y el sueño se guardan como medidas del reloj (pasos, sueño y energía activa); otras medidas solo se leen para probar, sin guardarse.",
  operaciones: {
    medidas: {
      descripcion: "Medidas corporales (peso, grasa, músculo, agua y hueso) creadas o cambiadas desde una fecha (segundos Unix; 0 para todo el historial).",
      efecto: "lee",
      lecturaPorPost: true,
      metodo: "POST",
      ruta: "/measure",
      formato: "formulario",
      cuerpoFijo: { action: "getmeas", meastypes: "1,6,8,76,77,88", category: "1" },
      entrada: z.strictObject({ lastupdate: z.number().int().min(0), offset: z.number().int().min(0).default(0) }),
      respuesta,
    },
    // resumen diario de actividad (pasos, distancia, calorías, pulso y minutos por intensidad)
    actividad: {
      descripcion: "Actividad diaria (pasos, distancia, calorías, pulso y minutos) entre dos fechas.",
      efecto: "lee",
      lecturaPorPost: true,
      metodo: "POST",
      ruta: "/v2/measure",
      formato: "formulario",
      cuerpoFijo: { action: "getactivity", data_fields: "steps,distance,calories,totalcalories,hr_average,hr_min,hr_max,active,intense,moderate,soft" },
      entrada: z.strictObject({ startdateymd: fechaYmd, enddateymd: fechaYmd, offset: z.number().int().min(0).optional() }),
      respuesta,
    },
    // resumen de sueño de la noche (puntuación, fases, despertares, pulso y ronquido)
    sueno: {
      descripcion: "Resumen de sueño (fases, despertares, pulso y ronquido) entre dos fechas.",
      efecto: "lee",
      lecturaPorPost: true,
      metodo: "POST",
      ruta: "/v2/sleep",
      formato: "formulario",
      cuerpoFijo: { action: "getsummary", data_fields: "sleep_score,deepsleepduration,lightsleepduration,remsleepduration,wakeupcount,wakeupduration,hr_average,hr_min,rr_average,snoring,total_sleep_time,sleep_efficiency" },
      entrada: z.strictObject({ startdateymd: fechaYmd, enddateymd: fechaYmd, offset: z.number().int().min(0).optional() }),
      respuesta,
    },
    // solo para probar: SpO2, VO2 máximo, temperatura, presión y pulso que llegan de otros aparatos
    otras_medidas: {
      descripcion: "Otras medidas (oxígeno en sangre, VO2 máximo, temperatura, presión y pulso) creadas o cambiadas desde una fecha. Solo para probar.",
      efecto: "lee",
      lecturaPorPost: true,
      metodo: "POST",
      ruta: "/measure",
      formato: "formulario",
      cuerpoFijo: { action: "getmeas", meastypes: "54,123,71,9,10,11", category: "1" },
      entrada: z.strictObject({ lastupdate: z.number().int().min(0), offset: z.number().int().min(0).default(0) }),
      respuesta,
    },
  },
});
