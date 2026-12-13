// Téléchargement de toutes les couches d'une carte (équivalent de get_carto()).
// Chaque couche est facultative : si l'IGN refuse ou tarde, la carte se fait
// sans elle (et le dit), seul le relief est indispensable.
import { wfs, wfsPremier, mntIGN, mntTerrarium } from './ign.js';
import { anneaux, lignes, point, emprise, aire, longueur, dansAnneaux } from './geo.js';

const BD = 'BDTOPO_V3:';
const ADMIN = 'LIMITES_ADMINISTRATIVES_EXPRESS.LATEST:';

// seuil d'aire en degrés² (la géométrie native du WFS est en degrés)
const deg2 = (m2, lat = 46.5) => (m2 / (111320 ** 2 * Math.cos(lat * Math.PI / 180))).toExponential(3);

export async function getCarto(zone, { signal, log = () => {}, progres = () => {}, pxMnt = 1400 } = {}) {
  const rings = anneaux(zone.geom);
  const ez = emprise(rings);
  const marge = 0.04 * Math.max(ez.xmax - ez.xmin, ez.ymax - ez.ymin) + 500;
  const bbox = { xmin: ez.xmin - marge, ymin: ez.ymin - marge, xmax: ez.xmax + marge, ymax: ez.ymax + marge };
  const L = bbox.xmax - bbox.xmin, H = bbox.ymax - bbox.ymin, cote = Math.max(L, H);
  const aireKm2 = aire(zone.geom) / 1e6;
  const grand = aireKm2 > 2500;
  const etat = {};
  const etape = (nom, p) => p.then(x => { etat[nom] = 'ok'; return x; },
    e => { if (signal?.aborted) throw e; etat[nom] = e.message; log(`⚠ ${nom} indisponible`); return null; });

  // MNT : ~pxMnt pixels sur le plus grand côté
  const w = Math.round(pxMnt * L / cote), h = Math.round(pxMnt * H / cote);
  const pMnt = mntIGN(bbox, w, h, { signal, log }).then(async m => {
    // trous du RGE ALTI (intérieur de la Guyane, pays voisins…) : comblés
    // avec les Terrain Tiles là où elles voient de la terre ; la mer reste vide
    let nan = 0;
    for (let i = 0; i < m.v.length; i += 13) if (Number.isNaN(m.v[i])) nan++;
    if (nan / (m.v.length / 13) < 0.02) return m;
    try {
      const t = await mntTerrarium(bbox, w, h, { signal, log });
      for (let i = 0; i < m.v.length; i++) if (Number.isNaN(m.v[i])) m.v[i] = t.v[i];
      log('relief : trous comblés (Terrain Tiles)');
    } catch (e) { if (signal?.aborted) throw e; }
    return m;
  }, e => {
    if (signal?.aborted) throw e;
    log('relief IGN indisponible : relief de secours (terrarium)');
    return mntTerrarium(bbox, w, h, { signal, log });
  });

  const o = { signal, log, bbox };
  const seuilVeg = grand ? Math.max(20, Math.round(aireKm2 * 8e-3 / 10) * 10) * 1e4 : 2e4;
  const seuilEau = grand ? 2e5 : 5e3;

  const pRivieres = etape('cours d\'eau', wfsPremier([
    { couche: BD + 'cours_d_eau', props: ['toponyme', 'importance', 'geometrie'] },
  ], o).then(f => f.flatMap(x => {
    const imp = parseInt(x.properties.importance, 10);
    const ls = lignes(x.geometry);
    const lg = ls.reduce((s, l) => s + longueur(l), 0) / 1000;
    const classe = Number.isFinite(imp) ? (imp <= 2 ? 'principal' : imp <= 4 ? 'riviere' : 'ruisseau')
      : (lg > 40 ? 'principal' : lg > 8 ? 'riviere' : 'ruisseau');
    return ls.map(l => ({ l, classe, nom: x.properties.toponyme }));
  })));

  const pSurfaces = etape('plans d\'eau', wfsPremier([
    { couche: BD + 'surface_hydrographique', cql: `area(geometrie) > ${deg2(seuilEau * 0.5)}`, props: ['nature', 'geometrie'] },
    { couche: BD + 'surface_hydrographique', props: ['nature', 'geometrie'] },
  ], o).then(f => f.filter(x => aire(x.geometry) > seuilEau)
    .map(x => ({ r: anneaux(x.geometry), glacier: /glacier|n[ée]v[ée]/i.test(x.properties.nature || '') }))));

  const pForets = etape('forêts', wfsPremier([
    { couche: BD + 'zone_de_vegetation', cql: `(nature LIKE 'For%' OR nature='Bois') AND area(geometrie) > ${deg2(seuilVeg * 0.5)}`, props: ['nature', 'geometrie'] },
  ], o).then(f => f.filter(x => /^(for|bois)/i.test(x.properties.nature || '') && aire(x.geometry) > seuilVeg)
    .map(x => anneaux(x.geometry))));

  const pUrbain = etape('zones bâties', wfsPremier([
    ...(grand ? [{ couche: BD + 'zone_d_habitation', cql: `area(geometrie) > ${deg2(2e4)}`, props: ['geometrie'] }] : []),
    { couche: BD + 'zone_d_habitation', props: ['geometrie'] },
  ], o).then(f => f.map(x => ({ r: anneaux(x.geometry), a: aire(x.geometry) })).filter(x => x.r.length)));

  const pRoutes = etape('routes', wfsPremier([
    { couche: BD + 'troncon_de_route', cql: "importance IN ('1','2')", props: ['importance', 'geometrie'] },
  ], o).then(f => f.flatMap(x => lignes(x.geometry).map(l => ({ l, imp: parseInt(x.properties.importance, 10) || 2 })))));

  const pCommunes = etape('communes', wfs(ADMIN + 'commune', {
    ...o, props: ['nom_officiel', 'code_insee', 'population', 'statut', 'geometrie'],
  }));
  const pChefsLieux = etape('chefs-lieux', wfs(ADMIN + 'chef_lieu_de_commune', {
    ...o, props: ['code_insee_de_la_commune', 'geometrie'],
  }));
  const pSommets = etape('sommets', wfs(BD + 'detail_orographique', {
    ...o, cql: "nature IN ('Sommet','Pic','Volcan') AND toponyme IS NOT NULL", props: ['nature', 'toponyme', 'geometrie'],
  }));

  // avancement : une étape par couche reçue
  const etapes = [[pMnt, 'relief'], [pRivieres, 'cours d’eau'], [pSurfaces, 'plans d’eau'], [pForets, 'forêts'],
    [pUrbain, 'zones bâties'], [pRoutes, 'routes'], [pCommunes, 'communes'], [pChefsLieux, 'chefs-lieux'], [pSommets, 'sommets']];
  let recues = 0;
  const attendues = etapes.map(([p, nom]) => p.then(x => { progres(++recues, etapes.length, nom); return x; }));
  const [mnt, rivieres, surfaces, forets, urbain, routes, communes, chefs, sommets] = await Promise.all(attendues);

  // villes : chefs-lieux classés par population (×3 dans la zone)
  let villes = [];
  if (communes) {
    const pos = new Map((chefs || []).map(c => [c.properties.code_insee_de_la_commune, point(c.geometry)]));
    villes = communes.map(c => {
      const p = c.properties;
      let xy = pos.get(p.code_insee);
      if (!xy) { const e = emprise(anneaux(c.geometry)); xy = [(e.xmin + e.xmax) / 2, (e.ymin + e.ymax) / 2]; }
      const dedans = dansAnneaux(xy[0], xy[1], rings);
      return { nom: p.nom_officiel, pop: +p.population || 0, statut: p.statut || '', x: xy[0], y: xy[1], dedans };
    }).filter(v => v.x > bbox.xmin && v.x < bbox.xmax && v.y > bbox.ymin && v.y < bbox.ymax)
      .sort((a, b) => b.pop * (b.dedans ? 3 : 1) - a.pop * (a.dedans ? 3 : 1));
    villes.forEach((v, i) => { v.rang = i + 1; });
  }

  // sommets : altitude lue dans la géométrie (z) ou à défaut dans le MNT
  let pics = [];
  if (sommets) {
    pics = sommets.map(s => {
      const c = point(s.geometry);
      if (!c) return null;
      let z = c[2];
      if (!(z > 0)) z = valeurMnt(mnt, c[0], c[1]);
      return { nom: s.properties.toponyme, x: c[0], y: c[1], z: Math.round(z) };
    }).filter(s => s && s.z > 0 && dansAnneaux(s.x, s.y, rings)).sort((a, b) => b.z - a.z);
  }

  // zones bâties des communes denses (plus de 1500 hab./km²) : ce sont des
  // villes, même découpées en petits quartiers par l'IGN
  const bati = urbain || [];
  if (communes && bati.length) {
    const denses = communes.filter(c => {
      const a = aire(c.geometry) / 1e6;
      return a > 0 && (+c.properties.population || 0) / a > 1500;
    });
    if (denses.length) {
      const px = 1200, s = px / cote;
      const cv = new OffscreenCanvas(Math.ceil(L * s), Math.ceil(H * s)), cx = cv.getContext('2d');
      cx.beginPath();
      for (const c of denses) for (const r of anneaux(c.geometry)) {
        r.forEach((p, i) => i ? cx.lineTo((p[0] - bbox.xmin) * s, (bbox.ymax - p[1]) * s) : cx.moveTo((p[0] - bbox.xmin) * s, (bbox.ymax - p[1]) * s));
        cx.closePath();
      }
      cx.fill('evenodd');
      const img = cx.getImageData(0, 0, cv.width, cv.height);
      for (const u of bati) {
        const e = emprise(u.r);
        const i = Math.floor(((e.xmin + e.xmax) / 2 - bbox.xmin) * s), j = Math.floor((bbox.ymax - (e.ymin + e.ymax) / 2) * s);
        u.dense = i >= 0 && j >= 0 && i < cv.width && j < cv.height && img.data[4 * (j * cv.width + i) + 3] > 127;
      }
    }
  }

  return {
    zone, rings, bbox, cote, grand, aireKm2, mnt, etat,
    rivieres: rivieres || [], surfaces: surfaces || [], forets: forets || [],
    urbain: bati, routes: routes || [],
    communes: (communes || []).map(c => anneaux(c.geometry)),
    villes, sommets: pics,
  };
}

export function valeurMnt(mnt, x, y) {
  if (!mnt) return NaN;
  const { bbox, w, h, v } = mnt;
  const i = Math.floor((x - bbox.xmin) / (bbox.xmax - bbox.xmin) * w);
  const j = Math.floor((bbox.ymax - y) / (bbox.ymax - bbox.ymin) * h);
  if (i < 0 || j < 0 || i >= w || j >= h) return NaN;
  return v[j * w + i];
}
