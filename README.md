<div align="center">

<img src="assets/logo.svg" width="110" alt="Emuglob logo">

# EMUGLOB

**Your retro game library, in a single launcher.**

Your covers, your emulators inside the window, your RetroAchievements and your saves, all in one place.

Windows 10 / 11 · 64-bit · English and French · [Download](../../releases/latest)

**English** · [Français](README.fr.md)

</div>

![Emuglob home screen, Wheel layout](docs/accueil.jpg)

| Shelf | Showcase |
|---|---|
| ![Shelf layout](docs/etagere.jpg) | ![Showcase layout](docs/vitrine.jpg) |

## What Emuglob does

### Library
- Three home layouts: **Wheel** (3D covers with reflection), **Shelf** and **Showcase**.
- Full **gamepad** navigation, everywhere: menus, pop-ups, settings, in-game bar (Select + Start). Mouse and keyboard work too.
- One tab per console, Favorites and Recent, sorting and a "never played" filter.
- Covers found automatically (libretro-thumbnails, GameTDB, PS1/PS2 covers, RetroAchievements).
- Game page: summary (Wikipedia), year, publisher, genre, length, achievements and your play time.
- Smart scan: only real games are added (headers checked), not BIOS, text files or patch leftovers.
- Watched folders and offline mode.

![Game page](docs/fiche.png)

### Playing
- The emulator opens **inside** the Emuglob window, with an in-game bar: volume, quick settings (Dolphin, PCSX2, Azahar), controls, achievements, restart.
- **F11** full screen: only the game is shown.
- **DS / 3DS screens**: switch the layout in game (Screens button or F8).
- Animated loading screen: the cartridge or disc slides into a matching console.
- Play time and stats in your profile, Discord Rich Presence.

<img src="docs/chargement.jpg" width="360" alt="Loading screen">

### RetroAchievements
- **Emuglob pop-ups** over the game when you unlock an achievement, the same for every emulator (default). You can switch back to each emulator's own notifications in Settings, RetroAchievements.

  <img src="docs/popup-succes.png" width="460" alt="Achievement pop-up">

- Achievements button in game: list, progress and what is left.
- **Subsets**: pick the set at launch, the patch (.xdelta, .bps, .ips) is applied automatically.
- Game recognition by hash (cartridges, DS) then by title.
- Works with RALibretro, PCSX2, Dolphin and PPSSPP.
- Profile with cards and badges, friends and their activity.

### Emulators
- One-click install and update from their official source: **RALibretro** (and its cores), **PCSX2**, **Dolphin**, **PPSSPP**, **Azahar**, **Cemu**. An emulator already on your PC is found automatically.
- Emulators automatically set to your language (English or French).
- Controls and hotkeys editable from Emuglob, keyboard or gamepad (Cemu: up to 4 players).
- If an emulator is missing (unplugged drive, moved folder), Emuglob says why and offers to locate or reinstall it.

### Mii
- **Mii editor** built in (3DS, via Azahar) with an official-style preview.
- **Mii transfer** between 3DS, Wii (Dolphin) and Wii U (Cemu).
- Your own default Mii in 3DS games, even on a fresh install.

### Saves
- Automatic backups after each session, shared between emulators when possible.
- "Find my saves": imports saves already on your PC without touching the originals.

### Look
- 7 themes: Aurora, Neon, OLED, Phosphor, Light, Pastel and **Wii**. Background color per console, custom wallpaper, menu sounds.
- Built for ultra-wide screens.

| Wii theme | Light theme |
|---|---|
| ![Wii theme](docs/theme-wii.jpg) | ![Light theme](docs/theme-clair.jpg) |

![Showcase layout on an ultra-wide screen](docs/vitrine-ultrawide.jpg)

### Updates
- Emuglob checks for a new version at launch and every 30 minutes. Only the Release's `app.asar` is downloaded, and its SHA-256 hash is checked before it is installed.

## Consoles

| Emulator | Consoles |
|---|---|
| RALibretro (libretro cores) | **Every console RALibretro supports**: NES, SNES, N64, Game Boy / Color / Advance, DS / DSi, Virtual Boy, Pokémon Mini, Mega Drive, Master System, Game Gear, Sega CD, 32X, Saturn, Dreamcast, PC Engine (CD), PC-FX, PlayStation, Atari 2600 / 7800 / Lynx / Jaguar, Neo Geo Pocket / CD, WonderSwan, 3DO, MSX, arcade and more |
| PCSX2 | PlayStation 2 |
| PPSSPP | PSP |
| Dolphin | GameCube, Wii, WiiWare (.wad) |
| Azahar | Nintendo 3DS (and 3DS system apps) |
| Cemu | Wii U |

Other emulators can be added manually (path and arguments in Settings, Emulators).

## Installation

1. Download the `.zip` from the latest [Release](../../releases/latest).
2. Extract it anywhere (for example `C:\Games\Emuglob`).
3. Run `Emuglob.exe`. A short tutorial walks you through the rest.

> **No games, BIOS or console keys are included.** Only use your own game backups, the BIOS from your own console (PS1, PS2) and keys dumped from your own Wii U (Cemu).

## For developers

```
npm install
npm start          # run from source
npm run build-info # SHA-256 hashes checked at startup (run before building app.asar)
npm run pack       # Windows build in dist/
```

User configuration lives in `%APPDATA%\emuglob-launcher\` (`config.json`, covers, saves, backups, cache).

## License

Emuglob is free software under the [GPL-3.0](LICENSE) license: you can use, modify and redistribute it, as long as you keep the same license and share the source code of your changes.

## Credits

Emuglob does not contain any emulator. The ones it installs are downloaded from their official source and run as separate programs:
[RALibretro](https://github.com/RetroAchievements/RALibretro) (GPL-3.0),
[PCSX2](https://github.com/PCSX2/pcsx2) (GPL-3.0),
[Cemu](https://github.com/cemu-project/Cemu) (MPL-2.0),
[Dolphin](https://dolphin-emu.org) (GPL-2.0+),
[PPSSPP](https://www.ppsspp.org) (GPL-2.0+),
[Azahar](https://azahar-emu.org) (GPL-2.0).
RALibretro cores come from the [libretro buildbot](https://buildbot.libretro.com).

Services used: [RetroAchievements](https://retroachievements.org) (achievements, with your own account), [libretro-thumbnails](https://github.com/libretro-thumbnails), [GameTDB](https://www.gametdb.com) and [xlenore](https://github.com/xlenore) (covers), Discord (Rich Presence).

Bundled third-party software: [7-Zip](https://www.7-zip.org) (`tools/7za.exe`, Igor Pavlov, GNU LGPL), used only to extract downloaded emulators, [xdelta3](https://github.com/jmacd/xdelta-gpl) (GPL-2.0+) for subset patches and [miijs](https://www.npmjs.com/package/miijs) (ISC) for Mii conversion. See the license files in `tools/`.

Emuglob is not affiliated with any console maker or with any of the projects listed. Console names belong to their owners.
