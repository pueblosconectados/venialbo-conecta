// El Worker de los avisos (fase 2 de NOTIFICACIONES.md): guarda las suscripciones push
// de los vecinos y se las da a la Action que envía. Es la única pieza con servidor del
// proyecto, así que hace lo mínimo.
//
//   POST /suscribir      la web      guarda una suscripción
//   POST /baja           la web      la borra
//   GET  /suscripciones  la Action   la lista entera (con el token)
//   POST /borrar         la Action   quita las que el servicio de push da por muertas
//   POST /tally          Tally       una respuesta de formulario, que va a Telegram
//                                    (en tally.js)
//   GET  /resumen        a mano      el resumen semanal de visitas (con el token; en
//                                    resumen.js). Solo lo enseña: ?enviar lo manda al
//                                    grupo y ?en-curso usa lo que va de semana
//   GET  /vigilancia     a mano      lo que vería ahora la vigilancia (con el token; en
//                                    vigilancia.js). No avisa ni guarda nada
//   GET  /sede           a mano      lo que vería ahora la vigilancia de la sede
//                                    electrónica (con el token; en sede.js). Tampoco
//                                    avisa ni guarda nada
//   GET  /semana         a mano      «Esta semana en Venialbo» (con el token; en
//                                    semana.js). Solo lo enseña: ?enviar lo manda
//   POST /telegram       Telegram    los comandos del grupo y los botones (en comandos.js)
//   GET  /revision       a mano      el recordatorio de lo oculto sin revisar (con el
//                                    token; en revision.js). No lo manda
//   POST /envios         la Action   apunta un envío push y a quién se aceptó (con el
//                                    token; en entregas.js)
//   POST /erratas        la Action   las posibles faltas de lo último guardado, que van
//                                    a Telegram (con el token; en erratas.js)
//   POST /enlaces        la Action   los enlaces que fallan en la comprobación semanal,
//                                    para avisar de los que fallan dos veces seguidas
//                                    (con el token; en enlaces.js)
//   POST /aviso-enviado  la Action   a cuántos ha llegado un aviso de /avisar, al grupo
//                                    (con el token; en avisar.js)
//   POST /difundir       la Action   el texto para compartir lo nuevo por WhatsApp y
//                                    Facebook, al grupo (con el token; en difusion.js)
//   POST /fichas         la Action   lo que ha hecho un botón de publicar, descartar o
//                                    subir fotos (con el token; en fichas.js)
//   POST /deshecho       la Action   si se ha podido deshacer una ficha con /deshacer, al
//                                    grupo (con el token; en deshacer.js)
//   POST /sede-tablon    la Action   si se ha podido pasar al Tablón un anuncio de la sede,
//                                    al grupo (con el token; en sede.js)
//   POST /alargado       la Action   si se ha podido alargar un anuncio con «⏳ +30 días»,
//                                    al grupo (con el token; en caducidad.js)
//   POST /retirado       la Action   si se ha podido quitar del Tablón lo que pidieron por el
//                                    formulario de contacto, al grupo (con el token; en retirar.js)
//   POST /prensa-noticia la Action   si se ha podido crear la noticia de un aviso de
//                                    prensa, al grupo (con el token; en prensa.js)
//   POST /recibido       el móvil    el service worker dice que le ha llegado un aviso,
//                                    o que lo han tocado (en entregas.js)
//
// Y el cron de wrangler.toml, cada 5 minutos: la vigilancia de GitHub y de la web y las
// Actions que fallen (publicaciones.js). Cada hora, de 7:30 a 22:30, lo nuevo en la sede
// electrónica del Ayuntamiento (sede.js). Cada día a las 10:00: lo oculto sin revisar
// (revision.js), lo que está en su último día de mañana (caducidad.js), las casas que
// cumplen 3, 6, 9… meses publicadas (casas.js), lo que hay que renovar pronto, como los
// tokens (renovaciones.js), y la limpieza de lo medido de los avisos (entregas.js); los
// viernes, además, «Esta semana en Venialbo» (semana.js), y el primer lunes de cada mes
// el repaso de las fichas viejas y cojas (repaso.js). Los lunes a las 9:00, el resumen
// semanal de visitas. Cada día a las 9:00, la pasada de los avisos push de lo publicado
// de noche (avisos.yml): el cron de GitHub llegaba con 5 a 10 horas de retraso.
//
// Cada suscripción se guarda en KV con el hash de su dirección como clave y la propia
// suscripción como metadato. Así la lista entera sale de una sola llamada a list(), sin
// leer clave por clave, y volver a suscribirse desde el mismo móvil no duplica nada.
// No se guardan IPs, fechas ni nada que no sea la suscripción.

import { webhookTally } from "./tally.js";
import { enviarResumen, horaMadrid, resumenDelLunes, resumenSemanal } from "./resumen.js";
import { vigilar } from "./vigilancia.js";
import { webhookTelegram } from "./comandos.js";
import { revisarPublicaciones } from "./publicaciones.js";
import { recordarSinRevisar, sinRevisar } from "./revision.js";
import { contarAlargado, recordarCaducan } from "./caducidad.js";
import { recordarCasas } from "./casas.js";
import { contarSede, vigilarSede } from "./sede.js";
import { contarPrensa } from "./prensa.js";
import { contarRetirado } from "./retirar.js";
import { apuntarEnvio, apuntarRecibido, limpiarEntregas } from "./entregas.js";
import { mandarErratas } from "./erratas.js";
import { recordarRenovaciones } from "./renovaciones.js";
import { recordarRepaso } from "./repaso.js";
import { apuntarEnlaces } from "./enlaces.js";
import { contarResultado } from "./fichas.js";
import { mandarDifusion } from "./difusion.js";
import { enviarSemana, mensajeSemana } from "./semana.js";
import { contarAviso } from "./avisar.js";
import { contarDeshecho } from "./deshacer.js";
import { lanzarWorkflow } from "./github.js";

// Los servicios de push conocidos. Lo demás se rechaza, para que nadie llene el KV con
// direcciones inventadas.
const SERVICIOS = [
  /^fcm\.googleapis\.com$/, // Chrome, Brave, Samsung Internet, Edge en Android
  /^updates\.push\.services\.mozilla\.com$/, // Firefox
  /^web\.push\.apple\.com$/, // Safari
  /^[a-z0-9-]+\.notify\.windows\.com$/, // Edge en Windows
];

// KV deja 1024 bytes de metadatos por clave; una suscripción real ronda los 400
const MAX_METADATOS = 1024;
const MAX_CUERPO = 4096;
// La lista de dispositivos de un envío: 64 caracteres cada uno
const MAX_CUERPO_ENVIO = 256 * 1024;
// El mensaje de las erratas: hasta 4096 caracteres para Telegram, más los botones
const MAX_CUERPO_ERRATAS = 16 * 1024;
// Los textos para difundir: hasta 10, de 1.300 caracteres cada uno
const MAX_CUERPO_DIFUSION = 32 * 1024;
// Los enlaces que fallan, con sus fichas
const MAX_CUERPO_ENLACES = 128 * 1024;

const json = (datos, estado = 200, cabeceras = {}) =>
  new Response(JSON.stringify(datos), {
    status: estado,
    headers: { "content-type": "application/json; charset=utf-8", ...cabeceras },
  });

const sha256 = async (texto) => {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(texto));
  return [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, "0")).join("");
};

// Solo la web puede suscribir y dar de baja desde el navegador. No es una defensa (con
// curl se salta), pero evita que otra web use el Worker.
const cors = (request, env) => {
  const origen = request.headers.get("origin");
  const permitidos = env.ORIGENES.split(",").map((o) => o.trim());
  if (!origen || !permitidos.includes(origen)) return null;
  return {
    "access-control-allow-origin": origen,
    "access-control-allow-methods": "POST, OPTIONS",
    "access-control-allow-headers": "content-type",
    "access-control-max-age": "86400",
    vary: "origin",
  };
};

const leerCuerpo = async (request, max = MAX_CUERPO) => {
  const texto = await request.text();
  if (texto.length > max) throw new Error("demasiado grande");
  return JSON.parse(texto);
};

// Se queda solo con lo que hace falta para enviar, y comprueba que tiene buena pinta
const limpiarSuscripcion = (sub) => {
  const endpoint = sub?.endpoint;
  const { p256dh, auth } = sub?.keys ?? {};
  if (typeof endpoint !== "string" || typeof p256dh !== "string" || typeof auth !== "string")
    return null;
  let url;
  try {
    url = new URL(endpoint);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" || !SERVICIOS.some((s) => s.test(url.hostname))) return null;
  if (!/^[A-Za-z0-9_-]{80,100}$/.test(p256dh) || !/^[A-Za-z0-9_-]{16,32}$/.test(auth)) return null;
  const limpia = { endpoint, keys: { p256dh, auth } };
  return JSON.stringify(limpia).length <= MAX_METADATOS ? limpia : null;
};

// El token de la Action, comparado sin dar pistas por el tiempo de respuesta
const conToken = (request, env) => {
  const dado = new TextEncoder().encode(request.headers.get("authorization") ?? "");
  const esperado = new TextEncoder().encode(`Bearer ${env.TOKEN}`);
  return dado.byteLength === esperado.byteLength && crypto.subtle.timingSafeEqual(dado, esperado);
};

const suscribir = async (request, env, cabeceras) => {
  const sub = limpiarSuscripcion(await leerCuerpo(request));
  if (!sub) return json({ error: "suscripción no válida" }, 400, cabeceras);
  await env.SUSCRIPCIONES.put(await sha256(sub.endpoint), "", { metadata: sub });
  return json({ ok: true }, 200, cabeceras);
};

const baja = async (request, env, cabeceras) => {
  const { endpoint } = await leerCuerpo(request);
  if (typeof endpoint !== "string") return json({ error: "falta endpoint" }, 400, cabeceras);
  await env.SUSCRIPCIONES.delete(await sha256(endpoint));
  return json({ ok: true }, 200, cabeceras);
};

const listar = async (env) => {
  const suscripciones = [];
  let cursor;
  do {
    const pagina = await env.SUSCRIPCIONES.list({ cursor });
    for (const k of pagina.keys) if (k.metadata) suscripciones.push(k.metadata);
    cursor = pagina.list_complete ? undefined : pagina.cursor;
  } while (cursor);
  return json(suscripciones);
};

const borrar = async (request, env) => {
  const { endpoints } = await leerCuerpo(request);
  if (!Array.isArray(endpoints)) return json({ error: "falta endpoints" }, 400);
  for (const e of endpoints) await env.SUSCRIPCIONES.delete(await sha256(String(e)));
  return json({ borradas: endpoints.length });
};

export default {
  async fetch(request, env, ctx) {
    const { pathname } = new URL(request.url);
    const metodo = request.method;

    try {
      if (pathname === "/suscribir" || pathname === "/baja") {
        const cabeceras = cors(request, env);
        if (!cabeceras) return json({ error: "origen no permitido" }, 403);
        if (metodo === "OPTIONS") return new Response(null, { status: 204, headers: cabeceras });
        if (metodo !== "POST") return json({ error: "método no permitido" }, 405, cabeceras);
        return pathname === "/suscribir"
          ? await suscribir(request, env, cabeceras)
          : await baja(request, env, cabeceras);
      }

      if (pathname === "/suscripciones" || pathname === "/borrar") {
        if (!conToken(request, env)) return json({ error: "no autorizado" }, 401);
        if (pathname === "/suscripciones" && metodo === "GET") return await listar(env);
        if (pathname === "/borrar" && metodo === "POST") return await borrar(request, env);
        return json({ error: "método no permitido" }, 405);
      }

      // Desde el service worker, sin content-type: así no hay petición previa de CORS.
      // Siempre 204, también si no cuadra: al móvil no le sirve de nada saberlo
      if (pathname === "/recibido") {
        const cabeceras = cors(request, env);
        if (!cabeceras) return json({ error: "origen no permitido" }, 403);
        if (metodo === "OPTIONS") return new Response(null, { status: 204, headers: cabeceras });
        if (metodo !== "POST") return json({ error: "método no permitido" }, 405, cabeceras);
        await apuntarRecibido(await leerCuerpo(request), env, sha256);
        return new Response(null, { status: 204, headers: cabeceras });
      }

      if (pathname === "/envios") {
        if (!conToken(request, env)) return json({ error: "no autorizado" }, 401);
        if (metodo !== "POST") return json({ error: "método no permitido" }, 405);
        const resultado = await apuntarEnvio(await leerCuerpo(request, MAX_CUERPO_ENVIO), env);
        return json(resultado, resultado.error ? 400 : 200);
      }

      if (pathname === "/erratas") {
        if (!conToken(request, env)) return json({ error: "no autorizado" }, 401);
        if (metodo !== "POST") return json({ error: "método no permitido" }, 405);
        const resultado = await mandarErratas(await leerCuerpo(request, MAX_CUERPO_ERRATAS), env);
        return json(resultado, resultado.error ? 400 : 200);
      }

      if (pathname === "/enlaces") {
        if (!conToken(request, env)) return json({ error: "no autorizado" }, 401);
        if (metodo !== "POST") return json({ error: "método no permitido" }, 405);
        const resultado = await apuntarEnlaces(await leerCuerpo(request, MAX_CUERPO_ENLACES), env);
        return json(resultado, resultado.error ? 400 : 200);
      }

      if (pathname === "/tally") return await webhookTally(request, env, json, ctx);

      if (pathname === "/aviso-enviado") {
        if (!conToken(request, env)) return json({ error: "no autorizado" }, 401);
        if (metodo !== "POST") return json({ error: "método no permitido" }, 405);
        const resultado = await contarAviso(await leerCuerpo(request), env);
        return json(resultado, resultado.error ? 400 : 200);
      }

      if (pathname === "/difundir") {
        if (!conToken(request, env)) return json({ error: "no autorizado" }, 401);
        if (metodo !== "POST") return json({ error: "método no permitido" }, 405);
        const resultado = await mandarDifusion(await leerCuerpo(request, MAX_CUERPO_DIFUSION), env);
        return json(resultado, resultado.error ? 400 : 200);
      }

      if (pathname === "/fichas") {
        if (!conToken(request, env)) return json({ error: "no autorizado" }, 401);
        if (metodo !== "POST") return json({ error: "método no permitido" }, 405);
        const resultado = await contarResultado(await leerCuerpo(request), env);
        return json(resultado, resultado.error ? 400 : 200);
      }

      if (pathname === "/sede-tablon") {
        if (!conToken(request, env)) return json({ error: "no autorizado" }, 401);
        if (metodo !== "POST") return json({ error: "método no permitido" }, 405);
        const resultado = await contarSede(await leerCuerpo(request), env);
        return json(resultado, resultado.error ? 400 : 200);
      }

      if (pathname === "/alargado") {
        if (!conToken(request, env)) return json({ error: "no autorizado" }, 401);
        if (metodo !== "POST") return json({ error: "método no permitido" }, 405);
        const resultado = await contarAlargado(await leerCuerpo(request), env);
        return json(resultado, resultado.error ? 400 : 200);
      }

      if (pathname === "/retirado") {
        if (!conToken(request, env)) return json({ error: "no autorizado" }, 401);
        if (metodo !== "POST") return json({ error: "método no permitido" }, 405);
        const resultado = await contarRetirado(await leerCuerpo(request), env);
        return json(resultado, resultado.error ? 400 : 200);
      }

      if (pathname === "/prensa-noticia") {
        if (!conToken(request, env)) return json({ error: "no autorizado" }, 401);
        if (metodo !== "POST") return json({ error: "método no permitido" }, 405);
        const resultado = await contarPrensa(await leerCuerpo(request), env);
        return json(resultado, resultado.error ? 400 : 200);
      }

      if (pathname === "/deshecho") {
        if (!conToken(request, env)) return json({ error: "no autorizado" }, 401);
        if (metodo !== "POST") return json({ error: "método no permitido" }, 405);
        const resultado = await contarDeshecho(await leerCuerpo(request), env);
        return json(resultado, resultado.error ? 400 : 200);
      }

      if (pathname === "/resumen") {
        if (!conToken(request, env)) return json({ error: "no autorizado" }, 401);
        if (metodo !== "GET") return json({ error: "método no permitido" }, 405);
        const { searchParams } = new URL(request.url);
        const opciones = { enCurso: searchParams.has("en-curso") };
        try {
          const texto = searchParams.has("enviar")
            ? await enviarResumen(env, opciones)
            : await resumenSemanal(env, opciones);
          return json({ enviado: searchParams.has("enviar"), texto });
        } catch (e) {
          // Cloudflare o Telegram fallaron: aquí sí se dice cuál, que es quien lo lanza a mano
          return json({ error: String(e.message ?? e) }, 502);
        }
      }

      if (pathname === "/telegram") return await webhookTelegram(request, env);

      if (pathname === "/revision") {
        if (!conToken(request, env)) return json({ error: "no autorizado" }, 401);
        if (metodo !== "GET") return json({ error: "método no permitido" }, 405);
        try {
          return json({
            sinRevisar: await sinRevisar(env),
            recordatorio: await recordarSinRevisar(env, { enviar: false }),
          });
        } catch (e) {
          return json({ error: String(e.message ?? e) }, 502);
        }
      }

      if (pathname === "/semana") {
        if (!conToken(request, env)) return json({ error: "no autorizado" }, 401);
        if (metodo !== "GET") return json({ error: "método no permitido" }, 405);
        const enviar = new URL(request.url).searchParams.has("enviar");
        try {
          return json({ enviado: enviar, texto: enviar ? await enviarSemana(env) : (await mensajeSemana()).texto });
        } catch (e) {
          return json({ error: String(e.message ?? e) }, 502);
        }
      }

      if (pathname === "/sede") {
        if (!conToken(request, env)) return json({ error: "no autorizado" }, 401);
        if (metodo !== "GET") return json({ error: "método no permitido" }, 405);
        return json(await vigilarSede(env, { enviar: false }));
      }

      if (pathname === "/vigilancia") {
        if (!conToken(request, env)) return json({ error: "no autorizado" }, 401);
        if (metodo !== "GET") return json({ error: "método no permitido" }, 405);
        return json(await vigilar(env, { enviar: false }));
      }

      return json({ error: "no existe" }, 404);
    } catch {
      // JSON roto o cuerpo demasiado grande. Sin detalles: no hay registros que mirar
      return json({ error: "petición no válida" }, 400);
    }
  },

  // Un solo cron, cada 5 minutos (el plan gratuito da pocos por cuenta). La vigilancia
  // corre siempre; el resumen, los lunes de 9:00 a 9:55 en Madrid hasta que salga.
  // Así tampoco hay que tocar nada con el cambio de hora.
  async scheduled(controller, env, ctx) {
    const momento = new Date(controller.scheduledTime);
    ctx.waitUntil(vigilar(env));
    ctx.waitUntil(revisarPublicaciones(env));
    const esLunes = new Intl.DateTimeFormat("en-US", { timeZone: "Europe/Madrid", weekday: "short" }).format(momento) === "Mon";
    const enPunto = momento.getUTCMinutes() === 0;
    if (esLunes && horaMadrid(momento) === 9) ctx.waitUntil(resumenDelLunes(env, momento));
    // Los avisos push de lo publicado de noche. El cron de avisos.yml se queda de respaldo
    // (si el token caduca, publicaciones.js no lo ve, pero /renovaciones sí): pasar dos
    // veces no avisa dos veces, porque la segunda ya lo encuentra en notificados.json
    if (horaMadrid(momento) === 9 && enPunto)
      ctx.waitUntil(lanzarWorkflow(env, "avisos.yml").then((ok) => ok || console.warn("avisos.yml: GitHub no lo ha aceptado"), (e) => console.warn(`avisos.yml: ${e.message}`)));
    // La sede, a y media de 7:30 a 22:30 (Madrid va en horas enteras respecto a UTC)
    if (momento.getUTCMinutes() === 30 && horaMadrid(momento) >= 7 && horaMadrid(momento) <= 22)
      ctx.waitUntil(vigilarSede(env));
    if (horaMadrid(momento) === 10 && enPunto) {
      ctx.waitUntil(recordarSinRevisar(env));
      ctx.waitUntil(recordarCaducan(env));
      ctx.waitUntil(recordarCasas(env));
      ctx.waitUntil(recordarRenovaciones(env));
      if (new Intl.DateTimeFormat("en-US", { timeZone: "Europe/Madrid", weekday: "short" }).format(momento) === "Fri")
        ctx.waitUntil(enviarSemana(env));
      // El primer lunes del mes
      if (esLunes && Number(new Intl.DateTimeFormat("en-US", { timeZone: "Europe/Madrid", day: "numeric" }).format(momento)) <= 7)
        ctx.waitUntil(recordarRepaso(env));
      ctx.waitUntil(limpiarEntregas(env));
    }
  },
};
