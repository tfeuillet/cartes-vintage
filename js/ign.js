// Accès direct, depuis le navigateur, aux services de la Géoplateforme IGN
// (data.geopf.fr, sans clé). Repris de R/ign.R du package fondcarto.
import { versWGS84, crsActuel } from './geo.js';

export const URL_WFS = 'https://data.geopf.fr/wfs/ows';
export const URL_WMSR = 'https://data.geopf.fr/wms-r';

// Téléchargement avec délais croissants : une requête WFS isolée peut
// « s'endormir » côté IGN ; mieux vaut l'abandonner et la relancer.
export async function telecharger(url, { delais = [45000, 90000, 180000], type = 'json', signal } = {}) {
  let derniere;
  for (let i = 0; i < delais.length; i++) {
    const ctrl = new AbortController();
    const minuterie = setTimeout(() => ctrl.abort(), delais[i]);
    const stop = () => ctrl.abort();
    signal?.addEventListener('abort', stop);
    try {
      const r = await fetch(url, { signal: ctrl.signal });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return type === 'json' ? await r.text() : await r.arrayBuffer();
    } catch (e) {
      derniere = e;
      if (signal?.aborted) throw new Error('Annulé');
      if (i < delais.length - 1) await new Promise(ok => setTimeout(ok, 1500 * (i + 1)));
    } finally {
      clearTimeout(minuterie);
      signal?.removeEventListener('abort', stop);
    }
  }
  throw new Error(`Le serveur IGN ne répond pas (${derniere?.message || derniere}).`);
}

const bboxCql = b => `BBOX(geometrie,${b.xmin.toFixed(0)},${b.ymin.toFixed(0)},${b.xmax.toFixed(0)},${b.ymax.toFixed(0)},'EPSG:${crsActuel()}')`;

// Une couche WFS (GeoJSON, en Lambert-93), paginée par 5000 objets.
export async function wfs(couche, { bbox, cql, props, tri, page = 5000, max = Infinity, signal, log } = {}) {
  const filtre = [cql, bbox && bboxCql(bbox)].filter(Boolean).join(' AND ');
  const objets = [];
  for (let debut = 0; ; debut += page) {
    let u = `${URL_WFS}?SERVICE=WFS&VERSION=2.0.0&REQUEST=GetFeature&TYPENAMES=${couche}` +
      `&OUTPUTFORMAT=application/json&SRSNAME=EPSG:${crsActuel()}&COUNT=${page}&STARTINDEX=${debut}`;
    if (page > max) u = u.replace(`COUNT=${page}`, `COUNT=${max}`);
    if (filtre) u += '&CQL_FILTER=' + encodeURIComponent(filtre);
    if (props) u += '&PROPERTYNAME=' + props.join(',');
    if (tri) u += '&SORTBY=' + encodeURIComponent(tri);
    const txt = await telecharger(u, { signal });
    if (!/^\s*\{/.test(txt)) throw new Error(`Requête refusée par l'IGN (${couche}) : ${txt.slice(0, 200)}`);
    const fc = JSON.parse(txt);
    objets.push(...fc.features);
    log?.(`${couche.split(':')[1]} : ${objets.length} objets`);
    if (fc.features.length < page || objets.length >= max) break;
  }
  return objets;
}

// Essaie plusieurs variantes de requêtes (filtres serveur refusés, etc.)
export async function wfsPremier(variantes, opts) {
  let err;
  for (const v of variantes) {
    try { return await wfs(v.couche, { ...opts, ...v }); } catch (e) { err = e; if (opts?.signal?.aborted) throw e; }
  }
  throw err;
}

// --- MNT ------------------------------------------------------------------
// RGE ALTI via le WMS-R : altitudes brutes en float 32 bits (format BIL).
// Renvoie { w, h, v: Float32Array (lignes du nord au sud), bbox }.
export async function mntIGN(bbox, w, h, { signal, log } = {}) {
  const max = 2000;   // dalles de 2000 px au plus (limite du serveur : 5010)
  const v = new Float32Array(w * h).fill(NaN);
  const nx = Math.ceil(w / max), ny = Math.ceil(h / max);
  const rx = (bbox.xmax - bbox.xmin) / w, ry = (bbox.ymax - bbox.ymin) / h;
  let k = 0;
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const c0 = i * max, c1 = Math.min(w, c0 + max), l0 = j * max, l1 = Math.min(h, l0 + max);
    const dw = c1 - c0, dh = l1 - l0;
    const bb = [bbox.xmin + c0 * rx, bbox.ymax - l1 * ry, bbox.xmin + c1 * rx, bbox.ymax - l0 * ry];
    const u = `${URL_WMSR}?SERVICE=WMS&VERSION=1.3.0&REQUEST=GetMap` +
      `&LAYERS=ELEVATION.ELEVATIONGRIDCOVERAGE.HIGHRES&STYLES=normal` +
      `&FORMAT=image/x-bil;bits=32&CRS=EPSG:${crsActuel()}&BBOX=${bb.map(x => x.toFixed(1)).join(',')}` +
      `&WIDTH=${dw}&HEIGHT=${dh}`;
    log?.(`relief IGN : dalle ${++k}/${nx * ny}`);
    const buf = await telecharger(u, { type: 'bin', signal, delais: [60000, 120000] });
    if (buf.byteLength !== 4 * dw * dh) throw new Error('Réponse inattendue du WMS IGN (relief)');
    const dv = new DataView(buf);
    // ordre des octets : petit-boutiste d'habitude ; on vérifie
    let le = true;
    const test = Math.abs(dv.getFloat32(4 * Math.floor(dw * dh / 2), true));
    if (!(test < 1e5)) le = false;
    for (let y = 0; y < dh; y++) for (let x = 0; x < dw; x++) {
      const a = dv.getFloat32(4 * (y * dw + x), le);
      v[(l0 + y) * w + c0 + x] = a < -100 ? NaN : a;      // mer, sans donnée
    }
  }
  return { w, h, v, bbox };
}

// Repli : dalles « terrarium » (AWS Open Data, mondial, ~30 m en France)
// reprojetées en Lambert-93. Sert si le WMS-R ne répond pas.
export async function mntTerrarium(bbox, w, h, { signal, log } = {}) {
  const coins = [[bbox.xmin, bbox.ymin], [bbox.xmax, bbox.ymin], [bbox.xmin, bbox.ymax], [bbox.xmax, bbox.ymax]]
    .map(([x, y]) => versWGS84(x, y));
  const lons = coins.map(c => c[0]), lats = coins.map(c => c[1]);
  const resM = (bbox.xmax - bbox.xmin) / w;
  const latm = (Math.min(...lats) + Math.max(...lats)) / 2;
  let z = Math.round(Math.log2(156543 * Math.cos(latm * Math.PI / 180) / resM));
  z = Math.max(5, Math.min(13, z));
  // zoom réduit si l'emprise demande trop de dalles
  let n, tx, ty, x0, x1, y0, y1, nt;
  for (; ; z--) {
    n = 2 ** z;
    tx = lon => (lon + 180) / 360 * n;
    ty = lat => { const r = lat * Math.PI / 180; return (1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2 * n; };
    x0 = Math.floor(tx(Math.min(...lons))); x1 = Math.floor(tx(Math.max(...lons)));
    y0 = Math.floor(ty(Math.max(...lats))); y1 = Math.floor(ty(Math.min(...lats)));
    nt = (x1 - x0 + 1) * (y1 - y0 + 1);
    if (nt <= 150 || z <= 5) break;
  }
  const TW = (x1 - x0 + 1) * 256, TH = (y1 - y0 + 1) * 256;
  const elev = new Float32Array(TW * TH);
  let k = 0;
  await Promise.all([...Array(nt).keys()].map(async idx => {
    const i = x0 + idx % (x1 - x0 + 1), j = y0 + Math.floor(idx / (x1 - x0 + 1));
    const r = await fetch(`https://elevation-tiles-prod.s3.amazonaws.com/terrarium/${z}/${i}/${j}.png`, { signal });
    const bm = await createImageBitmap(await r.blob());
    const cv = new OffscreenCanvas(256, 256); const cx = cv.getContext('2d');
    cx.drawImage(bm, 0, 0);
    const d = cx.getImageData(0, 0, 256, 256).data;
    const ox = (i - x0) * 256, oy = (j - y0) * 256;
    for (let p = 0; p < 65536; p++)
      elev[(oy + (p >> 8)) * TW + ox + (p & 255)] = d[4 * p] * 256 + d[4 * p + 1] + d[4 * p + 2] / 256 - 32768;
    log?.(`relief de secours : dalle ${++k}/${nt}`);
  }));
  const v = new Float32Array(w * h);
  const rx = (bbox.xmax - bbox.xmin) / w, ry = (bbox.ymax - bbox.ymin) / h;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const [lon, lat] = versWGS84(bbox.xmin + (x + 0.5) * rx, bbox.ymax - (y + 0.5) * ry);
    const px = (tx(lon) - x0) * 256 - 0.5, py = (ty(lat) - y0) * 256 - 0.5;
    const ix = Math.max(0, Math.min(TW - 2, Math.floor(px))), iy = Math.max(0, Math.min(TH - 2, Math.floor(py)));
    const fx = px - ix, fy = py - iy;
    const a = elev[iy * TW + ix], b = elev[iy * TW + ix + 1], c = elev[(iy + 1) * TW + ix], d = elev[(iy + 1) * TW + ix + 1];
    const e = a * (1 - fx) * (1 - fy) + b * fx * (1 - fy) + c * (1 - fx) * fy + d * fx * fy;
    v[y * w + x] = e <= 0 ? NaN : e;   // terrarium : la mer vaut 0 ou moins
  }
  return { w, h, v, bbox, secours: true };
}
