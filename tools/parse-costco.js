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

const flush = () => { if (cur) meals.push(cur); cur = null; };

for (const raw of lines) {
  const l = raw.trim();

  const set = l.match(/^SET (\d) - \$(\d+) MAX/);
  if (set) { tier = +set[1]; section = +set[2]; continue; }

  const head = l.match(/^(\d+)\. (.+) - (.+) - \$([\d.]+) for 2 nights$/);
  if (head) {
    flush();
    inSupplies = inEnh = false;
    cur = {
      id: null, number: +head[1], name: head[2].trim(),
      costco: true, nights: 2,
      priceTier: tier, tierCap: section,
      price: +head[4],
      uses: [], mixins: [], alsoNeeds: []
    };
    cur.id = slug(cur.name);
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

/* ---------- 3. emit ------------------------------------------------------- */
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
