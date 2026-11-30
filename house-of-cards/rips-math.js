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
   • A pack can hold several grails. When the grail hits, WHICH grail is weighted by
     1 ÷ value, so a card worth twice as much is half as likely. Every grail then costs
     the house the same on average, and pricing uses that weighted average.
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
  var WSCALE = 1000000000000n;   // grail weight per copy = floor(1e12 / value in cents)
  function gw(v){ v = Math.max(1, int(v)); return WSCALE / BigInt(v); }

  function int(v){ v = Math.round(Number(v)); return isFinite(v) ? v : 0; }
  function clampRate(r){ r = int(r); return Math.min(RATE_MAX, Math.max(RATE_MIN, r)); }
  function clampHouse(h){ h = int(h); return Math.min(HOUSE_MAX, Math.max(0, h)); }

  /* cards: [{id, tier, value_cents, qty, buyback_pct}] — only qty>0 counts */
  function pool(cards){
    var p = { n:0, vsum:0, bsum:0, gq:0, gsum:0, gmax:0, gW:0n, gWV:0n, gWB:0n, glist:[], tiers:{floor:0,mid:0,legendary:0,grand:0}, list:[] };
    (cards||[]).slice().sort(function(a,b){ return Number(a.id)-Number(b.id); }).forEach(function(c){
      var q = Math.max(0,int(c.qty)), v = Math.max(0,int(c.value_cents));
      if(q<=0) return;
      var t = TIERS.indexOf(c.tier)>=0 ? c.tier : 'floor';
      p.tiers[t] += q;
      if(t==='grand'){ var w = gw(v)*BigInt(q); p.gq += q; p.gsum += q*v; if(v>p.gmax) p.gmax = v; p.gW += w; p.gWV += w*BigInt(v); p.gWB += w*BigInt(Math.floor(v*Math.min(100,Math.max(0,int(c.buyback_pct)))/100)); p.glist.push({id:c.id, w:w}); }
      else { p.n += q; p.vsum += q*v; p.bsum += q*Math.floor(v*Math.min(100,Math.max(0,int(c.buyback_pct)))/100); p.list.push({id:c.id, qty:q}); }
    });
    return p;
  }

  /* Pack price in cents (0 = cannot price yet: needs at least one non-grail card). */
  function packPrice(cards, housePct, ratePcm){
    var p = pool(cards), h = clampHouse(housePct), r = p.gq>0 ? clampRate(ratePcm) : 0;
    if(p.n<=0) return 0;
    var W = p.gq>0 ? p.gW : 1n, WV = p.gq>0 ? p.gWV : 0n;             // weighted-average grail value = WV / W
    var num = (100000n-BigInt(r))*BigInt(p.vsum)*W + BigInt(r)*WV*BigInt(p.n);
    var den = 100000n*BigInt(p.n)*W*BigInt(100-h);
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
      var gi = BigInt(roll2)*p.gW/TWO52, acc = 0n;                   // pricier grails carry less weight
      for(var k=0;k<p.glist.length;k++){ acc += p.glist[k].w; if(gi<acc) return {grail:true, cardId:p.glist[k].id}; }
      return {grail:true, cardId:p.glist[p.glist.length-1].id};
    }
    var idx = Number(BigInt(roll2)*BigInt(p.n)/TWO52), a = 0;
    for(var i=0;i<p.list.length;i++){ a += p.list[i].qty; if(idx<a) return {grail:false, cardId:p.list[i].id}; }
    return {grail:false, cardId:p.list[p.list.length-1].id};
  }
  /* share of jackpot hits each grail card gets (id -> fraction) */
  function grailShares(cards){ var p = pool(cards), o = {}; p.glist.forEach(function(g){ o[g.id] = Number(g.w)/Number(p.gW); }); return o; }
  /* chance of one specific card on the next pull */
  function cardOdds(cards, surplusCents){
    var p = pool(cards), g = grailPpb(surplusCents, p)/1e9, sh = grailShares(cards), o = {};
    (cards||[]).forEach(function(c){ var q = Math.max(0,int(c.qty)); o[c.id] = q<=0 || p.n<=0 ? 0 : (c.tier==='grand' ? g*(sh[c.id]||0) : (1-g)*q/p.n); });
    return o;
  }

  /* ---- pack planner ------------------------------------------------------------
     Give it card values and the pack price range you want. It sorts the cards into
     tiers, works out how many of each to load, and says what is still missing.
     Tier rule, with P = the middle of the price range:
       grand  >= 25 x P (and within 5x of the top card)   legendary 5 x P and up
       mid    P and up (a pull that beats the pack price)  floor     below P          */
  function plan(o){
    var lo = Math.max(1,int(o.lo)), hi = Math.max(lo,int(o.hi)), h = clampHouse(o.house_pct), N = Math.max(20, Math.min(5000, int(o.size)||200));
    var P = (lo+hi)/2, B = P*(100-h)/100, cards = (o.cards||[]).filter(function(c){ return int(c.value_cents)>0; });
    var max = cards.reduce(function(a,c){ return Math.max(a,int(c.value_cents)); }, 0), tG = Math.max(25*P, 0.2*max), notes = [];
    function tierOf(v){ return v>=tG ? 'grand' : v>=5*P ? 'legendary' : v>=P ? 'mid' : 'floor'; }
    var by = {grand:[], legendary:[], mid:[], floor:[]}; cards.forEach(function(c){ by[tierOf(int(c.value_cents))].push(c); });
    TIERS.forEach(function(t){ by[t].sort(function(a,b){ return int(a.value_cents)-int(b.value_cents); }); });
    var range = { floor:[Math.max(1,Math.round(P*0.08)), Math.round(P*0.6)], mid:[Math.round(P), Math.round(P*5)-1], legendary:[Math.round(P*5), Math.max(Math.round(P*5), Math.round(tG)-1)], grand:[Math.round(tG), null] };
    var aim = { floor:Math.round(P*0.3), mid:Math.round(P*2), legendary:Math.round(Math.min(P*10, (P*5+tG)/2)) };
    function avg(t){ return by[t].length ? by[t].reduce(function(a,c){ return a+int(c.value_cents); }, 0)/by[t].length : aim[t]; }
    var vf = avg('floor'), vm = avg('mid'), vl = avg('legendary');
    var G = by.grand.length ? by.grand.length / by.grand.reduce(function(a,c){ return a+1/int(c.value_cents); }, 0) : 0;
    if(!by.grand.length) notes.push('No jackpot card yet. Add one worth at least '+money(tG)+' to give this pack a jackpot.');
    var best = null;
    for(var k=0.05;k<=4;k+=0.01){
      var r = G>0 ? Math.min(0.005, Math.max(0.00001, k*0.25*B/G)) : 0, pl = k*0.15*B/vl, pm = k*0.25*B/vm, pf = 1-r-pl-pm;
      if(pf<0.5) break;
      var price = (r*G + pl*vl + pm*vm + pf*vf)*100/(100-h), d = Math.abs(price-P), inr = price>=lo && price<=hi;
      if(!best || (inr && !best.inr) || (inr===best.inr && d<best.d)) best = {k:k, r:r, pl:pl, pm:pm, pf:pf, price:price, d:d, inr:inr};
    }
    if(!best.inr){
      if(best.price>hi) notes.push('These cards cannot make a pack as cheap as '+money(hi)+'. The lowest it can go is about '+money(best.price)+'. Use cheaper floor cards (about '+money(range.floor[1])+' or less) or raise the top price.');
      else notes.push('These cards make a pack cheaper than '+money(lo)+' (about '+money(best.price)+'). Add more valuable cards or lower the bottom price.');
    }
    /* every card you entered gets at least one copy */
    var nl = Math.max(1, by.legendary.length, Math.round(best.pl/(1-best.r)*N)), nm = Math.max(1, by.mid.length, Math.round(best.pm/(1-best.r)*N)), nf = Math.max(1, by.floor.length, N-nl-nm), cnt = {floor:nf, mid:nm, legendary:nl};
    var rate = G>0 ? clampRate(Math.round(best.r*100000)) : 1, assign = [], tiers = {}, synth = [];
    by.grand.forEach(function(c){ assign.push({id:c.id, tier:'grand', qty:Math.max(1,int(c.qty)||1)}); synth.push({id:'g'+synth.length, tier:'grand', value_cents:int(c.value_cents), qty:Math.max(1,int(c.qty)||1), buyback_pct:80}); });
    tiers.grand = { cards:by.grand.map(function(c){ return {id:c.id, value_cents:int(c.value_cents), qty:Math.max(1,int(c.qty)||1)}; }), range:range.grand, need:by.grand.length?0:1 };
    ['legendary','mid','floor'].forEach(function(t){
      var cs = by[t], n = cnt[t], rows = [];
      if(cs.length){ var base = Math.floor(n/cs.length), extra = n-base*cs.length;                       // extras go to the cheapest cards
        cs.forEach(function(c, i){ var q = base+(i<extra?1:0); rows.push({id:c.id, value_cents:int(c.value_cents), qty:q}); assign.push({id:c.id, tier:t, qty:q}); synth.push({id:t+i, tier:t, value_cents:int(c.value_cents), qty:q, buyback_pct:80}); }); }
      else synth.push({id:t+'x', tier:t, value_cents:aim[t], qty:n, buyback_pct:80});
      tiers[t] = { cards:rows, range:range[t], aim:aim[t], qty:n, chance:n/(nl+nm+nf)*(1-best.r), need:cs.length?0:n };
    });
    var price_cents = packPrice(synth, h, rate);
    return { ok:true, in_range:price_cents>=lo && price_cents<=hi, price_cents:price_cents, estimate:['legendary','mid','floor'].some(function(t){ return !by[t].length; }),
      rate_pcm:rate, size:nl+nm+nf, tiers:tiers, assign:assign, notes:notes, target_cents:Math.round(P), grail_avg_cents:Math.round(G) };
  }
  function money(c){ c = Math.round(Number(c)||0); return '$'+Math.floor(c/100).toLocaleString('en-US')+'.'+String(c%100).padStart(2,'0'); }

  /* hex digest (64 chars) -> the two rolls */
  function rollsFromHex(hex){ return [ parseInt(hex.slice(0,13),16), parseInt(hex.slice(13,26),16) ]; }

  /* Cash-out fee: 5%, minimum $1, maximum $50. */
  function cashoutFee(amountCents){ var a = int(amountCents); return Math.min(5000, Math.max(100, Math.round(a*5/100))); }

  /* What staff see in the builder. */
  function describe(cards, housePct, ratePcm){
    var p = pool(cards), price = packPrice(cards, housePct, ratePcm), h = clampHouse(housePct);
    var r = p.gq>0 ? clampRate(ratePcm) : 0;
    var gAvg = p.gq>0 ? Number(p.gWV*1000n/p.gW)/1000 : 0, gAvgB = p.gq>0 ? Number(p.gWB*1000n/p.gW)/1000 : 0;
    var evKeep = p.n>0 ? ((100000-r)*p.vsum/p.n + r*gAvg)/100000 : 0;
    var evSell = p.n>0 ? ((100000-r)*p.bsum/p.n + r*gAvgB)/100000 : 0;
    return {
      price_cents: price, house_pct: h, rate_pcm: r, pool: p, grail_avg_cents: Math.round(gAvg),
      avg_pull_cents: Math.round(evKeep),
      margin_if_keep: price>0 ? 1-evKeep/price : 0,
      margin_if_sell: price>0 ? 1-evSell/price : 0,
      grail_every: r>0 ? Math.round(100000/r) : 0,
      odds_start: tierOdds(cards, 0),
      odds_max: tierOdds(cards, p.gmax)
    };
  }

  var api = { GRAIL_MIN_PPB:GRAIL_MIN_PPB, GRAIL_MAX_PPB:GRAIL_MAX_PPB, RATE_MIN:RATE_MIN, RATE_MAX:RATE_MAX, HOUSE_MAX:HOUSE_MAX, TIERS:TIERS,
    pool:pool, grailShares:grailShares, cardOdds:cardOdds, plan:plan, packPrice:packPrice, surplus:surplus, grailPpb:grailPpb, tierOdds:tierOdds, decide:decide, rollsFromHex:rollsFromHex,
    cashoutFee:cashoutFee, describe:describe };
  if(typeof module!=='undefined' && module.exports) module.exports = api; else root.RipsMath = api;
})(typeof window!=='undefined' ? window : globalThis);
