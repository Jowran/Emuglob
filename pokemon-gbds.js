// Lecture seule : Game Boy (gén. 1 et 2, versions occidentales) et DS (gén. 4 et 5).
const D = require('./pokedata.json');
const NAT = require('./pokemon-nat.json');
const dex = (b, o, max) => { const a = []; for (let i = 0; i < max; i++) if (b[o + (i >> 3)] & (1 << (i & 7))) a.push(i + 1); return a; };
const owned = (l) => l.map((n) => ({ no: n, name: D.n[n - 1] }));
const level = (no, xp) => { const t = D.x[D.g[no - 1]]; let l = 1; while (l < 100 && xp >= t[l]) l++; return l; };

// ---------- Game Boy ----------
const gbText = (b) => { let s = ''; for (const c of b) { if (c === 0x50) break; s += c >= 0x80 && c <= 0x99 ? String.fromCharCode(c - 63) : c >= 0xa0 && c <= 0xb9 ? String.fromCharCode(c - 63) : c >= 0xf6 ? String(c - 0xf6) : c === 0x7f ? ' ' : c === 0xba ? 'é' : '?'; } return s; };

// liste GB : nombre, espèces, fiches, noms de dresseur, surnoms
function gbList(buf, o, cap, size, gen, party, where) {
  const out = [], n = buf[o];
  if (n > cap) return out;
  const data = o + cap + 2, ots = data + cap * size, nicks = ots + cap * 11;
  for (let i = 0; i < n; i++) {
    const m = buf.subarray(data + i * size, data + (i + 1) * size), g1 = gen === 1;
    const no = g1 ? D.i1[m[0]] : m[0];
    if (!no || no > (g1 ? 151 : 251)) continue;
    const xp = m.readUIntBE(g1 ? 0x0e : 8, 3), ev = g1 ? 0x11 : 0x0b, dv = m.readUInt16BE(g1 ? 0x1b : 0x15);
    const a = dv >> 12, d = (dv >> 8) & 15, v = (dv >> 4) & 15, s = dv & 15;
    const hp = ((a & 1) << 3) | ((d & 1) << 2) | ((v & 1) << 1) | (s & 1);
    const e = [0, 1, 2, 3, 4].map((k) => m.readUInt16BE(ev + k * 2));   // PV, Att, Déf, Vit, Spécial
    const order = [0, 1, 2, 4, 4, 3];
    const dvs = [hp, a, d, s, s, v], evs = order.map((k) => e[k]);
    const lvl = party ? m[g1 ? 0x21 : 0x1f] : g1 ? m[3] : m[0x1f];
    let stats;
    if (party) stats = (g1 ? [0, 1, 2, 4, 4, 3] : [0, 1, 2, 4, 5, 3]).map((k) => m.readUInt16BE((g1 ? 0x22 : 0x24) + k * 2));
    else {
      const base = D.b[no - 1].slice();
      if (g1) base[3] = base[4] = D.s[no - 1];
      stats = base.map((x, k) => Math.floor(((x + dvs[k]) * 2 + Math.floor(Math.min(255, Math.ceil(Math.sqrt(evs[k]))) / 4)) * lvl / 100) + (k ? 5 : lvl + 10));
    }
    out.push({ no, species: D.n[no - 1], nick: gbText(buf.subarray(nicks + i * 11, nicks + i * 11 + 11)), ot: gbText(buf.subarray(ots + i * 11, ots + i * 11 + 11)), where, level: lvl, xp,
      egg: !g1 && buf[o + 1 + i] === 0xfd, shiny: !g1 && d === 10 && v === 10 && s === 10 && (a & 2) > 0, nature: '', stats, ivs: dvs, evs,
      moves: [0, 1, 2, 3].map((k) => D.m[m[(g1 ? 8 : 2) + k]]).filter(Boolean) });
  }
  return out;
}

function gb(buf) {
  if (buf.length < 0x8000 || buf.length > 0x8100) return null;
  const sum = (a, b) => { let t = 0; for (let i = a; i <= b; i++) t += buf[i]; return t; };
  const make = (game, gen, name, own, seen, party, cur, num, boxes, per, size, psize, max) => {
    const box = size, here = buf[num] & 0x7f;
    const mons = gbList(buf, party, 6, psize, gen, true, 'Équipe');
    for (let i = 0; i < boxes; i++) {
      const o = i === here ? cur : (i < per ? 0x4000 + i * box : 0x6000 + (i - per) * box);
      mons.push(...gbList(buf, o, 20, gen === 1 ? 33 : 32, gen, false, 'Boîte ' + (i + 1)));
    }
    return { game, trainer: gbText(buf.subarray(name, name + 11)), owned: owned(dex(buf, own, max)), seen: dex(buf, seen, max), mons };
  };
  if ((~sum(0x2598, 0x3522) & 0xff) === buf[0x3523]) return make('Rouge / Bleu / Jaune', 1, 0x2598, 0x25a3, 0x25b6, 0x2f2c, 0x30c0, 0x284c, 12, 6, 0x462, 44, 151);
  if ((sum(0x2009, 0x2b82) & 0xffff) === buf.readUInt16LE(0x2d0d)) return make('Cristal', 2, 0x200b, 0x2a27, 0x2a47, 0x2865, 0x2d10, 0x2700, 14, 7, 0x450, 48, 251);
  if ((sum(0x2009, 0x2d68) & 0xffff) === buf.readUInt16LE(0x2d69)) return make('Or / Argent', 2, 0x200b, 0x2a4c, 0x2a6c, 0x288a, 0x2d6c, 0x2724, 14, 7, 0x450, 48, 251);
  return null;
}

// ---------- DS ----------
const BLOCKS = [];
for (const a of 'ABCD') for (const b of 'ABCD') for (const c of 'ABCD') for (const d of 'ABCD') if (new Set([a, b, c, d]).size === 4) BLOCKS.push(a + b + c + d);
function crypt(b, seed) {
  const o = Buffer.alloc(b.length);
  for (let i = 0; i + 1 < b.length; i += 2) { seed = (Math.imul(seed, 0x41c64e6d) + 0x6073) >>> 0; o.writeUInt16LE(b.readUInt16LE(i) ^ (seed >>> 16), i); }
  return o;
}
const dsText = (b, gen) => {
  let s = '';
  for (let i = 0; i + 1 < b.length; i += 2) {
    const c = b.readUInt16LE(i);
    if (c === 0xffff) break;
    if (gen === 5) s += String.fromCharCode(c);
    else s += c >= 0x12b && c <= 0x144 ? String.fromCharCode(c - 0x12b + 65) : c >= 0x145 && c <= 0x15e ? String.fromCharCode(c - 0x145 + 97) : c >= 0x121 && c <= 0x12a ? String(c - 0x121) : c >= 0x15f && c <= 0x19e ? String.fromCharCode(c - 0x15f + 0xc0) : c === 0x1de ? ' ' : '?';
  }
  return s;
};
function dsMon(raw, gen, where) {
  const pid = raw.readUInt32LE(0), ck = raw.readUInt16LE(6), dec = crypt(raw.subarray(8, 136), ck);
  let t = 0; for (let i = 0; i < 128; i += 2) t = (t + dec.readUInt16LE(i)) & 0xffff;
  if (t !== ck) return null;
  const m = Buffer.alloc(136), order = BLOCKS[((pid >>> 13) & 31) % 24];
  for (let i = 0; i < 4; i++) dec.copy(m, 8 + 'ABCD'.indexOf(order[i]) * 32, i * 32, i * 32 + 32);
  const no = m.readUInt16LE(8);
  if (!no || no > (gen === 4 ? 493 : 649)) return null;
  const xp = m.readUInt32LE(0x10), iv = m.readUInt32LE(0x38), id = m.readUInt32LE(0x0c);
  const nat = gen === 5 ? m[0x41] % 25 : pid % 25, swap = [0, 1, 2, 4, 5, 3];
  const ivs = swap.map((k) => (iv >>> (k * 5)) & 31), evs = swap.map((k) => m[0x18 + k]);
  let lvl = level(no, xp), stats;
  if (raw.length > 136) {
    const p = crypt(raw.subarray(136), pid);
    lvl = p[4]; stats = swap.map((k) => p.readUInt16LE(8 + k * 2));
  } else stats = D.b[no - 1].map((base, k) => {
    const v = Math.floor((2 * base + ivs[k] + (evs[k] >> 2)) * lvl / 100);
    if (!k) return no === 292 ? 1 : v + lvl + 10;
    const n = [0, 0, 1, 3, 4, 2][k], up = Math.floor(nat / 5), down = nat % 5;
    return Math.floor((v + 5) * (up === down ? 10 : n === up ? 11 : n === down ? 9 : 10) / 10);
  });
  return { no, species: D.n[no - 1], nick: dsText(m.subarray(0x48, 0x5e), gen), ot: dsText(m.subarray(0x68, 0x78), gen), where, level: lvl, xp,
    egg: !!((iv >>> 30) & 1), shiny: ((id & 0xffff) ^ (id >>> 16) ^ (pid & 0xffff) ^ (pid >>> 16)) < 8, nature: NAT[nat], stats, ivs, evs,
    moves: [0, 2, 4, 6].map((o) => D.m[m.readUInt16LE(0x28 + o)]).filter(Boolean) };
}
function collect(party, count, psize, boxes, boxAt, gen) {
  const mons = [];
  const add = (raw, w) => { if (raw.readUInt32LE(0) || raw.readUInt16LE(6)) { const m = dsMon(raw, gen, w); if (m) mons.push(m); } };
  for (let i = 0; i < Math.min(6, count); i++) add(party.subarray(i * psize, (i + 1) * psize), 'Équipe');
  for (let i = 0; i < boxes; i++) for (let j = 0; j < 30; j++) add(boxAt(i, j), 'Boîte ' + (i + 1));
  return mons;
}
function gen4(buf) {
  const kinds = [
    { game: 'Diamant / Perle', g: 0xc100, so: 0xc100, s: 0x121e0, party: 0x98, name: 0x64, dex: 0x12dc },
    { game: 'Platine', g: 0xcf2c, so: 0xcf2c, s: 0x121e4, party: 0xa0, name: 0x68, dex: 0x1328 },
    { game: 'Or HeartGold / Argent SoulSilver', g: 0xf628, so: 0xf700, s: 0x12310, party: 0x98, name: 0x64, dex: 0x12b8, hg: true },
  ];
  for (const k of kinds) {
    const pick = (off, size) => [0, 0x40000].map((p) => buf.subarray(p + off, p + off + size))
      .filter((b) => b.readUInt32LE(size - 12) === size).sort((a, b) => b.readUInt32LE(size - 16) - a.readUInt32LE(size - 16))[0];
    const G = pick(0, k.g), S = pick(k.so, k.s);
    if (!G || !S) continue;
    const at = (i, j) => { const o = k.hg ? i * 0x1000 + j * 136 : 4 + (i * 30 + j) * 136; return S.subarray(o, o + 136); };
    return { game: k.game, trainer: dsText(G.subarray(k.name, k.name + 16), 4), owned: owned(dex(G, k.dex + 4, 493)), seen: dex(G, k.dex + 0x44, 493),
      mons: collect(G.subarray(k.party), G.readUInt32LE(k.party - 4), 236, 18, at, 4) };
  }
  return null;
}
function gen5(buf) {
  const v = buf[0x1941f];
  if (v < 20 || v > 23) return null;
  const b2 = v > 21, d = b2 ? 0x21400 : 0x21600, seen = new Set();
  for (let k = 0; k < 4; k++) dex(buf, d + 0x5c + k * 0x54, 649).forEach((n) => seen.add(n));
  return { game: b2 ? 'Noire 2 / Blanche 2' : 'Noire / Blanche', trainer: dsText(buf.subarray(0x19404, 0x19414), 5), owned: owned(dex(buf, d + 8, 649)), seen: [...seen],
    mons: collect(buf.subarray(0x18e08), buf.readUInt32LE(0x18e04), 220, 24, (i, j) => buf.subarray(0x400 + i * 0x1000 + j * 136, 0x400 + i * 0x1000 + (j + 1) * 136), 5) };
}
module.exports = (buf) => gb(buf) || (buf.length >= 0x80000 ? gen4(buf) || gen5(buf) : null);
