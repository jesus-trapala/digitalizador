// Comunicación con el Apps Script. El token viaja en el cuerpo, nunca en la URL.
import { conexion } from './almacen.js';

export class ErrorRed extends Error {}
export class ErrorServidor extends Error {
  constructor(codigo, mensaje, datos) { super(mensaje); this.codigo = codigo; this.datos = datos; }
}

const enDesarrollo = ['localhost', '127.0.0.1'].includes(location.hostname);
export function urlValida(u) {
  if (/^https:\/\/script\.google\.com\/(a\/macros\/[^/]+|macros)\/s\/[\w-]+\/exec$/.test(u)) return true;
  return enDesarrollo && u.startsWith(location.origin + '/');
}

export async function llamar(accion, datos = {}, { espera = 30000, con = conexion() } = {}) {
  if (!con.url || !con.token) throw new ErrorServidor('SIN_CONFIGURAR', 'Falta conectar la app con Google Drive en Ajustes.');
  const corte = new AbortController();
  const reloj = setTimeout(() => corte.abort(), espera);
  let texto;
  try {
    // Sin Content-Type propio: así el navegador no hace la consulta previa (CORS) que Apps Script no contesta.
    const r = await fetch(con.url, {
      method: 'POST',
      body: JSON.stringify({ accion, token: con.token, ...datos }),
      redirect: 'follow',
      credentials: 'omit',
      cache: 'no-store',
      signal: corte.signal,
    });
    texto = await r.text();
    if (r.status >= 500) throw new ErrorRed('Google no respondió bien. Se intentará de nuevo.');
  } catch (e) {
    if (e instanceof ErrorRed) throw e;
    throw new ErrorRed(e.name === 'AbortError' ? 'Google tardó demasiado en responder.' : 'No se pudo llegar a Google.');
  } finally { clearTimeout(reloj); }

  let j;
  try { j = JSON.parse(texto); } catch {
    throw new ErrorServidor('RESPUESTA', 'El Apps Script no respondió como se esperaba. Revisa la URL y que esté implementado con acceso para «Cualquier usuario».');
  }
  if (!j.ok) throw new ErrorServidor(j.codigo || 'ERROR', j.mensaje || 'Error en el Apps Script.', j);
  return j;
}
