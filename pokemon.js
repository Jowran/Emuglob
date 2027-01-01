// Lecture seule des sauvegardes Pokémon GBA (Rubis, Saphir, Émeraude, Rouge Feu, Vert Feuille).
const fs = require('fs');
const path = require('path');
const D = require('./pokedata.json');
const ORDER = ['GAEM','GAME','GEAM','GEMA','GMAE','GMEA','AGEM','AGME','AEGM','AEMG','AMGE','AMEG','EGAM','EGMA','EAGM','EAMG','EMGA','EMAG','MGAE','MGEA','MAGE','MAEG','MEGA','MEAG'];
const NAT = ['Hardi','Solo','Brave','Rigide','Mauvais','Assuré','Docile','Relax','Malin','Lâche','Timide','Pressé','Sérieux','Jovial','Naïf','Modeste','Doux','Discret','Pudique','Foufou','Calme','Gentil','Malpoli','Prudent','Bizarre'];
const CH = { 0x00: ' ', 0x06: 'É', 0x1b: 'é', 0x1a: 'è', 0x16: 'à', 0xab: '!', 0xac: '?', 0xad: '.', 0xae: '-', 0xb4: '’', 0xb5: '♂', 0xb6: '♀', 0xba: '/' };
for (let i = 0; i < 10; i++) CH[0xa1 + i] = String(i);
for (let i = 0; i < 26; i++) { CH[0xbb + i] = String.fromCharCode(65 + i); CH[0xd5 + i] = String.fromCharCode(97 + i); }
const text = (b) => { let s = ''; for (const c of b) { if (c === 0xff) break; s += CH[c] ?? '?'; } return s; };

function mon(b, party, where) {
  const pid = b.readUInt32LE(0), ot = b.readUInt32LE(4);
  if (!pid && !ot) return null;
  const dec = Buffer.alloc(48); let sum = 0;
  for (let i = 0; i < 48; i += 4) dec.writeUInt32LE((b.readUInt32LE(32 + i) ^ pid ^ ot) >>> 0, i);
  for (let i = 0; i < 48; i += 2) sum = (sum + dec.readUInt16LE(i)) & 0xffff;
  if (sum !== b.readUInt16LE(28)) return null;   // case abîmée
  const sub = (c) => dec.subarray(ORDER[pid % 24].indexOf(c) * 12).subarray(0, 12);
  const G = sub('G'), A = sub('A'), E = sub('E'), M = sub('M');
  const no = D.i[G.readUInt16LE(0)];
  if (!no) return null;
  const xp = G.readUInt32LE(4), iv = M.readUInt32LE(4), nat = pid % 25;
  // ordre affiché : PV, Att, Déf, AttSpé, DéfSpé, Vit
  const ivs = [0, 5, 10, 20, 25, 15].map((s) => (iv >>> s) & 31);
  const evs = [0, 1, 2, 4, 5, 3].map((i) => E[i]);
  const tbl = D.x[D.g[no - 1]];
  let level = 1; while (level < 100 && xp >= tbl[level]) level++;
  let stats;
  if (party) { level = b[84]; stats = [88, 90, 92, 96, 98, 94].map((o) => b.readUInt16LE(o)); }
  else stats = D.b[no - 1].map((base, k) => {
    const v = Math.floor((2 * base + ivs[k] + (evs[k] >> 2)) * level / 100);
    if (k === 0) return no === 292 ? 1 : v + level + 10;
    const natIdx = [0, 0, 1, 3, 4, 2][k];   // Att, Déf, Vit, AttSpé, DéfSpé
    const up = Math.floor(nat / 5), down = nat % 5;
    return Math.floor((v + 5) * (up === down ? 10 : natIdx === up ? 11 : natIdx === down ? 9 : 10) / 10);
  });
  return {
    no, species: D.n[no - 1], nick: text(b.subarray(8, 18)), ot: text(b.subarray(20, 27)), where, level, xp,
    egg: !!((iv >>> 30) & 1), shiny: ((ot & 0xffff) ^ (ot >>> 16) ^ (pid & 0xffff) ^ (pid >>> 16)) < 8,
    nature: NAT[nat], stats, ivs, evs,
    moves: [0, 2, 4, 6].map((o) => D.m[A.readUInt16LE(o)]).filter(Boolean),
  };
}

function parse(buf) {
  if (buf.length < 0x1c000) return null;
  const slots = [0, 1].map((s) => {
    const sec = {}; let n = -1;
    for (let i = 0; i < 14; i++) {
      const o = (s * 14 + i) * 4096;
      if (o + 4096 > buf.length || buf.readUInt32LE(o + 0xff8) !== 0x08012025) continue;
      sec[buf.readUInt16LE(o + 0xff4)] = buf.subarray(o, o + 3968); n = buf.readUInt32LE(o + 0xffc);
    }
    return Object.keys(sec).length === 14 ? { sec, n } : null;
  }).filter(Boolean).sort((a, b) => b.n - a.n);
  if (!slots.length) return null;
  const S = slots[0].sec;
  const code = S[0].readUInt32LE(0xac), frlg = code === 1;
  const game = frlg ? 'Rouge Feu / Vert Feuille' : code === 0 ? 'Rubis / Saphir' : 'Émeraude';
  const bits = (o) => { const a = []; for (let i = 0; i < 386; i++) if (S[0][o + (i >> 3)] & (1 << (i & 7))) a.push(i + 1); return a; };
  const mons = [];
  const count = Math.min(6, S[1].readUInt32LE(frlg ? 0x34 : 0x234));
  for (let i = 0; i < count; i++) { const o = (frlg ? 0x38 : 0x238) + i * 100; const m = mon(S[1].subarray(o, o + 100), true, 'Équipe'); if (m) mons.push(m); }
  const pc = Buffer.concat([5, 6, 7, 8, 9, 10, 11, 12, 13].map((i) => S[i].subarray(0, i === 13 ? 2000 : 3968)));
  for (let i = 0; i < 420; i++) { const m = mon(pc.subarray(4 + i * 80, 84 + i * 80), false, 'Boîte ' + (Math.floor(i / 30) + 1)); if (m) mons.push(m); }
  return { game, trainer: text(S[0].subarray(0, 7)), owned: bits(0x28).map((n) => ({ no: n, name: D.n[n - 1] })), seen: bits(0x5c), mons };
}

// toutes les sauvegardes du coffre d'Emuglob
function scan(base) {
  let dirs = []; try { dirs = fs.readdirSync(base); } catch { /* pas encore de coffre */ }
  const out = [];
  for (const id of dirs) {
    try { const b = fs.readFileSync(path.join(base, id, 'save.bin')); const p = require('./pokemon-gbds')(b) || parse(b); if (p) out.push({ id, ...p }); } catch { /* pas une sauvegarde lisible */ }
  }
  return { saves: out.filter((s) => s.owned.length), names: D.n, types: D.t };
}
module.exports = { parse, scan };
