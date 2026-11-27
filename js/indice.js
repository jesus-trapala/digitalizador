// Copia local del índice (el Sheet manda); permite buscar sin internet.
import { normalizar } from './util.js';
import { varios } from './almacen.js';
import { llamar } from './api.js';

let memoria = null; // { documentos, cuando }

export async function leerIndice() {
  memoria ??= (await varios.leer('indice')) || { documentos: [], cuando: 0 };
  return memoria;
}
async function guardar(documentos, cuando) {
  memoria = { documentos, cuando };
  await varios.poner('indice', memoria);
  return memoria;
}
export async function actualizarIndice() {
  const r = await llamar('listar', {}, { espera: 45000 });
  return guardar(r.documentos, Date.now());
}
export async function agregarAlIndice(doc) {
  const { documentos, cuando } = await leerIndice();
  await guardar([doc, ...documentos.filter((d) => d.archivoId !== doc.archivoId)], cuando);
}
export async function cambiarEnIndice(archivoId, cambios) {
  const { documentos, cuando } = await leerIndice();
  await guardar(documentos.map((d) => (d.archivoId === archivoId ? { ...d, ...cambios } : d)), cuando);
}

/** Etiquetas ya usadas, de la más frecuente a la menos. */
export async function etiquetasUsadas() {
  const cuenta = new Map();
  for (const d of (await leerIndice()).documentos) {
    for (const e of d.etiquetas || []) {
      const k = normalizar(e);
      const x = cuenta.get(k) || { texto: e, n: 0 };
      x.n++;
      cuenta.set(k, x);
    }
  }
  return [...cuenta.values()].sort((a, b) => b.n - a.n || a.texto.localeCompare(b.texto, 'es')).map((x) => x.texto);
}

export function filtrar(documentos, { texto = '', ambito = '', categoria = '', etiqueta = '', desde = '', hasta = '' }) {
  const palabras = normalizar(texto).split(' ').filter(Boolean);
  const et = normalizar(etiqueta);
  return documentos.filter((d) => {
    if (ambito && d.ambito !== ambito) return false;
    if (categoria && d.categoria !== categoria) return false;
    if (et && !(d.etiquetas || []).some((e) => normalizar(e) === et)) return false;
    if (desde && d.fecha < desde) return false;
    if (hasta && d.fecha > hasta) return false;
    if (!palabras.length) return true;
    const t = normalizar([d.nombre, d.nota, ...(d.etiquetas || [])].join(' '));
    return palabras.every((p) => t.includes(p));
  }).sort((a, b) => b.fecha.localeCompare(a.fecha) || String(b.registrado || '').localeCompare(String(a.registrado || '')));
}
