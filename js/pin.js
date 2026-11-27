// Pantalla de bloqueo. El PIN nunca se guarda: solo su huella PBKDF2 con sal.
import { $, h, fijarPuerta } from './util.js';
import { leer, escribir, borrarAjuste } from './almacen.js';

const VUELTAS = 250000;
const BLOQUEO_MS = 5 * 60 * 1000; // se bloquea tras 5 min en segundo plano
const aHex = (b) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');
const deHex = (s) => new Uint8Array(s.match(/../g).map((x) => parseInt(x, 16)));

async function huella(pin, sal) {
  const llave = await crypto.subtle.importKey('raw', new TextEncoder().encode(pin), 'PBKDF2', false, ['deriveBits']);
  return aHex(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: deHex(sal), iterations: VUELTAS }, llave, 256));
}
async function guardarPin(pin) {
  const sal = aHex(crypto.getRandomValues(new Uint8Array(16)));
  escribir('pin', { sal, huella: await huella(pin, sal) });
  borrarAjuste('intentos');
}

const d = $('#candado');
let cerrado = false;
let abrirPuerta = null;
d.addEventListener('cancel', (e) => e.preventDefault());
d.addEventListener('close', () => { if (cerrado) d.showModal(); });

function cerrar() {
  if (cerrado) return;
  cerrado = true;
  fijarPuerta(new Promise((ok) => { abrirPuerta = ok; }));
  if (!d.open) d.showModal();
}
function abrir() {
  cerrado = false;
  d.close();
  d.replaceChildren();
  abrirPuerta?.();
}

/** Dibuja el teclado. `alEnviar(pin, mensaje)` recibe el PIN de 4 a 6 dígitos. */
function teclado({ titulo, texto, boton, alEnviar, pie }) {
  let pin = '';
  let ocupado = false;
  let espera = null;
  const puntos = h('div', { class: 'puntos', 'aria-hidden': 'true' });
  const msj = h('p', { class: 'msj', role: 'alert' });
  const conteo = h('span', { style: 'position:absolute;clip-path:inset(50%)', 'aria-live': 'polite' });
  const ok = h('button', { type: 'button', class: 'ok', onclick: enviar }, boton);
  const teclas = [1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => h('button', { type: 'button', onclick: () => poner(String(n)) }, String(n)));
  const borrar = h('button', { type: 'button', 'aria-label': 'Borrar dígito', onclick: () => { pin = pin.slice(0, -1); pintar(); } }, '⌫');
  const cero = h('button', { type: 'button', onclick: () => poner('0') }, '0');

  function pintar() {
    puntos.replaceChildren(...Array.from({ length: 6 }, (_, i) => h('i', { class: `${i < pin.length ? 'si' : ''} ${i > 3 ? 'opc' : ''}` })));
    ok.disabled = pin.length < 4 || ocupado || !!espera;
    conteo.textContent = pin.length ? `${pin.length} dígitos` : '';
  }
  function poner(n) { if (pin.length < 6 && !ocupado && !espera) { pin += n; msj.textContent = ''; pintar(); } }
  async function enviar() {
    if (pin.length < 4 || ocupado || espera) return;
    ocupado = true;
    const p = pin;
    pin = '';
    pintar();
    try { await alEnviar(p, (t) => { msj.textContent = t; }); } finally { ocupado = false; if (d.contains(puntos)) { pintar(); revisarEspera(); } }
  }
  function revisarEspera() {
    clearTimeout(espera);
    espera = null;
    const falta = (leer('intentos', {}).hasta || 0) - Date.now();
    if (falta > 0 && d.contains(puntos)) {
      msj.textContent = `Demasiados intentos. Espera ${Math.ceil(falta / 1000)} s.`;
      espera = setTimeout(revisarEspera, 1000);
    } else if (msj.textContent.startsWith('Demasiados')) msj.textContent = '';
    pintar();
  }
  d.onkeydown = (e) => {
    if (!d.contains(puntos) || e.target.tagName === 'INPUT') return;
    if (/^\d$/.test(e.key)) poner(e.key);
    else if (e.key === 'Backspace') { pin = pin.slice(0, -1); pintar(); }
    else if (e.key === 'Enter') { e.preventDefault(); enviar(); }
  };
  d.replaceChildren(h('div', { class: 'pin' }, h('h2', {}, titulo), texto && h('p', { class: 'suave' }, texto), puntos, conteo, msj,
    h('div', { class: 'teclado' }, teclas, borrar, cero, ok), pie));
  revisarEspera();
}

function crear(titulo = 'Crea tu PIN') {
  return new Promise((listo) => {
    const paso1 = (aviso) => teclado({
      titulo, texto: aviso || 'De 4 a 6 dígitos. Lo pedirá cada vez que abras la app.', boton: 'Seguir',
      alEnviar: (a) => paso2(a),
    });
    const paso2 = (a) => teclado({
      titulo: 'Repite el PIN', boton: 'Guardar',
      alEnviar: async (b) => {
        if (a !== b) { paso1('Los PIN no coincidieron. Escríbelo otra vez.'); return; }
        await guardarPin(a);
        listo();
      },
    });
    paso1();
  });
}

/** Verifica con límite de intentos: cada 5 fallos espera 30 s, 1 min, 2 min… hasta 15 min. */
async function verificar(pin) {
  const g = leer('pin');
  if (await huella(pin, g.sal) === g.huella) { borrarAjuste('intentos'); return true; }
  const n = (leer('intentos', {}).n || 0) + 1;
  escribir('intentos', { n, hasta: n % 5 ? 0 : Date.now() + Math.min(30000 * 2 ** (n / 5 - 1), 900000) });
  return false;
}

function olvide() {
  const token = leer('token', '');
  const campo = h('input', { type: 'password', autocomplete: 'off', 'aria-label': 'Token secreto' });
  const msj = h('p', { class: 'msj', role: 'alert' });
  const probar = async () => {
    const i = leer('intentos', {});
    if ((i.hasta || 0) > Date.now()) { msj.textContent = 'Demasiados intentos. Espera un momento.'; return; }
    if (campo.value.trim() !== token) {
      const n = (i.n || 0) + 1;
      escribir('intentos', { n, hasta: n % 5 ? 0 : Date.now() + 30000 });
      msj.textContent = 'Ese no es el token.';
      return;
    }
    await crear('Crea un PIN nuevo');
    abrir();
  };
  d.replaceChildren(h('div', { class: 'pin' }, h('h2', {}, 'Olvidé mi PIN'),
    h('p', { class: 'suave' }, 'Escribe el token secreto de tu Apps Script para crear otro PIN. Tus documentos no se borran.'),
    campo, msj,
    h('button', { type: 'button', class: 'btn primario ancho', onclick: probar }, 'Continuar'),
    h('button', { type: 'button', class: 'liga', onclick: entrar }, 'Volver')));
  campo.focus();
}

function entrar() {
  teclado({
    titulo: 'Digitalizador', texto: 'Escribe tu PIN', boton: 'Entrar',
    alEnviar: async (pin, decir) => { if (await verificar(pin)) abrir(); else decir('PIN incorrecto'); },
    pie: leer('token', '') ? h('button', { type: 'button', class: 'liga', onclick: olvide }, 'Olvidé mi PIN') : null,
  });
}

export async function iniciarPin() {
  cerrar();
  if (!leer('pin')) { await crear(); abrir(); return; }
  entrar();
  await new Promise((ok) => { const antes = abrirPuerta; abrirPuerta = () => { antes?.(); ok(); }; });
}

export async function cambiarPin() {
  cerrar();
  await new Promise((ok) => teclado({
    titulo: 'PIN actual', boton: 'Seguir',
    alEnviar: async (pin, decir) => { if (await verificar(pin)) ok(true); else decir('PIN incorrecto'); },
    pie: h('button', { type: 'button', class: 'liga', onclick: () => ok(false) }, 'Cancelar'),
  })).then(async (bien) => { if (bien) await crear('PIN nuevo'); });
  abrir();
}

export function vigilar() {
  let salida = 0;
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { salida = Date.now(); return; }
    if (salida && Date.now() - salida > BLOQUEO_MS && !cerrado) { cerrar(); entrar(); }
  });
}
