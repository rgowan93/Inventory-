/* House Rips — pricing + odds engine (integer math only; mirrored 1:1 by the SQL in
   supabase/migrations/20261129_house_rips.sql — the server is the authority, this file
   powers the live preview in the game builder and the unit tests).

   Model
   -----
   A game is a pool of card copies. Tiers: floor | mid | legendary | grand (the grail).
   • Grail chance is a sliding scale: 0.001% when the game has no spare profit, rising
     evenly to 0.5% once the spare profit covers the grail's value.
       spare profit = sales × (1 − house%) − payouts
     (a pull that is still undecided counts at full card value).
   • If the grail does not hit, one non-grail copy is picked evenly from the pool,
     so tier odds follow the quantities staff loaded.
   • Pack price = expected cost of a pack ÷ (1 − house%), where expected cost uses FULL
     card value (the worst case: every customer keeps the card) and funds the grail at
     the game's "grail rate". Buybacks below 100% are extra margin on top. */
(function(root){
  'use strict';
  var GRAIL_MIN_PPB = 10000;      // 0.001%
  var GRAIL_MAX_PPB = 5000000;    // 0.5%
  var RATE_MIN = 1, RATE_MAX = 500;   // grail funding rate, per 100,000 packs (0.001% .. 0.5%)
  var HOUSE_MAX = 95;
  var TWO52 = 4503599627370496n;
  var TIERS = ['floor','mid','legendary','grand'];

  function int(v){ v = Math.round(Number(v)); return isFinite(v) ? v : 0; }
  function clampRate(r){ r = int(r); return Math.min(RATE_MAX, Math.max(RATE_MIN, r)); }
  function clampHouse(h){ h = int(h); return Math.min(HOUSE_MAX, Math.max(0, h)); }

  /* cards: [{id, tier, value_cents, qty, buyback_pct}] — only qty>0 counts */
  function pool(cards){
    var p = { n:0, vsum:0, bsum:0, gq:0, gsum:0, gmax:0, tiers:{floor:0,mid:0,legendary:0,grand:0}, list:[] };
    (cards||[]).slice().sort(function(a,b){ return Number(a.id)-Number(b.id); }).forEach(function(c){
      var q = Math.max(0,int(c.qty)), v = Math.max(0,int(c.value_cents));
      if(q<=0) return;
      var t = TIERS.indexOf(c.tier)>=0 ? c.tier : 'floor';
      p.tiers[t] += q;
      if(t==='grand'){ p.gq += q; p.gsum += q*v; if(v>p.gmax) p.gmax = v; }
      else { p.n += q; p.vsum += q*v; p.bsum += q*Math.floor(v*Math.min(100,Math.max(0,int(c.buyback_pct)))/100); p.list.push({id:c.id, qty:q}); }
    });
    return p;
  }

  /* Pack price in cents (0 = cannot price yet: needs at least one non-grail card). */
  function packPrice(cards, housePct, ratePcm){
    var p = pool(cards), h = clampHouse(housePct), r = p.gq>0 ? clampRate(ratePcm) : 0;
    if(p.n<=0) return 0;
    var gq = BigInt(p.gq>0 ? p.gq : 1);
    var num = (100000n-BigInt(r))*BigInt(p.vsum)*gq + BigInt(r)*BigInt(p.gsum)*BigInt(p.n);
    var den = 100000n*BigInt(p.n)*gq*BigInt(100-h);
    var price = (num*100n + den - 1n)/den;   // ceil
    return Number(price < 1n ? 1n : price);
  }

  function surplus(salesCents, payoutCents, housePct){
    return Math.floor(int(salesCents)*(100-clampHouse(housePct))/100) - int(payoutCents);
  }
  /* live grail chance, parts per billion */
  function grailPpb(surplusCents, p){
    if(!p || p.gq<=0) return 0;
    if(p.gmax<=0) return GRAIL_MIN_PPB;
    var s = Math.min(p.gmax, Math.max(0, int(surplusCents)));
    return GRAIL_MIN_PPB + Number(BigInt(GRAIL_MAX_PPB-GRAIL_MIN_PPB)*BigInt(s)/BigInt(p.gmax));
  }

  /* Tier odds for display, as fractions that sum to 1. */
  function tierOdds(cards, surplusCents){
    var p = pool(cards), g = grailPpb(surplusCents, p)/1e9, o = {floor:0,mid:0,legendary:0,grand:0};
    if(p.n<=0){ return o; }
    o.grand = g;
    ['floor','mid','legendary'].forEach(function(t){ o[t] = (1-g)*p.tiers[t]/p.n; });
    return o;
  }

  /* Decide a pull from two 52-bit rolls. Returns {grail:true} or {cardId}. */
  function decide(roll1, roll2, cards, surplusCents){
    var p = pool(cards);
    if(p.n<=0) return null;   // sold out: never a grail-only pool
    var g = BigInt(grailPpb(surplusCents, p));
    if(p.gq>0 && BigInt(roll1)*1000000000n < g*TWO52){
      var gl = (cards||[]).filter(function(c){ return c.tier==='grand' && int(c.qty)>0; }).sort(function(a,b){ return Number(a.id)-Number(b.id); });
      var gi = Number(BigInt(roll2)*BigInt(p.gq)/TWO52), acc = 0;
      for(var k=0;k<gl.length;k++){ acc += int(gl[k].qty); if(gi<acc) return {grail:true, cardId:gl[k].id}; }
      return {grail:true, cardId:gl[gl.length-1].id};
    }
    var idx = Number(BigInt(roll2)*BigInt(p.n)/TWO52), a = 0;
    for(var i=0;i<p.list.length;i++){ a += p.list[i].qty; if(idx<a) return {grail:false, cardId:p.list[i].id}; }
    return {grail:false, cardId:p.list[p.list.length-1].id};
  }
  /* hex digest (64 chars) -> the two rolls */
  function rollsFromHex(hex){ return [ parseInt(hex.slice(0,13),16), parseInt(hex.slice(13,26),16) ]; }

  /* Cash-out fee: 5%, minimum $1, maximum $50. */
  function cashoutFee(amountCents){ var a = int(amountCents); return Math.min(5000, Math.max(100, Math.round(a*5/100))); }

  /* What staff see in the builder. */
  function describe(cards, housePct, ratePcm){
    var p = pool(cards), price = packPrice(cards, housePct, ratePcm), h = clampHouse(housePct);
    var r = p.gq>0 ? clampRate(ratePcm) : 0;
    var evKeep = p.n>0 ? ((100000-r)*p.vsum/p.n + (p.gq>0 ? r*p.gsum/p.gq : 0))/100000 : 0;
    var evSell = p.n>0 ? ((100000-r)*p.bsum/p.n + (p.gq>0 ? r*p.gsum/p.gq : 0))/100000 : 0;
    return {
      price_cents: price, house_pct: h, rate_pcm: r, pool: p,
      avg_pull_cents: Math.round(evKeep),
      margin_if_keep: price>0 ? 1-evKeep/price : 0,
      margin_if_sell: price>0 ? 1-evSell/price : 0,
      grail_every: r>0 ? Math.round(100000/r) : 0,
      odds_start: tierOdds(cards, 0),
      odds_max: tierOdds(cards, p.gmax)
    };
  }

  var api = { GRAIL_MIN_PPB:GRAIL_MIN_PPB, GRAIL_MAX_PPB:GRAIL_MAX_PPB, RATE_MIN:RATE_MIN, RATE_MAX:RATE_MAX, HOUSE_MAX:HOUSE_MAX, TIERS:TIERS,
    pool:pool, packPrice:packPrice, surplus:surplus, grailPpb:grailPpb, tierOdds:tierOdds, decide:decide, rollsFromHex:rollsFromHex,
    cashoutFee:cashoutFee, describe:describe };
  if(typeof module!=='undefined' && module.exports) module.exports = api; else root.RipsMath = api;
})(typeof window!=='undefined' ? window : globalThis);
