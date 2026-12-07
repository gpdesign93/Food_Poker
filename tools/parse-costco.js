/* Turns data/costco-source.txt into the dataset the app loads.
   node tools/parse-costco.js > data/costco.json

   The source is prose, so this is the audit trail: every value in the JSON
   either comes from a line here or is a mapping stated in this file.        */
const fs = require('fs');
const path = require('path');

const src = fs.readFileSync(path.join(__dirname, '../data/costco-source.txt'), 'utf8');
const lines = src.split('\n');

const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

/* ---------- 1. the ingredient database, which gives canonical names ------- */
const packs = new Map();
lines.forEach((l) => {
  const m = l.match(/^(.+?) \| Used in (\d+) of 90 meals \| (.*?) \| (.*)$/);
  if (!m) return;
  const [, name, used, packDesc, supports] = m;
  packs.set(name.trim(), {
    id: slug(name), name: name.trim(), store: 'costco',
    size: packDesc.trim() || null,
    usedInMeals: +used,
    supportsNote: supports.trim() || null
  });
});

/* Longest canonical name that the supply line starts with. Needed because
   names contain commas: "Ground Turkey, 93% Lean, 2 lb - Costco pack: ..." */
const names = [...packs.keys()].sort((a, b) => b.length - a.length);
const matchPack = (text) => names.find((n) => text.startsWith(n + ',') || text === n ||
                                              text.startsWith(n + ' -'));

/* ---------- 2. meals ------------------------------------------------------ */
const meals = [];
let cur = null, section = null, tier = null, inSupplies = false, inEnh = false;
/* The type header sits on its own line ABOVE the numbered title, so it has
   to be carried forward rather than read out of the title line. Anything
   short, upper-case and outside a block is one. */
let pendingType = null;

const flush = () => { if (cur) meals.push(cur); cur = null; };

for (const raw of lines) {
  const l = raw.trim();

  /* A blank line is the only thing separating meals, so it is what closes
     the supplies and enhancement blocks. Without this the type header,
     which sits above the next title, is still read as inside the previous
     meal's enhancements and never seen. */
  if (!l) { inSupplies = inEnh = false; continue; }

  const set = l.match(/^SET (\d) - \$(\d+) MAX/);
  if (set) { tier = +set[1]; section = +set[2]; continue; }

  if (/^[A-Z][A-Z'& -]{1,22}$/.test(l) && !/^SET /.test(l) && !inSupplies && !inEnh) {
    pendingType = l;
    continue;
  }

  const head = l.match(/^(\d+)\. (.+) - (.+) - \$([\d.]+) for 2 nights$/);
  if (head) {
    flush();
    inSupplies = inEnh = false;
    cur = {
      id: null, number: +head[1], name: head[2].trim(),
      costco: true, nights: 2,
      priceTier: tier, tierCap: section,
      type: pendingType || null,
      price: +head[4],
      uses: [], mixins: [], alsoNeeds: []
    };
    cur.id = slug(cur.name);
    pendingType = null;
    continue;
  }
  if (!cur) continue;

  let m;
  if ((m = l.match(/^Cuisine: (.+)$/)))          { cur.cuisine = m[1].trim(); continue; }
  if ((m = l.match(/^Complexity: (.+)$/)))       { cur.complexity = m[1].trim(); continue; }
  if ((m = l.match(/^Prep time: (\d+) minutes$/))) { cur.prepMinutes = +m[1]; continue; }
  if ((m = l.match(/^Ingredient count: (\d+)$/))) { cur.ingredientCount = +m[1]; continue; }
  if ((m = l.match(/^Season: (.+)$/)))           { cur.season = m[1].trim(); continue; }
  if ((m = l.match(/^Protein: (.+)$/)))          { cur.proteinNote = m[1].trim(); continue; }
  if ((m = l.match(/^Carb: (.+)$/)))             { cur.carbNote = m[1].trim(); continue; }
  if ((m = l.match(/^Vegetables: (.+)$/)))       { cur.vegNote = m[1].trim(); continue; }
  if ((m = l.match(/^Note: (.+)$/)))             { cur.note = m[1].trim(); continue; }

  if (l === 'Supplies:')                              { inSupplies = true;  inEnh = false; continue; }
  if (l.startsWith('Enhancements'))                   { inSupplies = false; inEnh = true;  continue; }

  if (inSupplies && l.startsWith('- ')) {
    const body = l.slice(2);
    const pack = matchPack(body);
    if (!pack) { cur.alsoNeeds.push(body); continue; }

    const rest = body.slice(pack.length).replace(/^,\s*/, '');
    const amount = rest.split(' - Costco pack:')[0].trim();
    const packPart = (rest.split(' - Costco pack:')[1] || '').trim();

    /* "supports 3 meals", "supports 16+ meals", "supports 1 meal, 1 lb left" */
    const sup = packPart.match(/supports (\d+)\+? meals?/);
    const supports = sup ? +sup[1] : 1;
    const leftover = packPart.match(/supports \d+\+? meals?,\s*(.+)$/);

    const use = { pack: packs.get(pack).id, portion: +(1 / supports).toFixed(4) };
    if (amount) use.amount = amount;
    if (leftover) use.leftover = leftover[1].trim();
    cur.uses.push(use);

    /* the per-meal line is richer than the summary table, so keep its pack text */
    const p = packs.get(pack);
    if (!p.sizeFromMeal) {
      const sizeOnly = packPart.split(', supports')[0].trim();
      if (sizeOnly) p.sizeFromMeal = sizeOnly;
    }
    const inline = packPart.match(/\$([\d.]+)/);
    if (inline) p.price = +inline[1];
    continue;
  }

  if (inEnh && l.startsWith('- ')) {
    const parts = l.slice(2).split(' - ');
    const name = parts[0].trim();
    cur.mixins.push({
      name,
      store: (parts[1] || '').trim() || null,
      note: (parts.slice(2).join(' - ')).trim() || null
    });
    continue;
  }
}
flush();

/* ---------- 3. ratings (health, effort, indulgence, freezing) ------------- */
const rate = fs.readFileSync(path.join(__dirname, '../data/costco-ratings.txt'), 'utf8');
rate.split('\n').forEach((l) => {
  const m = l.match(/^(\d+)\. Health: (\d+) \| Effort: (\d) \| Indulgence: (\d) \| Freezes: (\w+) \| (.+?) \| (.+)$/);
  if (!m) return;
  const meal = meals.find((x) => x.number === +m[1]);
  if (!meal) return;
  meal.health = +m[2];
  meal.effort = +m[3];
  meal.indulgence = +m[4];
  meal.freezes = m[5].toLowerCase();        /* yes | partial | no */
  meal.healthNote = m[6].trim();
  meal.freezeNote = m[7].trim();
});

/* ---------- 4. pack prices ------------------------------------------------ */
const priceDoc = fs.readFileSync(path.join(__dirname, '../data/costco-prices.txt'), 'utf8');
priceDoc.split('\n').forEach((l) => {
  const m = l.match(/^(.+?) \| (.+?) \| (.+?) \| (.+?) \| (.+)$/);
  if (!m || m[1] === 'Format: Ingredient') return;
  const p = packs.get(m[1].trim());
  if (!p) return;
  p.packLabel = m[2].trim();
  p.unitPrice = m[4].trim();
  p.priceSource = m[5].trim();
  p.verified = /^Verified/.test(m[5]);

  const whole = m[3].trim().match(/^\$([\d.]+)$/);          /* a pack price */
  const perLb = m[3].trim().match(/^\$([\d.]+) \/ lb$/);     /* priced by weight */
  if (whole) p.price = +whole[1];
  else if (perLb) { p.pricePerLb = +perLb[1]; p.priceNote = 'sold by weight, no fixed pack price'; }
  else p.priceNote = 'planning estimate, no pack price given';
});

/* ---------- 5. real portions and real costs ------------------------------

   "supports N meals" is a rounded-down yield, not 1/portion: a 3 lb salmon
   bag that "supports 1 meal, 1 lb left" is two thirds consumed, not all of
   it. Deriving portion from amount over pack size fixes that, and the unit
   prices cost each line the way the source's own totals were built.        */

const AMOUNT = /^([\d.]+)\s*(.*)$/;
const UNIT   = /^\$([\d.]+)\s*(?:\/\s*)?(.+)$/;

function parseAmount(s) {
  const m = (s || '').match(AMOUNT);
  if (!m) return null;
  let unit = m[2].replace(/\s+dry$/, '').replace(/s$/, '').trim().toLowerCase();
  if (unit === '' || unit === 'whole' || unit === 'piece' || unit === 'slice') unit = 'each';
  return { n: +m[1], unit };
}

function parseUnitPrice(s) {
  const m = (s || '').match(UNIT);
  if (!m) return null;
  let unit = m[2].replace(/\s+dry$/, '').replace(/s$/, '').trim().toLowerCase();
  return { price: +m[1], unit };
}

/* pack size in the amount's own unit, where the label states one */
function packSizeIn(label, unit) {
  if (!label) return null;
  const lb  = label.match(/([\d.]+)\s*lb/);
  const ct  = label.match(/([\d.]+)[- ](?:pack|count)/);
  const oz  = label.match(/([\d.]+)\s*oz/);
  if (unit === 'lb'   && lb) return +lb[1];
  if (unit === 'each' && ct) return +ct[1];
  if (unit === 'can'  && ct) return +ct[1];
  if (unit === 'oz'   && oz) return +oz[1];
  return null;
}

const CUPS = { oz: 8, gallon: 1 / 16 };      /* only exact, standard conversions */

meals.forEach((meal) => {
  let total = 0, exact = true;
  meal.uses.forEach((u) => {
    const pack = packs.get([...packs.keys()].find((k) => slug(k) === u.pack));
    if (!pack) { exact = false; return; }

    const amt = parseAmount(u.amount);
    const up  = parseUnitPrice(pack.unitPrice);

    /* a truer portion where both sides are stated in the same unit */
    if (amt) {
      const size = packSizeIn(pack.packLabel, amt.unit);
      if (size) u.portion = +(amt.n / size).toFixed(4);
      if (amt.unit === 'pack') u.portion = 1;      /* "1 pack" means a whole Costco pack */
      /* Sold by weight with no stated pack size (tenderloin, chops): you buy
         roughly what you need, so pack fractions are not meaningful. The
         source's own note governs instead. */
      if (!size && amt.unit === 'lb' && pack.pricePerLb) {
        pack.soldByWeight = true;
        if (/freeze 1 tenderloin/.test(u.leftover || '')) u.portion = 0.5;
        else u.portion = null;
      }
      u.covers = u.portion ? Math.round(1 / u.portion) : 1;
    }

    /* cost the line the way the source did: unit price times amount */
    let cost = null;
    if (amt && up) {
      if (amt.unit === up.unit) cost = amt.n * up.price;
      else if (amt.unit === 'cup' && CUPS[up.unit]) cost = amt.n * CUPS[up.unit] * up.price;
    }
    if (cost == null && pack.price != null && u.portion) cost = u.portion * pack.price;
    if (cost == null) exact = false;
    if (cost != null) { u.cost = Math.round(cost * 100) / 100; total += cost; }
  });
  meal.computedPrice = Math.round(total * 100) / 100;
  meal.priceExact = exact;
});

/* ---------- 6. derived flags ---------------------------------------------

   These were previously applied to the JSON by hand, which the regenerating
   parser silently wiped. They belong here.                                 */

/* The pepper rule is stated once in the header and applies to every meal
   using them, not only the four that spelled it out. */
const PEPPER = 'Bell Peppers - cook before serving for the sensitive adult.';
meals.forEach((m) => {
  if (m.uses.some((u) => u.pack === 'bell-peppers') && !m.note) m.note = PEPPER;
});

/* Whether a pack's leftover keeps - distinct from whether the cooked MEAL
   freezes, which the ratings give per meal. Only the source's own "freeze
   the extra" wording is evidence; everything else stays unknown. */
packs.forEach((p) => { p.keeps = null; });
meals.forEach((m) => m.uses.forEach((u) => {
  if (!u.leftover) return;
  const pack = [...packs.values()].find((p) => p.id === u.pack);
  if (pack && /freeze/i.test(u.leftover)) pack.keeps = true;
}));

/* ---------- 7. emit ------------------------------------------------------- */
for (const p of packs.values()) {
  if (p.sizeFromMeal) p.size = p.sizeFromMeal;
  delete p.sizeFromMeal;
}

const out = {
  version: 1,
  source: 'data/costco-source.txt',
  servings: '2 adults + 2 toddlers, 2 nights (8 servings)',
  notes: [
    'Meal prices are prorated from the Costco pack, not a full-pack checkout price.',
    'Approximate 2026 US Costco averages; varies by warehouse.',
    'Enhancements are optional and are NOT in the meal price.',
    'Bell peppers: cook before serving - one adult is sensitive to them raw.'
  ],
  packs: [...packs.values()],
  meals
};
process.stdout.write(JSON.stringify(out, null, 2) + '\n');
