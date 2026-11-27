// Pantalla de búsqueda, tarjetas y compartir.
import { h, btn, enlace, toast, dialogo, fechaLegible, urlSegura, normalizar } from './util.js';
import { AMBITOS, categorias, hayConexion } from './almacen.js';
import { llamar, ErrorRed } from './api.js';
import { leerIndice, actualizarIndice, cambiarEnIndice, etiquetasUsadas, filtrar } from './indice.js';

const PAGINA = 40;
const filtros = { texto: '', ambito: '', categoria: '', etiqueta: '', desde: '', hasta: '' };

export const ambitoEtiqueta = (a) => h('span', { class: `ambito ${a === 'Personal' ? 'personal' : ''}` }, a);

export function tarjeta(d) {
  const url = urlSegura(d.link);
  return h('li', { class: 'tarjeta' },
    h('h3', {}, d.nombre || 'Sin nombre'),
    h('div', { class: 'meta' }, ambitoEtiqueta(d.ambito), h('span', {}, d.categoria), h('span', {}, fechaLegible(d.fecha))),
    d.nota && h('p', { class: 'suave' }, d.nota),
    d.etiquetas?.length ? h('div', { class: 'chips' }, d.etiquetas.map((e) => h('span', { class: 'chip' }, e))) : null,
    h('div', { class: 'fila' },
      url && enlace('Abrir PDF', url, 'chico primario'),
      url && btn('Compartir por WhatsApp', () => compartir(d), 'chico')));
}

/**
 * Los PDF nacen privados: un link privado no le abre a nadie más.
 * Antes de compartir se pregunta si se abre el permiso de solo lectura.
 */
export async function compartir(d) {
  const abierto = !!d.compartido;
  const r = await dialogo(abierto ? {
    titulo: 'Compartir por WhatsApp',
    cuerpo: 'Este PDF ya lo puede ver cualquiera que tenga el link.',
    acciones: [
      { texto: 'Enviar link', valor: 'enviar', clase: 'primario' },
      { texto: 'Volverlo privado', valor: 'cerrar', clase: 'peligro' },
      { texto: 'Cancelar', valor: null },
    ],
  } : {
    titulo: 'Este PDF es privado',
    cuerpo: 'Si envías el link así, la otra persona no podrá abrirlo. ¿Quieres que lo vea cualquiera que tenga el link? Después puedes volverlo privado desde aquí mismo.',
    acciones: [
      { texto: 'Permitir ver y compartir', valor: 'abrir', clase: 'primario' },
      { texto: 'Enviar link privado', valor: 'enviar' },
      { texto: 'Cancelar', valor: null },
    ],
  });
  if (r === 'enviar') { enviar(d); return; }
  if (r !== 'abrir' && r !== 'cerrar') return;
  try {
    await llamar('permiso', { archivoId: d.archivoId, publico: r === 'abrir' });
  } catch (e) {
    toast(e instanceof ErrorRed ? 'Sin conexión: no se pudo cambiar el permiso.' : e.message, { ms: 7000 });
    return;
  }
  d.compartido = r === 'abrir';
  await cambiarEnIndice(d.archivoId, { compartido: d.compartido });
  if (r === 'cerrar') { toast('El PDF volvió a ser privado'); return; }
  // Segundo toque: el navegador solo deja compartir justo después de una pulsación.
  const s = await dialogo({ titulo: 'Listo para compartir', cuerpo: 'Quien tenga el link ya puede ver el PDF.', acciones: [{ texto: 'Abrir WhatsApp', valor: 'si', clase: 'primario' }, { texto: 'Cerrar', valor: null }] });
  if (s === 'si') enviar(d);
}
async function enviar(d) {
  const texto = `${d.nombre} (${d.categoria}, ${fechaLegible(d.fecha)})`;
  if (navigator.share) {
    try { await navigator.share({ title: d.nombre, text: texto, url: d.link }); return; } catch (e) { if (e.name === 'AbortError') return; }
  }
  const u = `https://wa.me/?text=${encodeURIComponent(`${texto}\n${d.link}`)}`;
  if (!window.open(u, '_blank', 'noopener')) toast('Abre WhatsApp', { ms: 10000, accion: { texto: 'Abrir', hacer: () => { location.href = u; } } });
}

export function pantallaBuscar() {
  let limite = PAGINA;
  const lista = h('ul', { class: 'lista' });
  const resumen = h('p', { class: 'suave', role: 'status' });
  const mas = btn('Ver más', () => { limite += PAGINA; pintar(); }, 'ancho');
  const opciones = (sel, todas, valores, actual) => sel.replaceChildren(h('option', { value: '' }, todas), ...valores.map((v) => { const o = h('option', { value: v }, v); o.selected = v === actual; return o; }));
  const al = (k) => (e) => { filtros[k] = e.target.value; limite = PAGINA; if (k === 'ambito') { filtros.categoria = ''; listas(); } pintar(); };

  const texto = h('input', { type: 'search', placeholder: 'Nombre, nota o etiqueta', 'aria-label': 'Buscar', value: filtros.texto, oninput: al('texto') });
  const ambito = h('select', { onchange: al('ambito') });
  const categoria = h('select', { onchange: al('categoria') });
  const etiqueta = h('select', { onchange: al('etiqueta') });
  const desde = h('input', { type: 'date', value: filtros.desde, onchange: al('desde') });
  const hasta = h('input', { type: 'date', value: filtros.hasta, onchange: al('hasta') });
  const quitar = btn('Quitar filtros', () => {
    Object.keys(filtros).forEach((k) => { filtros[k] = ''; });
    [texto, desde, hasta].forEach((x) => { x.value = ''; });
    limite = PAGINA; listas(); pintar();
  }, 'chico');
  const campo = (t, c) => h('label', { class: 'campo' }, h('span', {}, t), c);
  const activos = ['ambito', 'categoria', 'etiqueta', 'desde', 'hasta'].some((k) => filtros[k]);
  const plegado = h('details', { open: activos }, h('summary', { style: 'min-height:44px;padding:10px 0;cursor:pointer;font-weight:650' }, 'Filtros'),
    h('div', { class: 'seccion' },
      h('div', { class: 'dos' }, campo('Ámbito', ambito), campo('Categoría', categoria)),
      campo('Etiqueta', etiqueta),
      h('div', { class: 'dos' }, campo('Desde', desde), campo('Hasta', hasta)),
      h('div', {}, quitar)));

  async function listas() {
    const { documentos } = await leerIndice();
    const c = categorias();
    const unicas = new Map();
    const pon = (v) => { if (v && !unicas.has(normalizar(v))) unicas.set(normalizar(v), v); };
    AMBITOS.filter((a) => !filtros.ambito || a === filtros.ambito).forEach((a) => c[a].forEach(pon));
    documentos.filter((d) => !filtros.ambito || d.ambito === filtros.ambito).forEach((d) => pon(d.categoria));
    opciones(ambito, 'Todos', AMBITOS, filtros.ambito);
    opciones(categoria, 'Todas', [...unicas.values()], filtros.categoria);
    opciones(etiqueta, 'Todas', await etiquetasUsadas(), filtros.etiqueta);
  }
  async function pintar() {
    const { documentos, cuando } = await leerIndice();
    const r = filtrar(documentos, filtros);
    lista.replaceChildren(...r.slice(0, limite).map(tarjeta));
    if (!r.length) {
      lista.append(h('li', { class: 'vacio' }, documentos.length
        ? 'Ningún documento coincide. Prueba con otra palabra o quita filtros.'
        : 'Aquí aparecerán los documentos que guardes.'));
    }
    mas.hidden = r.length <= limite;
    const hora = cuando ? ` Actualizado ${new Date(cuando).toLocaleString('es-MX', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}` : '';
    resumen.textContent = `${r.length === 1 ? '1 documento' : `${r.length} documentos`}.${hora}`;
  }
  async function actualizar() {
    if (!hayConexion()) return;
    try { await actualizarIndice(); await listas(); await pintar(); } catch (e) {
      if (!(e instanceof ErrorRed)) toast(e.message, { ms: 7000 });
      else resumen.textContent += ' · Sin conexión: se muestra la última copia.';
    }
  }
  listas().then(pintar).then(actualizar);
  return h('div', { class: 'pantalla' }, h('div', { class: 'seccion' }, texto, plegado), resumen, lista, mas);
}
