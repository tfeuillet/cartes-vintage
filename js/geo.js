// Outils géographiques : projections, emprises, géométries GeoJSON.
// Le calcul se fait en Lambert-93 (EPSG:2154) en métropole et en UTM local
// outre-mer, comme crs_local() dans fondcarto.

const A = 6378137, E = 0.0818191910428158;
const D2R = Math.PI / 180;
const LAT1 = 44 * D2R, LAT2 = 49 * D2R, LAT0 = 46.5 * D2R, LON0 = 3 * D2R;
const X0 = 700000, Y0 = 6600000;
const m = p => Math.cos(p) / Math.sqrt(1 - E * E * Math.sin(p) ** 2);
const t = p => Math.tan(Math.PI / 4 - p / 2) /
  ((1 - E * Math.sin(p)) / (1 + E * Math.sin(p))) ** (E / 2);
const N = (Math.log(m(LAT1)) - Math.log(m(LAT2))) / (Math.log(t(LAT1)) - Math.log(t(LAT2)));
const F = m(LAT1) / (N * t(LAT1) ** N);
const RHO0 = A * F * t(LAT0) ** N;

export function versL93(lon, lat) {
  const rho = A * F * t(lat * D2R) ** N;
  const th = N * (lon * D2R - LON0);
  return [X0 + rho * Math.sin(th), Y0 + RHO0 - rho * Math.cos(th)];
}

function l93VersWGS84(x, y) {
  const dx = x - X0, dy = RHO0 - (y - Y0);
  const rho = Math.sign(N) * Math.hypot(dx, dy);
  const tt = (rho / (A * F)) ** (1 / N);
  const th = Math.atan2(dx, dy);
  let p = Math.PI / 2 - 2 * Math.atan(tt);
  for (let i = 0; i < 8; i++) {
    const es = E * Math.sin(p);
    p = Math.PI / 2 - 2 * Math.atan(tt * ((1 - es) / (1 + es)) ** (E / 2));
  }
  return [(th / N + LON0) / D2R, p / D2R];
}

// --- Outre-mer : UTM (formules de Snyder, ellipsoïde GRS80) -----------------
const E2 = E * E, EP2 = E2 / (1 - E2), K0 = 0.9996;
export const CRS_LOCAUX = {
  2154: { nom: 'Lambert-93' },
  5490: { nom: 'UTM 20 N (Antilles)', lon0: -63, sud: false },
  2972: { nom: 'UTM 22 N (Guyane)', lon0: -51, sud: false },
  2975: { nom: 'UTM 40 S (La Réunion)', lon0: 57, sud: true },
  4471: { nom: 'UTM 38 S (Mayotte)', lon0: 45, sud: true },
};
let crs = 2154;
export const crsActuel = () => crs;
export function choisirCrs(c) { crs = CRS_LOCAUX[c] ? c : 2154; }

const M1 = 1 - E2 / 4 - 3 * E2 ** 2 / 64 - 5 * E2 ** 3 / 256;
function arcMeridien(p) {
  return A * (M1 * p - (3 * E2 / 8 + 3 * E2 ** 2 / 32 + 45 * E2 ** 3 / 1024) * Math.sin(2 * p) +
    (15 * E2 ** 2 / 256 + 45 * E2 ** 3 / 1024) * Math.sin(4 * p) - (35 * E2 ** 3 / 3072) * Math.sin(6 * p));
}
function utmDepuis(lon, lat, z) {
  const p = lat * D2R, n = A / Math.sqrt(1 - E2 * Math.sin(p) ** 2);
  const T = Math.tan(p) ** 2, C = EP2 * Math.cos(p) ** 2, Aa = (lon - z.lon0) * D2R * Math.cos(p);
  const x = 500000 + K0 * n * (Aa + (1 - T + C) * Aa ** 3 / 6 + (5 - 18 * T + T * T + 72 * C - 58 * EP2) * Aa ** 5 / 120);
  const y = (z.sud ? 1e7 : 0) + K0 * (arcMeridien(p) + n * Math.tan(p) * (Aa * Aa / 2 +
    (5 - T + 9 * C + 4 * C * C) * Aa ** 4 / 24 + (61 - 58 * T + T * T + 600 * C - 330 * EP2) * Aa ** 6 / 720));
  return [x, y];
}
function utmVers(x, y, z) {
  const mu = (y - (z.sud ? 1e7 : 0)) / K0 / (A * M1);
  const e1 = (1 - Math.sqrt(1 - E2)) / (1 + Math.sqrt(1 - E2));
  const p1 = mu + (3 * e1 / 2 - 27 * e1 ** 3 / 32) * Math.sin(2 * mu) + (21 * e1 ** 2 / 16 - 55 * e1 ** 4 / 32) * Math.sin(4 * mu) +
    (151 * e1 ** 3 / 96) * Math.sin(6 * mu) + (1097 * e1 ** 4 / 512) * Math.sin(8 * mu);
  const C1 = EP2 * Math.cos(p1) ** 2, T1 = Math.tan(p1) ** 2;
  const n1 = A / Math.sqrt(1 - E2 * Math.sin(p1) ** 2), r1 = A * (1 - E2) / (1 - E2 * Math.sin(p1) ** 2) ** 1.5;
  const Dd = (x - 500000) / (n1 * K0);
  const lat = p1 - (n1 * Math.tan(p1) / r1) * (Dd * Dd / 2 - (5 + 3 * T1 + 10 * C1 - 4 * C1 * C1 - 9 * EP2) * Dd ** 4 / 24 +
    (61 + 90 * T1 + 298 * C1 + 45 * T1 * T1 - 252 * EP2 - 3 * C1 * C1) * Dd ** 6 / 720);
  const lon = z.lon0 * D2R + (Dd - (1 + 2 * T1 + C1) * Dd ** 3 / 6 +
    (5 - 2 * C1 + 28 * T1 - 3 * C1 * C1 + 8 * EP2 + 24 * T1 * T1) * Dd ** 5 / 120) / Math.cos(p1);
  return [lon / D2R, lat / D2R];
}

// projection courante <-> longitude, latitude
export function versWGS84(x, y) { return crs === 2154 ? l93VersWGS84(x, y) : utmVers(x, y, CRS_LOCAUX[crs]); }
export function versProj(lon, lat) { return crs === 2154 ? versL93(lon, lat) : utmDepuis(lon, lat, CRS_LOCAUX[crs]); }

// --- Géométries : on ramène tout à des listes d'anneaux / de lignes --------
// polygones : [[ [x,y], ... ], ...] (anneaux extérieurs et trous mêlés,
// dessinés avec la règle evenodd) ; lignes : [[ [x,y], ... ], ...]
export function anneaux(geom) {
  if (!geom) return [];
  if (geom.type === 'Polygon') return geom.coordinates;
  if (geom.type === 'MultiPolygon') return geom.coordinates.flat();
  return [];
}
export function lignes(geom) {
  if (!geom) return [];
  if (geom.type === 'LineString') return [geom.coordinates];
  if (geom.type === 'MultiLineString') return geom.coordinates;
  return [];
}
export function point(geom) {
  if (!geom) return null;
  if (geom.type === 'Point') return geom.coordinates;
  if (geom.type === 'MultiPoint') return geom.coordinates[0];
  return null;
}

export function emprise(listes) {
  let xmin = Infinity, ymin = Infinity, xmax = -Infinity, ymax = -Infinity;
  for (const l of listes) for (const c of l) {
    if (c[0] < xmin) xmin = c[0]; if (c[0] > xmax) xmax = c[0];
    if (c[1] < ymin) ymin = c[1]; if (c[1] > ymax) ymax = c[1];
  }
  return { xmin, ymin, xmax, ymax };
}

export function aireAnneau(r) {
  let s = 0;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) s += (r[j][0] + r[i][0]) * (r[j][1] - r[i][1]);
  return Math.abs(s / 2);
}
// aire approchée d'un (multi)polygone : extérieurs moins trous, en
// supposant le premier anneau de chaque polygone extérieur
export function aire(geom) {
  if (!geom) return 0;
  const polys = geom.type === 'Polygon' ? [geom.coordinates] :
    geom.type === 'MultiPolygon' ? geom.coordinates : [];
  let s = 0;
  for (const p of polys) p.forEach((r, i) => { s += (i ? -1 : 1) * aireAnneau(r); });
  return s;
}

export function longueur(l) {
  let s = 0;
  for (let i = 1; i < l.length; i++) s += Math.hypot(l[i][0] - l[i - 1][0], l[i][1] - l[i - 1][1]);
  return s;
}

export function dansAnneaux(x, y, rings) {
  let dedans = false;
  for (const r of rings) {
    for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
      const xi = r[i][0], yi = r[i][1], xj = r[j][0], yj = r[j][1];
      if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) dedans = !dedans;
    }
  }
  return dedans;
}

// Générateur pseudo-aléatoire à graine (mulberry32) : même carte, même dessin
export function alea(graine) {
  let a = graine >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let r = Math.imul(a ^ (a >>> 15), 1 | a);
    r = (r + Math.imul(r ^ (r >>> 7), 61 | r)) ^ r;
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}
export function graineTexte(s) {
  let h = 2166136261;
  for (const ch of String(s)) h = Math.imul(h ^ ch.codePointAt(0), 16777619);
  return h >>> 0;
}
