/* House Rips — pricing + odds engine (integer math only; mirrored 1:1 by the SQL in
   supabase/migrations/20261203_house_rips_tier_shares.sql — the server is the authority,
   this file powers the live previews and the unit tests).

   Model
   -----
   Tiers: floor | mid | legendary | grand (the jackpot).
   1. Jackpot chance is a sliding scale: 0.001% when the pack has no spare profit, rising
      evenly to 0.5% once the spare profit covers the top jackpot card.
        spare profit = sales × (1 − house%) − payouts   (an undecided pull counts at full value)
   2. Otherwise the pull lands in floor / mid / legendary by the pack's TIER SHARES
      (for example 65% / 32% / 3%). A tier with nothing in stock is skipped and the
      others share its part in proportion.
   3. Inside the tier (and among jackpots) the card is weighted by 1 ÷ value, so the
      cheapest card is the most likely and a card worth twice as much is half as likely.
      Quantity is only stock: it never changes the odds, a card just drops out at zero.
   Pack price = expected value of a pull (at FULL card value, the worst case where every
   customer keeps the card) ÷ (1 − house%). Buybacks below 100% are extra margin on top. */
(function(root){
  'use strict';
  var GRAIL_MIN_PPB = 10000;      // 0.001%
  var GRAIL_MAX_PPB = 5000000;    // 0.5%
  var RATE_MIN = 1, RATE_MAX = 500;   // jackpot funding rate used for pricing, per 100,000 packs
  var HOUSE_MAX = 95;
  var TWO52 = 4503599627370496n;
  var WSCALE = 1000000000000n;    // card weight = floor(1e12 / value in cents)
  var TIERS = ['floor','mid','legendary','grand'], NG = ['floor','mid','legendary'];
  var DEFAULT_SHARES = { floor:6500, mid:3200, legendary:300 };   // hundredths of a percent, total 10000

  function int(v){ v = Math.round(Number(v)); return isFinite(v) ? v : 0; }
  function clampRate(r){ r = int(r); return Math.min(RATE_MAX, Math.max(RATE_MIN, r)); }
  function clampHouse(h){ h = int(h); return Math.min(HOUSE_MAX, Math.max(0, h)); }
  function gw(v){ return WSCALE / BigInt(Math.max(1, int(v))); }
  function sharesOf(s){ s = s||DEFAULT_SHARES; return { floor:Math.max(0,int(s.floor)), mid:Math.max(0,int(s.mid)), legendary:Math.max(0,int(s.legendary)) }; }

  /* cards: [{id, tier, value_cents, qty, buyback_pct}] — only qty>0 is in play */
  function pool(cards, shares){
    var S = sharesOf(shares), p = { t:{}, sact:0, n:0, gq:0, gmax:0, stock:{floor:0,mid:0,legendary:0,grand:0} };
    TIERS.forEach(function(t){ p.t[t] = { W:0n, WV:0n, WB:0n, list:[], share:0 }; });
    (cards||[]).slice().sort(function(a,b){ return Number(a.id)-Number(b.id); }).forEach(function(c){
      var q = Math.max(0,int(c.qty)), v = Math.max(0,int(c.value_cents)); if(q<=0) return;
      var t = TIERS.indexOf(c.tier)>=0 ? c.tier : 'floor', w = gw(v), T = p.t[t];
      T.W += w; T.WV += w*BigInt(v); T.WB += w*BigInt(Math.floor(v*Math.min(100,Math.max(0,int(c.buyback_pct)))/100)); T.list.push({id:c.id, w:w});
      p.stock[t] += q;
      if(t==='grand'){ p.gq += q; if(v>p.gmax) p.gmax = v; } else p.n += q;
    });
    NG.forEach(function(t){ p.t[t].share = p.t[t].list.length ? S[t] : 0; p.sact += p.t[t].share; });   // empty tiers hand their share to the rest
    return p;
  }

  /* expected non-jackpot value as an exact fraction {num, den}; den = sact × ΠW of the tiers in play */
  function evFrac(p, key){
    var den = BigInt(p.sact), num = 0n;
    NG.forEach(function(t){ if(p.t[t].share>0) den *= p.t[t].W; });
    NG.forEach(function(t){ var T = p.t[t]; if(T.share<=0) return; var term = BigInt(T.share)*T[key]; NG.forEach(function(u){ if(u!==t && p.t[u].share>0) term *= p.t[u].W; }); num += term; });
    return { num:num, den:den };
  }
  /* Pack price in cents (0 = cannot price yet: needs a non-jackpot card in stock with a share). */
  function packPrice(cards, housePct, ratePcm, shares){
    var p = pool(cards, shares), h = clampHouse(housePct), G = p.t.grand, r = G.list.length ? clampRate(ratePcm) : 0;
    if(p.sact<=0) return 0;
    var ev = evFrac(p, 'WV'), Wg = G.list.length ? G.W : 1n, WVg = G.list.length ? G.WV : 0n;
    var num = (100000n-BigInt(r))*ev.num*Wg + BigInt(r)*WVg*ev.den;
    var den = 100000n*ev.den*Wg*BigInt(100-h);
    var price = (num*100n + den - 1n)/den;   // exact round-up
    return Number(price < 1n ? 1n : price);
  }

  function surplus(salesCents, payoutCents, housePct){
    return Math.floor(int(salesCents)*(100-clampHouse(housePct))/100) - int(payoutCents);
  }
  /* live jackpot chance, parts per billion */
  function grailPpb(surplusCents, p){
    if(!p || p.gq<=0) return 0;
    if(p.gmax<=0) return GRAIL_MIN_PPB;
    var s = Math.min(p.gmax, Math.max(0, int(surplusCents)));
    return GRAIL_MIN_PPB + Number(BigInt(GRAIL_MAX_PPB-GRAIL_MIN_PPB)*BigInt(s)/BigInt(p.gmax));
  }

  /* odds from a known jackpot chance (ppb): { tiers:{floor,mid,legendary,grand}, card:{id:chance}, playable } */
  function oddsFromPpb(cards, shares, ppb){
    var p = pool(cards, shares), o = { tiers:{floor:0,mid:0,legendary:0,grand:0}, card:{}, playable:p.sact>0, pool:p };
    (cards||[]).forEach(function(c){ o.card[c.id] = 0; });
    if(p.sact<=0) return o;
    var g = p.gq>0 ? int(ppb)/1e9 : 0; o.tiers.grand = g;
    p.t.grand.list.forEach(function(x){ o.card[x.id] = g*Number(x.w)/Number(p.t.grand.W); });
    NG.forEach(function(t){ var T = p.t[t]; if(T.share<=0) return; var tp = (1-g)*T.share/p.sact; o.tiers[t] = tp; T.list.forEach(function(x){ o.card[x.id] = tp*Number(x.w)/Number(T.W); }); });
    return o;
  }
  function tierOdds(cards, surplusCents, shares){ return oddsFromPpb(cards, shares, grailPpb(surplusCents, pool(cards, shares))).tiers; }
  function cardOdds(cards, surplusCents, shares){ return oddsFromPpb(cards, shares, grailPpb(surplusCents, pool(cards, shares))).card; }
  /* share of the tier each card takes (id -> fraction of its own tier) */
  function tierShares(cards, shares){ var p = pool(cards, shares), o = {}; TIERS.forEach(function(t){ var T = p.t[t]; T.list.forEach(function(x){ o[x.id] = Number(x.w)/Number(T.W); }); }); return o; }
  function grailShares(cards){ var p = pool(cards), o = {}; p.t.grand.list.forEach(function(x){ o[x.id] = Number(x.w)/Number(p.t.grand.W); }); return o; }

  function pickIn(T, roll){ var i = BigInt(roll)*T.W/TWO52, acc = 0n; for(var k=0;k<T.list.length;k++){ acc += T.list[k].w; if(i<acc) return T.list[k].id; } return T.list[T.list.length-1].id; }
  /* Decide a pull from three 52-bit rolls. Returns {grail, tier, cardId} or null when sold out. */
  function decide(roll1, roll2, roll3, cards, surplusCents, shares){
    var p = pool(cards, shares);
    if(p.sact<=0) return null;   // sold out: never a jackpot-only pool
    var g = BigInt(grailPpb(surplusCents, p));
    if(p.gq>0 && BigInt(roll1)*1000000000n < g*TWO52) return { grail:true, tier:'grand', cardId:pickIn(p.t.grand, roll2) };
    var ti = BigInt(roll2)*BigInt(p.sact)/TWO52, acc = 0n, tier = null;
    for(var k=0;k<NG.length;k++){ var T = p.t[NG[k]]; if(T.share<=0) continue; acc += BigInt(T.share); tier = NG[k]; if(ti<acc) break; }
    return { grail:false, tier:tier, cardId:pickIn(p.t[tier], roll3) };
  }
  /* hex digest (64 chars) -> the three rolls */
  function rollsFromHex(hex){ return [ parseInt(hex.slice(0,13),16), parseInt(hex.slice(13,26),16), parseInt(hex.slice(26,39),16) ]; }

  /* Cash-out fee: 5%, minimum $1, maximum $50. */
  function cashoutFee(amountCents){ var a = int(amountCents); return Math.min(5000, Math.max(100, Math.round(a*5/100))); }

  /* What staff see in the builder. */
  function describe(cards, housePct, ratePcm, shares){
    var p = pool(cards, shares), price = packPrice(cards, housePct, ratePcm, shares), h = clampHouse(housePct), G = p.t.grand, r = G.list.length ? clampRate(ratePcm) : 0;
    var fr = function(f){ return f.den>0n ? Number(f.num*1000n/f.den)/1000 : 0; };
    var evK = p.sact>0 ? fr(evFrac(p,'WV')) : 0, evS = p.sact>0 ? fr(evFrac(p,'WB')) : 0;
    var gAvg = G.list.length ? Number(G.WV*1000n/G.W)/1000 : 0, gAvgB = G.list.length ? Number(G.WB*1000n/G.W)/1000 : 0;
    var evKeep = ((100000-r)*evK + r*gAvg)/100000, evSell = ((100000-r)*evS + r*gAvgB)/100000, tavg = {};
    TIERS.forEach(function(t){ var T = p.t[t]; tavg[t] = T.list.length ? Number(T.WV*1000n/T.W)/1000 : 0; });
    return {
      price_cents: price, house_pct: h, rate_pcm: r, pool: p, shares: sharesOf(shares), tier_avg_cents: tavg, grail_avg_cents: Math.round(gAvg),
      avg_pull_cents: Math.round(evKeep),
      margin_if_keep: price>0 ? 1-evKeep/price : 0,
      margin_if_sell: price>0 ? 1-evSell/price : 0,
      grail_every: r>0 ? Math.round(100000/r) : 0,
      odds_start: tierOdds(cards, 0, shares), odds_max: tierOdds(cards, p.gmax, shares)
    };
  }

  /* ---- pack planner ------------------------------------------------------------
     You give: card values, the pack price range you want, and the tier percentages.
     It works out what an average card in each tier should be worth for that price,
     sorts your cards into the tier they fit, sets the jackpot funding so the price
     lands on target, and says how many of each to bring and what is still missing. */
  var BUDGET = { floor:0.30, mid:0.30, legendary:0.20, grand:0.20 };   // split of the expected payout
  function hmean(vs){ return vs.length ? vs.length / vs.reduce(function(a,v){ return a+1/v; }, 0) : 0; }
  function plan(o){
    var lo = Math.max(1,int(o.lo)), hi = Math.max(lo,int(o.hi)), h = clampHouse(o.house_pct), N = Math.max(20, Math.min(5000, int(o.size)||200));
    var S = sharesOf(o.shares), tot = S.floor+S.mid+S.legendary, notes = [];
    if(tot!==10000) return { ok:false, error:'The tier percentages must add up to 100.' };
    var P = (lo+hi)/2, B = P*(100-h)/100, cards = (o.cards||[]).filter(function(c){ return int(c.value_cents)>0; });
    var aim = {}; NG.forEach(function(t){ aim[t] = S[t]>0 ? Math.max(1, Math.round(BUDGET[t]*B/(S[t]/10000))) : 0; });
    var max = cards.reduce(function(a,c){ return Math.max(a,int(c.value_cents)); }, 0);
    var live = NG.filter(function(t){ return S[t]>0; }), topAim = live.length ? aim[live[live.length-1]] : P;
    var tG = Math.max(0.2*max, 4*topAim, 10*P);                                    // jackpots: far above the best normal tier
    var cut = []; for(var i=0;i<live.length-1;i++) cut.push(Math.sqrt(aim[live[i]]*aim[live[i+1]]));   // boundaries halfway (in ratio) between tier targets
    function tierOf(v){ if(v>=tG) return 'grand'; for(var k=0;k<cut.length;k++){ if(v<cut[k]) return live[k]; } return live.length ? live[live.length-1] : 'floor'; }
    var by = {grand:[], legendary:[], mid:[], floor:[]}; cards.forEach(function(c){ by[tierOf(int(c.value_cents))].push(c); });
    TIERS.forEach(function(t){ by[t].sort(function(a,b){ return int(a.value_cents)-int(b.value_cents); }); });
    var range = {}; live.forEach(function(t, k){ range[t] = [k===0 ? Math.max(1, Math.round(aim[t]*0.3)) : Math.ceil(cut[k-1]), k===live.length-1 ? Math.max(Math.ceil(aim[t]*2), Math.round(tG)-1) : Math.ceil(cut[k])-1]; });
    range.grand = [Math.round(tG), null];
    var G = hmean(by.grand.map(function(c){ return int(c.value_cents); }));
    var ev = 0; live.forEach(function(t){ var v = by[t].length ? hmean(by[t].map(function(c){ return int(c.value_cents); })) : aim[t]; ev += S[t]/10000*v; });
    var rate = 1;
    if(G>0){ var r = G>ev ? (B-ev)/(G-ev) : 0; rate = clampRate(Math.round(r*100000)); }
    else notes.push('No jackpot card yet. Add one worth at least '+money(tG)+' to give this pack a jackpot.');
    var assign = [], tiers = {}, synth = [];
    by.grand.forEach(function(c, i){ var q = Math.max(1,int(c.qty)||1); assign.push({id:c.id, tier:'grand', qty:q}); synth.push({id:1000+i, tier:'grand', value_cents:int(c.value_cents), qty:q, buyback_pct:80}); });
    tiers.grand = { cards:by.grand.map(function(c){ return {id:c.id, value_cents:int(c.value_cents), qty:Math.max(1,int(c.qty)||1)}; }), range:range.grand, need:by.grand.length?0:1 };
    NG.forEach(function(t, ti){
      if(S[t]<=0){ tiers[t] = { off:true, cards:by[t].map(function(c){ return {id:c.id, value_cents:int(c.value_cents), qty:0}; }), share:0 }; by[t].forEach(function(c){ assign.push({id:c.id, tier:t, qty:0}); }); return; }
      var cs = by[t], rows = [], inv = cs.reduce(function(a,c){ return a+1/int(c.value_cents); }, 0), packs = N*S[t]/10000;
      cs.forEach(function(c, i){ var share = (1/int(c.value_cents))/inv, q = Math.max(1, Math.ceil(packs*share - 1e-6));          // stock to cover the expected pulls
        rows.push({id:c.id, value_cents:int(c.value_cents), qty:q, share:share}); assign.push({id:c.id, tier:t, qty:q}); synth.push({id:(ti+1)*100+i, tier:t, value_cents:int(c.value_cents), qty:q, buyback_pct:80}); });
      if(!cs.length) synth.push({id:(ti+1)*100, tier:t, value_cents:aim[t], qty:1, buyback_pct:80});
      tiers[t] = { cards:rows, range:range[t], aim:aim[t], share:S[t]/10000, stock:Math.max(1, Math.ceil(packs)), need:cs.length?0:1, avg:cs.length?Math.round(hmean(cs.map(function(c){ return int(c.value_cents); }))):0 };
    });
    var price_cents = packPrice(synth, h, rate, S), estimate = live.some(function(t){ return !by[t].length; });
    if(price_cents>hi){ var worst = live.filter(function(t){ return by[t].length && tiers[t].avg>aim[t]*1.25; });
      notes.push('These cards make the pack '+money(price_cents)+', above your '+money(hi)+' top price.'+(worst.length ? ' The '+worst.join(' and ')+' cards are worth more than this price can carry: use cheaper ones (see the ranges below), lower that tier\'s percentage, or raise the top price.' : ' Lower the jackpot value or raise the top price.')); }
    else if(price_cents<lo) notes.push('These cards make the pack '+money(price_cents)+', below your '+money(lo)+' bottom price. Add more valuable cards or lower the bottom price.');
    return { ok:true, in_range:price_cents>=lo && price_cents<=hi, price_cents:price_cents, estimate:estimate, rate_pcm:rate, shares:S, size:N,
      tiers:tiers, assign:assign, notes:notes, target_cents:Math.round(P), grail_avg_cents:Math.round(G) };
  }
  function money(c){ c = Math.round(Number(c)||0); return '$'+Math.floor(c/100).toLocaleString('en-US')+'.'+String(c%100).padStart(2,'0'); }

  var api = { GRAIL_MIN_PPB:GRAIL_MIN_PPB, GRAIL_MAX_PPB:GRAIL_MAX_PPB, RATE_MIN:RATE_MIN, RATE_MAX:RATE_MAX, HOUSE_MAX:HOUSE_MAX, TIERS:TIERS, DEFAULT_SHARES:DEFAULT_SHARES,
    pool:pool, packPrice:packPrice, surplus:surplus, grailPpb:grailPpb, oddsFromPpb:oddsFromPpb, tierOdds:tierOdds, cardOdds:cardOdds, tierShares:tierShares, grailShares:grailShares,
    decide:decide, rollsFromHex:rollsFromHex, cashoutFee:cashoutFee, describe:describe, plan:plan };
  if(typeof module!=='undefined' && module.exports) module.exports = api; else root.RipsMath = api;
})(typeof window!=='undefined' ? window : globalThis);
