/* Food Poker — all app logic. No build step, no dependencies.
   State lives in localStorage under one key so export/import is a single blob. */
(function () {
'use strict';

var KEY = 'foodpoker.v1';
/* The pantry is deliberately session-scoped: what's in the fridge changes,
   and a stale list would quietly skew every deal. sessionStorage survives a
   reload but clears when the tab (or the installed app) closes. */
var PANTRY_KEY = 'foodpoker.pantry';
var HAVE_KEY   = 'foodpoker.costco.have';
var QTY_KEY    = 'foodpoker.costco.qty';
var WANT_KEY   = 'foodpoker.costco.want';

var EFFORT_LABEL     = ['', '15 minutes', 'Easy', 'Some work', 'A project', 'An event'];
var INDULGENCE_LABEL = ['', 'Virtuous', 'Balanced', 'Middle', 'Rich', 'Full send'];

/* Kitchen groups, in the order they appear in the picker. Protein and dairy
   lead because they are what a week's cooking actually hinges on. */
var PANTRY_GROUPS = [
  { id: 'protein', name: 'Protein' },
  { id: 'dairy',   name: 'Dairy' },
  { id: 'produce', name: 'Produce' },
  { id: 'grains',  name: 'Grains & bread' },
  { id: 'cans',    name: 'Cans, jars & sauces' },
  { id: 'spices',  name: 'Spices & seasonings' },
  { id: 'other',   name: 'Everything else' }
];

/* Ordered substring rules — first match wins, so the compound names that
   would otherwise be mis-filed come first. "Butternut squash" must beat
   dairy's "butter", "Chickpeas" must beat produce's "pea", "Sourdough"
   must beat dairy's "sour cream", "Rice vinegar" must beat grains' "rice". */
var PANTRY_RULES = [
  ['cans',    ['cream of chicken', 'cream of mushroom', 'coconut milk', 'san marzano',
               'tomato paste', 'rice vinegar', 'pickled ginger', 'chickpea']],
  ['dairy',   ['sour cream', 'evaporated milk']],
  ['produce', ['butternut']],
  ['grains',  ['sourdough']],
  ['spices',  ['brown sugar', 'poppy seed']],

  ['protein', ['ground beef', 'whole chicken', 'chicken', 'turkey', 'beef', 'pork',
               'bacon', 'pepperoni', 'sausage', 'lamb', 'salmon', 'tuna', 'fish',
               'shrimp', 'prawn', 'scallop', 'egg', 'tofu', 'tempeh', 'tobiko', 'anchov']],
  ['dairy',   ['cheddar', 'parmesan', 'mozzarella', 'gruy', 'american', 'cotija',
               'crema', 'feta', 'ricotta', 'mascarpone', 'butter', 'yogurt', 'yoghurt',
               'cheese', 'cream', 'milk']],
  ['produce', ['broccoli', 'kale', 'cabbage', 'carrot', 'potato', 'asparagus',
               'cucumber', 'avocado', 'onion', 'scallion', 'shallot', 'garlic',
               'ginger', 'lemon', 'lime', 'cilantro', 'basil', 'parsley', 'thyme',
               'sage', 'rosemary', 'mint', 'squash', 'zucchini', 'pea', 'tomato',
               'lettuce', 'spinach', 'mushroom', 'corn on', 'celery', 'apple']],
  ['grains',  ['basmati', 'jasmine', 'rice', 'quinoa', 'pasta', 'fettuccine',
               'spaghetti', 'noodle', 'panko', 'breadcrumb', 'tortilla', 'naan',
               'pita', 'bun', 'loaf', 'bread', 'dough', 'cracker', 'semolina',
               'flour', 'oats', 'couscous', 'barley', 'lentil']],
  ['cans',    ['soup', 'stock', 'broth', 'sauce', 'paste', 'ketchup', 'worcestershire',
               'marinara', 'mayo', 'tahini', 'caper', 'olive', 'oil', 'vinegar',
               'adobo', 'chipotle', 'pickle', 'wine', 'crisp', 'jam', 'canned',
               'salsa', 'beans']],
  ['spices',  ['masala', 'mustard', 'furikake', 'wasabi', 'nori', 'sugar', 'cumin',
               'paprika', 'cinnamon', 'turmeric', 'salt', 'pepper', 'spice', 'seed',
               'powder', 'chili flake', 'vanilla']]
];

function pantryGroupOf(label) {
  var s = String(label).toLowerCase();
  for (var i = 0; i < PANTRY_RULES.length; i++) {
    var words = PANTRY_RULES[i][1];
    for (var j = 0; j < words.length; j++) {
      if (s.indexOf(words[j]) > -1) return PANTRY_RULES[i][0];
    }
  }
  return 'other';
}

var $  = function (s, r) { return (r || document).querySelector(s); };
var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };

/* ================================================================
   State
   ================================================================ */

var state;

var DEFAULT_SETTINGS = {
  count: 5, adventure: 35, indulgence: 45,
  dateNight: false, deckView: 'list',
  /* Costco haul: five cards at two nights each covers ten of
     fourteen, and the target is a cold-start register figure — it falls
     a long way once the staples are ticked as already in the kitchen. */
  mode: 'week', meats: 3,
  deckGroup: 'type', deckSort: 'name', deckFilter: 'all', price: 45, efficiency: 50, tripTarget: 160
};

var pantry = {};

/* What the Costco list already has in the kitchen. Session-scoped on
   purpose: the staples are the same every trip, so a saved set would go
   stale and quietly drop things from the list. You re-tick instead. */
var cHave = {};

/* A hand-set quantity for one line of the run. Session-scoped like the
   on-hand ticks: the arithmetic should go back to being the arithmetic
   next time, not inherit last trip's "actually grab two". */
var cQty = {};

function loadQty() {
  try {
    var raw = sessionStorage.getItem(QTY_KEY);
    var p = raw ? JSON.parse(raw) : null;
    return p && typeof p === 'object' ? p : {};
  } catch (e) { return {}; }
}

function saveQty() {
  try { sessionStorage.setItem(QTY_KEY, JSON.stringify(cQty)); } catch (e) { /* private mode */ }
}

/* Meats you mean to buy, as opposed to ones you already own. Session
   scoped like the rest of the kitchen state: what you fancy this week is
   not what you will fancy next week. */
var cWant = {};

function loadWant() {
  try {
    var raw = sessionStorage.getItem(WANT_KEY);
    var p = raw ? JSON.parse(raw) : null;
    return p && typeof p === 'object' ? p : {};
  } catch (e) { return {}; }
}

function saveWant() {
  try { sessionStorage.setItem(WANT_KEY, JSON.stringify(cWant)); } catch (e) { /* private mode */ }
}

function loadHave() {
  try {
    var raw = sessionStorage.getItem(HAVE_KEY);
    var p = raw ? JSON.parse(raw) : null;
    return p && typeof p === 'object' ? p : {};
  } catch (e) { return {}; }
}

function saveHave() {
  try { sessionStorage.setItem(HAVE_KEY, JSON.stringify(cHave)); } catch (e) { /* private mode */ }
}

function loadPantry() {
  try {
    var raw = sessionStorage.getItem(PANTRY_KEY);
    var p = raw ? JSON.parse(raw) : null;
    return p && typeof p === 'object' ? p : {};
  } catch (e) { return {}; }
}

function savePantry() {
  try { sessionStorage.setItem(PANTRY_KEY, JSON.stringify(pantry)); } catch (e) { /* private mode */ }
}

function newId() {
  return 'm' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
}

function freshState() {
  return {
    v: 1,
    meals: SEED_MEALS.map(function (m) {
      return {
        id: newId(),
        name: m.name,
        effort: m.effort,
        indulgence: m.indulgence,
        health: m.health,
        rating: m.rating,
        chips: (m.chips || []).slice(0, 3),
        notable: (m.notable || []).slice(),
        dateNight: !!m.dateNight
      };
    }),
    settings: Object.assign({}, DEFAULT_SETTINGS),
    hand: [],
    checked: {},
    history: [],
    cHand: [], cTicked: {}, cRatings: {}
  };
}

function normalize(s) {
  s.settings = Object.assign({}, DEFAULT_SETTINGS, s.settings);
  s.hand    = Array.isArray(s.hand) ? s.hand : [];
  s.checked = s.checked && typeof s.checked === 'object' ? s.checked : {};
  s.history = Array.isArray(s.history) ? s.history : [];
  s.cHand    = Array.isArray(s.cHand) ? s.cHand : [];
  s.cTicked  = s.cTicked  && typeof s.cTicked  === 'object' ? s.cTicked  : {};
  delete s.cHave;      /* on-hand ticks are per session, never carried over */
  s.cRatings = s.cRatings && typeof s.cRatings === 'object' ? s.cRatings : {};
  delete s.pantry;   /* pre-session-scope backups carried one; it is not saved now */

  /* Write-ins used to live only in the hand. They are kept meals now, so
     promote any that a previous version left stranded there. */
  s.hand.forEach(function (slot) {
    if (!slot.writeIn) return;
    var name = String(slot.writeIn.name || '').trim();
    if (name) {
      var meal = mealByName(s.meals, name);
      if (!meal) { meal = makeMeal(name, slot.writeIn.notable); s.meals.push(meal); }
      slot.mealId = meal.id;
      slot.locked = true;
    }
    delete slot.writeIn;
  });
  s.hand = s.hand.filter(function (slot) { return !!slot.mealId; });

  return s;
}

function load() {
  var raw = null;
  try { raw = localStorage.getItem(KEY); } catch (e) { /* private mode */ }
  if (!raw) return freshState();
  try {
    var s = JSON.parse(raw);
    if (!s || !Array.isArray(s.meals)) return freshState();
    return normalize(s);
  } catch (e) {
    return freshState();
  }
}

function save() {
  try { localStorage.setItem(KEY, JSON.stringify(state)); } catch (e) { /* quota / private mode */ }
}

function mealById(id) {
  for (var i = 0; i < state.meals.length; i++) if (state.meals[i].id === id) return state.meals[i];
  var ci = costcoIndex();
  return (ci && ci.meals[id]) || null;
}

/* A meal you write in is kept, so it is an ordinary deck meal from the
   moment you add it — the hand only ever holds deck cards. */
function makeMeal(name, notable) {
  return {
    id: newId(), name: name,
    effort: 2, indulgence: 3, health: 60, rating: 4,
    chips: [], notable: notable || [], dateNight: false
  };
}

function mealByName(meals, name) {
  var n = String(name).trim().toLowerCase();
  for (var i = 0; i < meals.length; i++) {
    if (String(meals[i].name).trim().toLowerCase() === n) return meals[i];
  }
  return null;
}

/* Hand slots can outlive the meals they point at (deleted from the deck). */
function liveHand() {
  return theHand().filter(function (slot) { return !!mealById(slot.mealId); });
}

/* ================================================================
   Pantry — what you already have
   ================================================================ */

function key(str) { return String(str).trim().toLowerCase(); }

/* Every distinct ingredient in the deck, most widely used first. */
function pantryIndex() {
  var map = {};
  state.meals.forEach(function (meal) {
    meal.notable.forEach(function (raw) {
      var label = String(raw).trim();
      if (!label) return;
      var k = key(label);
      if (!map[k]) map[k] = { key: k, label: label, count: 0 };
      map[k].count++;
    });
  });
  return Object.keys(map).map(function (k) { return map[k]; })
    .sort(function (a, b) { return b.count - a.count || a.label.localeCompare(b.label); });
}

function pantryCount() { return Object.keys(pantry).length; }

/* How much of a meal you can already cover. */
function haveCount(meal) {
  var n = 0;
  (meal.notable || []).forEach(function (raw) { if (pantry[key(raw)]) n++; });
  return n;
}

/* ================================================================
   The deal
   ================================================================ */

/* Three inputs shape the odds:

   Vibe      slides a target effort from 1..5 and prefers cards near it.
   Dial      sets a ceiling on indulgence. Cards above the ceiling are
             effectively out of the deck; sliding right raises it, which is
             what "introduces the less healthy options". Sliding all the way
             right also softly fades the most virtuous cards so the week
             actually feels different — it never removes them.
   Pantry    boosts meals you can already mostly cover, up to 3x for one you
             have everything for. It only applies once you've marked
             something, and it never rules a meal out.                       */
function weightFor(meal, o) {
  var targetEffort = 1 + (o.adventure / 100) * 4;
  var ceiling      = 1 + (o.indulgence / 100) * 4;

  var sigma = 1.35;
  var d = meal.effort - targetEffort;
  var w = Math.exp(-(d * d) / (2 * sigma * sigma));

  var over = meal.indulgence - (ceiling + 0.6);
  if (over > 0) w *= Math.exp(-(over * over) * 2.2);

  var under = (ceiling - 1.2) - meal.indulgence;
  if (under > 0) w *= 1 / (1 + 0.35 * under);

  w *= 0.6 + (meal.rating / 5) * 0.8;

  if (o.usePantry && meal.notable.length) {
    w *= 1 + (haveCount(meal) / meal.notable.length) * 2;
  }

  var seen = o.history.indexOf(meal.id);
  if (seen > -1) w *= Math.min(1, 0.22 + 0.16 * seen);

  return Math.max(w, 0.0005);
}

function dealOpts() {
  return {
    adventure: state.settings.adventure,
    indulgence: state.settings.indulgence,
    history: state.history,
    usePantry: pantryCount() > 0
  };
}

function pickWeighted(pool, used, opts, scorer) {
  var cands = pool.filter(function (m) { return !used.has(m.id); });
  if (!cands.length) return null;

  var weights = cands.map(function (m) { return scorer(m, opts); });
  var total = weights.reduce(function (a, b) { return a + b; }, 0);
  if (!(total > 0)) return cands[Math.floor(Math.random() * cands.length)];

  var r = Math.random() * total;
  for (var i = 0; i < cands.length; i++) {
    r -= weights[i];
    if (r <= 0) return cands[i];
  }
  return cands[cands.length - 1];
}

/* Date night wants the big, involved, well-loved stuff regardless of the
   dials — and regardless of the pantry, since you're shopping for it anyway. */
function dateScore(meal, o) {
  var w = 1 + meal.effort * 0.9;
  w *= 0.5 + (meal.rating / 5);
  var seen = o.history.indexOf(meal.id);
  if (seen > -1) w *= Math.min(1, 0.2 + 0.16 * seen);
  return Math.max(w, 0.001);
}

function drawDateNight(used, opts) {
  var special = state.meals.filter(function (m) { return m.dateNight; });
  var pick = pickWeighted(special, used, opts, dateScore);
  if (pick) return pick;
  /* No cards flagged for date night (or all already in the hand) —
     fall back to the most involved thing left. */
  return pickWeighted(state.meals, used, opts, dateScore);
}

function deal() {
  if (isCostco()) return dealCostco();

  var s = state.settings;
  var opts = dealOpts();

  var kept = liveHand().filter(function (slot) { return slot.locked; });
  var used = new Set(kept.map(function (slot) { return slot.mealId; }));

  var out = kept.filter(function (slot) { return !slot.isDate; });

  var guard = 0;
  while (out.length < s.count && guard++ < 200) {
    var pick = pickWeighted(state.meals, used, opts, weightFor);
    if (!pick) break;
    used.add(pick.id);
    out.push({ mealId: pick.id, locked: false, isDate: false });
  }

  if (s.dateNight) {
    var heldDate = kept.filter(function (slot) { return slot.isDate; })[0];
    if (heldDate) {
      out.push(heldDate);
    } else {
      var dn = drawDateNight(used, opts);
      if (dn) { used.add(dn.id); out.push({ mealId: dn.id, locked: false, isDate: true }); }
    }
  }

  state.hand = out;
  remember(out);
  save();
  renderHand(true);
  renderList();

  var short = out.filter(function (x) { return !x.isDate; }).length < s.count;
  hint(short
    ? 'Dealt ' + out.length + ' — the deck ran out under these settings.'
    : summaryText());
}

/* Redraws one slot and swaps only that card's DOM node, so the rest of the
   hand neither re-renders nor re-animates. */
function rerollSlot(slot, slotEl) {
  var used = new Set(theHand().map(function (x) { return x.mealId; }));
  var pick;

  if (isCostco()) {
    var idx = costcoIndex();
    var o = costcoOpts(idx);
    /* Weighed against the rest of the hand, so a swap can ride along on
       packs the other cards already buy. */
    o.soFar = handMeals(slot);
    setMeatState(o);
    pick = pickWeighted(withinBudget(used, o, 1), used, o, costcoWeight);
  } else {
    var opts = dealOpts();
    pick = slot.isDate ? drawDateNight(used, opts)
                       : pickWeighted(state.meals, used, opts, weightFor);
  }
  if (!pick) { toast('Nothing left to swap in'); return; }

  slot.mealId = pick.id;
  slot.locked = false;

  var fresh = buildSlot(slot);
  fresh.classList.add('anim-swap');
  slotEl.replaceWith(fresh);

  remember([slot]);
  save();
  renderList();
  renderTrip();
}

/* Recently dealt meals get down-weighted so weeks don't rhyme. */
function remember(slots) {
  slots.forEach(function (slot) {
    var i = state.history.indexOf(slot.mealId);
    if (i > -1) state.history.splice(i, 1);
    state.history.unshift(slot.mealId);
  });
  state.history = state.history.slice(0, 12);
}

/* ================================================================
   Small helpers
   ================================================================ */

function healthColor(score) {
  return 'hsl(' + Math.round((Math.max(0, Math.min(100, score)) / 100) * 130) + ' 60% 42%)';
}

function starRow(n, cls) {
  var out = '';
  for (var i = 1; i <= 5; i++) out += '<span class="' + (i <= n ? '' : (cls || 'off')) + '">&#9733;</span>';
  return out;
}

function esc(str) {
  return String(str).replace(/[&<>"']/g, function (c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
  });
}

function nameClass(name) {
  if (name.length > 26) return 'card-name xlong';
  if (name.length > 15) return 'card-name long';
  return 'card-name';
}

var toastTimer;
function toast(msg) {
  var el = $('#toast');
  el.textContent = msg;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(function () { el.hidden = true; }, 2000);
}

function hint(msg) { $('#dealHint').textContent = msg; }

function summaryText() {
  var s = state.settings;
  var n = pantryCount();
  return s.count + ' meals' + (s.dateNight ? ' + date night' : '') +
         (n ? ' · favoring what you have' : ' · tap a card to flip it');
}

function vibeLabel(v) {
  if (v < 16) return 'Bare minimum';
  if (v < 36) return 'Easy week';
  if (v < 65) return 'Balanced';
  if (v < 85) return "Let's cook";
  return 'Chef mode';
}

function dialLabel(v) {
  if (v < 13) return 'Squeaky clean';
  if (v < 33) return 'Healthy';
  if (v < 56) return 'Mostly good';
  if (v < 79) return 'Loosening up';
  return 'Full send';
}

/* ================================================================
   The card itself — shared by the hand and the deck's card view
   ================================================================ */

function cardEl(meal, isDate) {
  if (meal.costco) return costcoCardEl(meal);
  var have = haveCount(meal);
  var el = document.createElement('div');
  el.className = 'card';
  el.setAttribute('role', 'button');
  el.setAttribute('tabindex', '0');
  el.setAttribute('aria-label', meal.name + ', tap to flip');

  el.innerHTML =
    '<div class="face front">' +
      '<div class="front-pad">' +
        '<div class="card-top">' +
          (isDate ? '<span class="badge date">Date night</span>'
                  : '<span class="badge">' + esc(EFFORT_LABEL[meal.effort]) + '</span>') +
          '<span class="health-dot" style="background:' + healthColor(meal.health) + '" ' +
            'title="Health score">' + meal.health + '</span>' +
        '</div>' +
        '<div class="' + nameClass(meal.name) + '">' + esc(meal.name) + '</div>' +
        '<div class="card-foot">' +
          '<span class="stars">' + starRow(meal.rating) + '</span>' +
          '<span class="flip-hint">flip &#8635;</span>' +
        '</div>' +
      '</div>' +
    '</div>' +
    '<div class="face back"><div class="back-inner">' +
      '<div class="back-title">' + esc(meal.name) + '</div>' +
      '<div class="metric">' +
        '<div class="metric-row"><span>Health</span><span>' + meal.health + '/100</span></div>' +
        '<div class="bar"><i style="width:' + meal.health + '%;background:' +
          healthColor(meal.health) + '"></i></div>' +
      '</div>' +
      '<div class="metric">' +
        '<div class="metric-row"><span>Indulgence</span><span>' +
          esc(INDULGENCE_LABEL[meal.indulgence]) + '</span></div>' +
        '<div class="bar"><i style="width:' + (meal.indulgence / 5) * 100 +
          '%;background:#d8543f"></i></div>' +
      '</div>' +
      (meal.chips.length
        ? '<div class="chips">' + meal.chips.map(function (c) {
            return '<span class="chip">' + esc(c) + '</span>'; }).join('') + '</div>'
        : '') +
      '<div class="need-title">Pick up</div>' +
      (have ? '<div class="have-note">You have ' + have + ' of ' + meal.notable.length + '</div>' : '') +
      (meal.notable.length
        ? '<ul class="needs">' + meal.notable.map(function (n) {
            return '<li class="' + (pantry[key(n)] ? 'have' : '') + '">' +
                   esc(n) + '</li>'; }).join('') + '</ul>'
        : '<p class="needs-none">Nothing special.</p>') +
    '</div></div>';

  function flip() { el.classList.toggle('flipped'); }
  el.addEventListener('click', flip);
  el.addEventListener('keydown', function (e) {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); flip(); }
  });

  return el;
}

/* ================================================================
   Render — the hand
   ================================================================ */

function buildSlot(slot) {
  var meal = mealById(slot.mealId);
  var slotEl = document.createElement('div');
  slotEl.className = 'slot' + (slot.locked ? ' locked' : '');

  var card = cardEl(meal, slot.isDate);
  slotEl.appendChild(card);
  card.addEventListener('pricetier', function (e) {
    retierSlot(slot, slotEl, e.detail);
  });

  var tools = document.createElement('div');
  tools.className = 'slot-tools';
  tools.innerHTML =
    '<button class="tool' + (slot.locked ? ' on' : '') + '" data-act="lock">' +
      (slot.locked ? 'Locked' : 'Lock') + '</button>' +
    '<button class="tool" data-act="reroll" aria-label="Swap out ' + esc(meal.name) + '">Swap</button>' +
    '<button class="tool" data-act="remove" aria-label="Remove ' + esc(meal.name) + '">Drop</button>';
  slotEl.appendChild(tools);

  var lockBtn = $('[data-act=lock]', tools);
  lockBtn.setAttribute('aria-label', (slot.locked ? 'Unlock ' : 'Lock ') + meal.name);

  /* Lock flips in place — no re-render, so nothing animates. */
  lockBtn.addEventListener('click', function () {
    slot.locked = !slot.locked;
    slotEl.classList.toggle('locked', slot.locked);
    lockBtn.classList.toggle('on', slot.locked);
    lockBtn.textContent = slot.locked ? 'Locked' : 'Lock';
    lockBtn.setAttribute('aria-label', (slot.locked ? 'Unlock ' : 'Lock ') + meal.name);
    save();
  });

  $('[data-act=reroll]', tools).addEventListener('click', function () {
    rerollSlot(slot, slotEl);
  });

  $('[data-act=remove]', tools).addEventListener('click', function () {
    slotEl.classList.add('anim-drop');
    setTimeout(function () {
      var i = theHand().indexOf(slot);
      if (i > -1) theHand().splice(i, 1);
      slotEl.remove();
      save();
      $('#handEmpty').hidden = theHand().length > 0;
      renderList();
      renderTrip();
    }, 190);
  });

  return slotEl;
}

function renderHand(animate) {
  var wrap = $('#hand');
  var hand = liveHand();
  if (hand.length !== theHand().length) { setHand(hand); save(); }

  /* Keep any flipped cards flipped when we re-render for a non-deal reason. */
  var wasFlipped = $$('#hand .card').map(function (c) { return c.classList.contains('flipped'); });

  $('#handEmpty').hidden = hand.length > 0;
  wrap.innerHTML = '';

  hand.forEach(function (slot, i) {
    var slotEl = buildSlot(slot);
    if (animate) {
      slotEl.classList.add('anim-deal');
      slotEl.style.animationDelay = (i * 45) + 'ms';
    } else if (wasFlipped[i]) {
      $('.card', slotEl).classList.add('flipped');
    }
    wrap.appendChild(slotEl);
  });

  /* Write-ins are a week-mode idea: the Costco deck is the dataset, and a
     meal off it would have no packs, so no cost and no leftovers. */
  if (!isCostco()) wrap.appendChild(writeInPlaceholder());
}

/* An always-present slot at the end of the hand, for a meal you already
   know you want. What you write in is kept, so it can be dealt later. */
function writeInPlaceholder() {
  var el = document.createElement('div');
  el.className = 'slot slot-add';
  var btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'add-card';
  btn.innerHTML = '<span class="add-plus" aria-hidden="true">+</span>' +
                  '<span class="add-label">Write in a meal</span>';
  btn.addEventListener('click', openWriteIn);
  el.appendChild(btn);
  return el;
}

/* ================================================================
   Render — the pantry picker
   ================================================================ */

/* The tile is a summary and a way in; all the ticking happens in the sheet. */
function renderPantryTile() {
  var on = pantryIndex().filter(function (it) { return pantry[it.key]; });
  $('#pantryVal').textContent = on.length ? on.length + ' on hand' : 'Nothing on hand';

  var summary = $('#pantrySummary');
  if (!on.length) {
    summary.textContent = 'Tick what you already have';
    summary.classList.add('is-empty');
    return;
  }
  summary.classList.remove('is-empty');
  var names = on.slice(0, 3).map(function (it) { return it.label; }).join(', ');
  summary.textContent = on.length > 3 ? names + ' +' + (on.length - 3) + ' more' : names;
}

function renderPantrySheet() {
  var q = $('#pantrySearch').value.trim().toLowerCase();
  var all = pantryIndex();
  if (q) all = all.filter(function (it) { return it.key.indexOf(q) > -1; });

  var wrap = $('#pantryGroups');
  wrap.innerHTML = '';

  if (!all.length) {
    wrap.innerHTML = '<p class="empty">' +
      (q ? 'Nothing matches “' + esc($('#pantrySearch').value.trim()) + '”.'
         : 'Add ingredients to your meals and they show up here.') + '</p>';
    return;
  }

  PANTRY_GROUPS.forEach(function (group) {
    /* alphabetical inside a group: you are looking for a known item, so
       predictable beats the index's most-used-first order */
    var items = all.filter(function (it) { return pantryGroupOf(it.label) === group.id; })
                   .sort(function (a, b) { return a.label.localeCompare(b.label); });
    if (!items.length) return;

    var on = items.filter(function (it) { return pantry[it.key]; }).length;

    var section = document.createElement('section');
    section.className = 'pantry-group';
    section.innerHTML =
      '<div class="pantry-group-head">' +
        '<h4>' + esc(group.name) + '</h4>' +
        '<span>' + (on ? on + ' of ' + items.length : items.length) + '</span>' +
      '</div>';

    var chips = document.createElement('div');
    chips.className = 'pantry';

    items.forEach(function (it) {
      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'pchip' + (pantry[it.key] ? ' on' : '');
      b.textContent = it.label;
      b.setAttribute('aria-pressed', pantry[it.key] ? 'true' : 'false');
      b.addEventListener('click', function () {
        if (pantry[it.key]) delete pantry[it.key];
        else pantry[it.key] = true;
        savePantry();
        b.classList.toggle('on', !!pantry[it.key]);
        b.setAttribute('aria-pressed', pantry[it.key] ? 'true' : 'false');
        $('.pantry-group-head span', section).textContent =
          (function () {
            var n = items.filter(function (x) { return pantry[x.key]; }).length;
            return n ? n + ' of ' + items.length : items.length;
          })();
        renderPantryTile();
      });
      chips.appendChild(b);
    });

    section.appendChild(chips);
    wrap.appendChild(section);
  });
}

/* Everything the pantry feeds is re-rendered on close, not per tick — the
   hand and the list are behind the sheet while it is open. */
function applyPantry() {
  renderPantryTile();
  renderHand(false);
  renderList();
  if (state.settings.deckView === 'cards') renderBank();
  hint(summaryText());
}

/* ================================================================
   Render — the deck
   ================================================================ */

/* Which deck the Deck tab is showing. In Costco mode the week deck is not
   what you are planning from, so browsing it there is misleading. */
function deckPool() {
  return isCostco() ? costcoMeals().slice() : state.meals.slice();
}

/* The deck is 90 meals in Costco mode, which is a wall without a way to
   cut it. Options differ by deck because the two carry different facts:
   a week meal has no type, cuisine or price, and a Costco meal has no
   date-night flag. */
var DECK_OPTS = {
  costco: {
    group: [['type', 'Category'], ['cuisine', 'Cuisine'], ['price', 'Price'],
            ['meat', 'Meat'], ['none', 'Nothing']],
    sort:  [['name', 'Name'], ['priceUp', 'Cheapest first'], ['priceDown', 'Dearest first'],
            ['prep', 'Quickest first'], ['health', 'Healthiest first']],
    filter:[['all', 'Everything'], ['t1', 'Under $15'], ['t2', '$15-20'], ['t3', 'Over $20'],
            ['meatless', 'Meatless'], ['freezes', 'Freezes well'], ['quick', '20 min or less']]
  },
  week: {
    group: [['none', 'Nothing'], ['effort', 'Effort'], ['rating', 'Rating']],
    sort:  [['name', 'Name'], ['rating', 'Best rated'], ['health', 'Healthiest first']],
    filter:[['all', 'Everything'], ['date', 'Date night'], ['quick', 'Quick ones']]
  }
};

function deckOpts() { return DECK_OPTS[isCostco() ? 'costco' : 'week']; }

/* A setting that means nothing in the deck you are looking at falls back
   to that deck's first option rather than silently matching nothing. */
function deckSetting(kind) {
  var want = state.settings['deck' + kind.charAt(0).toUpperCase() + kind.slice(1)];
  var opts = deckOpts()[kind];
  return opts.some(function (o) { return o[0] === want; }) ? want : opts[0][0];
}

function deckFilterFn(meal) {
  switch (deckSetting('filter')) {
    case 't1': return tierOf(meal) === 1;
    case 't2': return tierOf(meal) === 2;
    case 't3': return tierOf(meal) === 3;
    case 'meatless': return mealMeats(meal).length === 0;
    case 'freezes': return meal.freezes === 'yes';
    case 'quick': return (meal.prepMinutes || 99) <= 20 || meal.effort <= 2;
    case 'date': return !!meal.dateNight;
    default: return true;
  }
}

function deckSortFn(a, b) {
  switch (deckSetting('sort')) {
    case 'priceUp':   return a.price - b.price || a.name.localeCompare(b.name);
    case 'priceDown': return b.price - a.price || a.name.localeCompare(b.name);
    case 'prep':      return (a.prepMinutes || 99) - (b.prepMinutes || 99) ||
                             a.name.localeCompare(b.name);
    case 'health':    return b.health - a.health || a.name.localeCompare(b.name);
    case 'rating':    return ratingOf(b) - ratingOf(a) || a.name.localeCompare(b.name);
    default:          return a.name.localeCompare(b.name);
  }
}

/* Grouping has to drive the sort as well as the headings, or the groups
   fragment: sorted by name, the deck emitted a fresh heading every time
   the category happened to change - 77 of them across 30 categories.
   Price, effort and rating sort by their own order rather than by the
   label, so $ comes before $$ and five stars before one. */
function deckGroupKey(meal) {
  switch (deckSetting('group')) {
    case 'price':  return String(tierOf(meal));
    case 'effort': return String(meal.effort);
    case 'rating': return String(9 - ratingOf(meal));
    default:       return String(deckGroupOf(meal) || '').toLowerCase();
  }
}

function deckGroupOf(meal) {
  var idx = costcoIndex();
  switch (deckSetting('group')) {
    case 'type':    return meal.type || 'Other';
    case 'cuisine': return meal.cuisine || 'Other';
    case 'price':   return TIERS[tierOf(meal) - 1].glyph + '  ' + TIERS[tierOf(meal) - 1].band;
    case 'meat': {
      var m = mealMeats(meal);
      if (!m.length) return 'Meatless';
      return ((idx && idx.packs[m[0]]) || { name: m[0] }).name;
    }
    case 'effort':  return EFFORT_LABEL[meal.effort] || 'Other';
    case 'rating':  return ratingOf(meal) ? ratingOf(meal) + ' stars' : 'Not rated yet';
    default:        return null;
  }
}

function deckMatches() {
  var q = $('#bankSearch').value.trim().toLowerCase();
  var grouped = deckSetting('group') !== 'none';
  var list = deckPool().filter(deckFilterFn).sort(function (a, b) {
    if (grouped) {
      var ka = deckGroupKey(a), kb = deckGroupKey(b);
      if (ka !== kb) return ka < kb ? -1 : 1;
    }
    return deckSortFn(a, b);
  });
  if (!q) return list;
  /* Costco meals carry a type and a cuisine where week meals carry chips
     and a notable list, so search whichever the meal actually has. */
  return list.filter(function (m) {
    var hay = [m.name, m.type, m.cuisine]
      .concat(m.notable || [], m.chips || [],
              (m.uses || []).map(function (u) { return u.pack; }))
      .join(' ').toLowerCase();
    return hay.indexOf(q) > -1;
  });
}

function renderBank() {
  var list = deckMatches();
  var cards = state.settings.deckView === 'cards';

  var total = deckPool().length;
  $('#bankCount').textContent = total + (isCostco() ? ' Costco meals' : ' meals in the deck') +
    (list.length !== total ? ' · ' + list.length + ' showing' : '');
  syncDeckControls();

  /* [data-deck], not .seg-btn: the mode toggle shares that class, and the
     broader selector was stripping its highlight on every deck re-render. */
  $$('[data-deck]').forEach(function (b) {
    b.classList.toggle('is-on', b.getAttribute('data-deck') === state.settings.deckView);
  });

  /* Writing a meal into the Costco deck would give it no packs, so no cost
     and no leftovers. The deck there is the dataset, and it is read-only. */
  $('#addBtn').hidden = isCostco();

  var wrap = $('#bankList');
  wrap.className = 'bank-list' + (cards ? ' as-cards' : '');
  wrap.innerHTML = '';

  if (!list.length) {
    wrap.innerHTML = '<p class="empty">No matches.</p>';
    return;
  }

  /* Grouped, the deck reads as a menu rather than an inventory. The
     headings are drawn in source order of the sorted list, so the sort
     still decides what comes first inside each group and which group
     leads. */
  var seen = null;
  list.forEach(function (meal) {
    var g = deckGroupOf(meal);
    if (g !== null && g !== seen) {
      seen = g;
      var head = document.createElement('div');
      head.className = 'deck-head';
      head.textContent = g;
      wrap.appendChild(head);
    }
    wrap.appendChild(cards ? deckCard(meal) : deckRow(meal));
  });
}

function syncDeckControls() {
  var opts = deckOpts();
  [['Group', 'group'], ['Sort', 'sort'], ['Filter', 'filter']].forEach(function (d) {
    var el = $('#deck' + d[0]);
    var want = deckSetting(d[1]);
    var sig = opts[d[1]].map(function (o) { return o[0]; }).join(',');
    if (el.getAttribute('data-sig') !== sig) {
      el.setAttribute('data-sig', sig);
      el.innerHTML = opts[d[1]].map(function (o) {
        return '<option value="' + o[0] + '">' + esc(o[1]) + '</option>';
      }).join('');
    }
    el.value = want;
  });
}

/* The dataset's own facts, in the order you would scan them: type, name,
   then what it costs and how long it takes. Tapping opens the detail
   sheet rather than an editor, because none of it is yours to change. */
function costcoDeckRow(meal) {
  var row = document.createElement('button');
  row.type = 'button';
  row.className = 'bank-row';
  var rating = ratingOf(meal);
  /* Under a "CURRY" heading, every row saying CURRY is noise. */
  var showType = deckSetting('group') !== 'type';
  row.innerHTML =
    '<span class="bank-dot" style="background:' + healthColor(meal.health) + '"></span>' +
    '<span class="bank-main">' +
      (showType ? '<span class="bank-type">' + esc(meal.type || meal.cuisine || '') + '</span>' : '') +
      '<span class="bank-name">' + esc(meal.name) + '</span>' +
      '<span class="bank-meta">' + esc(meal.cuisine || '') +
        (meal.prepMinutes ? ' · ' + meal.prepMinutes + ' min' : '') +
        ' · $' + meal.price.toFixed(2) + '</span>' +
    '</span>' +
    (rating ? '<span class="bank-stars">' + starRow(rating) + '</span>' : '');
  row.addEventListener('click', function () { openMealSheet(meal, null); });
  return row;
}

function deckCard(meal) {
  var slotEl = document.createElement('div');
  slotEl.className = 'slot';
  slotEl.appendChild(cardEl(meal, meal.dateNight));

  /* A Costco card is already its own button into the detail sheet, and
     there is nothing on it to edit, so it gets no tools row. */
  if (meal.costco) return slotEl;

  var tools = document.createElement('div');
  tools.className = 'slot-tools';
  tools.innerHTML = '<button class="tool" data-act="edit" aria-label="Edit ' +
                    esc(meal.name) + '">Edit</button>';
  tools.firstChild.addEventListener('click', function () { openEditor(meal.id); });
  slotEl.appendChild(tools);
  return slotEl;
}

function deckRow(meal) {
  if (meal.costco) return costcoDeckRow(meal);
  var have = haveCount(meal);
  var row = document.createElement('button');
  row.type = 'button';
  row.className = 'bank-row';
  row.innerHTML =
    '<span class="bank-dot" style="background:' + healthColor(meal.health) + '"></span>' +
    '<span class="bank-main">' +
      '<span class="bank-name">' + esc(meal.name) +
        (meal.dateNight ? ' &#10084;' : '') + '</span>' +
      '<span class="bank-meta">' + esc(EFFORT_LABEL[meal.effort]) + ' · ' +
        esc(INDULGENCE_LABEL[meal.indulgence]) + ' · ' +
        (have ? have + ' of ' + meal.notable.length + ' on hand'
              : meal.notable.length + ' to buy') + '</span>' +
    '</span>' +
    '<span class="bank-stars">' + starRow(meal.rating) + '</span>';
  row.addEventListener('click', function () { openEditor(meal.id); });
  return row;
}

/* ================================================================
   Render — the shopping list
   ================================================================ */

function buildList() {
  var items = {};
  var haveAlready = 0;

  liveHand().forEach(function (slot) {
    var meal = mealById(slot.mealId);
    meal.notable.forEach(function (raw) {
      var label = String(raw).trim();
      if (!label) return;
      var k = key(label);
      if (pantry[k]) { if (!items['~' + k]) { items['~' + k] = 1; haveAlready++; } return; }
      if (!items[k]) items[k] = { label: label, meals: [] };
      if (items[k].meals.indexOf(meal.name) < 0) items[k].meals.push(meal.name);
    });
  });

  var out = Object.keys(items)
    .filter(function (k) { return k.charAt(0) !== '~'; })
    .sort()
    .map(function (k) { return { key: k, label: items[k].label, meals: items[k].meals }; });
  out.haveAlready = haveAlready;
  return out;
}

function renderList() {
  if (isCostco()) { renderCostcoList(); renderShopTray(); return; }
  $('#shopTray').hidden = true;
  var items = buildList();
  var wrap = $('#shopList');
  wrap.innerHTML = '';

  var badge = $('#listBadge');
  var open = items.filter(function (it) { return !state.checked[it.key]; }).length;
  badge.hidden = open === 0;
  badge.textContent = open;

  $('#listActions').hidden = items.length === 0;

  if (!items.length) {
    wrap.innerHTML = '<p class="empty">' +
      (liveHand().length ? 'You already have everything this week needs.'
                         : 'Deal a week and the list fills itself.') + '</p>';
    $('#listSub').textContent = 'Notable ingredients from this week’s hand.';
    return;
  }

  $('#listSub').textContent = open + ' of ' + items.length + ' still to grab.' +
    (items.haveAlready ? ' ' + items.haveAlready + ' hidden — already in your kitchen.' : '');

  items.forEach(function (it) {
    var label = document.createElement('label');
    label.className = 'shop-item';
    label.innerHTML =
      '<input type="checkbox"' + (state.checked[it.key] ? ' checked' : '') + '>' +
      '<span class="box">&#10003;</span>' +
      '<span class="shop-body">' +
        '<span class="shop-name">' + esc(it.label) + '</span>' +
        '<span class="shop-for">' + esc(it.meals.join(' · ')) + '</span>' +
      '</span>';
    $('input', label).addEventListener('change', function (e) {
      if (e.target.checked) state.checked[it.key] = true;
      else delete state.checked[it.key];
      save();
      renderList();
    });
    wrap.appendChild(label);
  });
}

function copyList() {
  if (isCostco()) return copyCostcoList();
  var items = buildList().filter(function (it) { return !state.checked[it.key]; });
  if (!items.length) { toast('Nothing left to buy'); return; }
  var text = 'Shopping list\n' + items.map(function (it) { return '- ' + it.label; }).join('\n');
  copyText(text, items.length + ' items copied');
}

/* ------------------------------------------------------------ the shopping

   Two sections, in the order you shop them: the Costco run, then the
   grocery-store extras you opted into on the cards. Ticking something as
   already in the kitchen takes it off the total but leaves the line
   visible, struck through, so you can see you decided it rather than
   wonder where it went. Ticks last the session and no longer — the
   staples are the same every trip, and a saved set would go stale. */

function costcoZone(pack) {
  var id = pack.id || '';
  if (/^frozen-/.test(id)) return '1 Frozen';
  if (/chicken|beef|turkey|pork|bacon|sausage|salmon|shrimp|rotisserie/.test(id)) return '0 Meat & seafood';
  if (/cheese|yogurt|milk|eggs|tortellini/.test(id)) return '2 Refrigerated';
  if (/potato|carrot|pepper|cucumber|apple|sweet-potato/.test(id)) return '3 Produce';
  return '4 Pantry';
}

function costcoListData() {
  var idx = costcoIndex();
  var meals = handMeals();
  if (!idx || !meals.length) return null;
  var ids = meals.map(function (m) { return m.id; });

  var gl = CostcoEngine.groceryList(ids, idx, state.cTicked);
  gl.costco.forEach(function (row) {
    var p = idx.packs[row.id] || { id: row.id };
    row.zone = costcoZone(p);
    row.have = !!cHave[row.id];
    /* The computed quantity is the whole-pack arithmetic; an override
       replaces it and the line price follows it proportionally, which is
       right for a per-pack price and for a by-weight one alike. */
    row.calcQty = row.qty;
    row.unit = row.qty ? row.price / row.qty : row.price;
    if (cQty[row.id] != null) row.qty = cQty[row.id];
    row.price = +(row.unit * row.qty).toFixed(2);
  });
  gl.costco.sort(function (x, y) {
    return x.zone.localeCompare(y.zone) || x.name.localeCompare(y.name);
  });
  gl.enhancements.forEach(function (row, i) {
    row.key = 'x' + i + ':' + String(row.name).toLowerCase();
    row.have = !!cHave[row.key];
    row.calcQty = row.qty = 1;
    row.unit = row.price;
    if (cQty[row.key] != null) row.qty = cQty[row.key];
    row.price = +(row.unit * row.qty).toFixed(2);
  });
  return gl;
}

function renderCostcoList() {
  var wrap = $('#shopList');
  var badge = $('#listBadge');
  var gl = costcoListData();
  wrap.innerHTML = '';

  if (!gl) {
    badge.hidden = true;
    $('#listActions').hidden = true;
    $('#listSub').textContent = 'Deal a haul and the list fills itself.';
    wrap.innerHTML = '<p class="empty">Deal a haul and the list fills itself.</p>';
    return;
  }

  var rows = gl.costco.concat(gl.enhancements);
  var open = rows.filter(function (r) { return !r.have; }).length;
  badge.hidden = open === 0;
  badge.textContent = open;
  $('#listActions').hidden = false;

  var toBuy = 0, already = 0;
  rows.forEach(function (r) {
    if (r.have) already += r.price || 0; else toBuy += r.price || 0;
  });
  /* The counting is the tray's job now, so the subtitle says what the
     list is instead of repeating it. */
  $('#listSub').textContent = 'Everything these ' + handMeals().length +
    ' meals need, grouped the way you walk the warehouse.';

  function section(title, sub) {
    var h = document.createElement('div');
    h.className = 'shop-head';
    h.innerHTML = '<span>' + esc(title) + '</span>' +
                  (sub ? '<span class="shop-head-sub">' + esc(sub) + '</span>' : '');
    wrap.appendChild(h);
  }

  /* A shopping list is read at arm's length in a warehouse aisle, so the
     line is only what you need there: what it is, how many, what it costs.
     Which meals wanted it is on the cards; carrying it here made every row
     three lines deep. The by-weight note survives as a tooltip rather than
     a fourth line. */
  function row(r) {
    var k = r.id || r.key;
    var item = document.createElement('div');
    item.className = 'shop-item' + (r.have ? ' is-have' : '');

    var price = r.price ? '$' + r.price.toFixed(2)
                        : (r.alreadyInCart ? 'in the cart' : '');

    item.innerHTML =
      '<label class="shop-tick">' +
        '<input type="checkbox"' + (r.have ? ' checked' : '') +
          ' aria-label="Already have ' + esc(r.name) + '">' +
        '<span class="box">&#10003;</span>' +
      '</label>' +
      '<span class="shop-body">' +
        '<span class="shop-name">' + esc(r.name) + '</span>' +
        (r.size ? '<span class="shop-size">' + esc(r.size) + '</span>' : '') +
      '</span>' +
      '<span class="qty" role="group" aria-label="Quantity of ' + esc(r.name) + '">' +
        '<button type="button" class="qty-btn" data-q="-1" aria-label="One fewer">&minus;</button>' +
        '<span class="qty-n' + (r.qty !== r.calcQty ? ' is-set' : '') + '">' + r.qty + '</span>' +
        '<button type="button" class="qty-btn" data-q="1" aria-label="One more">+</button>' +
      '</span>' +
      '<span class="shop-price">' + price + '</span>';

    if (r.loose) {
      item.title = 'Priced by the ' +
        (String(r.unitPrice || '').indexOf('cup') > -1 ? 'cup' : 'pound') + ', not the pack';
    }

    $('input', item).addEventListener('change', function (e) {
      if (e.target.checked) cHave[k] = true; else delete cHave[k];
      saveHave();
      renderCostcoList();
      renderShopTray();
      renderTrip();
    });

    $$('.qty-btn', item).forEach(function (b) {
      b.addEventListener('click', function () {
        var next = Math.max(1, Math.min(99, r.qty + (+b.getAttribute('data-q'))));
        if (next === r.calcQty) delete cQty[k]; else cQty[k] = next;
        saveQty();
        renderCostcoList();
        renderShopTray();
        renderTrip();
      });
    });

    wrap.appendChild(item);
  }

  var zone = '';
  gl.costco.forEach(function (r) {
    if (r.zone !== zone) { zone = r.zone; section(zone.slice(2)); }
    row(r);
  });

  if (gl.enhancements.length) {
    section('Worth a detour', 'the extras you ticked on the cards');
    gl.enhancements.forEach(function (r) { row(r); });
  }

  if (gl.staples && gl.staples.length) {
    section('Also needs');
    gl.staples.forEach(function (s) {
      var k = 's:' + s.name.toLowerCase();
      row({ name: s.name, key: k, have: !!cHave[k],
            qty: cQty[k] != null ? cQty[k] : 1, calcQty: 1, unit: 0, price: 0 });
    });
  }
}

/* The run's own summary, pinned the way the deal screen's is: in a
   warehouse you want what is left and what it comes to without scrolling
   back to a heading. Opened, it breaks the trip down by section, which
   is the order you actually walk it. */
function renderShopTray() {
  var tray = $('#shopTray');
  if (!isCostco()) { tray.hidden = true; return; }

  var gl = costcoListData();
  if (!gl) { tray.hidden = true; return; }
  tray.hidden = false;

  var rows = gl.costco.concat(gl.enhancements);
  var left = 0, toBuy = 0, already = 0;
  rows.forEach(function (r) {
    if (r.have) { already += r.price || 0; return; }
    left++;
    toBuy += r.price || 0;
  });

  $('#trayLeft').textContent = left;
  $('#trayOf').textContent = 'of ' + rows.length + ' item' + (rows.length === 1 ? '' : 's');
  $('#trayCost').textContent = '~$' + Math.round(toBuy);
  $('#trayNote').textContent = already
    ? 'estimated · $' + Math.round(already) + ' on hand'
    : 'estimated';

  if (tray.classList.contains('is-open')) renderTrayPanel();
}

function renderTrayPanel() {
  var panel = $('#trayPanel');
  var gl = costcoListData();
  if (!gl) { panel.innerHTML = ''; return; }

  var zones = {};
  gl.costco.forEach(function (r) {
    var z = r.zone.slice(2);
    var g = zones[z] = zones[z] || { n: 0, left: 0, cost: 0 };
    g.n++;
    if (!r.have) { g.left++; g.cost += r.price || 0; }
  });
  if (gl.enhancements.length) {
    var g = zones['Worth a detour'] = { n: 0, left: 0, cost: 0 };
    gl.enhancements.forEach(function (r) {
      g.n++;
      if (!r.have) { g.left++; g.cost += r.price || 0; }
    });
  }

  panel.innerHTML = '<div class="an-grid">' +
    Object.keys(zones).map(function (z) {
      var g = zones[z];
      return '<div class="an-row">' +
        '<span class="an-k">' + esc(z) + '</span>' +
        '<span class="an-v">' + (g.cost ? '~$' + g.cost.toFixed(2) : 'nothing to buy') +
          '<em>' + (g.left ? g.left + ' of ' + g.n + ' still to grab'
                           : 'all ' + g.n + ' already in your kitchen') + '</em>' +
        '</span>' +
      '</div>';
    }).join('') + '</div>' +
    '<p class="an-foot">Prices are prorated from Costco pack prices and vary by ' +
      'warehouse, so this is an estimate, not a receipt.</p>';
}

function toggleTray(force) {
  var tray = $('#shopTray');
  var open = force != null ? force : !tray.classList.contains('is-open');
  if (open) renderTrayPanel();
  tray.classList.toggle('is-open', open);
  $('#trayPanel').hidden = !open;
  $('#trayToggle').setAttribute('aria-expanded', open ? 'true' : 'false');
}

function copyCostcoList() {
  var gl = costcoListData();
  if (!gl) { toast('Deal the meals first'); return; }
  var lines = [], total = 0;

  var run = gl.costco.filter(function (r) { return !cHave[r.id]; });
  if (run.length) {
    lines.push('COSTCO');
    run.forEach(function (r) {
      total += r.price || 0;
      lines.push('- ' + (r.qty > 1 ? r.qty + ' x ' : '') + r.name +
                 (r.size ? ' (' + r.size + ')' : ''));
    });
  }
  var ex = gl.enhancements.filter(function (r) { return !cHave[r.key]; });
  if (ex.length) {
    lines.push('', 'WORTH A DETOUR');
    ex.forEach(function (r) {
      total += r.price || 0;
      lines.push('- ' + r.name + (r.store ? ' (' + r.store + ')' : ''));
    });
  }
  if (!lines.length) { toast('Nothing left to buy'); return; }
  lines.push('', '~$' + Math.round(total));
  copyText(lines.join('\n'), (run.length + ex.length) + ' items copied');
}

function copyText(text, okMsg) {
  function fallback() {
    var ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.cssText = 'position:fixed;top:0;left:0;opacity:0';
    document.body.appendChild(ta);
    ta.select();
    var ok = false;
    try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
    document.body.removeChild(ta);
    toast(ok ? okMsg : 'Copy blocked by the browser');
  }
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(text).then(function () { toast(okMsg); }, fallback);
  } else {
    fallback();
  }
}

/* ================================================================
   Write-in sheet
   ================================================================ */

function openWriteIn() {
  $('#w_name').value    = '';
  $('#w_notable').value = '';
  openSheet($('#writeInSheet'));
  setTimeout(function () { $('#w_name').focus(); }, 260);
}

function saveWriteIn(e) {
  e.preventDefault();
  var name = $('#w_name').value.trim();
  if (!name) return;

  var notable = $('#w_notable').value.split('\n')
    .map(function (s) { return s.trim(); })
    .filter(Boolean);

  /* Reuse a deck meal of the same name rather than making a duplicate. */
  var meal = mealByName(state.meals, name);
  var isNew = !meal;
  if (isNew) { meal = makeMeal(name, notable); state.meals.push(meal); }
  else if (notable.length) { meal.notable = notable; }

  /* Locked, so re-dealing the week keeps the meal you asked for. */
  if (!state.hand.some(function (s) { return s.mealId === meal.id; })) {
    state.hand.push({ mealId: meal.id, locked: true, isDate: false });
  }

  save();
  closeSheets();
  renderHand(false);
  renderBank();
  renderPantryTile();
  renderList();
  toast(isNew ? 'Added to the week and your deck' : 'Added to the week');
}

/* ================================================================
   Editor sheet
   ================================================================ */

var editingId = null;
var editRating = 4;

function openSheet(el) {
  $('#scrim').hidden = false;
  el.hidden = false;
  document.body.style.overflow = 'hidden';
}

function closeSheets() {
  var wasPantry    = !$('#pantrySheet').hidden;
  var wasHaul = !$('#costcoSheet').hidden;
  $('#scrim').hidden = true;
  /* Every sheet, rather than a hand-kept list of them: the haul
     sheet was missed here when it was added, and stayed open over the
     page. Closing them all means the next new sheet cannot repeat it. */
  $$('.sheet').forEach(function (el) { el.hidden = true; });
  document.body.style.overflow = '';
  if (wasPantry) applyPantry();
  if (wasHaul) { cRulesText(); cHint(); }
}

function paintStars() {
  $$('#f_rating button').forEach(function (b, i) {
    b.classList.toggle('on', i < editRating);
    b.setAttribute('aria-checked', String(i + 1 === editRating));
  });
}

function paintEditLabels() {
  $('#f_effortLbl').textContent = EFFORT_LABEL[+$('#f_effort').value];
  $('#f_indulgenceLbl').textContent = INDULGENCE_LABEL[+$('#f_indulgence').value];
  $('#f_healthLbl').textContent = $('#f_health').value + '/100';
}

function openEditor(id) {
  var meal = id ? mealById(id) : null;
  editingId = meal ? meal.id : null;
  editRating = meal ? meal.rating : 4;

  $('#f_name').value        = meal ? meal.name : '';
  $('#f_effort').value      = meal ? meal.effort : 2;
  $('#f_indulgence').value  = meal ? meal.indulgence : 3;
  $('#f_health').value      = meal ? meal.health : 60;
  $('#f_chips').value       = meal ? meal.chips.join(', ') : '';
  $('#f_notable').value     = meal ? meal.notable.join('\n') : '';
  $('#f_dateNight').checked = meal ? meal.dateNight : false;
  $('#deleteBtn').hidden    = !meal;

  paintStars();
  paintEditLabels();
  openSheet($('#editSheet'));
  if (!meal) setTimeout(function () { $('#f_name').focus(); }, 260);
}

function saveEditor(e) {
  e.preventDefault();
  var name = $('#f_name').value.trim();
  if (!name) return;

  var meal = {
    id: editingId || newId(),
    name: name,
    effort: +$('#f_effort').value,
    indulgence: +$('#f_indulgence').value,
    health: +$('#f_health').value,
    rating: editRating,
    chips: $('#f_chips').value.split(',')
             .map(function (s) { return s.trim(); })
             .filter(Boolean).slice(0, 3),
    notable: $('#f_notable').value.split('\n')
             .map(function (s) { return s.trim(); })
             .filter(Boolean),
    dateNight: $('#f_dateNight').checked
  };

  if (editingId) {
    for (var i = 0; i < state.meals.length; i++) {
      if (state.meals[i].id === editingId) { state.meals[i] = meal; break; }
    }
  } else {
    state.meals.push(meal);
  }

  save();
  closeSheets();
  renderBank();
  renderPantryTile();
  renderHand(false);
  renderList();
  toast(editingId ? 'Saved' : 'Added to the deck');
}

function deleteMeal() {
  if (!editingId) return;
  var meal = mealById(editingId);
  if (!confirm('Remove "' + meal.name + '" from the deck?')) return;

  state.meals = state.meals.filter(function (m) { return m.id !== editingId; });
  state.hand  = state.hand.filter(function (s) { return s.mealId !== editingId; });
  state.history = state.history.filter(function (id) { return id !== editingId; });

  save();
  closeSheets();
  renderBank();
  renderPantryTile();
  renderHand(false);
  renderList();
  toast('Removed');
}

/* ================================================================
   Backup / restore
   ================================================================ */

function exportBackup() {
  var json = JSON.stringify(state, null, 2);
  try {
    var blob = new Blob([json], { type: 'application/json' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = 'food-poker-backup.json';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
  } catch (e) { /* download blocked — the clipboard copy below still works */ }
  copyText(json, 'Backup copied to clipboard');
}

function importBackup(file) {
  var reader = new FileReader();
  reader.onload = function () {
    try {
      var data = JSON.parse(reader.result);
      if (!data || !Array.isArray(data.meals)) throw new Error('bad file');
      if (!confirm('Replace everything with this backup?')) return;
      state = normalize(data);
      save();
      closeSheets();
      syncControls();
      renderAll();
      toast('Backup restored');
    } catch (err) {
      toast("That file isn't a Food Poker backup");
    }
  };
  reader.readAsText(file);
}

function resetDeck() {
  if (!confirm('Reset the deck to the original meals? Your added meals and this week’s hand are lost.')) return;
  state = freshState();
  save();
  closeSheets();
  syncControls();
  renderAll();
  toast('Deck reset');
}

/* ================================================================
   Wiring
   ================================================================ */

function syncControls() {
  var s = state.settings;
  $('#cCount').textContent = s.count;
  $('#cMeats').textContent = s.meats;
  $('#cMeatsVal').textContent = s.meats;
  $('#countInput').textContent = s.count;
  $('#adventure').value = s.adventure;
  $('#indulgence').value = s.indulgence;
  $('#dateNight').checked = s.dateNight;
  $('#adventureVal').textContent = vibeLabel(s.adventure);
  $('#indulgenceVal').textContent = dialLabel(s.indulgence);
}

function renderAll() {
  applyMode();
  renderPantryTile();
  renderHand(false);
  renderBank();
  renderList();
  renderTrip();
  hint(summaryText());
  cHint();
  cRulesText();
}

/* The two modes share one deal surface: the controls swap, the hand and
   the list below them re-render against whichever deck is in play. */
function applyMode() {
  var on = isCostco();
  $('#costcoTable').hidden = !on;
  $$('.week-only').forEach(function (el) { el.hidden = on; });
  $$('[data-mode]').forEach(function (b) {
    b.classList.toggle('is-on', (b.getAttribute('data-mode') === 'costco') === on);
  });
  document.body.classList.toggle('is-costco', on);
  $('#listTitle').textContent = on ? 'Your Shopping Trip' : 'Shopping list';
  $('#modeMark').hidden = !on;
}

function setMode(mode) {
  if (state.settings.mode === mode) return;
  state.settings.mode = mode;
  save();
  applyMode();
  renderHand(false);
  renderBank();          /* the Deck tab shows whichever deck is in play */
  renderList();
  renderTrip();
  if (mode === 'costco') cRulesText(); else hint(summaryText());
}

function showView(name) {
  $$('.view').forEach(function (v) { v.classList.toggle('is-active', v.id === 'view-' + name); });
  $$('.tab').forEach(function (t) { t.classList.toggle('is-active', t.getAttribute('data-view') === name); });
  window.scrollTo(0, 0);
}

function init() {
  state = load();
  pantry = loadPantry();
  cHave = loadHave();
  cQty = loadQty();
  cWant = loadWant();
  /* Persist straight away: a first run gets stable meal ids, and any
     migration done in load() is written down rather than redone next time. */
  save();
  syncControls();
  renderAll();

  $$('.tab').forEach(function (tab) {
    tab.addEventListener('click', function () { showView(tab.getAttribute('data-view')); });
  });

  $$('.step[data-step]').forEach(function (btn) {
    btn.addEventListener('click', function () {
      var next = state.settings.count + (+btn.getAttribute('data-step'));
      state.settings.count = Math.max(1, Math.min(10, next));
      $('#countInput').textContent = state.settings.count;
      save();
      hint(summaryText());
    });
  });

  $('#adventure').addEventListener('input', function (e) {
    state.settings.adventure = +e.target.value;
    $('#adventureVal').textContent = vibeLabel(state.settings.adventure);
    save();
  });

  $('#indulgence').addEventListener('input', function (e) {
    state.settings.indulgence = +e.target.value;
    $('#indulgenceVal').textContent = dialLabel(state.settings.indulgence);
    save();
  });

  $('#dateNight').addEventListener('change', function (e) {
    state.settings.dateNight = e.target.checked;
    save();
    hint(summaryText());
  });

  $('#pantryOpen').addEventListener('click', function () {
    $('#pantrySearch').value = '';
    renderPantrySheet();
    openSheet($('#pantrySheet'));
  });

  $('#pantrySearch').addEventListener('input', renderPantrySheet);

  $('#pantryDone').addEventListener('click', closeSheets);

  $('#pantryClear').addEventListener('click', function () {
    pantry = {};
    savePantry();
    renderPantrySheet();
    renderPantryTile();
  });

  $('#dealBtn').addEventListener('click', deal);
  $('#cDealBtn').addEventListener('click', deal);

  $$('[data-mode]').forEach(function (b) {
    b.addEventListener('click', function () { setMode(b.getAttribute('data-mode')); });
  });

  $('#cRulesOpen').addEventListener('click', function () {
    renderMeatChips();
    openSheet($('#costcoSheet'));
  });

  $('#tripToggle').addEventListener('click', function () { toggleTripPanel(); });
  $('#trayToggle').addEventListener('click', function () { toggleTray(); });

  $('#mealDone').addEventListener('click', closeSheets);
  $('#mealSwap').addEventListener('click', function () {
    if (!sheetMeal || !sheetMeal.card) return;
    var slotEl = sheetMeal.card.closest('.slot');
    var all = $$('#hand .slot');
    var slot = theHand()[all.indexOf(slotEl)];
    closeSheets();
    if (slot && slotEl) rerollSlot(slot, slotEl);
  });
  $('#cRulesDone').addEventListener('click', closeSheets);

  $$('.step[data-cstep]').forEach(function (btn) {
    btn.addEventListener('click', function () {
      var next = state.settings.count + (+btn.getAttribute('data-cstep'));
      state.settings.count = Math.max(1, Math.min(7, next));
      $('#cCount').textContent = state.settings.count;
      save();
      cRulesText();
      cHint();
    });
  });

  $$('.step[data-mstep]').forEach(function (btn) {
    btn.addEventListener('click', function () {
      var next = state.settings.meats + (+btn.getAttribute('data-mstep'));
      state.settings.meats = Math.max(1, Math.min(8, next));
      $('#cMeats').textContent = state.settings.meats;
      $('#cMeatsVal').textContent = state.settings.meats;
      save();
      cRulesText();
    });
  });

  $('#bankSearch').addEventListener('input', renderBank);

  [['#deckGroup', 'deckGroup'], ['#deckSort', 'deckSort'], ['#deckFilter', 'deckFilter']]
    .forEach(function (d) {
      $(d[0]).addEventListener('change', function (e) {
        state.settings[d[1]] = e.target.value;
        save();
        renderBank();
      });
    });
  $('#addBtn').addEventListener('click', function () { openEditor(null); });

  $$('[data-deck]').forEach(function (b) {
    b.addEventListener('click', function () {
      state.settings.deckView = b.getAttribute('data-deck');
      save();
      renderBank();
    });
  });

  var starWrap = $('#f_rating');
  for (var i = 1; i <= 5; i++) {
    (function (n) {
      var b = document.createElement('button');
      b.type = 'button';
      b.setAttribute('role', 'radio');
      b.setAttribute('aria-label', n + ' star' + (n > 1 ? 's' : ''));
      b.innerHTML = '&#9733;';
      b.addEventListener('click', function () { editRating = n; paintStars(); });
      starWrap.appendChild(b);
    })(i);
  }

  $('#f_effort').addEventListener('input', paintEditLabels);
  $('#f_indulgence').addEventListener('input', paintEditLabels);
  $('#f_health').addEventListener('input', paintEditLabels);

  $('#writeInForm').addEventListener('submit', saveWriteIn);
  $('#w_cancel').addEventListener('click', closeSheets);

  $('#editForm').addEventListener('submit', saveEditor);
  $('#cancelBtn').addEventListener('click', closeSheets);
  $('#deleteBtn').addEventListener('click', deleteMeal);
  $('#scrim').addEventListener('click', closeSheets);
  $('#menuCloseBtn').addEventListener('click', closeSheets);

  $('#menuBtn').addEventListener('click', function () { openSheet($('#menuSheet')); });
  $('#exportBtn').addEventListener('click', exportBackup);
  $('#importBtn').addEventListener('click', function () { $('#importFile').click(); });
  $('#importFile').addEventListener('change', function (e) {
    if (e.target.files && e.target.files[0]) importBackup(e.target.files[0]);
    e.target.value = '';
  });
  $('#resetBtn').addEventListener('click', resetDeck);

  $('#copyListBtn').addEventListener('click', copyList);
  $('#uncheckBtn').addEventListener('click', function () {
    if (isCostco()) { cHave = {}; cQty = {}; saveHave(); saveQty(); renderTrip(); }
    else { state.checked = {}; save(); }
    renderList();
  });

  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') { closePricePop(); closeSheets(); }
  });

  document.addEventListener('click', function (e) {
    if (!pricePopEl) return;
    if (e.target.closest('.price-pop, .price-btn')) return;
    closePricePop();
  }, true);
}


/* ================================================================
   Costco haul mode

   Two decks, two hands: switching modes never costs you the other one.
   Everything here is arithmetic over the 90-meal dataset — the engine
   does the whole-pack sums, this file decides what to show.

   The number that matters is really two numbers. A 25 lb bag of rice
   costs $24.99 at the register whether the haul eats 3 cups or
   twenty, so the register total and the cost of the food you actually
   eat differ by a lot on a cold start ($185 against $68 on a typical
   five-card hand). Showing only the first looks absurd; showing only
   the second gets you a shock at the till. So the bar shows both, and
   names the gap for what it is: stock that keeps.
   ================================================================ */

var costcoIdx = null;

function costcoIndex() {
  if (!costcoIdx && typeof COSTCO_DATA !== 'undefined' &&
      typeof CostcoEngine !== 'undefined') {
    costcoIdx = CostcoEngine.index(COSTCO_DATA);
  }
  return costcoIdx;
}

function isCostco() { return state.settings.mode === 'costco'; }

function costcoMeals() {
  var i = costcoIndex();
  return i ? (i.data.meals || []) : [];
}

/* The hand in play, whichever mode we are in. */
function theHand() { return isCostco() ? state.cHand : state.hand; }
function setHand(arr) { if (isCostco()) state.cHand = arr; else state.hand = arr; }

/* Costco cards carry health from the source; stars are yours and start
   empty, accruing as you cook them. */
function ratingOf(meal) {
  return meal.costco ? (state.cRatings[meal.id] || 0) : meal.rating;
}

function rateCostco(meal, n) {
  if (!meal.costco) return;
  if (state.cRatings[meal.id] === n) delete state.cRatings[meal.id];
  else state.cRatings[meal.id] = n;
  save();
}

function handMeals(except) {
  return theHand().filter(function (x) { return x !== except; })
    .map(function (x) { return mealById(x.mealId); })
    .filter(function (m) { return !!m && m.costco; });
}

/* The first pack a meal leans on for protein. The dataset names the
   protein ingredients in order, so the first use that matches one of them
   is the main. */
/* Families, not pack ids. Pork loin, pork tenderloin and loin chops are
   three packs but one meat, and a hand of all three reads as three pork
   dinners however the data files them. */
/* The twelve packs that carry the cost. Beans, lentils, eggs and cheese
   are protein too, but they are a dollar or two a meal; these run $5 to
   $30 a pack and are what a haul is really deciding between. */
var MEAT_PACK = /chicken|beef|turkey|pork|bacon|sausage|salmon|shrimp|tuna/;

function mealMeats(meal) {
  var seen = {}, out = [];
  (meal.uses || []).forEach(function (u) {
    if (MEAT_PACK.test(u.pack) && !seen[u.pack]) { seen[u.pack] = 1; out.push(u.pack); }
  });
  return out;
}

/* Every meat the dataset knows about, alphabetical, because this list is
   read while looking in a freezer rather than at a budget. */
function meatPacks() {
  var idx = costcoIndex();
  if (!idx) return [];
  return (idx.data.packs || [])
    .filter(function (p) { return MEAT_PACK.test(p.id); })
    .sort(function (x, y) { return x.name.localeCompare(y.name); });
}

/* Chip labels, not new names: the full pack names run to five words and
   wrapped two to a row. The trip and the cards still say the pack name
   in full, because that is what is on the label in the warehouse. */
var MEAT_SHORT = {
  'boneless-skinless-chicken-thighs': 'Chicken Thighs',
  'pork-loin-top-loin-chops-boneless': 'Pork Chops',
  'pork-loin-boneless': 'Pork Loin',
  'frozen-salmon-fillets': 'Salmon',
  'frozen-shrimp-raw': 'Shrimp',
  'ground-beef-85-lean': 'Ground Beef',
  'ground-turkey-93-lean': 'Ground Turkey',
  'italian-sausage-mild': 'Italian Sausage',
  'canned-tuna': 'Tuna'
};

function shortMeat(pack) { return MEAT_SHORT[pack.id] || pack.name; }

/* On-hand meats live in the same session store the shopping trip reads,
   so one tap both steers the deal and strikes the line off the trip. */
function meatOnHand() {
  return meatPacks().filter(function (p) { return !!cHave[p.id]; })
                    .map(function (p) { return p.id; });
}

function meatWanted() {
  return meatPacks().filter(function (p) { return !!cWant[p.id] && !cHave[p.id]; })
                    .map(function (p) { return p.id; });
}

/* Asking for four meats while the budget says two is a contradiction the
   app should resolve rather than police: the request wins and the budget
   rises to meet it, which the labels say out loud. */
function effectiveMeats() {
  return Math.max(state.settings.meats, meatWanted().length);
}

function handMeats(meals) {
  var seen = {};
  meals.forEach(function (m) { mealMeats(m).forEach(function (p) { seen[p] = 1; }); });
  return Object.keys(seen);
}

var PROTEIN_FAMILY = [
  [/pork|sausage/,                  'pork'],
  [/chicken/,                       'chicken'],
  [/beef/,                          'beef'],
  [/turkey/,                        'turkey'],
  [/bacon/,                         'bacon'],
  [/salmon|shrimp|tuna/,            'seafood'],
  [/egg/,                           'egg'],
  [/lentil|chickpea|bean|edamame|tofu/, 'legume']
];

function mainProtein(meal) {
  var uses = meal.uses || [];
  for (var i = 0; i < uses.length; i++) {
    for (var f = 0; f < PROTEIN_FAMILY.length; f++) {
      if (PROTEIN_FAMILY[f][0].test(uses[i].pack)) return PROTEIN_FAMILY[f][1];
    }
  }
  return null;
}

function costcoOpts(idx) {
  return {
    meatBudget: effectiveMeats(),
    count: state.settings.count,
    owned: meatOnHand(),
    wanted: meatWanted(),
    meatSet: {}, meatCount: 0,
    history: state.history, idx: idx, soFar: []
  };
}

/* Meats asked for that the hand has not covered yet. */
function unmetWants(o) {
  var inHand = {};
  handMeats(o.soFar).forEach(function (p) { inHand[p] = 1; });
  return o.wanted.filter(function (p) { return !inHand[p]; });
}

/* The cards that still fit the meat budget. A weighting penalty left it
   soft, and about one hand in sixteen at a budget of one came back with
   two meats anyway - a number you set should hold. Filtering makes it
   exact, and falling back to the whole deck keeps a tight budget from
   dealing nothing when it cannot be satisfied. */
function withinBudget(used, o, slotsLeft) {
  var all = costcoMeals();
  var fits = all.filter(function (m) {
    if (used.has(m.id)) return false;
    var fresh = 0;
    mealMeats(m).forEach(function (p) { if (!o.meatSet[p]) fresh++; });
    return o.meatCount + fresh <= o.meatBudget;
  });

  /* A meat you asked for has to actually arrive. Once there are only as
     many cards left as meats still unaccounted for, the remaining draws
     are reserved for them - otherwise a request could quietly lose to
     the weighting on the last card. */
  var unmet = unmetWants(o);
  if (unmet.length && slotsLeft != null && unmet.length >= slotsLeft) {
    var must = fits.filter(function (m) {
      return mealMeats(m).some(function (p) { return unmet.indexOf(p) > -1; });
    });
    if (must.length) return must;
  }
  return fits.length ? fits : all;
}

/* Recomputed before each draw, because what counts as a free meat depends
   on what the hand has already bought. */
/* meatSet is everything that costs nothing more to use - owned already,
   or bought earlier in this hand. meatCount is only what this trip is
   buying, so a freezer full of chicken does not eat the budget. */
function setMeatState(o) {
  o.meatSet = {};
  o.owned.forEach(function (p) { o.meatSet[p] = 1; });

  /* A meat you asked for has its budget reserved from the first draw.
     Without that it was just another new meat: the budget could fill up
     with others first, and then no meal introducing the one you asked
     for could pass the filter - the request was unsatisfiable by the
     time anything tried to honour it. */
  var bought = 0;
  o.wanted.forEach(function (p) {
    if (!o.meatSet[p]) { o.meatSet[p] = 1; bought++; }
  });
  handMeats(o.soFar).forEach(function (p) {
    if (!o.meatSet[p]) { o.meatSet[p] = 1; bought++; }
  });
  o.meatCount = bought;
}

/* The odds, card by card.

   Effort and the healthy/indulgent dial work exactly as they do in week
   mode. Three more terms are Costco's own:

   Price point   sweeps a target per-meal cost across the dataset's range
                 and prefers cards near it. It never caps anything out, so
                 a splurge can still turn up at the cheap end.
   Shopping      scales how much the hand already buys for this card. At
                 the variety end the term is off; at the other end a card
                 that rides along on packs already in the cart is up to
                 six times likelier.
   Trip target   softens cards whose marginal cost overruns what is left of
                 the target. Soft, because a target is a target.

   The cuisine guard exists because chasing overlap alone deals three beef
   dinners in a row — two of a cuisine is a coincidence, three is a rut. */
function costcoWeight(meal, o) {
  var w = 1;

  /* The meat budget is the whole shape of the haul. A card that needs a
     meat you have not bought yet spends one; a card that rides along on
     a pack already in the trolley is nearly free, and is preferred once
     the budget is tight. The over-budget case is a heavy penalty rather
     than a filter, so a short deck can still fill the hand instead of
     dealing nothing. */
  var fresh = 0;
  mealMeats(meal).forEach(function (p) { if (!o.meatSet[p]) fresh++; });
  if (o.meatCount + fresh > o.meatBudget) w *= 0.004;
  else if (fresh === 0 && o.soFar.length) w *= 2.2;

  /* Before the reservation has to force the issue, just prefer them. */
  if (o.wanted.length) {
    var unmet = unmetWants(o);
    if (unmet.length && mealMeats(meal).some(function (p) { return unmet.indexOf(p) > -1; })) {
      w *= 3;
    }
  }

  /* The rest of the trolley still wants to overlap - it is most of why a
     haul is cheaper than five separate dinners - but at a fixed, modest
     weight now that the dial is gone. */
  if (o.soFar.length) {
    w *= 1 + CostcoEngine.overlapShare(meal, o.soFar, o.idx) * 1.5;

    /* Two of a thing is a coincidence, three is a rut. Cuisine catches the
       obvious case; the protein family catches the one sharing causes. */
    var sameCuisine = 0, sameProtein = 0;
    var mine = mainProtein(meal);
    o.soFar.forEach(function (m) {
      if (m.cuisine === meal.cuisine) sameCuisine++;
      if (mine && mainProtein(m) === mine) sameProtein++;
    });
    if (sameCuisine >= 2) w *= 0.3;

    /* The protein guard has to yield to the meat budget, or the two pull
       against each other: asking for one meat across five meals makes
       repeating that protein the whole point, and a flat "never three of
       a protein" starved the compliant pool until over-budget cards won
       anyway. The budget says how much repetition is required; the guard
       only polices what is above it. */
    var allowed = Math.max(2, Math.ceil(o.count / o.meatBudget));
    if (sameProtein >= allowed) w *= 0.22;
  }

  var seen = o.history.indexOf(meal.id);
  if (seen > -1) w *= Math.min(1, 0.25 + 0.15 * seen);

  return Math.max(w, 1e-4);
}

/* Dealt one at a time, because every card after the first is weighed
   against what the hand already buys. */
function dealCostco() {
  var s = state.settings;
  var idx = costcoIndex();
  if (!idx) { toast('Costco data did not load'); return; }

  var kept = theHand().filter(function (slot) { return slot.locked; });
  var used = new Set(kept.map(function (slot) { return slot.mealId; }));
  var out = kept.slice();
  var o = costcoOpts(idx);

  var guard = 0;
  while (out.length < s.count && guard++ < 200) {
    o.soFar = out.map(function (x) { return mealById(x.mealId); })
                 .filter(function (m) { return !!m && m.costco; });
    setMeatState(o);
    var pick = pickWeighted(withinBudget(used, o, s.count - out.length), used, o, costcoWeight);
    if (!pick) break;
    used.add(pick.id);
    out.push({ mealId: pick.id, locked: false, isDate: false });
  }

  state.cHand = out;
  remember(out);
  save();
  toggleTripPanel(false);
  renderHand(true);
  renderList();
  renderTrip();
  cHint(out.length < s.count ? 'Dealt ' + out.length +
        ' — the deck ran out under these settings.' : '');
}

/* ---------------------------------------------------------------- the card

   The front stays a card: a big name and little else. The back is where
   the dataset earns its keep — what you are buying, how far each pack
   goes, what the haul leaves behind, and the grocery-store extras
   you can opt into. Stars start empty and are yours to award. */

/* Shareability is a property of the ingredient at this meal's portion, so
   it reads the same whether or not the haul exploits it — you can
   freeze or pantry the rest for an unplanned meal later. Past about eight
   meals' worth it stops being a number worth reading and starts being a
   fact about the pack, so it is said that way instead. */
/* A dish name trimmed to something that fits a one-line bar. Splitting on
   "&" turned "Chickpea & Cauliflower Pasta" into "Chickpea", so only the
   " with " clause goes, and the rest is cut on a word boundary. */
function shortName(meal) {
  var n = String(meal.name).split(' with ')[0];
  if (n.length <= 30) return n;
  var cut = n.slice(0, 30);
  var sp = cut.lastIndexOf(' ');
  return (sp > 12 ? cut.slice(0, sp) : cut) + '\u2026';
}

/* The source bands the 90 meals into three thirties: under $15, $15-20,
   $20-25. The glyph is that band, so it is data rather than a label
   invented for the card, and picking one always has thirty to draw on. */
var TIERS = [
  { n: 1, glyph: '$',   band: 'under $15' },
  { n: 2, glyph: '$$',  band: '$15\u201320' },
  { n: 3, glyph: '$$$', band: '$20\u201325' }
];

function tierOf(meal) {
  if (meal.priceTier) return meal.priceTier;
  return meal.price < 15 ? 1 : meal.price < 20 ? 2 : 3;
}

function tierGlyph(meal) {
  var t = tierOf(meal);
  return '<span class="tier-on">' + '$' .repeat(t) + '</span>' +
         (t < 3 ? '<span class="tier-off">' + '$'.repeat(3 - t) + '</span>' : '');
}

function shareNote(covers) {
  if (covers > 8) return '<span class="use-share">a staple &mdash; one pack lasts months</span>';
  if (covers >= 2) return '<span class="use-share">pack covers ' + covers +
                          ' meals this size</span>';
  return '';
}

function costcoCardEl(meal) {
  var el = document.createElement('div');
  el.className = 'card card-costco';
  el.setAttribute('role', 'button');
  el.setAttribute('tabindex', '0');
  el.setAttribute('aria-label', meal.name + ', open details');

  var rating = ratingOf(meal);
  var nights = meal.nights != null ? meal.nights : 2;

  el.innerHTML =
    '<div class="face front">' +
      '<div class="front-pad">' +
        '<div class="card-top">' +
          '<span class="badge">' + (meal.prepMinutes ? meal.prepMinutes + ' min'
                                                     : esc(meal.complexity || '')) + '</span>' +
          '<span class="health-dot" style="background:' + healthColor(meal.health) + '" ' +
            'title="Health score">' + meal.health + '</span>' +
        '</div>' +
        /* The type leads, because at a glance "SHEET PAN" tells you more
           about tonight than the first three words of a long dish name. */
        (meal.type ? '<div class="card-type">' + esc(meal.type) + '</div>' : '') +
        '<div class="' + nameClass(meal.name) + '">' + esc(meal.name) + '</div>' +
        '<div class="card-costs">' +
          '<span class="cost-nights">' + nights + ' nights</span>' +
          '<button type="button" class="cost-price price-btn" ' +
            'aria-label="Price point: ' + TIERS[tierOf(meal) - 1].band +
            '. Change it.">' +
            tierGlyph(meal) + '<span class="tier-sep">·</span>$' +
            Math.round(meal.price) +
          '</button>' +
        '</div>' +
        '<div class="card-foot">' +
          (rating ? '<span class="stars">' + starRow(rating) + '</span>' : '<span></span>') +
          '<span class="flip-hint">details &#8963;</span>' +
        '</div>' +
      '</div>' +
    '</div>';

  function open() { openMealSheet(meal, el); }
  el.addEventListener('click', function (e) {
    /* the price is its own control — tapping it must not open the sheet */
    if (e.target.closest('.price-btn, .price-pop')) return;
    closePricePop();
    open();
  });
  el.addEventListener('keydown', function (e) {
    if (e.target !== el) return;
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(); }
  });

  $('.price-btn', el).addEventListener('click', function (e) {
    e.stopPropagation();
    if ($('.price-pop', el)) { closePricePop(); return; }
    closePricePop();
    el.appendChild(pricePop(meal, el));
  });

  return el;
}

/* One popover at a time, and it closes on the next tap anywhere else. */
var pricePopEl = null;

function closePricePop() {
  if (pricePopEl && pricePopEl.parentNode) pricePopEl.remove();
  pricePopEl = null;
}

function pricePop(meal, cardEl) {
  var cur = tierOf(meal);
  var pop = document.createElement('div');
  pop.className = 'price-pop';
  pop.setAttribute('role', 'group');
  pop.setAttribute('aria-label', 'Swap for a meal at this price');
  pop.innerHTML = TIERS.map(function (t) {
    return '<button type="button" data-tier="' + t.n + '"' +
      (t.n === cur ? ' class="on"' : '') +
      ' aria-label="' + t.glyph + ', ' + t.band + '">' + t.glyph + '</button>';
  }).join('');

  $$('button', pop).forEach(function (b) {
    b.addEventListener('click', function (e) {
      e.stopPropagation();
      var tier = +b.getAttribute('data-tier');
      closePricePop();
      cardEl.dispatchEvent(new CustomEvent('pricetier', {
        detail: tier, bubbles: true
      }));
    });
  });

  pricePopEl = pop;
  return pop;
}

/* ------------------------------------------------------- the detail sheet

   There is more worth saying about one Costco meal than fits on the back
   of a 5:7 card, and the extras have to be tickable, so the surface is a
   real sheet rather than a flip. The card stays a card. */

var sheetMeal = null;

function openMealSheet(meal, cardEl) {
  sheetMeal = { meal: meal, card: cardEl || null };
  var idx = costcoIndex();
  var nights = meal.nights != null ? meal.nights : 2;

  $('#mealSheetTitle').textContent = meal.name;
  var mk = $('#mealSheetType');
  if (mk) { mk.textContent = meal.type || ''; mk.hidden = !meal.type; }
  $('#mealChips').innerHTML =
    (meal.cuisine ? '<span class="chip">' + esc(meal.cuisine) + '</span>' : '') +
    '<span class="chip">' + nights + ' nights</span>' +
    (meal.prepMinutes ? '<span class="chip">' + meal.prepMinutes + ' min</span>' : '') +
    '<span class="chip">$' + meal.price.toFixed(2) + '</span>' +
    (meal.freezes === 'yes' ? '<span class="chip good">Freezes well</span>' :
     meal.freezes === 'partial' ? '<span class="chip">Freezes in part</span>' : '');

  var uses = (meal.uses || []).map(function (u) {
    var p = (idx && idx.packs[u.pack]) || { name: u.pack };
    var covers = idx ? CostcoEngine.coverage(meal, u.pack, idx) : 1;
    return '<li>' +
      '<span class="use-name">' + esc(p.name) + '</span>' +
      '<span class="use-amt">' + esc(u.amount || '') + '</span>' +
      shareNote(covers) +
    '</li>';
  }).join('');

  var notes = (meal.uses || []).filter(function (u) { return u.leftover; });
  var rating = ratingOf(meal);

  var mixins = (meal.mixins || []).map(function (x, i) {
    var on = !!state.cTicked[meal.id + '#' + i];
    return '<label class="mixin' + (on ? ' on' : '') + '" data-mix="' + i + '">' +
      '<input type="checkbox"' + (on ? ' checked' : '') + '>' +
      '<span class="box" aria-hidden="true">&#10003;</span>' +
      '<span class="mixin-body">' +
        '<span class="mixin-name">' + esc(x.name) + '</span>' +
        '<span class="mixin-meta">' + esc(x.store || '') +
          (x.note ? ' &middot; ' + esc(x.note) : '') + '</span>' +
      '</span>' +
    '</label>';
  }).join('');

  $('#mealBody').innerHTML =
    '<div class="metric">' +
      '<div class="metric-row"><span>Health</span><span>' + meal.health + '/100</span></div>' +
      '<div class="bar"><i style="width:' + meal.health + '%;background:' +
        healthColor(meal.health) + '"></i></div>' +
      (meal.healthNote ? '<p class="metric-note">' + esc(meal.healthNote) + '</p>' : '') +
    '</div>' +
    '<div class="need-title">Price point</div>' +
    '<div class="tierrow">' + TIERS.map(function (t) {
      return '<button type="button" data-tier="' + t.n + '"' +
        (t.n === tierOf(meal) ? ' class="on"' : '') + '>' + t.glyph +
        '<small>' + t.band + '</small></button>';
    }).join('') + '</div>' +
    '<div class="need-title">From Costco</div>' +
    '<ul class="uses">' + uses + '</ul>' +
    (notes.length
      ? '<div class="need-title">Leaves behind</div>' +
        '<ul class="leftovers">' + notes.map(function (u) {
            var p = (idx && idx.packs[u.pack]) || { name: u.pack };
            return '<li>' + esc(p.name) + ' &mdash; ' + esc(u.leftover) + '</li>';
          }).join('') + '</ul>'
      : '') +
    (meal.freezeNote ? '<p class="freeze-note">' + esc(meal.freezeNote) + '</p>' : '') +
    (mixins
      ? '<div class="need-title">Worth a detour' +
          '<span class="need-sub">optional, from a regular store &mdash; ticked ones join the run</span></div>' +
        '<div class="mixins">' + mixins + '</div>'
      : '') +
    '<div class="rate-row">' +
      '<span class="rate-label">' + (rating ? 'Your rating' : 'Rate it once you cook it') + '</span>' +
      '<span class="rate-stars" role="group" aria-label="Rate this meal">' +
        [1, 2, 3, 4, 5].map(function (n) {
          return '<button type="button" data-star="' + n + '"' +
            (n <= rating ? ' class="on"' : '') +
            ' aria-label="' + n + ' star' + (n > 1 ? 's' : '') + '">&#9733;</button>';
        }).join('') +
      '</span>' +
    '</div>';

  $$('#mealBody .mixin').forEach(function (lab) {
    var i = lab.getAttribute('data-mix');
    $('input', lab).addEventListener('change', function (e) {
      var k = meal.id + '#' + i;
      if (e.target.checked) state.cTicked[k] = true; else delete state.cTicked[k];
      lab.classList.toggle('on', e.target.checked);
      save();
      renderTrip();
      renderList();
    });
  });

  $$('#mealBody [data-star]').forEach(function (btn) {
    btn.addEventListener('click', function () {
      rateCostco(meal, +btn.getAttribute('data-star'));
      var now = ratingOf(meal);
      $$('#mealBody [data-star]').forEach(function (b) {
        b.classList.toggle('on', +b.getAttribute('data-star') <= now);
      });
      $('#mealBody .rate-label').textContent = now ? 'Your rating' : 'Rate it once you cook it';
      if (sheetMeal && sheetMeal.card) {
        var front = $('.front .stars', sheetMeal.card);
        if (front) { front.innerHTML = starRow(now); front.classList.toggle('unrated', !now); }
      }
    });
  });

  $$('#mealBody .tierrow button').forEach(function (b) {
    b.addEventListener('click', function () {
      if (!sheetMeal || !sheetMeal.card) return;
      var card = sheetMeal.card;
      closeSheets();
      card.dispatchEvent(new CustomEvent('pricetier', {
        detail: +b.getAttribute('data-tier'), bubbles: true
      }));
    });
  });

  $('#mealSwap').hidden = !cardEl;
  openSheet($('#mealSheet'));
}

/* Swapping a single card to a price band. The band is the user's choice,
   so the price term drops out of the weighting and the rest of it —
   effort, the dial, sharing, history — still decides which of the thirty
   turns up. This is how a hand ends up deliberately mixed: a couple of
   cheap nights paying for one good one. */
function retierSlot(slot, slotEl, tier) {
  var idx = costcoIndex();
  if (!idx) return;

  var used = new Set(theHand().map(function (x) { return x.mealId; }));
  used.delete(slot.mealId);

  var o = costcoOpts(idx);
  o.soFar = handMeals(slot);
  setMeatState(o);
  /* A price band chosen by hand outranks the meat budget: you asked for
     this card to be dear or cheap, so it is allowed to buy a meat. */
  o.meatBudget = Math.max(o.meatBudget, o.meatCount + 1);

  var pool = costcoMeals().filter(function (m) { return tierOf(m) === tier; });
  var pick = pickWeighted(pool, used, o, costcoWeight);
  if (!pick) { toast('Nothing left at that price'); return; }

  slot.mealId = pick.id;
  slot.locked = false;

  var fresh = buildSlot(slot);
  fresh.classList.add('anim-swap');
  slotEl.replaceWith(fresh);

  remember([slot]);
  save();
  renderList();
  renderTrip();
}

/* ---------------------------------------------------------------- the bar */

/* A pack the haul barely dents is stock, not a grocery. The split is
   what explains the gap between the register and the eating. */
function tripSplit() {
  var idx = costcoIndex();
  var ids = handMeals().map(function (m) { return m.id; });
  if (!idx || !ids.length) return null;

  var dem  = CostcoEngine.demand(ids, idx, state.cTicked, false);
  var need = CostcoEngine.packsNeeded(dem);
  var register = 0, have = 0;
  /* Distinct things to find, not units to buy: two bags of thighs is one
     ingredient. Counted over the plan rather than the trolley, so ticking
     something as already in the kitchen does not change what the meals
     are made of. */
  var items = Object.keys(need).length;

  Object.keys(need).forEach(function (id) {
    var p = idx.packs[id] || {};
    var line = typeof p.price === 'number' ? p.price * need[id]
             : CostcoEngine.soldLoose(idx, id) ? looseLine(ids, idx, id) : 0;
    /* A hand-set quantity is the quantity: the bar has to agree with the
       list, or the total stops matching what you will actually pay. */
    if (cQty[id] != null && need[id]) line = line / need[id] * cQty[id];
    if (cHave[id]) { have += line; return; }
    register += line;
  });

  /* What the haul actually eats, at the amounts each meal uses. The
     difference from the register is not a rounding error and not waste:
     it is pack you keep. Those two do partition the register, so they can
     safely be shown side by side. */
  var eats = handMeals().reduce(function (t, m) {
    return t + (m.computedPrice != null ? m.computedPrice : m.price);
  }, 0);

  var extras = 0;
  handMeals().forEach(function (m) {
    (m.mixins || []).forEach(function (x, i) {
      if (state.cTicked[m.id + '#' + i]) extras++;
    });
  });

  return {
    meals: handMeals().length,
    items: items + extras,
    register: Math.round(register),
    stays: Math.max(0, Math.round(register - eats)),
    eats: Math.round(eats),
    have: Math.round(have),
    extras: extras,
    nights: CostcoEngine.nightsCovered(ids, idx),
    notes: CostcoEngine.leftoverNotes(ids, idx),
    freezers: handMeals().filter(function (m) { return m.freezes === 'yes'; })
  };
}

function looseLine(ids, idx, packId) {
  var t = 0;
  ids.forEach(function (id) {
    var m = idx.meals[id];
    if (!m) return;
    (m.uses || []).forEach(function (u) {
      if (u.pack === packId && typeof u.cost === 'number') t += u.cost;
    });
  });
  return t;
}

function renderTrip() {
  var bar = $('#tripBar');
  if (!isCostco()) { bar.hidden = true; return; }

  var t = tripSplit();
  if (!t) { bar.hidden = true; return; }
  bar.hidden = false;

  var s = state.settings;

  $('#tripMeals').textContent = t.meals;
  $('#tripDinners').textContent = t.nights + ' of 14 dinners';
  $('#tripItems').textContent = t.items;

  /* Every figure here is prorated from pack prices that vary by
     warehouse, so it is never the number on the receipt. Saying so is
     cheaper than being quietly wrong by a few dollars. */
  var cost = $('#tripCost');
  cost.textContent = '~$' + t.register + ' estimated';
  cost.classList.toggle('over', t.register > s.tripTarget);
  cost.title = ($('#tripCost') && t.register > s.tripTarget
    ? '$' + (t.register - s.tripTarget) + ' over your $' + s.tripTarget + ' target. '
    : 'Under your $' + s.tripTarget + ' target. ') +
    '$' + t.eats + ' of that is food these meals use; $' + t.stays +
    ' stays in the freezer and pantry.';

  /* Leftovers lead the line below, because that is what a Costco run is
     for. The curated notes are the good version — they name a real amount
     of a real thing. With none, saying which cards freeze beats computing
     a fraction nobody wants ("19.88 lb of rice extra"). The bar is pinned
     over the cards, so this stays one line. */
  var lead = '';
  if (t.notes.length) {
    lead = t.notes.slice(0, 2).map(function (n) {
      return esc(n.name) + ' \u2014 ' + esc(n.note);
    }).join(' · ') +
    (t.notes.length > 2 ? ' <span class="trip-more">+' + (t.notes.length - 2) + ' more</span>' : '');
  } else if (t.freezers.length) {
    lead = t.freezers.length + (t.freezers.length === 1 ? ' of these freezes' : ' of these freeze') +
           ' well \u2014 ' + esc(t.freezers.slice(0, 2).map(shortName).join(', '));
  } else {
    lead = 'Nothing notable left over.';
  }
  if (t.have)   lead += ' <span class="trip-more">· $' + t.have + ' on hand</span>';
  if (t.extras) lead += ' <span class="trip-more">· ' + t.extras + ' extra' +
                        (t.extras === 1 ? '' : 's') + '</span>';
  $('#tripLeft').innerHTML = lead;

  if (bar.classList.contains('is-open')) renderTripPanel();
}

/* What the dials used to set, measured instead. Effort, healthiness,
   price point and sharing are properties of the hand you were dealt, so
   they are worth reading after the deal rather than guessing at before
   it. Opens out of the summary card, which is already the place you look
   to see how the haul is going. */
function renderTripPanel() {
  var panel = $('#tripPanel');
  var t = tripSplit();
  var idx = costcoIndex();
  var meals = handMeals();
  if (!t || !meals.length || !idx) { panel.innerHTML = ''; return; }

  function avg(f) { return meals.reduce(function (s, m) { return s + f(m); }, 0) / meals.length; }

  var meats = handMeats(meals).map(function (p) {
    return (idx.packs[p] || { name: p }).name;
  }).sort();

  /* How much of the trolley is pulling double duty: the packs more than
     one meal in this hand draws on. It is the reason a haul beats five
     separate dinners, and it was never visible before. */
  var useCount = {};
  meals.forEach(function (m) {
    var seen = {};
    (m.uses || []).forEach(function (u) {
      if (seen[u.pack]) return;
      seen[u.pack] = 1;
      useCount[u.pack] = (useCount[u.pack] || 0) + 1;
    });
  });
  var packIds = Object.keys(useCount);
  var shared = packIds.filter(function (p) { return useCount[p] > 1; }).length;

  var tiers = [0, 0, 0];
  meals.forEach(function (m) { tiers[tierOf(m) - 1]++; });
  /* Glyph tallies read as prices, not counts: "$x2 $$x2 $$$x1" is a
     puzzle. The figure people want is what a meal costs on average, and
     the spread belongs underneath it in words. */
  var spread = tiers.map(function (n, i) {
    return n ? n + ' ' + ['under $15', 'at $15-20', 'over $20'][i] : null;
  }).filter(Boolean).join(' · ');

  var prep = Math.round(avg(function (m) { return m.prepMinutes || 0; }));
  var freezes = meals.filter(function (m) { return m.freezes === 'yes'; }).length;

  function stat(label, value, note) {
    return '<div class="an-row">' +
      '<span class="an-k">' + esc(label) + '</span>' +
      '<span class="an-v">' + value + (note ? '<em>' + esc(note) + '</em>' : '') + '</span>' +
    '</div>';
  }

  panel.innerHTML =
    '<div class="an-grid">' +
      stat('Meats', meats.length + ' of ' + state.settings.meats,
           meats.join(', ') || 'none - every meal here is meatless') +
      stat('Effort', prep + ' min', 'average over ' + meals.length + ' meals') +
      stat('Health', Math.round(avg(function (m) { return m.health; })) + '/100',
           dialLabel(avg(function (m) { return m.indulgence; }) / 5 * 100) + ' on the dial') +
      stat('Price point',
           '~$' + (Math.round(avg(function (m) { return m.price; }) * 100) / 100).toFixed(2) +
           ' <span class="an-x">a meal</span>', spread) +
      stat('Sharing', shared + ' of ' + packIds.length,
           'ingredients used by more than one meal') +
      stat('The money', '~$' + t.register,
           '$' + t.eats + ' is food these meals use, $' + t.stays +
           ' stays in the freezer and pantry') +
      stat('Freezes well', freezes + ' of ' + meals.length,
           freezes ? 'cook once, eat later' : 'nothing here banks a second dinner') +
    '</div>' +
    (t.notes.length
      ? '<div class="an-left"><span class="an-k">Leaves behind</span><ul>' +
          t.notes.map(function (n) {
            return '<li>' + esc(n.name) + ' &mdash; ' + esc(n.note) + '</li>';
          }).join('') + '</ul></div>'
      : '') +
    '<p class="an-foot">Prices are prorated from Costco pack prices and vary by ' +
      'warehouse, so every figure here is an estimate.</p>';
}

function toggleTripPanel(force) {
  var bar = $('#tripBar');
  var open = force != null ? force : bar.classList.contains('is-open') === false;
  if (open) renderTripPanel();
  bar.classList.toggle('is-open', open);
  $('#tripPanel').hidden = !open;
  $('#tripToggle').setAttribute('aria-expanded', open ? 'true' : 'false');
  $('#tripToggle').setAttribute('aria-label',
    open ? 'Hide haul analytics' : 'Show haul analytics');
}

function cHint(msg) {
  var s = state.settings;
  $('#cDealHint').textContent = msg || (s.count + ' meals, ' + s.meats +
    (s.meats === 1 ? ' meat' : ' meats') + ' · tap a card for the detail');
}

function renderMeatChips() {
  var wrap = $('#meatChips');
  if (!wrap) return;
  var packs = meatPacks();
  wrap.innerHTML = '';

  packs.forEach(function (p) {
    var have = !!cHave[p.id];
    var want = !!cWant[p.id] && !have;
    var b = document.createElement('button');
    b.type = 'button';
    b.className = 'pchip' + (have ? ' on' : want ? ' want' : '');
    b.setAttribute('aria-label', shortMeat(p) + ', ' +
      (have ? 'already in the freezer' : want ? 'on the shopping trip' : 'not chosen'));
    b.innerHTML = esc(shortMeat(p)) +
      (typeof p.price === 'number'
        ? '<span class="pchip-x">$' + Math.round(p.price) + '</span>'
        : '<span class="pchip-x">by wt</span>');
    b.addEventListener('click', function () {
      /* nothing -> buying it -> already have it -> nothing */
      if (have) { delete cHave[p.id]; delete cWant[p.id]; }
      else if (want) { delete cWant[p.id]; cHave[p.id] = true; }
      else { cWant[p.id] = true; }
      saveHave(); saveWant();
      renderMeatChips();
      cRulesText();
      renderList();
      renderTrip();
    });
    wrap.appendChild(b);
  });

  var nHave = meatOnHand().length, nWant = meatWanted().length;
  $('#cFreezerVal').textContent =
    (nWant ? nWant + ' to buy' : '') +
    (nWant && nHave ? ' · ' : '') +
    (nHave ? nHave + ' on hand' : '') ||
    'None chosen';
}

function cRulesText() {
  var s = state.settings;
  $('#cRulesVal').textContent = (s.count * 2) + ' of 14 dinners';
  var have = meatOnHand().length;
  var eff = effectiveMeats();
  $('#cRulesSummary').textContent = s.count + ' meals · ' + eff +
    (eff === 1 ? ' meat' : ' meats') +
    (eff > s.meats ? ' (asked for)' : '') +
    (have ? ' · ' + have + ' on hand' : '');
  $('#cMeatsVal').textContent = eff > s.meats
    ? s.meats + ' · ' + eff + ' asked for' : s.meats;
  $('#cCountVal').textContent = s.count + ' · ' + (s.count * 2) + ' dinners';
}

function priceLabel(v) {
  if (v < 18) return 'Cheapest';
  if (v < 38) return 'Thrifty';
  if (v < 62) return 'Middle';
  if (v < 82) return 'Treat it';
  return 'Splurge';
}

function shopLabel(v) {
  if (v < 18) return 'All variety';
  if (v < 40) return 'Lean variety';
  if (v < 62) return 'Balanced';
  if (v < 84) return 'Lean sharing';
  return 'Share hard';
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
else init();

})();
