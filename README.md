# cartes-vintage

Cartes de style ancien (Cassini) générées dans le navigateur à partir des
données de l'IGN.

**Démo :** https://tfeuillet.github.io/cartes-vintage/

## Fonctionnalités

- Choix du territoire : commune, département, parc naturel régional ou parc national
- Style Cassini : relief en hachures, lignes d'eau côtières, forêts en arbres,
  villes et bourgs, sommets, légende, échelle
- Vieillissement du papier réglable, pliures en option
- Export PNG (1600, 2400 ou 3600 px)

Le calcul se fait entièrement côté client : les données sont lues directement
sur la Géoplateforme IGN, sans serveur intermédiaire.

## Données

- Relief : RGE ALTI (IGN, WMS-R)
- Hydrographie, végétation, bâti, routes, sommets : BD TOPO (IGN, WFS)
- Limites administratives : ADMIN EXPRESS (IGN, WFS)
- Parcs : PatriNat (OFB, MNHN)

Licence ouverte Etalab 2.0. Projection Lambert-93 en métropole, UTM local en outre-mer
(Guadeloupe, Martinique, Guyane, La Réunion, Mayotte). Les trous du RGE ALTI sont
comblés avec les Terrain Tiles (AWS Open Data).

## Utilisation en local

```
python3 -m http.server 8000
```

puis ouvrir http://localhost:8000. Les paramètres `?demo` et `?demo=cote`
affichent une démonstration avec des données fictives.

## Structure

```
index.html, style.css
js/geo.js         projection Lambert-93, géométries
js/ign.js         accès aux services WFS et WMS-R de l'IGN
js/territoire.js  recherche des territoires
js/donnees.js     téléchargement des couches
js/rendu.js       rendu de la carte
js/demo.js        données de démonstration
fonts/            IM FELL English (SIL Open Font License)
```

## Voir aussi

[fondcarto](https://github.com/tfeuillet/fondcarto), package R équivalent.

## Auteur

Thierry Feuillet
