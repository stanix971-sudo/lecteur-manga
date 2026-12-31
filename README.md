# Lecteur Manga

Application perso pour lire des mangas, manhwas et manhuas, suivre ses séries et être prévenu des nouveaux chapitres.

> **Projet personnel de test, en cours de développement.** Les éléments présents dans l'application (titres, couvertures, chapitres, images) ne viennent pas de ce projet : ils proviennent d'autres sites, accessibles publiquement et gratuitement, dont la [liste est plus bas](#sources).

- **Application Android (APK)** : c'est la version principale. Elle charge l'interface publiée sur GitHub Pages, donc chaque modification poussée sur GitHub arrive automatiquement dans l'app, sans réinstaller.
- **Site web** : https://stanix971-sudo.github.io/lecteur-manga/ (même interface). MangaDex bloque la lecture depuis un site tiers dans un navigateur, la lecture complète se fait donc dans l'app Android.

## Installer l'app sur Android

1. Sur le téléphone, ouvrir https://github.com/stanix971-sudo/lecteur-manga/releases/latest
2. Toucher **lecteur-manga.apk** pour le télécharger.
3. Ouvrir le fichier téléchargé. Android demande d'autoriser l'installation depuis le navigateur : accepter, puis **Installer**.
4. Ouvrir **Lecteur Manga** et autoriser les notifications.

## Mises à jour

| Ce qui change | Comment ça arrive sur le téléphone |
| --- | --- |
| Interface, lecteur, fonctionnalités (`web/`) | Automatique : publié sur GitHub Pages en ~1 min, visible à la prochaine ouverture de l'app. |
| Partie native Android (`android-overrides/`, `www/`, `capacitor.config.json`, `package.json`) | Un nouvel APK est construit et publié dans *Releases*. L'app affiche « Nouvelle version » et propose de le télécharger ; l'installer par-dessus garde les données. |

## Fonctionnalités

- Bibliothèque, « Reprendre la lecture », historique, nouveautés.
- Explorer : recherche, populaires, mis à jour, nouveaux, mieux notés, filtres Manga / Manhwa / Manhua.
- Fiche série : suivre, continuer, chapitres par langue (français en priorité), une version par chapitre, marquer comme lu. Elle reste accessible quand le site d'une source est en panne.
- Un même manga présent sur plusieurs sources est regroupé (d'après ses titres) : une seule carte, avec le choix de la **source** et de la **langue** sur la fiche. La lecture reprend au même numéro de chapitre, et le suivi passe sur la source choisie.
- Nouveaux chapitres : pour chaque série suivie, toutes ses sources sont vérifiées et comparées au dernier chapitre lu ; un même numéro n'est annoncé qu'une fois. App fermée, les notifications se limitent à MangaDex, Anime-Sama et FMTeam.
- Lecteur plein écran :
  - modes **Webtoon** (défilement continu), **Manga ←** (droite → gauche), **BD →** (gauche → droite), **Vertical ↓** (page par page) ; mode mémorisé par série, choix automatique (webtoon pour les manhwas) ;
  - zoom par pincement et double-tap, ajustement écran / largeur / hauteur ;
  - zones de tapotement, balayage, curseur de pages, chapitre précédent / suivant, enchaînement automatique ;
  - accès direct à la fiche du manga (bouton ⓘ ou titre), « Retour » ramène à la page en cours ;
  - luminosité, fond noir / gris / blanc, espacement des pages, écran toujours allumé, économie de données ;
  - marges blanches coupées et doubles pages affichées en deux moitiés (page par page) ;
  - pages tournées avec les boutons de volume ;
  - début du chapitre suivant préchargé ;
  - progression enregistrée à la page près.
- Bibliothèque : recherche, rangement « En cours », « À lire », « Terminé », filtre « Du nouveau ».
- Lecture sans connexion : chapitres **MangaDex** téléchargés depuis la fiche d'une série, gérés dans **Téléchargements**. Les téléchargements avancent quand l'app est ouverte.
- Retour possible à la version d'avant le 26/12/2026 (Réglages > **Revenir à la version précédente**), avec les mêmes données. Elle est publiée dans `avant/` par `scripts/version-precedente.sh`.
- Notifications de nouveaux chapitres en arrière-plan (environ toutes les 30 min, selon Android) pour MangaDex, Anime-Sama et FMTeam ; Asura est vérifié à l'ouverture de l'app.
- Synchronisation entre appareils avec un compte Google (Réglages) : historique, page en cours, chapitres lus et séries suivies.
- Avis publics sur chaque série : note sur 5, commentaire et pseudo, signalement et modération (voir [Avis publics](#avis-publics)).
- Contacter le créateur (Réglages) : message privé enregistré dans Firestore (`messages`), lisible seulement par le modérateur, dans Réglages > **Messages reçus**.
- Sauvegarde / restauration des données (Réglages).

## Avis publics

Les avis sont stockés dans Firestore (Firebase, offre gratuite Spark). Le projet `lecteur-manga` est déjà relié (`CONFIG` dans `web/js/reviews.js` ; vide, les avis sont masqués). Pour le refaire avec un autre projet :

1. Sur https://console.firebase.google.com, ajouter Firebase au projet Google Cloud existant.
2. **Authentication** > *Sign-in method* : activer **Anonyme**.
3. **Firestore Database** : créer la base (édition Standard, mode production, région européenne), puis coller `firebase/firestore.rules` dans l'onglet *Règles* et publier.
4. **Paramètres du projet** : ajouter une application Web, puis reporter `projectId` et `apiKey` dans `CONFIG`. Ces deux valeurs sont publiques ; ce sont les règles qui protègent les données.
5. Dans l'app, ouvrir Réglages > **Modération des avis** et copier l'identifiant. Dans Firestore, créer la collection `admins` avec un document vide portant cet identifiant : cet appareil devient modérateur.

Test local, avec les vraies règles : `EMULATOR_JAR=… npm run test:avis` (voir `scripts/e2e/avis.mjs`).

## Sources

Les contenus sont chargés directement depuis ces sites et ne sont pas stockés dans ce dépôt. Le projet n'est affilié à aucun d'eux. Les œuvres appartiennent à leurs auteurs et éditeurs.

| Site | Langue |
| --- | --- |
| [MangaDex](https://mangadex.org) | Plusieurs langues, API officielle |
| [Anime-Sama](https://anime-sama.tv) | Français |
| [FMTeam](https://fmteam.fr) | Français |
| [Sushi-Scan](https://sushiscan.net) | Français |
| [Manga-Scantrad](https://manga-scantrad.io) | Français |
| [Mangas Kaï](https://mangaskai.com) | Français, anciennement Mangas-Origines |
| [Poseidon Scans](https://poseidon-scans.net) | Français |
| [Asura Scans](https://asurascans.com) | Anglais |
| [Thunder Scans](https://en-thunderscans.com) | Anglais |
| [King of Shojo](https://kingofshojo.com) | Anglais |
| [Ninko Comics](https://ninkocomics.com) | Anglais |
| [MangaBuddy](https://mangak.io) | Anglais, site renommé MangaK |

Les adresses des sites, sauf MangaDex, sont modifiables dans Réglages si un site change de domaine.

## Synchronisation avec un compte Google

Les données sont enregistrées dans le Google Drive de la personne connectée, dans un espace réservé à l'app (`appDataFolder`). Il n'y a pas de serveur, et l'app ne peut pas voir les autres fichiers du Drive. Entre deux appareils, l'action la plus récente gagne. Tout est automatique : envoi environ 10 s après une page lue et en quittant l'app, réception à l'ouverture puis toutes les minutes.

À configurer une seule fois dans la [console Google Cloud](https://console.cloud.google.com/) :

1. Créer un projet, puis activer **Google Drive API**.
2. Dans *Google Auth Platform*, renseigner le nom de l'app et l'e-mail, choisir l'audience **Externe**, puis **Publier l'application**. Le seul accès demandé (`drive.appdata`) est classé « non sensible » par Google.
3. *Clients → Créer un client → Android* : nom de paquet `com.lecteurmanga.app`, empreinte SHA-1 `A7:6E:CF:75:C8:76:9A:75:87:21:DB:0D:C4:2E:F1:DF:08:97:F8:57` (certificat de `signing.jks`). Rien à copier dans le code.
4. Facultatif, pour le site web : *Créer un client → Application Web*, origine JavaScript `https://stanix971-sudo.github.io`, puis mettre l'identifiant client dans `WEB_CLIENT_ID` (`web/js/sync.js`).

## Structure

```
web/                 Interface (HTML/CSS/JS sans compilation) publiée sur GitHub Pages
  js/core.js         Stockage local (IndexedDB), réglages, bibliothèque, progression
  js/net.js          Réseau : client HTTP natif dans l'app, proxy optionnel dans un navigateur
  js/source-*.js     Sources (mangadex, animesama, fmteam, asura, wp = sites WordPress/Next.js, more = Ninko Comics et MangaBuddy). Ajouter une source = un nouveau fichier avec la même interface
  js/groups.js       Regroupement d'un même manga entre les sources
  js/offline.js      Chapitres téléchargés (MangaDex) pour lire sans connexion
  js/version.js      Passage à la version précédente et retour
  js/sync.js         Compte Google et synchronisation entre appareils (fusion, Google Drive)
  js/reader.js       Lecteur
  js/app.js          Écrans et navigation
www/                 Fichiers embarqués dans l'APK (page hors connexion, tâche de fond)
android-overrides/   Code Android ajouté (plein écran, traduction, mise à jour, compte Google)
.github/workflows/   pages.yml (site) et android.yml (APK signé + Release)
```

## Développement

```bash
npx http-server web -p 8080   # aperçu de l'interface
npm install --no-save playwright && npx playwright install chromium
npm run test:lecture          # lecteur, bibliothèque, hors connexion, version précédente
npm run test:sources          # même manga sur plusieurs sources, langues, site en panne
npm run test:fond             # notifications quand l'app est fermée
npm run test:sync             # synchronisation : deux appareils simulés, faux Google Drive
```

L'APK est signé avec la clé chiffrée `android-overrides/signing.jks`, dont le mot de passe est le secret `KEYSTORE_PASSWORD` du dépôt (*Settings → Secrets and variables → Actions*). La signature et la publication se font dans un travail séparé, où aucune dépendance n'est exécutée. Toujours garder la même clé : un APK signé avec une autre clé ne s'installe pas par-dessus l'ancien.

Contenus fournis par [MangaDex](https://mangadex.org) via son API officielle, dans le respect de ses limites (débit, User-Agent, rapports MangaDex@Home).

L'icône et l'écran de démarrage sont déjà générés dans `android-overrides/res`. Si les images de `assets/` changent : `npx cap add android`, puis `npx @capacitor/assets@4 generate --android --iconBackgroundColor '#e2412b' --splashBackgroundColor '#111214'`, et recopier les fichiers modifiés de `android/app/src/main/res`.
