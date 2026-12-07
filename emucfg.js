// Contrôles et raccourcis des émulateurs, modifiés directement dans leurs fichiers de configuration.
// Couverts : RALibretro, PCSX2, Dolphin, Azahar, PPSSPP, Cemu. Une copie .bak est faite avant chaque écriture.
//
// Une « touche » arrive du renderer sous une forme neutre :
//   { t:'key', code:'KeyA', ch:'a', ctrl, alt, shift }   (code = touche physique, ch = caractère de la disposition)
//   { t:'btn', i }   bouton de manette (numérotation standard du navigateur : 0 A, 1 B, 2 X, 3 Y, 4 LB, 5 RB, 6 LT, 7 RT, 8 Back, 9 Start, 10 L3, 11 R3, 12-15 croix, 16 Guide)
//   { t:'axis', a, dir }   stick (a : 0 LX, 1 LY, 2 RX, 3 RY ; dir : -1 / 1, LY -1 = haut)
//   { t:'none' }
const fs = require('fs');
const path = require('path');
const os = require('os');
const { execFileSync } = require('child_process');

const PAD_FR = ['A', 'B', 'X', 'Y', 'LB', 'RB', 'LT', 'RT', 'Back', 'Start', 'L3', 'R3', 'Croix ↑', 'Croix ↓', 'Croix ←', 'Croix →', 'Guide'];
const AXIS_FR = (a, dir) => `${a < 2 ? 'Stick G' : 'Stick D'} ${a % 2 ? (dir < 0 ? '↑' : '↓') : (dir < 0 ? '←' : '→')}`;
const MOD_FR = (b) => (b.ctrl ? 'Ctrl+' : '') + (b.alt ? 'Alt+' : '') + (b.shift ? 'Maj+' : '');
const FUNC = { Enter: 'Entrée', Escape: 'Échap', Space: 'Espace', Tab: 'Tab', Backspace: 'Retour arr.', ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→',
  Insert: 'Inser', Delete: 'Suppr', Home: 'Début', End: 'Fin', PageUp: 'Page ↑', PageDown: 'Page ↓', PrintScreen: 'Impr. écran', ScrollLock: 'Arrêt défil', Pause: 'Pause', CapsLock: 'Verr. maj',
  ShiftLeft: 'Maj', ShiftRight: 'Maj D', ControlLeft: 'Ctrl', ControlRight: 'Ctrl D', AltLeft: 'Alt', AltRight: 'Alt Gr' };
const keyText = (b) => MOD_FR(b) + (FUNC[b.code] || (/^F\d+$/.test(b.code) ? b.code : /^Numpad/.test(b.code) ? 'Pavé ' + b.code.slice(6) : (b.ch || b.code).toUpperCase()));
// texte affiché pour une touche neutre
function bindText(b) {
  if (!b || b.t === 'none') return '—';
  if (b.t === 'btn') return 'Manette ' + (PAD_FR[b.i] || b.i);
  if (b.t === 'axis') return 'Manette ' + AXIS_FR(b.a, b.dir);
  return keyText(b);
}
const isMod = (code) => /^(Shift|Control|Alt|Meta)(Left|Right)$/.test(code);

// ---------- petit éditeur INI qui garde le fichier tel quel (ordre, commentaires) ----------
class Ini {
  constructor(text) { this.lines = String(text || '').split(/\r?\n/); this.eol = /\r\n/.test(text || '') ? '\r\n' : (os.EOL || '\n'); }
  _sec(name) {
    const head = '[' + name + ']';
    const s = this.lines.findIndex((l) => l.trim() === head);
    if (s < 0) return null;
    let e = s + 1;
    while (e < this.lines.length && !/^\s*\[.*\]\s*$/.test(this.lines[e])) e++;
    return [s, e];
  }
  keys(sec) {
    const r = this._sec(sec), out = [];
    if (!r) return out;
    for (let i = r[0] + 1; i < r[1]; i++) { const m = /^([^=;#]+?)\s*=\s?(.*)$/.exec(this.lines[i]); if (m) out.push([m[1].trim(), m[2]]); }
    return out;
  }
  get(sec, key) { const k = this.keys(sec).find(([n]) => n === key); return k ? k[1] : undefined; }
  set(sec, key, val, sep = ' = ') {
    let r = this._sec(sec);
    if (!r) {
      while (this.lines.length && this.lines[this.lines.length - 1] === '') this.lines.pop();
      this.lines.push('[' + sec + ']');
      r = [this.lines.length - 1, this.lines.length];
    }
    for (let i = r[0] + 1; i < r[1]; i++) {
      const m = /^([^=;#]+?)\s*=/.exec(this.lines[i]);
      if (m && m[1].trim() === key) { this.lines[i] = key + sep + val; return; }
    }
    let at = r[1];
    while (at > r[0] + 1 && this.lines[at - 1].trim() === '') at--;   // avant la ligne vide qui sépare les sections
    this.lines.splice(at, 0, key + sep + val);
  }
  toString() { return this.lines.join(this.eol); }
}

const readText = (f) => { try { return fs.readFileSync(f, 'utf-8').replace(/^\uFEFF/, ''); } catch { return null; } };
function writeWithBackup(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  if (fs.existsSync(file)) fs.copyFileSync(file, file + '.bak');
  const tmp = file + '.emuglob-tmp';
  fs.writeFileSync(tmp, text, 'utf-8');
  fs.renameSync(tmp, file);
}
const docs = () => { try { return require('electron').app.getPath('documents'); } catch { return path.join(os.homedir(), 'Documents'); } };
const appData = () => process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');

// ======================= RALibretro (RALibretro.json, noms SDL) =======================
const SDL_BTN = ['a', 'b', 'x', 'y', 'leftshoulder', 'rightshoulder', 'lefttrigger', 'righttrigger', 'back', 'start', 'leftstick', 'rightstick', 'dpup', 'dpdown', 'dpleft', 'dpright', 'guide'];
const SDL_AXIS = ['leftx', 'lefty', 'rightx', 'righty'];
const SDL_KEY = { Enter: 'Return', Escape: 'Escape', Space: 'Space', Tab: 'Tab', Backspace: 'Backspace', ArrowUp: 'Up', ArrowDown: 'Down', ArrowLeft: 'Left', ArrowRight: 'Right',
  Insert: 'Insert', Delete: 'Delete', Home: 'Home', End: 'End', PageUp: 'PageUp', PageDown: 'PageDown', PrintScreen: 'PrintScreen', ScrollLock: 'ScrollLock', Pause: 'Pause', CapsLock: 'CapsLock',
  ShiftLeft: 'Left Shift', ShiftRight: 'Right Shift', ControlLeft: 'Left Ctrl', ControlRight: 'Right Ctrl', AltLeft: 'Left Alt', AltRight: 'Right Alt',
  NumpadAdd: 'Keypad +', NumpadSubtract: 'Keypad -', NumpadMultiply: 'Keypad *', NumpadDivide: 'Keypad /', NumpadEnter: 'Keypad Enter', NumpadDecimal: 'Keypad .' };
// zone morte d'un core (valeurs acceptées : multiples de 5 de 0 à max ; def = valeur par défaut du core)
const RA_DZ = (max, def) => ({ num: true, min: 0, max, step: 5, unit: '%', sticks: [0], in: (r) => (r === undefined || r === '' ? def : Math.round(parseFloat(r) || 0)), out: (v) => String(Math.round(v / 5) * 5) });
const RA = {
  id: 'ralibretro', name: 'RALibretro',
  match: (exe) => /ralibretro/i.test(path.basename(exe)),
  file: (exe) => path.join(path.dirname(exe), 'RALibretro.json'),
  groups: [
    ...[0, 1].map((p) => ({ id: 'J' + p, title: `Manette ${p + 1}`, items: [['UP', 'Croix haut'], ['DOWN', 'Croix bas'], ['LEFT', 'Croix gauche'], ['RIGHT', 'Croix droite'], ['A', 'A'], ['B', 'B'], ['X', 'X'], ['Y', 'Y'],
      ['L', 'L'], ['R', 'R'], ['L2', 'L2'], ['R2', 'R2'], ['L3', 'L3'], ['R3', 'R3'], ['SELECT', 'Select'], ['START', 'Start'],
      ['LSTICK_UP', 'Stick gauche haut'], ['LSTICK_DOWN', 'Stick gauche bas'], ['LSTICK_LEFT', 'Stick gauche gauche'], ['LSTICK_RIGHT', 'Stick gauche droite'],
      ['RSTICK_UP', 'Stick droit haut'], ['RSTICK_DOWN', 'Stick droit bas'], ['RSTICK_LEFT', 'Stick droit gauche'], ['RSTICK_RIGHT', 'Stick droit droite']].map(([k, l]) => [`J${p}_${k}`, l]) })),
    { id: 'hk', title: 'Raccourcis', items: [['PAUSE', 'Pause'], ['SHOW_OVERLAY', 'Menu RetroAchievements'], ['FAST_FORWARD', 'Avance rapide (maintenir)'], ['FAST_FORWARD_TOGGLE', 'Avance rapide (activer/couper)'],
      ['FRAME_ADVANCE', 'Image par image'], ['TOGGLE_FULLSCREEN', 'Plein écran'], ['SCREENSHOT', "Capture d'écran"], ['RESET', 'Réinitialiser le jeu'], ['GAME_FOCUS_TOGGLE', 'Mode focus jeu'],
      ['SAVE_SLOT', 'Sauvegarde rapide (emplacement actif)'], ['LOAD_SLOT', 'Chargement rapide (emplacement actif)'], ['NEXT_SLOT', 'Emplacement suivant'], ['PREV_SLOT', 'Emplacement précédent'],
      ...[1, 2, 3, 4].flatMap((n) => [[`SAVE${n}`, `Sauvegarder emplacement ${n}`], [`LOAD${n}`, `Charger emplacement ${n}`]]),
      ['DISK_NEXT', 'Disque suivant'], ['TRAY_OPEN', 'Ouvrir le plateau du disque']] },
    // zone morte : RALibretro n'en a pas de réglable (fixée à 12,5 %) ; seuls certains cores en proposent une (option du core, Cores/<core>.json)
    { id: 'dz', title: 'Zone morte', items: [
      ['mupen64plus_next_libretro/mupen64plus-astick-deadzone', 'N64 : stick (Mupen64Plus-Next)', RA_DZ(30, 15)],
      ['parallel_n64_libretro/parallel-n64-astick-deadzone', 'N64 : stick (ParaLLEl N64)', RA_DZ(30, 15)],
      ['melondsds_libretro/melonds_joystick_cursor_deadzone', 'DS : curseur du stylet au stick (melonDS DS)', RA_DZ(35, 5)],
      ['desmume_libretro/desmume_pointer_device_deadzone', 'DS : curseur du stylet au stick (DeSmuME)', RA_DZ(35, 15)]] },
  ],
  coreFile: (exe, core) => path.join(path.dirname(exe), 'Cores', core + '.json'),
  encode(b, gid) {
    if (b.t === 'none') return 'none';
    const j = gid === 'J1' ? 'J1' : 'J0';
    if (b.t === 'btn') return `${j} ${SDL_BTN[b.i]}`;
    if (b.t === 'axis') return `${j} ${b.dir < 0 ? '-' : '+'}${SDL_AXIS[b.a]}`;
    const name = SDL_KEY[b.code] || (/^F\d+$/.test(b.code) ? b.code : /^Numpad\d$/.test(b.code) ? 'Keypad ' + b.code.slice(6) : (b.ch || '').toUpperCase());
    if (!name) throw new Error('touche non reconnue');
    return (b.ctrl ? 'Ctrl+' : '') + (b.alt ? 'Alt+' : '') + (b.shift ? 'Shift+' : '') + name;
  },
  text(raw) {
    if (!raw || raw === 'none') return '—';
    let m = /^J(\d) ([+-]?)(\w+)$/.exec(raw);
    if (m) {
      const i = SDL_BTN.indexOf(m[3]); if (i >= 0 && !m[2]) return `Manette ${+m[1] + 1} ${PAD_FR[i]}`;
      const a = SDL_AXIS.indexOf(m[3]); if (a >= 0) return `Manette ${+m[1] + 1} ${AXIS_FR(a, m[2] === '-' ? -1 : 1)}`;
    }
    return raw.replace('Shift+', 'Maj+').replace('Return', 'Entrée').replace('Escape', 'Échap').replace('Space', 'Espace');
  },
  decode(raw) {
    const m = /^J\d ([+-]?)(\w+)$/.exec(raw || '');
    if (!m) return null;
    const i = SDL_BTN.indexOf(m[2]); if (i >= 0 && !m[1]) return { t: 'btn', i };
    const a = SDL_AXIS.indexOf(m[2]); if (a >= 0 && m[1]) return { t: 'axis', a, dir: m[1] === '-' ? -1 : 1 };
    return null;
  },
  load(exe) {
    const f = this.file(exe), txt = readText(f);
    if (txt === null) throw new Error(`fichier introuvable : ${f}. Lance RALibretro une fois pour le créer.`);
    const json = JSON.parse(txt);
    const vals = json.bindings || {};
    const coreOpt = (key) => {
      const [core, opt] = key.split('/');
      try { const t = readText(this.coreFile(exe, core)); return t === null ? undefined : (JSON.parse(t).core || {})[opt]; } catch { return undefined; }
    };
    return { files: [f], get: (gid, key) => (gid === 'dz' ? coreOpt(key) : vals[key]) };
  },
  save(exe, changes) {
    const f = this.file(exe), out = [];
    const binds = changes.filter((c) => c.group !== 'dz');
    if (binds.length) {
      const json = JSON.parse(readText(f));
      json.bindings = json.bindings || {};
      for (const c of binds) json.bindings[c.key] = c.raw;
      writeWithBackup(f, JSON.stringify(json));
      out.push(f);
    }
    for (const c of changes.filter((x) => x.group === 'dz')) {   // option du core : le fichier est créé s'il n'existe pas encore (RALibretro complète le reste)
      const [core, opt] = c.key.split('/'), cf = this.coreFile(exe, core), t = readText(cf);
      const json = t === null ? {} : JSON.parse(t);
      json.core = json.core || {};
      json.core[opt] = c.raw;
      if (t === null) { fs.mkdirSync(path.dirname(cf), { recursive: true }); fs.writeFileSync(cf, JSON.stringify(json)); } else writeWithBackup(cf, JSON.stringify(json));
      out.push(cf);
    }
    return out;
  },
};

// ======================= PCSX2 (inis/PCSX2.ini) =======================
const P2_BTN = ['FaceSouth', 'FaceEast', 'FaceWest', 'FaceNorth', 'LeftShoulder', 'RightShoulder', '+LeftTrigger', '+RightTrigger', 'Back', 'Start', 'LeftStick', 'RightStick', 'DPadUp', 'DPadDown', 'DPadLeft', 'DPadRight', 'Guide'];
const P2_AXIS = ['LeftX', 'LeftY', 'RightX', 'RightY'];
const QT_NAME = { Enter: 'Return', Escape: 'Escape', Space: 'Space', Tab: 'Tab', Backspace: 'Backspace', ArrowUp: 'Up', ArrowDown: 'Down', ArrowLeft: 'Left', ArrowRight: 'Right',
  Insert: 'Insert', Delete: 'Delete', Home: 'Home', End: 'End', PageUp: 'PageUp', PageDown: 'PageDown', PrintScreen: 'Print', ScrollLock: 'ScrollLock', Pause: 'Pause', CapsLock: 'CapsLock',
  ShiftLeft: 'Shift', ShiftRight: 'Shift', ControlLeft: 'Control', ControlRight: 'Control', AltLeft: 'Alt', AltRight: 'Alt', NumpadEnter: 'Enter' };
const QT_CHAR = { '!': 'Exclam', '"': 'QuoteDbl', '#': 'NumberSign', $: 'Dollar', '%': 'Percent', '&': 'Ampersand', "'": 'Apostrophe', '(': 'ParenLeft', ')': 'ParenRight', '*': 'Asterisk', '+': 'Plus',
  ',': 'Comma', '-': 'Minus', '.': 'Period', '/': 'Slash', ':': 'Colon', ';': 'Semicolon', '<': 'Less', '=': 'Equal', '>': 'Greater', '?': 'Question', '@': 'At', '[': 'BracketLeft', '\\': 'Backslash',
  ']': 'BracketRight', '^': 'AsciiCircum', _: 'Underscore', '`': 'QuoteLeft', '{': 'BraceLeft', '|': 'Bar', '}': 'BraceRight', '~': 'AsciiTilde', '²': 'twosuperior', '£': 'sterling', '§': 'section',
  '°': 'degree', '¨': 'diaeresis', µ: 'micro', 'à': 'Agrave', 'â': 'Acircumflex', 'ç': 'Ccedilla', 'è': 'Egrave', 'é': 'Eacute', 'ê': 'Ecircumflex', 'ù': 'Ugrave' };
function qtKeyName(b) {
  if (QT_NAME[b.code]) return QT_NAME[b.code];
  if (/^F\d+$/.test(b.code)) return b.code;
  const ch = b.ch || '';
  if (/^[a-z0-9]$/i.test(ch)) return ch.toUpperCase();
  if (QT_CHAR[ch]) return QT_CHAR[ch];
  throw new Error('touche non reconnue');
}
const P2_PAD = [['Up', 'Croix haut'], ['Down', 'Croix bas'], ['Left', 'Croix gauche'], ['Right', 'Croix droite'], ['Cross', 'Croix ✕'], ['Circle', 'Rond ○'], ['Square', 'Carré □'], ['Triangle', 'Triangle △'],
  ['L1', 'L1'], ['R1', 'R1'], ['L2', 'L2'], ['R2', 'R2'], ['L3', 'L3'], ['R3', 'R3'], ['Select', 'Select'], ['Start', 'Start'], ['Analog', 'Bouton Analog'],
  ['LUp', 'Stick gauche haut'], ['LDown', 'Stick gauche bas'], ['LLeft', 'Stick gauche gauche'], ['LRight', 'Stick gauche droite'],
  ['RUp', 'Stick droit haut'], ['RDown', 'Stick droit bas'], ['RLeft', 'Stick droit gauche'], ['RRight', 'Stick droit droite']];
const P2_DZ = { num: true, min: 0, max: 100, unit: '%', sticks: [0, 2], in: (r) => Math.round((parseFloat(r) || 0) * 100), out: (v) => (v / 100).toFixed(2) };
const P2_HK = [['OpenPauseMenu', 'Menu pause'], ['TogglePause', 'Pause'], ['ToggleFullscreen', 'Plein écran'], ['ToggleTurbo', 'Turbo (activer/couper)'], ['HoldTurbo', 'Turbo (maintenir)'],
  ['ToggleSlowMotion', 'Ralenti'], ['ToggleFrameLimit', 'Limite de vitesse'], ['SaveStateToSlot', 'Sauvegarde rapide'], ['LoadStateFromSlot', 'Chargement rapide'],
  ['NextSaveStateSlot', 'Emplacement suivant'], ['PreviousSaveStateSlot', 'Emplacement précédent'], ['Screenshot', "Capture d'écran"], ['ResetVM', 'Réinitialiser'], ['ShutdownVM', 'Arrêter le jeu'],
  ['ZoomIn', 'Zoom +'], ['ZoomOut', 'Zoom −'], ['CycleAspectRatio', "Format d'image"], ['ToggleSoftwareRendering', 'Rendu logiciel']];
const P2 = {
  id: 'pcsx2', name: 'PCSX2',
  match: (exe) => /pcsx2/i.test(path.basename(exe)),
  file(exe) {
    const d = path.dirname(exe);
    if (fs.existsSync(path.join(d, 'portable.ini')) || fs.existsSync(path.join(d, 'portable.txt'))) return path.join(d, 'inis', 'PCSX2.ini');
    return path.join(docs(), 'PCSX2', 'inis', 'PCSX2.ini');
  },
  // manettes 3 et 4 : multitap sur le port 1 (emplacements 1B et 1C = sections Pad3 et Pad4), activé à l'enregistrement
  groups: [...[1, 2, 3, 4].map((n) => ({ id: 'Pad' + n, title: n > 2 ? `Manette ${n} (multitap)` : `Manette ${n}`, items: [...P2_PAD, ['Deadzone', 'Zone morte des sticks', P2_DZ]] })), { id: 'Hotkeys', title: 'Raccourcis', items: P2_HK }],
  dev: 'SDL-0',
  devOf(gid) {   // numéro de la manette physique utilisée par ce joueur (SDL-n / XInput-n)
    if (!/^Pad\d$/.test(gid)) return undefined;
    const m = /(?:SDL|XInput|DInput)-(\d+)\//.exec(this.ini ? this.ini.keys(gid).map(([, v]) => v).join(' ') : '');
    return m ? +m[1] : +this.dev.split('-')[1] + +gid.slice(3) - 1;
  },
  encode(b, gid) {
    if (b.t === 'none') return '';
    const idx = b.dev != null && /^Pad\d$/.test(gid) ? +b.dev : this.devOf(gid), dev = idx === undefined ? this.dev : this.dev.split('-')[0] + '-' + idx;
    if (b.t === 'btn') return `${dev}/${P2_BTN[b.i]}`;
    if (b.t === 'axis') return `${dev}/${b.dir < 0 ? '-' : '+'}${P2_AXIS[b.a]}`;
    const parts = [];
    if (b.ctrl) parts.push('Control'); if (b.alt) parts.push('Alt'); if (b.shift) parts.push('Shift');
    parts.push(qtKeyName(b));
    return parts.map((p) => 'Keyboard/' + p).join(' & ');
  },
  text(raw) {
    if (!raw) return '—';
    return raw.split(' & ').map((p) => {
      const m = /^(SDL|XInput|DInput)-(\d+)\/(.+)$/.exec(p);
      if (m) {
        const i = P2_BTN.indexOf(m[3]); if (i >= 0) return `Manette ${+m[2] + 1} ${PAD_FR[i]}`;
        const a = /^([+-])(\w+)$/.exec(m[3]); if (a && P2_AXIS.includes(a[2])) return `Manette ${+m[2] + 1} ${AXIS_FR(P2_AXIS.indexOf(a[2]), a[1] === '-' ? -1 : 1)}`;
        return `Manette ${+m[2] + 1} ${m[3]}`;
      }
      return p.replace(/^Keyboard\//, '').replace(/^Control$/, 'Ctrl').replace(/^Shift$/, 'Maj').replace(/^Return$/, 'Entrée').replace(/^Escape$/, 'Échap').replace(/^Space$/, 'Espace');
    }).join(' + ');
  },
  decode(raw) {
    const m = /^(?:SDL|XInput|DInput)-\d+\/(.+)$/.exec(raw || '');
    if (!m) return null;
    const i = P2_BTN.indexOf(m[1]); if (i >= 0) return { t: 'btn', i };
    const a = /^([+-])(\w+)$/.exec(m[1]); if (a && P2_AXIS.includes(a[2])) return { t: 'axis', a: P2_AXIS.indexOf(a[2]), dir: a[1] === '-' ? -1 : 1 };
    return null;
  },
  load(exe) {
    const f = this.file(exe), txt = readText(f);
    if (txt === null) throw new Error(`fichier introuvable : ${f}. Lance PCSX2 une fois pour le créer.`);
    const ini = new Ini(txt);
    const m = /((?:SDL|XInput)-\d+)\//.exec(ini.keys('Pad1').map(([, v]) => v).join(' '));
    this.dev = m ? m[1] : 'SDL-0'; this.ini = ini;
    return { files: [f], get: (gid, key) => ini.get(gid, key) };
  },
  save(exe, changes) {
    const f = this.file(exe), ini = new Ini(readText(f));
    for (const c of changes.filter((x) => x.key === '#dev')) {   // changement de manette : toutes les touches manette du joueur suivent
      for (const [k, v] of ini.keys(c.group)) if (/(SDL|XInput|DInput)-\d+\//.test(v)) ini.set(c.group, k, v.replace(/(SDL|XInput|DInput)-\d+\//g, `$1-${+c.raw}/`));
    }
    for (const c of changes.filter((x) => x.key !== '#dev')) {
      if (/^Pad[2-4]$/.test(c.group) && (!ini.get(c.group, 'Type') || ini.get(c.group, 'Type').trim() === 'None')) ini.set(c.group, 'Type', 'DualShock2');
      if (/^Pad[34]$/.test(c.group) && (ini.get('Pad', 'MultitapPort1') || '').trim() !== 'true') ini.set('Pad', 'MultitapPort1', 'true');
      ini.set(c.group, c.key, c.raw);
    }
    writeWithBackup(f, ini.toString());
    return [f];
  },
};

// ======================= Dolphin (Config/GCPadNew.ini, WiimoteNew.ini, Hotkeys.ini) =======================
const DOL_PAD = {
  XInput: ['Button A', 'Button B', 'Button X', 'Button Y', 'Shoulder L', 'Shoulder R', 'Trigger L', 'Trigger R', 'Back', 'Start', 'Thumb L', 'Thumb R', 'Pad N', 'Pad S', 'Pad W', 'Pad E', 'Guide'],
  SDL: ['Button S', 'Button E', 'Button W', 'Button N', 'Shoulder L', 'Shoulder R', 'Trigger L', 'Trigger R', 'Back', 'Start', 'Thumb L', 'Thumb R', 'Pad N', 'Pad S', 'Pad W', 'Pad E', 'Guide'],
  WGInput: ['Button A', 'Button B', 'Button X', 'Button Y', 'Bumper L', 'Bumper R', 'Trigger L', 'Trigger R', 'View', 'Menu', 'Thumb L', 'Thumb R', 'Pad N', 'Pad S', 'Pad W', 'Pad E', null],
};
const DOL_AXIS = (a, dir) => `${a < 2 ? 'Left' : 'Right'} ${a % 2 ? 'Y' : 'X'}${a % 2 ? (dir < 0 ? '+' : '-') : (dir < 0 ? '-' : '+')}`;   // Dolphin : Y+ = haut
const DIK = { Enter: 'RETURN', Escape: 'ESCAPE', Space: 'SPACE', Tab: 'TAB', Backspace: 'BACK', ArrowUp: 'UP', ArrowDown: 'DOWN', ArrowLeft: 'LEFT', ArrowRight: 'RIGHT',
  Insert: 'INSERT', Delete: 'DELETE', Home: 'HOME', End: 'END', PageUp: 'PRIOR', PageDown: 'NEXT', PrintScreen: 'SYSRQ', ScrollLock: 'SCROLL', Pause: 'PAUSE', CapsLock: 'CAPITAL',
  ShiftLeft: 'LSHIFT', ShiftRight: 'RSHIFT', ControlLeft: 'LCONTROL', ControlRight: 'RCONTROL', AltLeft: 'LMENU', AltRight: 'RMENU',
  Minus: 'MINUS', Equal: 'EQUALS', BracketLeft: 'LBRACKET', BracketRight: 'RBRACKET', Semicolon: 'SEMICOLON', Quote: 'APOSTROPHE', Backquote: 'GRAVE', Backslash: 'BACKSLASH',
  Comma: 'COMMA', Period: 'PERIOD', Slash: 'SLASH', IntlBackslash: 'OEM_102', NumpadAdd: 'ADD', NumpadSubtract: 'SUBTRACT', NumpadMultiply: 'MULTIPLY', NumpadDivide: 'DIVIDE', NumpadEnter: 'NUMPADENTER', NumpadDecimal: 'DECIMAL' };
function dikName(code) {   // Dolphin lit les touches physiques (DirectInput)
  if (DIK[code]) return DIK[code];
  let m = /^Key([A-Z])$/.exec(code); if (m) return m[1];
  m = /^Digit(\d)$/.exec(code); if (m) return m[1];
  m = /^Numpad(\d)$/.exec(code); if (m) return 'NUMPAD' + m[1];
  if (/^F\d+$/.test(code)) return code;
  throw new Error('touche non reconnue');
}
const quote = (s) => (/^[A-Za-z0-9_]+$/.test(s) ? s : '`' + s + '`');
const DOL_KB = 'DInput/0/Keyboard Mouse';
const DOL_HK_DEFAULTS = {
  'General/Open': '@(Ctrl+O)', 'General/Toggle Pause': 'F10', 'General/Stop': 'ESCAPE', 'General/Toggle Fullscreen': '@(Alt+RETURN)', 'General/Take Screenshot': 'F9', 'General/Open Achievements': '@(Alt+A)',
  'Stepping/Step Into': 'F11', 'Stepping/Step Over': '@(Shift+F10)', 'Stepping/Step Out': '@(Shift+F11)', 'Breakpoint/Toggle Breakpoint': '@(Shift+F9)',
  'Wii/Connect Wii Remote 1': '@(Alt+F5)', 'Wii/Connect Wii Remote 2': '@(Alt+F6)', 'Wii/Connect Wii Remote 3': '@(Alt+F7)', 'Wii/Connect Wii Remote 4': '@(Alt+F8)', 'Wii/Connect Balance Board': '@(Alt+F9)',
  'Emulation Speed/Disable Emulation Speed Limit': 'TAB',
  ...Object.fromEntries([1, 2, 3, 4, 5, 6, 7, 8].flatMap((i) => [[`Load State/Load State Slot ${i}`, `F${i}`], [`Save State/Save State Slot ${i}`, `@(Shift+F${i})`]])),
  'Other State Hotkeys/Undo Load State': 'F12', 'Other State Hotkeys/Undo Save State': '@(Shift+F12)',
  'GBA Core/Load ROM': '@(`Ctrl`+`Shift`+`O`)', 'GBA Core/Unload ROM': '@(`Ctrl`+`Shift`+`W`)', 'GBA Core/Reset': '@(`Ctrl`+`Shift`+`R`)',
  'GBA Volume/Volume Down': '`SUBTRACT`', 'GBA Volume/Volume Up': '`ADD`', 'GBA Volume/Volume Toggle Mute': '`M`',
  'GBA Window Size/1x': '`NUMPAD1`', 'GBA Window Size/2x': '`NUMPAD2`', 'GBA Window Size/3x': '`NUMPAD3`', 'GBA Window Size/4x': '`NUMPAD4`',
  'USB Emulation Devices/Show Skylanders Portal': '@(Ctrl+P)', 'USB Emulation Devices/Show Infinity Base': '@(Ctrl+I)',
};
const DOL_NUM = (stickKey) => ({ num: true, min: 0, max: 50, unit: '%', stickKey, in: (r) => Math.round(parseFloat(r) || 0), out: (v) => String(v) });
const DOL_GC = [['Buttons/A', 'A'], ['Buttons/B', 'B'], ['Buttons/X', 'X'], ['Buttons/Y', 'Y'], ['Buttons/Z', 'Z'], ['Buttons/Start', 'Start'],
  ['Triggers/L', 'L'], ['Triggers/R', 'R'], ['Triggers/L-Analog', 'L (analogique)'], ['Triggers/R-Analog', 'R (analogique)'],
  ['D-Pad/Up', 'Croix haut'], ['D-Pad/Down', 'Croix bas'], ['D-Pad/Left', 'Croix gauche'], ['D-Pad/Right', 'Croix droite'],
  ['Main Stick/Up', 'Stick haut'], ['Main Stick/Down', 'Stick bas'], ['Main Stick/Left', 'Stick gauche'], ['Main Stick/Right', 'Stick droite'],
  ['C-Stick/Up', 'Stick C haut'], ['C-Stick/Down', 'Stick C bas'], ['C-Stick/Left', 'Stick C gauche'], ['C-Stick/Right', 'Stick C droite'],
  ['Main Stick/Dead Zone', 'Zone morte du stick', DOL_NUM('Main Stick/Up')], ['C-Stick/Dead Zone', 'Zone morte du stick C', DOL_NUM('C-Stick/Up')]];
const DOL_WII = [['Buttons/A', 'A'], ['Buttons/B', 'B'], ['Buttons/1', '1'], ['Buttons/2', '2'], ['Buttons/-', '−'], ['Buttons/+', '+'], ['Buttons/Home', 'Home'],
  ['D-Pad/Up', 'Croix haut'], ['D-Pad/Down', 'Croix bas'], ['D-Pad/Left', 'Croix gauche'], ['D-Pad/Right', 'Croix droite'],
  ['Shake/X', 'Secouer'], ['Nunchuk/Buttons/C', 'Nunchuk C'], ['Nunchuk/Buttons/Z', 'Nunchuk Z'],
  ['Nunchuk/Stick/Up', 'Nunchuk stick haut'], ['Nunchuk/Stick/Down', 'Nunchuk stick bas'], ['Nunchuk/Stick/Left', 'Nunchuk stick gauche'], ['Nunchuk/Stick/Right', 'Nunchuk stick droite'],
  ['Nunchuk/Stick/Dead Zone', 'Zone morte du stick Nunchuk', DOL_NUM('Nunchuk/Stick/Up')]];
const DOL_HK = [['General/Toggle Pause', 'Pause'], ['General/Stop', 'Arrêter'], ['General/Reset', 'Réinitialiser'], ['General/Toggle Fullscreen', 'Plein écran'], ['General/Take Screenshot', "Capture d'écran"],
  ['Emulation Speed/Disable Emulation Speed Limit', 'Vitesse illimitée'], ['Emulation Speed/Decrease Emulation Speed', 'Ralentir'], ['Emulation Speed/Increase Emulation Speed', 'Accélérer'],
  ['Frame Advance/Frame Advance', 'Image par image'], ['Load State/Load from Selected Slot', 'Chargement rapide (emplacement actif)'], ['Save State/Save to Selected Slot', 'Sauvegarde rapide (emplacement actif)'],
  ['Other State Hotkeys/Increase Selected State Slot', 'Emplacement suivant'], ['Other State Hotkeys/Decrease Selected State Slot', 'Emplacement précédent'],
  ...[1, 2, 3, 4].flatMap((i) => [[`Save State/Save State Slot ${i}`, `Sauvegarder emplacement ${i}`], [`Load State/Load State Slot ${i}`, `Charger emplacement ${i}`]]),
  ['Wii/Connect Wii Remote 1', 'Connecter la Wiimote 1'], ['General/Open Achievements', 'Succès RetroAchievements']];
const DOL = {
  id: 'dolphin', name: 'Dolphin',
  match: (exe) => /dolphin/i.test(path.basename(exe)),
  dir(exe) {
    const d = path.dirname(exe);
    if (fs.existsSync(path.join(d, 'portable.txt'))) return path.join(d, 'User', 'Config');
    const doc = path.join(docs(), 'Dolphin Emulator');
    if (fs.existsSync(doc)) return path.join(doc, 'Config');
    return path.join(appData(), 'Dolphin Emulator', 'Config');
  },
  where: { GCPad1: 'GCPadNew.ini', GCPad2: 'GCPadNew.ini', GCPad3: 'GCPadNew.ini', GCPad4: 'GCPadNew.ini', Wiimote1: 'WiimoteNew.ini', Wiimote2: 'WiimoteNew.ini', Wiimote3: 'WiimoteNew.ini', Wiimote4: 'WiimoteNew.ini', Hotkeys: 'Hotkeys.ini' },
  groups: [...[1, 2, 3, 4].map((n) => ({ id: 'GCPad' + n, title: 'GameCube ' + n, items: DOL_GC })), ...[1, 2, 3, 4].map((n) => ({ id: 'Wiimote' + n, title: 'Wiimote ' + n, items: DOL_WII })), { id: 'Hotkeys', title: 'Raccourcis', items: DOL_HK }],
  devs: {},
  devOf(gid) {
    if (gid === 'Hotkeys') return undefined;
    return +this.padDev(gid).split('/')[1];
  },
  padDev(gid, idx) {
    if (idx != null) return this.padDev(gid).replace(/^(\w+)\/\d+\//, `$1/${+idx}/`);
    const d = this.devs[gid] || '';
    if (/^(XInput|SDL|WGInput)\//.test(d)) return d;
    const other = Object.values(this.devs).find((x) => /^(XInput|SDL|WGInput)\//.test(x));
    const n = /(\d)$/.exec(gid), i = n && gid !== 'Hotkeys' ? +n[1] - 1 : 0;   // joueur n : n-ième manette du même type
    return (other || 'XInput/0/Gamepad').replace(/^(\w+)\/\d+\//, `$1/${i}/`);
  },
  encode(b, gid) {
    if (b.t === 'none') return '';
    const dev = this.devs[gid] || '';
    if (b.t === 'key') {
      const k = dikName(b.code);
      const mods = [b.ctrl && 'Ctrl', b.alt && 'Alt', b.shift && 'Shift'].filter(Boolean);
      const expr = mods.length ? `@(${[...mods, k].join('+')})` : quote(k);
      if (dev.startsWith('DInput/0/Keyboard')) return expr;
      if (mods.length) throw new Error('combinaison de touches possible seulement si ce groupe utilise le clavier');
      return '`' + DOL_KB + ':' + k + '`';
    }
    const pd = this.padDev(gid, gid === 'Hotkeys' ? null : b.dev), fam = pd.split('/')[0];
    const name = b.t === 'btn' ? DOL_PAD[fam][b.i] : DOL_AXIS(b.a, b.dir);
    if (!name) throw new Error("ce bouton n'existe pas pour cette manette dans Dolphin");
    return pd === dev ? quote(name) : '`' + pd + ':' + name + '`';
  },
  text(raw) {
    if (!raw) return '—';
    let s = raw.replace(/`/g, '');
    const m = /^@\((.+)\)$/.exec(s); if (m) s = m[1];
    s = s.replace(/^DInput\/0\/Keyboard Mouse:/, '').replace(/^(XInput|SDL|WGInput)\/(\d+)\/[^:]+:/, (_x, _f, n) => `Manette ${+n + 1} `);
    for (const fam of Object.values(DOL_PAD)) { const i = fam.indexOf(s); if (i >= 0) return 'Manette ' + PAD_FR[i]; }
    const ax = /^(Left|Right) ([XY])([+-])$/.exec(s.replace(/^Manette \d+ /, ''));
    if (ax) return 'Manette ' + AXIS_FR((ax[1] === 'Left' ? 0 : 2) + (ax[2] === 'Y' ? 1 : 0), ax[2] === 'Y' ? (ax[3] === '+' ? -1 : 1) : (ax[3] === '-' ? -1 : 1));
    return s.replace('Shift', 'Maj').replace('RETURN', 'Entrée').replace('ESCAPE', 'Échap').replace('SPACE', 'Espace');
  },
  decode(raw) {
    let s = String(raw || '').replace(/`/g, '');
    if (/^DInput\/0\/Keyboard/.test(s) || /^@\(/.test(s)) return null;
    s = s.replace(/^(XInput|SDL|WGInput)\/\d+\/[^:]+:/, '');
    for (const fam of Object.values(DOL_PAD)) { const i = fam.indexOf(s); if (i >= 0) return { t: 'btn', i }; }
    const ax = /^(Left|Right) ([XY])([+-])$/.exec(s);
    if (ax) return { t: 'axis', a: (ax[1] === 'Left' ? 0 : 2) + (ax[2] === 'Y' ? 1 : 0), dir: ax[2] === 'Y' ? (ax[3] === '+' ? -1 : 1) : (ax[3] === '-' ? -1 : 1) };
    return null;
  },
  load(exe) {
    const dir = this.dir(exe), inis = {};
    for (const [gid, f] of Object.entries(this.where)) {
      const t = readText(path.join(dir, f));
      inis[f] = new Ini(t === null ? '' : t);
      if (t === null && f !== 'Hotkeys.ini') throw new Error(`fichier introuvable : ${path.join(dir, f)}. Ouvre une fois les réglages manette de Dolphin pour le créer.`);
    }
    const hk = inis['Hotkeys.ini'];
    if (!hk.keys('Hotkeys').length) {   // jamais modifiés : Dolphin utilise ses valeurs par défaut, on les recopie pour ne rien perdre en écrivant
      hk.set('Hotkeys', 'Device', DOL_KB);
      for (const [k, v] of Object.entries(DOL_HK_DEFAULTS)) hk.set('Hotkeys', k, v);
    }
    this.inis = inis;
    for (const gid of Object.keys(this.where)) this.devs[gid] = inis[this.where[gid]].get(gid, 'Device') || '';
    return { files: [...new Set(Object.values(this.where))].map((f) => path.join(dir, f)), get: (gid, key) => inis[this.where[gid]].get(gid, key) };
  },
  save(exe, changes) {
    this.load(exe);
    const dir = this.dir(exe), touched = new Set();
    for (const c of changes.filter((x) => x.key === '#dev')) {   // changement de manette : appareil du groupe et touches manette déjà écrites
      const f = this.where[c.group], ini = this.inis[f], np = this.padDev(c.group, c.raw), fam = np.split('/')[0];
      for (const [k, v] of ini.keys(c.group)) {
        if (k === 'Device') { if (/^(XInput|SDL|WGInput)\//.test(v)) ini.set(c.group, k, np); }
        else if (v.includes(fam + '/')) ini.set(c.group, k, v.replace(new RegExp(fam + '\\/\\d+\\/', 'g'), `${fam}/${+c.raw}/`));
      }
      this.devs[c.group] = ini.get(c.group, 'Device') || '';
      touched.add(f);
    }
    for (const c of changes.filter((x) => x.key !== '#dev')) {
      const f = this.where[c.group];
      if (c.group !== 'GCPad1' && c.group !== 'Wiimote1' && c.group !== 'Hotkeys' && !this.inis[f].get(c.group, 'Device')) this.inis[f].set(c.group, 'Device', this.padDev(c.group));
      if (/^Wiimote[2-4]$/.test(c.group) && !/^[12]$/.test((this.inis[f].get(c.group, 'Source') || '').trim())) this.inis[f].set(c.group, 'Source', '1');   // Wiimote émulée
      const gc = /^GCPad([2-4])$/.exec(c.group);
      if (gc) {   // port GameCube branché : manette standard (6) dans Dolphin.ini
        const df = path.join(dir, 'Dolphin.ini'), di = this.inis['Dolphin.ini'] || (this.inis['Dolphin.ini'] = new Ini(readText(df) || ''));
        const k = 'SIDevice' + (+gc[1] - 1), v = (di.get('Core', k) || '').trim();
        if (!v || v === '0') { di.set('Core', k, '6'); touched.add('Dolphin.ini'); }
      }
      this.inis[f].set(c.group, c.key, c.raw);
      touched.add(f);
    }
    for (const f of touched) writeWithBackup(path.join(dir, f), this.inis[f].toString());
    return [...touched].map((f) => path.join(dir, f));
  },
};

// ======================= Azahar (config/qt-config.ini, format Qt) =======================
const QK = { Escape: 0x01000000, Tab: 0x01000001, Backspace: 0x01000003, Enter: 0x01000004, NumpadEnter: 0x01000005, Insert: 0x01000006, Delete: 0x01000007, Pause: 0x01000008, PrintScreen: 0x01000009,
  Home: 0x01000010, End: 0x01000011, ArrowLeft: 0x01000012, ArrowUp: 0x01000013, ArrowRight: 0x01000014, ArrowDown: 0x01000015, PageUp: 0x01000016, PageDown: 0x01000017,
  ShiftLeft: 0x01000020, ShiftRight: 0x01000020, ControlLeft: 0x01000021, ControlRight: 0x01000021, AltLeft: 0x01000023, AltRight: 0x01000023, CapsLock: 0x01000024, ScrollLock: 0x01000026, Space: 0x20 };
const QSEQ = { Escape: 'Esc', Tab: 'Tab', Backspace: 'Backspace', Enter: 'Return', NumpadEnter: 'Enter', Insert: 'Ins', Delete: 'Del', Pause: 'Pause', PrintScreen: 'Print', Home: 'Home', End: 'End',
  ArrowLeft: 'Left', ArrowUp: 'Up', ArrowRight: 'Right', ArrowDown: 'Down', PageUp: 'PgUp', PageDown: 'PgDown', Space: 'Space' };
function qtCode(b) {
  if (QK[b.code] !== undefined) return QK[b.code];
  const f = /^F(\d+)$/.exec(b.code); if (f) return 0x01000030 + (+f[1] - 1);
  const ch = (b.ch || '').toUpperCase();
  if (ch.length === 1 && ch.charCodeAt(0) < 256) return ch.charCodeAt(0);
  throw new Error('touche non reconnue');
}
const SDL_IDX = [0, 1, 2, 3, 9, 10, null, null, 4, 6, 7, 8, 11, 12, 13, 14, 5];   // bouton du navigateur → bouton SDL GameController
const AZ_BTN = [['button_a', 'A'], ['button_b', 'B'], ['button_x', 'X'], ['button_y', 'Y'], ['button_l', 'L'], ['button_r', 'R'], ['button_zl', 'ZL'], ['button_zr', 'ZR'],
  ['button_start', 'Start'], ['button_select', 'Select'], ['button_home', 'Home'], ['button_up', 'Croix haut'], ['button_down', 'Croix bas'], ['button_left', 'Croix gauche'], ['button_right', 'Croix droite']];
const AZ_SC_FR = { 'Continue/Pause Emulation': 'Pause / reprendre', 'Toggle Screen Layout': "Disposition des écrans", 'Swap Screens': 'Inverser les écrans', 'Fullscreen': 'Plein écran',
  'Capture Screenshot': "Capture d'écran", 'Restart Emulation': 'Redémarrer', 'Stop Emulation': 'Arrêter', 'Toggle Speed Limit': 'Limite de vitesse', 'Increase Speed Limit': 'Accélérer',
  'Decrease Speed Limit': 'Ralentir', 'Exit Azahar': 'Quitter Azahar', 'Exit Fullscreen': 'Quitter le plein écran', 'Load Amiibo': 'Charger un Amiibo', 'Remove Amiibo': 'Retirer l’Amiibo',
  'Advance Frame': 'Image par image', 'Toggle Frame Advancing': 'Mode image par image', 'Load File': 'Ouvrir un fichier', 'Toggle Filter Bar': 'Barre de filtre', 'Toggle Status Bar': "Barre d'état",
  'Rotate Screens Upright': 'Rotation des écrans', 'Toggle Per-Game Speed': 'Vitesse par jeu', 'Toggle Texture Dumping': 'Export des textures', 'Toggle Custom Textures': 'Textures perso',
  'Increase 3D Factor': '3D +', 'Decrease 3D Factor': '3D −', 'Quick Save': 'Sauvegarde rapide', 'Quick Load': 'Chargement rapide' };
const unq = (v) => (v && v[0] === '"' && v[v.length - 1] === '"' ? v.slice(1, -1).replace(/\\"/g, '"').replace(/\\\\/g, '\\') : v || '');
const AZ = {
  id: 'azahar', name: 'Azahar',
  match: (exe) => /azahar|lime3ds|citra/i.test(path.basename(exe)),
  file(exe) {
    const d = path.dirname(exe);
    if (fs.existsSync(path.join(d, 'user'))) return path.join(d, 'user', 'config', 'qt-config.ini');
    const n = /lime3ds/i.test(exe) ? 'Lime3DS' : /citra/i.test(exe) && !/azahar/i.test(exe) ? 'Citra' : 'Azahar';
    return path.join(appData(), n, 'config', 'qt-config.ini');
  },
  groups: [],
  devOf(gid) { return gid === 'btn' ? (this.port || 0) : undefined; },
  encode(b, gid) {
    if (gid === 'sc') {
      if (b.t === 'none') return '';
      if (b.t !== 'key') throw new Error('raccourcis Azahar : clavier uniquement');
      const k = QSEQ[b.code] || (/^F\d+$/.test(b.code) ? b.code : (b.ch || '').toUpperCase());
      if (!k) throw new Error('touche non reconnue');
      return (b.ctrl ? 'Ctrl+' : '') + (b.alt ? 'Alt+' : '') + (b.shift ? 'Shift+' : '') + k;
    }
    if (b.t === 'none') return '';
    if (b.t === 'key') {
      if (b.ctrl || b.alt || b.shift) throw new Error("Azahar n'accepte pas de combinaison pour un bouton");
      return `code:${qtCode(b)},engine:keyboard`;
    }
    if (b.dev != null) this.port = +b.dev;
    if (!this.guid) throw new Error("aucune manette n'est encore configurée dans Azahar : impossible de connaître son identifiant. Assigne d'abord au clavier.");
    const base = `engine:sdl,guid:${this.guid},maptype:guid+port,port:${this.port || 0}`;
    if (b.t === 'btn') {
      if (b.i === 6 || b.i === 7) return `api:controller,axis:${b.i === 6 ? 4 : 5},direction:+,${base},threshold:0.5`;
      return `api:controller,button:${SDL_IDX[b.i]},${base}`;
    }
    return `api:controller,axis:${b.a},direction:${b.dir < 0 ? '-' : '+'},${base},threshold:${b.dir < 0 ? '-0.5' : '0.5'}`;
  },
  text(raw, gid) {
    if (!raw) return '—';
    if (gid === 'sc') return raw.replace('Shift', 'Maj');
    const p = Object.fromEntries(raw.split(',').map((x) => x.split(':')).filter((x) => x.length === 2));
    if (p.engine === 'keyboard') {
      const c = +p.code, sp = Object.entries(QK).find(([, v]) => v === c);
      if (sp) return FUNC[sp[0]] || sp[0];
      if (c >= 0x01000030 && c < 0x01000050) return 'F' + (c - 0x01000030 + 1);
      return String.fromCharCode(c);
    }
    if (p.engine === 'sdl') {
      if (p.button !== undefined) { const i = SDL_IDX.indexOf(+p.button); return 'Manette ' + (i >= 0 ? PAD_FR[i] : p.button); }
      if (p.axis === '4' || p.axis === '5') return 'Manette ' + (p.axis === '4' ? 'LT' : 'RT');
      if (p.axis !== undefined) return 'Manette ' + AXIS_FR(+p.axis, p.direction === '-' ? -1 : 1);
    }
    return p.name || raw;
  },
  decode(raw) {
    const p = Object.fromEntries(String(raw || '').split(',').map((x) => x.split(':')).filter((x) => x.length === 2));
    if (p.engine !== 'sdl') return null;
    if (p.button !== undefined) { const i = SDL_IDX.indexOf(+p.button); return i >= 0 ? { t: 'btn', i } : null; }
    if (p.axis === '4' || p.axis === '5') return { t: 'btn', i: p.axis === '4' ? 6 : 7 };
    if (p.axis !== undefined) return { t: 'axis', a: +p.axis, dir: p.direction === '-' ? -1 : 1 };
    return null;
  },
  load(exe) {
    const f = this.file(exe), txt = readText(f);
    if (txt === null) throw new Error(`fichier introuvable : ${f}. Lance Azahar une fois pour le créer.`);
    const ini = new Ini(txt);
    const prof = (+unq(ini.get('Controls', 'profile')) || 0) + 1;
    this.pre = `profiles\\${prof}\\`;
    const ctl = ini.keys('Controls').map(([, v]) => v).join(' ');
    const g = /guid:([0-9a-f]{32})/.exec(ctl); this.guid = g ? g[1] : '';
    const pt = /guid:[0-9a-f]{32}[^"]*?port:(\d+)/.exec(ctl); this.port = pt ? +pt[1] : 0;
    const sc = ini.keys('UI').map(([k]) => /^Shortcuts\\Main%20Window\\(.+)\\KeySeq$/.exec(k)).filter(Boolean).map((m) => m[1]);
    this.groups = [{ id: 'btn', title: 'Boutons', items: AZ_BTN },
      { id: 'sc', title: 'Raccourcis (clavier)', items: sc.map((k) => { const n = decodeURIComponent(k.replace(/\\/g, '/')); return [k, AZ_SC_FR[n] || n]; }) }];
    return {
      files: [f],
      get: (gid, key) => (gid === 'btn' ? unq(ini.get('Controls', this.pre + key)) : unq(ini.get('UI', `Shortcuts\\Main%20Window\\${key}\\KeySeq`))),
    };
  },
  save(exe, changes) {
    const f = this.file(exe), ini = new Ini(readText(f));
    const q = (v) => (/[,"\\;=]/.test(v) ? '"' + v.replace(/\\/g, '\\\\').replace(/"/g, '\\"') + '"' : v);
    for (const c of changes.filter((x) => x.key === '#dev')) {   // changement de manette : port SDL des boutons du profil actif
      for (const [k, v] of ini.keys('Controls')) if (k.startsWith(this.pre) && /engine:sdl/.test(v) && /port:\d+/.test(v)) ini.set('Controls', k, v.replace(/port:\d+/, 'port:' + (+c.raw)), '=');
    }
    for (const c of changes.filter((x) => x.key !== '#dev')) {
      const sec = c.group === 'btn' ? 'Controls' : 'UI';
      const key = c.group === 'btn' ? this.pre + c.key : `Shortcuts\\Main%20Window\\${c.key}\\KeySeq`;
      ini.set(sec, key + '\\default', 'false', '=');
      ini.set(sec, key, q(c.raw), '=');
    }
    writeWithBackup(f, ini.toString());
    return [f];
  },
};

// ======================= PPSSPP (memstick\PSP\SYSTEM\controls.ini [ControlMapping], zone morte dans ppsspp.ini) =======================
// Une ligne par bouton PSP : liste « appareil-code » séparée par des virgules (1 = clavier, 20 = manette XInput, 10 = DirectInput),
// « : » pour une combinaison. Codes = NKCODE d'Android ; axes = 4000 + axe*2 (+1 pour le sens négatif).
const PP_NK = { Enter: 66, NumpadEnter: 160, Escape: 111, Space: 62, Tab: 61, Backspace: 67, Delete: 112, Insert: 124, Home: 122, End: 123, PageUp: 92, PageDown: 93,
  ArrowUp: 19, ArrowDown: 20, ArrowLeft: 21, ArrowRight: 22, ShiftLeft: 59, ShiftRight: 60, ControlLeft: 113, ControlRight: 114, AltLeft: 57, AltRight: 58,
  CapsLock: 115, ScrollLock: 116, Pause: 121, PrintScreen: 120, Minus: 69, Equal: 70, BracketLeft: 71, BracketRight: 72, Backslash: 73, Semicolon: 74, Quote: 75,
  Slash: 76, Backquote: 68, Comma: 55, Period: 56, NumpadAdd: 157, NumpadSubtract: 156, NumpadMultiply: 155, NumpadDivide: 154, NumpadDecimal: 158 };
const PP_NK_FR = { 66: 'Entrée', 160: 'Pavé Entrée', 111: 'Échap', 62: 'Espace', 61: 'Tab', 67: 'Retour arr.', 112: 'Suppr', 124: 'Inser', 122: 'Début', 123: 'Fin', 92: 'Page ↑', 93: 'Page ↓',
  19: '↑', 20: '↓', 21: '←', 22: '→', 59: 'Maj G', 60: 'Maj D', 113: 'Ctrl G', 114: 'Ctrl D', 57: 'Alt', 58: 'Alt Gr', 115: 'Verr. maj', 116: 'Arrêt défil', 121: 'Pause', 120: 'Impr. écran',
  69: '-', 70: '=', 71: '[', 72: ']', 73: '\\', 74: ';', 75: "'", 76: '/', 68: '`', 55: ',', 56: '.', 157: 'Pavé +', 156: 'Pavé −', 155: 'Pavé *', 154: 'Pavé /', 158: 'Pavé .' };
function ppKey(b) {   // PPSSPP (Windows) lit la touche selon la disposition du clavier : on part du caractère pour les lettres
  const ch = (b.ch || '').toLowerCase();
  if (/^[a-z]$/.test(ch)) return 29 + ch.charCodeAt(0) - 97;
  if (PP_NK[b.code]) return PP_NK[b.code];
  let m = /^Key([A-Z])$/.exec(b.code); if (m) return 29 + m[1].charCodeAt(0) - 65;
  m = /^Digit(\d)$/.exec(b.code); if (m) return 7 + +m[1];
  m = /^Numpad(\d)$/.exec(b.code); if (m) return 144 + +m[1];
  m = /^F(\d+)$/.exec(b.code); if (m && +m[1] <= 12) return 130 + +m[1];
  throw new Error('touche non reconnue');
}
function ppKeyText(c) {
  if (c >= 29 && c <= 54) return String.fromCharCode(65 + c - 29);
  if (c >= 7 && c <= 16) return String(c - 7);
  if (c >= 131 && c <= 142) return 'F' + (c - 130);
  if (c >= 144 && c <= 153) return 'Pavé ' + (c - 144);
  return PP_NK_FR[c] || 'Touche ' + c;
}
// manette XInput (appareil 20) : bouton du navigateur → NKCODE ; sticks : X+ = droite, Y+ = haut (XInput n'inverse pas)
const PP_BTN = [96, 97, 99, 100, 102, 103, null, null, 109, 108, 106, 107, 19, 20, 21, 22, 3];
const PP_TRIG = { 6: 4034, 7: 4036 };
const PP_AX = [0, 1, 11, 14];
const ppAxisCode = (a, dir) => 4000 + PP_AX[a] * 2 + ((a % 2 ? -dir : dir) < 0 ? 1 : 0);
function ppPad(code) {   // NKCODE / axe XInput → touche neutre (aperçu de la manette)
  const i = PP_BTN.indexOf(code); if (i >= 0) return { t: 'btn', i };
  for (const [k, v] of Object.entries(PP_TRIG)) if (v === code) return { t: 'btn', i: +k };
  if (code === 4046 || code === 4044) return { t: 'btn', i: code === 4046 ? 6 : 7 };   // gâchettes, 2e axe envoyé par XInput
  if (code >= 4000) { const ax = (code - 4000) >> 1, neg = (code - 4000) & 1, a = PP_AX.indexOf(ax); if (a >= 0) return { t: 'axis', a, dir: (a % 2 ? !neg : neg) ? -1 : 1 }; }
  return null;
}
const ppParts = (raw) => String(raw || '').split(',').map((x) => x.trim()).filter(Boolean);
const ppDev = (part) => +part.split(':')[0].split('-')[0];
const PP_KB = (p) => ppDev(p) === 1, PP_XI = (p) => ppDev(p) === 20, PP_ANYPAD = (p) => ppDev(p) >= 10;
function ppPartText(part) {
  return part.split(':').map((x) => {
    const [d, c] = x.split('-').map(Number);
    if (d === 1) return ppKeyText(c);
    if (d === 2) return 'Souris ' + c;
    const pad = d === 20 ? ppPad(c) : null;
    if (pad) return 'Manette ' + (pad.t === 'btn' ? PAD_FR[pad.i] : AXIS_FR(pad.a, pad.dir));
    return (d === 10 ? 'DirectInput ' : 'Manette ') + (c >= 4000 ? 'axe ' + ((c - 4000) >> 1) + ((c - 4000) & 1 ? '−' : '+') : 'bouton ' + c);
  }).join(' + ');
}
const PP_PSP = [['Up', 'Croix haut'], ['Down', 'Croix bas'], ['Left', 'Croix gauche'], ['Right', 'Croix droite'], ['Cross', 'Croix ✕'], ['Circle', 'Rond ○'], ['Square', 'Carré □'], ['Triangle', 'Triangle △'],
  ['L', 'L'], ['R', 'R'], ['Start', 'Start'], ['Select', 'Select'], ['An.Up', 'Stick haut'], ['An.Down', 'Stick bas'], ['An.Left', 'Stick gauche'], ['An.Right', 'Stick droite']];
const PP_HK = [['Pause', 'Pause (menu)'], ['Fast-forward', 'Vitesse max (maintenir)'], ['SpeedToggle', 'Choix de vitesse'], ['Rewind', 'Rembobiner'], ['Save State', 'Sauvegarde rapide'],
  ['Load State', 'Chargement rapide'], ['Next Slot', 'Emplacement suivant'], ['Previous Slot', 'Emplacement précédent'], ['Toggle Fullscreen', 'Plein écran'], ['Screenshot', "Capture d'écran"],
  ['Mute toggle', 'Muet'], ['Reset', 'Redémarrer'], ['Analog limiter', 'Limiteur analogique'], ['RapidFire', 'Tir rapide']];
const PP_DZ = { num: true, min: 0, max: 100, unit: '%', sticks: [0, 2], in: (r) => (r === undefined || r === '' ? 15 : Math.round((parseFloat(r) || 0) * 100)), out: (v) => (v / 100).toFixed(6) };
const PP = {
  id: 'ppsspp', name: 'PPSSPP',
  match: (exe) => /ppsspp/i.test(path.basename(exe)),
  dir(exe) {   // dossier memstick : à côté de l'exe (version zip), sinon Documents\PPSSPP (version installée, installed.txt)
    const d = path.dirname(exe), inst = path.join(d, 'installed.txt');
    if (fs.existsSync(inst)) {
      const p = (readText(inst) || '').split(/\r?\n/)[0].trim();
      return path.join(p && fs.existsSync(p) ? p : path.join(docs(), 'PPSSPP'), 'PSP', 'SYSTEM');
    }
    return path.join(d, 'memstick', 'PSP', 'SYSTEM');
  },
  groups: [{ id: 'kb', title: 'Clavier', items: PP_PSP }, { id: 'pad', title: 'Manette', items: [...PP_PSP, ['AnalogDeadzone', 'Zone morte du stick', PP_DZ]] }, { id: 'hk', title: 'Raccourcis', items: PP_HK }],
  // kb / pad : seulement la partie clavier / manette XInput de la ligne ; raccourcis : la ligne entière (tous appareils)
  pick(line, gid) {
    const p = ppParts(line);
    if (gid === 'kb') return p.filter(PP_KB).join(',');
    if (gid === 'pad') { const x = p.filter(PP_XI); return (x.length ? x : p.filter(PP_ANYPAD)).join(','); }
    return p.join(',');
  },
  encode(b, gid) {
    if (gid === 'kb' && b.t !== 'key' && b.t !== 'none') throw new Error('onglet Clavier : appuie sur une touche du clavier');
    if (gid === 'pad' && b.t === 'key') throw new Error('onglet Manette : appuie sur un bouton de la manette');
    let part = '';
    if (b.t === 'key') part = [b.ctrl && 113, b.alt && 57, b.shift && 59, ppKey(b)].filter(Boolean).filter((c, i, a) => a.indexOf(c) === i).map((c) => '1-' + c).join(':');
    else if (b.t === 'btn') { const c = PP_TRIG[b.i] || PP_BTN[b.i]; if (c == null) throw new Error('bouton non reconnu'); part = '20-' + c; }
    else if (b.t === 'axis') part = '20-' + ppAxisCode(b.a, b.dir);
    return part;
  },
  text(raw) {   // DirectInput masqué quand il y a aussi du clavier ou de l'XInput (réglages par défaut de PPSSPP)
    let p = ppParts(raw); if (p.some((x) => !PP_ANYPAD(x) || PP_XI(x))) p = p.filter((x) => ppDev(x) !== 10);
    return p.length ? [...new Set(p.map(ppPartText))].join(' / ') : '—';
  },
  decode(raw) {
    const x = ppParts(raw).find((p) => PP_XI(p) && !p.includes(':'));
    return x ? ppPad(+x.split('-')[1]) : null;
  },
  load(exe) {
    const d = this.dir(exe), f = path.join(d, 'controls.ini'), txt = readText(f);
    if (txt === null) throw new Error(`fichier introuvable : ${f}. Lance PPSSPP une fois pour le créer.`);
    const ini = new Ini(txt), main = new Ini(readText(path.join(d, 'ppsspp.ini')) || '');
    return {
      files: [f, path.join(d, 'ppsspp.ini')],
      get: (gid, key) => (key === 'AnalogDeadzone' ? main.get('Control', key) : this.pick(ini.get('ControlMapping', key) || '', gid)),
    };
  },
  save(exe, changes) {
    const d = this.dir(exe), f = path.join(d, 'controls.ini'), mf = path.join(d, 'ppsspp.ini');
    const ini = new Ini(readText(f)), main = new Ini(readText(mf) || '');
    let mainChanged = false;
    for (const c of changes) {
      if (c.key === 'AnalogDeadzone') { main.set('Control', c.key, c.raw); mainChanged = true; continue; }
      // la nouvelle touche remplace celles du même type (clavier ou manette XInput) ; ✕ sur un raccourci efface tout
      const p = ppParts(ini.get('ControlMapping', c.key)), np = ppParts(c.raw);
      const kbNew = c.group === 'kb' || (c.group === 'hk' && np.some(PP_KB));
      let line;
      if (c.group === 'hk' && !np.length) line = '';
      else if (kbNew) line = [...np, ...p.filter((x) => !PP_KB(x))].join(',');
      else { const kb = p.filter(PP_KB), rest = p.filter((x) => !PP_KB(x) && !PP_XI(x)); line = [...kb, ...np, ...rest].join(','); }
      ini.set('ControlMapping', c.key, line);
    }
    writeWithBackup(f, ini.toString());
    const out = [f];
    if (mainChanged) { writeWithBackup(mf, main.toString()); out.push(mf); }
    return out;
  },
};

// ======================= Cemu (controllerProfiles\controller0.xml, controller1.xml) =======================
// Un fichier XML par joueur : <emulated_controller><type>…</type><controller>(api, uuid, mappings)</controller>…
// Chaque bouton Wii U (mapping) appartient à un seul appareil : clavier (codes VK Windows) ou manette (XInput / SDL, numéros Cemu).
function xmlParse(txt) {   // mini-lecteur XML (éléments + texte), suffisant pour les profils Cemu
  const root = { name: '#root', kids: [] }, stack = [root];
  const re = /<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!\[CDATA\[([\s\S]*?)\]\]>|<\/([^\s>]+)\s*>|<([^\s/>]+)[^>]*?(\/?)>|([^<]+)/g;
  const unesc = (t) => t.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
  let m;
  while ((m = re.exec(txt))) {
    const top = stack[stack.length - 1];
    if (m[1] !== undefined) top.text = (top.text || '') + m[1];
    else if (m[2]) { if (stack.length > 1) stack.pop(); }
    else if (m[3]) { const el = { name: m[3], kids: [] }; top.kids.push(el); if (!m[4]) stack.push(el); }
    else if (m[5] !== undefined && m[5].trim()) top.text = (top.text || '') + unesc(m[5].trim());
  }
  return root.kids[0] || null;
}
function xmlOut(el, ind = '') {
  const esc = (t) => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  if (!el.kids.length) return `${ind}<${el.name}>${esc(el.text || '')}</${el.name}>`;
  return `${ind}<${el.name}>\n${el.kids.map((k) => xmlOut(k, ind + '\t')).join('\n')}\n${ind}</${el.name}>`;
}
const xKid = (el, n) => el.kids.find((k) => k.name === n);
const xVal = (el, n) => { const k = xKid(el, n); return k ? (k.text || '') : undefined; };
const xSet = (el, n, v) => { let k = xKid(el, n); if (!k) { k = { name: n, kids: [] }; el.kids.push(k); } k.text = String(v); k.kids = []; return k; };
const xEl = (n, kids = [], text) => ({ name: n, kids, text });
// numéros des boutons Wii U selon le type de manette émulée (VPADController.h / ProController.h)
const CEMU_IDS = {
  'Wii U GamePad': { A: 1, B: 2, X: 3, Y: 4, L: 5, R: 6, ZL: 7, ZR: 8, Plus: 9, Minus: 10, Up: 11, Down: 12, Left: 13, Right: 14, L3: 15, R3: 16,
    LUp: 17, LDown: 18, LLeft: 19, LRight: 20, RUp: 21, RDown: 22, RLeft: 23, RRight: 24, Mic: 25, Screen: 26, Home: 27 },
  'Wii U Pro Controller': { A: 1, B: 2, X: 3, Y: 4, L: 5, R: 6, ZL: 7, ZR: 8, Plus: 9, Minus: 10, Home: 11, Up: 12, Down: 13, Left: 14, Right: 15, L3: 16, R3: 17,
    LUp: 18, LDown: 19, LLeft: 20, LRight: 21, RUp: 22, RDown: 23, RLeft: 24, RRight: 25 },
  Wiimote: { A: 1, B: 2, One: 3, Two: 4, NZ: 5, NC: 6, Plus: 7, Minus: 8, Up: 9, Down: 10, Left: 11, Right: 12, LUp: 13, LDown: 14, LLeft: 15, LRight: 16, Home: 17 },
};
const CEMU_WII = [['A', 'A'], ['B', 'B'], ['One', '1'], ['Two', '2'], ['Plus', '+'], ['Minus', '−'], ['Home', 'Home'], ['Up', 'Croix haut'], ['Down', 'Croix bas'], ['Left', 'Croix gauche'], ['Right', 'Croix droite'],
  ['NC', 'Nunchuk C'], ['NZ', 'Nunchuk Z'], ['LUp', 'Nunchuk stick haut'], ['LDown', 'Nunchuk stick bas'], ['LLeft', 'Nunchuk stick gauche'], ['LRight', 'Nunchuk stick droite']];
const CE_TYPE_FR = { 'Wii U GamePad': 'GamePad', 'Wii U Pro Controller': 'manette Pro', Wiimote: 'Wiimote' };
const CEMU_ITEMS = [['A', 'A'], ['B', 'B'], ['X', 'X'], ['Y', 'Y'], ['L', 'L'], ['R', 'R'], ['ZL', 'ZL'], ['ZR', 'ZR'], ['Plus', '+ (Start)'], ['Minus', '− (Select)'], ['Home', 'Home'],
  ['Up', 'Croix haut'], ['Down', 'Croix bas'], ['Left', 'Croix gauche'], ['Right', 'Croix droite'], ['L3', 'Clic stick gauche'], ['R3', 'Clic stick droit'],
  ['LUp', 'Stick gauche haut'], ['LDown', 'Stick gauche bas'], ['LLeft', 'Stick gauche gauche'], ['LRight', 'Stick gauche droite'],
  ['RUp', 'Stick droit haut'], ['RDown', 'Stick droit bas'], ['RLeft', 'Stick droit gauche'], ['RRight', 'Stick droit droite'],
  ['Screen', "Changer d'écran (TV / GamePad)"], ['Mic', 'Micro (souffler)']];
const CEMU_DZ = (sticks) => ({ num: true, min: 0, max: 100, unit: '%', sticks, in: (r) => Math.round((parseFloat(r) || 0) * 100), out: (v) => String(+(v / 100).toFixed(2)) });
// bouton du navigateur → numéro Cemu (XInput : bit de wButtons, 42/43 = gâchettes ; SDL : SDL_GameControllerButton)
const CE_XI = [12, 13, 14, 15, 8, 9, 42, 43, 5, 4, 6, 7, 0, 1, 2, 3, null];
const CE_SDL = [0, 1, 2, 3, 9, 10, 42, 43, 4, 6, 7, 8, 11, 12, 13, 14, 5];
// stick (a, dir) → axe Cemu : 38 X+, 39 Y+, 40 RX+, 41 RY+, 44 X−, 45 Y−, 46 RX−, 47 RY− ; XInput Y+ = haut, SDL Y+ = bas
const ceAxis = (a, dir, sdl) => { const pos = a % 2 ? (sdl ? dir > 0 : dir < 0) : dir > 0; return (a < 2 ? 38 : 40) + (a % 2) + (pos ? 0 : 6); };
function ceAxisPad(code, sdl) {
  const n = code >= 44 ? code - 6 : code, pos = code < 44, a = (n >= 40 ? 2 : 0) + ((n - 38) % 2);
  return { t: 'axis', a, dir: a % 2 ? ((sdl ? pos : !pos) ? 1 : -1) : (pos ? 1 : -1) };
}
const VK = { Enter: 13, NumpadEnter: 13, Escape: 27, Space: 32, Tab: 9, Backspace: 8, ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40, Insert: 45, Delete: 46,
  Home: 36, End: 35, PageUp: 33, PageDown: 34, ShiftLeft: 160, ShiftRight: 161, ControlLeft: 162, ControlRight: 163, AltLeft: 164, AltRight: 164, CapsLock: 20,
  NumpadAdd: 107, NumpadSubtract: 109, NumpadMultiply: 106, NumpadDivide: 111, NumpadDecimal: 110, Pause: 19, ScrollLock: 145, PrintScreen: 44,
  Semicolon: 186, Equal: 187, Comma: 188, Minus: 189, Period: 190, Slash: 191, Backquote: 192, BracketLeft: 219, Backslash: 220, BracketRight: 221, Quote: 222, IntlBackslash: 226 };
const VK_CH = { ',': 188, '.': 190, '-': 189, '=': 187, '+': 187 };   // touches dont le code VK suit le caractère (toutes dispositions)
const VK_FR = { 13: 'Entrée', 27: 'Échap', 32: 'Espace', 9: 'Tab', 8: 'Retour arr.', 37: '←', 38: '↑', 39: '→', 40: '↓', 45: 'Inser', 46: 'Suppr', 36: 'Début', 35: 'Fin', 33: 'Page ↑', 34: 'Page ↓',
  16: 'Maj', 17: 'Ctrl', 18: 'Alt', 160: 'Maj G', 161: 'Maj D', 162: 'Ctrl G', 163: 'Ctrl D', 164: 'Alt', 165: 'Alt Gr', 20: 'Verr. maj', 107: 'Pavé +', 109: 'Pavé −', 106: 'Pavé *', 111: 'Pavé /', 110: 'Pavé .',
  19: 'Pause', 145: 'Arrêt défil', 44: 'Impr. écran', 186: ';', 187: '=', 188: ',', 189: '-', 190: '.', 191: '/', 192: '`', 219: '[', 220: '\\', 221: ']', 222: "'", 226: '<' };
function vkOf(b) {
  const ch = (b.ch || '').toUpperCase();
  if (/^[A-Z]$/.test(ch)) return ch.charCodeAt(0);
  let m = /^Key([A-Z])$/.exec(b.code); if (m && !ch) return m[1].charCodeAt(0);
  m = /^Digit(\d)$/.exec(b.code); if (m) return 48 + +m[1];
  m = /^Numpad(\d)$/.exec(b.code); if (m) return 96 + +m[1];
  m = /^F(\d+)$/.exec(b.code); if (m) return 111 + +m[1];
  if (VK_CH[b.ch]) return VK_CH[b.ch];
  if (VK[b.code]) return VK[b.code];
  if (m = /^Key([A-Z])$/.exec(b.code)) return m[1].charCodeAt(0);
  throw new Error('touche non reconnue');
}
function vkText(c) {
  if ((c >= 65 && c <= 90) || (c >= 48 && c <= 57)) return String.fromCharCode(c);
  if (c >= 96 && c <= 105) return 'Pavé ' + (c - 96);
  if (c >= 112 && c <= 135) return 'F' + (c - 111);
  return VK_FR[c] || 'Touche ' + c;
}
const CE_PLAYERS = { c0: 0, c1: 1, c2: 2, c3: 3 };
const CE = {
  id: 'cemu', name: 'Cemu',
  match: (exe) => /^cemu/i.test(path.basename(exe)),
  dir(exe) {   // même ordre que Cemu : dossier « portable », ancienne install (settings.xml à côté de l'exe), sinon %APPDATA%\Cemu
    const d = path.dirname(exe);
    if (fs.existsSync(path.join(d, 'portable'))) return path.join(d, 'portable', 'controllerProfiles');
    if (fs.existsSync(path.join(d, 'settings.xml'))) return path.join(d, 'controllerProfiles');
    return path.join(appData(), 'Cemu', 'controllerProfiles');
  },
  file: (exe, gid) => path.join(CE.dir(exe), `controller${CE_PLAYERS[gid]}.xml`),
  groups: [],
  docs: {},
  read(exe, gid) {   // profil du joueur ; créé en mémoire s'il n'existe pas (joueur 1 = GamePad, joueur 2 = manette Pro)
    const t = readText(this.file(exe, gid));
    const doc = t ? xmlParse(t) : null;
    if (doc && doc.name === 'emulated_controller' && CEMU_IDS[xVal(doc, 'type')]) return doc;
    if (doc && doc.name === 'emulated_controller' && xVal(doc, 'type')) throw new Error(`type de manette « ${xVal(doc, 'type')} » non pris en charge (joueur ${CE_PLAYERS[gid] + 1})`);
    return xEl('emulated_controller', [xEl('type', [], gid === 'c0' ? 'Wii U GamePad' : 'Wii U Pro Controller')]);
  },
  ctrls: (doc) => doc.kids.filter((k) => k.name === 'controller'),
  // manette de chaque joueur = API Cemu + identifiant (« XInput|0 », « SDLController|0_0300…») ; les manettes SDL viennent des profils déjà faits dans Cemu
  devOf(gid) { const p = this.pads[gid] || { api: 'XInput', uuid: String(CE_PLAYERS[gid]) }; return `${p.api}|${p.uuid}`; },
  devOpts() {
    const opts = [0, 1, 2, 3].map((i) => ({ v: `XInput|${i}`, t: `XInput · Manette ${i + 1}` }));
    for (const s of this.sdl) opts.push({ v: `SDLController|${s.uuid}`, t: `SDL · ${s.name || 'Manette'} (${+s.uuid.split('_')[0] + 1})` });
    return opts;
  },
  padAt(gid, dev) {   // manette du joueur, ou celle choisie (« api|uuid »)
    if (typeof dev === 'string' && dev.includes('|')) { const [api, uuid] = dev.split('|'); return { api, uuid }; }
    const p = this.pads[gid] || { api: 'XInput', uuid: String(CE_PLAYERS[gid]) };
    if (dev == null) return p;
    return { api: p.api, uuid: p.api === 'XInput' ? String(+dev) : p.uuid.replace(/^\d+_/, `${+dev}_`) };
  },
  scanSdl(exe) {   // manettes SDL connues de Cemu : tous les profils du dossier controllerProfiles
    const out = [], dir = this.dir(exe);
    let files = []; try { files = fs.readdirSync(dir).filter((f) => /\.xml$/i.test(f)); } catch { /* pas encore de dossier */ }
    for (const f of files) {
      let doc = null; try { doc = xmlParse(readText(path.join(dir, f)) || ''); } catch { /* fichier illisible */ }
      if (!doc) continue;
      for (const c of doc.kids.filter((k) => k.name === 'controller' && xVal(k, 'api') === 'SDLController')) {
        const uuid = xVal(c, 'uuid') || ''; if (uuid && !out.some((x) => x.uuid === uuid)) out.push({ uuid, name: xVal(c, 'display_name') || '' });
      }
    }
    return out;
  },
  padOf(doc) {   // manette déjà utilisée dans ce profil (XInput ou SDL), sinon la manette XInput du joueur
    const c = this.ctrls(doc).find((k) => /^(XInput|SDLController)$/.test(xVal(k, 'api')));
    return c ? { api: xVal(c, 'api'), uuid: xVal(c, 'uuid'), name: xVal(c, 'display_name') || '' } : null;
  },
  encode(b, gid) {
    if (b.t === 'none') return '';
    if (b.t === 'key') {
      if ((b.ctrl || b.alt || b.shift) && !isMod(b.code)) throw new Error("Cemu n'accepte pas de combinaison pour un bouton");
      return `Keyboard|keyboard|${vkOf(b)}`;
    }
    const p = this.padAt(gid, b.dev), sdl = p.api === 'SDLController';
    if (b.t === 'btn') { const c = (sdl ? CE_SDL : CE_XI)[b.i]; if (c == null) throw new Error("ce bouton n'est pas lisible par Cemu en XInput"); return `${p.api}|${p.uuid}|${c}`; }
    return `${p.api}|${p.uuid}|${ceAxis(b.a, b.dir, sdl)}`;
  },
  text(raw) {
    if (!raw) return '—';
    const [api, , c] = raw.split('|'), n = +c;
    if (api === 'Keyboard') return vkText(n);
    const pad = this.decode(raw);
    if (pad) return 'Manette ' + (pad.t === 'btn' ? PAD_FR[pad.i] : AXIS_FR(pad.a, pad.dir));
    return `${api} ${n >= 38 ? 'axe' : 'bouton'} ${n}`;
  },
  decode(raw) {
    const [api, , c] = String(raw || '').split('|'), n = +c;
    if (api !== 'XInput' && api !== 'SDLController') return null;
    const sdl = api === 'SDLController';
    if (n >= 38 && n <= 47 && n !== 42 && n !== 43) return ceAxisPad(n, sdl);
    const i = (sdl ? CE_SDL : CE_XI).indexOf(n);
    return i >= 0 ? { t: 'btn', i } : null;
  },
  load(exe) {
    this.docs = {}; this.pads = {}; this.sdl = this.scanSdl(exe);
    const groups = [];
    for (const gid of Object.keys(CE_PLAYERS)) {
      const doc = this.read(exe, gid), type = xVal(doc, 'type'), ids = CEMU_IDS[type];
      this.docs[gid] = doc; this.pads[gid] = this.padOf(doc);
      const title = `Joueur ${CE_PLAYERS[gid] + 1} (${CE_TYPE_FR[type]})`;
      groups.push({ id: gid, title, items: type === 'Wiimote' ? [...CEMU_WII, ['dz:axis', 'Zone morte du stick Nunchuk', CEMU_DZ([0])]]
        : [...CEMU_ITEMS.filter(([k]) => ids[k]), ['dz:axis', 'Zone morte du stick gauche', CEMU_DZ([0])], ['dz:rotation', 'Zone morte du stick droit', CEMU_DZ([2])]] });
    }
    this.groups = groups;
    const get = (gid, key) => {
      const doc = this.docs[gid];
      if (key.startsWith('dz:')) {
        const p = this.pads[gid], c = p && this.ctrls(doc).find((k) => xVal(k, 'api') === p.api && xVal(k, 'uuid') === p.uuid), sec = c && xKid(c, key.slice(3));
        const v = sec && xVal(sec, 'deadzone');
        return v != null ? v : (p && p.api === 'SDLController' ? '0.25' : '0.15');
      }
      const id = CEMU_IDS[xVal(doc, 'type')][key];
      for (const c of this.ctrls(doc)) {
        const ms = xKid(c, 'mappings');
        const e = ms && ms.kids.find((x) => x.name === 'entry' && +xVal(x, 'mapping') === id);
        if (e) return `${xVal(c, 'api')}|${xVal(c, 'uuid')}|${xVal(e, 'button')}`;
      }
      return '';
    };
    return { files: Object.keys(CE_PLAYERS).map((g) => this.file(exe, g)), get };
  },
  ctrlNode(doc, api, uuid) {   // nœud <controller> de cet appareil, créé si besoin
    let c = this.ctrls(doc).find((k) => xVal(k, 'api') === api && xVal(k, 'uuid') === uuid);
    if (!c) {
      const sd = (this.sdl || []).find((x) => x.uuid === uuid);
      const name = api === 'Keyboard' ? 'Keyboard' : api === 'XInput' ? `Controller ${+uuid + 1}` : (sd && sd.name) || 'Controller';
      c = xEl('controller', [xEl('api', [], api), xEl('uuid', [], uuid), xEl('display_name', [], name)]);
      if (api !== 'Keyboard') c.kids.push(xEl('rumble', [], '0'), xEl('axis', [xEl('deadzone', [], '0.15'), xEl('range', [], '1')]), xEl('rotation', [xEl('deadzone', [], '0.15'), xEl('range', [], '1')]), xEl('trigger', [xEl('deadzone', [], '0.15'), xEl('range', [], '1')]));
      c.kids.push(xEl('mappings'));
      doc.kids.push(c);
    }
    return c;
  },
  save(exe, changes) {
    this.load(exe);
    const touched = new Set();
    for (const ch of changes.filter((x) => x.key === '#dev')) {   // changement de manette : le nœud de la manette du joueur change d'identifiant
      const doc = this.docs[ch.group], p = this.pads[ch.group]; if (!doc) continue;
      if (!p) { this.pads[ch.group] = this.padAt(ch.group, ch.raw); continue; }   // pas encore de manette : les touches suivantes l'ajouteront
      const c = this.ctrls(doc).find((k) => xVal(k, 'api') === p.api && xVal(k, 'uuid') === p.uuid), np = this.padAt(ch.group, ch.raw);
      if (!c || (np.api === p.api && np.uuid === p.uuid)) continue;
      const other = this.ctrls(doc).find((k) => k !== c && xVal(k, 'api') === np.api && xVal(k, 'uuid') === np.uuid);
      if (other) doc.kids.splice(doc.kids.indexOf(other), 1);   // la manette choisie était déjà là : elle reprend les touches du joueur
      if (np.api !== p.api) {   // XInput ↔ SDL : numéros des boutons et sens de l'axe Y différents
        const ms = xKid(c, 'mappings');
        if (ms) for (const e of ms.kids.filter((x) => x.name === 'entry')) {
          const pad = this.decode(`${p.api}|${p.uuid}|${xVal(e, 'button')}`); if (!pad) continue;
          xSet(e, 'button', this.encode({ ...pad, dev: `${np.api}|${np.uuid}` }, ch.group).split('|')[2]);
        }
        xSet(c, 'api', np.api);
      }
      xSet(c, 'uuid', np.uuid);
      const sd = this.sdl.find((x) => x.uuid === np.uuid);
      xSet(c, 'display_name', np.api === 'XInput' ? `Controller ${+np.uuid + 1}` : (sd && sd.name) || 'Controller');
      this.pads[ch.group] = np; touched.add(ch.group);
    }
    for (const ch of changes.filter((x) => x.key !== '#dev')) {
      const doc = this.docs[ch.group]; if (!doc) continue;
      touched.add(ch.group);
      if (ch.key.startsWith('dz:')) {
        const p = this.padAt(ch.group, ch.dev);
        const c = this.ctrlNode(doc, p.api, p.uuid);
        let sec = xKid(c, ch.key.slice(3));
        if (!sec) { sec = xEl(ch.key.slice(3), [xEl('deadzone', [], ch.raw), xEl('range', [], '1')]); c.kids.splice(c.kids.findIndex((k) => k.name === 'mappings'), 0, sec); } else xSet(sec, 'deadzone', ch.raw);
        if (!this.pads[ch.group]) this.pads[ch.group] = p;
        continue;
      }
      const id = CEMU_IDS[xVal(doc, 'type')][ch.key]; if (!id) continue;
      for (const c of this.ctrls(doc)) { const ms = xKid(c, 'mappings'); if (ms) ms.kids = ms.kids.filter((x) => !(x.name === 'entry' && +xVal(x, 'mapping') === id)); }
      if (!ch.raw) continue;
      const [api, uuid, btn] = ch.raw.split('|');
      const c = this.ctrlNode(doc, api, uuid);
      if (api !== 'Keyboard' && !this.pads[ch.group]) this.pads[ch.group] = { api, uuid };
      let ms = xKid(c, 'mappings'); if (!ms) { ms = xEl('mappings'); c.kids.push(ms); }
      ms.kids.push(xEl('entry', [xEl('mapping', [], String(id)), xEl('button', [], btn)]));
      ms.kids.sort((a, b) => +xVal(a, 'mapping') - +xVal(b, 'mapping'));
    }
    const out = [];
    for (const gid of touched) {
      const f = this.file(exe, gid);
      writeWithBackup(f, '<?xml version="1.0" encoding="UTF-8"?>\n' + xmlOut(this.docs[gid]) + '\n');
      out.push(f);
    }
    return out;
  },
};

const ADAPTERS = [RA, P2, DOL, AZ, PP, CE];
const adapterFor = (exe) => (exe ? ADAPTERS.find((a) => a.match(exe)) : null);

function running(exe) {
  if (process.platform !== 'win32') return false;
  try {
    const out = execFileSync('tasklist', ['/FI', `IMAGENAME eq ${path.basename(exe)}`, '/NH'], { encoding: 'utf-8', windowsHide: true, timeout: 5000 });
    return out.toLowerCase().includes(path.basename(exe).toLowerCase());
  } catch { return false; }
}

function load(exe) {
  const ad = adapterFor(exe);
  if (!ad) return { ok: false, unsupported: true, error: "Cet émulateur n'est pas encore pris en charge par l'éditeur intégré (RALibretro, PCSX2, Dolphin, Azahar, PPSSPP et Cemu le sont)." };
  if (!fs.existsSync(exe)) return { ok: false, error: 'Exécutable introuvable : ' + exe };
  try {
    const m = ad.load(exe);
    return {
      ok: true, id: ad.id, name: ad.name, files: m.files,
      groups: ad.groups.map((g) => ({ id: g.id, title: g.title, dev: ad.devOf ? ad.devOf(g.id) : undefined, devOpts: ad.devOpts && ad.devOf && ad.devOf(g.id) !== undefined ? ad.devOpts(g.id) : undefined, items: g.items.map(([key, label, opt]) => {
        const raw = m.get(g.id, key) || '';
        if (opt && opt.num) {   // réglage chiffré (zone morte) : sticks physiques concernés pour l'aperçu
          const ref = opt.stickKey ? ad.decode(m.get(g.id, opt.stickKey)) : null;
          return { key, label, num: true, min: opt.min, max: opt.max, step: opt.step || 1, unit: opt.unit, value: opt.in(raw), sticks: opt.sticks || (ref && ref.t === 'axis' ? [ref.a < 2 ? 0 : 2] : [0]) };
        }
        return { key, label, raw, text: ad.text(raw, g.id), pad: ad.decode ? ad.decode(raw) : null };
      }) })),
    };
  } catch (e) { return { ok: false, error: e.message }; }
}
// convertit une touche neutre au format de l'émulateur (pour l'aperçu avant d'enregistrer)
function encode(exe, group, bind) {
  const ad = adapterFor(exe);
  try { if (!ad) throw new Error('émulateur non pris en charge'); ad.load(exe); const raw = ad.encode(bind, group); return { ok: true, raw, text: ad.text(raw, group), pad: ad.decode ? ad.decode(raw) : null }; } catch (e) { return { ok: false, error: e.message }; }
}
function save(exe, changes) {
  const ad = adapterFor(exe);
  if (!ad) return { ok: false, error: 'émulateur non pris en charge' };
  if (running(exe)) return { ok: false, error: `${ad.name} est ouvert : ferme-le avant d'enregistrer (il écraserait les changements en quittant).` };
  try {
    ad.load(exe);
    for (const c of changes) if (c.num !== undefined && c.key !== '#dev') {   // valeur affichée → format du fichier
      const g = ad.groups.find((x) => x.id === c.group), it = g && g.items.find(([k]) => k === c.key);
      if (!it || !it[2] || !it[2].num) throw new Error('réglage inconnu : ' + c.key);
      c.raw = it[2].out(Math.max(it[2].min, Math.min(it[2].max, Math.round(+c.num || 0))));
    }
    return { ok: true, files: ad.save(exe, changes) };
  } catch (e) { return { ok: false, error: e.message }; }
}

// ---------- détection des émulateurs déposés dans le dossier « emulators » à côté d'Emuglob.exe ----------
const KNOWN_EXE = { 'ralibretro.exe': 'ralibretro', 'dolphin.exe': 'dolphin', 'pcsx2-qt.exe': 'pcsx2', 'pcsx2.exe': 'pcsx2', 'ppssppwindows64.exe': 'ppsspp', 'ppssppwindows.exe': 'ppsspp',
  'azahar.exe': 'azahar', 'cemu.exe': 'cemu', 'eden.exe': 'eden', 'lichii.exe': 'lichii' };
function emuRoots(base) { return ['emulators', 'Emulators', 'emulateurs', 'Emulateurs'].map((d) => path.join(base, d)).filter((d, i, a) => a.findIndex((x) => x.toLowerCase() === d.toLowerCase()) === i && fs.existsSync(d)); }
function detect(base) {
  const found = {};
  const walk = (dir, depth) => {
    let ents = [];
    try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of ents) if (e.isFile() && KNOWN_EXE[e.name.toLowerCase()] && !found[KNOWN_EXE[e.name.toLowerCase()]]) found[KNOWN_EXE[e.name.toLowerCase()]] = path.join(dir, e.name);
    if (depth < 3) for (const e of ents) if (e.isDirectory() && !/^(cores|saves|system|assets|plugins|locales|resources|shaders|cache|languages|sys|user)$/i.test(e.name)) walk(path.join(dir, e.name), depth + 1);
  };
  const roots = emuRoots(base);
  try { const ud = path.join(require('electron').app.getPath('userData'), 'emulators'); if (fs.existsSync(ud)) roots.push(ud); } catch { /* hors Electron */ }
  for (const r of roots) walk(r, 0);
  return found;
}

// ======================= réglages rapides (barre en jeu) : lus à chaud, écrits quand l'émulateur est fermé =======================
const RES = [['1', 'Native'], ['2', '2x (720p)'], ['3', '3x (1080p)'], ['4', '4x (1440p)'], ['6', '6x (4K)']];
const YN = (no, yes) => [[no, 'Non'], [yes, 'Oui']];
const QUICK = {
  dolphin: (exe) => { const d = DOL.dir(exe), g = path.join(d, 'GFX.ini'), m = path.join(d, 'Dolphin.ini'); return [
    { key: 'res', label: 'Résolution interne', file: g, sec: 'Settings', k: 'InternalResolution', opts: RES, def: '1' },
    { key: 'vsync', label: 'Synchro verticale (VSync)', file: g, sec: 'Hardware', k: 'VSync', opts: YN('False', 'True'), def: 'False' },
    { key: 'fps', label: 'Afficher les FPS', file: g, sec: 'Settings', k: 'ShowFPS', opts: YN('False', 'True'), def: 'False' },
    { key: 'speed', label: 'Vitesse du jeu', file: m, sec: 'Core', k: 'EmulationSpeed', opts: [['1', 'Normale (100 %)'], ['0', 'Illimitée'], ['0.5', '50 %'], ['2', '200 %']], def: '1' },
  ]; },
  pcsx2: (exe) => { const f = P2.file(exe); return [
    { key: 'res', label: 'Résolution interne', file: f, sec: 'EmuCore/GS', k: 'upscale_multiplier', opts: RES, def: '1' },
    { key: 'vsync', label: 'Synchro verticale (VSync)', file: f, sec: 'EmuCore/GS', k: 'VsyncEnable', opts: YN('false', 'true'), def: 'false' },
    { key: 'fps', label: 'Afficher les FPS', file: f, sec: 'EmuCore/GS', k: 'OsdShowFPS', opts: YN('false', 'true'), def: 'false' },
  ]; },
};
// Azahar : langue de la console = sauvegarde système « config » de la nand (bloc 0x000A0002, 1 octet), région et résolution = qt-config.ini
// (format Qt : « clé\\default=true » fait ignorer la valeur, donc on le passe à false)
const CTR_LANGS = [['0', '日本語 (japonais)'], ['1', 'English'], ['2', 'Français'], ['3', 'Deutsch'], ['4', 'Italiano'], ['5', 'Español'], ['6', '简体中文 (chinois simplifié)'], ['7', '한국어 (coréen)'], ['8', 'Nederlands'], ['9', 'Português'], ['10', 'Русский'], ['11', '繁體中文 (chinois traditionnel)']];
function azNand(exe) {
  const qt = AZ.file(exe), def = path.join(path.dirname(path.dirname(qt)), 'nand'), ini = new Ini(readText(qt) || '');
  const v = (k) => unq((ini.get('Data%20Storage', k) || ini.get('Data Storage', k) || '').trim());
  return v('use_custom_storage') === 'true' && v('nand_directory') ? path.normalize(v('nand_directory').replace(/\\\\/g, '\\')) : def;
}
const ctrCfg = (exe) => path.join(azNand(exe), 'data', '0'.repeat(32), 'sysdata', '00010017', '00000000', 'config');
function ctrLangAt(b) {
  const n = b.readUInt16LE(0);
  if (n < 1 || n > 1000 || 4 + n * 12 > b.length) throw new Error('config 3DS illisible');
  for (let k = 0; k < n; k++) { const o = 4 + k * 12; if (b.readUInt32LE(o) === 0x000A0002 && b.readUInt16LE(o + 8) === 1) return o + 4; }
  throw new Error('langue 3DS introuvable');
}
QUICK.azahar = (exe) => { const f = AZ.file(exe), c = ctrCfg(exe); return [
  { key: 'lang', label: 'Langue de la console (et des jeux)', file: c, bin: true, opts: CTR_LANGS, def: '1',
    get: () => { try { const b = fs.readFileSync(c); return String(b[ctrLangAt(b)]); } catch { return undefined; } },
    put: (v) => { const b = fs.readFileSync(c); b[ctrLangAt(b)] = +v; fs.copyFileSync(c, c + '.bak'); fs.writeFileSync(c, b); } },
  { key: 'region', label: 'Région de la console', file: f, sec: 'System', k: 'region_value', qt: true, def: '-1',
    opts: [['-1', 'Automatique (selon le jeu)'], ['0', 'Japon'], ['1', 'Amérique du Nord'], ['2', 'Europe'], ['3', 'Australie'], ['4', 'Chine'], ['5', 'Corée'], ['6', 'Taïwan']] },
  { key: 'res', label: 'Résolution interne', file: f, sec: 'Renderer', k: 'resolution_factor', qt: true, def: '1',
    opts: [['0', 'Auto (taille de la fenêtre)'], ['1', 'Native (400×240)'], ['2', '2x'], ['3', '3x (720p)'], ['4', '4x'], ['5', '5x (1080p)'], ['6', '6x'], ['8', '8x (4K)']] },
]; };
const sameVal = (a, b) => (a !== '' && !isNaN(a) && b !== '' && !isNaN(b) ? parseFloat(a) === parseFloat(b) : String(a).toLowerCase() === String(b).toLowerCase());
function quickFor(exe) {
  const id = /dolphin/i.test(path.basename(exe || '')) ? 'dolphin' : /pcsx2/i.test(path.basename(exe || '')) ? 'pcsx2' : AZ.match(exe || '') ? 'azahar' : '';
  return id ? { id, items: QUICK[id](exe) } : null;
}
function quick(exe) {
  const q = quickFor(exe);
  if (!q) return { ok: false, error: 'pas de réglages rapides pour cet émulateur' };
  const cache = {};
  const items = q.items.map((it) => {
    let raw;
    if (it.bin) raw = it.get();
    else {
      const ini = cache[it.file] || (cache[it.file] = new Ini(readText(it.file) || ''));
      raw = it.qt && String(ini.get(it.sec, it.k + '\\default')).trim() === 'true' ? undefined : ini.get(it.sec, it.k);
    }
    const cur = raw === undefined ? it.def : raw.trim();
    const o = it.opts.find(([v]) => sameVal(v, cur));
    return { key: it.key, label: it.label, opts: o ? it.opts : [...it.opts, [cur, cur]], value: o ? o[0] : cur };
  });
  return { ok: true, id: q.id, items };
}
function quickSave(exe, values) {
  const q = quickFor(exe);
  if (!q) throw new Error('pas de réglages rapides pour cet émulateur');
  if (running(exe)) throw new Error("l'émulateur est encore ouvert");
  const byFile = {};
  for (const it of q.items) if (values[it.key] !== undefined && it.opts.some(([v]) => v === String(values[it.key]))) (byFile[it.file] = byFile[it.file] || []).push(it);
  for (const [f, its] of Object.entries(byFile)) {
    if (its[0].bin) { its.forEach((it) => it.put(String(values[it.key]))); continue; }
    const ini = new Ini(readText(f) || '');
    for (const it of its) {
      if (it.qt) { ini.set(it.sec, it.k + '\\default', 'false', '='); ini.set(it.sec, it.k, String(values[it.key]), '='); } else ini.set(it.sec, it.k, String(values[it.key]));
    }
    writeWithBackup(f, ini.toString());
  }
  return Object.values(byFile).reduce((n, a) => n + a.length, 0);
}

module.exports = { load, encode, save, bindText, isMod, Ini, detect, emuRoots, running, quick, quickSave, readText, writeWithBackup, adapters: { RA, P2, DOL, AZ, PP, CE } };
