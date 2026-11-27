// Utilidades sin dependencias.
export const $ = (s, r = document) => r.querySelector(s);

/** Crea elementos sin usar innerHTML: todo texto entra como texto. */
export function h(tag, attrs = {}, ...hijos) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else if (k === 'value') el.value = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...hijos.flat(Infinity).filter((x) => x !== null && x !== undefined && x !== false));
  return el;
}

const TRAZOS = {
  izq: 'm14 6-6 6 6 6', der: 'm10 6 6 6-6 6', borrar: 'M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13',
  ok: 'm4 13 5 5L20 6', reloj: 'M12 7v5l3 2M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z',
  arriba: 'm6 14 6-6 6 6', abajo: 'm6 10 6 6 6-6',
};
export function icono(nombre) {
  const NS = 'http://www.w3.org/2000/svg';
  const s = document.createElementNS(NS, 'svg');
  s.setAttribute('viewBox', '0 0 24 24');
  s.setAttribute('class', 'ic');
  s.setAttribute('aria-hidden', 'true');
  const p = document.createElementNS(NS, 'path');
  p.setAttribute('d', TRAZOS[nombre]);
  s.append(p);
  return s;
}

export const btn = (texto, onclick, clase = '', extra = {}) => h('button', { type: 'button', class: `btn ${clase}`, onclick, ...extra }, texto);
export const enlace = (texto, href, clase = '') => h('a', { class: `btn ${clase}`, href, target: '_blank', rel: 'noopener' }, texto);

export const normalizar = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
export const limpiar = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();

export function hoy(d = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}
export function fechaLegible(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso || '');
  if (!m) return iso || 'Sin fecha';
  return new Date(+m[1], m[2] - 1, +m[3]).toLocaleDateString('es-MX', { day: 'numeric', month: 'short', year: 'numeric' });
}

export function uuid() {
  if (crypto.randomUUID) return crypto.randomUUID();
  return [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export const urlSegura = (u) => (/^https:\/\//i.test(u || '') ? u : '');

export function blobABase64(blob) {
  return new Promise((ok, mal) => {
    const r = new FileReader();
    r.onload = () => ok(String(r.result).split(',')[1]);
    r.onerror = () => mal(r.error);
    r.readAsDataURL(blob);
  });
}

export function toast(texto, { ms = 4500, accion } = {}) {
  const t = h('div', { class: 'toast' }, h('span', {}, texto));
  if (accion) t.append(h('button', { type: 'button', onclick: () => { t.remove(); accion.hacer(); } }, accion.texto));
  $('#avisos').append(t);
  if (ms) setTimeout(() => t.remove(), ms);
  return t;
}

let puerta = Promise.resolve();
/** pin.js la usa para que ningún diálogo aparezca encima de la pantalla de bloqueo. */
export const fijarPuerta = (promesa) => { puerta = promesa; };

/**
 * Diálogo modal. Cada acción: { texto, valor, clase } o { texto, href } (abre link sin cerrar).
 * Resuelve con el valor elegido, o null si se cierra.
 */
export async function dialogo({ titulo, cuerpo = [], acciones }) {
  await puerta;
  return new Promise((resolver) => {
    const d = h('dialog', { class: 'caja', 'aria-label': titulo });
    // Se resuelve al pulsar, sin esperar al evento "close": en segundo plano puede tardar.
    const fin = (valor) => { d.close(); d.remove(); resolver(valor); };
    const pie = acciones.map((a) => (a.href
      ? enlace(a.texto, a.href, a.clase)
      : btn(a.texto, () => fin(a.valor), a.clase)));
    d.append(h('div', { class: 'cont' }, h('h2', {}, titulo),
      [cuerpo].flat().map((c) => (typeof c === 'string' ? h('p', {}, c) : c)),
      h('div', { class: 'acciones' }, pie)));
    d.addEventListener('close', () => fin(null)); // tecla Esc o botón Atrás
    document.body.append(d);
    d.showModal();
  });
}

export const confirmar = async (titulo, texto, si, clase = 'peligro') => (await dialogo({
  titulo, cuerpo: texto, acciones: [{ texto: si, valor: true, clase }, { texto: 'Cancelar', valor: false }],
})) === true;
