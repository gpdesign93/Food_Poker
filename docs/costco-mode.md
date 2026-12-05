# Costco mode — design notes

Status: **planned, not built.** Schema and validator are in; the feature waits on
the real dataset.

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
- **meals** — the cards. `uses: [{pack, portion}]` says what fraction of a pack
  each meal consumes, plus `nights` for how far it stretches.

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
w *= 1 + overlapShare(meal, handSoFar) * k     // chase the half-used pack
w *= budgetPressure(meal, spentSoFar, target)  // soft, never a hard filter
w *= meal.costco ? 1 : offStoreFactor          // prefer, don't require
```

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
- **Per-card nights**, so a card can be pushed to 1 or 3 nights when you know
  better than the default.
- Lock / Swap / Drop keep working. Swapping re-runs the overlap maths.

## Shopping list

Today it is a flat deduped list of strings. It becomes:

- grouped by store (Costco first, then grocery), then aisle
- a line per pack: name, size, how many to buy, price, and which meals want it
- `alsoNeeds` free text pooled underneath, as now
- the existing pantry ticks still suppress what you already have
- a running total, against the budget target

## Build order

1. **Cost engine** — `packsNeeded`, `tripCost`, `marginalCost`, `overlapShare`
   as pure functions. Testable with no UI, which is where the subtle bugs live.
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
