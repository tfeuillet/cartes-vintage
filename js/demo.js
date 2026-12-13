// Démonstration sans les services IGN : relief réel (dalles terrarium) et
// couches fictives. Sert aux tests hors ligne (?demo ou ?demo=cote).
import { versProj, choisirCrs, alea, aire } from './geo.js';
import { mntTerrarium } from './ign.js';

const LIEUX = {
  chartreuse: { lon: 5.80, lat: 45.36, rx: 14000, ry: 19000, titre: 'Massif de la Chartreuse (démonstration)' },
  caen: { lon: -0.37, lat: 49.185, rx: 4200, ry: 4600, titre: 'Ville de plaine (démonstration)', urbain: 30 },
  reunion: { lon: 55.53, lat: -21.13, rx: 30000, ry: 24000, titre: 'La Réunion (démonstration)', crs: 2975 },
  cote: { lon: 5.45, lat: 43.24, rx: 16000, ry: 11000, titre: 'Calanques et côte provençale (démonstration)' },
};

export function choixDemo() {
  const nom = new URLSearchParams(location.search).get('demo') || 'chartreuse';
  const l = LIEUX[nom] || LIEUX.chartreuse;
  choisirCrs(l.crs || 2154);
  const [cx, cy] = versProj(l.lon, l.lat);
  const rnd = alea(7);
  const ring = [];
  for (let k = 0; k <= 48; k++) {
    const a = k / 48 * 2 * Math.PI, f = 0.85 + 0.15 * Math.sin(3 * a + 1) + 0.05 * rnd();
    ring.push([cx + l.rx * f * Math.cos(a), cy + l.ry * f * Math.sin(a)]);
  }
  ring[48] = ring[0];
  const zone = { type: 'demo', nom: l.titre, titre: l.titre, geom: { type: 'Polygon', coordinates: [ring] } };
  return { type: 'demo', demo: true, nom, lieu: l, libelle: l.titre, sous: 'Démonstration hors ligne', zone, donnees: (z, log) => donnees(z, log, l) };
}

async function donnees(zone, log, lieu = {}) {
  const ring = zone.geom.coordinates[0];
  const xs = ring.map(c => c[0]), ys = ring.map(c => c[1]);
  const m = 0.04 * Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)) + 500;
  const bbox = { xmin: Math.min(...xs) - m, ymin: Math.min(...ys) - m, xmax: Math.max(...xs) + m, ymax: Math.max(...ys) + m };
  const L = bbox.xmax - bbox.xmin, H = bbox.ymax - bbox.ymin, cote = Math.max(L, H);
  const mnt = await mntTerrarium(bbox, Math.round(1400 * L / cote), Math.round(1400 * H / cote), { log });
  const rnd = alea(42);
  const P = () => [bbox.xmin + rnd() * L, bbox.ymin + rnd() * H];
  const blob = (x, y, r) => {
    const n = 18, pts = [];
    for (let k = 0; k < n; k++) { const a = k / n * 2 * Math.PI, f = 0.6 + 0.5 * rnd(); pts.push([x + r * f * Math.cos(a), y + r * f * Math.sin(a)]); }
    pts.push(pts[0]); return [pts];
  };
  const terre = (x, y) => { const i = Math.floor((x - bbox.xmin) / L * mnt.w), j = Math.floor((bbox.ymax - y) / H * mnt.h); return !Number.isNaN(mnt.v[j * mnt.w + i]); };
  const forets = [], urbain = [], villes = [];
  for (let k = 0; k < 40; k++) { const [x, y] = P(); if (terre(x, y)) forets.push(blob(x, y, 600 + 1800 * rnd())); }
  for (let k = 0; k < (lieu.urbain || 14); k++) { const [x, y] = P(); if (terre(x, y)) urbain.push(blob(x, y, (lieu.urbain ? 400 : 150) + 900 * rnd())); }
  const noms = ['Saint-Laurent', 'Les Échelles', 'Entremont', 'Saint-Pierre', 'Miribel', 'Corbel', 'Le Sappey',
    'Proveysieux', 'Quaix', 'Sarcenas', 'Voreppe', 'La Buisse', 'Saint-Joseph', 'Pommiers', 'Saint-Christophe',
    'Montbonnot', 'Biviers', 'Saint-Ismier', 'Crolles', 'Lumbin', 'La Terrasse', 'Le Touvet', 'Chapareillan',
    'Les Marches', 'Myans', 'Saint-Baldoph', 'Vimines', 'Cognin', 'Saint-Thibaud', 'Couz'];
  noms.forEach((nom, k) => {
    const [x, y] = P();
    if (terre(x, y)) villes.push({ nom, pop: Math.round(200 + 40000 * rnd() ** 4), statut: k === 0 ? 'Sous-préfecture' : 'Commune simple', x, y, dedans: true });
  });
  villes.sort((a, b) => b.pop - a.pop).forEach((v, i) => { v.rang = i + 1; });
  // rivières : descente de pente depuis quelques points
  const rivieres = [];
  for (let k = 0; k < 6; k++) {
    let [x, y] = P(); const l = [];
    for (let s = 0; s < 400; s++) {
      l.push([x, y]);
      const z = val(mnt, x, y), pas = cote / 150;
      let best = null, bz = z;
      for (let a = 0; a < 16; a++) { const nx = x + pas * Math.cos(a / 16 * 2 * Math.PI), ny = y + pas * Math.sin(a / 16 * 2 * Math.PI); const nz = val(mnt, nx, ny); if (nz < bz) { bz = nz; best = [nx, ny]; } }
      if (!best) break; [x, y] = best;
    }
    if (l.length > 5) rivieres.push({ l, classe: k < 2 ? 'principal' : 'riviere' });
  }
  // sommets : maxima locaux du MNT
  const sommets = [];
  const f = 40;
  for (let j = f; j < mnt.h - f; j += f) for (let i = f; i < mnt.w - f; i += f) {
    let bi = i, bj = j, bz = -Infinity;
    for (let b = j - f / 2; b < j + f / 2; b++) for (let a = i - f / 2; a < i + f / 2; a++) { const z = mnt.v[b * mnt.w + a]; if (z > bz) { bz = z; bi = a; bj = b; } }
    if (bz > 1200) sommets.push({ nom: `Pic fictif ${sommets.length + 1}`, x: bbox.xmin + bi / mnt.w * L, y: bbox.ymax - bj / mnt.h * H, z: Math.round(bz) });
  }
  sommets.sort((a, b) => b.z - a.z);
  return {
    zone, rings: zone.geom.coordinates, bbox, cote, grand: false, aireKm2: aire(zone.geom) / 1e6, mnt, etat: {},
    rivieres, surfaces: [{ r: blob(...P(), 900), glacier: false }], forets, urbain: urbain.map(r => ({ r, a: aire({ type: 'Polygon', coordinates: r }) })),
    routes: [{ l: [P(), P()], imp: 1 }, { l: [P(), P(), P()], imp: 2 }], communes: [], villes, sommets,
  };
}
function val(mnt, x, y) {
  const { bbox, w, h, v } = mnt;
  const i = Math.floor((x - bbox.xmin) / (bbox.xmax - bbox.xmin) * w), j = Math.floor((bbox.ymax - y) / (bbox.ymax - bbox.ymin) * h);
  return i < 0 || j < 0 || i >= w || j >= h ? Infinity : (Number.isNaN(v[j * w + i]) ? -Infinity : v[j * w + i]);
}
