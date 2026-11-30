/* House Rips engine tests — run: node tests/rips-math-test.js */
const M = require('../rips-math.js');
const crypto = require('crypto');
let pass = 0, fail = 0;
function t(name, fn){ try{ fn(); pass++; console.log('ok   ' + name); }catch(e){ fail++; console.log('FAIL ' + name + ' :: ' + e.message); } }
function eq(a, b, m){ if(a !== b) throw new Error((m||'') + ' expected ' + b + ' got ' + a); }
function near(a, b, tol, m){ if(Math.abs(a-b) > tol) throw new Error((m||'') + ' expected ~' + b + ' got ' + a); }
const SH = {floor:6500, mid:3200, legendary:300};
const HI = 2**52 - 1, at = f => Math.floor(2**52*f);

/* floor $0.25/$0.50, mid $2/$4, legendary $20/$40, jackpots $200/$400/$800 */
const base = [
  {id:1, tier:'floor', value_cents:25, qty:500, buyback_pct:80}, {id:2, tier:'floor', value_cents:50, qty:3, buyback_pct:80},
  {id:3, tier:'mid', value_cents:200, qty:40, buyback_pct:80},   {id:4, tier:'mid', value_cents:400, qty:40, buyback_pct:80},
  {id:5, tier:'legendary', value_cents:2000, qty:5, buyback_pct:80}, {id:6, tier:'legendary', value_cents:4000, qty:5, buyback_pct:80},
  {id:7, tier:'grand', value_cents:20000, qty:1, buyback_pct:80}, {id:8, tier:'grand', value_cents:40000, qty:1, buyback_pct:80}, {id:9, tier:'grand', value_cents:80000, qty:1, buyback_pct:80},
];

t('tier odds are the set percentages, whatever the quantities', () => {
  const o = M.tierOdds(base, 0, SH); near(o.floor, 0.65*(1-1e-5), 1e-9); near(o.mid, 0.32*(1-1e-5), 1e-9); near(o.legendary, 0.03*(1-1e-5), 1e-9); near(o.grand, 1e-5, 1e-12);
  const big = base.map(c => c.id === 6 ? Object.assign({}, c, {qty:5000}) : c); near(M.tierOdds(big, 0, SH).legendary, o.legendary, 1e-12, 'qty must not matter');
});
t('inside a tier the cheapest card is the most likely: half the value = double the chance, regardless of quantity', () => {
  const o = M.cardOdds(base, 0, SH);
  near(o[1]/o[2], 2, 1e-6, 'floor'); near(o[3]/o[4], 2, 1e-6, 'mid'); near(o[5]/o[6], 2, 1e-6, 'legendary'); near(o[7]/o[9], 4, 1e-6, 'jackpot');
  near(o[1]+o[2], M.tierOdds(base, 0, SH).floor, 1e-12); near(o[3], 0.32*(1-1e-5)*2/3, 1e-9);
  const s = M.tierShares(base, SH); near(s[1], 2/3, 1e-9); near(s[7], 4/7, 1e-9); near(s[9], 1/7, 1e-9);
});
t('all card odds add up to exactly 1', () => { const o = M.cardOdds(base, 12345, SH); near(Object.values(o).reduce((a, b) => a + b, 0), 1, 1e-12); });
t('price: worked example by hand', () => {
  // weighted tier averages: floor 2/(1/25+1/50)=33.33  mid 266.67  legendary 2666.67  jackpot 3/(1/200+1/400+1/800)=342.857
  // non-jackpot EV = .65*33.33 + .32*266.67 + .03*2666.67 = 187.0   cost = .998*187.0 + .002*34285.71 = 255.198  /0.5 = 510.39 -> 511
  eq(M.packPrice(base, 50, 200, SH), 511);
  const d = M.describe(base, 50, 200, SH); near(d.tier_avg_cents.floor, 33.333, 0.01); near(d.grail_avg_cents, 34286, 1);
});
t('price: quantity never changes the price, stock running out does', () => {
  const more = base.map(c => Object.assign({}, c, {qty:c.qty*7})); eq(M.packPrice(more, 50, 200, SH), 511);
  const gone = base.map(c => c.id === 1 ? Object.assign({}, c, {qty:0}) : c); if(!(M.packPrice(gone, 50, 200, SH) > 511)) throw new Error('losing the cheapest floor card must raise the price');
});
t('price: simple cases and rounding up', () => {
  const c = [{id:1, tier:'floor', value_cents:100, qty:1, buyback_pct:80}];
  eq(M.packPrice(c, 50, 200, SH), 200); eq(M.packPrice(c, 0, 200, SH), 100); eq(M.packPrice(c, 75, 200, SH), 400); eq(M.packPrice(c, 100, 1, SH), 2000);
  eq(M.packPrice([{id:1, tier:'floor', value_cents:100, qty:1},{id:2, tier:'mid', value_cents:101, qty:1}], 0, 1, {floor:5000, mid:5000, legendary:0}), 101);   // 100.5 -> 101
});
t('price: cannot price with only a jackpot, or with no share on the tiers in stock', () => {
  eq(M.packPrice([base[6]], 50, 200, SH), 0); eq(M.packPrice([base[0]], 50, 200, {floor:0, mid:10000, legendary:0}), 0);
});
t('an empty tier hands its share to the others in proportion', () => {
  const noLeg = base.filter(c => c.tier !== 'legendary'), o = M.tierOdds(noLeg, 0, SH);
  eq(o.legendary, 0); near(o.floor/o.mid, 65/32, 1e-9); near(o.floor + o.mid + o.grand, 1, 1e-12);
});
t('jackpot chance: 0.001% with no spare profit, 0.5% when the top jackpot is covered, zero with none in stock', () => {
  const p = M.pool(base, SH); eq(M.grailPpb(0, p), 10000); eq(M.grailPpb(-5, p), 10000); eq(M.grailPpb(80000, p), 5000000); eq(M.grailPpb(40000, p), 10000 + 2495000);
  eq(M.grailPpb(80000, M.pool(base.filter(c => c.tier !== 'grand'), SH)), 0);
});
t('surplus: sales × (1-house) − payouts, floored', () => { eq(M.surplus(10000, 400, 50), 4600); eq(M.surplus(333, 0, 50), 166); });
t('decide: roll 1 picks jackpot or not, roll 2 the tier (or which jackpot), roll 3 the card', () => {
  eq(M.decide(0, 0, 0, base, 0, SH).cardId, 7); eq(M.decide(0, at(0.6), 0, base, 0, SH).cardId, 8); eq(M.decide(0, HI, 0, base, 0, SH).cardId, 9);
  eq(M.decide(HI, 0, 0, base, 0, SH).cardId, 1); eq(M.decide(HI, at(0.64), HI, base, 0, SH).cardId, 2);
  eq(M.decide(HI, at(0.66), 0, base, 0, SH).cardId, 3); eq(M.decide(HI, at(0.96), at(0.7), base, 0, SH).cardId, 4);
  eq(M.decide(HI, at(0.98), 0, base, 0, SH).cardId, 5); eq(M.decide(HI, HI, HI, base, 0, SH).cardId, 6);
  eq(M.decide(HI, at(0.98), 0, base, 0, SH).tier, 'legendary');
});
t('decide: sold out returns null; jackpot out of stock can never be hit', () => {
  eq(M.decide(0, 0, 0, base.filter(c => c.tier === 'grand'), 0, SH), null);
  eq(M.decide(0, 0, 0, base.filter(c => c.tier !== 'grand'), 999999, SH).grail, false);
});
t('rolls: hex → three 52-bit integers', () => { const r = M.rollsFromHex('f'.repeat(64)); eq(r.length, 3); eq(r[2], HI); eq(M.rollsFromHex('0'.repeat(64))[1], 0); });
t('cash-out fee: 5% between $1 and $50', () => {
  eq(M.cashoutFee(500), 100); eq(M.cashoutFee(2000), 100); eq(M.cashoutFee(10000), 500); eq(M.cashoutFee(100000), 5000); eq(M.cashoutFee(250000), 5000); eq(M.cashoutFee(2010), 101);
});
t('describe: keep-all margin equals the house %, sell-all is higher', () => {
  const d = M.describe(base, 50, 200, SH); near(d.margin_if_keep, 0.5, 0.002); if(!(d.margin_if_sell > d.margin_if_keep)) throw new Error('sell margin'); eq(d.grail_every, 500);
});

/* Long-run simulation with the real HMAC rolls. */
function simulate(house, sell, packs, seed, shares){
  const cards = base.map(c => Object.assign({}, c)), price = M.packPrice(cards, house, 200, shares); let sales = 0, payout = 0; const hits = {}, tiers = {floor:0, mid:0, legendary:0, grand:0};
  for(let n = 1; n <= packs; n++){
    const r = M.rollsFromHex(crypto.createHmac('sha256', seed).update('c:' + n).digest('hex')), d = M.decide(r[0], r[1], r[2], cards, M.surplus(sales, payout, house), shares);
    const c = cards.find(x => x.id === d.cardId); sales += price; payout += sell ? Math.floor(c.value_cents*c.buyback_pct/100) : c.value_cents; hits[c.id] = (hits[c.id]||0) + 1; tiers[c.tier]++;
  }
  return { margin: 1 - payout/sales, hits, tiers, n: packs };
}
t('simulation (600k packs): keep-all margin lands on the house %', () => { near(simulate(50, false, 600000, 'a', SH).margin, 0.5, 0.02, 'margin'); });
t('simulation: when everything is sold back the house still keeps its %, and the extra goes into more jackpots', () => {
  const k = simulate(50, false, 600000, 'b', SH), s = simulate(50, true, 600000, 'b', SH), jp = x => ((x.hits[7]||0) + (x.hits[8]||0) + (x.hits[9]||0))/x.n;
  if(!(s.margin > 0.48)) throw new Error('sell-all margin ' + s.margin); if(!(jp(s) > jp(k))) throw new Error('sell-all should see more jackpots');
});
t('simulation: 25% house also converges', () => { near(simulate(25, false, 600000, 'c', SH).margin, 0.25, 0.02, 'margin'); });
t('simulation: tiers hit at their set percentages and the cheap card in each tier wins about 2:1', () => {
  const s = simulate(50, false, 600000, 'd', SH);
  near(s.tiers.floor/s.n, 0.65, 0.005, 'floor'); near(s.tiers.mid/s.n, 0.32, 0.005, 'mid'); near(s.tiers.legendary/s.n, 0.03, 0.002, 'legendary');
  near(s.hits[1]/s.hits[2], 2, 0.05, 'floor split'); near(s.hits[3]/s.hits[4], 2, 0.05, 'mid split'); near(s.hits[5]/s.hits[6], 2, 0.12, 'legendary split');
});
t('simulation: jackpots are rare and the cheapest one hits most', () => {
  const s = simulate(50, false, 900000, 'e', SH), g = (s.hits[7]||0) + (s.hits[8]||0) + (s.hits[9]||0);
  near(g/s.n, 0.002, 0.0006, 'jackpot rate'); near((s.hits[7]||0)/g, 4/7, 0.05, 'cheap share'); near((s.hits[9]||0)/g, 1/7, 0.04, 'top share');
});
t('other tier percentages work the same (80 / 18 / 2)', () => {
  const sh = {floor:8000, mid:1800, legendary:200}, s = simulate(50, false, 400000, 'f', sh); near(s.tiers.floor/s.n, 0.8, 0.005); near(s.margin, 0.5, 0.025, 'margin');
});

/* ---- pack planner ---- */
t('planner: $500 and $1 cards, $2-$5 pack, 65/32/3 -> sorts them, sets the jackpot funding, lists what is missing', () => {
  const p = M.plan({cards:[{id:1, value_cents:50000},{id:2, value_cents:100}], lo:200, hi:500, house_pct:50, size:200, shares:SH});
  eq(p.ok, true); eq(p.assign.find(a => a.id === 1).tier, 'grand'); eq(p.assign.find(a => a.id === 2).tier, 'floor');
  if(!p.in_range) throw new Error('price ' + p.price_cents); eq(p.estimate, true);
  if(!(p.tiers.mid.need && p.tiers.legendary.need)) throw new Error('should ask for mid and legendary cards');
  near(p.tiers.floor.aim, 81, 1); near(p.tiers.mid.aim, 164, 1); near(p.tiers.legendary.aim, 1167, 1);
});
t('planner: with every tier filled the price is exact and inside the range', () => {
  const cards = [{id:1, value_cents:50000},{id:2, value_cents:100},{id:3, value_cents:50},{id:4, value_cents:150},{id:5, value_cents:250},{id:6, value_cents:1200}];
  const p = M.plan({cards, lo:200, hi:500, house_pct:50, size:300, shares:SH}); eq(p.estimate, false);
  const real = p.assign.map(a => ({id:a.id, tier:a.tier, qty:a.qty, value_cents:cards.find(c => c.id === a.id).value_cents, buyback_pct:80}));
  eq(M.packPrice(real, 50, p.rate_pcm, SH), p.price_cents); if(p.price_cents < 200 || p.price_cents > 500) throw new Error('price ' + p.price_cents);
  eq(p.assign.find(a => a.id === 6).tier, 'legendary'); eq(p.assign.find(a => a.id === 5).tier, 'mid'); eq(p.assign.find(a => a.id === 3).tier, 'floor');
  near(p.price_cents, 350, 12, 'jackpot funding should steer the price to the middle of the range');
});
t('planner: stock suggestion covers the expected pulls, more for the cheaper card', () => {
  const p = M.plan({cards:[{id:1, value_cents:50000},{id:2, value_cents:50},{id:3, value_cents:100}], lo:200, hi:500, house_pct:50, size:300, shares:SH});
  const a = p.tiers.floor.cards.find(c => c.id === 2), b = p.tiers.floor.cards.find(c => c.id === 3); eq(a.qty, 130); eq(b.qty, 65);
});
t('planner: several jackpots all go to the jackpot tier', () => {
  const p = M.plan({cards:[{id:1, value_cents:80000},{id:2, value_cents:40000},{id:3, value_cents:20000},{id:4, value_cents:100}], lo:300, hi:600, house_pct:50, size:200, shares:SH});
  eq(p.assign.filter(a => a.tier === 'grand').length, 3);
});
t('planner: explains when the cards cannot reach the price range, and rejects bad percentages', () => {
  const p = M.plan({cards:[{id:1, value_cents:50000},{id:2, value_cents:300},{id:3, value_cents:900},{id:4, value_cents:5000}], lo:200, hi:300, house_pct:50, size:200, shares:SH});
  eq(p.in_range, false); if(!p.notes.some(n => /above your/.test(n))) throw new Error(p.notes.join('|'));
  eq(M.plan({cards:[], lo:200, hi:300, house_pct:50, shares:{floor:5000, mid:3000, legendary:300}}).ok, false);
});
t('planner fuzz: 400 random card sets never crash, every card is assigned once, price matches the engine', () => {
  for(let i = 0; i < 400; i++){ const n = 1 + Math.floor(Math.random()*12), cards = []; for(let k = 0; k < n; k++) cards.push({id:k+1, value_cents:1 + Math.floor(Math.pow(Math.random(), 3)*90000)});
    const lo = 100 + Math.floor(Math.random()*900), hi = lo + Math.floor(Math.random()*1500), f = 4000 + Math.floor(Math.random()*5000), m = Math.floor((10000-f)*Math.random()), sh = {floor:f, mid:m, legendary:10000-f-m};
    const h = Math.floor(Math.random()*90), p = M.plan({cards, lo, hi, house_pct:h, size:50 + Math.floor(Math.random()*400), shares:sh});
    if(!p.ok || p.price_cents <= 0 || new Set(p.assign.map(a => a.id)).size !== cards.length) throw new Error('bad plan ' + JSON.stringify({lo, hi, sh}));
    if(!p.estimate){ const real = p.assign.map(a => ({id:a.id, tier:a.tier, qty:a.qty, value_cents:cards.find(c => c.id === a.id).value_cents, buyback_pct:80}));
      if(M.packPrice(real, h, p.rate_pcm, sh) !== p.price_cents) throw new Error('price mismatch'); } }
});

console.log('\n' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
