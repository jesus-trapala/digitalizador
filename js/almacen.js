// Ajustes en localStorage; documentos en IndexedDB.
const CATEGORIAS = {
  Trabajo: ['Facturas', 'Traslados/CEDIS', 'Garantías', 'Administrativo', 'Recursos Humanos', 'Otros'],
  Personal: ['Recibos y pagos', 'Escuela', 'Salud', 'Identificaciones', 'Otros'],
};
export const AMBITOS = ['Trabajo', 'Personal'];

const K = 'digitalizador.';
export const leer = (k, defecto = null) => {
  try { const v = localStorage.getItem(K + k); return v === null ? defecto : JSON.parse(v); } catch { return defecto; }
};
export const escribir = (k, v) => localStorage.setItem(K + k, JSON.stringify(v));
export const borrarAjuste = (k) => localStorage.removeItem(K + k);

/** 'auto' sigue al celular; 'claro' y 'oscuro' lo fijan. */
export function aplicarTema() {
  document.documentElement.dataset.tema = leer('tema', 'auto');
}

export const conexion = () => ({ url: leer('url', ''), token: leer('token', '') });
export const hayConexion = () => { const c = conexion(); return !!(c.url && c.token); };

export function categorias() {
  const c = leer('categorias', null);
  return Object.fromEntries(AMBITOS.map((a) => [a, c?.[a]?.length ? c[a] : [...CATEGORIAS[a]]]));
}
export const guardarCategorias = (c) => escribir('categorias', c);

let base = null;
function abrir() {
  base ??= new Promise((ok, mal) => {
    const p = indexedDB.open('digitalizador', 1);
    p.onupgradeneeded = () => {
      p.result.createObjectStore('cola', { keyPath: 'id' });
      p.result.createObjectStore('varios');
    };
    p.onsuccess = () => {
      p.result.onversionchange = () => { p.result.close(); base = null; };
      p.result.onclose = () => { base = null; };
      ok(p.result);
    };
    p.onerror = () => { base = null; mal(p.error); };
  });
  return base;
}
async function tx(almacen, modo, fn) {
  const db = await abrir();
  return new Promise((ok, mal) => {
    const t = db.transaction(almacen, modo);
    const r = fn(t.objectStore(almacen));
    t.oncomplete = () => ok(r?.result);
    t.onerror = t.onabort = () => mal(t.error);
  });
}
export const cola = {
  todos: async () => (await tx('cola', 'readonly', (s) => s.getAll())).sort((a, b) => a.creado - b.creado),
  leer: (id) => tx('cola', 'readonly', (s) => s.get(id)),
  poner: (d) => tx('cola', 'readwrite', (s) => s.put(d)),
  quitar: (id) => tx('cola', 'readwrite', (s) => s.delete(id)),
};
export const varios = {
  leer: (k) => tx('varios', 'readonly', (s) => s.get(k)),
  poner: (k, v) => tx('varios', 'readwrite', (s) => s.put(v, k)),
  quitar: (k) => tx('varios', 'readwrite', (s) => s.delete(k)),
};
