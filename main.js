const { app, BrowserWindow, ipcMain, dialog, globalShortcut, shell, screen, powerSaveBlocker, protocol, net, nativeImage, desktopCapturer, session } = require('electron');
const path = require('path');
const fs = require('fs');
const { spawn, execFile } = require('child_process');
const crypto = require('crypto');
const { romHash } = require('./romhash');
const { identify } = require('./discid');
const { SaveVault, findExisting, importExisting, cemuSaveDir } = require('./saves');
const { DiscordPresence } = require('./discord');
const emucfg = require('./emucfg');

let win;
let vault = null;
const getVault = () => vault || (vault = new SaveVault(path.join(app.getPath('userData'), 'saves')));
const discord = new DiscordPresence((m) => embedLog(m));
// ID public de l'application Discord « Emuglob » (pas un secret) : intégré pour que l'utilisateur n'ait rien à configurer.
const DISCORD_APP_ID = '1572304397411680318';
const cfgPath = () => path.join(app.getPath('userData'), 'config.json');
const coverDir = () => path.join(app.getPath('userData'), 'covers');
const raCacheDir = () => path.join(app.getPath('userData'), 'ra-cache');
const backupDir = () => path.join(app.getPath('userData'), 'backups');
const winStatePath = () => path.join(app.getPath('userData'), 'window.json');
const readJson = (p) => JSON.parse(fs.readFileSync(p, 'utf-8'));
// ---------- mode portable : données dans data\ à côté de l'exe, chemins du même disque enregistrés en relatif ----------
const PORT_BASE = app.isPackaged ? path.dirname(process.execPath) : path.join(__dirname, '..');
const isPortable = () => fs.existsSync(path.join(PORT_BASE, 'portable.txt'));
const PTOKEN = '$EMUGLOB$';   // préfixe d'un chemin relatif au dossier d'Emuglob (survit à un changement de lettre de lecteur)
const mapStrings = (v, fn) => (typeof v === 'string' ? fn(v) : Array.isArray(v) ? v.map((x) => mapStrings(x, fn)) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, mapStrings(x, fn)])) : v);
const sameDrive = (p) => /^[a-z]:[\\/]/i.test(p) && /^[a-z]:/i.test(PORT_BASE) && p[0].toLowerCase() === PORT_BASE[0].toLowerCase();
const compactPath = (s) => (sameDrive(s) ? PTOKEN + path.win32.relative(PORT_BASE, s) : s);
const expandPath = (s) => (s.startsWith(PTOKEN) ? path.resolve(PORT_BASE, s.slice(PTOKEN.length) || '.') : s);
const cfgIn = (d) => mapStrings(d, expandPath);
const cfgOut = (d) => (isPortable() ? mapStrings(d, compactPath) : mapStrings(d, expandPath));
const listBackupFiles = () => { try { return fs.readdirSync(backupDir()).filter((f) => /^config-.*\.json$/.test(f)).sort(); } catch { return []; } };

// lecture : si le fichier est présent mais illisible, on reprend la dernière sauvegarde valable plutôt que de repartir d'une bibliothèque vide
// langue des boîtes de dialogue : celle choisie dans Emuglob, sinon celle du système
const L = (fr, en) => { let l = ''; try { l = readCfg().lang; } catch { /* config illisible */ } if (l !== 'fr' && l !== 'en') l = /^fr/i.test(app.getLocale()) ? 'fr' : 'en'; return l === 'en' ? en : fr; };
const readCfg = () => {
  try { return cfgIn(readJson(cfgPath())); } catch (err) {
    if (fs.existsSync(cfgPath())) {
      for (const f of listBackupFiles().reverse()) {
        try { const d = cfgIn(readJson(path.join(backupDir(), f))); embedLog(`config illisible (${err.message}) : reprise de ${f}`); return d; } catch { /* sauvegarde suivante */ }
      }
    }
    return { ralibretro: '', games: [] };
  }
};

function backupNow(tag) {
  try {
    if (!fs.existsSync(cfgPath())) return;
    fs.mkdirSync(backupDir(), { recursive: true });
    const stamp = new Date().toISOString().slice(0, 16).replace(/[T:]/g, '-');
    fs.copyFileSync(cfgPath(), path.join(backupDir(), `config-${stamp}${tag ? '-' + tag : ''}.json`));
    const all = listBackupFiles();
    while (all.length > 10) fs.unlinkSync(path.join(backupDir(), all.shift()));
  } catch { /* la sauvegarde est un plus */ }
}
function maybeBackup() {   // une sauvegarde automatique au plus toutes les 6 heures (10 conservées)
  const files = listBackupFiles();
  if (files.length) {
    try { if (Date.now() - fs.statSync(path.join(backupDir(), files[files.length - 1])).mtimeMs < 6 * 3600 * 1000) return; } catch { /* on sauvegarde */ }
  }
  backupNow('');
}
function writeConfig(data) {   // écriture atomique : un plantage en cours d'écriture ne peut plus corrompre la bibliothèque
  fs.mkdirSync(path.dirname(cfgPath()), { recursive: true });
  const tmp = cfgPath() + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(cfgOut(data), null, 2), 'utf-8');
  fs.renameSync(tmp, cfgPath());
}

// ---------- fenêtre : mémorise taille et position ----------
const onScreen = (b) => screen.getAllDisplays().some((d) => {
  const a = d.workArea;
  return b.x < a.x + a.width - 50 && b.x + b.width > a.x + 50 && b.y < a.y + a.height - 50 && b.y + b.height > a.y + 50;
});
function saveWinState() {
  if (!win || win.isDestroyed() || win.isFullScreen() || win.isMinimized()) return;
  try { fs.writeFileSync(winStatePath(), JSON.stringify({ ...win.getNormalBounds(), maximized: win.isMaximized() })); } catch { /* ignoré */ }
}
// fond de la fenêtre avant le premier affichage, assorti au thème (évite un flash sombre en thème clair)
const START_BG = { neon: '#080418', oled: '#000000', crt: '#0b0700', clair: '#eef2f7', pastel: '#f3eaff' };
function createWindow() {
  let st = null;
  try { st = readJson(winStatePath()); } catch { /* première ouverture */ }
  const opts = {
    title: 'Emuglob ' + app.getVersion(),   // version visible dans la barre de titre uniquement (Discord garde « Emuglob »)
    width: 1400, height: 820, backgroundColor: START_BG[(() => { try { return readCfg().theme; } catch { return ''; } })()] || '#140e3a', autoHideMenuBar: true,
    icon: path.join(__dirname, 'assets', process.platform === 'win32' ? 'logo.ico' : 'logo.png'),   // logo Emuglob (barre des tâches, fenêtre)
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false },
  };
  if (st && st.width >= 600 && st.height >= 400) {
    opts.width = st.width; opts.height = st.height;
    if (Number.isFinite(st.x) && Number.isFinite(st.y) && onScreen(st)) { opts.x = st.x; opts.y = st.y; }   // jamais hors écran (second écran débranché)
  }
  win = new BrowserWindow(opts);
  win.on('page-title-updated', (e) => e.preventDefault());   // garde « Emuglob x.y.z » malgré le <title> de la page
  win.setMenuBarVisibility(false);
  if (st && st.maximized) win.maximize();
  if (readCfg().startFullscreen) win.setFullScreen(true);
  let t;
  const later = () => { clearTimeout(t); t = setTimeout(saveWinState, 500); };
  win.on('resize', later); win.on('move', later); win.on('close', saveWinState);
  // l'écran de chargement (fenêtre séparée) suit la fenêtre quand on la déplace ou la redimensionne
  // (regroupé, seulement une fois l'écran affiché et seulement si la position change vraiment : sous Windows, des
  //  setBounds pendant le démarrage empêchaient l'animation de s'afficher)
  let ft = null;
  const follow = () => { if (!ft) ft = setTimeout(() => { ft = null; if (cover && coverRect) moveCover(coverRect); }, 30); };
  for (const ev of ['move', 'resize', 'maximize', 'unmaximize', 'enter-full-screen', 'leave-full-screen']) win.on(ev, follow);
  win.loadFile('index.html');
}

// ---------- mode hors ligne : images (jaquettes, badges, icônes RA) gardées sur disque ----------
// Les images des hôtes connus passent par ce cache : servies tout de suite si déjà vues, et toujours disponibles sans internet.
const IMG_HOSTS = /^(media\.retroachievements\.org|raw\.githubusercontent\.com|art\.gametdb\.com)$/;
const imgCacheDir = () => path.join(app.getPath('userData'), 'img-cache');
function imgType(b) {
  if (b[0] === 0x89 && b[1] === 0x50) return 'image/png';
  if (b[0] === 0xff && b[1] === 0xd8) return 'image/jpeg';
  if (b[0] === 0x47 && b[1] === 0x49) return 'image/gif';
  if (b[0] === 0x52 && b[1] === 0x49 && b[8] === 0x57) return 'image/webp';
  return 'application/octet-stream';
}
function cacheImages() {
  try {
    protocol.handle('https', async (req) => {
      let u;
      try { u = new URL(req.url); } catch { u = null; }
      if (!u || req.method !== 'GET' || !IMG_HOSTS.test(u.hostname)) return net.fetch(req, { bypassCustomProtocolHandlers: true });
      const file = path.join(imgCacheDir(), crypto.createHash('sha1').update(req.url).digest('hex'));
      const fromDisk = () => { try { const b = fs.readFileSync(file); return new Response(b, { headers: { 'content-type': imgType(b) } }); } catch { return null; } };
      const fresh = /^\/UserPic\//.test(u.pathname);   // avatars : ils peuvent changer, on retente le réseau d'abord
      if (!fresh || !net.isOnline()) { const hit = fromDisk(); if (hit) return hit; }
      try {
        const res = await net.fetch(req.url, { bypassCustomProtocolHandlers: true, signal: AbortSignal.timeout(20000) });
        if (!res.ok) return fromDisk() || res;
        const b = Buffer.from(await res.arrayBuffer());
        if (b.length < 16 * 1024 * 1024 && imgType(b).startsWith('image/')) {
          fs.mkdir(imgCacheDir(), { recursive: true }, () => fs.writeFile(file, b, () => {}));
        }
        return new Response(b, { status: res.status, headers: { 'content-type': res.headers.get('content-type') || imgType(b) } });
      } catch {
        return fromDisk() || new Response(null, { status: 504 });   // hors ligne et jamais vue : l'image est simplement masquée
      }
    });
  } catch (e) { embedLog('cache images : ' + e.message); }
}

app.whenReady().then(() => {
  cacheImages();
  // getDisplayMedia() de la page = la fenêtre de l'émulateur en cours (mode stream), rien d'autre
  session.defaultSession.setDisplayMediaRequestHandler((_req, cb) => { if (streamSource) cb({ video: streamSource }); else cb({}); });
  createWindow();
  // module d'intégration prêt dès le démarrage : au 1er lancement d'un jeu, il cache la fenêtre de l'émulateur dès sa création
  if ((process.platform === 'win32' || process.env.EMUGLOB_FAKE_EMBED) && readCfg().embedGames !== false) setTimeout(() => getHelper().catch((e) => embedLog('module : ' + e.message)), 4000);
});
app.on('window-all-closed', () => app.quit());

let saveLockedUntil = 0;   // empêche l'ancienne configuration en mémoire d'écraser une restauration / un import
ipcMain.handle('config:load', () => readCfg());
ipcMain.handle('config:save', (_e, data) => {
  if (Date.now() < saveLockedUntil) return true;
  maybeBackup();
  writeConfig(data);
  return true;
});

ipcMain.handle('portable:status', () => ({ portable: isPortable(), dir: isPortable() ? app.getPath('userData') : path.join(PORT_BASE, 'data'), data: app.getPath('userData') }));
// « Rendre portable » : copie les données de %APPDATA% dans data\ (l'original reste en place), crée portable.txt et relance
const PORT_KEEP = ['config.json', 'covers', 'saves', 'backups', 'ra-cache', 'img-cache', 'window.json'];
ipcMain.handle('portable:make', () => {
  if (isPortable()) return { ok: false, error: 'Emuglob est déjà en mode portable.' };
  const from = app.getPath('userData'), to = path.join(PORT_BASE, 'data');
  try {
    const probe = path.join(PORT_BASE, '.ecriture-test');
    fs.writeFileSync(probe, 'ok'); fs.unlinkSync(probe);
  } catch (e) { return { ok: false, error: `Impossible d'écrire dans ${PORT_BASE} (${e.code || e.message}). Déplace Emuglob dans un dossier à toi (pas Program Files).` }; }
  try {
    fs.mkdirSync(to, { recursive: true });
    for (const n of PORT_KEEP) {
      const src = path.join(from, n);
      if (fs.existsSync(src) && n !== 'config.json') fs.cpSync(src, path.join(to, n), { recursive: true, force: false, errorOnExist: false });
    }
    // la config pointe vers les jaquettes de %APPDATA% : on la réécrit vers data\ (comparaison sans tenir compte de la casse, comme Windows)
    const low = from.toLowerCase();
    const moved = mapStrings(readCfg(), (s) => (s.toLowerCase().startsWith(low + path.sep) ? to + s.slice(from.length) : s));
    fs.writeFileSync(path.join(PORT_BASE, 'portable.txt'), 'Emuglob : mode portable. Les données sont dans le dossier data. Supprime ce fichier pour revenir à %APPDATA%.\r\n');
    const cfgFile = path.join(to, 'config.json');
    if (fs.existsSync(cfgFile)) fs.copyFileSync(cfgFile, cfgFile + '.avant-portable');
    fs.writeFileSync(cfgFile, JSON.stringify(mapStrings(moved, compactPath), null, 2), 'utf-8');
    embedLog(`mode portable activé : ${from} → ${to}`);
    setTimeout(() => { app.relaunch(); app.exit(0); }, 600);
    return { ok: true, dir: to };
  } catch (e) { return { ok: false, error: e.message }; }
});
ipcMain.handle('backups:list', () => listBackupFiles().reverse().map((f) => {
  const p = path.join(backupDir(), f);
  let games = null;
  try { games = (readJson(p).games || []).length; } catch { /* illisible */ }
  return { name: f, mtime: fs.statSync(p).mtimeMs, games };
}));
ipcMain.handle('backups:restore', (_e, name) => {
  if (!/^config-[\w-]+\.json$/.test(name)) return { ok: false, error: 'nom invalide' };
  try {
    const d = readJson(path.join(backupDir(), name));
    if (!Array.isArray(d.games)) throw new Error('sauvegarde sans liste de jeux');
    backupNow('avant-restauration');
    saveLockedUntil = Date.now() + 5000;
    writeConfig(d);
    win.webContents.reloadIgnoringCache();
    return { ok: true, games: d.games.length };
  } catch (e) { return { ok: false, error: e.message }; }
});
// export : chemins complets, pour qu'il marche aussi hors mode portable
ipcMain.handle('backups:export', async () => {
  const r = await dialog.showSaveDialog(win, { title: L('Exporter la configuration', 'Export configuration'), defaultPath: 'emuglob-config.json', filters: [{ name: 'JSON', extensions: ['json'] }] });
  if (r.canceled) return { ok: false, canceled: true };
  try { fs.writeFileSync(r.filePath, JSON.stringify(readCfg(), null, 2), 'utf-8'); return { ok: true, path: r.filePath }; } catch (e) { return { ok: false, error: e.message }; }
});
ipcMain.handle('backups:import', async () => {
  const r = await dialog.showOpenDialog(win, { title: L('Importer une configuration', 'Import configuration'), properties: ['openFile'], filters: [{ name: 'JSON', extensions: ['json'] }] });
  if (r.canceled) return { ok: false, canceled: true };
  try {
    const d = readJson(r.filePaths[0]);
    if (!Array.isArray(d.games)) throw new Error('fichier sans liste de jeux');
    backupNow('avant-import');
    saveLockedUntil = Date.now() + 5000;
    writeConfig(d);
    win.webContents.reloadIgnoringCache();
    return { ok: true, games: d.games.length };
  } catch (e) { return { ok: false, error: e.message }; }
});

ipcMain.handle('dialog:files', async () => {
  const r = await dialog.showOpenDialog(win, { title: L('Ajouter des jeux', 'Add games'), properties: ['openFile', 'multiSelections'] });
  return r.canceled ? [] : r.filePaths;
});

ipcMain.handle('dialog:exe', async () => {
  const r = await dialog.showOpenDialog(win, {
    title: L("Choisir l'exécutable", 'Choose the executable'), properties: ['openFile'],
    filters: [{ name: L('Exécutable', 'Executable'), extensions: ['exe'] }, { name: L('Tous', 'All'), extensions: ['*'] }],
  });
  return r.canceled ? '' : r.filePaths[0];
});

// images choisies par l'utilisateur (fond d'écran, jaquette, icône) : formats d'image standard et GIF uniquement.
// On vérifie l'extension ET la signature du fichier (un fichier renommé en .png est refusé), puis on le copie sous un nom neutre.
const IMG_EXT = ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp'];
function imageKind(file) {
  const fd = fs.openSync(file, 'r'), b = Buffer.alloc(12);
  try { fs.readSync(fd, b, 0, 12, 0); } finally { fs.closeSync(fd); }
  if (b[0] === 0x89 && b.toString('latin1', 1, 4) === 'PNG') return 'png';
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpg';
  if (b.toString('latin1', 0, 4) === 'GIF8') return 'gif';
  if (b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP') return 'webp';
  if (b.toString('latin1', 0, 2) === 'BM') return 'bmp';
  return null;
}
async function pickImage(title, prefix) {
  const r = await dialog.showOpenDialog(win, {
    title, properties: ['openFile'], filters: [{ name: 'Images (PNG, JPG, WEBP, BMP, GIF)', extensions: IMG_EXT }],
  });
  if (r.canceled || !r.filePaths[0]) return '';
  const src = r.filePaths[0], ext = path.extname(src).slice(1).toLowerCase();
  let kind = null;
  try { if (fs.statSync(src).size <= 50 * 1024 * 1024) kind = imageKind(src); } catch { /* illisible */ }
  if (!IMG_EXT.includes(ext) || !kind) {
    dialog.showMessageBox(win, { type: 'warning', title: L('Fichier refusé', 'File rejected'), message: L("Ce fichier n'est pas une image valide.", 'This file is not a valid image.'), detail: L('Formats acceptés : PNG, JPG, WEBP, BMP et GIF (50 Mo maximum).', 'Accepted formats: PNG, JPG, WEBP, BMP and GIF (50 MB max).') });
    return '';
  }
  fs.mkdirSync(coverDir(), { recursive: true });
  const dest = path.join(coverDir(), `${String(prefix).replace(/[^a-z0-9_-]/gi, '')}-${Date.now()}.${kind}`);
  fs.copyFileSync(src, dest);
  return dest;
}
ipcMain.handle('dialog:cover', (_e, id) => pickImage(L('Choisir une jaquette', 'Choose a cover'), id));
ipcMain.handle('dialog:wallpaper', () => pickImage(L("Choisir un fond d'écran", 'Choose a wallpaper'), 'wallpaper'));

const SKIP_NAME = /^[~.]|\.(part|partial|crdownload|download|tmp|temp|!ut|!qb|aria2)$|\[\s*subset\s*-/i;
// vrai jeu ? (en-têtes / signatures, taille, texte) : évite d'ajouter readme, BIOS, sauvegardes renommées, fichiers vides…
// false seulement quand on est sûr que ce n'est pas un jeu ; formats sans signature fiable : contrôles de base seulement
const BIOS_NAME = /(^|[\s_.(\[-])bios([\s_.)\]-]|\d|$)|^scph[-_ ]?\d|^(dc_(boot|flash)|bios7|bios9|firmware|syscard\d?|sega_10[01]|mpr-\d+|neocdz?|kick\d+|7800 ?bios|5200|lynxboot|gb_?bios|gbc_?bios|sgb_?boot|disksys|pm_?bios|bs-x|keys|prod\.keys|title\.keys|aes_keys)\b/i;
const TEXT_OK = new Set(['.cue', '.gdi', '.ccd', '.hex', '.m3u']);
const romCache = new Map();
function looksLikeGame(p, ext) {
  let st; try { st = fs.statSync(p); } catch { return false; }
  const key = p + '|' + st.size + '|' + st.mtimeMs, hit = romCache.get(key);
  if (hit !== undefined) return hit;
  const ok = checkRom(p, ext, st.size);
  romCache.set(key, ok);
  return ok;
}
function checkRom(p, ext, size) {
  const name = path.basename(p, ext);
  if (BIOS_NAME.test(name) || /\bsubset\b/i.test(name) || /^(read ?me|lisez[- ]?moi|license|licence|changelog|notes?)$/i.test(name)) return false;
  if (size < (TEXT_OK.has(ext) ? 10 : 512)) return false;
  let b = Buffer.alloc(0);
  try {
    const fd = fs.openSync(p, 'r');
    try { b = Buffer.alloc(Math.min(size, 0x9400)); fs.readSync(fd, b, 0, b.length, 0); } finally { fs.closeSync(fd); }
  } catch { return true; }   // illisible (verrouillé…) : on ne juge pas
  const s = (o, t) => b.length >= o + t.length && b.toString('latin1', o, o + t.length) === t;
  const be = (o) => (b.length >= o + 4 ? b.readUInt32BE(o) : -1);
  if (b.every((x) => x === 0) || b.every((x) => x === 0xff)) return false;   // vide / effacé
  const head = b.subarray(0, 1024);
  const isText = !head.includes(0) && head.filter((x) => x === 9 || x === 10 || x === 13 || (x >= 32 && x < 127) || x >= 0xc2).length >= head.length * 0.97;
  if (TEXT_OK.has(ext)) {
    const t = head.toString('utf8');
    if (!isText) return false;
    if (ext === '.cue') return /\bFILE\b/i.test(t) && /\bTRACK\b/i.test(t);
    if (ext === '.gdi') return /^\s*\d+\s*\r?\n\s*1\s/.test(t);
    if (ext === '.hex') return /^:[0-9A-F]{8}/i.test(t);
    if (ext === '.ccd') return /\[CloneCD\]/i.test(t);
    return true;
  }
  if (isText) return false;   // readme, .md (markdown), .txt renommé…
  const iso9660 = () => { const t = b.toString('latin1'); return t.includes('CD001') || t.includes('BEA01') || t.includes('NSR0'); };
  const sega = () => /SEGA/.test(b.toString('latin1', 0x100, 0x110));
  switch (ext) {
    case '.nes': return s(0, 'NES\x1a');
    case '.fds': return s(0, 'FDS\x1a') || s(1, '*NINTENDO-HVC*');
    case '.gb': case '.gbc': {   // logo Nintendo (vérifié par la console) ou somme de l'en-tête
      if (be(0x104) === 0xceed6666) return true;
      let c = 0; for (let i = 0x134; i <= 0x14c && i < b.length; i++) c = (c - b[i] - 1) & 0xff;
      return b.length > 0x14d && c === b[0x14d];
    }
    case '.gba': return b[0xb2] === 0x96 || b[3] === 0xea;
    case '.nds': case '.dsi': {
      if (b.length < 0x160) return false;
      if (b.readUInt16LE(0x15c) === 0xcf56) return true;
      let c = 0xffff;
      for (let i = 0; i < 0x15e; i++) { c ^= b[i]; for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xa001 : c >>> 1; }
      return c === b.readUInt16LE(0x15e);
    }
    case '.z64': case '.n64': case '.v64': return [0x80371240, 0x37804012, 0x40123780, 0x80270740].includes(be(0)) || [0x80, 0x37, 0x40].includes(b[0]);
    case '.3ds': case '.cci': case '.cxi': case '.cia': case '.3dsx':   // fichiers 3DS souvent mal nommés (CXI ou 3DSX en .cci…)
      return s(0x100, 'NCSD') || s(0x100, 'NCCH') || s(0, '3DSX') || b.readUInt32LE(0) === 0x2020;
    case '.rvz': return s(0, 'RVZ\x01');
    case '.wia': return s(0, 'WIA\x01');
    case '.wbfs': return s(0, 'WBFS');
    case '.gcz': return b.readUInt32LE(0) === 0xb10bc001;
    case '.gcm': return be(0x1c) === 0xc2339f3d;
    case '.iso': return be(0x18) === 0x5d1c9ea3 || be(0x1c) === 0xc2339f3d || iso9660();
    case '.cso': return s(0, 'CISO') || s(0, 'ZISO');
    case '.pbp': return s(0, '\0PBP');
    case '.chd': return s(0, 'MComprHD');
    case '.wad': return be(0) === 0x20 && (s(4, 'Is\0\0') || s(4, 'ib\0\0') || s(4, 'Bk\0\0'));
    case '.xci': case '.xcz': return s(0x100, 'HEAD');
    case '.nsp': case '.nsz': return s(0, 'PFS0');
    case '.wux': return s(0, 'WUX0');
    case '.rpx': return s(0, '\x7fELF');
    case '.wasm': return s(0, '\0asm');
    case '.lnx': return s(0, 'LYNX') || size % 1024 === 0;
    case '.a78': return s(1, 'ATARI7800') || size % 1024 === 0 || size % 1024 === 128;
    case '.zip': return s(0, 'PK\x03\x04');
    case '.md': case '.gen': return sega() || size % 1024 === 0;
    case '.bin': case '.img': return sega() || iso9660() || size % 1024 === 0 || size % 2352 === 0 || size % 2048 === 0;
    default: return true;
  }
}
function scanDir(dir, wanted) {
  const files = [];
  const skipped = {};
  const rejected = [];   // extension de jeu mais pas un jeu (texte, BIOS, en-tête invalide…)
  const rpxDirs = new Set();   // Wii U extrait : un seul .rpx par jeu (celui du dossier code\)   // gros fichiers (50 Mo et +) dont l'extension n'est pas reconnue : peut-être des jeux
  const walk = (d) => {
    let entries = [];
    try { entries = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) { if (!/^(\$recycle\.bin|system volume information)$/i.test(e.name)) walk(p); continue; }
      const ext = path.extname(e.name).toLowerCase();
      if (SKIP_NAME.test(e.name)) continue;   // fichier temporaire / caché, ISO patchée d'un subset (lancée depuis le jeu de base)
      if (ext === '.rpx') { if (wanted.has(ext) && path.basename(d).toLowerCase() === 'code' && !rpxDirs.has(d)) { rpxDirs.add(d); files.push(p); } continue; }
      if (wanted.has(ext)) { if (looksLikeGame(p, ext)) files.push(p); else rejected.push(p); }
      else { try { if (fs.statSync(p).size >= 50 * 1024 * 1024) skipped[ext || '(sans extension)'] = (skipped[ext || '(sans extension)'] || 0) + 1; } catch { /* ignoré */ } }
    }
  };
  walk(dir);
  return { files, skipped, rejected };
}
ipcMain.handle('scan:folder', async (_e, extensions) => {
  const r = await dialog.showOpenDialog(win, { title: L('Dossier de ROMs', 'ROM folder'), properties: ['openDirectory'] });
  if (r.canceled) return { files: [], skipped: {}, dir: '' };
  return { ...scanDir(r.filePaths[0], new Set(extensions)), dir: r.filePaths[0] };
});
ipcMain.handle('scan:path', (_e, { dir, extensions }) => (fs.existsSync(dir) ? scanDir(dir, new Set(extensions)) : { files: [], skipped: {}, rejected: [], missing: true }));
// fichiers prêts : taille stable et plus verrouillés en écriture (copie / extraction / téléchargement terminés)
ipcMain.handle('files:ready', async (_e, paths) => {
  const size = async (p) => { try { return (await fs.promises.stat(p)).size; } catch { return -1; } };
  const locked = async (p) => { let h; try { h = await fs.promises.open(p, 'r+'); return false; } catch (e) { return e.code === 'EBUSY'; } finally { if (h) await h.close().catch(() => {}); } };
  const a = await Promise.all(paths.map(size));
  await new Promise((r) => setTimeout(r, 1500));
  const b = await Promise.all(paths.map(size));
  return Promise.all(paths.map(async (p, i) => a[i] > 0 && a[i] === b[i] && !(await locked(p))));
});
// surveillance des dossiers de ROMs : un changement → le renderer relance un scan (anti-rebond 2,5 s)
const romWatch = new Map();
let romDirs = [], romTimer = null, romRetry = null;
const romsChanged = () => { clearTimeout(romTimer); romTimer = setTimeout(() => { if (win && !win.isDestroyed()) win.webContents.send('roms:changed'); }, 2500); };
function watchRoms() {
  for (const [d, w] of romWatch) if (!romDirs.includes(d)) { try { w.close(); } catch { /* fermé */ } romWatch.delete(d); }
  let added = false;
  for (const d of romDirs) {
    if (romWatch.has(d)) continue;
    try {
      const w = fs.watch(d, { recursive: true }, (_ev, f) => { if (!(f && SKIP_NAME.test(path.basename(String(f))))) romsChanged(); });
      w.on('error', () => { try { w.close(); } catch { /* fermé */ } romWatch.delete(d); romsChanged(); retryWatch(); });   // disque débranché
      romWatch.set(d, w); added = true;
    } catch { /* dossier absent : on réessaie plus tard */ }
  }
  if (romWatch.size < romDirs.length) retryWatch();
  return added;
}
function retryWatch() {
  if (romRetry) return;
  romRetry = setTimeout(() => { romRetry = null; if (watchRoms()) romsChanged(); }, 60000);   // disque rebranché : nouveau scan
}
ipcMain.handle('roms:watch', (_e, dirs) => { romDirs = Array.isArray(dirs) ? dirs.filter((d) => typeof d === 'string' && d) : []; watchRoms(); });
// titre d'un jeu Wii U extrait : <jeu>\meta\meta.xml (longname_fr, sinon longname_en) à côté du dossier code\
ipcMain.handle('wiiu:title', (_e, rpx) => {
  try {
    const xml = fs.readFileSync(path.join(path.dirname(path.dirname(rpx)), 'meta', 'meta.xml'), 'utf-8');
    const tag = (n) => { const m = new RegExp(`<${n}[^>]*>([^<]*)</${n}>`).exec(xml); return m ? m[1].replace(/&#(\d+);/g, (_, n) => String.fromCharCode(+n)).replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/\s+/g, ' ').trim() : ''; };
    return tag('longname_fr') || tag('longname_en') || tag('shortname_fr') || tag('shortname_en') || '';
  } catch { return ''; }
});
// jeu Wii U extrait : <jeu>\code\*.rpx avec content\ et meta\ à côté ; un .rpx seul fait planter Cemu
ipcMain.handle('wiiu:check', (_e, rpx) => {
  const code = path.dirname(rpx), root = path.dirname(code), missing = [];
  if (path.basename(code).toLowerCase() !== 'code') return { ok: false, alone: true, missing: ['code', 'content', 'meta'] };
  for (const d of ['content', 'meta']) { try { if (!fs.statSync(path.join(root, d)).isDirectory()) missing.push(d); } catch { missing.push(d); } }
  return { ok: !missing.length, missing, root };
});
ipcMain.handle('files:exist', (_e, paths) => Promise.all(paths.map((p) => fs.promises.access(p).then(() => true, () => false))));
ipcMain.handle('shell:reveal', (_e, p) => { shell.showItemInFolder(p); });
// suppression définitive d'une ROM : le fichier + ses fichiers liés (.cue/.gdi → pistes, .m3u → disques, Wii U → dossier du jeu)
function romFiles(p) {
  const out = new Set(), dir = path.dirname(p);
  const add = (f) => { try { fs.statSync(f); out.add(f); } catch { /* absent */ } };
  const walk = (f, depth) => {
    let st; try { st = fs.statSync(f); } catch { return; }
    if (st.isDirectory()) { if (!depth) out.add(f); return; }   // dossier : seulement si c'est le jeu lui-même
    const ext = path.extname(f).toLowerCase(), d = path.dirname(f);
    if (ext === '.rpx' && path.basename(d).toLowerCase() === 'code') { out.add(path.dirname(d)); return; }   // Wii U extrait : tout le dossier
    out.add(f);
    if (depth > 2 || !['.cue', '.gdi', '.m3u', '.ccd'].includes(ext) || st.size > 1e6) return;
    if (ext === '.ccd') { for (const e of ['.img', '.sub']) add(f.slice(0, -4) + e); return; }
    const txt = fs.readFileSync(f, 'utf-8');
    for (const line of txt.split(/\r?\n/)) {
      let name = '';
      if (ext === '.cue') { const m = line.match(/^\s*FILE\s+(?:"([^"]+)"|(\S+))/i); if (m) name = m[1] || m[2]; }
      else if (ext === '.gdi') { const m = line.match(/^\s*\d+\s+\d+\s+\d+\s+\d+\s+(?:"([^"]+)"|(\S+))/); if (m) name = m[1] || m[2]; }
      else { const l = line.trim(); if (l && !l.startsWith('#')) name = l; }
      if (name) walk(path.resolve(path.dirname(f), name), depth + 1);
    }
  };
  walk(p, 0);
  const wiiu = path.extname(p).toLowerCase() === '.rpx' && path.basename(dir).toLowerCase() === 'code';
  const base = path.dirname(wiiu ? path.dirname(dir) : dir).toLowerCase();   // garde-fou : rien en dehors du dossier du jeu (ou de son parent), jamais une racine de disque
  const pre = base.endsWith(path.sep) ? base : base + path.sep;   // « G:\\1roms » ne doit pas autoriser « G:\\1roms-old\\… »
  return [...out].filter((f) => path.parse(f).root !== f && f.toLowerCase() !== base && (f === p || f.toLowerCase().startsWith(pre)));
}
const inLibrary = (p) => (readCfg().games || []).some((g) => g.path === p);
ipcMain.handle('rom:files', (_e, p) => (p && inLibrary(p) ? romFiles(p) : []));
ipcMain.handle('rom:delete', (_e, p) => {
  if (!p || !inLibrary(p)) return { ok: false, error: 'jeu absent de la bibliothèque' };
  const files = romFiles(p), done = [], errors = [];
  if (!files.length) return { ok: false, error: 'fichier introuvable' };
  for (const f of files) { try { fs.rmSync(f, { recursive: true, force: true }); done.push(f); } catch (e) { errors.push(path.basename(f) + ' : ' + e.message); } }
  return { ok: !errors.length, done, error: errors.join(' ; ') };
});
// ouvre un émulateur de la configuration, sans jeu (ex. pour se connecter à RetroAchievements dans ses réglages)
ipcMain.handle('emu:open', (_e, id) => {
  const emu = (readCfg().emulators || []).find((x) => x.id === id);
  const exe = emu && emu.exe;
  if (!exe || !/\.exe$/i.test(exe) || !fs.existsSync(exe)) return { ok: false, error: 'introuvable' };
  return new Promise((resolve) => {
    const child = spawn(exe, [], { cwd: path.dirname(exe), detached: true, stdio: 'ignore', env: emuEnv(exe) });
    child.once('error', (err) => resolve({ ok: false, error: err.message }));
    child.once('spawn', () => { child.unref(); resolve({ ok: true }); });
  });
});

/* ---------- intégration de la fenêtre de l'émulateur dans Emuglob (Windows) ----------
   Un petit programme C# (tools/EmbedHelper.cs) est compilé au premier usage avec le csc.exe de Windows, puis piloté en texte (stdin/stdout). */
const embedLogPath = () => path.join(app.getPath('userData'), 'embed.log');
function embedLog(msg) {
  try {
    fs.mkdirSync(app.getPath('userData'), { recursive: true });
    fs.appendFileSync(embedLogPath(), new Date().toISOString() + ' ' + msg + '\n');
  } catch { /* le journal est un plus */ }
}

class Helper {
  constructor(cmd, args, env) {
    this.alive = true; this.buf = ''; this.listeners = new Set();
    this.proc = spawn(cmd, args, { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true, env: { ...process.env, ...env } });
    this.proc.stdout.on('data', (d) => {
      this.buf += d.toString('utf8');
      let i;
      while ((i = this.buf.indexOf('\n')) >= 0) {
        const line = this.buf.slice(0, i).trim();
        this.buf = this.buf.slice(i + 1);
        if (!line) continue;
        embedLog('module> ' + line);
        for (const f of [...this.listeners]) f(line);
      }
    });
    this.proc.stderr.on('data', (d) => embedLog('module! ' + d.toString().trim()));
    this.proc.stdin.on('error', (e) => { this.alive = false; embedLog('module stdin : ' + e.message); });   // tube fermé (module arrêté) : sans ça, EPIPE = erreur non gérée dans Emuglob
    this.proc.on('exit', () => { this.alive = false; });
    this.proc.on('error', (e) => { this.alive = false; embedLog('module erreur : ' + e.message); });
  }
  send(line) { embedLog('->module ' + line); if (this.alive && this.proc.stdin.writable) this.proc.stdin.write(line + '\n'); }
  on(f) { this.listeners.add(f); return () => this.listeners.delete(f); }
}

async function compileHelper() {
  const code = fs.readFileSync(path.join(__dirname, 'tools', 'EmbedHelper.cs'));
  const hash = crypto.createHash('md5').update(code).digest('hex').slice(0, 8);
  const dir = path.join(app.getPath('userData'), 'embed');
  fs.mkdirSync(dir, { recursive: true });
  const exe = path.join(dir, `EmbedHelper-${hash}.exe`);
  if (fs.existsSync(exe)) return exe;
  const csc = path.join(process.env.WINDIR || 'C:\\Windows', 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe');
  if (!fs.existsSync(csc)) throw new Error('compilateur .NET (csc.exe) introuvable');
  const src = path.join(dir, `EmbedHelper-${hash}.cs`);
  fs.writeFileSync(src, code);
  await new Promise((res, rej) =>
    execFile(csc, ['/nologo', '/target:exe', '/platform:x64', '/optimize+', `/out:${exe}`, src], { windowsHide: true, timeout: 60000 },
      (err, out, errout) => (err ? rej(new Error("compilation du module d'intégration échouée : " + String(out || errout || err.message).slice(0, 300))) : res())));
  embedLog('module compilé : ' + exe);
  return exe;
}

let helperObj = null;
async function getHelper() {
  if (helperObj && helperObj.alive) return helperObj;
  helperObj = null;
  let h;
  if (process.env.EMUGLOB_FAKE_EMBED) h = new Helper(process.execPath, [path.join(__dirname, 'tools', 'fake-embed.js')], { ELECTRON_RUN_AS_NODE: '1' });
  else if (process.platform !== 'win32') throw new Error("l'intégration n'existe que sous Windows");
  else h = new Helper(await compileHelper(), [], {});
  helperObj = h;
  h.on((line) => {
    if (line === 'key f11') gameHotkey();   // F11 pendant le jeu (le clavier est à l'émulateur)
    else if (line === 'key layout' && win && !win.isDestroyed()) win.webContents.send('game:hotkey', 'layout');   // touche « écrans DS »
  });
  return h;
}

// mode stream : la fenêtre de l'émulateur est recopiée dans Emuglob (<video>) pour que le partage de la fenêtre Emuglob sur Discord la montre
let streamSource = null;
async function findStreamSource(hwnd) {
  for (let i = 0; i < 8; i++) {
    try {
      const list = await desktopCapturer.getSources({ types: ['window'], thumbnailSize: { width: 0, height: 0 } });
      const s = list.find((x) => x.id.startsWith(`window:${hwnd}:`));
      if (s) return s;
    } catch (err) { embedLog('capture : ' + err.message); }
    await new Promise((r) => setTimeout(r, 250));
  }
  return null;
}
function embedWindow(helper, pid, rect, mode, stream) {
  return new Promise((resolve) => {
    const b = win.getNativeWindowHandle();
    const parent = (b.length >= 8 ? b.readBigUInt64LE(0) : BigInt(b.readUInt32LE(0))).toString();
    let t;
    const off = helper.on((line) => {
      if (line.startsWith('embedded')) { off(); clearTimeout(t); resolve({ ok: true, hwnd: (line.split(' ')[1] || '').trim() }); }
      else if (line.startsWith('error')) { off(); clearTimeout(t); resolve({ ok: false, reason: line.slice(6) }); }
    });
    t = setTimeout(() => { off(); resolve({ ok: false, reason: 'délai dépassé' }); }, 26000);
    helper.send(`embed ${pid} ${parent} ${rect.x} ${rect.y} ${rect.w} ${rect.h} 20000 ${mode === 'child' ? 'child' : 'overlay'}${stream && mode !== 'child' ? ' stream' : ''}`);
  });
}

function killTree(pid) {
  if (process.platform === 'win32') execFile('taskkill', ['/pid', String(pid), '/T', '/F'], { windowsHide: true }, () => {});
  else { try { process.kill(pid); } catch { /* déjà fermé */ } }
}

// Lancement : l'émulateur est intégré à la fenêtre d'Emuglob ; à défaut, Emuglob se met en retrait pendant le jeu.
// Dans les deux cas Emuglob revient tout seul quand l'émulateur se ferme.
const RECOVER = 'CommandOrControl+Shift+E';
let current = null;   // { child, gameId, embedded }
// écran de chargement posé AU-DESSUS de la zone de jeu pendant que l'émulateur démarre (fenêtre blanche, liste de jeux d'Azahar…)
let cover = null, coverRect = null, coverAt = 0;
const COVER_DELAY = { azahar: 2500, cemu: 3000, dolphin: 1500, pcsx2: 2000 };   // temps laissé après l'intégration avant de montrer le jeu
function coverBounds(r) {
  const cb = win.getContentBounds(), k = screen.getDisplayMatching(cb).scaleFactor || 1;
  return { x: Math.round(cb.x + r.x / k), y: Math.round(cb.y + r.y / k), width: Math.max(1, Math.round(r.w / k)), height: Math.max(1, Math.round(r.h / k)) };
}
function showCover(r, info) {
  hideCover(true);
  if (!win || win.isDestroyed() || !r || process.env.EMUGLOB_NO_COVER) return;
  coverRect = r;
  const cw = cover = new BrowserWindow({ ...coverBounds(r), parent: win, frame: false, show: false, focusable: false, skipTaskbar: true, resizable: false, movable: false,
    minimizable: false, maximizable: false, fullscreenable: false, hasShadow: false, backgroundColor: '#000000',
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false } });
  cover.setAlwaysOnTop(true, 'pop-up-menu');   // au-dessus de la fenêtre de l'émulateur, quelle que soit la façon dont elle est intégrée
  const query = { t: info.title || '', e: info.emu || '', k: info.k === 'disc' ? 'disc' : 'cart', f: String(info.f || '').replace(/[^a-z0-9]/g, '').slice(0, 12), c: String(info.c || '').slice(0, 40), l: L('fr', 'en') };
  coverAt = Date.now();
  if (info.img && /^(file:|https:)/.test(info.img)) query.img = info.img;
  cover.loadFile(path.join(__dirname, 'loading.html'), { query });
  cover.once('ready-to-show', () => { if (cover && !cover.isDestroyed()) { cover.showInactive(); moveCover(coverRect); } });
  cover.on('closed', () => { if (cover === cw) cover = null; });   // un ancien écran qui se ferme ne doit pas faire oublier le nouveau
  setTimeout(() => { if (cover === cw) hideCover(); }, 45000);   // sécurité : jamais d'écran de chargement bloqué (seulement celui-ci)
}
function hideCover(now) {
  const c = cover;
  if (!c || c.isDestroyed()) { cover = null; return; }
  cover = null;
  if (now) { c.destroy(); return; }
  c.webContents.executeJavaScript("document.body.classList.add('out')").catch(() => {});
  setTimeout(() => { if (!c.isDestroyed()) c.destroy(); }, 280);
}
function moveCover(r) {
  coverRect = r;
  if (!cover || cover.isDestroyed() || !cover.isVisible() || !win || win.isDestroyed()) return;   // pas encore affiché : il sera posé au bon endroit à l'affichage
  const b = coverBounds(r), o = cover.getBounds();
  if (b.x !== o.x || b.y !== o.y || b.width !== o.width || b.height !== o.height) cover.setBounds(b);
}
// ---------- pop-ups de succès Emuglob : RetroAchievements interrogé pendant le jeu, petite fenêtre transparente au-dessus du jeu ----------
// Délai : 0 à 3 s après le déblocage (le temps que le site l'enregistre et qu'Emuglob le voie). Les notifications des émulateurs sont
// coupées au lancement (achpop.js) ; leurs sons restent. Rien n'est affiché si le réglage est désactivé ou sans compte RA.
const ACH_POLL = 3000, ACH_W = 560, ACH_H = 160;
let ach = null;   // { timer, seen:Set, queue:[], busy, win, pos, acc, th, rect, embedded, ready }
const achNativePath = () => path.join(app.getPath('userData'), 'achpop-native.json');
function achNative(exe, on) {
  let store = {}; try { store = JSON.parse(fs.readFileSync(achNativePath(), 'utf-8')) || {}; } catch { /* premier passage */ }
  const res = require('./achpop').apply(exe, on, store);
  try { fs.writeFileSync(achNativePath(), JSON.stringify(store, null, 1)); } catch { /* sans importance */ }
  const ch = res.filter((r) => r.status !== 'ok' && r.status !== 'absent');
  if (ch.length) embedLog('notifications de succès de l\'émulateur : ' + ch.map((r) => `${r.emu} ${r.key} = ${r.status}${r.from !== undefined ? ' (avant : ' + r.from + ')' : ''}${r.error ? ' : ' + r.error : ''}`).join(' ; '));
}
function achStart(opts) {
  achStop();
  const c = readCfg();
  if (c.achPop === false || !c.ra || !c.ra.user || !c.ra.key) return;
  const POS = new Set(['tr', 'tl', 'br', 'bl', 'tc']);
  ach = { timer: null, seen: new Set(), queue: [], busy: false, win: null, first: true,
    pos: POS.has(c.achPos) ? c.achPos : 'tr', acc: /^#[0-9a-f]{3,8}$/i.test(opts.acc || '') ? opts.acc : '', th: String(opts.th || ''), rect: opts.rect || null };
  const me = ach;
  const tick = async () => {
    if (ach !== me) return;
    try {
      if (net.isOnline()) {
        const r = await raCall({ endpoint: 'GetUserRecentAchievements', params: { m: 15 }, ttl: 0 });
        if (ach !== me) return;
        if (r.ok && Array.isArray(r.data) && !r.stale) {
          // le plus ancien d'abord ; le premier passage note seulement ce qui était déjà débloqué avant le jeu
          for (const a of r.data.slice().reverse()) {
            const k = a.AchievementID + (Number(a.HardcoreMode) ? 'h' : 's');
            if (me.seen.has(k)) continue;
            me.seen.add(k);
            if (!me.first) achShow(a);
          }
          me.first = false;
        }
      }
    } catch (err) { embedLog('pop-ups de succès : ' + err.message); }
    if (ach === me) me.timer = setTimeout(tick, ACH_POLL);
  };
  me.timer = setTimeout(tick, 500);
}
function achStop() {
  if (!ach) return;
  clearTimeout(ach.timer);
  if (ach.win && !ach.win.isDestroyed()) ach.win.destroy();
  ach = null;
}
async function achShow(a) {
  const me = ach;
  if (!me) return;
  const hc = !!Number(a.HardcoreMode);
  const item = { kind: 'ach', hc, title: a.Title || '', desc: a.Description || '', pts: Number(a.Points) || 0,
    img: a.BadgeURL ? 'https://media.retroachievements.org' + a.BadgeURL : a.BadgeName ? `https://media.retroachievements.org/Badge/${a.BadgeName}.png` : '' };
  // progression du jeu (et jeu maîtrisé quand c'est le dernier)
  try {
    const p = await raCall({ endpoint: 'GetGameInfoAndUserProgress', params: { g: a.GameID }, ttl: 0 });
    if (p.ok && p.data) {
      const total = Number(p.data.NumAchievements) || 0, got = Number(hc ? p.data.NumAwardedToUserHardcore : p.data.NumAwardedToUser) || 0;
      Object.assign(item, { got, total });
      if (total && got >= total) {
        const pts = Object.values(p.data.Achievements || {}).reduce((n, x) => n + (Number(x.Points) || 0), 0);
        me.queue.push(item);
        item.next = { kind: 'mst', hc, title: p.data.Title || a.GameTitle || '', img: p.data.ImageIcon ? 'https://media.retroachievements.org' + p.data.ImageIcon : '',
          desc: L(`${total} / ${total} succès · ${pts} points`, `${total} / ${total} achievements · ${pts} points`) };
        return achNext();
      }
    }
  } catch { /* sans progression */ }
  me.queue.push(item);
  achNext();
}
function achBounds() {
  const me = ach;
  let area;
  if (current && current.embedded && me.rect && win && !win.isDestroyed() && win.isVisible()) area = coverBounds(me.rect);   // zone de jeu dans Emuglob
  else { const d = win && !win.isDestroyed() && win.isVisible() ? screen.getDisplayMatching(win.getBounds()) : screen.getPrimaryDisplay(); area = d.bounds; }
  const x = me.pos[1] === 'r' ? area.x + area.width - ACH_W : me.pos[1] === 'c' ? area.x + Math.round((area.width - ACH_W) / 2) : area.x;
  const y = me.pos[0] === 'b' ? area.y + area.height - ACH_H : area.y;
  return { x: Math.round(x), y: Math.round(y), width: ACH_W, height: ACH_H };
}
function achNext() {
  const me = ach;
  if (!me || me.busy || !me.queue.length) return;
  me.busy = true;
  const item = me.queue.shift();
  if (item.next) me.queue.unshift(item.next);
  const ms = item.kind === 'mst' ? 8000 : 5000;
  const go = () => {
    if (ach !== me || !me.win || me.win.isDestroyed()) return;
    me.win.setBounds(achBounds());
    me.win.showInactive();
    me.win.setAlwaysOnTop(true, 'screen-saver');
    me.win.webContents.executeJavaScript(`pop(${JSON.stringify({ ...item, next: undefined, acc: me.acc, th: me.th, pos: me.pos, ms, en: L(false, true) })})`).catch(() => {});
    setTimeout(() => {
      if (ach !== me) return;
      if (!me.queue.length && me.win && !me.win.isDestroyed()) me.win.hide();
      me.busy = false; achNext();
    }, ms + 150);
  };
  if (me.win && !me.win.isDestroyed()) return go();
  me.win = new BrowserWindow({ ...achBounds(), frame: false, transparent: true, show: false, focusable: false, skipTaskbar: true, resizable: false, movable: false,
    minimizable: false, maximizable: false, fullscreenable: false, hasShadow: false, backgroundColor: '#00000000',
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false } });
  me.win.setIgnoreMouseEvents(true);
  me.win.loadFile(path.join(__dirname, 'achpop.html'));
  me.win.webContents.once('did-finish-load', go);
  me.win.on('closed', () => { if (ach === me) { me.win = null; me.busy = false; } });
}
function backToApp() {
  globalShortcut.unregister(RECOVER);
  if (win && !win.isDestroyed()) { win.show(); win.focus(); }
}
// Mise à l'échelle Windows (125 %, 150 %…) : RALibretro et DeSmuME ne sont pas « DPI-aware », Windows leur ment sur la taille
// de leur fenêtre et l'image OpenGL/Direct3D est dessinée trop grande puis coupée (on ne voit qu'un bout de l'écran du haut d'un jeu DS).
// On les lance avec la couche de compatibilité HighDpiAware (= Propriétés > Compatibilité > « Remplacer… : Application »),
// uniquement pour ce processus : rien n'est écrit dans le registre. Les autres émulateurs gèrent déjà la mise à l'échelle.
const DPI_FIX = /^(ralibretro|desmume)/i;
function emuEnv(exe) {
  if (process.platform !== 'win32' || !DPI_FIX.test(path.basename(exe))) return process.env;
  const cur = String(process.env.__COMPAT_LAYER || '');
  if (/highdpiaware/i.test(cur)) return process.env;
  const k = screen.getPrimaryDisplay().scaleFactor || 1;
  embedLog(`${path.basename(exe)} lancé en mode HighDpiAware (échelle Windows ${Math.round(k * 100)} %)`);
  return { ...process.env, __COMPAT_LAYER: (cur.replace(/\b(dpiunaware|gdidpiscaling)\b/ig, '').trim() + ' HighDpiAware').trim() };
}
// émulateurs en français (Emuglob en français, réglage « Émulateurs en français » actif) : langue de l'interface et de la console émulée,
// une fois par réglage ; la région n'est jamais changée (voir emulang.js)
const emuLangPath = () => path.join(app.getPath('userData'), 'emulang.json');
function emuFrench(exe, force) {
  let c = {}; try { c = readCfg(); } catch { /* config illisible */ }
  if (!force && (L('fr', 'en') !== 'fr' || c.emuFr === false)) return [];
  let done = {}; try { done = JSON.parse(fs.readFileSync(emuLangPath(), 'utf-8')) || {}; } catch { /* premier passage */ }
  const res = require('./emulang').localize(exe, { done, force });
  try { fs.writeFileSync(emuLangPath(), JSON.stringify(done, null, 1)); } catch { /* sans importance */ }
  const ch = res.filter((r) => r.status !== 'vu' && r.status !== 'absent');
  if (ch.length) embedLog('émulateur en français : ' + ch.map((r) => `${r.emu} ${r.label} = ${r.status}${r.from !== undefined ? ' (avant : ' + r.from + ')' : ''}${r.error ? ' : ' + r.error : ''}`).join(' ; '));
  return res;
}
// melonDS DS dans RALibretro : meilleure image par défaut (polygones améliorés + filtrage linéaire), une seule fois par réglage ;
// une valeur changée ensuite à la main dans RALibretro est laissée (même principe que les émulateurs en français)
const DS_QUALITY = { melonds_opengl_better_polygons: 'enabled', melonds_opengl_filtering: 'linear' };
function dsQuality(exe) {
  if (!/^ralibretro/i.test(path.basename(exe))) return;
  const file = path.join(path.dirname(exe), 'Cores', 'melondsds_libretro.json');
  if (!fs.existsSync(file)) return;   // core jamais lancé : RALibretro créera le fichier, réglé au lancement suivant
  const mark = path.join(app.getPath('userData'), 'dsquality.json');
  let done = {}; try { done = JSON.parse(fs.readFileSync(mark, 'utf-8')) || {}; } catch { /* premier passage */ }
  const j = JSON.parse(fs.readFileSync(file, 'utf-8'));
  j.core = j.core || {};
  const set = Object.entries(DS_QUALITY).filter(([k, v]) => !done[k] && j.core[k] !== v);
  if (set.length) {
    set.forEach(([k, v]) => { j.core[k] = v; });
    fs.writeFileSync(file, JSON.stringify(j));
    embedLog('melonDS DS : ' + set.map(([k, v]) => `${k} = ${v}`).join(', '));
  }
  Object.keys(DS_QUALITY).forEach((k) => { done[k] = true; });
  fs.writeFileSync(mark, JSON.stringify(done));
}
// Azahar : base de Mii (CFL_DB.dat) avec un Mii par défaut si elle n'existe pas. L'éditeur Mii est une appli de la vraie 3DS,
// donc sans elle certains jeux refusent de démarrer (« Impossible de commencer le jeu sans Mii », Pokémon Rumble World, Mario Kart 7…).
// Format : 3dbrew « Mii » (sections CFOG / CFHE / CFRA, CRC-16/XMODEM) ; Mii standard du sélecteur de Mii de la 3DS.
function crc16x(b, from, n) {
  let c = 0;
  for (let i = from; i < from + n; i++) { c ^= b[i] << 8; for (let k = 0; k < 8; k++) c = c & 0x8000 ? ((c << 1) ^ 0x1021) & 0xffff : (c << 1) & 0xffff; }
  return c;
}
function miiData(name, sysId) {
  const m = Buffer.alloc(0x5c);
  m[0] = 3; m[1] = 1; m[2] = 0x10; m[3] = 0x30;   // version, copie permise, position, créé sur 3DS
  if (sysId && sysId.length === 8) sysId.copy(m, 4); else m.writeBigUInt64BE(0x3D5000000000C0DEn, 4);   // « System ID » de la console : Mii personnel
  m.writeUInt32BE(0x98000001, 0x0c);   // Mii ID : Mii normal (0 = case vide)
  Buffer.from([2, 0, 0, 0, 0, 1]).copy(m, 0x10);
  m.writeUInt16BE(0xA600, 0x18);
  Buffer.from(String(name).slice(0, 10), 'utf16le').copy(m, 0x1a);
  m[0x2e] = 0x40; m[0x2f] = 0x40; m[0x32] = 0x21; m[0x33] = 0x01;
  m.writeUInt32BE(0x02684418, 0x34); m.writeUInt32BE(0x26344614, 0x38);
  [[0x3c, 0x8112], [0x3e, 0x1768], [0x40, 0x0D00], [0x42, 0x0029], [0x44, 0x0052], [0x46, 0x4850]].forEach(([o, v]) => m.writeUInt16BE(v, o));
  Buffer.from('Emuglob', 'utf16le').copy(m, 0x48);
  return m;
}
const MII_CFHE = 8 + 100 * 0x5c, MII_CFRA = MII_CFHE + 8 + 3000 * 14 + 16;
const miiSeal = (db, s, n) => db.writeUInt16BE(crc16x(db, s, n - 2), s + n - 2);
function miiDatabase(name, sysId) {
  const m = miiData(name, sysId);
  const cfhe = MII_CFHE, cfra = MII_CFRA, db = Buffer.alloc(0x4BD20);
  const seal = (s, n) => miiSeal(db, s, n);
  db.write('CFOG', 0, 'latin1'); db.writeUInt16LE(0x100, 4); m.copy(db, 8);
  db.write('CFHE', cfhe, 'latin1'); db.writeUInt16LE(0xffff, cfhe + 4); db.writeUInt16LE(0xffff, cfhe + 6);
  for (let i = 0; i < 3000; i++) { const e = cfhe + 8 + i * 14; db.writeUInt16LE(0x7fff, e + 10); db.writeUInt16LE(0x7fff, e + 12); }
  seal(0, cfra); db.write('CFRA', cfra, 'latin1'); seal(cfra, 0x1CA0);
  return db;
}
// dossier nand d'Azahar : celui de « Stockage personnalisé » s'il est activé, sinon user\nand (portable) ou %APPDATA%\Azahar\nand
function azaharNand(qtIni) {
  const def = path.join(path.dirname(path.dirname(qtIni)), 'nand');
  let txt = ''; try { txt = fs.readFileSync(qtIni, 'utf-8'); } catch { return def; }
  const val = (k) => { const m = new RegExp('^' + k + '=(.*)$', 'm').exec(txt); return m ? m[1].trim().replace(/^"(.*)"$/, '$1').replace(/\\\\/g, '\\') : ''; };
  return val('use_custom_storage') === 'true' && val('nand_directory') ? path.normalize(val('nand_directory')) : def;
}
// « System ID » des Mii créés sur cette console émulée = GenHashConsoleUnique(0) de la 3DS (comme Azahar le calcule) :
// SHA-256 de l'identifiant console (bloc 0x00090001 de la sauvegarde système « config ») + sel 0, 8 derniers octets
function azaharSysId(nand) {
  try {
    const b = fs.readFileSync(path.join(nand, 'data', '0'.repeat(32), 'sysdata', '00010017', '00000000', 'config'));
    const n = b.readUInt16LE(0);
    for (let k = 0; k < n && 4 + k * 12 + 12 <= b.length; k++) {
      const o = 4 + k * 12;
      if (b.readUInt32LE(o) !== 0x00090001 || b.readUInt16LE(o + 8) !== 8) continue;
      const at = b.readUInt32LE(o + 4);
      if (at + 8 > b.length) return null;
      const h = require('crypto').createHash('sha256').update(Buffer.concat([b.subarray(at, at + 8), Buffer.alloc(4)])).digest();
      return h.subarray(24, 32);
    }
  } catch { /* Azahar jamais lancé : pas encore de sauvegarde système */ }
  return null;
}
function azaharMii(exe) {
  const AZ = emucfg.adapters.AZ;
  if (!AZ.match(exe)) return;
  const nand = azaharNand(AZ.file(exe));
  const base = path.join(nand, 'data', '0'.repeat(32), 'extdata', '00048000', 'F000000B'), dir = path.join(base, 'user');
  const f = path.join(dir, 'CFL_DB.dat'), sysId = azaharSysId(nand);
  let user = ''; try { user = (readCfg().ra || {}).user || ''; } catch { /* config illisible */ }
  if (fs.existsSync(f)) {
    let cur; try { cur = fs.readFileSync(f); } catch { return; }
    if (cur.length < MII_CFRA || cur.toString('latin1', 0, 4) !== 'CFOG') return;   // format inconnu : on n'y touche pas
    // base vide (créée par le jeu lui-même au premier lancement, sans éditeur Mii) : on met le Mii dans la 1re case
    let empty = true; for (let i = 0; i < 100; i++) if (cur.readUInt32BE(8 + i * 0x5c + 0x0c)) { empty = false; break; }
    if (empty) {
      miiData(user || 'Mii', sysId).copy(cur, 8); miiSeal(cur, 0, MII_CFRA);
      fs.writeFileSync(f, cur);
      embedLog('Azahar : Mii par défaut ajouté dans la base vide (' + f + ')');
      return;
    }
    // déjà des Mii : on ne touche qu'à une base créée par Emuglob (auteur « Emuglob ») dont le Mii n'a pas le System ID de cette console
    const ours = cur.toString('utf16le', 8 + 0x48, 8 + 0x48 + 14) === 'Emuglob';
    if (!ours || !sysId || cur.subarray(12, 20).equals(sysId)) return;
  }
  // Azahar jamais lancé : on crée le dossier partagé comme il le ferait lui-même (métadonnées vides, 42 pièces de jeu)
  fs.mkdirSync(dir, { recursive: true });
  if (!fs.existsSync(path.join(base, 'metadata'))) fs.writeFileSync(path.join(base, 'metadata'), Buffer.alloc(16));
  if (!fs.existsSync(path.join(dir, 'gamecoin.dat'))) fs.writeFileSync(path.join(dir, 'gamecoin.dat'), Buffer.from([0, 0x4f, 0, 0, 0x2a, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0xde, 0x07, 0x0c, 0x1d]));
  fs.writeFileSync(f, miiDatabase(user || 'Mii', sysId));
  embedLog('Azahar : Mii par défaut ' + (sysId ? 'de cette console ' : '') + 'écrit (' + f + ')');
}
// ---------- Azahar : applis système de la 3DS (nand\title) dans la bibliothèque, et import de Mii ----------
// Présentes seulement si l'utilisateur a mis les fichiers système de SA 3DS (Artic Setup Tool). Titres : 3dbrew « Title list ».
// Clé = identifiant bas avec le chiffre de région remplacé par x (0 JPN, 1 USA, 2 EUR, 6 CHN, 7 KOR, 8 TWN).
const AZ_APPS = {
  '0002x000': ['Paramètres de la console', 'System Settings'], '0002x100': ['Téléchargement', 'Download Play'],
  '0002x200': ["Journal d'activité", 'Activity Log'], '0002x300': ['Informations santé et sécurité', 'Health and Safety Information'],
  '2002x300': ['Informations santé et sécurité', 'Health and Safety Information'],
  '0002x400': ['Appareil photo Nintendo 3DS', 'Nintendo 3DS Camera'], '0002x500': ['Nintendo 3DS Sound', 'Nintendo 3DS Sound'],
  '0002x700': ['Éditeur Mii', 'Mii Maker'], '0002x800': ['StreetPass Mii Plaza', 'StreetPass Mii Plaza'],
  '0002x900': ['Nintendo eShop', 'Nintendo eShop'], '0002xA00': ['Transfert de données', 'System Transfer'],
  '0002xB00': ['Nintendo Zone', 'Nintendo Zone'], '0002xD00': ['Face Raiders', 'Face Raiders'], '2002xD00': ['Face Raiders', 'Face Raiders'],
  '0002xE00': ['Jeux RA', 'AR Games'],
};
const AZ_HOME = { '00008202': 1, '00008F02': 1, '00009802': 1, '0000A102': 1, '0000A902': 1, '0000B102': 1 };   // menu HOME (JPN, USA, EUR, CHN, KOR, TWN)
const azRegionKey = (low) => (/^[0-9A-F]{8}$/.test(low) && '012678'.includes(low[4]) ? low.slice(0, 4) + 'x' + low.slice(5) : '');
// contenu principal d'un titre installé : 1er enregistrement de contenu du .tmd, sinon le plus gros .app
function azMainContent(dir) {
  let names; try { names = fs.readdirSync(dir); } catch { return null; }
  const tmd = names.find((n) => /\.tmd$/i.test(n));
  if (tmd) {
    try {
      const b = fs.readFileSync(path.join(dir, tmd));
      const sigLen = { 0x10000: 0x200, 0x10001: 0x100, 0x10002: 0x3C, 0x10003: 0x200, 0x10004: 0x100, 0x10005: 0x3C }[b.readUInt32BE(0)];
      if (sigLen) {
        const hdr = (4 + sigLen + 63) & ~63, chunks = hdr + 0xC4 + 64 * 0x24;
        for (let i = 0; i < b.readUInt16BE(hdr + 0x9E) && chunks + i * 0x30 + 8 <= b.length; i++) {
          if (b.readUInt16BE(chunks + i * 0x30 + 4) !== 0) continue;   // index 0 = programme principal
          const f = names.find((n) => n.toLowerCase() === b.readUInt32BE(chunks + i * 0x30).toString(16).padStart(8, '0') + '.app');
          if (f) return path.join(dir, f);
        }
      }
    } catch { /* .tmd illisible */ }
  }
  const apps = names.filter((n) => /\.app$/i.test(n)).map((n) => path.join(dir, n));
  return apps.sort((a, c) => fs.statSync(c).size - fs.statSync(a).size)[0] || null;
}
// icône et nom de l'appli (SMDH dans l'ExeFS du NCCH), seulement si le contenu n'est pas chiffré
function azSmdh(file) {
  let fd;
  try {
    fd = fs.openSync(file, 'r');
    const rd = (pos, n) => { const b = Buffer.alloc(n); fs.readSync(fd, b, 0, n, pos); return b; };
    const h = rd(0, 0x200);
    if (h.toString('latin1', 0x100, 0x104) !== 'NCCH' || !(h[0x18F] & 4)) return null;   // 0x18F bit 2 = NoCrypto
    const exefs = h.readUInt32LE(0x1A0) * 0x200, eh = rd(exefs, 0xA0);
    for (let i = 0; i < 10; i++) {
      if (eh.toString('latin1', i * 16, i * 16 + 8).replace(/\0+$/, '') !== 'icon') continue;
      const s = rd(exefs + 0x200 + eh.readUInt32LE(i * 16 + 8), 0x36C0);
      if (s.toString('latin1', 0, 4) !== 'SMDH') return null;
      const title = (lang) => s.toString('utf16le', 8 + lang * 0x200, 8 + lang * 0x200 + 0x80).replace(/\0.*$/s, '').trim();
      const px = Buffer.alloc(48 * 48 * 4);   // grande icône 48×48 RGB565, tuiles 8×8 en ordre Morton
      const mort = (x, y) => { let m = 0; for (let k = 0; k < 3; k++) m |= ((x >> k) & 1) << (2 * k) | ((y >> k) & 1) << (2 * k + 1); return m; };
      for (let y = 0; y < 48; y++) for (let x = 0; x < 48; x++) {
        const v = s.readUInt16LE(0x24C0 + (((y >> 3) * 6 + (x >> 3)) * 64 + mort(x & 7, y & 7)) * 2), o = (y * 48 + x) * 4;
        px[o] = (v & 31) * 255 / 31; px[o + 1] = ((v >> 5) & 63) * 255 / 63; px[o + 2] = (v >> 11) * 255 / 31; px[o + 3] = 255;   // BGRA
      }
      return { fr: title(2), en: title(1), png: nativeImage.createFromBitmap(px, { width: 48, height: 48 }).resize({ width: 192, height: 192, quality: 'good' }).toPNG() };
    }
  } catch { /* fichier illisible */ } finally { if (fd !== undefined) try { fs.closeSync(fd); } catch { /* ignoré */ } }
  return null;
}
ipcMain.handle('az:apps', (_e, exe) => {
  const AZ = emucfg.adapters.AZ;
  if (!exe || !AZ.match(exe) || !fs.existsSync(exe)) return [];
  const root = path.join(azaharNand(AZ.file(exe)), 'title'), out = [], fr = L(true, false);
  const each = (hi, keep) => { let lows = []; try { lows = fs.readdirSync(path.join(root, hi)); } catch { return; }
    for (const low of lows.map((x) => x.toUpperCase())) {
      const names = keep(low);
      if (!names) continue;
      const app0 = azMainContent(path.join(root, hi, low.toLowerCase(), 'content')) || azMainContent(path.join(root, hi, low, 'content'));
      if (!app0) continue;
      const sm = azSmdh(app0);
      let cover = '';
      if (sm && sm.png) { try { fs.mkdirSync(coverDir(), { recursive: true }); cover = path.join(coverDir(), `3ds-${hi}${low}.png`.toLowerCase()); fs.writeFileSync(cover, sm.png); } catch { cover = ''; } }
      out.push({ tid: hi + low, title: (sm && (fr ? sm.fr : sm.en)) || names[fr ? 0 : 1], path: app0, cover });
    } };
  each('00040010', (low) => AZ_APPS[azRegionKey(low)]);
  each('00040030', (low) => (AZ_HOME[low] ? ['Menu HOME', 'HOME Menu'] : null));
  if (out.length) embedLog('Azahar : applis système trouvées : ' + out.map((a) => a.title).join(', '));
  return out;
});
// Mii exporté ailleurs (format 3DS / Wii U « StoreData » : 0x5C octets, ou 0x60 avec CRC) ajouté à la base de Mii d'Azahar
ipcMain.handle('az:miiImport', async (_e, exe) => {
  const AZ = emucfg.adapters.AZ;
  if (!exe || !AZ.match(exe)) return { ok: false, error: L("règle d'abord le chemin d'Azahar", 'set the Azahar path first') };
  if (emucfg.running(exe)) return { ok: false, error: L('Azahar est ouvert : ferme-le avant.', 'Azahar is open: close it first.') };
  const r = await dialog.showOpenDialog(win, { title: L('Mii à importer', 'Mii to import'), properties: ['openFile', 'multiSelections'],
    filters: [{ name: 'Mii', extensions: ['3dsmii', 'cfsd', 'ffsd', 'mii', 'bin', 'charinfo'] }, { name: L('Tous', 'All'), extensions: ['*'] }] });
  if (r.canceled || !r.filePaths.length) return { ok: false, canceled: true };
  const nand = azaharNand(AZ.file(exe)), sysId = azaharSysId(nand);
  const base = path.join(nand, 'data', '0'.repeat(32), 'extdata', '00048000', 'F000000B'), dir = path.join(base, 'user'), f = path.join(dir, 'CFL_DB.dat');
  let db = null;
  try { db = fs.readFileSync(f); } catch { /* pas encore de base */ }
  if (db && (db.length < MII_CFRA || db.toString('latin1', 0, 4) !== 'CFOG')) return { ok: false, error: L('base de Mii d’Azahar au format inconnu', 'unknown Azahar Mii database format') };
  if (!db) {   // comme azaharMii : dossier partagé créé comme Azahar le ferait, base vide
    fs.mkdirSync(dir, { recursive: true });
    if (!fs.existsSync(path.join(base, 'metadata'))) fs.writeFileSync(path.join(base, 'metadata'), Buffer.alloc(16));
    if (!fs.existsSync(path.join(dir, 'gamecoin.dat'))) fs.writeFileSync(path.join(dir, 'gamecoin.dat'), Buffer.from([0, 0x4f, 0, 0, 0x2a, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0xde, 0x07, 0x0c, 0x1d]));
    db = miiDatabase('Mii', sysId); db.fill(0, 8, 8 + 0x5c); db.write('Emuglob', 8 + 0x48, 'utf16le');   // case 1 libre (auteur marqué pour être remplacée)
  }
  const added = [], bad = [], put = [];
  for (const file of r.filePaths) {
    let m; try { m = fs.readFileSync(file); } catch { bad.push(path.basename(file)); continue; }
    if (m.length === 0x60 && crc16x(m, 0, 0x5e) !== m.readUInt16BE(0x5e)) { bad.push(path.basename(file)); continue; }
    if ((m.length !== 0x5c && m.length !== 0x60) || m[0] !== 3 || !m.readUInt32BE(0x0c)) { bad.push(path.basename(file)); continue; }
    m = Buffer.from(m.subarray(0, 0x5c));
    const at = (i) => 8 + i * 0x5c;
    // déjà dans la base (même Mii ID et même console) : on ne le duplique pas
    let dup = false;
    for (let i = 0; i < 100 && !dup; i++) dup = db.readUInt32BE(at(i) + 0x0c) && db.subarray(at(i) + 0x0c, at(i) + 0x10).equals(m.subarray(0x0c, 0x10)) && db.subarray(at(i) + 4, at(i) + 12).equals(m.subarray(4, 12));
    if (dup) { put.push(m); added.push(m.toString('utf16le', 0x1a, 0x2e).replace(/\0.*$/s, '') || 'Mii'); continue; }
    // case du Mii par défaut d'Emuglob en priorité, sinon 1re case libre
    let slot = -1;
    for (let i = 0; i < 100 && slot < 0; i++) if (db.readUInt32BE(at(i) + 0x0c) && db.toString('utf16le', at(i) + 0x48, at(i) + 0x48 + 14) === 'Emuglob') slot = i;
    for (let i = 0; i < 100 && slot < 0; i++) if (!db.readUInt32BE(at(i) + 0x0c)) slot = i;
    if (slot < 0) return { ok: false, error: L('la base de Mii est pleine (100)', 'the Mii database is full (100)') };
    // octet 0x02 = place du Mii dans la grille de l'Éditeur Mii : deux Mii au même endroit le font planter → place libre
    const used = new Set();
    for (let i = 0; i < 100; i++) if (i !== slot && db.readUInt32BE(at(i) + 0x0c)) used.add(db[at(i) + 2]);
    if (used.has(m[2])) { for (let k = 0; k < 256; k++) { const p = ((k & 15) << 4) | (k >> 4); if (!used.has(p)) { m[2] = p; break; } } }
    m.copy(db, at(slot)); put.push(m);
    added.push(m.toString('utf16le', 0x1a, 0x2e).replace(/\0.*$/s, '') || 'Mii');
  }
  if (!added.length) return { ok: false, error: L('aucun Mii 3DS / Wii U valide (fichier de 92 ou 96 octets attendu ; les QR codes ne sont pas pris en charge)', 'no valid 3DS / Wii U Mii (92 or 96-byte file expected; QR codes are not supported)') };
  miiSeal(db, 0, MII_CFRA);
  try { if (fs.existsSync(f)) fs.copyFileSync(f, f + '.bak'); } catch { /* copie facultative */ }
  fs.writeFileSync(f, db);
  embedLog(`Azahar : Mii importé(s) : ${added.join(', ')}${bad.length ? ' ; refusés : ' + bad.join(', ') : ''}`);
  return { ok: true, added, bad, also: miiSync(miiAll(db)) };
});
// ---------- éditeur Mii d'Emuglob : liste, création, modification, suppression dans la base d'Azahar ----------
function azMiiOpen(exe) {
  const AZ = emucfg.adapters.AZ;
  if (!exe || !AZ.match(exe) || !fs.existsSync(exe)) throw new Error(L("règle d'abord le chemin d'Azahar", 'set the Azahar path first'));
  const nand = azaharNand(AZ.file(exe)), sysId = azaharSysId(nand);
  const base = path.join(nand, 'data', '0'.repeat(32), 'extdata', '00048000', 'F000000B'), dir = path.join(base, 'user'), f = path.join(dir, 'CFL_DB.dat');
  let db = null;
  try { db = fs.readFileSync(f); } catch { /* pas encore de base */ }
  if (db && (db.length < MII_CFRA || db.toString('latin1', 0, 4) !== 'CFOG')) throw new Error(L('base de Mii d’Azahar au format inconnu', 'unknown Azahar Mii database format'));
  return { f, db, sysId, base, dir };
}
const miiAt = (i) => 8 + i * 0x5c;
const miiAll = (db) => { const o = []; for (let i = 0; i < 100; i++) if (db.readUInt32BE(miiAt(i) + 0x0c)) o.push(Buffer.from(db.subarray(miiAt(i), miiAt(i) + 0x5c))); return o; };   // tous les Mii d'Azahar, copiés sur Wii / Wii U
const miiName = (m, o = 0x1a) => m.toString('utf16le', o, o + 20).replace(/\0.*$/s, '');
ipcMain.handle('az:miiList', (_e, exe) => {
  try {
    const { db } = azMiiOpen(exe);
    const list = [];
    if (db) for (let i = 0; i < 100; i++) { const m = db.subarray(miiAt(i), miiAt(i) + 0x5c); if (m.readUInt32BE(0x0c)) list.push({ slot: i, name: miiName(m) || 'Mii', data: m.toString('base64') }); }
    return { ok: true, list };
  } catch (e) { return { ok: false, error: e.message }; }
});
// data = les 0x5C octets du Mii (traits modifiés par la page). Nouveau Mii (slot < 0) : identité de cette console, place libre dans la grille.
ipcMain.handle('az:miiSave', (_e, { exe, slot, data, del }) => {
  try {
    if (emucfg.running(exe)) return { ok: false, error: L('Azahar est ouvert : ferme-le avant.', 'Azahar is open: close it first.') };
    let { f, db, sysId, base, dir } = azMiiOpen(exe), gone = null;
    if (!db) {
      fs.mkdirSync(dir, { recursive: true });
      if (!fs.existsSync(path.join(base, 'metadata'))) fs.writeFileSync(path.join(base, 'metadata'), Buffer.alloc(16));
      if (!fs.existsSync(path.join(dir, 'gamecoin.dat'))) fs.writeFileSync(path.join(dir, 'gamecoin.dat'), Buffer.from([0, 0x4f, 0, 0, 0x2a, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0xde, 0x07, 0x0c, 0x1d]));
      db = miiDatabase('Mii', sysId); db.fill(0, 8, 8 + 0x5c);
    }
    const used = (skip) => { const u = new Set(); for (let i = 0; i < 100; i++) if (i !== skip && db.readUInt32BE(miiAt(i) + 0x0c)) u.add(db[miiAt(i) + 2]); return u; };
    if (del) {
      if (!(slot >= 0 && slot < 100)) throw new Error('Mii inconnu');
      gone = Buffer.from(db.subarray(miiAt(slot), miiAt(slot) + 0x5c));
      db.fill(0, miiAt(slot), miiAt(slot) + 0x5c);
    } else {
      const m = Buffer.from(String(data || ''), 'base64');
      if (m.length !== 0x5c) throw new Error('données Mii invalides');
      if (slot >= 0 && slot < 100 && db.readUInt32BE(miiAt(slot) + 0x0c)) {
        db.copy(m, 0, miiAt(slot), miiAt(slot) + 0x18);   // identité d'origine gardée (version, ID, console, MAC, place)
      } else {
        slot = -1;
        for (let i = 0; i < 100 && slot < 0; i++) if (!db.readUInt32BE(miiAt(i) + 0x0c)) slot = i;
        if (slot < 0) throw new Error(L('la base de Mii est pleine (100)', 'the Mii database is full (100)'));
        m[0] = 3; m[1] = 0; m[3] = 0x30;
        if (sysId) sysId.copy(m, 4);
        // Mii ID comme l'Éditeur Mii : bit 31 (Mii normal) + bit 28, puis secondes depuis 2010 / 2 ; jamais deux fois le même
        let id = (0x90000000 | (Math.floor((Date.now() / 1000 - 1262304000) / 2) & 0x0fffffff)) >>> 0;
        const ids = new Set(); for (let i = 0; i < 100; i++) ids.add(db.readUInt32BE(miiAt(i) + 0x0c));
        while (ids.has(id)) id = (id + 1) >>> 0;
        m.writeUInt32BE(id, 0x0c);
        // adresse MAC : celle d'un Mii déjà créé sur cette console, sinon une adresse locale
        let mac = null;
        for (let i = 0; i < 100 && !mac; i++) if (sysId && db.readUInt32BE(miiAt(i) + 0x0c) && db.subarray(miiAt(i) + 4, miiAt(i) + 12).equals(sysId) && db.readUIntBE(miiAt(i) + 0x10, 6)) mac = db.subarray(miiAt(i) + 0x10, miiAt(i) + 0x16);
        (mac || Buffer.from([0x02, 0x45, 0x4d, 0x47, 0x4c, 0x42])).copy(m, 0x10);
        const u = used(slot); m[2] = 0;
        for (let k = 0; k < 256; k++) { const p = ((k & 15) << 4) | (k >> 4); if (!u.has(p)) { m[2] = p; break; } }
        if (!miiName(m, 0x48)) Buffer.from('Emuglob', 'utf16le').copy(m, 0x48);
      }
      m.copy(db, miiAt(slot));
    }
    miiSeal(db, 0, MII_CFRA);
    try { if (fs.existsSync(f)) fs.copyFileSync(f, f + '.bak'); } catch { /* copie facultative */ }
    fs.writeFileSync(f, db);
    embedLog(`Azahar : Mii ${del ? 'supprimé' : 'enregistré'} (case ${slot + 1})`);
    const also = del ? miiSync(miiAll(db), gone && gone.readUInt32BE(0x0c) ? [gone] : []) : miiSync(miiAll(db));
    return { ok: true, slot, also };
  } catch (e) { return { ok: false, error: e.message }; }
});
// ---------- Mii copiés aussi sur Wii (Dolphin) et Wii U (Cemu) : chaque Mii d'Azahar créé, modifié ou supprimé dans Emuglob ----------
// Wii : <Dolphin>\Wii\shared2\menu\FaceLib\RFL_DB.dat, 100 Mii de 74 octets (format Wii, converti par miijs), CRC16 à 0x1F1DE.
const RFL_SIZE = 779968, RFL_CRC = 127454;
function rflEmpty() {
  const b = Buffer.alloc(RFL_SIZE);
  b.write('RNOD', 0, 'latin1'); b[7404] = 0x80; b.write('RNHD', 7424, 'latin1'); b.writeUInt32BE(0xffffffff, 7428);
  for (let i = 0; i < 10000; i++) b.writeUInt32BE(0x7fff7fff, 7432 + i * 12 + 8);
  return b;
}
// Wii U : usr\save\00050010\1004a?00\user\common\db\FFL_ODB.dat (Éditeur Mii, une par région), 3000 Mii de 92 octets
// = format 3DS en gros-boutiste (champs inversés comme FFLiMiiDataOfficial::SwapEndian), CRC16 à la fin.
const ODB_SIZE = 0x43840;
function ffSwap(m) {
  const o = Buffer.from(m);
  o.writeUInt32BE(m.readUInt32LE(0), 0);
  for (const [s, n] of [[24, 11], [48, 12], [72, 10]]) for (let i = 0; i < n; i++) o.writeUInt16BE(m.readUInt16LE(s + 2 * i), s + 2 * i);
  return o;
}
function odbEmpty() { const b = Buffer.alloc(ODB_SIZE); b.write('FFOC', 0, 'latin1'); return b; }
const emuExeOf = (id) => { const e = (readCfg().emulators || []).find((x) => x.id === id); return e && e.exe && fs.existsSync(e.exe) ? e.exe : ''; };
const miiBakWrite = (f, b) => { fs.mkdirSync(path.dirname(f), { recursive: true }); try { if (fs.existsSync(f) && !fs.existsSync(f + '.emuglob.bak')) fs.copyFileSync(f, f + '.emuglob.bak'); } catch { /* copie facultative */ } fs.writeFileSync(f, b); };
const miiConv = (m, to) => Buffer.from(require('./miiconv').convert(Buffer.from(m), to));
// même Mii vu par la Wii (ID Wii après conversion) : évite qu'un Mii revenu de la Wii (ID 3DS perdu) arrive en double
const miiWiiKey = (m) => { try { return miiConv(m, 'rcd').toString('hex', 0x18, 0x20); } catch { return ''; } };
// Wii → format 3DS ; Mii ID sans date (Mii de Wii) : complété depuis l'ID Wii, toujours pareil pour ne pas créer de doublon
function wiiTo3ds(w) {
  const m = miiConv(w, 'cfcd').subarray(0, 0x5c);
  if (!(m.readUInt32BE(0x0c) & 0x0fffffff)) m.writeUInt32BE((m.readUInt32BE(0x0c) | (w.readUInt32BE(0x18) & 0x0fffffff)) >>> 0, 0x0c);
  return Buffer.from(m);
}
// chaque console : fichier(s), lecture (Mii au format 3DS) et écriture (ajout / remplacement / suppression de Mii au format 3DS)
function wiiFile() {
  const dol = emuExeOf('dolphin');
  if (!dol) throw new Error(L('Dolphin non réglé', 'Dolphin not set up'));
  return { exe: dol, f: path.join(path.dirname(emucfg.adapters.DOL.dir(dol)), 'Wii', 'shared2', 'menu', 'FaceLib', 'RFL_DB.dat') };
}
function wiiLoad(f) {
  let db = null; try { db = fs.readFileSync(f); } catch { /* jamais créé */ }
  if (db && (db.length !== RFL_SIZE || db.toString('latin1', 0, 4) !== 'RNOD')) throw new Error('RFL_DB.dat inconnu');
  return db || rflEmpty();
}
const wiiAt = (i) => 4 + i * 74;
function wiiRead() {
  const db = wiiLoad(wiiFile().f), out = [];
  for (let i = 0; i < 100; i++) { const w = db.subarray(wiiAt(i), wiiAt(i) + 74); if (w.readUInt32BE(0x18)) try { out.push(wiiTo3ds(w)); } catch { /* Mii illisible */ } }
  return out;
}
function wiiWrite(put = [], del = []) {
  const { exe, f } = wiiFile();
  if (emucfg.running(exe)) return L('Wii : Dolphin est ouvert, pas copié', 'Wii: Dolphin is open, not copied');
  const db = wiiLoad(f);
  const find = (id) => { for (let i = 0; i < 100; i++) if (db.readUInt32BE(wiiAt(i) + 0x18) && db.subarray(wiiAt(i) + 0x18, wiiAt(i) + 0x20).equals(id)) return i; return -1; };
  for (const m of del) { const i = find(miiConv(m, 'rcd').subarray(0x18, 0x20)); if (i >= 0) db.fill(0, wiiAt(i), wiiAt(i) + 74); }
  let n = 0, full = false;
  for (const m of put) {
    const w = miiConv(m, 'rcd'); if (w.length !== 74) continue;
    let i = find(w.subarray(0x18, 0x20));
    for (let k = 0; k < 100 && i < 0; k++) if (!db.readUInt32BE(wiiAt(k) + 0x18)) i = k;
    if (i < 0) { full = true; break; }
    w.copy(db, wiiAt(i)); n++;
  }
  db.writeUInt16BE(crc16x(db, 0, RFL_CRC), RFL_CRC);
  miiBakWrite(f, db);
  embedLog(`Mii Wii : ${n} copié(s), ${del.length} supprimé(s) → ${f}`);
  return full ? L('Wii : place des Mii pleine (100)', 'Wii: Mii Plaza full (100)') : 'Wii';
}
function wiiuFiles() {
  const ce = emuExeOf('cemu');
  if (!ce) throw new Error(L('Cemu non réglé', 'Cemu not set up'));
  const files = [];
  for (const r of require('./saves').cemuMlcRoots(ce)) for (const low of ['1004a000', '1004a100', '1004a200']) {
    const d = path.join(r, 'usr', 'save', '00050010', low);
    if (fs.existsSync(d)) files.push(path.join(d, 'user', 'common', 'db', 'FFL_ODB.dat'));
  }
  return { exe: ce, files };
}
function wiiuLoad(f) {
  let db = null; try { db = fs.readFileSync(f); } catch { /* jamais créé */ }
  if (db && (db.length !== ODB_SIZE || db.toString('latin1', 0, 4) !== 'FFOC')) return null;
  return db || odbEmpty();
}
function wiiuRead() {
  const out = [], seen = new Set();
  for (const f of wiiuFiles().files) {
    const db = wiiuLoad(f); if (!db) continue;
    for (let i = 0; i < 3000; i++) { const o = 8 + i * 0x5c; if (!db.readUInt32BE(o + 0x0c)) continue;
      const m = ffSwap(db.subarray(o, o + 0x5c)), k = m.toString('hex', 0x0c, 0x16);
      if (!seen.has(k)) { seen.add(k); out.push(m); } }
  }
  return out;
}
function wiiuWrite(put = [], del = []) {
  const { exe, files } = wiiuFiles();
  if (emucfg.running(exe)) return L('Wii U : Cemu est ouvert, pas copié', 'Wii U: Cemu is open, not copied');
  if (!files.length) return L('Wii U : Éditeur Mii pas encore lancé dans Cemu', 'Wii U: Mii Maker not run in Cemu yet');
  let ok = 0;
  for (const f of files) {
    const db = wiiuLoad(f); if (!db) { embedLog('Mii Wii U : format inconnu ' + f); continue; }
    const at = (i) => 8 + i * 0x5c, find = (m) => { for (let i = 0; i < 3000; i++) if (db.readUInt32BE(at(i) + 0x0c) && db.subarray(at(i) + 0x0c, at(i) + 0x16).equals(m.subarray(0x0c, 0x16))) return i; return -1; };
    for (const m of del) { const i = find(m); if (i >= 0) db.fill(0, at(i), at(i) + 0x5c); }
    const keys = new Set(); for (let i = 0; i < 3000; i++) if (db.readUInt32BE(at(i) + 0x0c)) keys.add(miiWiiKey(ffSwap(db.subarray(at(i), at(i) + 0x5c))));
    for (const m of put) {
      let i = find(m);
      const wk = miiWiiKey(m); if (i < 0 && wk && keys.has(wk)) continue;
      for (let k = 0; k < 3000 && i < 0; k++) if (!db.readUInt32BE(at(k) + 0x0c) && !db.readUInt32BE(at(k) + 0x10)) i = k;
      if (i >= 0) ffSwap(m).copy(db, at(i));
    }
    db.writeUInt16BE(crc16x(db, 0, ODB_SIZE - 2), ODB_SIZE - 2);
    miiBakWrite(f, db); ok++;
    embedLog(`Mii Wii U : ${put.length} copié(s), ${del.length} supprimé(s) → ${f}`);
  }
  return ok ? 'Wii U' : L('Wii U : base de Mii au format inconnu', 'Wii U: unknown Mii database format');
}
// put / del : Mii au format 3DS (0x5C) copiés de la 3DS vers Wii et Wii U (consoles réglées seulement). Renvoie ce qui a été fait, pour le message.
function miiSync(put = [], del = []) {
  const out = [];
  if (emuExeOf('dolphin')) try { out.push(wiiWrite(put, del)); } catch (e) { out.push('Wii : ' + e.message); embedLog('Mii Wii : ' + e.message); }
  if (emuExeOf('cemu')) try { out.push(wiiuWrite(put, del)); } catch (e) { out.push('Wii U : ' + e.message); embedLog('Mii Wii U : ' + e.message); }
  return out;
}
// 3DS (Azahar) : ajout de Mii venus d'ailleurs, sans doublon, place libre dans la grille de l'Éditeur Mii
function azMiiAdd(exe, put) {
  if (emucfg.running(exe)) return L('3DS : Azahar est ouvert, pas copié', '3DS: Azahar is open, not copied');
  let { f, db, sysId, base, dir } = azMiiOpen(exe);
  if (!db) {
    fs.mkdirSync(dir, { recursive: true });
    if (!fs.existsSync(path.join(base, 'metadata'))) fs.writeFileSync(path.join(base, 'metadata'), Buffer.alloc(16));
    if (!fs.existsSync(path.join(dir, 'gamecoin.dat'))) fs.writeFileSync(path.join(dir, 'gamecoin.dat'), Buffer.from([0, 0x4f, 0, 0, 0x2a, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0xde, 0x07, 0x0c, 0x1d]));
    db = miiDatabase('Mii', sysId); db.fill(0, 8, 8 + 0x5c);
  }
  let full = false;
  const keys = new Set(miiAll(db).map(miiWiiKey));
  for (const src of put) {
    const m = Buffer.from(src);
    let slot = -1;
    for (let i = 0; i < 100 && slot < 0; i++) if (db.readUInt32BE(miiAt(i) + 0x0c) && db.subarray(miiAt(i) + 0x0c, miiAt(i) + 0x10).equals(m.subarray(0x0c, 0x10)) && db.subarray(miiAt(i) + 4, miiAt(i) + 12).equals(m.subarray(4, 12))) slot = i;
    if (slot >= 0) m[2] = db[miiAt(slot) + 2];   // déjà là : mis à jour, même place
    else if (miiWiiKey(m) && keys.has(miiWiiKey(m))) continue;     // déjà là sous son identité 3DS (revenu de la Wii)
    else {
      for (let i = 0; i < 100 && slot < 0; i++) if (!db.readUInt32BE(miiAt(i) + 0x0c)) slot = i;
      if (slot < 0) { full = true; break; }
      const used = new Set(); for (let i = 0; i < 100; i++) if (db.readUInt32BE(miiAt(i) + 0x0c)) used.add(db[miiAt(i) + 2]);
      if (used.has(m[2])) for (let k = 0; k < 256; k++) { const p = ((k & 15) << 4) | (k >> 4); if (!used.has(p)) { m[2] = p; break; } }
    }
    m.copy(db, miiAt(slot));
  }
  miiSeal(db, 0, MII_CFRA);
  try { if (fs.existsSync(f)) fs.copyFileSync(f, f + '.bak'); } catch { /* copie facultative */ }
  fs.writeFileSync(f, db);
  embedLog(`Azahar : ${put.length} Mii reçu(s) d'une autre console`);
  return full ? L('3DS : base de Mii pleine (100)', '3DS: Mii database full (100)') : '3DS';
}
// transfert entre consoles : liste des Mii d'une console, puis copie de Mii choisis vers d'autres consoles
ipcMain.handle('mii:read', (_e, { con, exe }) => {
  try {
    const list = con === 'wii' ? wiiRead() : con === 'wiiu' ? wiiuRead() : (() => { const { db } = azMiiOpen(exe); return db ? miiAll(db) : []; })();
    return { ok: true, list: list.map((m) => ({ name: miiName(m) || 'Mii', data: m.toString('base64') })) };
  } catch (e) { return { ok: false, error: e.message }; }
});
ipcMain.handle('mii:transfer', (_e, { exe, data, to }) => {
  const put = (Array.isArray(data) ? data : []).map((d) => Buffer.from(String(d), 'base64')).filter((m) => m.length === 0x5c && m.readUInt32BE(0x0c));
  if (!put.length) return { ok: false, error: L('aucun Mii choisi', 'no Mii selected') };
  const done = [];
  for (const c of Array.isArray(to) ? to : []) {
    try { done.push(c === 'wii' ? wiiWrite(put) : c === 'wiiu' ? wiiuWrite(put) : azMiiAdd(exe, put)); } catch (e) { done.push(e.message); }
  }
  return { ok: true, done };
});
// icônes des pièces Mii (service Mii Studio de Nintendo) : chemin « hair/33/0/8 » → URL (empreinte MD5 du chemin, comme mii-js)
ipcMain.handle('mii:assets', (_e, paths) => (Array.isArray(paths) ? paths : []).map((p) => {
  const h = crypto.createHash('md5').update(String(p)).digest('hex');
  return `https://mii-studio.akamaized.net/editor/1/webp/1024/${h[0]}/${h[1]}/${h[2]}/${h.slice(3, 12)}.webp`;
}));
ipcMain.handle('emulang:apply', (_e, exes) => {
  const out = [];
  for (const exe of [...new Set((exes || []).filter((x) => typeof x === 'string' && x && fs.existsSync(x)))]) {
    if (emucfg.running(exe)) { out.push({ emu: path.basename(exe), label: '', status: 'ouvert' }); continue; }
    try { out.push(...emuFrench(exe, true)); } catch (e) { out.push({ emu: path.basename(exe), label: '', status: 'erreur', error: e.message }); }
  }
  return out;
});
ipcMain.handle('game:launch', (_e, { exe, args, gameId, hide, embed, rect, mode, sync, stream, cover: coverInfo, achPop }) =>
  new Promise((resolve) => {
    if (!exe || !fs.existsSync(exe)) return resolve({ ok: false, error: 'Exécutable introuvable : ' + exe });
    if (!Array.isArray(args) || !args.every((a) => typeof a === 'string')) return resolve({ ok: false, error: 'Arguments invalides.' });
    // sauvegardes partagées : la plus récente (autre émulateur ou coffre Emuglob) est mise en place avant le lancement
    let saves = null;
    if (sync && sync.rom && sync.emu && sync.emu.id === 'cemu') {   // Wii U : sauvegarde plus récente d'un autre Cemu du PC
      try { saves = getVault().cemuPrepare({ gameId: sync.gameId, exe, rom: sync.rom, tid: sync.tid, title: sync.title }); } catch (err) { saves = { action: 'error', error: err.message }; }
      embedLog('sauvegardes Cemu : ' + JSON.stringify(saves));
    } else if (sync && sync.rom && sync.emu) {
      try { saves = getVault().prepare(sync); } catch (err) { saves = { action: 'error', error: err.message }; }
      embedLog('sauvegardes : ' + JSON.stringify(saves));
    }
    try {
      try { emuFrench(exe); } catch (err) { embedLog('émulateur en français : ' + err.message); }
      try { dsQuality(exe); } catch (err) { embedLog('melonDS DS qualité : ' + err.message); }
      try { azaharMii(exe); } catch (err) { embedLog('Azahar Mii : ' + err.message); }
      try { const c = readCfg(); achNative(exe, c.achPop !== false && !!(c.ra && c.ra.user && c.ra.key)); } catch (err) { embedLog('notifications de succès : ' + err.message); }
      embedLog(`lancement : ${exe} ${args.join(' ')} (intégration : ${embed ? 'oui, mode ' + (mode || 'overlay') : 'non'})`);
      const child = spawn(exe, args, { cwd: path.dirname(exe), detached: true, stdio: 'ignore', env: emuEnv(exe) });
      child.once('error', (err) => resolve({ ok: false, error: err.message }));
      child.once('spawn', () => {
        child.unref();
        const t0 = Date.now(), psb = powerSaveBlocker.start('prevent-display-sleep');
        current = { child, gameId, embedded: false, psb };   // l'écran ne se met pas en veille (jeu à la manette)
        achStart({ ...(achPop || {}), rect: embed ? rect : null });   // pop-ups de succès Emuglob pendant ce jeu
        const legacyHide = () => {
          if (!hide) return;
          // on laisse l'émulateur ouvrir sa fenêtre par-dessus avant de masquer Emuglob (pas de bureau visible entre les deux)
          setTimeout(() => {
            if (child.exitCode === null && win && !win.isDestroyed()) { win.hide(); globalShortcut.register(RECOVER, backToApp); }
          }, 2500);
        };
        child.once('exit', (code) => {
          const seconds = Math.round((Date.now() - t0) / 1000);
          hideCover(true);
          streamSource = null;
          try { powerSaveBlocker.stop(psb); } catch { /* déjà arrêté */ }   // toujours celui de CE jeu (sinon l'écran ne se met plus jamais en veille)
          if (current && current.child === child) current = null;
          if (!current) achStop();
          setImmersive(false);   // le jeu est fini : affichage d'avant
          if (helperObj && helperObj.alive) helperObj.send('lkey 0');   // touche « écrans DS » rendue
          embedLog(`émulateur fermé après ${seconds}s (code ${code})`);
          let saved = null;
          if (sync && sync.rom && sync.emu && sync.emu.id === 'cemu') {   // Wii U : copie du dossier de sauvegarde du jeu
            try {
              const loc = cemuSaveDir(exe, sync.rom, { tid: sync.tid, since: t0 });
              saved = loc.dir ? { ...getVault().snapDir(sync.gameId, loc.dir), tid: loc.tid } : { action: 'none', tid: loc.tid };
              if (loc.dir) { const pushed = getVault().cemuPush({ gameId: sync.gameId, exe, dir: loc.dir, tid: loc.tid }); if (pushed.length) saved.others = pushed; }
            } catch (err) { saved = { action: 'error', error: err.message }; }
            embedLog('sauvegarde Wii U : ' + JSON.stringify(saved));
          } else if (sync && sync.rom && sync.emu) {
            try { saved = getVault().collect(sync); } catch (err) { saved = { action: 'error', error: err.message }; }
            embedLog('sauvegarde récupérée : ' + JSON.stringify(saved));
          }
          backToApp();
          if (win && !win.isDestroyed()) win.webContents.send('game:exit', { id: gameId, seconds, short: seconds < 4, code, saved });
        });
        if (embed && rect) {
          showCover(rect, coverInfo || {});
          (async () => {
            try {
              const helper = await getHelper();
              const r = await embedWindow(helper, child.pid, rect, mode, stream);
              if (!r.ok) throw new Error(r.reason);
              if (current && current.child === child) current.embedded = true;
              streamSource = null;
              if (stream && mode !== 'child' && /^\d+$/.test(r.hwnd || '')) {
                streamSource = await findStreamSource(r.hwnd);
                embedLog('mode stream : ' + (streamSource ? 'fenêtre trouvée (' + streamSource.name + ')' : 'fenêtre introuvable pour la capture'));
              }
              if (win && !win.isDestroyed()) win.webContents.send('game:embedded', { ok: true, stream: !!streamSource });
              const emuId = sync && sync.emu && sync.emu.id || (coverInfo && coverInfo.id) || '';
              setTimeout(() => hideCover(), Math.max(COVER_DELAY[emuId] || 1200, 2000 - (Date.now() - coverAt)));   // l'animation de la cartouche a le temps de finir
            } catch (err) {
              hideCover(true);
              embedLog("échec de l'intégration : " + err.message);
              if (win && !win.isDestroyed()) win.webContents.send('game:embedded', { ok: false, reason: err.message });
              legacyHide();
            }
          })();
          resolve({ ok: true, embedding: true, saves });
        } else {
          legacyHide();
          resolve({ ok: true, embedding: false, saves });
        }
      });
    } catch (err) {
      resolve({ ok: false, error: err.message });
    }
  })
);
// contrôles et raccourcis des émulateurs, édités dans leurs fichiers de configuration
const emuBase = () => (app.isPackaged ? path.dirname(process.execPath) : path.join(__dirname, '..'));
ipcMain.handle('emus:detect', () => ({ found: emucfg.detect(emuBase()), dir: path.join(emuBase(), 'emulators') }));
// ---------- installation / mise à jour d'émulateurs depuis leurs sources officielles (RALibretro, PCSX2, Cemu, Dolphin, PPSSPP, Azahar) ----------
const RAL_REPO = 'RetroAchievements/RALibretro';
function exeVersion(exe) {   // version inscrite dans l'exécutable Windows
  return new Promise((resolve) => {
    if (process.platform !== 'win32') return resolve('');
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `(Get-Item -LiteralPath '${exe.replace(/'/g, "''")}').VersionInfo.ProductVersion`],
      { windowsHide: true, timeout: 15000 }, (err, out) => resolve(err ? '' : String(out).trim()));
  });
}
const verNum = (v) => String(v || '').replace(/^v/i, '').split(/[.,\s-]/).map((n) => parseInt(n, 10) || 0);
const sameOrNewer = (a, b) => { const x = verNum(a), y = verNum(b); for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0); return true; };
const fromGithubRelease = (rel, asset) => ({ tag: rel.tag_name, latest: String(rel.tag_name || '').replace(/^v/i, ''), date: rel.published_at, size: asset.size, asset });

// RALibretro est distribué par RetroAchievements (pas dans les Releases GitHub, qui ne contiennent que RAHasher).
// L'API « latestclient » donne la dernière version et son lien (RALibretro = émulateur n° 7 pour RetroAchievements).
async function latestRalib() {
  const errors = [];
  try {
    const r = await fetch(process.env.EMUGLOB_RAL_API || 'https://retroachievements.org/dorequest.php?r=latestclient&e=7', { headers: { 'User-Agent': 'Emuglob' }, signal: AbortSignal.timeout(20000) });
    if (!r.ok) throw new Error('RetroAchievements a répondu ' + r.status);
    const j = await r.json();
    const url = j.LatestVersionUrlX64 || j.LatestVersionUrl;
    if (!j.Success && !url) throw new Error(j.Error || 'réponse inattendue : ' + JSON.stringify(j).slice(0, 200));
    if (!url || (!/^https:\/\//i.test(url) && !process.env.EMUGLOB_RAL_API)) throw new Error('pas de lien de téléchargement dans la réponse : ' + JSON.stringify(j).slice(0, 200));
    let size = 0, date = '';
    try { const h = await fetch(url, { method: 'HEAD', headers: { 'User-Agent': 'Emuglob' }, signal: AbortSignal.timeout(15000) }); size = +h.headers.get('content-length') || 0; date = h.headers.get('last-modified') || ''; } catch { /* taille inconnue */ }
    return { tag: j.LatestVersion, latest: String(j.LatestVersion || '').replace(/^v/i, ''), date, size, asset: { name: decodeURIComponent(url.split('/').pop()), browser_download_url: url, size } };
  } catch (e) { errors.push('RetroAchievements : ' + e.message); }
  try {   // secours : une Release GitHub qui contiendrait un vrai zip RALibretro
    const rel = await (await ghFetch(`https://api.github.com/repos/${RAL_REPO}/releases/latest`)).json();
    const zips = (rel.assets || []).filter((a) => /\.zip$/i.test(a.name) && /^ralibretro/i.test(a.name) && !/linux|mac|osx|src|source/i.test(a.name));
    const asset = zips.find((a) => /x64|win64/i.test(a.name)) || zips.find((a) => !/x86|win32/i.test(a.name)) || zips[0];
    if (!asset) throw new Error(`pas de zip RALibretro dans la version ${rel.tag_name}`);
    return fromGithubRelease(rel, asset);
  } catch (e) { errors.push('GitHub : ' + e.message); }
  throw new Error(errors.join(' ; '));
}
// PCSX2 : dernière version stable sur GitHub ; on prend l'archive Windows x64 portable (pas l'installeur, pas les symboles de débogage)
async function latestPcsx2() {
  const rel = await (await ghFetch(process.env.EMUGLOB_PCSX2_API || 'https://api.github.com/repos/PCSX2/pcsx2/releases/latest')).json();
  const ok = (rel.assets || []).filter((a) => /windows/i.test(a.name) && /x64/i.test(a.name) && /\.(7z|zip)$/i.test(a.name) && !/symbol|debug|pdb|installer|setup/i.test(a.name));
  const asset = ok.find((a) => /qt/i.test(a.name) && /\.zip$/i.test(a.name)) || ok.find((a) => /qt/i.test(a.name)) || ok.find((a) => /\.zip$/i.test(a.name)) || ok[0];
  if (!asset) throw new Error(`pas d'archive Windows x64 dans la version ${rel.tag_name} (fichiers : ${(rel.assets || []).map((x) => x.name).join(', ') || 'aucun'})`);
  return fromGithubRelease(rel, asset);
}
async function latestCemu() {
  const rel = await (await ghFetch(process.env.EMUGLOB_CEMU_API || 'https://api.github.com/repos/cemu-project/Cemu/releases/latest')).json();
  const ok = (rel.assets || []).filter((a) => /windows/i.test(a.name) && /x64/i.test(a.name) && /\.(zip|7z)$/i.test(a.name) && !/symbol|debug|pdb|installer|setup/i.test(a.name));
  const asset = ok.find((a) => /\.zip$/i.test(a.name)) || ok[0];
  if (!asset) throw new Error(`pas d'archive Windows x64 dans la version ${rel.tag_name} (fichiers : ${(rel.assets || []).map((x) => x.name).join(', ') || 'aucun'})`);
  return fromGithubRelease(rel, asset);
}
// Dolphin : pas de Releases GitHub ; la page officielle de téléchargement liste les versions (la première = la plus récente)
async function latestDolphin() {
  const page = process.env.EMUGLOB_DOLPHIN_PAGE || 'https://dolphin-emu.org/download/';
  const r = await fetch(page, { headers: { 'User-Agent': 'Emuglob' }, signal: AbortSignal.timeout(20000) });
  if (!r.ok) throw new Error('dolphin-emu.org a répondu ' + r.status);
  const html = await r.text();
  const pick = (re) => { const m = html.match(re); return m ? m[0] : null; };
  const url = pick(/https:\/\/dl\.dolphin-emu\.org\/releases\/[^"'\s<>]+?-x64\.(?:7z|zip)/i) || pick(/https:\/\/dl\.dolphin-emu\.org\/builds\/[^"'\s<>]+?-x64\.(?:7z|zip)/i);
  if (!url) throw new Error('aucun lien Windows x64 trouvé sur dolphin-emu.org');
  const name = url.split('/').pop();
  const v = (/dolphin-(?:master-)?([\d.]+(?:-\d+)?)-x64/i.exec(name) || [])[1] || name;
  let size = 0;
  try { const h = await fetch(url, { method: 'HEAD', headers: { 'User-Agent': 'Emuglob' }, signal: AbortSignal.timeout(15000) }); size = Number(h.headers.get('content-length')) || 0; } catch { /* taille inconnue */ }
  return { tag: v, latest: v, date: '', size, asset: { name, browser_download_url: url, size } };
}
// PPSSPP : pas d'archive Windows dans les Releases GitHub ; la page officielle donne le zip portable (…/files/1_19_3/ppsspp_win.zip)
async function latestPpsspp() {
  const page = process.env.EMUGLOB_PPSSPP_PAGE || 'https://www.ppsspp.org/download/';
  const r = await fetch(page, { headers: { 'User-Agent': 'Emuglob' }, signal: AbortSignal.timeout(20000) });
  if (!r.ok) throw new Error('ppsspp.org a répondu ' + r.status);
  const html = await r.text();
  const m = html.match(/(?:https?:\/\/(?:www\.)?ppsspp\.org)?\/files\/(\d+(?:_\d+)+)\/ppsspp_win\.zip/i);
  if (!m) throw new Error('aucun lien Windows (ppsspp_win.zip) trouvé sur ppsspp.org');
  const url = new URL(m[0], 'https://www.ppsspp.org/').href, v = m[1].replace(/_/g, '.');
  let size = 0;
  try { const h = await fetch(url, { method: 'HEAD', headers: { 'User-Agent': 'Emuglob' }, signal: AbortSignal.timeout(15000) }); size = Number(h.headers.get('content-length')) || 0; } catch { /* taille inconnue */ }
  return { tag: 'v' + v, latest: v, date: '', size, asset: { name: 'ppsspp_win-' + v + '.zip', browser_download_url: url, size } };
}
// Azahar (3DS) : Releases GitHub ; archive portable « azahar-windows-msvc-2127.1.zip » (pas l'installeur, pas les cores libretro)
async function latestAzahar() {
  const rel = await (await ghFetch(process.env.EMUGLOB_AZAHAR_API || 'https://api.github.com/repos/azahar-emu/azahar/releases/latest')).json();
  const ok = (rel.assets || []).filter((a) => /windows/i.test(a.name) && /\.(zip|7z)$/i.test(a.name) && !/libretro|installer|setup|symbol|debug|pdb|arm64/i.test(a.name));
  const asset = ok.find((a) => /msvc/i.test(a.name) && /\.zip$/i.test(a.name)) || ok.find((a) => /\.zip$/i.test(a.name)) || ok[0];
  if (!asset) throw new Error(`pas d'archive Windows dans la version ${rel.tag_name} (fichiers : ${(rel.assets || []).map((x) => x.name).join(', ') || 'aucun'})`);
  return fromGithubRelease(rel, asset);
}
const INSTALLERS = {
  ralibretro: { name: 'RALibretro', dir: 'RALibretro', exes: ['ralibretro.exe'], latest: latestRalib },
  pcsx2: { name: 'PCSX2', dir: 'PCSX2', exes: ['pcsx2-qt.exe', 'pcsx2.exe'], latest: latestPcsx2 },
  cemu: { name: 'Cemu', dir: 'Cemu', exes: ['cemu.exe'], latest: latestCemu },
  dolphin: { name: 'Dolphin', dir: 'Dolphin', exes: ['dolphin.exe'], latest: latestDolphin },
  ppsspp: { name: 'PPSSPP', dir: 'PPSSPP', exes: ['ppssppwindows64.exe', 'ppssppwindows.exe'], latest: latestPpsspp },
  azahar: { name: 'Azahar', dir: 'Azahar', exes: ['azahar.exe'], latest: latestAzahar },
};
// version notée par Emuglob à l'installation, pour les exe sans numéro de version (ou 0.0.0.0)
const INST_VER = '.emuglob-version';
const instVersion = async (exe) => {
  const v = await exeVersion(exe);
  if (v && /[1-9]/.test(v)) return v;
  try { return fs.readFileSync(path.join(path.dirname(exe), INST_VER), 'utf8').trim(); } catch { return ''; }
};
const releases = {};
const instDefaultDir = (id) => path.join(emuBase(), 'emulators', INSTALLERS[id].dir);
const isInstExe = (id, exe) => !!exe && INSTALLERS[id].exes.includes(path.basename(exe).toLowerCase()) && fs.existsSync(exe);
ipcMain.handle('inst:status', async (_e, { id, exe }) => {
  const ins = INSTALLERS[id];
  if (!ins) return { ok: false, error: 'émulateur inconnu' };
  const out = { id, name: ins.name, installed: isInstExe(id, exe), exe: exe || '', version: '', defaultDir: instDefaultDir(id) };
  if (out.installed) out.version = await instVersion(exe);
  try {
    const rel = releases[id] = await ins.latest();
    Object.assign(out, { ok: true, asset: rel.asset.name, latest: rel.latest, date: rel.date, size: rel.size });
    out.upToDate = out.installed && !!out.version && sameOrNewer(out.version, out.latest);
  } catch (e) { out.ok = false; out.error = e.message; }
  return out;
});
// émulateur déjà installé ailleurs : recherche dans le dossier emulators, Program Files, AppData, et 3 niveaux sous la racine de chaque disque
// (ex. G:\2Emu\Azahar\azahar.exe). Limité à quelques secondes ; sinon l'utilisateur indique l'exe lui-même.
const SKIP_DIRS = /^(\$.*|windows|system volume information|programdata|recovery|perflogs|msocache|config\.msi|node_modules|\.git|cores|saves|system|shaders|cache|user|nand|sdmc|locales|resources|plugins|languages|steamapps|windowsapps)$/i;
ipcMain.handle('inst:find', async (_e, id) => {
  const ins = INSTALLERS[id];
  if (!ins) return '';
  const det = emucfg.detect(emuBase())[id];
  if (det && isInstExe(id, det)) return det;
  if (process.platform !== 'win32') return '';
  const env = process.env, end = Date.now() + 6000;
  const near = [env.ProgramFiles, env['ProgramFiles(x86)'], env.LOCALAPPDATA && path.join(env.LOCALAPPDATA, 'Programs'), env.LOCALAPPDATA, env.APPDATA,
    env.USERPROFILE && path.join(env.USERPROFILE, 'Desktop'), env.USERPROFILE && path.join(env.USERPROFILE, 'Downloads'), env.USERPROFILE && path.join(env.USERPROFILE, 'Documents')]
    .filter(Boolean).map((d) => [d, 1]);
  const drives = 'CDEFGHIJKLMNOPQRSTUVWXYZ'.split('').map((l) => l + ':\\').filter((d) => { try { return fs.existsSync(d); } catch { return false; } }).map((d) => [d, 3]);
  const hint = new RegExp(ins.dir.replace(/\W/g, ''), 'i');
  const walk = async (dir, depth) => {
    if (Date.now() > end) return null;
    let ents;
    try { ents = await fs.promises.readdir(dir, { withFileTypes: true }); } catch { return null; }
    for (const e of ents) if (e.isFile() && ins.exes.includes(e.name.toLowerCase())) return path.join(dir, e.name);
    if (!depth) return null;
    const subs = ents.filter((e) => e.isDirectory() && !SKIP_DIRS.test(e.name));
    subs.sort((a, b) => hint.test(b.name) - hint.test(a.name) || /emu/i.test(b.name) - /emu/i.test(a.name));   // dossiers « Azahar », « Emu… » d'abord
    for (const e of subs) { const f = await walk(path.join(dir, e.name), depth - 1); if (f) return f; }
    return null;
  };
  for (const [d, depth] of [...near, ...drives]) { const f = await walk(d, depth); if (f) { embedLog(`${ins.name} trouvé : ${f}`); return f; } }
  return '';
});
// l'utilisateur indique l'exe de son émulateur déjà installé
ipcMain.handle('inst:pick', async (_e, id) => {
  const ins = INSTALLERS[id];
  if (!ins) return { ok: false };
  const r = await dialog.showOpenDialog(win, { title: L(`Où est ${ins.exes[0]} ?`, `Where is ${ins.exes[0]}?`), properties: ['openFile'], filters: [{ name: ins.exes[0], extensions: ['exe'] }] });
  if (r.canceled || !r.filePaths[0]) return { ok: false, canceled: true };
  const f = r.filePaths[0];
  if (!isInstExe(id, f)) return { ok: false, error: L(`ce n'est pas ${ins.exes.join(' ou ')}`, `this is not ${ins.exes.join(' or ')}`) };
  return { ok: true, exe: f };
});
// extraction : 7za.exe intégré à Emuglob (7-Zip, LGPL, lit zip et 7z) copié hors de l'asar pour pouvoir le lancer,
// puis tar.exe de Windows 10+, 7-Zip installé, PowerShell (zip) ; hors Windows : EMUGLOB_7ZA, unzip ou 7z (tests)
function bundled7za() {
  if (process.env.EMUGLOB_7ZA) return process.env.EMUGLOB_7ZA;
  if (process.platform !== 'win32') return null;
  try {
    const src = path.join(__dirname, 'tools', '7za.exe'), out = path.join(app.getPath('userData'), 'tools', '7za.exe');
    const buf = fs.readFileSync(src);
    if (!fs.existsSync(out) || fs.statSync(out).size !== buf.length) { fs.mkdirSync(path.dirname(out), { recursive: true }); fs.writeFileSync(out, buf); }
    return out;
  } catch { return null; }
}
function extract(file, dest) {
  const q = (x) => x.replace(/'/g, "''");
  const z = bundled7za(), sevenArgs = ['x', '-y', '-o' + dest, file];
  const seven = ['C:\\Program Files\\7-Zip\\7z.exe', 'C:\\Program Files (x86)\\7-Zip\\7z.exe'].filter((x) => fs.existsSync(x));
  const tries = [...(z ? [[z, sevenArgs]] : []), ...(process.platform === 'win32'
    ? [['tar.exe', ['-xf', file, '-C', dest]], ...seven.map((x) => [x, sevenArgs]),
      ...(/\.zip$/i.test(file) ? [['powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `Expand-Archive -LiteralPath '${q(file)}' -DestinationPath '${q(dest)}' -Force`]]] : [])]
    : (/\.zip$/i.test(file) ? [['unzip', ['-oq', file, '-d', dest]]] : [['7z', sevenArgs]]))];
  let last = null;
  return tries.reduce((p, [cmd, args]) => p.catch(() => new Promise((res, rej) => execFile(cmd, args, { windowsHide: true, timeout: 300000 }, (err) => (err ? rej((last = err)) : res())))),
    Promise.reject(new Error('start'))).catch(() => { throw new Error(`impossible d'extraire ${path.basename(file)}${last && last.message ? ' (' + String(last.message).split('\n')[0].slice(0, 160) + ')' : ''}`); });
}
function findFile(dir, names, depth = 3) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) if (e.isFile() && names.includes(e.name.toLowerCase())) return path.join(dir, e.name);
  if (depth) for (const e of fs.readdirSync(dir, { withFileTypes: true })) if (e.isDirectory()) { const f = findFile(path.join(dir, e.name), names, depth - 1); if (f) return f; }
  return null;
}
ipcMain.handle('inst:install', async (_e, { id, exe }) => {
  const ins = INSTALLERS[id], rel = releases[id];
  if (!ins) return { ok: false, error: 'émulateur inconnu' };
  if (!rel) return { ok: false, error: "vérifie d'abord la dernière version" };
  if (!rel.asset.browser_download_url) return { ok: false, error: 'lien de téléchargement manquant' };
  if (isInstExe(id, exe) && emucfg.running(exe)) return { ok: false, error: `${ins.name} est ouvert : ferme-le avant de le mettre à jour.` };
  // mise à jour sur place (réglages et sauvegardes restent) ; si le dossier est protégé (Program Files), dossier emulators\ d'Emuglob
  const candidates = [...(isInstExe(id, exe) ? [path.dirname(exe)] : []), instDefaultDir(id), path.join(app.getPath('userData'), 'emulators', ins.dir)];
  let dest = null;
  for (const d of candidates) { try { fs.mkdirSync(d, { recursive: true }); const t = path.join(d, '.emuglob-test'); fs.writeFileSync(t, ''); fs.unlinkSync(t); dest = d; break; } catch { /* suivant */ } }
  if (!dest) return { ok: false, error: `impossible d'écrire dans ${candidates[0]}` };
  const work = path.join(app.getPath('userData'), 'update', id);
  const send = (p) => { if (win && !win.isDestroyed()) win.webContents.send('inst:progress', { id, ...p }); };
  try {
    fs.rmSync(work, { recursive: true, force: true });
    fs.mkdirSync(path.join(work, 'x'), { recursive: true });
    const { asset } = rel;
    const r = await fetch(asset.browser_download_url, { headers: { 'User-Agent': 'Emuglob' }, signal: AbortSignal.timeout(600000) });
    if (!r.ok) throw new Error('téléchargement refusé (' + r.status + ')');
    const chunks = []; let got = 0;
    for await (const c of r.body) { chunks.push(c); got += c.length; send({ step: 'download', got, total: asset.size }); }
    const buf = Buffer.concat(chunks);
    if (asset.size && buf.length !== asset.size) throw new Error('téléchargement incomplet');
    const isZip = buf.slice(0, 2).toString() === 'PK', is7z = buf.slice(0, 6).equals(Buffer.from([0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c]));
    if (!isZip && !is7z) throw new Error("le fichier téléchargé n'est pas une archive zip ou 7z");
    const digest = /^sha256:([0-9a-f]{64})$/i.exec(asset.digest || '');
    if (digest && crypto.createHash('sha256').update(buf).digest('hex') !== digest[1].toLowerCase()) throw new Error('fichier altéré (empreinte SHA-256 différente de celle de GitHub)');
    const file = path.join(work, asset.name.replace(/[^\w.-]/g, '_'));
    fs.writeFileSync(file, buf);
    send({ step: 'extract' });
    await extract(file, path.join(work, 'x'));
    const found = findFile(path.join(work, 'x'), ins.exes);
    if (!found) throw new Error(`${ins.exes[0]} introuvable dans ${asset.name}`);
    // plusieurs exe possibles (PPSSPP 64 et 32 bits) : on garde le premier de la liste
    const exeName = fs.readdirSync(path.dirname(found)).find((n) => n.toLowerCase() === ins.exes[0]) || path.basename(found);
    fs.cpSync(path.dirname(found), dest, { recursive: true, force: true });
    try { fs.writeFileSync(path.join(dest, INST_VER), String(rel.latest || '')); } catch { /* facultatif */ }
    fs.rmSync(work, { recursive: true, force: true });
    embedLog(`${ins.name} ${rel.tag} installé dans ${dest}`);
    return { ok: true, exe: path.join(dest, exeName), version: rel.latest, moved: !!exe && isInstExe(id, exe) && path.dirname(exe) !== dest };
  } catch (e) {
    embedLog(`installation ${ins.name} : ${e.message}`);
    try { fs.rmSync(work, { recursive: true, force: true }); } catch { /* ignoré */ }
    return { ok: false, error: e.message };
  }
});
ipcMain.handle('emucfg:load', (_e, exe) => emucfg.load(exe));
ipcMain.handle('emucfg:encode', (_e, { exe, group, bind }) => emucfg.encode(exe, group, bind));
ipcMain.handle('emucfg:save', (_e, { exe, changes }) => {
  const r = emucfg.save(exe, changes);
  embedLog(`contrôles ${exe} : ${r.ok ? 'enregistrés (' + r.files.join(', ') + ')' : r.error}`);
  return r;
});
ipcMain.handle('game:move', (_e, r) => { moveCover(r); if (ach) ach.rect = r; if (helperObj && current && current.embedded) helperObj.send(`move ${r.x} ${r.y} ${r.w} ${r.h}`); });
// volume de l'émulateur en cours (mélangeur de Windows), à chaud
ipcMain.handle('game:vol', (_e, { level, mute }) => new Promise((resolve) => {
  if (!helperObj || !current || !current.child) return resolve({ ok: false, error: 'aucun jeu intégré' });
  let t;
  const off = helperObj.on((line) => {
    if (!line.startsWith('vol ')) return;
    off(); clearTimeout(t);
    const [, l, m, n] = line.split(' ').map(Number);
    resolve({ ok: true, level: l, mute: m === 1, sessions: n });
  });
  t = setTimeout(() => { off(); resolve({ ok: false, error: 'pas de réponse' }); }, 3000);
  helperObj.send(`vol ${current.child.pid} ${Number.isFinite(level) ? Math.round(level) : -1} ${mute === undefined || mute === null ? -1 : mute ? 1 : 0}`);
}));
ipcMain.handle('quick:get', (_e, exe) => { try { return emucfg.quick(exe); } catch (e) { return { ok: false, error: e.message }; } });
ipcMain.handle('quick:save', (_e, { exe, values }) => { try { return { ok: true, n: emucfg.quickSave(exe, values) }; } catch (e) { return { ok: false, error: e.message }; } });
// manette en jeu : la page continue de lire la manette même cachée par l'émulateur ('bg' on/off) ; 'focus' = Emuglob reprend le premier plan (barre en jeu)
ipcMain.handle('win:pad', (_e, a) => {
  if (!win || win.isDestroyed()) return;
  if (a === 'focus') { win.focus(); win.webContents.focus(); return; }
  win.webContents.setBackgroundThrottling(a !== 'bg-on');
});
ipcMain.handle('game:focus', () => { if (helperObj && current && current.embedded) helperObj.send('focus'); });
// cache / remontre la fenêtre de l'émulateur, le temps d'un panneau d'Emuglob par-dessus le jeu (contrôles)
ipcMain.handle('game:park', (_e, on) => {
  if (!helperObj || !current || !current.embedded) return false;
  helperObj.send(on ? 'hide' : 'show');
  if (on && win && !win.isDestroyed()) win.focus();   // Emuglob reprend le clavier
  return true;
});
ipcMain.handle('game:stop', () => {
  if (!current) return;
  const c = current.child;
  if (helperObj && current.embedded) { helperObj.send('close'); setTimeout(() => { if (c.exitCode === null) killTree(c.pid); }, 4000); }   // fermeture douce, puis forcée
  else killTree(c.pid);
});
// recherche des sauvegardes existantes (dossiers des ROMs, des émulateurs, dossiers habituels, + dossiers choisis)
ipcMain.handle('saves:find', (_e, { games, emus, dirs, files }) => {
  try { return { ok: true, items: findExisting({ games, emus, extraDirs: (dirs || []).filter((d) => typeof d === 'string'), files: (files || []).filter((f) => typeof f === 'string'), vaultBase: path.join(app.getPath('userData'), 'saves') }) }; } catch (err) { return { ok: false, error: err.message, items: [] }; }
});
ipcMain.handle('saves:import', (_e, items) => importExisting(path.join(app.getPath('userData'), 'saves'), items));
// Cemu : keys.txt (clés tirées de la console de l'utilisateur, jamais fournies) — où Cemu le lit
function cemuKeysTargets(exe) {
  const d = exe ? path.dirname(exe) : '', A = process.env.APPDATA ? path.join(process.env.APPDATA, 'Cemu') : '';
  const out = [];
  if (d && fs.existsSync(path.join(d, 'portable'))) out.push(path.join(d, 'portable', 'keys.txt'));   // Cemu 2.x portable
  if (A && fs.existsSync(A)) out.push(path.join(A, 'keys.txt'));                                    // Cemu 2.x installé
  if (d) out.push(path.join(d, 'keys.txt'));                                                         // ancien Cemu, à côté de l'exe
  return [...new Set(out)];
}
ipcMain.handle('cemu:keysStatus', (_e, exe) => { const t = cemuKeysTargets(exe); const f = t.find((x) => fs.existsSync(x)); return { has: !!f, file: f || '', target: t[0] || '' }; });
ipcMain.handle('cemu:keysImport', async (_e, exe) => {
  const t = cemuKeysTargets(exe);
  if (!t.length) return { ok: false, error: 'règle ou installe Cemu d\'abord' };
  const r = await dialog.showOpenDialog(win, { title: L('Ton keys.txt (clés tirées de ta propre console)', 'Your keys.txt (keys dumped from your own console)'), properties: ['openFile'], filters: [{ name: 'keys.txt', extensions: ['txt'] }, { name: L('Tous', 'All'), extensions: ['*'] }] });
  if (r.canceled) return { ok: false, canceled: true };
  let txt; try { txt = fs.readFileSync(r.filePaths[0], 'utf-8'); } catch (e) { return { ok: false, error: e.message }; }
  const n = (txt.match(/^\s*[0-9a-fA-F]{32}\b/gm) || []).length;
  if (!n || txt.length > 1048576) return { ok: false, error: "ce fichier ne ressemble pas à un keys.txt (une clé de 32 caractères hexadécimaux par ligne)" };
  const dst = t.find((x) => fs.existsSync(x)) || t[0];
  try {
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    if (fs.existsSync(dst)) fs.copyFileSync(dst, dst + '.bak');
    fs.copyFileSync(r.filePaths[0], dst);
    return { ok: true, file: dst, keys: n };
  } catch (e) { return { ok: false, error: e.message }; }
});
ipcMain.handle('saves:pickfiles', async () => {
  const exts = [...require('./saves').SAVE_EXT].map((e) => e.slice(1)).concat('dat');   // .dat : seulement à la main (trop de faux positifs pour la recherche auto)
  const r = await dialog.showOpenDialog(win, { title: L('Fichiers de sauvegarde', 'Save files'), properties: ['openFile', 'multiSelections'], filters: [{ name: L('Sauvegardes', 'Saves'), extensions: exts }, { name: L('Tous', 'All'), extensions: ['*'] }] });
  return r.canceled ? [] : r.filePaths;
});
ipcMain.handle('saves:pickdir', async () => { const r = await dialog.showOpenDialog(win, { title: L('Dossier contenant des sauvegardes', 'Folder with saves'), properties: ['openDirectory'] }); return r.canceled ? '' : r.filePaths[0]; });
ipcMain.handle('wiiusave:list', (_e, { gameId, exe, rom, tid, title }) => {
  let loc = { dir: null, tid: tid || '' };
  try { loc = cemuSaveDir(exe || '', rom, { tid, title }); } catch { /* Cemu absent */ }
  return { copies: getVault().listDir(String(gameId)), dir: loc.dir, tid: loc.tid };
});
ipcMain.handle('wiiusave:snap', (_e, { gameId, exe, rom, tid }) => {
  try { const loc = cemuSaveDir(exe || '', rom, { tid }); if (!loc.dir) return { ok: false, error: 'aucune sauvegarde de ce jeu dans Cemu' }; return { ok: true, ...getVault().snapDir(String(gameId), loc.dir) }; } catch (e) { return { ok: false, error: e.message }; }
});
ipcMain.handle('wiiusave:restore', (_e, { gameId, exe, rom, tid, name }) => {
  if (emucfg.running(exe)) return { ok: false, error: 'Cemu est ouvert : ferme-le avant de restaurer.' };
  try {
    let { dir, tid: id } = cemuSaveDir(exe, rom, { tid });
    if (!dir) { if (!/^[0-9a-f]{16}$/.test(id || '')) return { ok: false, error: "dossier de sauvegarde de Cemu inconnu pour ce jeu : lance-le une fois dans Cemu" };
      const roots = require('./saves').cemuMlcRoots(exe); if (!roots.length) return { ok: false, error: 'dossier mlc01 de Cemu introuvable' };
      dir = path.join(roots[0], 'usr', 'save', id.slice(0, 8), id.slice(8)); }
    getVault().restoreDir(String(gameId), name, dir);
    return { ok: true };
  } catch (e) { return { ok: false, error: e.message }; }
});
// remplace la sauvegarde d'un jeu par un fichier choisi (cartouche) ou un dossier (Cemu) ; l'ancienne est gardée dans le coffre
ipcMain.handle('saves:replace', async (_e, { gameId, rom, emu, tid }) => {
  if (current && String(current.gameId) === String(gameId)) return { ok: false, error: 'le jeu est en cours : quitte-le avant.' };
  if (emu && emu.exe && emucfg.running(emu.exe)) return { ok: false, error: `${emu.name} est ouvert : ferme-le avant.` };
  const wiiu = emu && emu.id === 'cemu';
  const r = await dialog.showOpenDialog(win, wiiu
    ? { title: L('Dossier de sauvegarde Wii U à mettre à la place', 'Wii U save folder to use instead'), properties: ['openDirectory'] }
    : { title: L('Sauvegarde à mettre à la place', 'Save to use instead'), properties: ['openFile'], filters: [{ name: L('Sauvegardes', 'Saves'), extensions: [...require('./saves').SAVE_EXT].map((e) => e.slice(1)).concat('dat', 'bin') }, { name: L('Tous', 'All'), extensions: ['*'] }] });
  if (r.canceled) return { ok: false, canceled: true };
  try {
    if (!wiiu) return getVault().replace({ gameId: String(gameId), rom, emu, file: r.filePaths[0] });
    let { dir, tid: id } = cemuSaveDir(emu.exe, rom, { tid });
    if (!dir) { if (!/^[0-9a-f]{16}$/.test(id || '')) return { ok: false, error: 'dossier de sauvegarde de Cemu inconnu pour ce jeu : lance-le une fois dans Cemu' };
      const roots = require('./saves').cemuMlcRoots(emu.exe); if (!roots.length) return { ok: false, error: 'dossier mlc01 de Cemu introuvable' };
      dir = path.join(roots[0], 'usr', 'save', id.slice(0, 8), id.slice(8)); }
    getVault().replaceDirFrom(String(gameId), r.filePaths[0], dir);
    return { ok: true, to: dir };
  } catch (e) { return { ok: false, error: e.message }; }
});
ipcMain.handle('pokedex:scan', () => require('./pokemon').scan(path.join(app.getPath('userData'), 'saves')));
ipcMain.handle('saves:open', (_e, gameId) => { const d = getVault().dir(String(gameId)); fs.mkdirSync(d, { recursive: true }); return shell.openPath(d); });
// on = interrupteur des Paramètres ; legacyId = ancien ID saisi à la main (repli si DISCORD_APP_ID est vide)
ipcMain.handle('discord:set', (_e, { on, activity, legacyId }) => { discord.set(on ? (DISCORD_APP_ID || String(legacyId || '').replace(/\D/g, '')) : '', activity); return discord.status; });
ipcMain.handle('discord:status', () => discord.status);
ipcMain.handle('embed:openlog', () => shell.openPath(embedLogPath()));
app.on('before-quit', () => { discord.close(); if (helperObj && current && current.embedded) helperObj.send('close'); });

// plein écran du jeu : Emuglob en plein écran, la barre en jeu est masquée côté page, le menu natif de l'émulateur est retiré ;
// à la sortie, tout revient comme avant (Emuglob reste en plein écran s'il l'était déjà)
let immersive = null;   // { wasFs }
// petite bulle « F11 pour quitter » : fenêtre à part, sinon elle serait cachée sous l'émulateur intégré
let fsTip = null;
function showFsTip() {
  if (fsTip && !fsTip.isDestroyed()) fsTip.destroy();
  if (!win || win.isDestroyed()) return;
  const d = screen.getDisplayMatching(win.getBounds()).bounds, w = 380, h = 52;
  const tip = fsTip = new BrowserWindow({ x: Math.round(d.x + (d.width - w) / 2), y: d.y + 28, width: w, height: h, parent: win, frame: false, transparent: true, show: false,
    focusable: false, skipTaskbar: true, resizable: false, movable: false, minimizable: false, maximizable: false, fullscreenable: false, hasShadow: false,
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false } });
  tip.setIgnoreMouseEvents(true);
  tip.setAlwaysOnTop(true, 'pop-up-menu');
  const txt = L('Appuyez sur <b>F11</b> pour quitter le plein écran', 'Press <b>F11</b> to exit full screen');
  const html = `<!doctype html><meta charset="utf-8"><style>html,body{margin:0;height:100%;background:transparent;overflow:hidden}
body{display:grid;place-items:center;font:14px "Segoe UI",system-ui,sans-serif;color:#fff}
div{padding:10px 18px;border-radius:999px;background:rgba(18,16,42,.92);border:1px solid #3a3560;opacity:0;transition:opacity .25s}
body.on div{opacity:1} b{padding:1px 7px;margin:0 2px;border:1px solid #8f7bff;border-radius:6px;font-weight:600}</style>
<div>${txt}</div><script>requestAnimationFrame(()=>document.body.classList.add('on'));setTimeout(()=>document.body.classList.remove('on'),2600)</script>`;
  tip.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html));
  tip.once('ready-to-show', () => { if (!tip.isDestroyed()) tip.showInactive(); });
  setTimeout(() => { if (!tip.isDestroyed()) tip.destroy(); if (fsTip === tip) fsTip = null; }, 3000);
}
// F11 en jeu : vient du crochet clavier du module, ou du raccourci global de secours (émulateurs dont le crochet
// ne voit pas la touche, Dolphin par exemple) ; les deux peuvent arriver pour un même appui, d'où l'anti-rebond
let hotkeyAt = 0;
function gameHotkey() {
  if (Date.now() - hotkeyAt < 400 || !win || win.isDestroyed()) return;
  hotkeyAt = Date.now();
  win.webContents.send('game:hotkey', 'f11');
}
function setImmersive(on) {
  if (!win || win.isDestroyed()) return false;
  if (on) {
    if (!immersive) { immersive = { wasFs: win.isFullScreen() }; setTimeout(showFsTip, 350); }   // après le passage en plein écran
    win.setFullScreen(true);
    if (!globalShortcut.isRegistered('F11')) { try { globalShortcut.register('F11', gameHotkey); } catch { /* touche prise ailleurs */ } }   // sortie toujours possible
  } else if (immersive) {
    try { globalShortcut.unregister('F11'); } catch { /* déjà libérée */ }
    if (fsTip && !fsTip.isDestroyed()) fsTip.destroy();
    if (!immersive.wasFs) win.setFullScreen(false);
    immersive = null;
  }
  if (helperObj && current && current.embedded) helperObj.send(on ? 'menu hide' : 'menu show');
  return on;
}
ipcMain.handle('game:immersive', (_e, on) => setImmersive(!!on));

/* ---------- disposition des écrans DS / 3DS (vertical <-> côte à côte), avec les options de l'émulateur lui-même ----------
   ralib   : RALibretro (melonDS DS, DeSmuME) : option « Screen Layout » du core, via ses réglages (fenêtre ouverte hors de l'écran)
   desmume : DeSmuME : menu Affichage > LCDs Layout (Vertical 40055 / Horizontal 40056)
   azahar  : raccourci « Toggle Screen Layout » d'Azahar (F10 par défaut, lu dans sa config) */
const QT_VK = { Ctrl: 0x11, Shift: 0x10, Alt: 0x12, Space: 0x20, Tab: 0x09, Return: 0x0D, Enter: 0x0D, Backspace: 0x08, Insert: 0x2D, Del: 0x2E, Delete: 0x2E, Home: 0x24, End: 0x23, PgUp: 0x21, PgDown: 0x22, Left: 0x25, Up: 0x26, Right: 0x27, Down: 0x28 };
function azaharLayoutKeys(exe) {
  const files = [path.join(path.dirname(exe), 'user', 'config', 'qt-config.ini'), path.join(process.env.APPDATA || '', 'Azahar', 'config', 'qt-config.ini')];
  let seq = 'F10';
  for (const f of files) {
    try {
      const m = fs.readFileSync(f, 'latin1').match(/^Shortcuts\\Main%20Window\\Toggle%20Screen%20Layout\\KeySeq=(.*)$/m);
      if (m) { seq = m[1].trim(); break; }
    } catch { /* config absente : suivante */ }
  }
  if (!seq) return null;   // raccourci retiré dans Azahar
  const vks = seq.split(',')[0].trim().split('+').map((k) => {
    if (QT_VK[k]) return QT_VK[k];
    const f = /^F(\d{1,2})$/.exec(k); if (f) return 0x6F + +f[1];
    return /^[A-Z0-9]$/i.test(k) ? k.toUpperCase().charCodeAt(0) : 0;
  });
  return vks.length && vks.every(Boolean) ? vks.join('+') : null;
}
let layoutBusy = null;
ipcMain.handle('game:dskey', (_e, vk) => { if (helperObj && helperObj.alive) helperObj.send('lkey ' + (Number.isInteger(vk) && vk > 0 && vk < 256 ? vk : 0)); });
ipcMain.handle('game:layout', async (_e, { kind, exe }) => {
  if (!current || !current.embedded || !helperObj || !helperObj.alive) return { ok: false, error: "l'émulateur n'est pas intégré à Emuglob" };
  let cmd;
  if (kind === 'ralib') cmd = 'layout ralib';
  else if (kind === 'desmume') cmd = 'layout menu 40055,40056';
  else if (kind === 'azahar') { const k = azaharLayoutKeys(String(exe || '')); if (!k) return { ok: false, error: 'aucun raccourci « Toggle Screen Layout » dans Azahar' }; cmd = 'layout key ' + k; }
  else return { ok: false, error: 'émulateur non pris en charge' };
  if (layoutBusy) return layoutBusy;   // appuis rapprochés : un seul changement à la fois
  const h = helperObj;
  layoutBusy = new Promise((resolve) => {
    let t;
    const off = h.on((line) => {
      if (!line.startsWith('layout ')) return;
      off(); clearTimeout(t);
      const r = line.slice(7);
      resolve(r.startsWith('ok') ? { ok: true, state: r.slice(3) } : { ok: false, error: r.replace(/^fail\s*/, '') });
    });
    t = setTimeout(() => { off(); resolve({ ok: false, error: 'délai dépassé' }); }, 8000);
    h.send(cmd);
  }).finally(() => { layoutBusy = null; });
  return layoutBusy;
});
ipcMain.handle('win:fullscreen', (_e, force) => {
  const next = typeof force === 'boolean' ? force : !win.isFullScreen();
  win.setFullScreen(next);
  return next;
});
ipcMain.handle('app:quit', () => app.quit());
// relance : app.quit() (et non app.exit) pour garder le nettoyage de before-quit (Discord, émulateur intégré)
ipcMain.handle('app:relaunch', () => { app.relaunch(); app.quit(); });

/* ---------- RetroAchievements (appels faits ici : la clé ne quitte jamais ce processus) ---------- */
const RA_ALLOWED = new Set(['GetUserSummary', 'GetGameProgression', 'GetUserProfile', 'GetUserRecentAchievements', 'GetGameInfoAndUserProgress', 'GetGameList', 'GetUsersIFollow', 'GetGame', 'GetUserAwards', 'GetUserCompletionProgress', 'GetConsoleIDs', 'GetGameHashes', 'GetGameExtended']);
const mem = new Map();

// ---------- résumé Wikipédia pour la fiche de jeu (français, sinon anglais), gardé sur disque pour le mode hors ligne ----------
const WIKI_UA = { 'User-Agent': 'Emuglob/1.1 (https://github.com/Jowran/emuglob)', 'Api-User-Agent': 'Emuglob/1.1 (https://github.com/Jowran/emuglob)' };
async function wikiJson(url) {
  const res = await net.fetch(url, { headers: WIKI_UA, signal: AbortSignal.timeout(12000) });
  if (!res.ok) throw new Error('HTTP ' + res.status);
  return res.json();
}
async function wikiFind(lang, title, consoleName) {
  const hint = lang === 'fr' ? 'jeu vidéo' : 'video game';
  const q = new URLSearchParams({ action: 'query', list: 'search', format: 'json', srlimit: '5', srsearch: `${title} ${hint} ${consoleName || ''}`.trim() });
  const r = await wikiJson(`https://${lang}.wikipedia.org/w/api.php?${q}`);
  const norm = (x) => String(x).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
  const want = norm(title).split(' ').filter((w) => w.length > 2);
  // premier résultat qui parle de jeu vidéo et reprend les mots du titre
  const hit = (r.query && r.query.search || []).find((x) => {
    const t = norm(x.title), sn = norm(x.snippet);
    return want.filter((w) => t.includes(w)).length >= Math.max(1, Math.ceil(want.length * 0.6)) && /jeu|video game|game/.test(sn + ' ' + t);
  });
  if (!hit) return null;
  const sum = await wikiJson(`https://${lang}.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(hit.title.replace(/ /g, '_'))}`);
  if (!sum || !sum.extract || sum.type === 'disambiguation') return null;
  return { lang, title: sum.title, text: sum.extract, url: sum.content_urls && sum.content_urls.desktop && sum.content_urls.desktop.page };
}
ipcMain.handle('wiki:summary', async (_e, { title, console: consoleName, lang }) => {
  const first = lang === 'en' ? 'en' : 'fr', second = first === 'en' ? 'fr' : 'en';
  if (typeof title !== 'string' || !title.trim()) return { ok: false };
  const file = path.join(raCacheDir(), 'wiki', crypto.createHash('sha1').update(title + '|' + (consoleName || '') + (first === 'en' ? '|en' : '')).digest('hex') + '.json');
  try { const c = JSON.parse(fs.readFileSync(file, 'utf-8')); if (!net.isOnline() || Date.now() - c.t < 30 * 864e5) return { ok: true, ...c.data }; } catch { /* pas en cache */ }
  if (!net.isOnline()) return { ok: false, offline: true };
  try {
    const clean = title.replace(/\s*[([].*?[)\]]/g, '').trim();
    const data = (await wikiFind(first, clean, consoleName)) || (await wikiFind(second, clean, consoleName)) || { none: true };
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify({ t: Date.now(), data }));
    return { ok: true, ...data };
  } catch (e) { return { ok: false, error: e.message }; }
});
ipcMain.handle('ra:gamepage', (_e, id) => { const n = Number(id); if (Number.isInteger(n) && n > 0) shell.openExternal('https://retroachievements.org/game/' + n); });
// noms des subsets RetroAchievements d'après les patchs rangés à côté de la ROM (« Jeu [Subset - Nom].xdelta », dossiers compris)
ipcMain.handle('subset:patches', async (_e, dir) => {
  const out = [];
  const walk = async (d, depth) => {
    let ents = [];
    try { ents = await fs.promises.readdir(d, { withFileTypes: true }); } catch { return; }
    for (const e of ents) {
      if (e.isDirectory() && depth < 2) await walk(path.join(d, e.name), depth + 1);
      else if (e.isFile() && /\.(xdelta|vcdiff|bps|ips|ups|ppf)$/i.test(e.name)) {
        const m = /\[\s*subset\s*-\s*([^\]]+?)\s*\]/i.exec(e.name);
        if (m) out.push(m[1]);
      }
    }
  };
  if (typeof dir === 'string' && dir) await walk(dir, 0);
  return [...new Set(out)];
});
// patchs .xdelta des subsets : liste (nom + fichier) puis création d'une ISO patchée à côté de l'originale, jamais modifiée
const PATCH_RX = /\.(xdelta|vcdiff|bps|ips)$/i;
// CRC32 (BPS)
const CRC_T = (() => { const t = new Int32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c; } return t; })();
const crc32 = (b) => { let c = -1; for (let i = 0; i < b.length; i++) c = CRC_T[(c ^ b[i]) & 0xff] ^ (c >>> 8); return (c ^ -1) >>> 0; };
// patchs de cartouche (ROM chargée en mémoire, 512 Mo max) : IPS et BPS ; la BPS vérifie la CRC de la ROM de base et du résultat
function applyIps(src, p) {
  if (p.toString('latin1', 0, 5) !== 'PATCH') throw new Error('Fichier IPS invalide.');
  let out = Buffer.from(src), i = 5;
  const grow = (n) => { if (n > out.length) { const b = Buffer.alloc(n); out.copy(b); out = b; } };
  while (i + 3 <= p.length) {
    if (p.toString('latin1', i, i + 3) === 'EOF') { i += 3; if (i + 3 <= p.length) { const t = p.readUIntBE(i, 3); out = out.subarray(0, t); } return out; }
    const off = p.readUIntBE(i, 3), len = p.readUInt16BE(i + 3); i += 5;
    if (len) { grow(off + len); p.copy(out, off, i, i + len); i += len; }
    else { const n = p.readUInt16BE(i), v = p[i + 2]; i += 3; grow(off + n); out.fill(v, off, off + n); }
  }
  throw new Error('Fichier IPS tronqué.');
}
function applyBps(src, p) {
  if (p.toString('latin1', 0, 4) !== 'BPS1') throw new Error('Fichier BPS invalide.');
  let i = 4;
  const bad = () => { throw new Error('Fichier BPS abîmé.'); };   // patch tronqué / corrompu : erreur au lieu de figer Emuglob
  const num = () => { let d = 0, s = 1; for (;;) { if (i >= p.length || s > 2 ** 48) bad(); const x = p[i++]; d += (x & 0x7f) * s; if (x & 0x80) break; s *= 128; d += s; } return d; };
  if (p.length < 19) bad();
  const srcSize = num(), tgtSize = num(), meta = num(); i += meta;
  if (tgtSize > 1024 * 1048576) bad();
  const end = p.length - 12, srcCrc = p.readUInt32LE(end), tgtCrc = p.readUInt32LE(end + 4);
  if (src.length !== srcSize || crc32(src) !== srcCrc) throw new Error('BADBASE');
  const out = Buffer.alloc(tgtSize);
  let o = 0, sRel = 0, tRel = 0;
  while (i < end) {
    const d = num(), cmd = d & 3, len = Math.floor(d / 4) + 1;
    if (o + len > tgtSize) bad();
    if (cmd === 0) { src.copy(out, o, o, o + len); o += len; }
    else if (cmd === 1) { p.copy(out, o, i, i + len); i += len; o += len; }
    else { const x = num(), off = (x & 1 ? -1 : 1) * Math.floor(x / 2);
      if (cmd === 2) { sRel += off; src.copy(out, o, sRel, sRel + len); sRel += len; o += len; }
      else { tRel += off; if (tRel < 0 || tRel >= o) bad(); for (let k = 0; k < len; k++) out[o++] = out[tRel++]; } }
  }
  if (crc32(out) !== tgtCrc) throw new Error('Résultat incorrect (CRC).');
  return out;
}
ipcMain.handle('subset:patchFiles', async (_e, dir) => {
  const out = [];
  const walk = async (d, depth) => {
    let ents = [];
    try { ents = await fs.promises.readdir(d, { withFileTypes: true }); } catch { return; }
    for (const e of ents) {
      if (e.isDirectory() && depth < 2) await walk(path.join(d, e.name), depth + 1);
      else if (e.isFile() && PATCH_RX.test(e.name)) {
        const m = /\[\s*subset\s*-\s*([^\]]+?)\s*\]/i.exec(e.name), f = path.join(d, e.name);
        if (m && !out.some((o) => o.file === f)) out.push({ name: m[1], file: f });
      }
    }
  };
  if (typeof dir === 'string' && dir) {
    await walk(dir, 0);
    const up = path.dirname(dir);   // ROM rangée dans son propre dossier : le patch peut être dans le dossier de la console (ex. NDS\Jeu [Subset - X].xdelta)
    if (up && up !== dir) await walk(up, 99);
  }
  return out;
});
function bundledXdelta() {
  if (process.env.EMUGLOB_XDELTA) return process.env.EMUGLOB_XDELTA;
  if (process.platform !== 'win32') return null;
  try {
    const src = path.join(__dirname, 'tools', 'xdelta3.exe'), out = path.join(app.getPath('userData'), 'tools', 'xdelta3.exe');
    const buf = fs.readFileSync(src);
    if (!fs.existsSync(out) || fs.statSync(out).size !== buf.length) { fs.mkdirSync(path.dirname(out), { recursive: true }); fs.writeFileSync(out, buf); }
    return out;
  } catch { return null; }
}
let patching = null;
ipcMain.handle('subset:apply', async (_e, { src, patch, name }) => {
  if (patching) return { ok: false, error: 'Un patch est déjà en cours.' };
  if (typeof src !== 'string' || typeof patch !== 'string' || !PATCH_RX.test(patch)) return { ok: false, error: 'Patch invalide.' };
  if (/\.(zip|7z|rar)$/i.test(src)) return { ok: false, error: 'ROM compressée (.zip/.7z) : décompresse-la pour appliquer le patch.' };
  const ext = path.extname(src), safe = String(name || 'Subset').replace(/[<>:"/\\|?*\x00-\x1f]/g, '').trim() || 'Subset';
  const out = path.join(path.dirname(src), path.basename(src, ext) + ` [Subset - ${safe}]` + ext), part = out + '.part';
  if (path.resolve(out) === path.resolve(src)) return { ok: false, error: 'Nom de sortie identique à la ROM.' };
  if (fs.existsSync(out)) return { ok: true, out, existed: true };
  let size = 0;
  try { size = (await fs.promises.stat(src)).size; } catch { return { ok: false, error: 'ROM de base introuvable : ' + src }; }
  const send = (p) => { if (win && !win.isDestroyed()) win.webContents.send('subset:progress', p); };
  if (/\.(ips|bps)$/i.test(patch)) {
    if (size > 512 * 1048576) return { ok: false, error: 'ROM trop grosse pour un patch IPS/BPS.' };
    try {
      const [s, p] = await Promise.all([fs.promises.readFile(src), fs.promises.readFile(patch)]);
      const outBuf = /\.bps$/i.test(patch) ? applyBps(s, p) : applyIps(s, p);
      await fs.promises.writeFile(part, outBuf); await fs.promises.rename(part, out);
      return { ok: true, out };
    } catch (e) {
      fs.rm(part, { force: true }, () => {});
      return { ok: false, error: e.message === 'BADBASE' ? 'Ce patch ne correspond pas à ta ROM de base (mauvaise version/région ou ROM déjà modifiée).' : e.message };
    }
  }
  const xd = bundledXdelta();
  if (!xd) return { ok: false, error: 'xdelta3 introuvable.' };
  return new Promise((resolve) => {
    // -d décode, -s source (lue seulement) ; les sommes adler32 du patch font échouer xdelta si la ROM de base n'est pas la bonne
    const c = spawn(xd, ['-d', '-f', '-s', src, patch, part], { windowsHide: true });
    patching = c;
    let err = '';
    c.stderr.on('data', (d) => { err += d; });
    const t = setInterval(() => { fs.stat(part, (e2, st) => { if (!e2 && size) send({ pct: Math.min(99, Math.floor((100 * st.size) / size)) }); }); }, 500);
    const done = (r) => { clearInterval(t); patching = null; if (!r.ok) fs.rm(part, { force: true }, () => {}); resolve(r); };
    c.on('error', (e) => done({ ok: false, error: e.message }));
    c.on('close', (code) => {
      if (code !== 0) {
        const bad = /checksum|adler|source file too short|invalid|source/i.test(err);
        return done({ ok: false, error: bad ? "Ce patch ne correspond pas à ta ROM de base (mauvaise version/région ou ROM déjà modifiée)." : 'xdelta3 a échoué : ' + (err.trim().split('\n').pop() || 'code ' + code) });
      }
      fs.rename(part, out, (e3) => (e3 ? done({ ok: false, error: e3.message }) : done({ ok: true, out })));
    });
  });
});
ipcMain.handle('wiki:open', (_e, url) => { if (typeof url === 'string' && /^https:\/\/[a-z]{2}\.wikipedia\.org\/wiki\//.test(url)) shell.openExternal(url); });
ipcMain.handle('ra:call', (_e, a) => raCall(a));
async function raCall({ endpoint, params = {}, ttl = 60 }) {
  if (!RA_ALLOWED.has(endpoint)) return { ok: false, error: 'Endpoint non autorisé' };
  const ra = readCfg().ra || {};
  if (!ra.user || !ra.key) return { ok: false, error: 'RetroAchievements non configuré' };

  const q = new URLSearchParams();
  q.set('y', ra.key);
  if (endpoint !== 'GetGameList') q.set('u', ra.user);
  for (const [k, v] of Object.entries(params)) q.set(k, String(v));

  const id = [endpoint, ra.user, ...[...q].filter(([k]) => k !== 'y').map(([k, v]) => k + '=' + v)].join('|');
  const hit = mem.get(id);
  if (hit && Date.now() - hit.t < ttl * 1000) return { ok: true, data: hit.data };

  const diskFile = endpoint === 'GetGameList' ? path.join(raCacheDir(), `list-${params.i}-${params.h ? 'h' : 'n'}.json`) : null;
  // mode hors ligne : chaque réponse est gardée sur disque ; sans réseau, on renvoie la dernière connue (sans erreur)
  const staleFile = diskFile || path.join(raCacheDir(), 'api', crypto.createHash('sha1').update(id).digest('hex') + '.json');
  const stale = () => {
    try { const data = JSON.parse(fs.readFileSync(staleFile, 'utf-8')); mem.set(id, { t: Date.now(), data }); return { ok: true, data, stale: true }; } catch { return null; }
  };
  if (!net.isOnline()) { const st = stale(); if (st) return st; }
  if (diskFile && ttl > 0) {
    try {
      const st = fs.statSync(diskFile);
      if (Date.now() - st.mtimeMs < ttl * 1000) {
        const data = JSON.parse(fs.readFileSync(diskFile, 'utf-8'));
        mem.set(id, { t: Date.now(), data });
        return { ok: true, data };
      }
    } catch { /* pas de cache disque */ }
  }

  try {
    const res = await fetch(`https://retroachievements.org/API/API_${endpoint}.php?${q}`, {
      signal: AbortSignal.timeout(25000),
      headers: { 'User-Agent': 'Emuglob-Launcher/1.0' },
    });
    if (res.status === 401 || res.status === 403) return { ok: false, error: 'Pseudo ou clé API refusés' };
    if (!res.ok) return stale() || { ok: false, error: 'HTTP ' + res.status };
    const data = await res.json();
    mem.set(id, { t: Date.now(), data });
    try {
      fs.mkdirSync(path.dirname(staleFile), { recursive: true });
      fs.writeFileSync(staleFile, JSON.stringify(data));
    } catch { /* cache facultatif */ }
    return { ok: true, data };
  } catch (err) {
    return stale() || { ok: false, error: err.name === 'TimeoutError' ? 'Délai dépassé' : err.message };
  }
}

// catalogue complet RetroAchievements ([id, titre, console, icône, succès, points]) (tous les jeux avec succès, toutes consoles) pour la barre de recherche.
// Construit une fois depuis GetGameList (sans les hash, plus léger) puis gardé 7 jours dans ra-cache/catalog.json.
let catalogJob = null;
ipcMain.handle('ra:catalog', (_e, force) => {
  const file = path.join(raCacheDir(), 'catalog-v2.json');
  let old = null;
  try { old = JSON.parse(fs.readFileSync(file, 'utf-8')); } catch { /* pas encore construit */ }
  if (old && !force && (!net.isOnline() || Date.now() - old.t < 7 * 864e5)) return { ok: true, games: old.games };
  if (!net.isOnline()) return old ? { ok: true, games: old.games } : { ok: false, error: 'hors ligne' };
  if (catalogJob) return catalogJob;
  catalogJob = (async () => {
    const cons = await raCall({ endpoint: 'GetConsoleIDs', params: { a: 1, g: 1 }, ttl: 604800 });
    if (!cons.ok || !Array.isArray(cons.data)) return old ? { ok: true, games: old.games } : { ok: false, error: cons.error || 'consoles' };
    const list = cons.data.filter((c) => c.ID && c.Active !== false && c.IsGameSystem !== false);
    const games = [];
    let i = 0, fails = 0;
    const worker = async () => {
      while (i < list.length) {
        const c = list[i++];
        // liste avec hash déjà en cache (reconnaissance de la bibliothèque) ? on la réutilise
        let rows = null;
        try { rows = JSON.parse(fs.readFileSync(path.join(raCacheDir(), `list-${c.ID}-h.json`), 'utf-8')); } catch { /* absente */ }
        if (!Array.isArray(rows)) {
          const r = await raCall({ endpoint: 'GetGameList', params: { i: c.ID, f: 1 }, ttl: 604800 });
          rows = r.ok && Array.isArray(r.data) ? r.data : null;
        }
        if (!rows) { fails++; continue; }
        for (const x of rows) {
          const title = x.Title || x.title;
          if (title) games.push([x.ID || x.id, title, c.Name, x.ImageIcon || x.imageIcon || '', x.NumAchievements || 0, x.Points || 0]);
        }
      }
    };
    await Promise.all([worker(), worker(), worker()]);
    if (!games.length) return old ? { ok: true, games: old.games } : { ok: false, error: 'catalogue vide' };
    if (!fails) try {
      fs.mkdirSync(raCacheDir(), { recursive: true });
      fs.writeFileSync(file, JSON.stringify({ t: Date.now(), games }));
    } catch { /* cache facultatif */ }
    return { ok: true, games };
  })().finally(() => { catalogJob = null; });
  return catalogJob;
});

/* ---------- reconnaissance des jeux et jaquettes ---------- */
ipcMain.handle('game:hash', (_e, { file, system }) => {
  try { return romHash(file, system); } catch { return ''; }
});

// liste des jaquettes disponibles dans le dépôt libretro-thumbnails d'une console (cache 30 jours)
ipcMain.handle('thumbs:list', async (_e, folder) => {
  const repo = String(folder).replace(/ /g, '_');
  const file = path.join(raCacheDir(), `thumbs-${repo}.json`);
  try {
    const st = fs.statSync(file);
    if (Date.now() - st.mtimeMs < 30 * 86400 * 1000) return JSON.parse(fs.readFileSync(file, 'utf-8'));
  } catch { /* pas de cache */ }
  try {
    const res = await fetch(`https://api.github.com/repos/libretro-thumbnails/${encodeURIComponent(repo)}/git/trees/master?recursive=1`, {
      signal: AbortSignal.timeout(40000),
      headers: { 'User-Agent': 'Emuglob-Launcher/1.0', Accept: 'application/vnd.github+json' },
    });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const d = await res.json();
    const names = (d.tree || []).filter((x) => x.path.startsWith('Named_Boxarts/') && x.path.endsWith('.png')).map((x) => x.path.slice(14, -4));
    if (!names.length) return null;
    fs.mkdirSync(raCacheDir(), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(names));
    return names;
  } catch {
    try { return JSON.parse(fs.readFileSync(file, 'utf-8')); } catch { return null; }   // hors ligne : ancienne liste
  }
});

// rogne les bords transparents d'une jaquette (rendus de boîte avec marges) pour qu'elle remplisse sa place dans la roue
function trimCover(buf) {
  try {
    const img = nativeImage.createFromBuffer(buf);
    const { width: w, height: h } = img.getSize();
    if (!w || !h) return buf;
    const px = img.toBitmap();   // BGRA
    if (px.length < w * h * 4) return buf;
    let x0 = w, y0 = h, x1 = -1, y1 = -1;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      if (px[(y * w + x) * 4 + 3] > 24) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    }
    if (x1 < 0) return buf;
    const cw = x1 - x0 + 1, ch = y1 - y0 + 1;
    if (cw >= w - 2 && ch >= h - 2) return buf;            // rien à rogner
    if (cw < w * 0.3 || ch < h * 0.3) return buf;          // image presque vide : on n'y touche pas
    return img.crop({ x: x0, y: y0, width: cw, height: ch }).toPNG();
  } catch { return buf; }
}
// télécharge une jaquette dans le dossier de l'app (hôtes autorisés uniquement)
ipcMain.handle('cover:download', async (_e, { url, id }) => {
  if (!/^https:\/\/(raw\.githubusercontent\.com\/(libretro-thumbnails|xlenore)\/|media\.retroachievements\.org\/|art\.gametdb\.com\/)/.test(url)) return '';
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(25000), headers: { 'User-Agent': 'Emuglob-Launcher/1.0' } });
    if (!res.ok || !(res.headers.get('content-type') || '').startsWith('image/')) return '';
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length > 8 * 1024 * 1024) return '';
    fs.mkdirSync(coverDir(), { recursive: true });
    const dest = path.join(coverDir(), `${String(id).replace(/[^a-z0-9]/gi, '')}-auto.png`);
    fs.writeFileSync(dest, trimCover(buf));
    return dest;
  } catch {
    return '';
  }
});

// identifie une image disque (Wii, GameCube, PS1, PS2, PSP) ou une ROM DS : plateforme + numéro de série
ipcMain.handle('game:identify', (_e, file) => {
  try { return identify(file); } catch { return { platform: 'unknown', id: '' }; }
});

// cores libretro réellement présents dans le dossier Cores de RALibretro (à côté de son exe)
ipcMain.handle('cores:installed', (_e, exe) => {
  try {
    const dir = path.join(path.dirname(exe), 'Cores');
    // un .dll vide ou tronqué (téléchargement raté) ne compte pas : RALibretro ne pourrait pas le charger
    return fs.readdirSync(dir).filter((f) => /_libretro\.(dll|so|dylib)$/i.test(f) && fs.statSync(path.join(dir, f)).size >= 1024).map((f) => f.replace(/\.(dll|so|dylib)$/i, ''));
  } catch {
    return [];
  }
});

// cores RALibretro : téléchargés depuis le buildbot officiel libretro (Windows 64 bits), comme le fait RALibretro lui-même
const CORE_URL = process.env.EMUGLOB_CORE_URL || 'https://buildbot.libretro.com/nightly/windows/x86_64/latest/';
// le chemin enregistré doit être celui de RALibretro.exe : sinon on écrirait dans le dossier d'un autre émulateur (ex. Azahar dans Program Files)
const notRalib = (exe) => (exe && !/ralibretro/i.test(path.basename(exe)) ? `le chemin de RALibretro pointe vers ${path.basename(exe)}, pas vers RALibretro.exe : corrige-le dans Paramètres, Émulateurs` : '');
const denied = (e, dir) => (/^(EPERM|EACCES|EROFS)$/.test(e.code) ? `Windows refuse d'écrire dans ${dir}. Installe RALibretro dans un dossier à toi (Paramètres, Installation, RALibretro), pas dans Program Files.` : '');
ipcMain.handle('cores:list', (_e, exe) => {   // { nom: { size, mtime } } des cores présents
  const out = {};
  try {
    const dir = path.join(path.dirname(exe), 'Cores');
    for (const f of fs.readdirSync(dir)) { const m = /^(.+_libretro)\.(dll|so|dylib)$/i.exec(f); if (!m) continue; const s = fs.statSync(path.join(dir, f)); out[m[1]] = { size: s.size, mtime: s.mtimeMs }; }
  } catch { /* pas de dossier Cores */ }
  return out;
});
ipcMain.handle('cores:delete', (_e, { exe, core }) => {
  if (!/^[a-z0-9_+-]+_libretro$/i.test(String(core || ''))) return { ok: false, error: 'nom de core invalide' };
  if (notRalib(exe)) return { ok: false, error: notRalib(exe) };
  if (emucfg.running(exe)) return { ok: false, error: 'RALibretro est ouvert : ferme-le avant.' };
  const dir = path.join(path.dirname(exe), 'Cores');
  try { fs.unlinkSync(path.join(dir, core + '.dll')); return { ok: true }; } catch (e) { return { ok: false, error: denied(e, dir) || e.message }; }
});
ipcMain.handle('cores:download', async (_e, { exe, core }) => {
  if (!/^[a-z0-9_+-]+_libretro$/i.test(String(core || ''))) return { ok: false, error: 'nom de core invalide' };
  if (!exe || !fs.existsSync(exe)) return { ok: false, error: 'RALibretro introuvable', stop: true };
  if (notRalib(exe)) return { ok: false, error: notRalib(exe), stop: true };
  const dir = path.join(path.dirname(exe), 'Cores');
  // dossier non inscriptible (Program Files…) : on le sait avant de télécharger, et on n'essaie pas les autres cores
  try { fs.mkdirSync(dir, { recursive: true }); const t = path.join(dir, '.emuglob-test'); fs.writeFileSync(t, ''); fs.unlinkSync(t); } catch (e) {
    embedLog(`core ${core} : ${e.message}`);
    return { ok: false, error: denied(e, dir) || e.message, stop: true };
  }
  if (emucfg.running(exe) && fs.existsSync(path.join(path.dirname(exe), 'Cores', core + '.dll'))) return { ok: false, error: 'RALibretro est ouvert : ferme-le pour mettre à jour ce core.' };
  const work = path.join(app.getPath('userData'), 'update', 'core-' + core);
  const send = (p) => { if (win && !win.isDestroyed()) win.webContents.send('inst:progress', { id: 'core', core, ...p }); };
  try {
    fs.rmSync(work, { recursive: true, force: true });
    fs.mkdirSync(path.join(work, 'x'), { recursive: true });
    const r = await fetch(CORE_URL + core + '.dll.zip', { headers: { 'User-Agent': 'Emuglob' }, signal: AbortSignal.timeout(300000) });
    if (r.status === 404) throw new Error("absent du buildbot libretro");
    if (!r.ok) throw new Error('téléchargement refusé (' + r.status + ')');
    const total = +r.headers.get('content-length') || 0, chunks = []; let got = 0;
    for await (const c of r.body) { chunks.push(c); got += c.length; send({ step: 'download', got, total }); }
    const buf = Buffer.concat(chunks);
    if (buf.slice(0, 2).toString() !== 'PK') throw new Error("le fichier téléchargé n'est pas un zip");
    const file = path.join(work, core + '.dll.zip');
    fs.writeFileSync(file, buf);
    send({ step: 'extract' });
    await extract(file, path.join(work, 'x'));
    const dll = findFile(path.join(work, 'x'), [core.toLowerCase() + '.dll'], 2);
    if (!dll || fs.statSync(dll).size < 1024) throw new Error(`${core}.dll introuvable dans l'archive`);
    fs.copyFileSync(dll, path.join(dir, core + '.dll'));
    fs.rmSync(work, { recursive: true, force: true });
    embedLog(`core ${core} installé dans ${dir}`);
    return { ok: true };
  } catch (e) {
    embedLog(`core ${core} : ${e.message}`);
    try { fs.rmSync(work, { recursive: true, force: true }); } catch { /* ignoré */ }
    return { ok: false, error: denied(e, dir) || e.message, stop: !!denied(e, dir) };
  }
});

ipcMain.handle('game:status', () => ({ playing: !!current, awake: !!(current && powerSaveBlocker.isStarted(current.psb)) }));

/* ---------- informations, démarrage avec Windows, mise à jour depuis un fichier ---------- */
const buildInfo = () => { try { return readJson(path.join(__dirname, 'build-info.json')); } catch { return {}; } };
const updTarget = () => process.env.EMUGLOB_UPDATE_TARGET || path.join(process.resourcesPath, 'app.asar');
const canUpdate = () => app.isPackaged || !!process.env.EMUGLOB_UPDATE_TARGET;
ipcMain.handle('app:info', () => ({
  built: buildInfo().built || '', version: app.getVersion(), packaged: canUpdate(),
  hasBackup: canUpdate() && fs.existsSync(updTarget() + '.bak'),
  autostart: app.getLoginItemSettings().openAtLogin,
}));
ipcMain.handle('app:autostart', (_e, on) => { app.setLoginItemSettings({ openAtLogin: !!on, path: process.execPath }); return app.getLoginItemSettings().openAtLogin; });

// vérifie qu'un fichier est bien un app.asar d'Emuglob (en-tête asar + fichiers indispensables)
function asarFiles(file) {
  const fd = fs.openSync(file, 'r');
  try {
    const head = Buffer.alloc(16);
    fs.readSync(fd, head, 0, 16, 0);
    if (head.readUInt32LE(0) !== 4) throw new Error("ce n'est pas un fichier asar");
    const len = head.readUInt32LE(12);
    if (len < 2 || len > 50 * 1024 * 1024) throw new Error('en-tête asar invalide');
    const json = Buffer.alloc(len);
    fs.readSync(fd, json, 0, len, 16);
    return JSON.parse(json.toString('utf8')).files || {};
  } finally { fs.closeSync(fd); }
}
function launchUpdater(src) {
  const script = path.join(app.getPath('userData'), 'apply-update.js');
  fs.writeFileSync(script, fs.readFileSync(path.join(__dirname, 'tools', 'apply-update.js')));   // copié hors de l'asar : celui-ci sera remplacé pendant l'exécution
  spawn(process.execPath, [script, String(process.pid), src, updTarget(), process.env.EMUGLOB_UPDATE_EXE || process.execPath], {
    detached: true, stdio: 'ignore', windowsHide: true, env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
  }).unref();
  setTimeout(() => app.quit(), 300);
}
ipcMain.handle('update:pick', async () => {
  if (!canUpdate()) return { ok: false, error: "disponible seulement dans l'application installée (pas en mode développement)" };
  const r = await dialog.showOpenDialog(win, { title: L('Choisir le nouvel app.asar', 'Choose the new app.asar'), properties: ['openFile'], filters: [{ name: 'app.asar', extensions: ['asar'] }] });
  if (r.canceled) return { ok: false, canceled: true };
  try {
    const files = asarFiles(r.filePaths[0]);
    for (const need of ['main.js', 'index.html', 'preload.js', 'package.json']) if (!files[need]) throw new Error(`il manque ${need} : ce n'est pas un app.asar d'Emuglob`);
    return { ok: true, path: r.filePaths[0], size: fs.statSync(r.filePaths[0]).size };
  } catch (e) { return { ok: false, error: e.message }; }
});
ipcMain.handle('update:apply', (_e, src) => {
  if (!canUpdate()) return { ok: false, error: "disponible seulement dans l'application installée" };
  try { asarFiles(src); launchUpdater(src); return { ok: true }; } catch (e) { return { ok: false, error: e.message }; }
});
/* ---------- recherche de mises à jour en ligne (Releases GitHub) ---------- */
// Repo PUBLIC qui porte les Releases (ce repo) (aucun token : l'API ne voit pas les Releases d'un repo privé).
// Chaque Release doit avoir un tag « vX.Y.Z » supérieur à la version de package.json et, pour une mise à jour automatique, un fichier « app.asar » attaché.
const UPDATE_REPO = process.env.EMUGLOB_UPDATE_REPO || 'Jowran/emuglob';
const verParts = (v) => String(v || '').replace(/^v/i, '').split(/[.-]/).slice(0, 3).map((n) => parseInt(n, 10) || 0);
const newerThan = (a, b) => { const x = verParts(a), y = verParts(b); for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i]; return false; };
async function ghFetch(url, accept) {
  const r = await fetch(url, { headers: { 'User-Agent': 'Emuglob-updater', Accept: accept || 'application/vnd.github+json' }, signal: AbortSignal.timeout(20000) });
  if (r.status === 404) throw new Error('aucune version publiée (ou repo introuvable/privé)');
  if (r.status === 403 || r.status === 429) throw new Error('GitHub limite les requêtes, réessaie plus tard');
  if (!r.ok) throw new Error('GitHub a répondu ' + r.status);
  return r;
}
let lastRelease = null;
ipcMain.handle('update:check', async () => {
  try {
    const rel = await (await ghFetch(`https://api.github.com/repos/${UPDATE_REPO}/releases/latest`)).json();
    const asar = (rel.assets || []).find((a) => a.name === 'app.asar');
    lastRelease = rel;
    return {
      ok: true, current: app.getVersion(), latest: String(rel.tag_name || '').replace(/^v/i, ''),
      available: newerThan(rel.tag_name, app.getVersion()), name: rel.name || rel.tag_name, notes: rel.body || '',
      url: rel.html_url, auto: !!asar && canUpdate(), size: asar ? asar.size : 0,
    };
  } catch (e) { return { ok: false, error: e.message }; }
});
async function installRelease(rel) {
  if (!canUpdate()) return { ok: false, error: "disponible seulement dans l'application installée" };
  const asset = rel && (rel.assets || []).find((a) => a.name === 'app.asar');
  if (!asset) return { ok: false, error: "cette version n'a pas de fichier app.asar : télécharge-la à la main" };
  try {
    const ofs = require('original-fs');   // écriture d'un fichier .asar sans la « magie asar » d'Electron
    const dir = path.join(app.getPath('userData'), 'update');
    ofs.mkdirSync(dir, { recursive: true });
    const buf = Buffer.from(await (await ghFetch(asset.browser_download_url, 'application/octet-stream')).arrayBuffer());
    if (asset.size && buf.length !== asset.size) throw new Error('téléchargement incomplet');
    const want = /^sha256:([0-9a-f]{64})$/i.exec(asset.digest || '');
    if (want && crypto.createHash('sha256').update(buf).digest('hex') !== want[1].toLowerCase()) throw new Error('fichier corrompu (empreinte SHA-256 différente)');
    const file = path.join(dir, `app-${String(rel.tag_name).replace(/[^\w.-]/g, '')}.bin`);
    ofs.writeFileSync(file, buf);
    const files = asarFiles(file);
    for (const need of ['main.js', 'index.html', 'preload.js', 'package.json']) if (!files[need]) throw new Error(`il manque ${need} : ce n'est pas un app.asar d'Emuglob`);
    launchUpdater(file);
    return { ok: true };
  } catch (e) { return { ok: false, error: e.message }; }
}
ipcMain.handle('update:download', () => installRelease(lastRelease));
// toutes les versions publiées (pour en choisir une, même plus ancienne)
let allReleases = [];
ipcMain.handle('update:list', async () => {
  try {
    const list = await (await ghFetch(`https://api.github.com/repos/${UPDATE_REPO}/releases?per_page=50`)).json();
    allReleases = (Array.isArray(list) ? list : []).filter((r) => !r.draft);
    const cur = app.getVersion();
    return {
      ok: true, current: cur, packaged: canUpdate(),
      list: allReleases.map((r) => {
        const asar = (r.assets || []).find((a) => a.name === 'app.asar');
        const v = String(r.tag_name || '').replace(/^v/i, '');
        return { tag: r.tag_name, version: v, date: r.published_at || '', pre: !!r.prerelease, notes: r.body || '', hasAsar: !!asar, size: asar ? asar.size : 0,
          current: !newerThan(v, cur) && !newerThan(cur, v) };
      }),
    };
  } catch (e) { return { ok: false, error: e.message }; }
});
ipcMain.handle('update:installTag', (_e, tag) => {
  const rel = allReleases.find((r) => r.tag_name === tag);
  return rel ? installRelease(rel) : { ok: false, error: 'version introuvable, actualise la liste' };
});
ipcMain.handle('update:page', () => { if (lastRelease && /^https:\/\/github\.com\//.test(lastRelease.html_url)) shell.openExternal(lastRelease.html_url); });
ipcMain.handle('update:rollback', () => {
  const bak = updTarget() + '.bak';
  if (!canUpdate() || !fs.existsSync(bak)) return { ok: false, error: 'aucune version précédente' };
  try { launchUpdater(bak); return { ok: true }; } catch (e) { return { ok: false, error: e.message }; }
});
