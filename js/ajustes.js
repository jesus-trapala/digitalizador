// Pantalla de Ajustes: conexión, categorías, PIN y uso sin internet.
import { h, btn, icono, toast, dialogo, confirmar, limpiar, normalizar } from './util.js';
import { AMBITOS, categorias, guardarCategorias, conexion, hayConexion, leer, escribir, aplicarTema } from './almacen.js';
import { llamar, urlValida, ErrorRed } from './api.js';
import { cambiarPin } from './pin.js';
import { descargarParaSinInternet, listoSinInternet } from './recorte.js';
import * as cola from './cola.js';

export function pantallaAjustes() {
  return h('div', { class: 'pantalla' }, seccionConexion(), seccionCategorias(), seccionSinInternet(), seccionTema(),
    h('section', { class: 'seccion' }, h('h2', {}, 'Seguridad'),
      h('p', { class: 'suave' }, 'La app se bloquea al cerrarla y después de 5 minutos en segundo plano.'),
      btn('Cambiar PIN', () => cambiarPin())));
}

function seccionConexion() {
  const caja = h('section', { class: 'seccion' });
  const mostrar = () => caja.replaceChildren(h('h2', {}, 'Conexión con Google Drive'),
    h('p', { class: 'suave' }, 'La URL y el token están guardados solo en este dispositivo.'),
    h('div', { class: 'fila' }, btn('Probar conexión', probar, 'primario'), btn('Cambiar', editar)));

  async function probar(e) {
    e.target.disabled = true;
    try { await ping(conexion()); toast('Conexión correcta'); } catch (er) { await explicar(er); }
    e.target.disabled = false;
  }
  function editar() {
    const url = h('input', { type: 'url', inputmode: 'url', autocomplete: 'off', placeholder: 'https://script.google.com/macros/s/…/exec', value: conexion().url });
    const token = h('input', { type: 'password', autocomplete: 'off', placeholder: hayConexion() ? 'Vacío = dejar el actual' : '' });
    const msj = h('p', { class: 'mal', role: 'alert' });
    const guardar = async (e) => {
      const con = { url: url.value.trim(), token: token.value.trim() || conexion().token };
      msj.textContent = '';
      if (!urlValida(con.url)) { msj.textContent = 'La URL debe empezar con https://script.google.com/macros/s/ y terminar en /exec.'; url.focus(); return; }
      if (!con.token) { msj.textContent = 'Falta el token.'; token.focus(); return; }
      e.target.disabled = true;
      try {
        await ping(con);
      } catch (er) {
        e.target.disabled = false;
        if (!(er instanceof ErrorRed)) { msj.textContent = er.message; return; }
        if (!await confirmar('No se pudo comprobar la conexión', detalleRed(), 'Guardar sin comprobar', 'primario')) return;
      }
      escribir('url', con.url);
      escribir('token', con.token);
      toast('Conexión guardada');
      mostrar();
      cola.procesar();
    };
    caja.replaceChildren(h('h2', {}, 'Conexión con Google Drive'),
      h('label', { class: 'campo' }, h('span', {}, 'URL del Apps Script'), url),
      h('label', { class: 'campo' }, h('span', {}, 'Token secreto'), token), msj,
      h('div', { class: 'fila' }, btn('Guardar conexión', guardar, 'primario'), hayConexion() && btn('Cancelar', mostrar)));
  }
  if (hayConexion()) mostrar(); else editar();
  return caja;
}
const ping = (con) => llamar('ping', {}, { con });
const detalleRed = () => (navigator.onLine
  ? 'Hay internet, pero el Apps Script no contestó. Revisa que la implementación tenga acceso para «Cualquier usuario» y que la URL sea la de la implementación actual.'
  : 'No hay internet en este momento.');
const explicar = (er) => dialogo({ titulo: 'No se pudo conectar', cuerpo: er instanceof ErrorRed ? detalleRed() : er.message, acciones: [{ texto: 'Entendido', valor: true, clase: 'primario' }] });

function seccionCategorias() {
  let ambito = AMBITOS[0];
  const caja = h('section', { class: 'seccion' });
  const guardar = (lista) => { const c = categorias(); c[ambito] = lista; guardarCategorias(c); pintar(); };

  function pintar() {
    const lista = categorias()[ambito];
    const existe = (n, i = -1) => lista.some((x, j) => j !== i && normalizar(x) === normalizar(n));
    const mover = (i, d) => { const l = [...lista]; [l[i], l[i + d]] = [l[i + d], l[i]]; guardar(l); };
    const nueva = h('input', { type: 'text', maxlength: 40, placeholder: 'Nueva categoría', 'aria-label': 'Nueva categoría' });
    const agregar = () => {
      const n = limpiar(nueva.value);
      if (!n) return;
      if (existe(n)) { toast('Esa categoría ya existe'); return; }
      guardar([...lista, n]);
    };
    nueva.addEventListener('keydown', (e) => { if (e.key === 'Enter') agregar(); });
    caja.replaceChildren(h('h2', {}, 'Categorías'),
      h('div', { class: 'segmentos', role: 'group', 'aria-label': 'Ámbito' }, AMBITOS.map((a) => h('button', { type: 'button', 'aria-pressed': String(a === ambito), onclick: () => { ambito = a; pintar(); } }, a))),
      h('ul', { class: 'lista' }, lista.map((c, i) => h('li', { class: 'cat' },
        h('input', { type: 'text', maxlength: 40, value: c, 'aria-label': `Nombre de ${c}`, onchange: (e) => {
          const n = limpiar(e.target.value);
          if (!n || existe(n, i)) { toast(n ? 'Esa categoría ya existe' : 'El nombre no puede quedar vacío'); pintar(); return; }
          guardar(lista.map((x, j) => (j === i ? n : x)));
        } }),
        h('button', { type: 'button', class: 'btn', 'aria-label': `Subir ${c}`, disabled: i === 0, onclick: () => mover(i, -1) }, icono('arriba')),
        h('button', { type: 'button', class: 'btn', 'aria-label': `Bajar ${c}`, disabled: i === lista.length - 1, onclick: () => mover(i, 1) }, icono('abajo')),
        h('button', { type: 'button', class: 'btn peligro', 'aria-label': `Quitar ${c}`, disabled: lista.length === 1, onclick: async () => {
          if (await confirmar(`¿Quitar «${c}»?`, 'Los documentos ya guardados en esta categoría no cambian.', 'Quitar')) guardar(lista.filter((_, j) => j !== i));
        } }, icono('borrar'))))),
      h('div', { class: 'agregar' }, nueva, btn('Agregar', agregar)),
      h('p', { class: 'suave' }, 'Cambiar un nombre solo aplica a documentos nuevos.'));
  }
  pintar();
  return caja;
}

function seccionTema() {
  const grupo = h('div', { class: 'segmentos', role: 'group', 'aria-label': 'Apariencia' });
  const pintar = () => grupo.replaceChildren(...[['auto', 'Automático'], ['claro', 'Claro'], ['oscuro', 'Oscuro']].map(([v, t]) => h('button', {
    type: 'button', 'aria-pressed': String(leer('tema', 'auto') === v), onclick: () => { escribir('tema', v); aplicarTema(); pintar(); },
  }, t)));
  pintar();
  return h('section', { class: 'seccion' }, h('h2', {}, 'Apariencia'), grupo);
}

function seccionSinInternet() {
  const texto = h('p', { class: 'suave' }, 'Comprobando…');
  const b = btn('Descargar ahora', async () => {
    b.disabled = true;
    b.textContent = 'Descargando…';
    try { await descargarParaSinInternet(); toast('Listo para usarse sin internet'); } catch { toast('No se pudo descargar. Revisa tu conexión.'); }
    b.disabled = false;
    b.textContent = 'Descargar ahora';
    revisar();
  });
  async function revisar() {
    const si = await listoSinInternet();
    b.hidden = si;
    texto.textContent = si
      ? 'El recorte automático ya está guardado en este dispositivo.'
      : 'El recorte automático pesa unos 10 MB y se guarda la primera vez que capturas. Puedes bajarlo desde ahora con Wi-Fi.';
  }
  revisar();
  return h('section', { class: 'seccion' }, h('h2', {}, 'Uso sin internet'), texto, h('div', {}, b));
}
