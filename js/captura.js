// Captura: fotos → esquinas → vista previa → hojas → datos → guardar.
import { $, h, btn, enlace, icono, toast, dialogo, confirmar, limpiar, normalizar, hoy, fechaLegible, uuid, urlSegura } from './util.js';
import { AMBITOS, categorias, varios, leer, escribir, hayConexion } from './almacen.js';
import { llamar, ErrorRed } from './api.js';
import { opencvCargado, listoSinInternet, cargarJsPDF, detectar, recortar, prepararFoto, soltarFoto, generarPDF, esquinasValidas, ESQUINAS_BORDE } from './recorte.js';
import { etiquetasUsadas } from './indice.js';
import { compartir } from './buscar.js';
import * as cola from './cola.js';

let borrador = null; // { id, paginas: [...], datos: {...} }
let porRevisar = []; // ids de páginas que faltan de confirmar
let ultimo = null; // { id, datos } recién guardado
const ir = (r, reemplazar = false) => { if (reemplazar) location.replace(`#${r}`); else location.hash = r; };

const urls = new Map();
const url = (b) => { if (!urls.has(b)) urls.set(b, URL.createObjectURL(b)); return urls.get(b); };
function soltarUrls() { urls.forEach((u) => URL.revokeObjectURL(u)); urls.clear(); }

// El borrador se guarda en IndexedDB: Android puede cerrar la app mientras la cámara está abierta.
let escribiendo = Promise.resolve();
const guardarBorrador = () => {
  const copia = borrador && { ...borrador, paginas: borrador.paginas.map((p) => ({ ...p })), datos: { ...borrador.datos } };
  escribiendo = escribiendo.then(() => (copia ? varios.poner('borrador', copia) : varios.quitar('borrador'))).catch(() => {});
  return escribiendo;
};
export async function recuperarBorrador() {
  const b = await varios.leer('borrador');
  if (b && !borrador && !(await cola.leerPendiente(b.id))) borrador = b;
}
export const hayBorrador = () => !!borrador?.paginas.length;
export async function descartarBorrador() {
  borrador = null;
  porRevisar = [];
  soltarFoto();
  soltarUrls();
  await guardarBorrador();
}
function nuevoBorrador() {
  const ambito = leer('ultimoAmbito', AMBITOS[0]);
  borrador = { id: uuid(), paginas: [], datos: { ambito, categoria: categorias()[ambito][0], nombre: '', etiquetas: [], nota: '', fecha: hoy() } };
}

// ---------- Cámara y galería ----------
const camara = $('#camara');
const galeria = $('#galeria');
export function abrirCamara(entrada = camara) {
  // OpenCV no se carga aquí: con la cámara abierta, Android podría cerrar la app por memoria.
  entrada.value = '';
  entrada.click();
}
export const abrirGaleria = () => abrirCamara(galeria);
for (const e of [camara, galeria]) e.addEventListener('change', () => recibir([...e.files]));

async function recibir(archivos) {
  if (!archivos.length) return;
  if (!borrador) nuevoBorrador();
  const espera = toast(archivos.length > 1 ? 'Preparando fotos…' : 'Preparando foto…', { ms: 0 });
  for (const a of archivos) {
    try {
      const foto = await prepararFoto(a);
      const p = { id: uuid(), ...foto, esquinas: ESQUINAS_BORDE(), detectada: false, filtro: leer('filtro', false), giro: 0, resultado: null };
      borrador.paginas.push(p);
      porRevisar.push(p.id);
    } catch (e) { toast(e.message, { ms: 7000 }); }
  }
  espera.remove();
  await guardarBorrador();
  if (porRevisar.length) {
    if (location.hash === '#recorte') dispatchEvent(new HashChangeEvent('hashchange')); else ir('recorte');
  }
}

// ---------- Recorte ----------
export function pantallaRecorte() {
  const id = porRevisar[0];
  const pag = borrador?.paginas.find((p) => p.id === id);
  if (!pag) { ir(hayBorrador() ? 'hojas' : 'inicio', true); return h('div'); }
  const raiz = h('div', { class: 'pantalla', style: 'gap:14px' });
  const num = borrador.paginas.indexOf(pag) + 1;
  let viva = true;
  const observador = new ResizeObserver(() => acomodar());
  let acomodar = () => {};
  raiz.limpiar = () => { viva = false; observador.disconnect(); };

  const descartar = async () => {
    if (!await confirmar('¿Descartar esta foto?', 'Se quita solo esta hoja.', 'Descartar')) return;
    borrador.paginas = borrador.paginas.filter((p) => p !== pag);
    porRevisar.shift();
    await guardarBorrador();
    siguiente();
  };
  function siguiente() {
    if (porRevisar.length) { raiz.limpiar(); raiz.replaceWith(pantallaRecorte()); } else ir(hayBorrador() ? 'hojas' : 'inicio', true);
  }
  const encaje = (mesa, w, hh, margen) => {
    const k = Math.min((mesa.clientWidth - margen * 2) / w, (mesa.clientHeight - margen * 2) / hh);
    return [Math.max(1, w * k), Math.max(1, hh * k)];
  };

  function modoEsquinas() {
    const p = pag.esquinas.map((e) => [...e]);
    let tocada = pag.detectada;
    const img = h('img', { src: url(pag.original), alt: `Foto de la hoja ${num}`, draggable: 'false' });
    const NS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(NS, 'svg');
    const poli = document.createElementNS(NS, 'polygon');
    svg.append(poli);
    const nombres = ['superior izquierda', 'superior derecha', 'inferior derecha', 'inferior izquierda'];
    const puntas = p.map((_, i) => h('button', { type: 'button', class: 'punta', 'aria-label': `Esquina ${nombres[i]}`, onkeydown: (e) => teclear(e, i) }));
    const caja = h('div', { class: 'lienzo' }, img, svg, puntas);
    const lupa = h('canvas', { class: 'lupa', width: 224, height: 224, hidden: true });
    const cargaTexto = h('span', {}, '');
    const carga = h('div', { class: 'carga', hidden: true }, h('i', { class: 'gira', 'aria-hidden': 'true' }), cargaTexto);
    const mesa = h('div', { class: 'mesa' }, caja, lupa, carga);
    const texto = h('p', { class: 'suave', role: 'status' }, 'Buscando la hoja…');
    const seguir = btn('Recortar', aplicar, 'primario crece');

    function pintar() {
      const w = caja.clientWidth;
      const hh = caja.clientHeight;
      poli.setAttribute('points', p.map(([x, y]) => `${x * w},${y * hh}`).join(' '));
      puntas.forEach((b, i) => { b.style.left = `${p[i][0] * 100}%`; b.style.top = `${p[i][1] * 100}%`; });
      const bien = esquinasValidas(p);
      caja.classList.toggle('malo', !bien);
      seguir.disabled = !bien;
    }
    acomodar = () => {
      const [w, hh] = encaje(mesa, pag.w, pag.h, 26);
      caja.style.width = `${w}px`;
      caja.style.height = `${hh}px`;
      pintar();
    };
    const limitar = (v) => Math.min(1, Math.max(0, v));
    function teclear(e, i) {
      const d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
      if (!d) return;
      e.preventDefault();
      tocada = true;
      p[i] = [limitar(p[i][0] + d[0] * 0.005), limitar(p[i][1] + d[1] * 0.005)];
      pintar();
    }
    function verLupa(i) {
      const g = lupa.getContext('2d');
      const z = 224;
      const lado = Math.max(pag.w, pag.h) * 0.12;
      const cx = p[i][0] * pag.w;
      const cy = p[i][1] * pag.h;
      g.fillStyle = '#10191b';
      g.fillRect(0, 0, z, z);
      g.drawImage(img, cx - lado / 2, cy - lado / 2, lado, lado, 0, 0, z, z);
      g.strokeStyle = '#f5b81f';
      g.lineWidth = 4;
      g.beginPath(); g.moveTo(z / 2, z / 2 - 30); g.lineTo(z / 2, z / 2 + 30); g.moveTo(z / 2 - 30, z / 2); g.lineTo(z / 2 + 30, z / 2); g.stroke();
      const aLaDerecha = p[i][0] < 0.5;
      lupa.style.left = aLaDerecha ? 'auto' : '10px';
      lupa.style.right = aLaDerecha ? '10px' : 'auto';
      lupa.hidden = false;
    }
    // Se arrastra la esquina más cercana al dedo, conservando la distancia inicial para que no salte.
    let activa = -1;
    let dx = 0;
    let dy = 0;
    const rel = (e) => { const r = caja.getBoundingClientRect(); return [(e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height, r]; };
    mesa.style.touchAction = 'none';
    mesa.addEventListener('pointerdown', (e) => {
      if (activa >= 0) return;
      const [x, y, r] = rel(e);
      let mejor = 64;
      p.forEach(([a, b], i) => { const d = Math.hypot((a - x) * r.width, (b - y) * r.height); if (d < mejor) { mejor = d; activa = i; } });
      if (activa < 0) return;
      e.preventDefault();
      tocada = true;
      [dx, dy] = [p[activa][0] - x, p[activa][1] - y];
      mesa.setPointerCapture(e.pointerId);
      verLupa(activa);
    });
    mesa.addEventListener('pointermove', (e) => {
      if (activa < 0) return;
      const [x, y] = rel(e);
      p[activa] = [limitar(x + dx), limitar(y + dy)];
      pintar();
      verLupa(activa);
    });
    const soltar = () => { activa = -1; lupa.hidden = true; };
    mesa.addEventListener('pointerup', soltar);
    mesa.addEventListener('pointercancel', soltar);

    async function buscar(aFuerza = false) {
      const primera = !opencvCargado();
      cargaTexto.textContent = primera ? 'Cargando el recorte automático…' : 'Buscando la hoja…';
      texto.textContent = cargaTexto.textContent;
      carga.hidden = false;
      if (primera && !await listoSinInternet() && !carga.hidden) texto.textContent = 'La primera vez descarga unos 10 MB. Mientras, puedes ajustar las esquinas a mano.';
      // Deja que el indicador se dibuje antes del trabajo pesado.
      await new Promise((ok) => setTimeout(ok, 50));
      try {
        const q = await detectar(pag.original);
        if (!viva || !mesa.isConnected) return;
        if (tocada && !aFuerza) { texto.textContent = 'Arrastra las esquinas para ajustar.'; return; }
        (q || ESQUINAS_BORDE()).forEach((e, i) => { p[i] = e; });
        tocada = !!q;
        texto.textContent = q ? 'Hoja encontrada. Arrastra las esquinas si hace falta.' : 'No distinguí la hoja. Arrastra las esquinas hasta su orilla.';
        pintar();
      } catch {
        if (viva && mesa.isConnected) texto.textContent = 'El recorte automático no está disponible ahora. Arrastra las esquinas a mano.';
      } finally { carga.hidden = true; }
    }
    async function aplicar() {
      seguir.disabled = true;
      seguir.textContent = 'Recortando…';
      pag.esquinas = p.map((e) => [...e]);
      pag.detectada = true;
      await new Promise((ok) => setTimeout(ok, 30));
      try { await recalcular(); if (viva) modoVista(); } catch (e) { toast(e.message); seguir.textContent = 'Recortar'; pintar(); }
    }
    raiz.replaceChildren(h('h2', {}, `Hoja ${num}: ajusta las esquinas`), mesa, texto,
      h('div', { class: 'fila' }, btn('Descartar', descartar, 'peligro'), btn('Detectar', () => buscar(true)), seguir));
    observador.disconnect();
    observador.observe(mesa);
    if (tocada) texto.textContent = 'Arrastra las esquinas para ajustar.'; else buscar();
  }

  async function recalcular() {
    const { blob, w, h: hh } = await recortar(pag);
    Object.assign(pag, { resultado: blob, rw: w, rh: hh });
    await guardarBorrador();
  }

  function modoVista() {
    const img = h('img', { src: url(pag.resultado), alt: `Hoja ${num} recortada` });
    const caja = h('div', { class: 'lienzo' }, img);
    const mesa = h('div', { class: 'mesa' }, caja);
    acomodar = () => { const [w, hh] = encaje(mesa, pag.rw, pag.rh, 12); caja.style.width = `${w}px`; caja.style.height = `${hh}px`; };
    const controles = [];
    const cambiar = async (cambio) => {
      controles.forEach((c) => { c.disabled = true; });
      Object.assign(pag, cambio);
      await new Promise((ok) => setTimeout(ok, 30));
      try { await recalcular(); } catch (e) { toast(e.message); }
      if (viva) modoVista();
    };
    const filtro = (t, v) => h('button', { type: 'button', 'aria-pressed': String(pag.filtro === v), onclick: () => { if (pag.filtro !== v) { escribir('filtro', v); cambiar({ filtro: v }); } } }, t);
    const a = filtro('Color', false);
    const b = filtro('Documento', true);
    const g = btn('Girar', () => cambiar({ giro: (pag.giro + 90) % 360 }));
    const e = btn('Esquinas', modoEsquinas);
    const s = btn('Usar hoja', async () => { porRevisar.shift(); await guardarBorrador(); siguiente(); }, 'primario crece');
    controles.push(a, b, g, e, s);
    raiz.replaceChildren(h('h2', {}, `Hoja ${num}: revisa cómo quedó`), mesa,
      h('div', { class: 'segmentos', role: 'group', 'aria-label': 'Filtro' }, a, b),
      h('div', { class: 'fila' }, e, g, s));
    observador.disconnect();
    observador.observe(mesa);
  }

  if (pag.resultado) modoVista(); else modoEsquinas();
  return raiz;
}

// ---------- Hojas ----------
export function pantallaHojas() {
  if (!hayBorrador()) { ir('inicio', true); return h('div'); }
  const pend = borrador.paginas.filter((p) => !p.resultado).map((p) => p.id);
  if (pend.length) { porRevisar = pend; ir('recorte', true); return h('div'); }
  porRevisar = [];
  soltarFoto();
  cargarJsPDF().catch(() => {});
  const raiz = h('div', { class: 'pantalla' });
  const pintar = () => {
    const l = borrador.paginas;
    const mover = (i, d) => { [l[i], l[i + d]] = [l[i + d], l[i]]; guardarBorrador(); pintar(); };
    raiz.replaceChildren(
      h('ul', { class: 'hojas' }, l.map((p, i) => h('li', { class: 'hoja' },
        h('button', { type: 'button', 'aria-label': `Editar hoja ${i + 1}`, onclick: () => { porRevisar = [p.id]; ir('recorte'); } },
          h('img', { src: url(p.resultado), alt: '' }), h('span', { class: 'num' }, String(i + 1))),
        h('div', { class: 'herr' },
          h('button', { type: 'button', 'aria-label': `Mover hoja ${i + 1} antes`, disabled: i === 0, onclick: () => mover(i, -1) }, icono('izq')),
          h('button', { type: 'button', 'aria-label': `Mover hoja ${i + 1} después`, disabled: i === l.length - 1, onclick: () => mover(i, 1) }, icono('der')),
          h('button', { type: 'button', 'aria-label': `Eliminar hoja ${i + 1}`, onclick: async () => {
            if (!await confirmar(`¿Eliminar la hoja ${i + 1}?`, 'Tendrás que tomar la foto otra vez si la necesitas.', 'Eliminar')) return;
            l.splice(i, 1);
            await guardarBorrador();
            if (l.length) pintar(); else ir('inicio', true);
          } }, icono('borrar')))))),
      h('div', { class: 'fila' }, btn('Agregar otra hoja', () => abrirCamara(), 'crece'), btn('De la galería', abrirGaleria)),
      btn('Continuar', () => ir('datos'), 'primario ancho'),
      h('button', { type: 'button', class: 'liga', onclick: async () => {
        if (await confirmar('¿Descartar el documento?', 'Se borran todas sus hojas.', 'Descartar')) { await descartarBorrador(); ir('inicio', true); }
      } }, 'Descartar documento'));
  };
  pintar();
  return raiz;
}

// ---------- Datos ----------
export function pantallaDatos() {
  if (!hayBorrador() || borrador.paginas.some((p) => !p.resultado)) { ir('hojas', true); return h('div'); }
  const d = borrador.datos;
  const cambio = () => guardarBorrador();

  const ambitos = h('div', { class: 'segmentos', role: 'group', 'aria-label': 'Ámbito' });
  const categoria = h('select', { onchange: (e) => { d.categoria = e.target.value; cambio(); } });
  const pintarAmbito = () => {
    ambitos.replaceChildren(...AMBITOS.map((a) => h('button', { type: 'button', 'aria-pressed': String(a === d.ambito), onclick: () => { d.ambito = a; escribir('ultimoAmbito', a); cambio(); pintarAmbito(); } }, a)));
    const l = categorias()[d.ambito];
    if (!l.includes(d.categoria)) d.categoria = l[0];
    categoria.replaceChildren(...l.map((c) => { const o = h('option', { value: c }, c); o.selected = c === d.categoria; return o; }));
  };
  pintarAmbito();

  const nombre = h('input', { type: 'text', maxlength: 120, autocomplete: 'off', value: d.nombre, oninput: (e) => { d.nombre = e.target.value; e.target.removeAttribute('aria-invalid'); msj.textContent = ''; cambio(); } });
  const nota = h('input', { type: 'text', maxlength: 200, autocomplete: 'off', value: d.nota, oninput: (e) => { d.nota = e.target.value; cambio(); } });
  const fecha = h('input', { type: 'date', value: d.fecha, onchange: (e) => { d.fecha = e.target.value || hoy(); e.target.value = d.fecha; cambio(); } });

  const puestas = h('div', { class: 'chips' });
  const sugeridas = h('div', { class: 'chips' });
  let usadas = [];
  const tiene = (t) => d.etiquetas.some((x) => normalizar(x) === normalizar(t));
  const poner = (t) => {
    const limpia = limpiar(t.replace(/,/g, ' ')).slice(0, 40);
    if (!limpia || tiene(limpia)) return;
    d.etiquetas.push(usadas.find((u) => normalizar(u) === normalizar(limpia)) || limpia);
    cambio();
  };
  const entrada = h('input', { type: 'text', maxlength: 60, autocomplete: 'off', enterkeyhint: 'done', placeholder: 'Escribe una etiqueta',
    oninput: (e) => {
      if (e.target.value.includes(',')) { e.target.value.split(',').forEach(poner); e.target.value = ''; }
      pintarEtiquetas();
    },
    onkeydown: (e) => { if (e.key === 'Enter') { e.preventDefault(); agregar(); } },
    onblur: (e) => { if (e.target.value.trim() && !sugeridas.contains(e.relatedTarget)) agregar(); } });
  const agregar = () => { poner(entrada.value); entrada.value = ''; pintarEtiquetas(); };
  const pintarEtiquetas = () => {
    puestas.replaceChildren(...d.etiquetas.map((t, i) => h('button', { type: 'button', class: 'chip', 'aria-label': `Quitar etiqueta ${t}`, onclick: () => { d.etiquetas.splice(i, 1); cambio(); pintarEtiquetas(); } }, t, ' ×')));
    const f = normalizar(entrada.value);
    sugeridas.replaceChildren(...usadas.filter((t) => !tiene(t) && normalizar(t).includes(f)).slice(0, 8)
      .map((t) => h('button', { type: 'button', class: 'chip sugerida', onclick: () => { entrada.value = ''; poner(t); pintarEtiquetas(); } }, `+ ${t}`)));
    puestas.hidden = !d.etiquetas.length;
    sugeridas.hidden = !sugeridas.childElementCount;
  };
  etiquetasUsadas().then((l) => { usadas = l; pintarEtiquetas(); });
  pintarEtiquetas();

  const msj = h('p', { class: 'mal', role: 'alert' });
  const guardarBtn = btn('Guardar documento', guardar, 'primario ancho');
  let ocupado = false;
  const decir = (t) => { guardarBtn.textContent = t; };

  async function guardar() {
    if (ocupado) return;
    if (entrada.value.trim()) agregar();
    const datos = { ...d, etiquetas: [...d.etiquetas], nombre: limpiar(d.nombre), nota: limpiar(d.nota) };
    if (!datos.nombre) { nombre.setAttribute('aria-invalid', 'true'); msj.textContent = 'Escribe el nombre del documento.'; nombre.focus(); return; }
    ocupado = true;
    guardarBtn.disabled = true;
    try {
      decir('Revisando duplicados…');
      const dup = await revisarDuplicado(datos.nombre);
      let forzar = false;
      if (dup.existente) {
        if (!await preguntarDuplicado(dup.existente)) return;
        forzar = true;
      }
      decir('Generando PDF…');
      const pdf = await generarPDF(borrador.paginas, datos.nombre);
      await cola.encolar({ id: borrador.id, datos, pdf, hojas: borrador.paginas.length, forzar, sinVerificar: dup.omitido && !forzar });
      ultimo = { id: borrador.id, datos };
      await descartarBorrador();
      navigator.storage?.persist?.().catch(() => {});
      cola.procesar(ultimo.id);
      ir('listo', true);
    } catch (e) {
      msj.textContent = e.name === 'QuotaExceededError'
        ? 'Este dispositivo ya no tiene espacio. Libera espacio e intenta de nuevo; tus hojas siguen aquí.'
        : `No se pudo guardar: ${e.message} Tus hojas siguen aquí.`;
    } finally {
      ocupado = false;
      guardarBtn.disabled = false;
      decir('Guardar documento');
    }
  }

  return h('div', { class: 'pantalla' },
    h('fieldset', { class: 'campo' }, h('legend', {}, 'Ámbito'), ambitos),
    h('label', { class: 'campo' }, h('span', {}, 'Categoría'), categoria),
    h('label', { class: 'campo' }, h('span', {}, 'Nombre del documento'), nombre),
    h('label', { class: 'campo' }, h('span', {}, 'Fecha'), fecha),
    h('div', { class: 'campo' }, h('label', { class: 'campo' }, h('span', {}, 'Etiquetas (opcional)'), entrada), puestas, sugeridas),
    h('label', { class: 'campo' }, h('span', {}, 'Nota (opcional)'), nota),
    msj, guardarBtn,
    h('button', { type: 'button', class: 'liga', onclick: () => ir('hojas') }, `Volver a las hojas (${borrador.paginas.length})`));
}

async function revisarDuplicado(nombre) {
  const local = await cola.duplicadoLocal(nombre);
  if (local) return { existente: { ...local.datos, link: '', blob: local.pdf } };
  if (!hayConexion() || !navigator.onLine) return { omitido: true };
  try {
    const r = await llamar('duplicado', { nombre }, { espera: 20000 });
    return { existente: r.existente };
  } catch (e) {
    if (!(e instanceof ErrorRed)) toast(e.message, { ms: 7000 });
    return { omitido: true };
  }
}
async function preguntarDuplicado(x) {
  const blobUrl = x.blob ? URL.createObjectURL(x.blob) : '';
  const link = blobUrl || urlSegura(x.link);
  const r = await dialogo({
    titulo: 'Ya tienes un documento con ese nombre esta semana',
    cuerpo: [h('p', {}, h('strong', {}, x.nombre), h('br'), `${fechaLegible(x.fecha)}, ${x.ambito} / ${x.categoria}${x.blob ? ' (pendiente de subir)' : ''}`)],
    acciones: [
      ...(link ? [{ texto: 'Ver el existente', href: link }] : []),
      { texto: 'Guardar de todos modos', valor: true, clase: 'primario' },
      { texto: 'Cancelar', valor: false },
    ],
  });
  if (blobUrl) setTimeout(() => URL.revokeObjectURL(blobUrl), 60000);
  return r === true;
}

// ---------- Confirmación ----------
export function pantallaListo() {
  if (!ultimo) { ir('inicio', true); return h('div'); }
  const { id, datos } = ultimo;
  const caja = h('div', { class: 'listo', role: 'status' });
  const resumen = () => h('p', {}, h('strong', {}, datos.nombre), h('br'), `${fechaLegible(datos.fecha)}, ${datos.ambito} / ${datos.categoria}`);
  async function pintar() {
    const doc = cola.estado.urls.get(id);
    if (doc) {
      const link = urlSegura(doc.link);
      caja.replaceChildren(h('div', { class: 'sello' }, icono('ok'), 'Guardado'), resumen(),
        link && h('a', { class: 'enlace', href: link, target: '_blank', rel: 'noopener' }, link),
        h('div', { class: 'fila' }, link && enlace('Abrir PDF', link, 'primario'), link && btn('Compartir por WhatsApp', () => compartir(doc))));
      return;
    }
    const p = await cola.leerPendiente(id);
    if (!p || cola.estado.urls.get(id)) { if (cola.estado.urls.get(id)) pintar(); return; }
    if (p.estado === 'duplicado') {
      caja.replaceChildren(h('div', { class: 'sello espera' }, icono('reloj'), 'Posible duplicado'), resumen(), h('p', {}, 'Ya existe uno con ese nombre esta semana. Decide qué hacer en Inicio.'), btn('Ir a Inicio', () => ir('inicio'), 'primario'));
    } else if (cola.estado.subiendo === id) {
      caja.replaceChildren(h('div', { class: 'sello espera' }, icono('reloj'), 'Subiendo a Drive…'), resumen(), h('p', { class: 'suave' }, 'Ya está a salvo en este dispositivo.'));
    } else {
      caja.replaceChildren(h('div', { class: 'sello espera' }, icono('reloj'), 'Pendiente de subir'), resumen(),
        h('p', { class: 'suave' }, p.error || 'Quedó guardado en este dispositivo. Se subirá solo cuando haya conexión.'));
    }
  }
  const al = () => pintar();
  cola.eventos.addEventListener('cambio', al);
  cola.eventos.addEventListener('subido', al);
  pintar();
  const raiz = h('div', { class: 'pantalla' }, caja,
    btn('Nuevo documento', () => abrirCamara(), 'primario ancho'), btn('Ir a Inicio', () => ir('inicio'), 'ancho'));
  raiz.limpiar = () => { cola.eventos.removeEventListener('cambio', al); cola.eventos.removeEventListener('subido', al); };
  return raiz;
}
