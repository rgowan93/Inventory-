/* House Rips engine tests — run: node tests/rips-math-test.js */
const M = require('../rips-math.js');
const crypto = require('crypto');
let pass = 0, fail = 0;
function t(name, fn){ try{ fn(); pass++; console.log('ok   ' + name); }catch(e){ fail++; console.log('FAIL ' + name + ' :: ' + e.message); } }
function eq(a, b, m){ if(a !== b) throw new Error((m||'') + ' expected ' + b + ' got ' + a); }
function near(a, b, tol, m){ if(Math.abs(a-b) > tol) throw new Error((m||'') + ' expected ~' + b + ' got ' + a); }

const base = [
  {id:1, tier:'grand',     value_cents:50000, qty:1,  buyback_pct:80},
  {id:2, tier:'floor',     value_cents:25,    qty:80, buyback_pct:80},
  {id:3, tier:'mid',       value_cents:500,   qty:15, buyback_pct:80},
  {id:4, tier:'legendary', value_cents:2000,  qty:5,  buyback_pct:80},
];

t('price: no grail, simple average / (1-house)', () => {
  const c = [{id:1,tier:'floor',value_cents:100,qty:10,buyback_pct:80}];
  eq(M.packPrice(c, 50, 200), 200); eq(M.packPrice(c, 0, 200), 100); eq(M.packPrice(c, 75, 200), 400);
});
t('price: rounds up to the next cent', () => {
  const c = [{id:1,tier:'floor',value_cents:100,qty:1,buyback_pct:80},{id:2,tier:'floor',value_cents:101,qty:2,buyback_pct:80}];
  eq(M.packPrice(c, 0, 1), 101);   // mean 100.67 -> 101
});
t('price: grail funding adds rate × grail value', () => {
  // non-grail mean = (80*25+15*500+5*2000)/100 = 195c ; r=0.2% ; cost = .998*195 + .002*50000 = 294.61 ; /0.5 = 589.22 -> 590
  eq(M.packPrice(base, 50, 200), 590);
});
t('price: cannot price with only a grail', () => { eq(M.packPrice([base[0]], 50, 200), 0); });
t('price: house % clamps at 95', () => { eq(M.packPrice([{id:1,tier:'floor',value_cents:100,qty:1,buyback_pct:0}], 100, 1), 2000); });
t('price: zero-qty cards are ignored', () => {
  eq(M.packPrice(base.concat([{id:9,tier:'legendary',value_cents:999999,qty:0,buyback_pct:80}]), 50, 200), 590);
});
t('grail odds: 0.001% with no spare profit, 0.5% when grail is covered, even slide', () => {
  const p = M.pool(base);
  eq(M.grailPpb(0, p), 10000); eq(M.grailPpb(-99999, p), 10000);
  eq(M.grailPpb(50000, p), 5000000); eq(M.grailPpb(9999999, p), 5000000);
  eq(M.grailPpb(25000, p), 10000 + 2495000);
});
t('grail odds: zero when there is no grail in stock', () => {
  eq(M.grailPpb(50000, M.pool(base.slice(1))), 0);
  eq(M.tierOdds(base.slice(1), 50000).grand, 0);
});
t('tier odds sum to 1 and follow quantities', () => {
  const o = M.tierOdds(base, 0); near(o.floor + o.mid + o.legendary + o.grand, 1, 1e-12);
  near(o.floor, 0.8*(1-0.00001), 1e-12); near(o.grand, 0.00001, 1e-15);
});
t('surplus: sales × (1-house) − payouts, floored', () => { eq(M.surplus(10000, 400, 50), 4600); eq(M.surplus(333, 0, 50), 166); });
t('decide: roll below the grail line hits the grail, above picks from the pool in id order', () => {
  eq(M.decide(0, 0, base, 0).grail, true);
  const hi = 2**52 - 1;
  eq(M.decide(hi, 0, base, 0).cardId, 2); eq(M.decide(hi, hi, base, 0).cardId, 4);
  eq(M.decide(hi, Math.floor(2**52*0.85), base, 0).cardId, 3);
});
t('decide: grail out of stock can never be hit', () => { eq(M.decide(0, 0, base.slice(1), 999999).grail, false); });
t('cash-out fee: 5% between $1 and $50', () => {
  eq(M.cashoutFee(500), 100); eq(M.cashoutFee(2000), 100); eq(M.cashoutFee(10000), 500);
  eq(M.cashoutFee(100000), 5000); eq(M.cashoutFee(250000), 5000); eq(M.cashoutFee(2010), 101);
});
t('describe: margins — keep-all equals house %, sell-all is higher', () => {
  const d = M.describe(base, 50, 200);
  near(d.margin_if_keep, 0.5, 0.002); if(!(d.margin_if_sell > d.margin_if_keep)) throw new Error('sell margin should exceed keep margin');
  eq(d.grail_every, 500);
});

/* Long-run simulation with the real HMAC roll: the house margin must land on the target
   when every card is kept, and above it when every card is sold back. Grails restock. */
function simulate(houseHold, sellBack, packs, seed){
  const cards = base.map(c => Object.assign({}, c));
  const price = M.packPrice(cards, houseHold, 200);
  let sales = 0, payout = 0, grails = 0;
  for(let n = 1; n <= packs; n++){
    const hex = crypto.createHmac('sha256', seed).update('client:' + n).digest('hex');
    const r = M.rollsFromHex(hex);
    const d = M.decide(r[0], r[1], cards, M.surplus(sales, payout, houseHold));
    const card = cards.find(c => c.id === d.cardId);
    sales += price;
    payout += sellBack ? Math.floor(card.value_cents*card.buyback_pct/100) : card.value_cents;
    if(d.grail) grails++;
  }
  return { margin: 1 - payout/sales, grails, price };
}
t('simulation: keep-all margin converges on the house % (400k packs)', () => {
  const s = simulate(50, false, 400000, 'seed-a'); near(s.margin, 0.5, 0.02, 'margin'); if(s.grails < 300) throw new Error('grails too rare: ' + s.grails);
});
t('simulation: sell-all margin is above the house %', () => {
  const s = simulate(50, true, 400000, 'seed-b'); if(!(s.margin > 0.5)) throw new Error('margin ' + s.margin);
});
t('simulation: 25% house also converges', () => { near(simulate(25, false, 400000, 'seed-c').margin, 0.25, 0.02, 'margin'); });
t('simulation: grail rate tracks the funding rate (about 1 in 500)', () => {
  const s = simulate(50, false, 400000, 'seed-d'); near(s.grails/400000, 0.002, 0.0006, 'rate');
});
t('rolls: hex → two 52-bit integers', () => {
  const r = M.rollsFromHex('f'.repeat(64)); eq(r[0], 2**52-1); eq(r[1], 2**52-1);
  eq(M.rollsFromHex('0'.repeat(64))[0], 0);
});

console.log('\n' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
