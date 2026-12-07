// Pop-ups de succès Emuglob : les notifications de succès des émulateurs sont coupées (Emuglob affiche les siennes par-dessus le jeu).
// Réversible : la valeur d'origine de chaque réglage est gardée (achpop-native.json) et remise quand le réglage d'Emuglob est désactivé.
// Seules les notifications de DÉBLOCAGE (et de jeu maîtrisé) sont coupées ; les sons, les classements et les défis restent ceux de l'émulateur.
// Réglages vérifiés dans le code source des émulateurs (décembre 2026) :
//   RALibretro (RAIntegration) RAPrefs_RALibretro.cfg : "Achievement Triggered Notification Display" / "Mastery Notification Display" = "None"
//   PCSX2   PCSX2.ini [Achievements] Notifications = false (aussi le message de début de partie ; les classements ont leur propre réglage)
//   PPSSPP  ppsspp.ini [Achievements] AchievementsUnlockedPos = -1 (= aucune position, voir OnScreenDisplay.cpp)
//   Dolphin pas de réglage dédié : Dolphin.ini [Interface] OnScreenDisplayMessages = False (cache aussi les autres messages à l'écran)
const fs = require('fs');
const path = require('path');
const { Ini, adapters: { RA, P2, DOL, PP } } = require('./emucfg');

const exists = (f) => { try { return fs.statSync(f).isFile(); } catch { return false; } };
const BOM = '\xEF\xBB\xBF';
const rdTxt = (f) => fs.readFileSync(f, 'latin1').replace(/^\xEF\xBB\xBF/, '');
const wrTxt = (f, t) => Buffer.from((fs.readFileSync(f, 'latin1').startsWith(BOM) ? BOM : '') + t, 'latin1');

const KINDS = {
  ini: {
    get: (r) => { const v = new Ini(rdTxt(r.file)).get(r.sec, r.key); return v === undefined ? null : v.trim(); },
    put: (r, v) => { const ini = new Ini(rdTxt(r.file)); ini.set(r.sec, r.key, v === null ? r.def : v, r.sep || ' = '); return wrTxt(r.file, ini.toString()); },   // absent à l'origine : valeur par défaut
  },
  json: {   // RAPrefs : objet JSON à plat
    read: (f) => JSON.parse(fs.readFileSync(f, 'utf-8').replace(/^﻿/, '')),
    get(r) { const v = this.read(r.file)[r.key]; return v === undefined ? null : String(v); },
    put(r, v) { const j = this.read(r.file); if (v === null) delete j[r.key]; else j[r.key] = v; return Buffer.from(JSON.stringify(j, null, 2), 'utf-8'); },
  },
};

function rulesFor(exe) {
  const out = [], d = path.dirname(exe);
  const add = (emu, kind, file, o) => out.push({ emu, kind, file, ...o });
  if (RA.match(exe)) {
    let f = null;
    try { f = fs.readdirSync(d).find((n) => /^RAPrefs_RALibretro\.cfg$/i.test(n)); } catch { /* dossier illisible */ }
    f = path.join(d, f || 'RAPrefs_RALibretro.cfg');
    add('RALibretro', 'json', f, { key: 'Achievement Triggered Notification Display', off: 'None' });
    add('RALibretro', 'json', f, { key: 'Mastery Notification Display', off: 'None' });
  } else if (P2.match(exe)) {
    add('PCSX2', 'ini', P2.file(exe), { sec: 'Achievements', key: 'Notifications', off: 'false', def: 'true' });
  } else if (PP.match(exe)) {
    add('PPSSPP', 'ini', path.join(PP.dir(exe), 'ppsspp.ini'), { sec: 'Achievements', key: 'AchievementsUnlockedPos', off: '-1', def: '4' });
  } else if (DOL.match(exe)) {
    add('Dolphin', 'ini', path.join(DOL.dir(exe), 'Dolphin.ini'), { sec: 'Interface', key: 'OnScreenDisplayMessages', off: 'False', def: 'True' });
  }
  return out;
}

// on = true : coupe les notifications ; false : remet les valeurs d'origine gardées. store = { "fichier|clé": valeur d'origine ou null }
function apply(exe, on, store) {
  const res = [];
  for (const r of rulesFor(exe)) {
    const id = (r.file + '|' + r.key).toLowerCase();
    if (!exists(r.file)) { res.push({ emu: r.emu, key: r.key, status: 'absent' }); continue; }   // émulateur jamais lancé : au prochain lancement
    try {
      const k = KINDS[r.kind], cur = k.get(r);
      let want;
      if (on) { if (cur === r.off) { res.push({ emu: r.emu, key: r.key, status: 'ok' }); continue; } if (!(id in store)) store[id] = cur; want = r.off; }
      else { if (!(id in store)) continue; want = store[id]; delete store[id]; if (cur !== r.off) continue; }   // changé à la main entre-temps : laissé tel quel
      const data = k.put(r, want);
      const tmp = r.file + '.emuglob-tmp';
      fs.writeFileSync(tmp, data); fs.renameSync(tmp, r.file);
      res.push({ emu: r.emu, key: r.key, status: on ? 'coupé' : 'remis', from: cur, to: want });
    } catch (e) { res.push({ emu: r.emu, key: r.key, status: 'erreur', error: e.message }); }
  }
  return res;
}

module.exports = { apply, rulesFor };
