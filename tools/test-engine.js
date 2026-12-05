/* Checks the Costco maths by hand-worked example. node tools/test-engine.js */
const E = require('../costco-engine.js');

let pass = 0, fail = 0;
function is(label, got, want) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  console.log(`  ${ok ? 'ok  ' : 'FAIL'}  ${label}` + (ok ? ` = ${JSON.stringify(got)}`
    : `\n          got  ${JSON.stringify(got)}\n          want ${JSON.stringify(want)}`));
  ok ? pass++ : fail++;
}

/* ---- a fixture small enough to verify with a pencil ---- */
const data = {
  packs: [
    { id: 'thighs',   name: 'Chicken thighs', price: 18, covers: 3, aisle: 'Meat' },
    { id: 'tortilla', name: 'Tortillas',      price: 6,  covers: 4, aisle: 'Bakery' },
    { id: 'limes',    name: 'Limes',          price: 3,  covers: 3, aisle: 'Produce' }
  ],
  meals: [
    { id: 'a', name: 'Thigh Tray Bake', nights: 2, uses: [{ pack: 'thighs', portion: 0.34 }] },
    { id: 'b', name: 'Thigh Tacos',     nights: 2,
      uses: [{ pack: 'thighs', portion: 0.33 }, { pack: 'tortilla', portion: 0.25 },
             { pack: 'limes',  portion: 0.33 }] },
    { id: 'c', name: 'Enchiladas',      nights: 2,
      uses: [{ pack: 'tortilla', portion: 0.25 }],
      mixins: [{ pack: 'limes', portion: 0.33, note: 'with the rice' },
               { name: 'Sour cream', price: 3.29 }] },
    { id: 'd', name: 'Soup',            nights: 3, uses: [] }
  ]
};
const idx = E.index(data);

console.log('\nWhole packs, not fractions');
is('one meal wanting 0.34 of a bag buys 1 bag', E.tripCost(['a'], idx).costco, 18);
is('two meals wanting 0.67 between them still buy 1 bag',
   E.tripCost(['a','b'], idx).costco, 18 + 6 + 3);

console.log('\nMarginal cost — what a card really adds');
is('Tacos alone', E.tripCost(['b'], idx).costco, 18 + 6 + 3);
is('adding Tray Bake to Tacos adds nothing (same bag)', E.marginalCost(['a','b'], 'a', idx), 0);
is('adding Enchiladas to Tacos adds nothing (same tortillas)',
   E.marginalCost(['b','c'], 'c', idx), 0);
is('Enchiladas on its own costs a pack of tortillas', E.tripCost(['c'], idx).costco, 6);

console.log('\nOverlap — what the efficiency dial scales');
is('nothing in the cart yet', E.overlapShare(idx.meals.b, [], idx), 0);
/* 0.34 of the bag is spoken for, so 0.66 is left. Tacos want 0.33 of it out of
   0.91 of total shopping: 0.33/0.91. */
is('Tray Bake leaves room in the bag for Tacos\' thighs',
   Math.round(E.overlapShare(idx.meals.b, ['a'], idx) * 100) / 100, 0.36);
is('a meal needing no packs cannot overlap', E.overlapShare(idx.meals.d, ['a'], idx), 0);

console.log('\nEnhancements');
is('untouched, only mixins marked default are on', E.tripCost(['c'], idx).enhancements, 0);
is('ticking sour cream adds its price',
   E.tripCost(['c'], idx, { 'c#1': true }).enhancements, 3.29);
is('ticking limes when nothing buys them costs a pack',
   E.tripCost(['c'], idx, { 'c#0': true }).enhancements, 3);
is('ticking limes when Tacos already buys them is free',
   E.tripCost(['b','c'], idx, { 'c#0': true }).enhancements, 0);

console.log('\nThe already-in-cart line still shows');
const list = E.groceryList(['b','c'], idx, { 'c#0': true });
is('limes appear in the Costco run', list.costco.some(l => l.id === 'limes'), true);
is('and in enhancements, flagged', list.enhancements.map(e => [e.name, e.price, e.alreadyInCart]),
   [['Limes', 0, true]]);
is('ticking never silently does nothing', list.enhancements.length > 0, true);

console.log('\nA card\'s marginal cost includes its own default-on mixins');
is('Enchiladas marginal alongside Tacos: nothing, until a mixin defaults on',
   E.marginalCost(['b','c'], 'c', idx), 0);
is('a default-on mixin lands in that card\'s marginal cost',
   E.marginalCost(['b','c'], 'c', idx, { 'c#1': true }), 3.29);

console.log('\nFortnight maths');
is('5 cards at 2 nights', E.nightsCovered(['a','b','c'], idx), 6);
is('a 3-night card counts 3', E.nightsCovered(['d'], idx), 3);

console.log('\nList shape');
is('three sections', Object.keys(E.groceryList(['b'], idx)).sort(),
   ['costco','enhancements','staples','totals']);
is('a pack line names the meals wanting it',
   E.groceryList(['a','b'], idx).costco.find(l => l.id === 'thighs').forMeals,
   ['Thigh Tray Bake','Thigh Tacos']);

/* ---- and against the real example dataset ---- */
console.log('\nAgainst data/costco.example.json');
const real = E.index(JSON.parse(require('fs').readFileSync(__dirname + '/../data/costco.example.json','utf8')));
const hand = ['chicken-tacos','beef-enchiladas','thigh-traybake'];
const t = E.tripCost(hand, real);
console.log(`  Costco run $${t.costco}, enhancements $${t.enhancements}, total $${t.total}`);
console.log(`  nights covered ${E.nightsCovered(hand, real)}`);
hand.forEach(h => console.log(`  marginal: ${real.meals[h].name} $${E.marginalCost(hand, h, real)}`));


/* ---- banking: surplus is stock, not loss ---- */
console.log('\nThe extra (surplus as stock)');
{
  const bank = {
    packs: [
      { id: 'thighs',  name: 'Thighs',  price: 18, covers: 3, keeps: true, packLabel: '6 lb pack' },
      { id: 'lettuce', name: 'Lettuce', price: 4,  covers: 3, keeps: false },
      { id: 'mystery', name: 'Mystery', price: 5,  covers: 2 }
    ],
    meals: [
      { id: 'x', name: 'X', nights: 2,
        /* 1/3 as the parser emits it; 0.34 would contradict covers:3 and
           really would leave room for only one more meal */
        uses: [{ pack: 'thighs', portion: 0.3333, covers: 3 },
               { pack: 'lettuce', portion: 0.3333 },
               { pack: 'mystery', portion: 0.5 }] }
    ]
  };
  const bi = E.index(bank);
  is('coverage is intrinsic, not hand-relative', E.coverage(bi.meals.x, 'thighs', bi), 3);
  const b = E.extra(['x'], bi);
  const thighs = b.find(r => r.id === 'thighs');
  is('one meal of a 3-meal bag leaves 2 more', thighs.extraMeals, 2);
  is('and says so in plain words', thighs.label, 'Leaves 4 lb extra');
  is('and the source says it keeps', thighs.keeps, true);
  is('lettuce surplus does not keep', b.find(r => r.id === 'lettuce').keeps, false);
  is('an unflagged pack is unknown, not assumed', b.find(r => r.id === 'mystery').unknown, true);
}
{
  /* and against the real data, where portions come from "supports N meals" */
  const real = E.index(JSON.parse(require('fs').readFileSync(__dirname + '/../data/costco.json','utf8')));
  const b = E.extra(['chicken-black-bean-rice-bowls'], real);
  const th = b.find(r => r.id === 'boneless-skinless-chicken-thighs');
  is('a 6 lb bag of thighs used once leaves 2 more meals', th.extraMeals, 2);
  is('phrased against the real pack', th.label, 'Leaves 4 lb extra');
  /* 2 of a 3-count bag really does leave one, now that portions come from
     amount over pack size rather than 1/supports */
  is('2 cucumbers of a 3-pack leaves one', b.some(r => r.id === 'cucumber'), true);
  is('but whether a spare cucumber keeps is unknown, not assumed',
     b.find(r => r.id === 'cucumber').unknown, true);
  is('a counted pack is phrased in units, not pounds',
     b.find(r => r.id === 'cucumber').label, 'Leaves 1 extra');

  /* the prices gave a second, independent check on portions */
  const salmon = JSON.parse(require('fs').readFileSync(__dirname + '/../data/costco.json','utf8'))
    .meals.find(m => m.id === 'salmon-with-sweet-potatoes-green-beans-corn');
  is('2 lb of a 3 lb salmon bag is two thirds, not the whole bag',
     salmon.uses.find(u => u.pack === 'frozen-salmon-fillets').portion, 0.6667);
  /* the salmon line itself is exact: 2 lb at $9.99 */
  is('the weight-priced line is exact',
     salmon.uses.find(u => u.pack === 'frozen-salmon-fillets').cost, 19.98);
  /* the meal total carries a few cents from frozen veg, where amounts are in
     cups and prices per lb, so those lines fall back to portion x pack price */
  is('and the meal total lands within 50c of the source',
     Math.abs(salmon.computedPrice - salmon.price) < 0.5, true);
}

/* ---- leftover notes come from the source, not from arithmetic ---- */
console.log('\nLeftover notes are quoted, not computed');
{
  const real = E.index(JSON.parse(require('fs').readFileSync(__dirname + '/../data/costco.json','utf8')));
  const hand = ['pork-tenderloin-tacos-with-corn-salsa', 'turkey-chili-with-rice-beans-corn',
                'lentil-bolognese-with-spaghetti-carrots-peas'];
  const notes = E.leftoverNotes(hand, real);
  is('only the curated ones surface', notes.map(n => `${n.name}: ${n.note}`),
     ['Pork Tenderloin: freeze 1 tenderloin for a later meal',
      'Ground Turkey, 93% Lean: 1.5 lb left']);
  is('no staple sneaks in', notes.some(n => /Pasta|Rice|Tomatoes/.test(n.name)), false);
  is('the tenderloin is known to keep', notes[0].keeps, true);
}
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
