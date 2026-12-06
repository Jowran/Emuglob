// Identification des images disque : GameCube / Wii (en-tête), PS1 / PS2 / PSP (ISO 9660 + SYSTEM.CNF), DS (en-tête).
// Retourne { platform: 'wii'|'gc'|'ps2'|'ps1'|'psp'|'nds'|'unknown', id: 'identifiant ou numéro de série' }
const fs = require('fs');
const path = require('path');

const readAt = (fd, pos, len) => {
  const b = Buffer.alloc(len);
  const n = fs.readSync(fd, b, 0, len, pos);
  return b.subarray(0, n);
};
const isWii = (b, o) => b.length >= o + 0x20 && b.readUInt32BE(o + 0x18) === 0x5d1c9ea3;
const isGc = (b, o) => b.length >= o + 0x20 && b.readUInt32BE(o + 0x1c) === 0xc2339f3d;
const gameId = (b, o) => b.toString('latin1', o, o + 6).replace(/[^A-Za-z0-9]/g, '');

// disposition des secteurs : [taille du secteur, début des données]
const LAYOUTS = [[2048, 0], [2352, 16], [2352, 24], [2336, 8]];

function readExtent(fd, lay, lba, size) {
  const out = [];
  for (let got = 0, s = lba; got < size && got < 65536; got += 2048, s++) out.push(readAt(fd, s * lay[0] + lay[1], 2048));
  return Buffer.concat(out).subarray(0, size);
}

function findEntry(dir, name) {
  let off = 0;
  while (off + 33 < dir.length) {
    const len = dir[off];
    if (!len) { off = (Math.floor(off / 2048) + 1) * 2048; continue; }
    const nl = dir[off + 32];
    const nm = dir.toString('latin1', off + 33, off + 33 + nl).toUpperCase().split(';')[0];
    if (nm === name) return { lba: dir.readUInt32LE(off + 2), size: dir.readUInt32LE(off + 10), isDir: !!(dir[off + 25] & 2) };
    off += len;
  }
  return null;
}

function identifyIso(fd) {
  const lay = LAYOUTS.find(([ss, dof]) => readAt(fd, 16 * ss + dof + 1, 5).toString('latin1') === 'CD001');
  if (!lay) return null;
  const pvd = readExtent(fd, lay, 16, 2048);
  const root = { lba: pvd.readUInt32LE(156 + 2), size: pvd.readUInt32LE(156 + 10) };
  const dir = readExtent(fd, lay, root.lba, root.size);
  if (findEntry(dir, 'PSP_GAME')) return { platform: 'psp', id: '' };
  if (findEntry(dir, 'IPL.TXT')) return { platform: 'neocd', id: '' };
  const cnf = findEntry(dir, 'SYSTEM.CNF');
  if (!cnf) return { platform: 'unknown', id: '' };
  const txt = readExtent(fd, lay, cnf.lba, Math.min(cnf.size, 2048)).toString('latin1');
  const m2 = /BOOT2\s*=\s*cdrom0:\\?(?:.*\\)?([A-Z]{4})[_-](\d{3})\.?(\d{2})/i.exec(txt);
  if (m2) return { platform: 'ps2', id: `${m2[1]}-${m2[2]}${m2[3]}`.toUpperCase() };
  const m1 = /BOOT\s*=\s*cdrom:\\?(?:.*\\)?([A-Z]{4})[_-](\d{3})\.?(\d{2})/i.exec(txt);
  if (m1) return { platform: 'ps1', id: `${m1[1]}-${m1[2]}${m1[3]}`.toUpperCase() };
  return { platform: 'unknown', id: '' };
}

// signatures en tête de la piste de données (secteur brut 2352 : données à +16 en mode 1, +24 en mode 2)
const SIGS = [['SEGADISCSYSTEM', 'segacd'], ['SEGA SEGASATURN', 'saturn'], ['SEGA SEGAKATANA', 'dc']];
function sniff(fd) {
  const b = readAt(fd, 0, 0x9000);
  for (const off of [0, 16, 24]) {
    const t = b.toString('latin1', off, off + 16);
    for (const [sig, platform] of SIGS) if (t.startsWith(sig)) return platform;
    if (b.length >= off + 7 && b[off] === 1 && b.readUInt32BE(off + 1) === 0x5a5a5a5a && b[off + 5] === 0x5a && b[off + 6] === 1) return '3do';   // volume Opera
  }
  const txt = b.toString('latin1');
  if (txt.includes('PC-FX:Hu_CD-ROM')) return 'pcfx';
  if (txt.includes('PC Engine CD-ROM SYSTEM')) return 'pcecd';
  return '';
}
// .cue : fichier de la première piste de données (la piste 1 est parfois audio, ex. PC Engine CD)
function cueData(file) {
  const txt = fs.readFileSync(file, 'latin1');
  let cur = '', first = '';
  for (const line of txt.split(/\r?\n/)) {
    const f = /^\s*FILE\s+"([^"]+)"/i.exec(line) || /^\s*FILE\s+(\S+)/i.exec(line);
    if (f) { cur = f[1]; first = first || cur; continue; }
    if (cur && /^\s*TRACK\s+\d+\s+MODE/i.test(line)) return path.resolve(path.dirname(file), cur);
  }
  return first ? path.resolve(path.dirname(file), first) : '';
}

function identify(file) {
  let ext = path.extname(file).toLowerCase();
  if (ext === '.cue') {   // le .cue pointe vers le .bin
    try {
      const d = cueData(file);
      if (d) { file = d; ext = path.extname(file).toLowerCase(); }
    } catch { return { platform: 'unknown', id: '' }; }
  }
  if (ext === '.gdi') return { platform: 'dc', id: '' };
  const fd = fs.openSync(file, 'r');
  try {
    const head = readAt(fd, 0, 0x40);
    if (ext === '.nds' || ext === '.dsi') return { platform: head[0x12] === 3 ? 'dsi' : 'nds', id: head.toString('latin1', 0x0c, 0x10).replace(/[^A-Za-z0-9]/g, '') };   // 0x12 = 3 : jeu DSi uniquement
    if (ext === '.wad') {   // WiiWare / Console virtuelle : identifiant = fin du Title ID, dans le TMD (sections alignées sur 0x40)
      const al = (n) => (n + 0x3f) & ~0x3f, H = head.readUInt32BE(0);
      const tmd = al(H) + al(head.readUInt32BE(8)) + al(head.readUInt32BE(16));
      const id = readAt(fd, tmd + 0x190, 4).toString('latin1').replace(/[^A-Za-z0-9]/g, '');
      return { platform: 'wii', id: id.length === 4 ? id : '' };
    }
    if (isWii(head, 0)) return { platform: 'wii', id: gameId(head, 0) };
    if (isGc(head, 0)) return { platform: 'gc', id: gameId(head, 0) };
    if (head.toString('latin1', 0, 4) === 'WBFS') {   // WBFS : copie de l'en-tête du disque au 2e secteur
      const h = readAt(fd, 1 << head[8], 0x40);
      return { platform: 'wii', id: gameId(h, 0) };
    }
    const tag = head.toString('latin1', 0, 3);
    if (tag === 'RVZ' || tag === 'WIA') {   // RVZ / WIA : en-tête du disque copié à 0x58
      const h = readAt(fd, 0x58, 0x40);
      return { platform: isGc(h, 0) && !isWii(h, 0) ? 'gc' : 'wii', id: gameId(h, 0) };
    }
    if (ext === '.gcm' || ext === '.gcz') return { platform: 'gc', id: '' };
    const sn = sniff(fd);
    if (sn) return { platform: sn, id: '' };
    if (ext === '.cdi') return { platform: 'dc', id: '' };   // DiscJuggler : presque toujours un jeu Dreamcast
    return identifyIso(fd) || { platform: 'unknown', id: '' };
  } finally {
    fs.closeSync(fd);
  }
}

module.exports = { identify };
