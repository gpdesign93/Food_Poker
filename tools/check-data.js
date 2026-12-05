/* Checks a Costco dataset before it is wired into the app, and reports what
   each gap would cost in features rather than just whether it parses.

   Usage:  node tools/check-data.js data/costco.json
   Exit 1 on an error, 0 when only warnings remain.                         */

const fs = require('fs');

const file = process.argv[2];
if (!file) { console.error('usage: node tools/check-data.js <dataset.json>'); process.exit(1); }

let doc;
try { doc = JSON.parse(fs.readFileSync(file, 'utf8')); }
catch (e) { console.error('Not valid JSON: ' + e.message); process.exit(1); }

const errors = [];
const warn   = [];
const note   = [];

const packs = Array.isArray(doc.packs) ? doc.packs : [];
const meals = Array.isArray(doc.meals) ? doc.meals : [];

if (!meals.length) errors.push('No meals[] array — nothing to deal.');

/* ---------- packs ---------- */
const byId = new Map();
packs.forEach((p, i) => {
  const at = `packs[${i}]` + (p && p.name ? ` "${p.name}"` : '');
  if (!p || typeof p !== 'object') return errors.push(`${at}: not an object`);
  if (!p.id)   errors.push(`${at}: missing id`);
  if (!p.name) errors.push(`${at}: missing name`);
  if (p.id && byId.has(p.id)) errors.push(`${at}: duplicate id "${p.id}"`);
  if (p.id) byId.set(p.id, p);
  if (p.price == null) warn.push(`${at}: no price — it drops out of the trip total`);
  else if (typeof p.price !== 'number' || p.price < 0) errors.push(`${at}: price must be a positive number`);
  if (p.covers != null && (typeof p.covers !== 'number' || p.covers <= 0))
    errors.push(`${at}: covers must be a positive number`);
});

/* ---------- meals ---------- */
const RANGES = { effort: [1, 5], indulgence: [1, 5], health: [0, 100], rating: [1, 5] };
let withUses = 0, costable = 0, totalNights = 0, nightsKnown = 0;
let mixinCount = 0, mixinPriced = 0, withMixins = 0;
const packUse = new Map();

meals.forEach((m, i) => {
  const at = `meals[${i}]` + (m && m.name ? ` "${m.name}"` : '');
  if (!m || typeof m !== 'object') return errors.push(`${at}: not an object`);
  if (!m.name) errors.push(`${at}: missing name`);

  for (const [k, [lo, hi]] of Object.entries(RANGES)) {
    if (m[k] == null) { warn.push(`${at}: no ${k} — the deal falls back to a neutral default`); continue; }
    if (typeof m[k] !== 'number' || m[k] < lo || m[k] > hi)
      errors.push(`${at}: ${k} must be ${lo}..${hi}, got ${JSON.stringify(m[k])}`);
  }

  if (m.nights == null) note.push(`${at}: no nights — assumed 2 in Costco mode`);
  totalNights += (m.nights == null ? 2 : m.nights);
  if (m.nights != null) nightsKnown++;

  if (Array.isArray(m.chips) && m.chips.length > 3)
    warn.push(`${at}: ${m.chips.length} chips — the card shows 3`);

  const uses = Array.isArray(m.uses) ? m.uses : [];
  if (uses.length) withUses++;
  else warn.push(`${at}: no uses[] — no cost and no overlap for this card`);

  let priced = uses.length > 0;
  uses.forEach((u, j) => {
    const uat = `${at}.uses[${j}]`;
    if (!u || !u.pack) return errors.push(`${uat}: missing pack`);
    const p = byId.get(u.pack);
    if (!p) return errors.push(`${uat}: no pack with id "${u.pack}"`);
    if (p.price == null) priced = false;
    if (u.portion == null && p.covers == null)
      warn.push(`${uat}: neither portion nor the pack's covers — assuming the meal uses a whole pack`);
    if (u.portion != null && (typeof u.portion !== 'number' || u.portion <= 0))
      errors.push(`${uat}: portion must be a positive number`);
    packUse.set(u.pack, (packUse.get(u.pack) || 0) + 1);
  });
  if (priced) costable++;

  const mixins = Array.isArray(m.mixins) ? m.mixins : [];
  if (mixins.length) withMixins++;
  mixins.forEach((x, j) => {
    const xat = `${at}.mixins[${j}]`;
    mixinCount++;
    if (!x || typeof x !== 'object') return errors.push(`${xat}: not an object`);
    if (!x.pack && !x.name) return errors.push(`${xat}: needs either pack or name`);
    if (x.pack && x.name) warn.push(`${xat}: has both pack and name — pack wins`);
    if (x.pack) {
      const p = byId.get(x.pack);
      if (!p) return errors.push(`${xat}: no pack with id "${x.pack}"`);
      if (p.price != null) mixinPriced++;
      packUse.set(x.pack, (packUse.get(x.pack) || 0) + 1);
    } else {
      if (x.price == null) warn.push(`${xat} "${x.name}": no price — it lands on the list uncosted`);
      else if (typeof x.price !== 'number' || x.price < 0) errors.push(`${xat}: price must be a positive number`);
      else mixinPriced++;
    }
  });

  if (!Array.isArray(m.uses) && !Array.isArray(m.mixins) &&
      !Array.isArray(m.alsoNeeds) && !Array.isArray(m.notable))
    warn.push(`${at}: nothing to buy — it contributes no shopping list`);
});

/* ---------- what the data can actually power ---------- */
const shared = [...packUse.entries()].filter(([, n]) => n > 1);
const orphan = packs.filter(p => p.id && !packUse.has(p.id));

const out = [];
const show = (label, list, cap = 12) => {
  if (!list.length) return;
  out.push(`\n${label} (${list.length})`);
  list.slice(0, cap).forEach(s => out.push('  - ' + s));
  if (list.length > cap) out.push(`  … and ${list.length - cap} more`);
};

out.push(`${file}: ${meals.length} meals, ${packs.length} packs`);
show('ERRORS — these break the import', errors);
show('WARNINGS — these import but lose a feature', warn);
show('NOTES', note, 6);

out.push('\nWhat this dataset supports');
out.push(`  costing        ${costable}/${meals.length} meals price straight from a pack price;`);
out.push(`                 the rest are charged by amount (sold by weight, or per cup)`);
out.push(`  bulk overlap   ${shared.length} packs are used by more than one meal` +
         (shared.length ? ` (best: ${shared.sort((a,b)=>b[1]-a[1]).slice(0,3)
           .map(([id,n]) => `${id} x${n}`).join(', ')})` : ''));
out.push(`  enhancements   ${mixinCount} optional mixins across ${withMixins} meals, ` +
         `${mixinPriced}/${mixinCount} priced`);
out.push(`  two weeks      ${nightsKnown}/${meals.length} meals state their nights; ` +
         `average stretch ${(totalNights / (meals.length || 1)).toFixed(1)} nights`);
out.push(`  a 5-card hand  would cover about ${(5 * totalNights / (meals.length || 1)).toFixed(0)} nights of 14`);
if (orphan.length) out.push(`  unused packs   ${orphan.length} pack(s) no meal references`);

console.log(out.join('\n'));
process.exit(errors.length ? 1 : 0);
