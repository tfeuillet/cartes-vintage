// Recherche d'un territoire : commune, département, PNR ou parc national.
// Les listes courtes (départements, parcs) sont téléchargées une fois, sans
// géométrie ; les communes sont cherchées à la frappe.
import { wfs } from './ign.js';

const ADMIN = 'LIMITES_ADMINISTRATIVES_EXPRESS.LATEST:';
const cqlTexte = s => "'" + String(s).replace(/'/g, "''") + "'";
export const normaliser = s => String(s).normalize('NFD').replace(/[̀-ͯ]/g, '')
  .replace(/œ/g, 'oe').toLowerCase().replace(/[-'’]/g, ' ').replace(/\s+/g, ' ').trim();

let listes = null;
const OUTREMER = /Martinique|Guyane|R[ée]union|Guadeloupe|Mayotte/i;
async function chargerListes(signal) {
  if (listes) return listes;
  const [deps, pnr, pn] = await Promise.all([
    wfs(ADMIN + 'departement', { props: ['nom_officiel', 'code_insee'], signal }),
    wfs('patrinat_pnr:pnr', { props: ['nom_site'], signal }).catch(() => []),
    wfs('patrinat_pn:parc_national', { props: ['nom_site'], signal }).catch(() => []),
  ]);
  listes = [
    ...deps.map(f => ({ type: 'dep', nom: f.properties.nom_officiel, code: f.properties.code_insee,
      libelle: `${f.properties.nom_officiel} (${f.properties.code_insee})`, sous: 'Département' })),
    ...pnr.map(f => ({ type: 'pnr', nom: f.properties.nom_site, libelle: f.properties.nom_site, sous: 'Parc naturel régional' })),
    ...pn.map(f => ({ type: 'pn', nom: f.properties.nom_site, libelle: f.properties.nom_site, sous: 'Parc national' })),
  ];
  // prototype : métropole seulement (Lambert-93)
  listes = listes.filter(l => !OUTREMER.test(l.nom) && !/^97/.test(l.code || ''));
  listes.forEach(l => { l.cle = normaliser(l.libelle); });
  return listes;
}

// Propositions pour un texte saisi (au plus 12)
export async function chercher(texte, signal) {
  const q = normaliser(texte);
  if (q.length < 2) return [];
  const l = await chargerListes(signal);
  const mots = q.split(' ');
  const proches = l.filter(x => mots.every(m => x.cle.includes(m)) || x.code === texte.trim())
    .sort((a, b) => (b.cle.startsWith(q) - a.cle.startsWith(q)));
  let communes = [];
  try {
    const brut = texte.trim();
    const cql = /^\d[\dAB]\d{3}$/i.test(brut) ? `code_insee=${cqlTexte(brut.toUpperCase())}` :
      `nom_officiel ILIKE ${cqlTexte(brut.replace(/[%_]/g, '') + '%')}`;
    communes = (await wfs(ADMIN + 'commune', {
      cql, props: ['nom_officiel', 'code_insee', 'code_insee_du_departement', 'population'],
      tri: 'population DESC', max: 8, signal,
    })).filter(f => !/^97/.test(f.properties.code_insee_du_departement || '')).map(f => ({ type: 'commune', nom: f.properties.nom_officiel, code: f.properties.code_insee,
      libelle: `${f.properties.nom_officiel} (${f.properties.code_insee_du_departement})`,
      sous: `Commune, ${Number(f.properties.population || 0).toLocaleString('fr-FR')} hab.` }));
  } catch (e) { if (signal?.aborted) throw e; }
  return [...proches.slice(0, 6), ...communes].slice(0, 12);
}

// Géométrie du territoire choisi (Lambert-93)
export async function geometrie(choix, signal) {
  const req = {
    dep: [ADMIN + 'departement', `code_insee=${cqlTexte(choix.code)}`],
    commune: [ADMIN + 'commune', `code_insee=${cqlTexte(choix.code)}`],
    pnr: ['patrinat_pnr:pnr', `nom_site=${cqlTexte(choix.nom)}`],
    pn: ['patrinat_pn:parc_national', `nom_site=${cqlTexte(choix.nom)}`],
  }[choix.type];
  const f = await wfs(req[0], { cql: req[1], signal });
  if (!f.length) throw new Error(`Territoire introuvable : ${choix.libelle}`);
  const titre = choix.type === 'pnr' ? `Parc naturel régional ${avecArticle(choix.nom)}` :
    choix.type === 'pn' ? `Parc national ${avecArticle(choix.nom)}` : choix.nom;
  return { ...choix, titre, geom: fusionGeom(f.map(x => x.geometry)) };
}

function avecArticle(nom) {
  if (/^(du|de|des|d'|d’)\s?/i.test(nom)) return nom;
  return /^[aeiouyéèêâîôh]/i.test(nom) ? `d'${nom}` : `de ${nom}`;
}

function fusionGeom(gs) {
  const polys = [];
  for (const g of gs) {
    if (g?.type === 'Polygon') polys.push(g.coordinates);
    else if (g?.type === 'MultiPolygon') polys.push(...g.coordinates);
  }
  return { type: 'MultiPolygon', coordinates: polys };
}
