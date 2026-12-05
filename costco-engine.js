/* Costco mode — the cost, overlap and list maths.

   Pure functions over a {packs, meals} dataset and a hand of meal ids. No DOM,
   no stored state, no network: given the same inputs it returns the same
   numbers, so it can be tested on its own and is cheap to call on every deal.

   The one rule that shapes everything: you buy whole packs. Three meals each
   wanting a third of a 6 lb bag of thighs cost one bag between them, not three
   thirds of one, which is why a second meal sharing a pack can be nearly free. */
(function (root) {
'use strict';

function index(data) {
  var byPack = {}, byMeal = {};
  (data.packs || []).forEach(function (p) { byPack[p.id] = p; });
  (data.meals || []).forEach(function (m) { byMeal[m.id || m.name] = m; });
  return { packs: byPack, meals: byMeal, data: data };
}

/* A meal's claim on a pack. An explicit portion wins; otherwise one share of
   whatever the pack says it covers; otherwise assume the meal wants it all. */
function portionOf(use, pack) {
  if (use.portion != null) return use.portion;
  if (pack && pack.covers > 0) return 1 / pack.covers;
  return 1;
}

function mealOf(idx, ref) {
  return typeof ref === 'string' ? idx.meals[ref] : ref;
}

/* Sum every claim on each pack across a hand.
   `includeMixins` decides whether ticked enhancements are counted too. */
function demand(hand, idx, ticked, includeMixins) {
  var out = {};
  hand.forEach(function (ref) {
    var meal = mealOf(idx, ref);
    if (!meal) return;
    var mealKey = meal.id || meal.name;

    (meal.uses || []).forEach(function (u) {
      var p = idx.packs[u.pack];
      if (!p) return;
      out[u.pack] = (out[u.pack] || 0) + portionOf(u, p);
    });

    if (!includeMixins) return;
    (meal.mixins || []).forEach(function (x, i) {
      if (!x.pack) return;
      if (!isTicked(ticked, mealKey, i, x)) return;
      var p = idx.packs[x.pack];
      if (!p) return;
      out[x.pack] = (out[x.pack] || 0) + portionOf(x, p);
    });
  });
  return out;
}

function isTicked(ticked, mealKey, i, mixin) {
  if (!ticked) return !!mixin.default;
  var k = mealKey + '#' + i;
  return Object.prototype.hasOwnProperty.call(ticked, k) ? !!ticked[k] : !!mixin.default;
}

/* Whole packs you must actually buy. */
function packsNeeded(demandMap) {
  var out = {};
  Object.keys(demandMap).forEach(function (id) {
    out[id] = Math.ceil(demandMap[id] - 1e-9);
  });
  return out;
}

/* Not every pack has a pack price. Pork is sold by weight and cheese is
   priced per cup, so for those "one whole pack" is the wrong unit and
   p.price is absent. Charging zero would quietly flatter every total, so
   they are charged at what the hand's own amounts cost, which the data
   carries on each use. Four of the 47 packs are like this, and 37 of the
   90 meals touch one, so it is not a rounding matter. */
function looseCost(hand, idx, packId) {
  var t = 0;
  hand.forEach(function (ref) {
    var meal = mealOf(idx, ref);
    if (!meal) return;
    (meal.uses || []).forEach(function (u) {
      if (u.pack === packId && typeof u.cost === 'number') t += u.cost;
    });
  });
  return t;
}

function priceOf(hand, idx, id, count) {
  var p = idx.packs[id];
  if (!p) return 0;
  if (typeof p.price === 'number') return p.price * count;
  return looseCost(hand, idx, id);
}

function sumPacks(hand, idx, needed) {
  return Object.keys(needed).reduce(function (t, id) {
    return t + priceOf(hand, idx, id, needed[id]);
  }, 0);
}

/* True when a pack is charged by amount rather than by the pack, so the
   UI can say so instead of implying a whole-pack buy. */
function soldLoose(idx, id) {
  var p = idx.packs[id];
  return !!p && typeof p.price !== 'number';
}

/* What the Costco run costs, before any enhancement is ticked. */
function costcoCost(hand, idx) {
  return sumPacks(hand, idx, packsNeeded(demand(hand, idx, null, false)));
}

/* What the ticked enhancements add ON TOP of the run. A mixin pointing at a
   pack the run already buys adds nothing — that is the bulk payoff, and it
   falls out of the arithmetic rather than needing a special case. */
function enhancementCost(hand, idx, ticked) {
  var base = packsNeeded(demand(hand, idx, ticked, false));
  var all  = packsNeeded(demand(hand, idx, ticked, true));
  var extra = sumPacks(hand, idx, all) - sumPacks(hand, idx, base);

  hand.forEach(function (ref) {
    var meal = mealOf(idx, ref);
    if (!meal) return;
    var mealKey = meal.id || meal.name;
    (meal.mixins || []).forEach(function (x, i) {
      if (x.pack) return;                        /* pack mixins counted above */
      if (!isTicked(ticked, mealKey, i, x)) return;
      extra += typeof x.price === 'number' ? x.price : 0;
    });
  });
  return extra;
}

function tripCost(hand, idx, ticked) {
  var run = costcoCost(hand, idx);
  var ext = enhancementCost(hand, idx, ticked);
  return { costco: round(run), enhancements: round(ext), total: round(run + ext) };
}

/* What this card actually adds, given the rest of the hand. */
function marginalCost(hand, ref, idx, ticked) {
  var key = (mealOf(idx, ref) || {}).id;
  var without = hand.filter(function (r) {
    return (typeof r === 'string' ? r : (r.id || r.name)) !== (typeof ref === 'string' ? ref : key);
  });
  return round(tripCost(hand, idx, ticked).total - tripCost(without, idx, ticked).total);
}

/* How much of a meal's shopping the hand is already buying, 0..1.
   This is what the variety <-> efficiency dial scales. */
function overlapShare(meal, hand, idx) {
  var uses = (meal.uses || []).filter(function (u) { return idx.packs[u.pack]; });
  if (!uses.length) return 0;

  var have = demand(hand, idx, null, false);
  var covered = 0, total = 0;
  uses.forEach(function (u) {
    var p = idx.packs[u.pack];
    var want = portionOf(u, p);
    total += want;
    var slack = Math.max(0, Math.ceil(have[u.pack] || 0) - (have[u.pack] || 0));
    covered += Math.min(want, slack);           /* room left in packs already bought */
  });
  return total ? covered / total : 0;
}

function nightsCovered(hand, idx) {
  return hand.reduce(function (n, ref) {
    var m = mealOf(idx, ref);
    return n + (m && m.nights != null ? m.nights : 2);
  }, 0);
}

/* Three sections, in the order you shop them. */
function groceryList(hand, idx, ticked) {
  var required = packsNeeded(demand(hand, idx, ticked, false));
  var wantedBy = {};

  hand.forEach(function (ref) {
    var meal = mealOf(idx, ref);
    if (!meal) return;
    (meal.uses || []).forEach(function (u) {
      (wantedBy[u.pack] = wantedBy[u.pack] || []).push(meal.name);
    });
  });

  var run = Object.keys(required).map(function (id) {
    var p = idx.packs[id] || { name: id };
    return { id: id, name: p.name, size: p.size, aisle: p.aisle || 'Other',
             qty: required[id], price: round(priceOf(hand, idx, id, required[id])),
             loose: soldLoose(idx, id), unitPrice: p.unitPrice,
             forMeals: wantedBy[id] || [] };
  }).sort(byAisleThenName);

  var enhancements = [];
  hand.forEach(function (ref) {
    var meal = mealOf(idx, ref);
    if (!meal) return;
    var mealKey = meal.id || meal.name;
    (meal.mixins || []).forEach(function (x, i) {
      if (!isTicked(ticked, mealKey, i, x)) return;
      if (x.pack) {
        var p = idx.packs[x.pack];
        if (!p) return;
        /* Required somewhere in the hand? Then it is already in the cart, and
           saying so beats dropping the line — ticking must never do nothing. */
        var alreadyBought = !!required[x.pack];
        enhancements.push({ id: x.pack, name: p.name, size: p.size,
                            forMeal: meal.name, note: x.note,
                            price: alreadyBought ? 0 : round(p.price || 0),
                            alreadyInCart: alreadyBought });
      } else {
        enhancements.push({ name: x.name, forMeal: meal.name, note: x.note,
                            store: x.store, price: round(x.price || 0),
                            alreadyInCart: false });
      }
    });
  });

  var staples = {};
  hand.forEach(function (ref) {
    var meal = mealOf(idx, ref);
    if (!meal) return;
    (meal.alsoNeeds || meal.notable || []).forEach(function (s) {
      var k = String(s).trim().toLowerCase();
      if (k) (staples[k] = staples[k] || { name: String(s).trim(), forMeals: [] })
               .forMeals.push(meal.name);
    });
  });

  return {
    costco: run,
    enhancements: enhancements,
    staples: Object.keys(staples).sort().map(function (k) { return staples[k]; }),
    totals: tripCost(hand, idx, ticked)
  };
}


/* ---------------------------------------------------------------- the extra

   Surplus from a pack is stock, not loss. A 6 lb bag of thighs covers three
   meals whether or not this fortnight cooks three, so what is left over is
   there for an unplanned meal later — which is exactly what the source means
   when it says "freeze extra for a later meal".

   coverage is a property of the INGREDIENT at a given meal's portion size,
   so it reads the same whether or not the current hand exploits it.         */

function coverage(meal, packId, idx) {
  var use = (meal.uses || []).filter(function (u) { return u.pack === packId; })[0];
  if (!use) return 0;
  if (use.covers) return use.covers;
  var p = idx.packs[packId];
  return Math.round(1 / portionOf(use, p)) || 1;
}

/* For each pack the plan buys: how much is used, and how much is left over.
   `keeps` on the pack says whether that extra actually survives. Each row
   carries the sentence to show, so the wording stays in one place. */
function extra(hand, idx, ticked) {
  var dem = demand(hand, idx, ticked, false);
  var need = packsNeeded(dem);
  var out = [];
  Object.keys(need).forEach(function (id) {
    var p = idx.packs[id] || { name: id };
    var spare = need[id] - dem[id];
    if (spare <= 0.001) return;
    var oneMeal = smallestPortion(hand, idx, id);
    var extraMeals = oneMeal ? Math.floor(spare / oneMeal + 1e-9) : 0;
    out.push({
      id: id, name: p.name, size: p.size,
      extraPacks: Math.round(spare * 100) / 100,
      extraMeals: extraMeals,
      label: extraLabel(p, spare, extraMeals),
      keeps: p.keeps === true,
      unknown: p.keeps == null
    });
  });
  return out.sort(function (a, b) { return b.extraMeals - a.extraMeals; });
}

/* "Leaves 1 lb extra" where the pack states a weight, otherwise fall back to
   meals, then to packs. Never invent a unit the pack does not give. */
function extraLabel(pack, spare, extraMeals) {
  var lb = (pack.packLabel || pack.size || '').match(/([\d.]+)\s*lb/);
  if (lb) {
    var amount = spare * +lb[1];
    return 'Leaves ' + trim(amount) + ' lb extra';
  }
  var ct = (pack.packLabel || pack.size || '').match(/([\d.]+)[- ](?:pack|count)/);
  if (ct) {
    var n = Math.round(spare * +ct[1]);
    if (n >= 1) return 'Leaves ' + n + ' extra';
  }
  if (extraMeals >= 1) return 'Leaves enough for ' + extraMeals +
                              (extraMeals === 1 ? ' more meal' : ' more meals');
  return 'Leaves ' + trim(spare) + ' of a pack extra';
}

function trim(n) {
  return (Math.round(n * 100) / 100).toString().replace(/\.00?$/, '');
}

function smallestPortion(hand, idx, packId) {
  var best = 0;
  hand.forEach(function (ref) {
    var meal = mealOf(idx, ref);
    if (!meal) return;
    (meal.uses || []).forEach(function (u) {
      if (u.pack !== packId) return;
      var v = portionOf(u, idx.packs[packId]);
      if (!best || v < best) best = v;
    });
  });
  return best;
}

/* The source curates which leftovers are worth mentioning — all of them sit on
   drivers (tenderloin, shrimp, beef), never on staples. Quote those rather
   than computing fractions, which would report 7/8 of a pasta pack as news. */
function leftoverNotes(hand, idx) {
  var seen = {}, out = [];
  hand.forEach(function (ref) {
    var meal = mealOf(idx, ref);
    if (!meal) return;
    (meal.uses || []).forEach(function (u) {
      if (!u.leftover || seen[u.pack + u.leftover]) return;
      seen[u.pack + u.leftover] = 1;
      var p = idx.packs[u.pack] || { name: u.pack };
      out.push({ pack: u.pack, name: p.name, note: u.leftover, keeps: p.keeps === true });
    });
  });
  return out;
}

function byAisleThenName(a, b) {
  return a.aisle.localeCompare(b.aisle) || a.name.localeCompare(b.name);
}

function round(n) { return Math.round(n * 100) / 100; }

var api = { index: index, demand: demand, packsNeeded: packsNeeded,
            coverage: coverage, extra: extra, leftoverNotes: leftoverNotes,
            tripCost: tripCost, marginalCost: marginalCost,
            overlapShare: overlapShare, nightsCovered: nightsCovered,
            groceryList: groceryList, portionOf: portionOf,
            soldLoose: soldLoose };

if (typeof module !== 'undefined' && module.exports) module.exports = api;
else root.CostcoEngine = api;

})(typeof self !== 'undefined' ? self : this);
