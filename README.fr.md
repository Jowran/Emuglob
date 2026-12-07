<div align="center">

<img src="assets/logo.svg" width="110" alt="Logo Emuglob">

# EMUGLOB

**Ta bibliothèque de jeux rétro, dans un seul lanceur.**

Tes jaquettes, tes émulateurs dans la fenêtre, tes succès RetroAchievements et tes sauvegardes, au même endroit.

Windows 10 / 11 · 64 bits · en français et en anglais · [Télécharger](../../releases/latest)

[English](README.md) · **Français**

</div>

![Écran d'accueil d'Emuglob, disposition Roue](docs/accueil.jpg)

| Étagère | Vitrine |
|---|---|
| ![Disposition Étagère](docs/etagere.jpg) | ![Disposition Vitrine](docs/vitrine.jpg) |

## Ce que fait Emuglob

### Bibliothèque
- Trois dispositions d'accueil : **Roue** (jaquettes en 3D avec reflet), **Étagère** et **Vitrine**.
- Navigation **à la manette** partout : menus, pop-ups, paramètres, barre en jeu (Select + Start). Souris et clavier aussi.
- Onglet par console, Favoris et Récents, tri et filtre « jamais lancés ».
- Jaquettes trouvées toutes seules (libretro-thumbnails, GameTDB, covers PS1/PS2, RetroAchievements).
- Fiche de jeu : résumé (Wikipédia), année, éditeur, genre, durée de vie, succès et ton temps de jeu.
- Scan malin : seuls les vrais jeux sont ajoutés (en-têtes vérifiés), pas les BIOS, fichiers texte ou restes de patchs.
- Dossiers surveillés et mode hors ligne.

![Fiche de jeu](docs/fiche.png)

### Jouer
- L'émulateur s'ouvre **dans** la fenêtre d'Emuglob, avec une barre en jeu : volume, réglages rapides (Dolphin, PCSX2, Azahar), contrôles, succès, relancer.
- Plein écran **F11** : seulement l'image du jeu.
- **Écrans DS / 3DS** : disposition changeable en jeu (bouton Écrans ou F8).
- Écran de chargement animé : la cartouche ou le disque entre dans une console assortie.
- Temps de jeu et statistiques dans ton profil, Rich Presence Discord.

<img src="docs/chargement.jpg" width="360" alt="Écran de chargement">

### RetroAchievements
- **Pop-ups Emuglob** au-dessus du jeu quand tu débloques un succès, les mêmes pour tous les émulateurs (par défaut). Tu peux revenir aux notifications de base de chaque émulateur dans Paramètres, RetroAchievements.

  <img src="docs/popup-succes.png" width="460" alt="Pop-up de succès">

- Bouton Succès en jeu : liste, progression et ce qui reste.
- **Subsets** : choix au lancement, patch (.xdelta, .bps, .ips) appliqué tout seul.
- Reconnaissance des jeux par empreinte (cartouches, DS) puis par titre.
- Marche avec RALibretro, PCSX2, Dolphin et PPSSPP.
- Profil avec cartes et badges, amis et leur activité.

### Émulateurs
- Installation et mise à jour en un clic depuis leur source officielle : **RALibretro** (et ses cores), **PCSX2**, **Dolphin**, **PPSSPP**, **Azahar**, **Cemu**. Un émulateur déjà présent sur le PC est retrouvé tout seul.
- Émulateurs réglés automatiquement dans ta langue (français ou anglais).
- Contrôles et raccourcis modifiables depuis Emuglob, au clavier ou à la manette (Cemu : jusqu'à 4 joueurs).
- Si un émulateur a disparu (disque débranché, dossier déplacé), Emuglob dit pourquoi et propose de le retrouver ou de le réinstaller.

### Mii
- **Éditeur Mii** intégré (3DS, via Azahar) avec aperçu façon officiel.
- **Transfert de Mii** entre 3DS, Wii (Dolphin) et Wii U (Cemu).
- Ton propre Mii par défaut dans les jeux 3DS, même sur une installation neuve.

### Sauvegardes
- Copies automatiques après chaque partie, partagées entre émulateurs quand c'est possible.
- « Retrouver mes sauvegardes » : importe celles déjà présentes sur le PC sans toucher aux originales.

### Apparence
- 7 thèmes : Aurore, Néon, OLED, Phosphore, Clair, Pastel et **Wii**. Couleur du fond selon la console, fond d'écran perso, sons des menus.
- Pensé pour les écrans ultra-larges.

| Thème Wii | Thème Clair |
|---|---|
| ![Thème Wii](docs/theme-wii.jpg) | ![Thème Clair](docs/theme-clair.jpg) |

![Disposition Vitrine sur écran ultra-large](docs/vitrine-ultrawide.jpg)

### Mises à jour
- Emuglob cherche une nouvelle version au lancement puis toutes les 30 minutes. Seul le fichier `app.asar` de la Release est téléchargé, et son empreinte SHA-256 est vérifiée avant l'installation.

## Consoles

| Émulateur | Consoles |
|---|---|
| RALibretro (cores libretro) | **Toutes les consoles que RALibretro gère** : NES, SNES, N64, Game Boy / Color / Advance, DS / DSi, Virtual Boy, Pokémon Mini, Mega Drive, Master System, Game Gear, Mega-CD, 32X, Saturn, Dreamcast, PC Engine (CD), PC-FX, PlayStation, Atari 2600 / 7800 / Lynx / Jaguar, Neo Geo Pocket / CD, WonderSwan, 3DO, MSX, arcade et d'autres |
| PCSX2 | PlayStation 2 |
| PPSSPP | PSP |
| Dolphin | GameCube, Wii, WiiWare (.wad) |
| Azahar | Nintendo 3DS (et applis système 3DS) |
| Cemu | Wii U |

D'autres émulateurs peuvent être ajoutés à la main (chemin et arguments dans Paramètres, Émulateurs).

## Installation

1. Télécharge le `.zip` de la dernière [Release](../../releases/latest).
2. Décompresse-le où tu veux (par exemple `C:\Jeux\Emuglob`).
3. Lance `Emuglob.exe`. Un petit tutoriel t'explique le reste.

> **Aucun jeu, BIOS ni clé de console n'est fourni.** Utilise uniquement tes propres sauvegardes de jeux, le BIOS de ta propre console (PS1, PS2) et les clés tirées de ta propre Wii U (Cemu).

## Pour les développeurs

```
npm install
npm start          # lancer depuis les sources
npm run build-info # empreintes SHA-256 vérifiées au démarrage (à faire avant de construire app.asar)
npm run pack       # build Windows dans dist/
```

La configuration de l'utilisateur est dans `%APPDATA%\emuglob-launcher\` (`config.json`, jaquettes, sauvegardes, copies de secours, cache).

## Licence

Emuglob est un logiciel libre sous licence [GPL-3.0](LICENSE) : tu peux l'utiliser, le modifier et le redistribuer, à condition de garder la même licence et de partager le code source de tes modifications.

## Crédits

Emuglob ne contient aucun émulateur. Ceux qu'il installe sont téléchargés depuis leur source officielle et lancés comme des programmes séparés :
[RALibretro](https://github.com/RetroAchievements/RALibretro) (GPL-3.0),
[PCSX2](https://github.com/PCSX2/pcsx2) (GPL-3.0),
[Cemu](https://github.com/cemu-project/Cemu) (MPL-2.0),
[Dolphin](https://dolphin-emu.org) (GPL-2.0+),
[PPSSPP](https://www.ppsspp.org) (GPL-2.0+),
[Azahar](https://azahar-emu.org) (GPL-2.0).
Les cores RALibretro viennent du [buildbot libretro](https://buildbot.libretro.com).

Services utilisés : [RetroAchievements](https://retroachievements.org) (succès, avec ton propre compte), [libretro-thumbnails](https://github.com/libretro-thumbnails), [GameTDB](https://www.gametdb.com) et [xlenore](https://github.com/xlenore) (jaquettes), Discord (Rich Presence).

Logiciels tiers inclus : [7-Zip](https://www.7-zip.org) (`tools/7za.exe`, Igor Pavlov, GNU LGPL), utilisé seulement pour décompresser les émulateurs téléchargés, [xdelta3](https://github.com/jmacd/xdelta-gpl) (GPL-2.0+) pour les patchs de subsets et [miijs](https://www.npmjs.com/package/miijs) (ISC) pour la conversion des Mii. Voir les licences dans `tools/`.

Emuglob n'est affilié à aucun fabricant de consoles ni à aucun des projets cités. Les noms de consoles appartiennent à leurs propriétaires.
