// Recherche d'un territoire : commune, département, PNR ou parc national.
// Les listes courtes (départements, parcs) sont téléchargées une fois, sans
// géométrie ; les communes sont cherchées à la frappe.
import { wfs } from './ign.js';
import { choisirCrs } from './geo.js';

const ADMIN = 'LIMITES_ADMINISTRATIVES_EXPRESS.LATEST:';
const cqlTexte = s => "'" + String(s).replace(/'/g, "''") + "'";
export const normaliser = s => String(s).normalize('NFD').replace(/[̀-ͯ]/g, '')
  .replace(/œ/g, 'oe').toLowerCase().replace(/[-'’]/g, ' ').replace(/\s+/g, ' ').trim();

// listes chargées une seule fois, sans lien avec une frappe en cours (une
// frappe plus récente ne doit pas annuler ce chargement partagé)
let listes = null;
function chargerListes() {
  if (!listes) listes = chargerListesIGN().catch(e => { listes = null; throw e; });
  return listes;
}
async function chargerListesIGN() {
  const [deps, pnr, pn] = await Promise.all([
    wfs(ADMIN + 'departement', { props: ['nom_officiel', 'code_insee'] }),
    wfs('patrinat_pnr:pnr', { props: ['nom_site'] }).catch(() => []),
    wfs('patrinat_pn:parc_national', { props: ['nom_site'] }).catch(() => []),
  ]);
  let l = [
    ...deps.map(f => ({ type: 'dep', nom: f.properties.nom_officiel, code: f.properties.code_insee,
      libelle: `${f.properties.nom_officiel} (${f.properties.code_insee})`, sous: 'Département' })),
    ...pnr.map(f => ({ type: 'pnr', nom: f.properties.nom_site, libelle: f.properties.nom_site, sous: 'Parc naturel régional' })),
    ...pn.map(f => ({ type: 'pn', nom: f.properties.nom_site, libelle: f.properties.nom_site, sous: 'Parc national' })),
  ];
  l.forEach(x => { x.cle = normaliser(x.libelle); });
  return l;
}
// projection locale (comme crs_local() de fondcarto) : d'après le code du
// département, ou le nom du parc
export function crsPour(choix) {
  const dep = String(choix.dep || choix.code || '');
  const parDep = { 971: 5490, 972: 5490, 973: 2972, 974: 2975, 976: 4471 }[dep.slice(0, 3)];
  if (parDep) return parDep;
  if (choix.type === 'pnr' || choix.type === 'pn') {
    if (/Guadeloupe|Martinique/i.test(choix.nom)) return 5490;
    if (/Guyane/i.test(choix.nom)) return 2972;
    if (/R[ée]union/i.test(choix.nom)) return 2975;
  }
  return 2154;
}

// Propositions pour un texte saisi (au plus 12)
export async function chercher(texte, signal) {
  const q = normaliser(texte);
  if (q.length < 2) return [];
  // listes et communes demandées en parallèle
  const brut = texte.trim();
  const cql = /^\d[\dAB]\d{3}$/i.test(brut) ? `code_insee=${cqlTexte(brut.toUpperCase())}` :
    `nom_officiel ILIKE ${cqlTexte(brut.replace(/[%_]/g, '') + '%')}`;
  const [rl, rc] = await Promise.allSettled([
    chargerListes(),
    wfs(ADMIN + 'commune', {
      cql, props: ['nom_officiel', 'code_insee', 'code_insee_du_departement', 'population'],
      tri: 'population DESC', max: 8, signal,
    }),
  ]);
  if (signal?.aborted) throw new Error('Annulé');
  // ni les listes ni les communes : le service IGN est injoignable
  if (rl.status === 'rejected' && rc.status === 'rejected') throw rc.reason;
  const mots = q.split(' ');
  const proches = (rl.value || []).filter(x => mots.every(m => x.cle.includes(m)) || x.code === brut)
    .sort((a, b) => (b.cle.startsWith(q) - a.cle.startsWith(q)));
  const communes = (rc.value || []).filter(f => !/^97[578]/.test(f.properties.code_insee_du_departement || ''))
    .map(f => ({ type: 'commune', dep: f.properties.code_insee_du_departement, nom: f.properties.nom_officiel, code: f.properties.code_insee,
      libelle: `${f.properties.nom_officiel} (${f.properties.code_insee_du_departement})`,
      sous: `Commune, ${Number(f.properties.population || 0).toLocaleString('fr-FR')} hab.` }));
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
  choisirCrs(crsPour(choix));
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
