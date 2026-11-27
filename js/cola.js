// Cola de subida. Todo documento pasa primero por IndexedDB, haya o no internet.
import { blobABase64, normalizar, toast } from './util.js';
import { cola as db, hayConexion } from './almacen.js';
import { llamar, ErrorRed, ErrorServidor } from './api.js';
import { agregarAlIndice } from './indice.js';

export const eventos = new EventTarget();
const avisar = (tipo, detail) => eventos.dispatchEvent(new CustomEvent(tipo, { detail }));

export const estado = { total: 0, porDecidir: 0, subiendo: null, problema: '', urls: new Map() };

export const pendientes = () => db.todos();
export async function refrescar() {
  const l = await db.todos();
  estado.total = l.length;
  estado.porDecidir = l.filter((d) => d.estado === 'duplicado').length;
  avisar('cambio');
  return l;
}

/** doc: { id, datos, pdf, hojas, forzar, sinVerificar } */
export async function encolar(doc) {
  await db.poner({ creado: Date.now(), estado: 'pendiente', error: '', existente: null, ...doc });
  await refrescar();
}
export async function quitar(id) { await db.quitar(id); await refrescar(); }
export async function forzar(id) {
  const d = await db.leer(id);
  if (!d) return;
  await db.poner({ ...d, forzar: true, estado: 'pendiente', error: '', existente: null });
  await refrescar();
  procesar();
}
export const leerPendiente = (id) => db.leer(id);

/** ¿Hay en la cola un documento con el mismo nombre de los últimos 7 días? */
export async function duplicadoLocal(nombre) {
  const n = normalizar(nombre);
  const limite = Date.now() - 7 * 864e5;
  return (await db.todos()).find((d) => normalizar(d.datos.nombre) === n && d.creado >= limite) || null;
}

let corriendo = null;
let repetir = false;
let interactivo = null;

/** Sube los pendientes en orden. `enPantalla` = documento que el usuario está viendo guardarse. */
export function procesar(enPantalla = null) {
  if (enPantalla) interactivo = enPantalla;
  repetir = true;
  corriendo ??= correr();
  return corriendo;
}
async function correr() {
  const conCandado = navigator.locks
    ? (fn) => navigator.locks.request('digitalizador-cola', fn)
    : (fn) => fn();
  let subidos = 0;
  try {
    do {
      repetir = false;
      subidos += await conCandado(pasada);
    } while (repetir);
  } finally {
    corriendo = null;
    interactivo = null;
    estado.subiendo = null;
    const l = await refrescar();
    if (subidos && !l.some((d) => d.estado !== 'duplicado')) {
      toast(subidos === 1 ? 'Se subió el documento pendiente' : `Se subieron los ${subidos} documentos pendientes`);
    }
  }
}

/** Una vuelta por la cola; regresa cuántos se subieron sin contar el que está en pantalla. */
async function pasada() {
  if (!hayConexion()) return 0;
  const vistos = new Set();
  let subidos = 0;
  for (;;) {
    const d = (await db.todos()).find((x) => x.estado !== 'duplicado' && !vistos.has(x.id));
    if (!d) { if (!vistos.size) estado.problema = ''; return subidos; }
    vistos.add(d.id);
    if (!navigator.onLine) return subidos;
    estado.subiendo = d.id;
    avisar('cambio');
    try {
      const r = await llamar('guardar', { id: d.id, ...d.datos, verificar: !d.forzar, pdf: await blobABase64(d.pdf) }, { espera: 180000 });
      estado.problema = '';
      estado.urls.set(d.id, r.documento);
      await agregarAlIndice(r.documento);
      await db.quitar(d.id);
      if (d.id !== interactivo) subidos++;
      avisar('subido', { id: d.id, documento: r.documento });
    } catch (e) {
      if (e instanceof ErrorRed) {
        await marcar(d.id, { estado: 'pendiente', error: navigator.onLine ? e.message : '' });
        return subidos;
      }
      if (!(e instanceof ErrorServidor)) throw e;
      if (e.codigo === 'DUPLICADO') {
        await marcar(d.id, { estado: 'duplicado', existente: e.datos.existente, error: '' });
        if (d.id !== interactivo) toast(`Posible duplicado: «${d.datos.nombre}». Decide qué hacer en Inicio.`, { ms: 8000 });
      } else if (['TOKEN', 'RESPUESTA', 'SIN_CONFIGURAR', 'SIN_PREPARAR'].includes(e.codigo)) {
        estado.problema = e.message;
        await marcar(d.id, { error: e.message });
        return subidos;
      } else {
        await marcar(d.id, { estado: 'error', error: e.message });
      }
    } finally {
      estado.subiendo = null;
      await refrescar();
    }
  }
}
async function marcar(id, cambios) {
  const d = await db.leer(id);
  if (d) await db.poner({ ...d, ...cambios });
}

export function vigilar() {
  const intentar = () => { if (estado.total - estado.porDecidir > 0) procesar(); };
  addEventListener('online', () => { refrescar(); intentar(); });
  addEventListener('offline', () => refrescar());
  document.addEventListener('visibilitychange', () => { if (!document.hidden) intentar(); });
  setInterval(() => { if (!document.hidden) intentar(); }, 60000);
  refrescar().then(intentar);
}
