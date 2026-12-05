/* The source gives a prorated price per MEAL but no price per PACK. Whole-pack
   costing needs the pack prices, so recover them: 90 meal totals over 47 packs
   is overdetermined, and every portion is known, so it is a least-squares fit.

       for each meal i:   sum_j  portion_ij * price_j  =  meal_price_i

   Solved through the normal equations with a little ridge for stability, then
   projected non-negative (a pack cannot cost less than nothing) and re-fitted
   on the remaining free variables until the active set settles.

   node tools/derive-prices.js [--write]                                      */
const fs = require('fs');
const path = require('path');

const file = path.join(__dirname, '../data/costco.json');
const data = JSON.parse(fs.readFileSync(file, 'utf8'));
const ids = data.packs.map((p) => p.id);
const col = new Map(ids.map((id, i) => [id, i]));
const n = ids.length;

const A = data.meals.map((m) => {
  const row = new Array(n).fill(0);
  m.uses.forEach((u) => { if (col.has(u.pack)) row[col.get(u.pack)] += u.portion; });
  return row;
});
const b = data.meals.map((m) => m.price);

function solve(M, v) {                        /* Gaussian elimination, partial pivot */
  const k = v.length;
  const a = M.map((r, i) => r.concat([v[i]]));
  for (let c = 0; c < k; c++) {
    let p = c;
    for (let r = c + 1; r < k; r++) if (Math.abs(a[r][c]) > Math.abs(a[p][c])) p = r;
    [a[c], a[p]] = [a[p], a[c]];
    if (Math.abs(a[c][c]) < 1e-12) continue;
    for (let r = 0; r < k; r++) {
      if (r === c) continue;
      const f = a[r][c] / a[c][c];
      for (let j = c; j <= k; j++) a[r][j] -= f * a[c][j];
    }
  }
  return a.map((r, i) => (Math.abs(r[i]) < 1e-12 ? 0 : r[k] / r[i]));
}

/* least squares over a subset of columns */
function fit(free) {
  const k = free.length;
  const AtA = Array.from({ length: k }, () => new Array(k).fill(0));
  const Atb = new Array(k).fill(0);
  for (let r = 0; r < A.length; r++) {
    for (let i = 0; i < k; i++) {
      const ai = A[r][free[i]];
      if (!ai) continue;
      Atb[i] += ai * b[r];
      for (let j = 0; j < k; j++) AtA[i][j] += ai * A[r][free[j]];
    }
  }
  for (let i = 0; i < k; i++) AtA[i][i] += 1e-6;        /* ridge */
  return solve(AtA, Atb);
}

let free = ids.map((_, i) => i);
let x = new Array(n).fill(0);
for (let pass = 0; pass < 40; pass++) {
  const sol = fit(free);
  x = new Array(n).fill(0);
  free.forEach((c, i) => { x[c] = sol[i]; });
  const bad = free.filter((c) => x[c] < 0);
  if (!bad.length) break;
  free = free.filter((c) => x[c] >= 0);                 /* pin the negatives at 0 */
  bad.forEach((c) => { x[c] = 0; });
}

/* ---- how well does it actually fit? ---- */
const resid = A.map((row, i) => row.reduce((s, v, j) => s + v * x[j], 0) - b[i]);
const abs = resid.map(Math.abs);
const mean = abs.reduce((a, c) => a + c, 0) / abs.length;
const max = Math.max(...abs);
const worst = abs.indexOf(max);

console.log(`fit over ${A.length} meals and ${n} packs`);
console.log(`  mean |error|  $${mean.toFixed(4)}`);
console.log(`  max  |error|  $${max.toFixed(4)}  (${data.meals[worst].name})`);
console.log(`  pinned to 0   ${x.filter((v) => v === 0).length} packs`);

const known = data.packs.find((p) => p.price != null);
if (known) {
  const got = x[col.get(known.id)];
  console.log(`\ncross-check against the one price in the source:`);
  console.log(`  ${known.name}: stated $${known.price}, derived $${got.toFixed(2)}`);
}

console.log('\nderived pack prices, dearest first');
data.packs.map((p, i) => [p.name, x[i], p.size])
  .sort((a, c) => c[1] - a[1])
  .forEach(([nm, v, sz]) => console.log(`  $${v.toFixed(2).padStart(7)}  ${nm}${sz ? '  (' + sz + ')' : ''}`));

if (process.argv.includes('--write')) {
  data.packs.forEach((p, i) => { p.price = Math.round(x[i] * 100) / 100; p.priceDerived = true; });
  data.priceFit = { meanAbsError: +mean.toFixed(4), maxAbsError: +max.toFixed(4), meals: A.length };
  fs.writeFileSync(file, JSON.stringify(data, null, 2) + '\n');
  console.log('\nwritten to data/costco.json');
}
