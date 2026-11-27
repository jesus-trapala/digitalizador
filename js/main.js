// Arranque, navegación e Inicio.
import { $, h, btn, enlace, toast, confirmar, fechaLegible, urlSegura } from './util.js';
import { hayConexion, aplicarTema } from './almacen.js';
import { iniciarPin, vigilar as vigilarPin } from './pin.js';
import * as cola from './cola.js';
import { leerIndice, filtrar } from './indice.js';
import { pantallaBuscar, tarjeta, ambitoEtiqueta } from './buscar.js';
import { pantallaAjustes } from './ajustes.js';
import * as cap from './captura.js';

const RUTAS = {
  inicio: ['Digitalizador', pantallaInicio],
  buscar: ['Buscar', pantallaBuscar],
  ajustes: ['Ajustes', pantallaAjustes],
  recorte: ['Nuevo documento', cap.pantallaRecorte, true],
  hojas: ['Hojas', cap.pantallaHojas, true],
  datos: ['Datos del documento', cap.pantallaDatos, true],
  listo: ['Documento', cap.pantallaListo],
};
const vista = $('#vista');

function navegar() {
  const clave = location.hash.slice(1);
  const ruta = RUTAS[clave] ? clave : 'inicio';
  const [titulo, pantalla, enfoque] = RUTAS[ruta];
  vista.firstElementChild?.limpiar?.();
  $('#titulo').textContent = titulo;
  document.body.classList.toggle('enfoque', !!enfoque);
  document.querySelectorAll('#menu a').forEach((a) => { if (a.hash === `#${ruta}`) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current'); });
  vista.replaceChildren(pantalla());
  scrollTo(0, 0);
  vista.focus({ preventScroll: true });
}

// ---------- Indicador ----------
const indicador = $('#estado');
indicador.addEventListener('click', () => {
  if (cola.estado.total) { location.hash = 'inicio'; cola.procesar(); }
});
function pintarIndicador() {
  const { total, subiendo } = cola.estado;
  const sinRed = !navigator.onLine;
  indicador.hidden = !total && !sinRed;
  indicador.classList.toggle('alerta', total > 0);
  const n = total === 1 ? '1 pendiente' : `${total} pendientes`;
  if (!total) indicador.textContent = 'Sin internet';
  else if (subiendo) indicador.textContent = `Subiendo, ${n}`;
  else indicador.textContent = sinRed ? `Sin internet, ${n}` : n;
}
cola.eventos.addEventListener('cambio', pintarIndicador);

// ---------- Inicio ----------
function pantallaInicio() {
  const aviso = h('div', { class: 'seccion' });
  const pend = h('section', { class: 'seccion' });
  const rec = h('section', { class: 'seccion' });
  const blobs = [];
  const soltar = () => blobs.splice(0).forEach((u) => URL.revokeObjectURL(u));

  async function pintarAvisos() {
    const l = [];
    if (!hayConexion()) l.push(h('div', { class: 'aviso alerta' }, 'Conecta la app con tu Google Drive para que los documentos se suban.', btn('Conectar', () => { location.hash = 'ajustes'; }, 'chico')));
    else if (cola.estado.problema) l.push(h('div', { class: 'aviso mal' }, cola.estado.problema, btn('Ver Ajustes', () => { location.hash = 'ajustes'; }, 'chico')));
    if (cap.hayBorrador()) {
      l.push(h('div', { class: 'aviso' }, 'Tienes un documento sin terminar.', h('div', { class: 'fila' },
        btn('Continuar', () => { location.hash = 'hojas'; }, 'chico primario'),
        btn('Descartar', async () => { if (await confirmar('¿Descartar el documento?', 'Se borran todas sus hojas.', 'Descartar')) { await cap.descartarBorrador(); pintarAvisos(); } }, 'chico'))));
    }
    aviso.replaceChildren(...l);
    aviso.hidden = !l.length;
  }
  async function pintarPendientes() {
    const l = await cola.pendientes();
    soltar();
    pend.hidden = !l.length;
    if (!l.length) { pend.replaceChildren(); return; }
    pend.replaceChildren(h('h2', {}, l.length === 1 ? '1 documento pendiente' : `${l.length} documentos pendientes`),
      h('ul', { class: 'lista' }, l.map((d) => { const u = URL.createObjectURL(d.pdf); blobs.push(u); return tarjetaPendiente(d, u); })),
      ...(l.some((d) => d.estado !== 'duplicado') ? [btn('Subir ahora', () => {
        if (!hayConexion()) { location.hash = 'ajustes'; return; }
        if (!navigator.onLine) { toast('Sin internet. Se subirán solos al reconectar.'); return; }
        cola.procesar();
      })] : []));
  }
  async function pintarRecientes() {
    const { documentos } = await leerIndice();
    const l = filtrar(documentos, {}).sort((a, b) => String(b.registrado || '').localeCompare(String(a.registrado || ''))).slice(0, 3);
    rec.hidden = !l.length;
    rec.replaceChildren(h('h2', {}, 'Guardados recientemente'), h('ul', { class: 'lista' }, l.map(tarjeta)));
  }
  const todo = () => { pintarAvisos(); pintarPendientes(); pintarRecientes(); };
  cola.eventos.addEventListener('cambio', todo);
  todo();

  const raiz = h('div', { class: 'pantalla' }, aviso,
    h('button', { type: 'button', class: 'nuevo', onclick: nuevo }, h('strong', {}, 'Nuevo documento'), h('span', {}, 'Abrir la cámara')),
    btn('Elegir fotos de la galería', cap.abrirGaleria, 'ancho'), pend, rec);
  raiz.limpiar = () => { cola.eventos.removeEventListener('cambio', todo); setTimeout(soltar, 60000); };
  return raiz;

  async function nuevo() {
    if (cap.hayBorrador()) {
      if (!await confirmar('Tienes un documento sin terminar', 'Si empiezas otro, se borran las hojas del anterior.', 'Empezar otro')) return;
      await cap.descartarBorrador();
      pintarAvisos();
    }
    cap.abrirCamara();
  }
}

function tarjetaPendiente(d, pdf) {
  const { datos } = d;
  const subiendo = cola.estado.subiendo === d.id;
  const dup = d.estado === 'duplicado';
  const existente = urlSegura(d.existente?.link);
  let texto = 'Pendiente de subir';
  if (subiendo) texto = 'Subiendo…';
  else if (dup) texto = `Ya tienes un documento con ese nombre esta semana: ${fechaLegible(d.existente?.fecha)}, ${d.existente?.categoria}.`;
  else if (d.error) texto = `Pendiente de subir. ${d.error}`;
  const eliminar = async () => {
    if (await confirmar(dup ? '¿Cancelar este documento?' : '¿Eliminar este pendiente?', `«${datos.nombre}» todavía no está en Drive. Se borrará de este dispositivo y no se puede recuperar.`, 'Eliminar')) cola.quitar(d.id);
  };
  return h('li', { class: 'tarjeta' }, h('h3', {}, datos.nombre),
    h('div', { class: 'meta' }, ambitoEtiqueta(datos.ambito), h('span', {}, datos.categoria), h('span', {}, fechaLegible(datos.fecha)), h('span', {}, d.hojas === 1 ? '1 hoja' : `${d.hojas} hojas`)),
    h('p', { class: d.error || dup ? 'mal' : 'suave' }, texto),
    d.sinVerificar && !dup && h('p', { class: 'suave' }, 'La revisión de duplicados se hará al subir.'),
    h('div', { class: 'fila' },
      dup && existente && enlace('Ver el existente', existente, 'chico'),
      dup && btn('Guardar de todos modos', () => cola.forzar(d.id), 'chico primario'),
      enlace('Ver PDF', pdf, 'chico'),
      btn(dup ? 'Cancelar' : 'Eliminar', eliminar, 'chico peligro', { disabled: subiendo })));
}

// ---------- Arranque ----------
async function registrarSW() {
  const local = ['localhost', '127.0.0.1'].includes(location.hostname);
  if (!('serviceWorker' in navigator) || (local && !location.search.includes('sw'))) return;
  const reg = await navigator.serviceWorker.register('sw.js');
  let recargar = false;
  const ofrecer = (w) => toast('Hay una versión nueva', { ms: 0, accion: { texto: 'Actualizar', hacer: () => { recargar = true; w.postMessage('activar'); } } });
  if (reg.waiting && navigator.serviceWorker.controller) ofrecer(reg.waiting);
  reg.addEventListener('updatefound', () => {
    const w = reg.installing;
    w?.addEventListener('statechange', () => { if (w.state === 'installed' && navigator.serviceWorker.controller) ofrecer(w); });
  });
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (recargar) location.reload(); });
}

async function arrancar() {
  aplicarTema();
  registrarSW().catch(() => {});
  cola.vigilar(); // la cola sube aunque la pantalla siga bloqueada
  await Promise.all([iniciarPin(), cap.recuperarBorrador().catch(() => {})]);
  vigilarPin();
  $('#app').hidden = false;
  addEventListener('hashchange', navegar);
  navegar();
  pintarIndicador();
}
arrancar();
