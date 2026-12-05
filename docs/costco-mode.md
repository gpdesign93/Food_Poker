# Costco mode — design notes

Status: **cost engine built and tested; UI not started.** The maths, schema and
validator are in and need no dataset to verify. The rest waits on the real data.

Nothing here needs a model at runtime. Every number is arithmetic over the
dataset's own metadata; the judgement lives in authoring that metadata, not in
running the app.

## What it is

A mode on the Deal tab, not a separate app. Meal poker is still the point: you
hit Deal, you get cards. Costco mode changes what a good hand means.

| | Week mode (today) | Costco mode |
|---|---|---|
| Horizon | one week | **a fortnight** |
| Cards | 5, one dinner each | **5, each stretching 2 nights** |
| Covers | 5 of 7 nights | **10 of 14 nights** |
| Cares about | effort, indulgence, health | the same, **plus pack overlap and trip cost** |

The 4 uncovered nights are deliberate — weekends and social plans move around, so
the plan does not pretend to fill them. The UI says "10 of 14 nights" rather than
implying a gap to close.

## The data model

Two tables, in `data/costco.schema.json`, with a worked example in
`data/costco.example.json`:

- **packs** — things that go in the cart. `price`, `size`, and `covers` (roughly
  how many meals one pack serves).
- **meals** — the cards. `uses: [{pack, portion}]` is the required Costco
  shopping, plus `nights` for how far it stretches.
- **mixins** — optional grocery-store enhancements on a meal. The meal works
  without them. Each is either a pack reference (for something shared across
  meals, like limes) or a standalone `{name, price}`.

Every meal is Costco-based; mixins are the only thing that sends you to a second
store. That is a per-meal opt-in, not a second kind of card.

`uses` is the load-bearing addition. Today a meal carries `notable: ['Sharp
cheddar']` — a flat string, which cannot express that one 5 lb bag covers four
meals. Once meals point at shared pack ids, three things become computable that
are currently guesswork:

**Trip cost.** Group the hand's `uses` by pack, sum the portions, round each up
to a whole pack, multiply by price. You buy whole packs, so the ceiling matters.

**Marginal cost.** What a card actually adds, given the rest of the hand. A
second meal using the other half of the tortillas adds roughly nothing. This is
the number worth putting on the card — far more useful than a sticker price.

**Overlap.** Packs that more than one dealt card draws on. This is the thing
Costco planning is really about, and the dealer can chase it deliberately.

## Dealing

`weightFor()` already multiplies in a pantry bonus — meals you can mostly cover
from the fridge get favoured. Costco overlap is the same idea pointed at the
hand instead of the fridge, so it slots into the existing engine rather than
replacing it:

```
w *= 1 + overlapShare(meal, handSoFar) * k(efficiency)  // chase the half-used pack
w *= pricePreference(meal, splurge)                     // cheap <-> splurge
w *= budgetPressure(meal, spentSoFar, target)           // soft, never a filter
```

`k(efficiency)` comes from a **variety ↔ efficiency** dial, so a lazy fortnight
can lean hard on one 6 lb bag of thighs and a more interesting one can ignore
overlap entirely.

The **cheap ↔ splurge** dial does double duty: it biases which meals get dealt
*and* sets how many mixins arrive pre-ticked. At the cheap end you get the
Costco baseline; at the splurge end the avocado and the cotija come with it.
That keeps the dial doing real work rather than only filtering.

A **trip total target** sits alongside it — a dollar figure for the fortnight
that the trip bar counts against, and that `budgetPressure` leans on. Both, as
asked: the dial shapes the hand, the target tells you where you landed.

Every one of these is a weight, not a filter — the same rule the healthy/indulgent
dial follows. A hand should always be dealable, even with a tight budget and a
thin deck.

Dealing becomes sequential rather than independent: each pick updates the pack
state the next pick is scored against. That is a real change to `deal()`, which
currently scores every candidate against a fixed snapshot.

## After the deal — refinement

Their words: generate first, refine second. So nothing below blocks the deal.

- **Trip bar** above the hand: nights covered, running total against target,
  packs in cart.
- **On each card**: nights it stretches, its marginal cost, and a quiet marker
  when it shares a pack with another card in the hand.
- **Mixins per card**: the optional grocery extras, tickable. Ticking one adds
  it to the list and to the total. The splurge dial sets the starting state;
  this is where you overrule it.
- **Per-card nights**, so a card can be pushed to 1 or 3 nights when you know
  better than the default.
- Lock / Swap / Drop keep working. Swapping re-runs the overlap maths.

## The crowding problem

Costco mode adds a price dial, an overlap dial and a budget target to controls
that already hold a count stepper, two dials, a date-night toggle and the pantry.
That is nine things above the Deal button — on a phone you would scroll past all
of it to reach the one control that matters. It would be exactly the failure the
brief warns about: the metadata getting in the way of meal poker.

So in Costco mode the controls collapse to the pattern the pantry tile already
uses — a one-line summary that opens a sheet:

```
  Costco fortnight                        [ on ]
  5 cards · 10 of 14 nights · ~$180 · balanced · efficient   >
  Already in the kitchen — 3 on hand                         >
  [            Deal the fortnight            ]
```

Four things, Deal always in reach. Every dial still exists, one tap away, and
the strip states where they are set so nothing is hidden. Week mode keeps
today's layout.

## Shopping list

Today it is a flat deduped list of strings. It becomes three sections, in the
order you shop them:

**1 · Costco run** — the required packs, by aisle. A line each: name, size, how
many to buy, price, and which meals want it. This is the trip.

**2 · Enhancements** — the ticked mixins, kept deliberately apart so the Costco
run reads as one errand and the optional extras never pad it. Each line carries
the meal it is for, since that is the only reason it is on the list.

**3 · Staples** — `alsoNeeds` free text pooled underneath, as now, uncosted.

Across all three: the existing pantry ticks suppress what you already have, and
a running total counts against the budget target — split per section, so you can
see what the extras are adding.

One case needs stating, because it is the bulk payoff showing up in the list. A
pack can be required by one meal and a mixin on another — limes in the tacos,
limes optional with the enchiladas. It is bought either way, so it belongs in
section 1, and section 2 shows it as **already in the cart, no extra cost**
rather than hiding it. Ticking an enhancement should never silently do nothing.

## Build order

1. ~~**Cost engine**~~ — **done**, `costco-engine.js`, 22 tests in
   `tools/test-engine.js`. Pure functions, no DOM and no stored state. The
   already-in-the-cart rule falls out of the arithmetic rather than needing a
   special case: cost the hand with and without the ticked mixins and subtract.
2. Loader and normaliser; non-Costco deck meals get sensible shims.
3. Mode toggle and the fortnight maths.
4. Sequential dealing with overlap and budget.
5. Card face and trip bar.
6. Shopping list v2.

## Constraints to respect

- No build step, no dependencies, works from `file://`. The dataset therefore
  ships as `costco-data.js` assigning a const, the same shape as `data.js` —
  a `fetch()` of a JSON file would break local opening. `tools/build-data.js`
  will generate that wrapper from the raw JSON.
- `localStorage` under `foodpoker.v1`; the pantry stays session-scoped.
- Deployed via GitHub Pages at the CNAME, so everything stays static.
