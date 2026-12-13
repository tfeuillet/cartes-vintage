// Interface : recherche du territoire, téléchargement, rendu, export PNG.
import { chercher, geometrie } from './territoire.js';
import { getCarto } from './donnees.js';
import { dessinerCarte, reglagesParDefaut } from './rendu.js';

const $ = id => document.getElementById(id);
const champ = $('recherche'), liste = $('propositions'), journal = $('journal');
const canvas = $('carte');
let choix = null, donnees = null, cleDonnees = null, ctrl = null, ctrlRecherche = null, minuterie;

const log = msg => {
  const lignes = journal.textContent.split('\n').filter(Boolean);
  // une ligne par couche : on remplace la précédente du même nom
  const cle = msg.split(' : ')[0];
  const i = lignes.findIndex(l => l.split(' : ')[0] === cle);
  if (i >= 0) lignes[i] = msg; else lignes.push(msg);
  journal.textContent = lignes.join('\n');
  journal.scrollTop = journal.scrollHeight;
};

// --- recherche ---------------------------------------------------------------
champ.addEventListener('input', () => {
  clearTimeout(minuterie);
  minuterie = setTimeout(async () => {
    ctrlRecherche?.abort();
    const ctrlLocal = ctrlRecherche = new AbortController();
    try {
      const res = await chercher(champ.value, ctrlLocal.signal);
      if (!ctrlLocal.signal.aborted) { afficherPropositions(res); if (!choix) $('choisi').textContent = ''; }
    } catch (e) {
      // une recherche remplacée par une frappe plus récente n'est pas une erreur
      if (!ctrlLocal.signal.aborted) { console.error(e); $('choisi').textContent = `Recherche impossible : ${e.message}. ${aideCors()}`; }
    }
  }, 250);
});
champ.addEventListener('keydown', e => {
  const items = [...liste.children];
  const k = items.findIndex(li => li.getAttribute('aria-selected') === 'true');
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault();
    const n = (k + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
    items.forEach((li, i) => li.setAttribute('aria-selected', i === n));
  } else if (e.key === 'Enter' && items.length) {
    e.preventDefault(); items[Math.max(0, k)].click();
  } else if (e.key === 'Escape') liste.hidden = true;
});
document.addEventListener('click', e => { if (!liste.contains(e.target) && e.target !== champ) liste.hidden = true; });

function afficherPropositions(res) {
  liste.innerHTML = '';
  for (const r of res) {
    const li = document.createElement('li');
    li.innerHTML = `${echap(r.libelle)}<small>${echap(r.sous)}</small>`;
    li.addEventListener('click', () => choisir(r));
    liste.append(li);
  }
  liste.hidden = !res.length;
}
const echap = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

function choisir(r) {
  choix = r; liste.hidden = true;
  champ.value = r.libelle;
  $('choisi').textContent = r.sous;
  $('titre').value = '';                      // le titre suit le nouveau territoire
  $('titre').placeholder = r.type === 'pnr' ? `Parc naturel régional…` : r.nom;
  $('dessiner').disabled = false;
}

// --- options -----------------------------------------------------------------
$('vieux').addEventListener('input', () => { $('vieux_val').textContent = $('vieux').value; });
for (const id of ['vieux', 'pliures', 'titre', 'taille', 'style'])
  $(id).addEventListener('change', () => { if (donnees && cleDonnees === cle()) rendre(); });
const cle = () => choix && `${choix.type}:${choix.code || choix.nom}`;

// --- dessin --------------------------------------------------------------------
$('dessiner').addEventListener('click', async () => {
  if (!choix) return;
  ctrl?.abort(); ctrl = new AbortController();
  const bouton = $('dessiner');
  bouton.disabled = true; $('telecharger').disabled = true;
  journal.textContent = '';
  const t0 = performance.now();
  try {
    if (cleDonnees !== cle()) {
      avance(0.02, 'Contour du territoire…');
      log('territoire : contour…');
      const zone = choix.demo ? choix.zone : await geometrie(choix, ctrl.signal);
      log('territoire : ok');
      avance(0.06, 'Téléchargement des données IGN…');
      const progres = (n, total, nom) => avance(0.06 + 0.8 * n / total, `Données IGN : ${n}/${total} couches (${nom} reçu)`);
      donnees = choix.demo ? await choix.donnees(zone, log) : await getCarto(zone, { signal: ctrl.signal, log, progres });
      cleDonnees = cle();
      afficherReglages(reglagesParDefaut(donnees));
    }
    await rendre();
    log(`terminé en ${((performance.now() - t0) / 1000).toFixed(1)} s`);
    avance(1, 'Carte prête');
    setTimeout(() => { $('progression').hidden = true; }, 1500);
  } catch (e) {
    console.error(e);
    log(`Erreur : ${e.message}`);
    avance(null, 'Erreur : voir le détail ci-dessous');
    if (/fetch|réseau|NetworkError|Failed/i.test(e.message)) log(aideCors());
  } finally { bouton.disabled = false; }
});

// --- réglages ----------------------------------------------------------------
const champsReglages = () => [...document.querySelectorAll('[data-r]')];
function afficherReglages(r) {
  for (const el of champsReglages()) {
    const k = el.dataset.r;
    if (el.type === 'checkbox') el.checked = !!r[k]; else el.value = r[k];
  }
  majSorties();
}
function lireReglages() {
  if (!donnees) return {};
  const r = {};
  for (const el of champsReglages()) {
    const k = el.dataset.r;
    r[k] = el.type === 'checkbox' ? el.checked : el.type === 'range' ? +el.value : el.value;
  }
  return r;
}
function majSorties() {
  for (const o of document.querySelectorAll('[data-o]')) o.textContent = document.querySelector(`[data-r="${o.dataset.o}"]`).value;
}
let minuterieRendu;
for (const el of champsReglages()) {
  el.addEventListener('input', majSorties);
  el.addEventListener('change', () => {
    if (!donnees || cleDonnees !== cle()) return;
    clearTimeout(minuterieRendu);
    minuterieRendu = setTimeout(() => rendre().catch(e => log(`Erreur : ${e.message}`)), 250);
  });
}

function avance(f, texte) {
  const bloc = $('progression');
  bloc.hidden = false;
  if (f !== null) $('barre').value = f;
  $('etape').textContent = texte;
}

async function rendre() {
  avance(Math.max($('barre').value, 0.88), 'Dessin de la carte…');
  log('dessin : en cours…');
  await new Promise(r => setTimeout(r, 30));     // laisse le navigateur afficher le journal
  await dessinerCarte(canvas, donnees, {
    style: $('style').value,
    largeur: +$('taille').value,
    vieillissement: +$('vieux').value,
    pliures: $('pliures').checked,
    titre: $('titre').value.trim() || undefined,
    reglages: lireReglages(),
  });
  canvas.style.display = 'block'; $('vide').hidden = true;
  $('telecharger').disabled = false;
  log('dessin : ok');
  if ($('barre').value < 1) { avance(1, 'Carte prête'); setTimeout(() => { $('progression').hidden = true; }, 1500); }
}

$('telecharger').addEventListener('click', () => {
  canvas.toBlob(b => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(b);
    a.download = `carte_cassini_${(choix?.nom || 'territoire').normalize('NFD').replace(/[^\w]+/g, '_')}.png`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  }, 'image/png');
});

function aideCors() {
  return 'Le navigateur n\'a pas pu joindre data.geopf.fr (connexion, pare-feu ou serveur IGN momentanément indisponible). Réessayez dans un instant.';
}

// Mode démonstration hors ligne (?demo) : relief réel de secours, couches fictives
if (new URLSearchParams(location.search).has('demo')) {
  import('./demo.js').then(m => { choisir(m.choixDemo()); });
}
