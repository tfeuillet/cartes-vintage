// Rendu « carte de Cassini » sur un canvas, d'après plot_fond(style = "cassini")
// et R/ancien.R du package fondcarto.
import { alea, graineTexte, dansAnneaux } from './geo.js';
import { valeurMnt } from './donnees.js';

export const STYLES = {
  cassini: {
    nom: 'Cassini (XVIIIe siècle)',
    pal: ['#EFE4C8', '#EADDBE'], lum: [0.66, 0.38], na: '#DCDCC4',
    riv: '#3F6A86', riv_principal: '#2F5874', eau: '#B4C6BC',
    urbain: '#C98C7A', route: '#7A5636', commune: '#8B7355', contour: '#3B2A1A',
    foret: '#6F7F45', papier: '#EDE1C4', encre: '#3B2A1A', ville_rouge: '#B04A3C',
    police: '"IM FELL English", "IM Fell English", Georgia, serif',
    grain: 0.06, vieillissement: 1,
  },
};

const hex = c => [1, 3, 5].map(i => parseInt(c.slice(i, i + 2), 16));
const rgba = (c, a) => { const [r, g, b] = hex(c); return `rgba(${r},${g},${b},${a})`; };

// ---------------------------------------------------------------------------
// Réglages par défaut selon la taille du territoire : une commune garde tout,
// un département s'allège (moins de noms, pas de limites communales, hameaux
// seulement s'ils sont étendus)
export function reglagesParDefaut(d) {
  const a = d.aireKm2;
  const petit = a < 150, moyen = a < 2500;
  return {
    hachures: true, lignesEau: true, forets: true, rivieres: true, lacs: true, routes: true,
    bati: true, communes: petit || (moyen && a < 800), sommets: true, legende: true,
    nVilles: petit ? 12 : moyen ? 20 : 15,
    nSommets: petit ? 3 : 6,
    tailleNoms: petit ? 100 : moyen ? 85 : 75,
    seuilHameaux: petit ? 0 : moyen ? 5 : 20,       // hectares
    masque: 'voile', horsZone: petit,
  };
}

// Applique les réglages : couches décochées vidées, hameaux trop petits écartés
function appliquerReglages(d, r) {
  const seuil = (r.seuilHameaux || 0) * 1e4;
  const villeMin = Math.max(3e5, d.cote ** 2 * 2e-4);
  return {
    ...d,
    forets: r.forets ? d.forets : [],
    rivieres: r.rivieres ? d.rivieres : [],
    surfaces: r.lacs ? d.surfaces : [],
    routes: r.routes ? d.routes : [],
    communes: r.communes ? d.communes : [],
    sommets: r.sommets ? d.sommets : [],
    villes: r.nVilles > 0 ? d.villes.filter(v => r.horsZone || v.dedans) : [],
    urbain: r.bati ? d.urbain.filter(u => u.a > villeMin || u.a >= seuil) : d.urbain.filter(u => u.a > villeMin),
  };
}

export async function dessinerCarte(canvas, d, options = {}) {
  const st = STYLES[options.style || 'cassini'];
  const R = { ...reglagesParDefaut(d), ...(options.reglages || {}) };
  d = appliquerReglages(d, R);
  const largeur = options.largeur || 2400;
  const force = options.vieillissement ?? st.vieillissement;
  const { bbox } = d;
  const L = bbox.xmax - bbox.xmin, H = bbox.ymax - bbox.ymin;

  // mise en page : bandeau de titre, cadre, ligne des sources
  const mm = largeur / 215;                       // ~ une feuille A4 en largeur
  const lw = v => Math.max(0.6, v * 0.75 * mm);  // épaisseurs ggplot -> pixels
  const marge = 6 * mm, haut = 16 * mm, bas = 7 * mm;
  const mw = largeur - 2 * marge, s = mw / L, mh = Math.round(H * s);
  const hauteur = Math.round(marge + haut + mh + bas + marge * 0.6);
  canvas.width = largeur; canvas.height = hauteur;
  const ox = marge, oy = marge + haut;
  const X = x => ox + (x - bbox.xmin) * s, Y = y => oy + (bbox.ymax - y) * s;
  const ctx = canvas.getContext('2d');
  await document.fonts.load(`${Math.round(4 * mm)}px ${st.police}`);
  await document.fonts.load(`italic ${Math.round(4 * mm)}px ${st.police}`);

  ctx.fillStyle = st.papier; ctx.fillRect(0, 0, largeur, hauteur);

  // --- relief : papier teinté x ombrage x grain ------------------------------
  // MNT lissé pour le dessin : le RGE ALTI fin est bruité (ville, remblais),
  // et ce bruit, exagéré par l'ombrage, donnait un grain sombre et confus
  const mntL = d.mnt && lisser(d.mnt, d.cote / d.mnt.w < 10 ? 4 : 2);
  if (d.mnt) ctx.drawImage(imageRelief(mntL, st), ox, oy, mw, mh);

  ctx.save();
  ctx.beginPath(); ctx.rect(ox, oy, mw, mh); ctx.clip();

  const chemin = (rings, ferme = true) => {
    ctx.beginPath();
    for (const r of rings) {
      let px = NaN, py = NaN;
      r.forEach((c, i) => {
        const x = X(c[0]), y = Y(c[1]);
        if (i === 0) { ctx.moveTo(x, y); px = x; py = y; }
        else if (Math.abs(x - px) + Math.abs(y - py) > 0.7 || i === r.length - 1) { ctx.lineTo(x, y); px = x; py = y; }
      });
      if (ferme) ctx.closePath();
    }
  };

  // hachures dans le sens de la plus grande pente
  if (d.mnt && R.hachures) {
    const ha = hachures(mntL);
    const ep = [0.11, 0.17, 0.26, 0.36], al = [0.4, 0.6, 0.8, 0.92];
    ctx.lineCap = 'round';
    for (let c = 0; c < 4; c++) {
      ctx.strokeStyle = rgba(st.encre, al[c]); ctx.lineWidth = lw(ep[c]);
      ctx.beginPath();
      for (const h of ha) if (h.c === c) { ctx.moveTo(X(h.x0), Y(h.y0)); ctx.lineTo(X(h.x1), Y(h.y1)); }
      ctx.stroke();
    }
    // lignes d'eau le long des côtes
    const le = R.lignesEau ? lignesEau(d.mnt, d.cote) : [];
    ctx.lineWidth = lw(0.34);
    le.forEach((segs, i) => {
      ctx.strokeStyle = rgba(st.riv, 0.95 - 0.7 * i / Math.max(1, le.length - 1));
      ctx.beginPath();
      for (const g of segs) { ctx.moveTo(X(g[0]), Y(g[1])); ctx.lineTo(X(g[2]), Y(g[3])); }
      ctx.stroke();
    });
  }

  // forêts : léger lavis et petits arbres
  if (d.forets.length) {
    const tous = d.forets.flat();
    chemin(tous); ctx.fillStyle = rgba(st.foret, 0.22); ctx.fill('evenodd');
    const masque = masqueRaster(tous, bbox, 900);
    let ecart = d.cote / 230;
    const rnd = alea(1789);
    const pts = semis(masque, bbox, ecart, 0.2, rnd, 15000);
    const r = Math.max(1.1, 0.3 * pts.ecart * s);
    ctx.fillStyle = st.foret; ctx.strokeStyle = st.encre; ctx.lineWidth = Math.max(0.5, r * 0.28);
    ctx.beginPath();
    for (const [x, y] of pts.p) { ctx.moveTo(X(x) + r, Y(y)); ctx.arc(X(x), Y(y), r, 0, 2 * Math.PI); }
    ctx.fill(); ctx.stroke();
  }

  // zones bâties : villes (grandes zones, ou communes denses) en rouge-brun,
  // hameaux en lavis pointillé. Les polygones IGN découpent une ville en
  // quartiers : on remplit leur union et on ne cerne que son pourtour, sinon
  // le quadrillage des quartiers envahit la carte.
  const seuilVille = Math.max(3e5, d.cote ** 2 * 2e-4);
  const estVille = u => u.a > seuilVille || u.dense;
  const grandes = d.urbain.filter(estVille), petites = d.urbain.filter(u => !estVille(u));
  const union = (rings, remplissage, trait, ep) => {
    const cv = document.createElement('canvas'); cv.width = canvas.width; cv.height = canvas.height;
    const c2 = cv.getContext('2d');
    const trace = () => {
      c2.beginPath();
      for (const r of rings) { r.forEach((p, i) => i ? c2.lineTo(X(p[0]), Y(p[1])) : c2.moveTo(X(p[0]), Y(p[1]))); c2.closePath(); }
    };
    // pourtour seul : trait épais, puis on efface l'intérieur (traits communs compris)
    trace(); c2.strokeStyle = trait; c2.lineWidth = 2 * ep; c2.lineJoin = 'round'; c2.stroke();
    c2.globalCompositeOperation = 'destination-out'; c2.fillStyle = '#000'; c2.fill('nonzero');
    c2.globalCompositeOperation = 'destination-over'; c2.fillStyle = remplissage; c2.fill('nonzero');
    ctx.drawImage(cv, 0, 0);
  };
  if (petites.length) {
    const tous = petites.flatMap(u => u.r);
    union(tous, rgba(st.urbain, 0.3), st.encre, lw(0.18));
    const masque = masqueRaster(tous, bbox, 1400);
    const pts = semis(masque, bbox, d.cote / 260, 0.25, alea(1756), 15000);
    ctx.fillStyle = rgba(st.encre, 0.7);
    const r = Math.max(0.6, 0.1 * mm);
    ctx.beginPath();
    for (const [x, y] of pts.p) { ctx.moveTo(X(x) + r, Y(y)); ctx.arc(X(x), Y(y), r, 0, 2 * Math.PI); }
    ctx.fill();
  }
  if (grandes.length) union(grandes.flatMap(u => u.r), rgba(st.ville_rouge, 0.55), st.encre, lw(0.22));

  // limites communales
  if (d.communes.length) {
    ctx.strokeStyle = st.commune; ctx.lineWidth = lw(0.15);
    chemin(d.communes.flat()); ctx.stroke();
  }
  // glaciers, plans d'eau
  const glaciers = d.surfaces.filter(x => x.glacier), lacs = d.surfaces.filter(x => !x.glacier);
  if (glaciers.length) {
    chemin(glaciers.flatMap(x => x.r)); ctx.fillStyle = 'rgba(247,251,253,0.85)'; ctx.fill('evenodd');
    ctx.strokeStyle = '#9FBFD6'; ctx.lineWidth = lw(0.12); ctx.stroke();
  }
  if (lacs.length) {
    chemin(lacs.flatMap(x => x.r)); ctx.fillStyle = st.eau; ctx.fill('evenodd');
    ctx.strokeStyle = st.riv; ctx.lineWidth = lw(0.12); ctx.stroke();
  }
  // cours d'eau (Cassini : rivières seulement), coupés en mer
  const coupe = l => {
    const out = []; let cur = [];
    for (const c of l) {
      if (Number.isNaN(valeurMnt(d.mnt, c[0], c[1]))) { if (cur.length > 1) out.push(cur); cur = []; }
      else cur.push(c);
    }
    if (cur.length > 1) out.push(cur);
    return out;
  };
  ctx.lineJoin = 'round'; ctx.lineCap = 'round';
  for (const [classe, couleur, ep] of [['riviere', st.riv, 0.4], ['principal', st.riv_principal, 0.75]]) {
    const ls = d.rivieres.filter(r => r.classe === classe).flatMap(r => coupe(r.l));
    if (!ls.length) continue;
    ctx.strokeStyle = couleur; ctx.lineWidth = lw(ep); chemin(ls, false); ctx.stroke();
  }
  // routes principales
  for (const imp of [2, 1]) {
    const ls = d.routes.filter(r => r.imp === imp).map(r => r.l);
    if (!ls.length) continue;
    ctx.strokeStyle = rgba(st.route, 0.85); ctx.lineWidth = lw(imp === 1 ? 0.5 : 0.38);
    chemin(ls, false); ctx.stroke();
  }
  // voile hors zone, puis contour
  ctx.beginPath(); ctx.rect(ox - 10, oy - 10, mw + 20, mh + 20);
  for (const r of d.rings) {
    r.forEach((c, i) => i ? ctx.lineTo(X(c[0]), Y(c[1])) : ctx.moveTo(X(c[0]), Y(c[1])));
    ctx.closePath();
  }
  if (R.masque !== 'aucun') { ctx.fillStyle = rgba(st.papier, R.masque === 'blanc' ? 0.93 : 0.45); ctx.fill('evenodd'); }
  chemin(d.rings);
  ctx.strokeStyle = st.papier; ctx.lineWidth = lw(1.4); ctx.stroke();
  ctx.strokeStyle = st.contour; ctx.lineWidth = lw(0.6); ctx.stroke();

  // --- habillage : légende, échelle, nord (obstacles pour les étiquettes) ----
  const obstacles = [];
  const legende = R.legende && dessinerLegende(ctx, d, st, { ox, oy, mw, mh, mm, lw, grandes, petites, lacs });
  if (legende) obstacles.push(legende);
  obstacles.push(dessinerEchelle(ctx, st, { ox, oy, mw, mh, mm, s, L }));
  obstacles.push(dessinerNord(ctx, st, { ox, oy, mm }));

  // --- villes et sommets ------------------------------------------------------
  const tailleTxt = 4 * mm * 0.95 * R.tailleNoms / 100;
  const places = [...obstacles];
  const libre = r => r.x0 >= ox && r.x1 <= ox + mw && r.y0 >= oy && r.y1 <= oy + mh &&
    !places.some(p => r.x0 < p.x1 && r.x1 > p.x0 && r.y0 < p.y1 && r.y1 > p.y0);
  const etiquette = (lignesTxt, x, y, police, decalages, force = false) => {
    ctx.font = police;
    const larg = Math.max(...lignesTxt.map(t => ctx.measureText(t).width));
    const hl = parseFloat(police.match(/([\d.]+)px/)[1]) * 0.95, ht = hl * lignesTxt.length;
    const boite = ([dx, dy, al]) => {
      const bx = al === 'left' ? x + dx : al === 'right' ? x + dx - larg : x + dx - larg / 2;
      return { bx, r: { x0: bx - 2, x1: bx + larg + 2, y0: y + dy - ht / 2 - 2, y1: y + dy + ht / 2 + 2 } };
    };
    let choix = decalages.map(boite).find(b => libre(b.r));
    if (!choix && force) {
      // étiquette imposée (grande ville) : on la ramène dans le cadre
      choix = boite(decalages[0]);
      const dx = Math.max(0, ox + 3 - choix.r.x0) - Math.max(0, choix.r.x1 - (ox + mw - 3));
      const dy = Math.max(0, oy + 3 - choix.r.y0) - Math.max(0, choix.r.y1 - (oy + mh - 3));
      choix = { bx: choix.bx + dx, r: { x0: choix.r.x0 + dx, x1: choix.r.x1 + dx, y0: choix.r.y0 + dy, y1: choix.r.y1 + dy } };
    }
    if (!choix) return null;
    const { bx, r } = choix;
    places.push(r);
    return () => {
      ctx.font = police; ctx.textBaseline = 'middle'; ctx.textAlign = 'left';
      ctx.lineJoin = 'round'; ctx.strokeStyle = rgba(st.papier, 0.9); ctx.lineWidth = hl * 0.22;
      ctx.fillStyle = st.encre;
      lignesTxt.forEach((t, i) => {
        const ty = r.y0 + 2 + hl * (i + 0.5);
        const tx = bx + (larg - ctx.measureText(t).width) / 2;
        ctx.strokeText(t, tx, ty); ctx.fillText(t, tx, ty);
      });
    };
  };
  const textes = [];

  // grandes villes : préfectures, sous-préfectures, 3 premières
  // une grande ville dont le chef-lieu est hors du cadre (ou sous la légende) n'est pas nommée
  const estGrande = v => /pr[ée]fecture/i.test(v.statut) || v.rang <= 3;
  const visible = v => { const x = X(v.x), y = Y(v.y); return libre({ x0: x, x1: x + 0.1, y0: y, y1: y + 0.1 }); };
  const nMax = R.nVilles;
  const vs = d.villes.slice(0, 400).filter(visible);
  const sIc = d.cote / 50 * s * 0.9;                  // hauteur de l'icône (px)
  if (!d.urbain.length) {                             // îlots rouges dessinés
    const il = vs.filter(estGrande).map(v => ilot(v, d.cote));
    chemin(il); ctx.fillStyle = rgba(st.ville_rouge, 0.92); ctx.fill();
    ctx.strokeStyle = st.encre; ctx.lineWidth = lw(0.25); ctx.stroke();
  }
  // les grandes villes d'abord (toujours écrites), puis les bourgs
  for (const v of vs.filter(estGrande).slice(0, Math.max(1, Math.ceil(R.nVilles / 2)))) {
    const t = etiquette([v.nom.toUpperCase()], X(v.x), Y(v.y),
      `bold ${tailleTxt * 1.05}px ${st.police}`, [[0, 0, 'c'], [0, -tailleTxt, 'c'], [0, tailleTxt, 'c'],
        [tailleTxt * 0.6, 0, 'left'], [-tailleTxt * 0.6, 0, 'right'], [0, -2 * tailleTxt, 'c'], [0, 2 * tailleTxt, 'c']]);
    if (t) textes.push(t);
  }
  let n = textes.length;
  const icones = [];
  for (const v of vs.filter(v => !estGrande(v))) {
    if (n >= nMax) break;
    const x = X(v.x), y = Y(v.y);
    const boite = { x0: x - 0.65 * sIc, x1: x + 0.62 * sIc, y0: y - 1.05 * sIc, y1: y + 0.05 * sIc };
    if (!libre(boite)) continue;
    places.push(boite);
    const t = etiquette([v.nom], x, y - 0.5 * sIc,
      `${tailleTxt}px ${st.police}`, [[0.7 * sIc, 0, 'left'], [-0.7 * sIc, 0, 'right'],
        [0, -0.6 * sIc - tailleTxt * 0.6, 'c'], [0, 0.55 * sIc + tailleTxt * 0.6, 'c']]);
    if (!t) { places.pop(); continue; }
    icones.push([x, y]); textes.push(t); n++;
  }
  if (icones.length) dessinerEglises(ctx, icones, sIc, st, lw);

  // sommets : triangle et nom en italique avec l'altitude
  const nSom = R.nSommets;
  let ns = 0;
  for (const p of d.sommets) {
    if (ns >= nSom) break;
    const x = X(p.x), y = Y(p.y), a = 1.3 * mm;
    const t = etiquette([p.nom, `${p.z.toLocaleString('fr-FR')} m`], x, y,
      `italic ${tailleTxt * 0.85}px ${st.police}`,
      [[0, -a - tailleTxt, 'c'], [a * 1.5, 0, 'left'], [-a * 1.5, 0, 'right'], [0, a + tailleTxt, 'c']]);
    if (!t) continue;
    ns++;
    ctx.beginPath(); ctx.moveTo(x, y - a); ctx.lineTo(x + a, y + a * 0.7); ctx.lineTo(x - a, y + a * 0.7); ctx.closePath();
    ctx.fillStyle = st.encre; ctx.fill(); ctx.strokeStyle = st.papier; ctx.lineWidth = lw(0.4); ctx.stroke();
    textes.push(t);
  }
  textes.forEach(f => f());
  ctx.restore();

  // cadre, titre, sources
  ctx.strokeStyle = st.encre; ctx.lineWidth = lw(1.1); ctx.strokeRect(ox, oy, mw, mh);
  ctx.lineWidth = lw(0.5); ctx.strokeRect(marge * 0.45, marge * 0.45, largeur - marge * 0.9, hauteur - marge * 0.9);
  ctx.fillStyle = st.encre; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  let tt = 9 * mm;
  ctx.font = `${tt}px ${st.police}`;
  const titre = options.titre ?? d.zone.titre;
  while (ctx.measureText(titre).width > mw * 0.95 && tt > 4 * mm) { tt *= 0.92; ctx.font = `${tt}px ${st.police}`; }
  ctx.fillText(titre, largeur / 2, marge + haut * 0.48);
  ctx.textAlign = 'right'; ctx.font = `italic ${2.6 * mm}px ${st.police}`;
  const src = d.mnt?.secours ? 'Relief : Terrain Tiles (AWS), ' : 'Sources : IGN (RGE ALTI, ';
  ctx.fillText(`${src}BD TOPO, ADMIN EXPRESS)${/^pn/.test(d.zone.type) ? ', PatriNat (OFB, MNHN)' : ''}, ${new Date().getFullYear()}`,
    ox + mw, oy + mh + bas * 0.55);

  if (force > 0) vieillir(ctx, largeur, hauteur, force, st.papier, !!options.pliures);
  return canvas;
}

// --- relief -----------------------------------------------------------------
// flou 3 x 3 répété n fois, qui ignore les cellules sans donnée (mer)
function lisser(mnt, n) {
  const { w, h } = mnt;
  let v = mnt.v;
  for (let it = 0; it < n; it++) {
    const o = new Float32Array(w * h);
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
      const z0 = v[j * w + i];
      if (Number.isNaN(z0)) { o[j * w + i] = NaN; continue; }
      let s = 0, k = 0;
      for (let b = Math.max(0, j - 1); b <= Math.min(h - 1, j + 1); b++)
        for (let a = Math.max(0, i - 1); a <= Math.min(w - 1, i + 1); a++) {
          const z = v[b * w + a]; if (!Number.isNaN(z)) { s += z; k++; }
        }
      o[j * w + i] = s / k;
    }
    v = o;
  }
  return { ...mnt, v };
}

function quantiles(v, qs) {
  const a = [];
  for (let i = 0; i < v.length; i += 7) if (!Number.isNaN(v[i])) a.push(v[i]);
  a.sort((x, y) => x - y);
  return qs.map(q => a.length ? a[Math.min(a.length - 1, Math.floor(q * a.length))] : NaN);
}

function ombrage(mnt, exag) {
  const { w, h, v, bbox } = mnt;
  const cx = (bbox.xmax - bbox.xmin) / w, cy = (bbox.ymax - bbox.ymin) / h;
  const out = new Float32Array(w * h);
  const zen = (90 - 40) * Math.PI / 180;
  const azs = [225, 270, 315, 360].map(a => a * Math.PI / 180);
  const val = (i, j, z0) => { const z = v[Math.min(h - 1, Math.max(0, j)) * w + Math.min(w - 1, Math.max(0, i))]; return Number.isNaN(z) ? z0 : z; };
  let mn = Infinity, mx = -Infinity;
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
    const z0 = v[j * w + i];
    if (Number.isNaN(z0)) { out[j * w + i] = NaN; continue; }
    const a = val(i - 1, j - 1, z0), b = val(i, j - 1, z0), c = val(i + 1, j - 1, z0);
    const dd = val(i - 1, j, z0), f = val(i + 1, j, z0);
    const g = val(i - 1, j + 1, z0), hh = val(i, j + 1, z0), k = val(i + 1, j + 1, z0);
    const dzdx = ((c + 2 * f + k) - (a + 2 * dd + g)) / (8 * cx) * exag;
    const dzdy = ((a + 2 * b + c) - (g + 2 * hh + k)) / (8 * cy) * exag;   // vers le nord
    const pente = Math.atan(Math.hypot(dzdx, dzdy));
    const aspect = Math.atan2(-dzdx, -dzdy);              // direction de la descente
    let sOmbre = 0;
    for (const az of azs)
      sOmbre += Math.max(0, Math.cos(zen) * Math.cos(pente) + Math.sin(zen) * Math.sin(pente) * Math.cos(az - aspect));
    const o = sOmbre / 4;
    out[j * w + i] = o; if (o < mn) mn = o; if (o > mx) mx = o;
  }
  for (let p = 0; p < out.length; p++) out[p] = mx > mn ? (out[p] - mn) / (mx - mn) : 1;
  return out;
}

// bruit lisse : grille grossière g x g interpolée
function bruitLisse(w, h, g, rnd) {
  const G = Array.from({ length: (g + 1) ** 2 }, () => gauss(rnd));
  const out = new Float32Array(w * h);
  let s2 = 0;
  for (let j = 0; j < h; j++) {
    const u = j / Math.max(1, h - 1) * g, j0 = Math.min(g - 1, Math.floor(u)), fj = u - j0;
    for (let i = 0; i < w; i++) {
      const t = i / Math.max(1, w - 1) * g, i0 = Math.min(g - 1, Math.floor(t)), fi = t - i0;
      const val = G[j0 * (g + 1) + i0] * (1 - fi) * (1 - fj) + G[j0 * (g + 1) + i0 + 1] * fi * (1 - fj) +
        G[(j0 + 1) * (g + 1) + i0] * (1 - fi) * fj + G[(j0 + 1) * (g + 1) + i0 + 1] * fi * fj;
      out[j * w + i] = val; s2 += val * val;
    }
  }
  const sd = Math.sqrt(s2 / out.length) || 1;
  for (let p = 0; p < out.length; p++) out[p] /= sd;
  return out;
}
function gauss(rnd) { return Math.sqrt(-2 * Math.log(rnd() || 1e-9)) * Math.cos(2 * Math.PI * rnd()); }

function imageRelief(mnt, st) {
  const { w, h, v } = mnt;
  let [q1, q99] = quantiles(v, [0.01, 0.99]);
  if (!(q99 - q1 >= 1)) { q1 = 0; q99 = 100; }
  const exag = Math.min(4, Math.max(1, 600 / (q99 - q1)));
  const om = ombrage(mnt, exag);
  const p0 = hex(st.pal[0]), p1 = hex(st.pal[st.pal.length - 1]), na = hex(st.na);
  const rnd = alea(1789);
  const marb = bruitLisse(w, h, 24, rnd);
  const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
  const cx = cv.getContext('2d'); const img = cx.createImageData(w, h); const px = img.data;
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
    const p = j * w + i, z = v[p];
    const bord = Math.max(Math.abs(2 * i / (w - 1) - 1), Math.abs(2 * j / (h - 1) - 1)) ** 6;
    const gr = 1 + st.grain * (0.35 * gauss(rnd) + 0.9 * marb[p]) - st.grain * 2 * bord;
    let c;
    if (Number.isNaN(z)) c = na.map(x => x * gr);
    else {
      const t = Math.min(1, Math.max(0, (z - q1) / (q99 - q1)));
      const l = (st.lum[0] + st.lum[1] * om[p]) * gr;
      c = p0.map((a, k) => (a + (p1[k] - a) * t) * l);
    }
    px[4 * p] = c[0]; px[4 * p + 1] = c[1]; px[4 * p + 2] = c[2]; px[4 * p + 3] = 255;
  }
  cx.putImageData(img, 0, 0);
  return cv;
}

// Hachures : petits traits dans le sens de la plus grande pente, plus épais
// et plus sombres là où la pente est forte (hachures_relief() de fondcarto)
function hachures(mnt, nCote = 240) {
  const { w, h, v, bbox } = mnt;
  const fa = Math.max(1, Math.ceil(Math.max(w, h) / nCote));
  const W = Math.floor(w / fa), Hh = Math.floor(h / fa);
  const m = new Float32Array(W * Hh);
  for (let J = 0; J < Hh; J++) for (let I = 0; I < W; I++) {
    let s = 0, n = 0;
    for (let j = 0; j < fa; j++) for (let i = 0; i < fa; i++) {
      const z = v[(J * fa + j) * w + I * fa + i]; if (!Number.isNaN(z)) { s += z; n++; }
    }
    m[J * W + I] = n ? s / n : NaN;
  }
  const cel = (bbox.xmax - bbox.xmin) / w * fa;
  const cand = [];
  for (let J = 1; J < Hh - 1; J++) for (let I = 1; I < W - 1; I++) {
    const g = (a, b) => m[(J + b) * W + I + a];
    const vals = [g(-1, -1), g(0, -1), g(1, -1), g(-1, 0), g(1, 0), g(-1, 1), g(0, 1), g(1, 1)];
    if (vals.some(Number.isNaN) || Number.isNaN(g(0, 0))) continue;
    const [a, b, c, dd, f, gg, hh, k] = vals;
    const dzdx = ((c + 2 * f + k) - (a + 2 * dd + gg)) / (8 * cel);
    const dzdy = ((a + 2 * b + c) - (gg + 2 * hh + k)) / (8 * cel);
    const pente = Math.hypot(dzdx, dzdy);
    cand.push([I, J, pente, dzdx, dzdy]);
  }
  if (cand.length < 10) return [];
  const ps = cand.map(c => c[2]).sort((a, b) => a - b);
  // pente de référence : au moins 18 % ; un relief presque plat (plaine,
  // ville) n'a donc presque pas de hachures, comme sur les cartes anciennes
  const ref = Math.max(ps[Math.floor(0.97 * ps.length)], 0.18);
  if (!(ref > 0)) return [];
  const rnd = alea(1789);
  const out = [];
  for (const [I, J, pente, dzdx, dzdy] of cand) {
    const t = Math.min(1, pente / ref);
    if (t <= 0.15) continue;
    const x = bbox.xmin + (I * fa + fa / 2) / w * (bbox.xmax - bbox.xmin) + (rnd() - 0.5) * 0.6 * cel;
    const y = bbox.ymax - (J * fa + fa / 2) / h * (bbox.ymax - bbox.ymin) + (rnd() - 0.5) * 0.6 * cel;
    const Lg = cel * (0.7 + 0.6 * t) / 2;
    const ux = -dzdx / pente, uy = -dzdy / pente;
    out.push({ x0: x - ux * Lg, y0: y - uy * Lg, x1: x + ux * Lg, y1: y + uy * Lg,
      c: t < 0.3 ? 0 : t < 0.5 ? 1 : t < 0.75 ? 2 : 3 });
  }
  return out;
}

// Lignes d'eau : isolignes de la distance à la terre (terre = MNT renseigné)
function lignesEau(mnt, cote, n = 8) {
  const { w, h, v, bbox } = mnt;
  const f = Math.max(1, Math.round(Math.max(w, h) / 500));
  const W = Math.floor(w / f), H = Math.floor(h / f);
  const terre = new Uint8Array(W * H);
  let nMer = 0;
  for (let J = 0; J < H; J++) for (let I = 0; I < W; I++) {
    let t = 0;
    for (let j = 0; j < f && !t; j++) for (let i = 0; i < f; i++) if (!Number.isNaN(v[(J * f + j) * w + I * f + i])) { t = 1; break; }
    terre[J * W + I] = t; if (!t) nMer++;
  }
  if (nMer < 20 || nMer === W * H) return [];
  const cel = (bbox.xmax - bbox.xmin) / w * f;
  // îlots et rochers ignorés : on « érode » puis « dilate » la terre
  const ouvrir = (src, r) => morpho(morpho(src, W, H, r, false), W, H, r, true);
  const t2 = ouvrir(terre, 2);
  // distance (chanfrein 3-4) à la terre, en cellules
  const D = new Float32Array(W * H);
  for (let p = 0; p < D.length; p++) D[p] = t2[p] ? 0 : 1e9;
  const pass = (I, J) => {
    const p = J * W + I; let d = D[p];
    for (const [di, dj, c] of [[-1, 0, 1], [0, -1, 1], [-1, -1, 1.414], [1, -1, 1.414]]) {
      const i = I + di, j = J + dj; if (i < 0 || j < 0 || i >= W) continue;
      d = Math.min(d, D[j * W + i] + c);
    }
    D[p] = d;
  };
  const pass2 = (I, J) => {
    const p = J * W + I; let d = D[p];
    for (const [di, dj, c] of [[1, 0, 1], [0, 1, 1], [1, 1, 1.414], [-1, 1, 1.414]]) {
      const i = I + di, j = J + dj; if (i < 0 || i >= W || j >= H) continue;
      d = Math.min(d, D[j * W + i] + c);
    }
    D[p] = d;
  };
  for (let J = 0; J < H; J++) for (let I = 0; I < W; I++) pass(I, J);
  for (let J = H - 1; J >= 0; J--) for (let I = W - 1; I >= 0; I--) pass2(I, J);
  // lissage de la distance (deux flous 3 x 3) : lignes moins anguleuses
  for (let it = 0; it < 2; it++) {
    const T = Float32Array.from(D);
    for (let J = 1; J < H - 1; J++) for (let I = 1; I < W - 1; I++) {
      if (!D[J * W + I]) continue;
      let s2 = 0;
      for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) s2 += T[(J + j) * W + I + i];
      D[J * W + I] = s2 / 9;
    }
  }
  const pas = cote / 260 / cel;
  const seuils = []; let acc = 0;
  for (let i = 0; i < n; i++) { acc += pas * 1.15 ** i; seuils.push(acc); }
  const X = I => bbox.xmin + (I + 0.5) * cel, Y = J => bbox.ymax - (J + 0.5) * cel;
  return seuils.map(s => marchingSquares(D, W, H, s, X, Y));
}

function morpho(src, W, H, r, dilate) {
  const out = new Uint8Array(W * H);
  for (let J = 0; J < H; J++) for (let I = 0; I < W; I++) {
    let res = dilate ? 0 : 1;
    for (let j = -r; j <= r && res === (dilate ? 0 : 1); j++) for (let i = -r; i <= r; i++) {
      const a = Math.min(W - 1, Math.max(0, I + i)), b = Math.min(H - 1, Math.max(0, J + j));
      const val = src[b * W + a];
      if (dilate && val) { res = 1; break; }
      if (!dilate && !val) { res = 0; break; }
    }
    out[J * W + I] = res;
  }
  return out;
}

function marchingSquares(D, W, H, s, X, Y) {
  const segs = [];
  const interp = (a, b, va, vb) => a + (b - a) * (s - va) / (vb - va);
  for (let J = 0; J < H - 1; J++) for (let I = 0; I < W - 1; I++) {
    const a = D[J * W + I], b = D[J * W + I + 1], c = D[(J + 1) * W + I + 1], d = D[(J + 1) * W + I];
    const k = (a > s) * 8 + (b > s) * 4 + (c > s) * 2 + (d > s);
    if (k === 0 || k === 15) continue;
    const top = [X(interp(I, I + 1, a, b)), Y(J)], right = [X(I + 1), Y(interp(J, J + 1, b, c))];
    const bottom = [X(interp(I, I + 1, d, c)), Y(J + 1)], left = [X(I), Y(interp(J, J + 1, a, d))];
    const add = (p, q) => segs.push([p[0], p[1], q[0], q[1]]);
    switch (k) {
      case 1: case 14: add(left, bottom); break;
      case 2: case 13: add(bottom, right); break;
      case 3: case 12: add(left, right); break;
      case 4: case 11: add(top, right); break;
      case 5: add(left, top); add(bottom, right); break;
      case 6: case 9: add(top, bottom); break;
      case 7: case 8: add(left, top); break;
      case 10: add(top, right); add(left, bottom); break;
    }
  }
  return segs;
}

// --- semis de points dans des polygones (forêts, pointillé) -----------------
function masqueRaster(rings, bbox, px) {
  const L = bbox.xmax - bbox.xmin, H = bbox.ymax - bbox.ymin, s = px / Math.max(L, H);
  const w = Math.ceil(L * s), h = Math.ceil(H * s);
  const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
  const cx = cv.getContext('2d');
  cx.beginPath();
  for (const r of rings) {
    r.forEach((c, i) => { const x = (c[0] - bbox.xmin) * s, y = (bbox.ymax - c[1]) * s; i ? cx.lineTo(x, y) : cx.moveTo(x, y); });
    cx.closePath();
  }
  cx.fillStyle = '#000'; cx.fill('evenodd');
  const d = cx.getImageData(0, 0, w, h).data;
  return { w, h, s, bbox, dedans: (x, y) => {
    const i = Math.floor((x - bbox.xmin) * s), j = Math.floor((bbox.ymax - y) * s);
    return i >= 0 && j >= 0 && i < w && j < h && d[4 * (j * w + i) + 3] > 127;
  } };
}

function semis(masque, bbox, ecart, jit, rnd, maxN) {
  // compte approximatif pour limiter le nombre de points
  let n = 0;
  const pasT = ecart;
  for (let y = bbox.ymin; y < bbox.ymax; y += pasT * 4) for (let x = bbox.xmin; x < bbox.xmax; x += pasT * 4) if (masque.dedans(x, y)) n += 16;
  if (n > maxN) ecart *= Math.sqrt(n / maxN);
  const p = [];
  const dy = ecart * Math.sqrt(3) / 2;
  let ligne = 0;
  for (let y = bbox.ymin; y < bbox.ymax; y += dy, ligne++) {
    for (let x = bbox.xmin + (ligne % 2) * ecart / 2; x < bbox.xmax; x += ecart) {
      if (!masque.dedans(x, y)) continue;
      p.push([x + (rnd() - 0.5) * 2 * jit * ecart, y + (rnd() - 0.5) * 2 * jit * ecart]);
    }
  }
  return { p, ecart };
}

// îlot rouge « à la Cassini » autour d'un chef-lieu (forme stable par nom)
function ilot(v, cote) {
  const pop = v.pop || 20000;
  const r = Math.max(1300 * Math.min(Math.sqrt(pop / 30000), 3), cote / 110) * (/^pr[ée]f/i.test(v.statut) ? 1.3 : 1);
  const rnd = alea(graineTexte(v.nom));
  const n = 14;
  const a = Array.from({ length: n }, () => rnd() * 2 * Math.PI).sort((x, y) => x - y);
  let rr = a.map(() => r * (0.65 + 0.5 * rnd()));
  rr = rr.map((x, i) => (x + rr[(i + 1) % n] + rr[(i + n - 1) % n]) / 3);
  return a.map((t, i) => [v.x + rr[i] * Math.cos(t), v.y + rr[i] * Math.sin(t) * 0.85]);
}

// église (clocher à flèche et croix, nef) entourée de deux maisons
const FORMES_EGLISE = [
  [[-0.30, 0], [-0.12, 0], [-0.12, 0.55], [-0.30, 0.55]],
  [[-0.33, 0.55], [-0.09, 0.55], [-0.21, 0.85]],
  [[-0.12, 0], [0.25, 0], [0.25, 0.30], [-0.12, 0.30]],
  [[-0.12, 0.30], [0.25, 0.30], [0.20, 0.42], [-0.12, 0.42]],
  [[0.33, 0], [0.58, 0], [0.58, 0.20], [0.455, 0.33], [0.33, 0.20]],
  [[-0.62, 0], [-0.40, 0], [-0.40, 0.17], [-0.51, 0.28], [-0.62, 0.17]],
];
function dessinerEglises(ctx, pts, s, st, lw) {
  ctx.beginPath();
  for (const [x, y] of pts) for (const f of FORMES_EGLISE) {
    f.forEach(([a, b], i) => i ? ctx.lineTo(x + a * s, y - b * s) : ctx.moveTo(x + a * s, y - b * s));
    ctx.closePath();
  }
  ctx.fillStyle = st.papier; ctx.fill();
  ctx.strokeStyle = st.encre; ctx.lineWidth = Math.max(0.6, s * 0.035); ctx.lineJoin = 'miter'; ctx.stroke();
  ctx.beginPath();
  for (const [x, y] of pts) {
    ctx.moveTo(x - 0.21 * s, y - 0.85 * s); ctx.lineTo(x - 0.21 * s, y - 1.05 * s);
    ctx.moveTo(x - 0.26 * s, y - 0.95 * s); ctx.lineTo(x - 0.16 * s, y - 0.95 * s);
  }
  ctx.stroke();
}

// --- habillage ----------------------------------------------------------------
function boiteHabillage(ctx, st, r, mm) {
  ctx.fillStyle = rgba(st.papier, 0.85); ctx.strokeStyle = 'rgba(153,153,153,0.9)'; ctx.lineWidth = Math.max(0.6, 0.15 * mm);
  ctx.fillRect(r.x0, r.y0, r.x1 - r.x0, r.y1 - r.y0); ctx.strokeRect(r.x0, r.y0, r.x1 - r.x0, r.y1 - r.y0);
}

function dessinerEchelle(ctx, st, { ox, oy, mw, mh, mm, s, L }) {
  const cible = L * 0.22;
  const base = 10 ** Math.floor(Math.log10(cible));
  const km = [1, 2, 5, 10].map(k => k * base).filter(x => x <= cible).pop() || base;
  const lg = km * s, ht = 1.4 * mm, pad = 3 * mm;
  const r = { x0: ox + 3 * mm, y0: oy + mh - 3 * mm - 12 * mm, x1: ox + 3 * mm + lg + 2 * pad, y1: oy + mh - 3 * mm };
  boiteHabillage(ctx, st, r, mm);
  const bx = r.x0 + pad, by = r.y1 - pad - ht;
  ctx.fillStyle = st.encre; ctx.fillRect(bx, by, lg / 2, ht);
  ctx.fillStyle = st.papier; ctx.fillRect(bx + lg / 2, by, lg / 2, ht);
  ctx.strokeStyle = st.encre; ctx.lineWidth = Math.max(0.6, 0.25 * mm); ctx.strokeRect(bx, by, lg, ht);
  ctx.fillStyle = st.encre; ctx.font = `${3.3 * mm}px ${st.police}`; ctx.textBaseline = 'bottom';
  ctx.textAlign = 'center';
  const lib = km >= 1000 ? `${km / 1000} km` : `${km} m`;
  ctx.fillText('0', bx, by - 0.8 * mm); ctx.fillText(lib, bx + lg, by - 0.8 * mm);
  return r;
}

function dessinerNord(ctx, st, { ox, oy, mm }) {
  const x = ox + 8 * mm, y = oy + 7 * mm, a = 3.2 * mm;
  ctx.fillStyle = st.encre; ctx.font = `${3.6 * mm}px ${st.police}`; ctx.textAlign = 'center'; ctx.textBaseline = 'bottom';
  ctx.fillText('N', x, y + 0.4 * mm);
  ctx.beginPath(); ctx.moveTo(x, y + 0.8 * mm); ctx.lineTo(x + a * 0.45, y + a * 2.4); ctx.lineTo(x, y + a * 1.9); ctx.closePath(); ctx.fill();
  ctx.beginPath(); ctx.moveTo(x, y + 0.8 * mm); ctx.lineTo(x - a * 0.45, y + a * 2.4); ctx.lineTo(x, y + a * 1.9); ctx.closePath();
  ctx.strokeStyle = st.encre; ctx.lineWidth = Math.max(0.6, 0.2 * mm); ctx.stroke();
  return { x0: x - 4 * mm, x1: x + 4 * mm, y0: y - 4 * mm, y1: y + a * 2.6 };
}

function dessinerLegende(ctx, d, st, { ox, oy, mw, mh, mm, lw, grandes, petites, lacs }) {
  const items = [];
  items.push({ t: 'ligne', c: st.contour, e: 0.6, l: d.zone.titre });
  if (grandes.length || !d.urbain.length) items.push({ t: 'surf', f: st.ville_rouge, c: st.encre, l: 'Villes' });
  if (d.villes.length) items.push({ t: 'eglise', l: 'Bourg, paroisse' });
  if (petites.length) items.push({ t: 'surf', f: rgba(st.urbain, 0.5), c: st.encre, l: 'Hameaux et faubourgs' });
  if (d.sommets.length) items.push({ t: 'tri', l: 'Sommets (altitude en m)' });
  if (d.rivieres.some(r => r.classe === 'principal')) items.push({ t: 'ligne', c: st.riv_principal, e: 0.75, l: 'Cours d’eau principaux' });
  if (d.rivieres.some(r => r.classe === 'riviere')) items.push({ t: 'ligne', c: st.riv, e: 0.4, l: 'Rivières' });
  if (lacs.length) items.push({ t: 'surf', f: st.eau, c: st.riv, l: 'Plans d’eau' });
  if (d.forets.length) items.push({ t: 'arbres', l: 'Forêts et bois' });
  if (d.routes.length) items.push({ t: 'ligne', c: st.route, e: 0.5, l: 'Routes principales' });
  const fs = 3.1 * mm, lh = fs * 1.35, sw = 7 * mm, pad = 2.5 * mm;
  ctx.font = `${fs}px ${st.police}`;
  const larg = Math.min(mw * 0.45, Math.max(...items.map(i => ctx.measureText(i.l).width)) + sw + 3 * pad);
  const r = { x1: ox + mw - 3 * mm, x0: ox + mw - 3 * mm - larg, y0: oy + 3 * mm, y1: oy + 3 * mm + items.length * lh + 2 * pad };
  boiteHabillage(ctx, st, r, mm);
  items.forEach((it, k) => {
    const y = r.y0 + pad + lh * (k + 0.5), x = r.x0 + pad;
    ctx.save();
    if (it.t === 'ligne') { ctx.strokeStyle = it.c; ctx.lineWidth = lw(it.e); ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + sw, y); ctx.stroke(); }
    if (it.t === 'surf') { ctx.fillStyle = it.f; ctx.strokeStyle = it.c; ctx.lineWidth = lw(0.2); ctx.fillRect(x, y - fs * 0.38, sw, fs * 0.76); ctx.strokeRect(x, y - fs * 0.38, sw, fs * 0.76); }
    if (it.t === 'tri') { const a = 1.1 * mm; ctx.fillStyle = st.encre; ctx.beginPath(); ctx.moveTo(x + sw / 2, y - a); ctx.lineTo(x + sw / 2 + a, y + a * 0.7); ctx.lineTo(x + sw / 2 - a, y + a * 0.7); ctx.fill(); }
    if (it.t === 'eglise') dessinerEglises(ctx, [[x + sw / 2, y + fs * 0.45]], fs * 1.05, st, lw);
    if (it.t === 'arbres') {
      ctx.fillStyle = rgba(st.foret, 0.3); ctx.fillRect(x, y - fs * 0.38, sw, fs * 0.76);
      ctx.fillStyle = st.foret; ctx.strokeStyle = st.encre; ctx.lineWidth = 0.6;
      for (let i = 0; i < 4; i++) { ctx.beginPath(); ctx.arc(x + sw * (0.14 + 0.24 * i), y + (i % 2 ? 0.15 : -0.12) * fs, fs * 0.16, 0, 7); ctx.fill(); ctx.stroke(); }
    }
    ctx.restore();
    ctx.fillStyle = st.encre; ctx.font = `${fs}px ${st.police}`; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
    let l = it.l;
    while (ctx.measureText(l).width > larg - sw - 3 * pad && l.length > 4) l = l.slice(0, -2) + '…';
    ctx.fillText(l, x + sw + pad, y);
  });
  return r;
}

// --- vieillissement de toute la carte (texture_vieillissement()) --------------
function vieillir(ctx, W, H, force, papier, pliures) {
  const px = 1400;
  const nc = W >= H ? px : Math.round(px * W / H), nr = W >= H ? Math.round(px * H / W) : px;
  const rnd = alea(1951);
  const d = Math.min(nr, nc);
  const b4 = bruitLisse(nc, nr, 4, rnd), b14 = bruitLisse(nc, nr, 14, rnd);
  const b6 = bruitLisse(nc, nr, 6, rnd), b25 = bruitLisse(nc, nr, 25, rnd), b12 = bruitLisse(nc, nr, 12, rnd);
  const b7 = bruitLisse(nc, nr, 7, rnd), b30 = pliures ? bruitLisse(nc, nr, 30, rnd) : null;
  const taches = Array.from({ length: Math.round(30 * force) }, () => {
    const cx = rnd(), cy = rnd();
    const r = (0.002 + 0.01 * rnd()) * (1 + 2 * beta16(rnd));
    return { cx, cy, r, a: 0.1 + 0.2 * rnd() };
  });
  const acx = 0.6 + 0.25 * rnd(), acy = 0.15 + 0.25 * rnd(), ar = 0.07 + 0.04 * rnd();
  const brun = hex('#6B4A1E'), pap = hex(papier);
  const cvJ = document.createElement('canvas'); cvJ.width = nc; cvJ.height = nr;
  const cvD = document.createElement('canvas'); cvD.width = nc; cvD.height = nr;
  const iJ = cvJ.getContext('2d').createImageData(nc, nr), iD = cvD.getContext('2d').createImageData(nc, nr);
  const ep = 1.6 / d;
  for (let j = 0; j < nr; j++) {
    const yy = j / (nr - 1);
    for (let i = 0; i < nc; i++) {
      const xx = i / (nc - 1), p = j * nc + i;
      let jaune = 0.07 * Math.max(0, b4[p] + 0.3) + 0.03 * Math.max(0, b14[p]);
      const bord = Math.max(Math.abs(2 * xx - 1), Math.abs(2 * yy - 1));
      jaune += 0.16 * bord ** 8 + 0.05 * bord ** 3;
      for (const t of taches) {
        const dx = (xx - t.cx) * nc / d, dy = (yy - t.cy) * nr / d;
        const d2 = dx * dx + dy * dy;
        if (d2 < 25 * t.r * t.r) jaune += t.a * Math.exp(-d2 / (2 * t.r * t.r));
      }
      const dist = Math.hypot((xx - acx) * nc / d, (yy - acy) * nr / d) * (1 + 0.12 * b6[p] + 0.04 * b25[p]);
      const bris = Math.max(0, Math.min(1, 0.6 + 0.6 * b12[p]));
      jaune += 0.09 * bris * Math.exp(-(((dist - ar) / 0.005) ** 2)) + 0.03 / (1 + Math.exp(-(ar - dist) / 0.01));
      let delave = 0.22 * Math.max(0, b7[p] - 0.5);
      if (pliures) {
        let sombre = 0, clair = 0;
        for (const u of [xx - 1 / 3, xx - 2 / 3, yy - 0.5]) {
          sombre += Math.exp(-((u / ep) ** 2));
          clair += Math.exp(-(((u - 2.2 * ep) / (1.6 * ep)) ** 2));
        }
        const usure = Math.max(0.2, 0.75 + 0.25 * b30[p]);
        jaune += 0.22 * sombre * usure;
        delave += 0.35 * clair * usure + 0.25 * Math.exp(-((xx - 1 / 3) ** 2 + (yy - 0.5) ** 2) / 0.0006) +
          0.25 * Math.exp(-((xx - 2 / 3) ** 2 + (yy - 0.5) ** 2) / 0.0006);
      }
      const g = gauss(rnd);
      jaune += 0.035 * Math.max(0, g); delave += 0.03 * Math.max(0, -g);
      const aj = Math.max(0, Math.min(0.45, 0.8 * force * jaune)), ad = Math.max(0, Math.min(0.5, force * delave));
      iJ.data.set([brun[0], brun[1], brun[2], aj * 255], 4 * p);
      iD.data.set([pap[0], pap[1], pap[2], ad * 255], 4 * p);
    }
  }
  cvJ.getContext('2d').putImageData(iJ, 0, 0); cvD.getContext('2d').putImageData(iD, 0, 0);
  ctx.save(); ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(cvJ, 0, 0, W, H); ctx.drawImage(cvD, 0, 0, W, H);
  ctx.restore();
}
// tirage approché d'une loi beta(1, 6)
function beta16(rnd) { return 1 - Math.pow(rnd(), 1 / 6); }
