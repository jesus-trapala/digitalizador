// Detección de la hoja, corrección de perspectiva, filtro y PDF.
export const LIBS = {
  opencv: { url: 'https://cdn.jsdelivr.net/npm/@techstark/opencv-js@4.10.0-release.1/dist/opencv.js', sri: 'sha256-GbRhZ7We+++cw4NiZLC2VxEIM+Sx34QoIAS4sxQcBI0=' },
  // jsPDF 4.2.1 va dentro de la app: así el PDF se genera sin internet desde el primer día.
  jspdf: { url: 'lib/jspdf.umd.min.js', sri: 'sha256-5lUfzcMvCdaFOyxRJtGNAdlEfg2mGKQaEevu4PbCDVQ=' },
};
const LADO_FINAL = 1600;
const LADO_TRABAJO = 2400;
const CALIDAD = 0.7;

function cargarScript({ url, sri }) {
  return new Promise((ok, mal) => {
    const s = document.createElement('script');
    Object.assign(s, { src: url, integrity: sri, crossOrigin: 'anonymous', async: true });
    s.onload = ok;
    s.onerror = () => { s.remove(); mal(new Error('No se pudo descargar una parte de la app.')); };
    document.head.append(s);
  });
}

// ---------- OpenCV (solo al entrar a capturar) ----------
let cvListo = null;
let cv = null;
export const opencvCargado = () => !!cv;
export function cargarOpenCV() {
  cvListo ??= (async () => {
    await cargarScript(LIBS.opencv);
    const m = window.cv;
    const limite = new Promise((_, mal) => setTimeout(() => mal(new Error('El detector tardó demasiado.')), 45000));
    const listo = (async () => {
      if (m instanceof Promise) { cv = await m; return; }
      if (!m.Mat) await new Promise((ok) => { m.onRuntimeInitialized = () => ok(); });
      cv = m;
    })();
    await Promise.race([listo, limite]);
  })().catch((e) => { cvListo = null; throw e; });
  return cvListo;
}

let pdfListo = null;
export function cargarJsPDF() {
  pdfListo ??= (window.jspdf ? Promise.resolve() : cargarScript(LIBS.jspdf)).catch((e) => { pdfListo = null; throw e; });
  return pdfListo;
}

export async function descargarParaSinInternet() {
  const c = await caches.open('digitalizador-libs');
  const { url, sri } = LIBS.opencv;
  if (await c.match(url)) return;
  const r = await fetch(url, { mode: 'cors', credentials: 'omit', integrity: sri });
  if (!r.ok) throw new Error('descarga');
  await c.put(url, r);
}
export async function listoSinInternet() {
  try {
    const c = await caches.open('digitalizador-libs');
    return !!(await c.match(LIBS.opencv.url));
  } catch { return false; }
}

// ---------- Imágenes ----------
const lienzo = (w, h) => Object.assign(document.createElement('canvas'), { width: w, height: h });
export const aBlob = (c, calidad = CALIDAD) => new Promise((ok, mal) => c.toBlob((b) => (b ? ok(b) : mal(new Error('No se pudo procesar la imagen.'))), 'image/jpeg', calidad));

export async function aImagen(blob) {
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image();
    // Con onload y no decode(): decode() puede quedarse esperando si la app pasa a segundo plano.
    await new Promise((ok, mal) => { img.onload = ok; img.onerror = mal; img.src = url; });
    return img;
  } catch {
    throw new Error('No se pudo leer esa foto. Prueba con otra en formato JPG o PNG.');
  } finally { URL.revokeObjectURL(url); }
}
function aCanvas(img, lado) {
  const w0 = img.naturalWidth || img.width;
  const h0 = img.naturalHeight || img.height;
  const k = Math.min(1, lado / Math.max(w0, h0));
  const c = lienzo(Math.max(1, Math.round(w0 * k)), Math.max(1, Math.round(h0 * k)));
  const g = c.getContext('2d', { willReadFrequently: true });
  g.fillStyle = '#fff';
  g.fillRect(0, 0, c.width, c.height);
  g.imageSmoothingQuality = 'medium';
  g.drawImage(img, 0, 0, c.width, c.height);
  return c;
}
// La última foto queda decodificada: detectar, recortar, filtrar y girar no la vuelven a leer.
let ultima = null; // { blob, canvas }
async function lienzoDe(blob) {
  if (ultima?.blob !== blob) ultima = { blob, canvas: aCanvas(await aImagen(blob), LADO_TRABAJO) };
  return ultima.canvas;
}
export const soltarFoto = () => { ultima = null; };

/** Deja la foto del celular en un tamaño manejable (respeta la orientación EXIF). */
export async function prepararFoto(archivo) {
  const c = aCanvas(await aImagen(archivo), LADO_TRABAJO);
  const original = await aBlob(c, 0.9);
  ultima = { blob: original, canvas: c };
  return { original, w: c.width, h: c.height };
}

// ---------- Detección ----------
export const ESQUINAS_BORDE = () => [[0, 0], [1, 0], [1, 1], [0, 1]];

function ordenar(p) {
  const cx = p.reduce((s, a) => s + a[0], 0) / 4;
  const cy = p.reduce((s, a) => s + a[1], 0) / 4;
  const o = [...p].sort((a, b) => Math.atan2(a[1] - cy, a[0] - cx) - Math.atan2(b[1] - cy, b[0] - cx));
  let i = 0;
  o.forEach((a, j) => { if (a[0] + a[1] < o[i][0] + o[i][1]) i = j; });
  return [...o.slice(i), ...o.slice(0, i)];
}
export function areaPoligono(p) {
  let a = 0;
  p.forEach(([x, y], i) => { const [u, v] = p[(i + 1) % p.length]; a += x * v - u * y; });
  return Math.abs(a) / 2;
}
/** Las 4 esquinas forman una hoja posible: convexa, sin cruces y con algo de área. */
export function esquinasValidas(p) {
  let signo = 0;
  for (let i = 0; i < 4; i++) {
    const [a, b, c] = [p[i], p[(i + 1) % 4], p[(i + 2) % 4]];
    const z = (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]);
    if (Math.abs(z) < 1e-5) return false;
    if (signo && Math.sign(z) !== signo) return false;
    signo = Math.sign(z);
  }
  return areaPoligono(p) > 0.005;
}
function rectitud(p) {
  // 1 = cuatro ángulos rectos; 0 = algún ángulo plano.
  let peor = 0;
  for (let i = 0; i < 4; i++) {
    const [a, b, c] = [p[(i + 3) % 4], p[i], p[(i + 1) % 4]];
    const [ux, uy, vx, vy] = [a[0] - b[0], a[1] - b[1], c[0] - b[0], c[1] - b[1]];
    peor = Math.max(peor, Math.abs((ux * vx + uy * vy) / (Math.hypot(ux, uy) * Math.hypot(vx, vy) || 1)));
  }
  return 1 - peor;
}

/** Devuelve 4 esquinas (0..1, en orden SI, SD, ID, II) o null si no hay una hoja clara. */
export async function detectar(original) {
  await cargarOpenCV();
  const c = aCanvas(await lienzoDe(original), 640);
  const { width: W, height: H } = c;
  const basura = [];
  const nuevo = (m) => { basura.push(m); return m; };
  try {
    const src = nuevo(cv.imread(c));
    const gris = nuevo(new cv.Mat());
    cv.cvtColor(src, gris, cv.COLOR_RGBA2GRAY);
    cv.GaussianBlur(gris, gris, new cv.Size(5, 5), 0);
    const hsv = nuevo(new cv.Mat());
    const rgb = nuevo(new cv.Mat());
    cv.cvtColor(src, rgb, cv.COLOR_RGBA2RGB);
    cv.cvtColor(rgb, hsv, cv.COLOR_RGB2HSV);
    const canales = nuevo(new cv.MatVector());
    cv.split(hsv, canales);
    const sat = nuevo(canales.get(1));
    cv.GaussianBlur(sat, sat, new cv.Size(5, 5), 0);
    const k3 = nuevo(cv.Mat.ones(3, 3, cv.CV_8U));
    const k9 = nuevo(cv.Mat.ones(9, 9, cv.CV_8U));

    const borde = (m, a, b) => { const e = nuevo(new cv.Mat()); cv.Canny(m, e, a, b); cv.dilate(e, e, k3); return e; };
    const umbral = (m, tipo) => { const t = nuevo(new cv.Mat()); cv.threshold(m, t, 0, 255, tipo | cv.THRESH_OTSU); cv.morphologyEx(t, t, cv.MORPH_CLOSE, k9); cv.morphologyEx(t, t, cv.MORPH_OPEN, k9); return t; };
    const suave = borde(gris, 20, 60);
    const bordeSat = borde(sat, 40, 100);
    const mapas = [borde(gris, 60, 160), suave, bordeSat, umbral(gris, cv.THRESH_BINARY), umbral(sat, cv.THRESH_BINARY_INV)];

    // Copias en JS: leer pixel por pixel a través de OpenCV es lento en celulares.
    const bordeA = new Uint8Array(suave.data);
    const bordeB = new Uint8Array(bordeSat.data);
    const apoyo = (p) => {
      // Fracción del contorno que cae sobre un borde real de la foto.
      let si = 0;
      const n = 40;
      for (let l = 0; l < 4; l++) {
        const [a, b] = [p[l], p[(l + 1) % 4]];
        for (let i = 0; i < n; i++) {
          const x = Math.round(a[0] + ((b[0] - a[0]) * i) / n);
          const y = Math.round(a[1] + ((b[1] - a[1]) * i) / n);
          let hay = false;
          for (let dy = -2; dy <= 2 && !hay; dy++) {
            for (let dx = -2; dx <= 2 && !hay; dx++) {
              const u = x + dx;
              const v = y + dy;
              if (u >= 0 && v >= 0 && u < W && v < H && (bordeA[v * W + u] || bordeB[v * W + u])) hay = true;
            }
          }
          if (hay) si++;
        }
      }
      return si / (4 * n);
    };
    const enEsquina = ([x, y]) => (x < W * 0.02 || x > W * 0.98) && (y < H * 0.02 || y > H * 0.98);

    let mejor = null;
    for (const mapa of mapas) {
      const contornos = nuevo(new cv.MatVector());
      const jer = nuevo(new cv.Mat());
      cv.findContours(mapa, contornos, jer, cv.RETR_LIST, cv.CHAIN_APPROX_SIMPLE);
      for (let i = 0; i < contornos.size(); i++) {
        const ct = contornos.get(i);
        const casco = new cv.Mat();
        const ap = new cv.Mat();
        try {
          if (ct.rows < 4) continue;
          cv.convexHull(ct, casco);
          const areaCasco = cv.contourArea(casco);
          if (areaCasco < W * H * 0.1) continue;
          const per = cv.arcLength(casco, true);
          for (const e of [0.015, 0.025, 0.04, 0.06]) {
            cv.approxPolyDP(casco, ap, e * per, true);
            if (ap.rows <= 4) break;
          }
          if (ap.rows !== 4) continue;
          const p = ordenar([0, 1, 2, 3].map((j) => [ap.data32S[j * 2], ap.data32S[j * 2 + 1]]));
          const area = areaPoligono(p);
          const r = rectitud(p);
          if (area < W * H * 0.1 || areaCasco / area < 0.85 || r < 0.35) continue;
          if (p.filter(enEsquina).length >= 3) continue;
          const s = apoyo(p);
          if (s < 0.55) continue;
          const puntos = (area / (W * H)) * s * s * r;
          if (!mejor || puntos > mejor.puntos) mejor = { puntos, p };
        } finally { ct.delete(); casco.delete(); ap.delete(); }
      }
    }
    if (!mejor) return null;
    // Un pelo hacia adentro, para que no asome la mesa en las orillas.
    const cx = mejor.p.reduce((s, a) => s + a[0], 0) / 4;
    const cy = mejor.p.reduce((s, a) => s + a[1], 0) / 4;
    return mejor.p.map(([x, y]) => [(x + (cx - x) * 0.008) / (W - 1), (y + (cy - y) * 0.008) / (H - 1)]);
  } finally { basura.forEach((m) => m.delete()); }
}

// ---------- Perspectiva ----------
function medidas(p) {
  const d = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  const w = Math.max(d(p[0], p[1]), d(p[3], p[2]));
  const h = Math.max(d(p[0], p[3]), d(p[1], p[2]));
  const k = Math.min(1, LADO_FINAL / Math.max(w, h));
  return [Math.max(8, Math.round(w * k)), Math.max(8, Math.round(h * k))];
}

function enderezarConCV(src, p, w, h) {
  const a = cv.imread(src);
  const b = new cv.Mat();
  const de = cv.matFromArray(4, 1, cv.CV_32FC2, p.flat());
  const hacia = cv.matFromArray(4, 1, cv.CV_32FC2, [0, 0, w, 0, w, h, 0, h]);
  const M = cv.getPerspectiveTransform(de, hacia);
  try {
    cv.warpPerspective(a, b, M, new cv.Size(w, h), cv.INTER_LINEAR, cv.BORDER_REPLICATE);
    const sal = lienzo(w, h);
    sal.getContext('2d', { willReadFrequently: true });
    cv.imshow(sal, b);
    return sal;
  } finally { [a, b, de, hacia, M].forEach((m) => m.delete()); }
}

/** Respaldo en JavaScript puro por si OpenCV no ha cargado (p. ej. primera vez sin internet). */
function enderezarSinCV(src, p, w, h) {
  // Homografía del cuadrado unitario a las cuatro esquinas.
  const [[x0, y0], [x1, y1], [x2, y2], [x3, y3]] = p;
  const [dx1, dx2, sx] = [x1 - x2, x3 - x2, x0 - x1 + x2 - x3];
  const [dy1, dy2, sy] = [y1 - y2, y3 - y2, y0 - y1 + y2 - y3];
  const det = dx1 * dy2 - dx2 * dy1;
  const g = (sx * dy2 - dx2 * sy) / det;
  const q = (dx1 * sy - sx * dy1) / det;
  const [a, b, c] = [x1 - x0 + g * x1, x3 - x0 + q * x3, x0];
  const [d, e, f] = [y1 - y0 + g * y1, y3 - y0 + q * y3, y0];
  const W = src.width;
  const H = src.height;
  const E = src.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, W, H).data;
  const sal = lienzo(w, h);
  const ctx = sal.getContext('2d', { willReadFrequently: true });
  const im = ctx.createImageData(w, h);
  const S = im.data;
  for (let j = 0, o = 0; j < h; j++) {
    const v = (j + 0.5) / h;
    for (let i = 0; i < w; i++, o += 4) {
      const u = (i + 0.5) / w;
      const z = g * u + q * v + 1;
      const x = Math.min(W - 1.001, Math.max(0, (a * u + b * v + c) / z - 0.5));
      const y = Math.min(H - 1.001, Math.max(0, (d * u + e * v + f) / z - 0.5));
      const xi = x | 0;
      const yi = y | 0;
      const fx = x - xi;
      const fy = y - yi;
      const n = (yi * W + xi) * 4;
      for (let k = 0; k < 3; k++) {
        S[o + k] = (E[n + k] * (1 - fx) + E[n + 4 + k] * fx) * (1 - fy) + (E[n + W * 4 + k] * (1 - fx) + E[n + W * 4 + 4 + k] * fx) * fy;
      }
      S[o + 3] = 255;
    }
  }
  ctx.putImageData(im, 0, 0);
  return sal;
}

// ---------- Filtro "Documento" ----------
/** Grano de la foto (desviación estándar), con el método de Immerkær sobre una muestra. */
function estimarGrano(G, W, H) {
  let s = 0;
  let n = 0;
  for (let y = 1; y < H - 1; y += 3) {
    for (let x = 1, o = y * W + 1; x < W - 1; x += 3, o += 3) {
      const v = G[o - W - 1] - 2 * G[o - W] + G[o - W + 1] - 2 * G[o - 1] + 4 * G[o] - 2 * G[o + 1] + G[o + W - 1] - 2 * G[o + W] + G[o + W + 1];
      s += v < 0 ? -v : v;
      n++;
    }
  }
  return n ? (s / n) * Math.sqrt(Math.PI / 2) / 6 : 0;
}
/** Suavizado 1-2-1 en ambos sentidos; `paso` = separación, para grano más grueso. */
function suavizar(G, W, H, paso) {
  const A = new Uint8ClampedArray(G.length);
  for (let y = 0; y < H; y++) {
    const f = y * W;
    for (let x = 0; x < W; x++) A[f + x] = (G[f + Math.max(0, x - paso)] + 2 * G[f + x] + G[f + Math.min(W - 1, x + paso)] + 2) >> 2;
  }
  for (let y = 0; y < H; y++) {
    const f = y * W;
    const a = Math.max(0, y - paso) * W;
    const b = Math.min(H - 1, y + paso) * W;
    for (let x = 0; x < W; x++) G[f + x] = (A[a + x] + 2 * A[f + x] + A[b + x] + 2) >> 2;
  }
}

/** Blanco y negro: estima la iluminación del papel por zonas, quita sombras y sube el contraste. */
export function filtroDocumento(c) {
  const ctx = c.getContext('2d', { willReadFrequently: true });
  const im = ctx.getImageData(0, 0, c.width, c.height);
  const { data: D, width: W, height: H } = im;
  const G = new Uint8ClampedArray(W * H);
  for (let i = 0, j = 0; j < G.length; i += 4, j++) G[j] = (D[i] * 299 + D[i + 1] * 587 + D[i + 2] * 114) / 1000;

  // Con poca luz, subir el contraste también sube el grano: se suaviza en proporción.
  let papel = 0;
  {
    const h = new Uint32Array(256);
    let n = 0;
    for (let i = 0; i < G.length; i += 7) { h[G[i]]++; n++; }
    let meta = n * 0.4; // la mediana alta: casi siempre papel
    papel = 255;
    while (papel > 0 && (meta -= h[papel]) > 0) papel--;
  }
  const grano = estimarGrano(G, W, H) / Math.max(16, papel);
  if (grano > 0.05) suavizar(G, W, H, 1);
  if (grano > 0.1) suavizar(G, W, H, 1);
  if (grano > 0.16) suavizar(G, W, H, 2);
  const queda = estimarGrano(G, W, H) / Math.max(16, papel);
  const blanco = grano > 0.05 ? 222 - Math.min(28, 60 * grano + 150 * queda) : 222;
  const negro = 70 + (222 - blanco); // el suavizado aclara la tinta: se compensa

  const T = Math.max(24, Math.round(Math.max(W, H) / 40));
  const cw = Math.ceil(W / T);
  const ch = Math.ceil(H / T);
  let F = new Float32Array(cw * ch);
  const hist = new Uint32Array(256);
  for (let y = 0; y < ch; y++) {
    for (let x = 0; x < cw; x++) {
      hist.fill(0);
      let n = 0;
      for (let v = y * T; v < Math.min(H, (y + 1) * T); v++) for (let u = x * T; u < Math.min(W, (x + 1) * T); u++) { hist[G[v * W + u]]++; n++; }
      let meta = n * 0.15; // percentil 85: el papel, no la tinta
      let k = 255;
      while (k > 0 && (meta -= hist[k]) > 0) k--;
      F[y * cw + x] = k;
    }
  }
  // Las zonas oscuras grandes (logos, fotos) toman la luz de sus vecinas; luego se suaviza.
  const vecinos = (A, fn) => {
    const B = new Float32Array(A.length);
    for (let y = 0; y < ch; y++) {
      for (let x = 0; x < cw; x++) {
        const l = [];
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const u = x + dx; const v = y + dy; if (u >= 0 && v >= 0 && u < cw && v < ch) l.push(A[v * cw + u]); }
        B[y * cw + x] = fn(l, A[y * cw + x]);
      }
    }
    return B;
  };
  const media = (l) => l.reduce((s, a) => s + a, 0) / l.length;
  F = vecinos(F, (l, a) => Math.max(a, media(l)));
  F = vecinos(F, (l, a) => Math.max(a, media(l)));
  F = vecinos(F, media);

  const tabla = new Uint8ClampedArray(256);
  for (let i = 0; i < 256; i++) { const t = Math.min(1, Math.max(0, (i - negro) / (blanco - negro))); tabla[i] = 255 * t * t * (3 - 2 * t); }
  const X0 = new Uint16Array(W);
  const TX = new Float32Array(W);
  for (let x = 0; x < W; x++) {
    const fx = Math.min(cw - 1, Math.max(0, (x + 0.5) / T - 0.5));
    X0[x] = fx | 0;
    TX[x] = fx - X0[x];
  }
  const fila = new Float32Array(cw + 1);
  for (let y = 0, o = 0; y < H; y++) {
    const fy = Math.min(ch - 1, Math.max(0, (y + 0.5) / T - 0.5));
    const y0 = fy | 0;
    const y1 = Math.min(ch - 1, y0 + 1);
    const ty = fy - y0;
    for (let i = 0; i < cw; i++) fila[i] = F[y0 * cw + i] * (1 - ty) + F[y1 * cw + i] * ty;
    fila[cw] = fila[cw - 1];
    for (let x = 0; x < W; x++, o++) {
      const x0 = X0[x];
      const luz = fila[x0] + (fila[x0 + 1] - fila[x0]) * TX[x];
      const s = tabla[Math.min(255, (G[o] * 255) / Math.max(16, luz)) | 0];
      D[o * 4] = D[o * 4 + 1] = D[o * 4 + 2] = s;
    }
  }
  ctx.putImageData(im, 0, 0);
  return c;
}

function girar(c, grados) {
  if (!grados) return c;
  const s = grados % 180 ? lienzo(c.height, c.width) : lienzo(c.width, c.height);
  const g = s.getContext('2d', { willReadFrequently: true });
  g.translate(s.width / 2, s.height / 2);
  g.rotate((grados * Math.PI) / 180);
  g.drawImage(c, -c.width / 2, -c.height / 2);
  return s;
}

/** Foto + esquinas + opciones → JPEG final (máx. 1600 px, calidad 0.7). */
export async function recortar({ original, esquinas, filtro, giro }) {
  const src = await lienzoDe(original);
  const p = esquinas.map(([x, y]) => [x * src.width, y * src.height]);
  const [w, h] = medidas(p);
  let c;
  try { c = cv ? enderezarConCV(src, p, w, h) : enderezarSinCV(src, p, w, h); } catch { c = enderezarSinCV(src, p, w, h); }
  if (filtro) c = filtroDocumento(c);
  c = girar(c, giro);
  return { blob: await aBlob(c), w: c.width, h: c.height };
}

// ---------- PDF ----------
/** Una hoja por página; el lado largo mide lo que una hoja carta (279 mm). */
export async function generarPDF(hojas, titulo) {
  await cargarJsPDF();
  let doc = null;
  for (const { resultado } of hojas) {
    const img = await aImagen(resultado);
    const k = 279.4 / Math.max(img.naturalWidth, img.naturalHeight);
    const w = img.naturalWidth * k;
    const h = img.naturalHeight * k;
    const orientacion = w > h ? 'landscape' : 'portrait';
    if (doc) doc.addPage([w, h], orientacion);
    else doc = new window.jspdf.jsPDF({ unit: 'mm', format: [w, h], orientation: orientacion, compress: true });
    doc.addImage(new Uint8Array(await resultado.arrayBuffer()), 'JPEG', 0, 0, w, h, undefined, 'NONE');
  }
  doc.setProperties({ title: titulo, creator: 'Digitalizador' });
  return doc.output('blob');
}
