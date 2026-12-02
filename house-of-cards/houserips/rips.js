/* House Rips — customer portal. No staff sign-in exists on this page; everything a
   customer can do goes through token-checked server functions. */
(function(){
  'use strict';
  var CFG = window.HOC_CONFIG||{}, BASE = (CFG.SUPABASE_URL||'').replace(/\/$/,''), KEY = CFG.SUPABASE_ANON_KEY||'';
  var qs = new URLSearchParams(location.search), TEST = qs.get('test')==='1';
  var TKEY = TEST ? 'hr_test_token' : 'hr_token';
  var TC = Reveal.TC, TL = Reveal.TL, TIERS = ['grand','legendary','mid','floor'];
  var S = { token:null, me:null, cats:[], games:[], pulls:[], requests:[], tab:'packs', cat:null, game:null, qty:1, sig:'', busy:false, hist:null };
  try{ S.token = localStorage.getItem(TKEY); }catch(e){}
  /* referral link: houserips/?ref=CODE — remembered until they sign up */
  try{ var rc = (qs.get('ref')||'').toUpperCase().replace(/[^A-Z0-9]/g,'').slice(0,12); if(rc) localStorage.setItem('hr_ref', rc); }catch(e){}
  /* beta invite link: houserips/?beta=CODE — remembered until they sign up */
  try{ var bc = (qs.get('beta')||'').toUpperCase().replace(/[^A-Z0-9]/g,'').slice(0,12); if(bc) localStorage.setItem('hr_beta', bc); }catch(e){}
  var app = document.getElementById('app');

  function esc(s){ return String(s==null?'':s).replace(/[&<>"']/g, function(c){ return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]; }); }
  function money(c){ c = Math.round(Number(c)||0); var n = Math.abs(c); return (c<0?'-':'')+'$'+Math.floor(n/100).toLocaleString('en-US')+'.'+String(n%100).padStart(2,'0'); }
  function pct(f){ var p = f*100; if(p<=0) return '0%'; if(p>=10) return p.toFixed(1)+'%'; if(p>=1) return p.toFixed(2)+'%'; if(p>=0.01) return p.toFixed(3)+'%'; return p.toFixed(4)+'%'; }
  function toast(t){ var e = document.getElementById('toast'); e.textContent = t; e.classList.add('on'); clearTimeout(toast._t); toast._t = setTimeout(function(){ e.classList.remove('on'); }, 2600); }
  function pref(k, v){ try{ if(v===undefined) return localStorage.getItem(k); localStorage.setItem(k, v); }catch(e){} return null; }
  async function rpc(fn, args){
    try{
      var r = await fetch(BASE+'/rest/v1/rpc/'+fn, { method:'POST', headers:{ apikey:KEY, Authorization:'Bearer '+KEY, 'Content-Type':'application/json' }, body:JSON.stringify(args||{}) });
      if(!r.ok) return { ok:false, error:'Could not reach House Rips. Check your connection.' };
      return await r.json();
    }catch(e){ return { ok:false, error:'Could not reach House Rips. Check your connection.' }; }
  }
  /* the card-payment Edge Function (talks to Square on the server) */
  async function fn(name, body){
    try{ var r = await fetch(BASE+'/functions/v1/'+name, { method:'POST', headers:{ apikey:KEY, Authorization:'Bearer '+KEY, 'Content-Type':'application/json' }, body:JSON.stringify(body||{}) });
      if(!r.ok) return { ok:false, error:'Card payments are not available right now.' }; return await r.json();
    }catch(e){ return { ok:false, error:'Could not reach House Rips. Check your connection.' }; }
  }
  function setToken(t){ S.token = t; try{ if(t) localStorage.setItem(TKEY, t); else localStorage.removeItem(TKEY); }catch(e){} }
  function game(id){ return S.games.find(function(g){ return String(g.id)===String(id); }); }
  function cardPhoto(u){ return u ? '<img src="'+esc(u)+'" alt="" loading="lazy" decoding="async">' : ''; }
  function oddsOf(g){
    /* tier percentages are set per pack; inside a tier the cheapest card is the most likely */
    var r = RipsMath.oddsFromPpb(g.cards, g.shares, g.grail_ppb), p = r.pool;
    return { n: r.playable ? p.n : 0, gq:p.gq, grand:r.tiers.grand, floor:r.tiers.floor, mid:r.tiers.mid, legendary:r.tiers.legendary, card:function(c){ return r.card[c.id]||0; } };
  }

  /* ------------------------------------------------------------ install gate */
  var UA = navigator.userAgent||'', isAndroid = /Android/i.test(UA), isIOS = /iPhone|iPad|iPod/i.test(UA) || (/Macintosh/.test(UA) && navigator.maxTouchPoints>1);
  function standalone(){ try{ return matchMedia('(display-mode: standalone)').matches || matchMedia('(display-mode: minimal-ui)').matches || navigator.standalone===true; }catch(e){ return false; } }
  var deferred = null, installed = false;
  window.addEventListener('beforeinstallprompt', function(e){ e.preventDefault(); deferred = e; if(S.gate) paintGate(); });
  window.addEventListener('appinstalled', function(){ installed = true; if(S.gate) paintGate(); });
  function needGate(){
    if(TEST || standalone() || qs.get('paid')) return null;   // coming back from Square: show the result, do not block
    if(isAndroid) return 'android';
    if(isIOS && !pref('hr_ios_skip')) return 'ios';
    return null;
  }
  var SHARE = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 15V3M8 7l4-4 4 4M5 11v8a2 2 0 002 2h10a2 2 0 002-2v-8"/></svg>';
  var PLUS = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><rect x="3" y="3" width="18" height="18" rx="4"/><path d="M12 8v8M8 12h8"/></svg>';
  var DOTS = '<svg viewBox="0 0 24 24" fill="currentColor"><circle cx="12" cy="5" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="12" cy="19" r="2"/></svg>';
  function paintGate(){
    var h = '<div class="auth"><img class="logo" src="logo.svg?v=2" alt=""><h1 class="wm">HOUSE <em>RIPS</em></h1>';
    if(S.gate==='android'){
      if(installed) h += '<p>Installed. Open <b>House Rips</b> from your home screen to play.</p>';
      else if(deferred) h += '<p>Add House Rips to your phone to play.</p><button class="cta" id="g_inst">Install House Rips</button>';
      else h += '<p>Add House Rips to your home screen to play.</p><ol class="steps"><li>'+DOTS+'<div>Tap the <b>menu</b> (three dots) at the top of Chrome</div></li><li>'+PLUS+'<div>Tap <b>Add to Home screen</b> or <b>Install app</b></div></li><li><div>Open <b>House Rips</b> from your home screen</div></li></ol><p style="font-size:13px">Already added it? Close this tab and open the House Rips icon.</p>';
    } else {
      h += '<p>For the best experience, add House Rips to your home screen.</p><ol class="steps"><li>'+SHARE+'<div>Tap the <b>Share</b> button at the bottom of Safari</div></li><li>'+PLUS+'<div>Scroll down and tap <b>Add to Home Screen</b></div></li><li><div>Tap <b>Add</b>, then open <b>House Rips</b> from your home screen</div></li></ol><button class="btn" id="g_skip" style="width:100%">Continue in browser</button>';
    }
    app.innerHTML = h+'</div>';
    var b = document.getElementById('g_inst'); if(b) b.onclick = async function(){ try{ deferred.prompt(); var c = await deferred.userChoice; deferred = null; if(c && c.outcome==='accepted') installed = true; }catch(e){} paintGate(); };
    var k = document.getElementById('g_skip'); if(k) k.onclick = function(){ pref('hr_ios_skip','1'); S.gate = null; boot(); };
  }

  /* ------------------------------------------------------------ auth */
  function paintAuth(mode, err){
    var beta = pref('hr_beta')||''; S.view = 'auth'; mode = mode||(beta || (window.HRX && HRX.X.peek) ? 'up' : 'in');
    app.innerHTML = '<div class="auth"><img class="logo" src="logo.svg?v=2" alt=""><h1 class="wm">HOUSE <em>RIPS</em></h1><p>by House of Cards</p>'+
      (window.HRX ? HRX.authBanner() : '')+
      (beta ? '<div class="wait" style="border-color:var(--gold);text-align:left"><div><b>You are invited to beta test House Rips</b><br><small style="color:var(--mute)">Sign up below. You get test money to open packs with. Nothing is real money, and cards are not handed out during testing.</small></div></div>' : '')+
      '<div class="seg"><button data-m="in" class="'+(mode==='in'?'on':'')+'">Sign in</button><button data-m="up" class="'+(mode==='up'?'on':'')+'">Sign up</button></div>'+
      (mode==='up' ? '<label class="fld"><span>YOUR NAME</span><input id="a_name" autocomplete="name" maxlength="40"></label>' : '')+
      '<label class="fld"><span>PHONE NUMBER</span><input id="a_phone" type="tel" inputmode="tel" autocomplete="tel" placeholder="(850) 555-0123"></label>'+
      '<label class="fld"><span>'+(mode==='up'?'CHOOSE A PIN (4 TO 8 DIGITS)':'PIN')+'</span><input id="a_pin" type="password" inputmode="numeric" autocomplete="'+(mode==='up'?'new-password':'current-password')+'" maxlength="8"></label>'+
      (mode==='up' ? '<label class="fld"><span>EMAIL</span><input id="a_email" type="email" inputmode="email" autocomplete="email" maxlength="120" placeholder="you@example.com"></label>' : '')+
      (mode==='up' ? '<label class="fld"><span>REFERRAL CODE (OPTIONAL)</span><input id="a_ref" autocapitalize="characters" autocomplete="off" maxlength="12" value="'+esc(pref('hr_ref')||'')+'" placeholder="From a friend"></label>' : '')+
      (mode==='up' && beta ? '<label class="fld"><span>BETA TESTER CODE</span><input id="a_beta" autocapitalize="characters" autocomplete="off" maxlength="12" value="'+esc(beta)+'"></label>' : '')+
      '<div class="err" id="a_err">'+esc(err||'')+'</div><button class="cta" id="a_go">'+(mode==='up'?'Create account':'Sign in')+'</button>'+
      (mode==='in' ? '<p style="margin-top:16px;font-size:13px">Forgot your PIN? Ask staff at the House of Cards table to reset it.</p>' : '')+'</div>';
    app.querySelectorAll('.seg button').forEach(function(b){ b.onclick = function(){ paintAuth(b.dataset.m); }; });
    var go = document.getElementById('a_go');
    go.onclick = async function(){
      if(go.disabled) return; go.disabled = true;
      var phone = document.getElementById('a_phone').value, pin = document.getElementById('a_pin').value, nm = mode==='up' ? document.getElementById('a_name').value : '';
      var args = {p_phone:phone, p_name:nm, p_pin:pin}, rf = mode==='up' ? (document.getElementById('a_ref').value||'').trim() : '';
      if(rf) args.p_ref = rf;
      var be = mode==='up' && document.getElementById('a_beta') ? (document.getElementById('a_beta').value||'').trim() : ''; if(be) args.p_beta = be; else if(mode==='up'){ try{ localStorage.removeItem('hr_beta'); }catch(e){} }
      if(mode==='up'){ var em = (document.getElementById('a_email').value||'').trim(); if(!/^[^@\s]+@[^@\s]+\.[a-z]{2,}$/i.test(em)){ go.disabled = false; document.getElementById('a_err').textContent = 'Enter your email address.'; return; } args.p_email = em; }
      var r = mode==='up' ? await rpc('rips_signup', args) : await rpc('rips_login', {p_phone:phone, p_pin:pin});
      if(r && r.ok && r.must_reset){ paintFirstPin(r.token, r.me); return; }
      if(r && r.ok){ if(mode==='up'){ try{ localStorage.removeItem('hr_ref'); localStorage.removeItem('hr_beta'); }catch(e){} } setToken(r.token); S.me = r.me; await refresh(true); }
      else { go.disabled = false; document.getElementById('a_err').textContent = (r && r.error) || 'Something went wrong.'; }
    };
    document.getElementById('a_pin').addEventListener('keydown', function(e){ if(e.key==='Enter') go.click(); });
  }

  /* first sign-in with a starter PIN: nothing else opens until a new PIN is chosen and typed twice */
  function paintFirstPin(token, me){
    S.view = 'auth';
    app.innerHTML = '<div class="auth"><img class="logo" src="logo.svg?v=2" alt=""><h1 class="wm">HOUSE <em>RIPS</em></h1><p>Welcome'+(me && me.name ? ', '+esc(me.name) : '')+'. Choose your own PIN to continue.</p>'+
      '<label class="fld"><span>NEW PIN (4 TO 8 DIGITS)</span><input id="fp_a" type="password" inputmode="numeric" autocomplete="new-password" maxlength="8"></label>'+
      '<label class="fld"><span>TYPE THE NEW PIN AGAIN</span><input id="fp_b" type="password" inputmode="numeric" autocomplete="new-password" maxlength="8"></label>'+
      '<div class="err" id="a_err"></div><button class="cta" id="fp_go">Save my PIN</button></div>';
    var go = document.getElementById('fp_go'), err = document.getElementById('a_err');
    go.onclick = async function(){
      var a = document.getElementById('fp_a').value, b = document.getElementById('fp_b').value;
      if(!/^\d{4,8}$/.test(a)){ err.textContent = 'PIN must be 4 to 8 digits.'; return; }
      if(a!==b){ err.textContent = 'The two PINs do not match. Type them again.'; document.getElementById('fp_b').value = ''; return; }
      go.disabled = true; var r = await rpc('rips_first_pin', {p_token:token, p_pin:a});
      if(r && r.ok){ setToken(token); S.me = r.me; toast('PIN saved'); await refresh(true); } else { go.disabled = false; err.textContent = (r && r.error==='auth') ? 'Sign in again.' : ((r && r.error) || 'Something went wrong.'); }
    };
    document.getElementById('fp_b').addEventListener('keydown', function(e){ if(e.key==='Enter') go.click(); });
  }

  /* ------------------------------------------------------------ data */
  var polling = null, lastReqStatus = {};
  async function refresh(force){
    if(!S.token){ paintAuth(); return; }
    var r = await rpc('rips_state', {p_token:S.token});
    if(r && r.error==='auth'){ setToken(null); if(TEST){ app.innerHTML = '<div class="empty">Test session ended. Open "View as customer" from the staff page again.</div>'; return; } paintAuth('in'); return; }
    if(!r || !r.ok){ if(force && !S.me) app.innerHTML = '<div class="empty">'+esc((r&&r.error)||'Could not load.')+'<br><br><button class="btn" onclick="location.reload()">Try again</button></div>'; return; }
    S.me = r.me; S.cats = r.categories; S.games = r.games; S.battle = r.battle||null; S.battleOn = !!r.battle_on; S.poolOn = !!r.pool_on; S.orders = r.orders||[]; S.gifts = r.gifts||{inbox:[], sent:[]}; S.games.forEach(function(g){ var c = S.cats.find(function(k){ return String(k.id)===String(g.category_id); }); g.category_name = c ? c.name : ''; }); S.pulls = r.pulls; S.cashtag = r.cashtag||'';
    (r.requests||[]).forEach(function(q){ var was = lastReqStatus[q.id]; if(was==='pending' && q.status!=='pending'){
      closeSheet();
      if(q.status==='denied') declined(q);
      else toast(q.status==='accepted' ? (q.kind==='ship' ? 'Shipping paid. Your order is pending shipment.' : q.kind==='add' ? money(q.amount_cents)+' added to your credits' : 'Cash out approved: '+money(q.amount_cents - q.fee_cents)) : 'Request cancelled');
      } lastReqStatus[q.id] = q.status; });
    S.requests = r.requests||[];
    var sig = JSON.stringify([r.me, r.categories, r.games, r.pulls, r.requests]);
    if(force || sig!==S.sig){ S.sig = sig; if(!S.busy) paint(); else paintBal(); }
    if(window.HRBattle) HRBattle.notice(S.battle);
    if(window.HRX) HRX.afterAuth();          // a full lobby pulls the player into the arena from any tab
    schedule();
  }
  function pendingReq(){ return S.requests.find(function(q){ return q.status==='pending'; }); }
  function schedule(){ clearTimeout(polling); polling = setTimeout(function(){ if(document.hidden){ schedule(); return; } refresh(false); }, pendingReq() ? 2500 : 7000); }
  document.addEventListener('visibilitychange', function(){ if(!document.hidden && S.token && !S.gate) refresh(false); });

  /* ------------------------------------------------------------ shell */
  var IC = { packs:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="M3 8l9-5 9 5v8l-9 5-9-5z"/><path d="M3 8l9 5 9-5M12 13v8"/></svg>',
    cards:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><rect x="4" y="3" width="12" height="17" rx="2"/><path d="M8 21h10a2 2 0 002-2V7"/></svg>',
    refer:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"><rect x="3" y="9" width="18" height="12" rx="2"/><path d="M3 13h18M12 9v12M12 9c-2-5-7-3-5 0M12 9c2-5 7-3 5 0"/></svg>',
    account:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="8" r="4"/><path d="M4 21c0-4 4-6 8-6s8 2 8 6"/></svg>',
    pool:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="13" r="8"/><path d="M4 13h16M12 3v2"/><circle cx="12" cy="13" r="2.2"/></svg>',
    battle:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 3h3l9 9-3 3-9-9zM20 3h-3l-9 9 3 3 9-9zM7 15l-3 3M9 17l-3 3M17 15l3 3M15 17l3 3"/></svg>' };
  function paintBal(){ var b = document.getElementById('balv'); if(b && S.me) b.textContent = money(S.me.credits_cents); }
  function paint(){
    if(!S.me) return; S.view = 'main';
    var open = S.pulls.filter(function(p){ return p.decision==='pending' || p.decision==='kept'; }).length;   // every card in My Cards
    var h = '';
    if(TEST) h += '<div class="testbar"><div><button id="t_back">'+(S.me.demo?'‹ Exit demo':'‹ Staff page')+'</button>'+(S.me.demo?'DEMO MODE · BIG HITS 10× EASIER · NOT REAL':'TEST MODE · NOT REAL MONEY')+' <button id="t_add">+ Test money</button><button id="t_reset">Reset</button></div></div>';
    else if(S.me.is_beta) h += '<div class="testbar"><div>BETA TESTER · TEST MONEY ONLY <button id="t_add">+ Test money</button></div></div>';
    h += '<div class="top"><div class="brand"><img src="logo.svg?v=2" alt=""><span class="wm">HOUSE <em>RIPS</em></span></div><div class="bal"><b id="balv">'+money(S.me.credits_cents)+'</b><button id="addf" aria-label="Add funds">+</button></div></div><main id="main"></main>';
    h += '<nav class="nav"><div>'+['packs'].concat(S.battleOn || TEST || S.battle ? ['battle'] : [], S.poolOn || TEST ? ['pool'] : [], ['cards','refer','account']).map(function(t){ return '<button data-tab="'+t+'" class="'+(S.tab===t?'on':'')+'">'+IC[t]+(t==='packs'?'Packs':t==='battle'?'Battle':t==='pool'?'Mystery':t==='cards'?'My Cards':t==='refer'?'Refer':'Account')+(t==='cards'&&open?'<span class="dot">'+open+'</span>':'')+'</button>'; }).join('')+'</div></nav>';
    var y = window.scrollY; app.innerHTML = h;
    app.querySelectorAll('.nav button').forEach(function(b){ b.onclick = function(){ S.tab = b.dataset.tab; S.game = null; S.hist = null; S.bulk = null; paint(); window.scrollTo(0,0); if(S.tab==='account') loadHist(); if(S.tab==='refer') loadRef(); }; });
    document.getElementById('addf').onclick = S.me.is_beta ? testAdd : openAddFunds;
    if(S.me.is_beta && !TEST) document.getElementById('t_add').onclick = testAdd;
    if(TEST){ document.getElementById('t_back').onclick = function(){ location.href = S.me.demo ? './' : '../rips-staff.html#packs'; }; document.getElementById('t_add').onclick = testAdd; document.getElementById('t_reset').onclick = testReset; }
    var m = document.getElementById('main');
    if(S.tab==='packs'){ if(S.game && game(S.game)) paintGame(m, game(S.game)); else { S.game = null; paintPacks(m); } }
    else if(S.tab==='battle' && window.HRBattle) HRBattle.home(m);
    else if(S.tab==='pool' && window.HRPool) HRPool.home(m);
    else if(S.tab==='cards') paintCards(m); else if(S.tab==='refer') paintRefer(m); else paintAccount(m);
    window.scrollTo(0, y);
  }

  /* ------------------------------------------------------------ packs */
  function paintPacks(m){
    var gb = window.HRX ? HRX.inboxHtml() : '';
    var gs = S.games.filter(function(g){ return S.cat==null || String(g.category_id)===String(S.cat); });
    var h = gb+'<div class="chips"><button class="chip '+(S.cat==null?'on':'')+'" data-cat="">All</button>'+S.cats.map(function(c){ return '<button class="chip '+(String(S.cat)===String(c.id)?'on':'')+'" data-cat="'+c.id+'">'+esc(c.name)+'</button>'; }).join('')+'</div>';
    if(!gs.length) h += '<div class="empty">No packs here yet. Check back at the next show.</div>';
    else h += '<div class="grid">'+gs.map(function(g){
      var top = g.cards.filter(function(c){ return c.qty>0; })[0], o = oddsOf(g);
      return '<button class="pack" data-g="'+g.id+'">'+(g.status!=='live'?'<span class="tag">'+esc(g.status.toUpperCase())+'</span>':(o.n<=0?'<span class="tag">SOLD OUT</span>':''))+'<div class="art">'+HRArt.html(g.art_url, g.art_style)+'</div><h3>'+esc(g.name)+'</h3><span class="price">'+money(g.price_cents)+'</span>'+(top?'<div class="top1">Top hit '+money(top.value_cents)+'</div>':'')+'</button>'; }).join('')+'</div>';
    m.innerHTML = h; if(window.HRX) HRX.wireInbox(m);
    m.querySelectorAll('.chip').forEach(function(b){ b.onclick = function(){ S.cat = b.dataset.cat===''?null:b.dataset.cat; paint(); }; });
    m.querySelectorAll('.pack').forEach(function(b){ b.onclick = function(){
      if(b.dataset.go) return; b.dataset.go = '1';
      var pa = b.querySelector('.pa'), g0 = game(b.dataset.g); Reveal.unlock(); if(g0 && g0.art_style==='slab') Reveal.Snd.slab(); else Reveal.Snd.chest();     // the chest pops open / the slab chimes
      if(pa) pa.classList.add('pop'); b.classList.add('chosen'); try{ if(navigator.vibrate) navigator.vibrate(12); }catch(e){}
      setTimeout(function(){ S.game = b.dataset.g; S.qty = 1; S.rv = null; S.flt = 'all'; S.enter = true; paint(); window.scrollTo(0,0); }, 360);
    }; });
  }
  function paintGame(m, g){
    var o = oddsOf(g), revs = (g.reveals||['reel']).filter(function(k){ return k!=='instant'; }).concat(['instant']), rv = revs.indexOf(S.rv)>=0 ? S.rv : null;   // nothing chosen until the customer picks
    var maxQ = o.n>0 ? 50 : 0, gift = window.HRX ? HRX.giftFor(g) : null; if(S.qty>maxQ) S.qty = Math.max(1, maxQ); if(S.qty<1) S.qty = 1; if(gift) S.qty = 1;
    var total = gift ? 0 : g.price_cents*S.qty, can = o.n>0 && S.me.credits_cents>=total;
    var h = '<button class="back" id="g_back">‹ All packs</button><div class="hero"><div class="art" id="g_art" role="button" aria-label="Zoom in">'+HRArt.html(g.art_url, g.art_style)+'</div><div><h1>'+esc(g.name)+'</h1><div class="p">'+money(g.price_cents)+'</div><small>'+Number(g.opened).toLocaleString()+' opened · '+g.cards.filter(function(c){ return c.qty>0; }).length+' cards in the pool</small></div></div>';
    h += '<div class="sec'+(rv?'':' need')+'" id="g_how"><h2>How do you want to open it?</h2><div class="opts">'+revs.map(function(k){ return '<button class="opt '+(k===rv?'on':'')+'" data-rv="'+k+'">'+Reveal.nameFor(k, g)+'</button>'; }).join('')+'</div></div>';
    h += gift ? '<div class="giftbar" style="cursor:default"><span style="font-size:26px">🎁</span><span style="flex:1;text-align:left"><b>'+esc(gift.from)+' sent you this pack</b><br><small>Choose how to open it. It is free and the card is yours.</small></span></div>'
      : '<div class="sec"><h2>How many?</h2><div class="stepper"><button id="q_minus" aria-label="One fewer"'+(S.qty<=1?' disabled':'')+'>−</button><div><b id="q_n">'+S.qty+'</b><span>'+(S.qty===1?'pack':'packs')+'</span><small>'+money(total)+'</small></div><button id="q_plus" aria-label="One more"'+(S.qty>=maxQ?' disabled':'')+'>+</button></div><div class="qjump">'+[1,5,10,25,50].map(function(q){ return '<button data-q="'+q+'" class="'+(q===S.qty?'on':'')+'">'+q+'</button>'; }).join('')+'</div></div>';
    h += '<div class="sec" id="g_hits" style="display:none"><h2>Recent hits</h2><div class="hits" id="g_hitrow"></div></div>';
    var have = TIERS.filter(function(t){ return g.cards.some(function(c){ return c.tier===t; }); }), flt = have.indexOf(S.flt)>=0 ? S.flt : 'all';
    var shown = g.cards.filter(function(c){ return flt==='all' || c.tier===flt; });
    h += '<div class="sec"><h2 style="display:flex;justify-content:space-between"><span>Card pool</span><span>'+g.cards.length+' items</span></h2>'+
      '<div class="gtabs"><button class="gt '+(flt==='all'?'on':'')+'" data-flt="all"><svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor"><rect x="3" y="3" width="8" height="8" rx="2"/><rect x="13" y="3" width="8" height="8" rx="2"/><rect x="3" y="13" width="8" height="8" rx="2"/><rect x="13" y="13" width="8" height="8" rx="2"/></svg><b>All</b></button>'+
      have.map(function(t){ return '<button class="gt '+(flt===t?'on':'')+'" data-flt="'+t+'" style="--tc:'+TC[t]+'">'+Reveal.gem(t, 20)+'<b>'+(t==='grand'&&o.gq<=0 ? '—' : pct(o[t]))+'</b></button>'; }).join('')+'</div>'+
      '<div class="cards">'+shown.map(function(c, ci){ var out = c.qty<=0;
      return '<div class="cd'+(out?' out':'')+'" style="--tc:'+TC[c.tier]+'"><div class="ph" data-z="'+ci+'" role="button" aria-label="Zoom in">'+cardPhoto(c.photo_url)+'<span class="zm">'+ZOOM+'</span><span class="od">'+Reveal.gem(c.tier, 13)+(out ? (c.tier==='grand'?'Restocking':'Out') : pct(o.card(c)))+'</span></div>'+(c.name?'<div class="cn">'+esc(c.name)+'</div>':'')+'<b class="cv">'+money(c.value_cents)+'</b></div>'; }).join('')+'</div>'+
      '<div class="since">'+have.map(function(t){ return '<span style="--tc:'+TC[t]+'">'+Reveal.gem(t, 13)+' '+Number(g.since[t]||0).toLocaleString()+(Number(g.since[t]||0)===1?' pack':' packs')+' since last hit</span>'; }).join('')+'</div>'+
      (o.gq>0 ? '<p style="font-size:12px;color:var(--mute);margin:10px 0 0">Chances are live and change as the pack is played. The top gem moves between 0.001% and 0.5%.</p>' : '')+'</div>';
    if(!gift && g.status==='live' && !S.me.is_beta) h += '<button class="btn" id="g_send" style="width:100%;margin-bottom:12px;border-color:var(--gold);color:var(--gold)">🎁 Send this pack to a friend</button>';
    h += '<div class="sec" style="font-size:12px;color:var(--mute)"><h2>Fair play</h2>Every pull is decided on our server from a locked seed before the animation starts. Seed fingerprint: <span style="word-break:break-all;color:var(--ink)">'+esc(g.seed_hash)+'</span></div><div style="height:70px"></div>';
    h += '<div class="buybar"><div><button class="cta" id="g_buy" '+(o.n>0?'':'disabled')+'>'+(o.n<=0?'Sold out':!rv?'Choose how to open it':gift?'Open my gift pack · FREE':can?'Buy '+S.qty+(S.qty===1?' pack':' packs')+' · '+money(total):'Add funds · need '+money(total))+'</button></div></div>';
    m.innerHTML = h;
    paintHits(g); if(!S.hits || S.hits.g!==g.id) loadHits(g, false);
    if(S.enter){ S.enter = false; var hp = m.querySelector('#g_art .pa'); if(hp) hp.classList.add('enter'); }     // the card rises into place when the pack page opens
    document.getElementById('g_back').onclick = function(){ Reveal.Snd.click(); S.game = null; paint(); };
    m.querySelectorAll('[data-rv]').forEach(function(b){ b.onclick = function(){ Reveal.unlock(); Reveal.Snd.pick(); S.rv = b.dataset.rv; paint(); }; });
    m.querySelectorAll('[data-z]').forEach(function(b){ b.onclick = function(){ openZoom(shown.map(function(c){ return { url:c.photo_url, tier:c.tier, cap:(c.name?c.name+' · ':'')+money(c.value_cents), sub:c.qty>0 ? pct(o.card(c))+' chance' : 'Out right now' }; }), Number(b.dataset.z)); }; });
    var ga = document.getElementById('g_art'); if(ga && g.art_url) ga.onclick = function(){ openZoom([{ url:g.art_url, cap:g.name, sub:money(g.price_cents)+' a pack' }], 0); };
    m.querySelectorAll('[data-flt]').forEach(function(b){ b.onclick = function(){ S.flt = b.dataset.flt; paint(); }; });
    m.querySelectorAll('[data-q]').forEach(function(b){ b.onclick = function(){ Reveal.unlock(); Reveal.Snd.click(); S.qty = Number(b.dataset.q); paint(); }; });
    var qm = document.getElementById('q_minus'), qp = document.getElementById('q_plus'); if(qm) qm.onclick = function(){ Reveal.unlock(); Reveal.Snd.click(); S.qty = Math.max(1, S.qty-1); paint(); }; if(qp) qp.onclick = function(){ Reveal.unlock(); Reveal.Snd.click(); S.qty = Math.min(maxQ, S.qty+1); paint(); };
    var gs = document.getElementById('g_send'); if(gs) gs.onclick = function(){ HRX.sendPack(g); };
    document.getElementById('g_buy').onclick = function(){
      if(!rv){ toast('Choose how you want to open it first'); var hw = document.getElementById('g_how'); hw.scrollIntoView({behavior:'smooth', block:'center'}); hw.classList.remove('nudge'); void hw.offsetWidth; hw.classList.add('nudge'); return; }
      if(gift){ buy(g, 1, rv, gift.id); return; }
      if(!can){ if(S.me.is_beta || TEST) testAdd(); else openAddFunds(); return; } buy(g, S.qty, rv); };
  }

  /* ------------------------------------------------------------ zoom viewer
     Tap a card to see it full screen. Pinch or double-tap to zoom, drag to move,
     swipe sideways (or the arrows) for the next card. */
  var ZOOM = '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"><circle cx="10.5" cy="10.5" r="6.5"/><path d="M15.500 15.500 21 21M10.500 7.500v6M7.500 10.500h6"/></svg>';
  function openZoom(items, at){
    var old = document.querySelector('.zoom'); if(old) old.remove();
    var z = document.createElement('div'); z.className = 'zoom';
    z.innerHTML = '<button class="zx" aria-label="Close">✕</button>'+(items.length>1?'<button class="zp" aria-label="Previous">‹</button><button class="zn" aria-label="Next">›</button>':'')+'<div class="zi"><img alt="" draggable="false"></div><div class="zc"></div>';
    document.body.appendChild(z);
    var img = z.querySelector('img'), box = z.querySelector('.zi'), cap = z.querySelector('.zc'), sc = 1, tx = 0, ty = 0, pts = {}, startD = 0, startS = 1, lastTap = 0, sx = 0, sy = 0, moved = false;
    function apply(anim){ img.style.transition = anim ? 'transform .2s ease-out' : 'none'; img.style.transform = 'translate3d('+tx+'px,'+ty+'px,0) scale('+sc+')'; }
    function clamp(){ var r = box.getBoundingClientRect(), mx = Math.max(0, (r.width*sc-r.width)/2), my = Math.max(0, (r.height*sc-r.height)/2); tx = Math.min(mx, Math.max(-mx, tx)); ty = Math.min(my, Math.max(-my, ty)); }
    function show(i){ at = (i+items.length)%items.length; var it = items[at]; sc = 1; tx = ty = 0; apply(false); img.src = it.url;
      cap.innerHTML = (it.tier?Reveal.gem(it.tier, 18)+' ':'')+'<b>'+esc(it.cap||'')+'</b>'+(it.sub?'<small>'+esc(it.sub)+'</small>':'')+(items.length>1?'<small>'+(at+1)+' of '+items.length+' · pinch or double-tap to zoom</small>':'<small>Pinch or double-tap to zoom</small>'); }
    function close(){ z.remove(); document.removeEventListener('keydown', key); }
    function key(e){ if(e.key==='Escape') close(); else if(e.key==='ArrowRight') show(at+1); else if(e.key==='ArrowLeft') show(at-1); }
    document.addEventListener('keydown', key);
    z.querySelector('.zx').onclick = close;
    if(items.length>1){ z.querySelector('.zp').onclick = function(){ show(at-1); }; z.querySelector('.zn').onclick = function(){ show(at+1); }; }
    box.addEventListener('pointerdown', function(e){ box.setPointerCapture(e.pointerId); pts[e.pointerId] = {x:e.clientX, y:e.clientY}; var ids = Object.keys(pts); moved = false; sx = e.clientX; sy = e.clientY;
      if(ids.length===2){ var a = pts[ids[0]], b = pts[ids[1]]; startD = Math.hypot(a.x-b.x, a.y-b.y); startS = sc; } });
    box.addEventListener('pointermove', function(e){ var p = pts[e.pointerId]; if(!p) return; var dx = e.clientX-p.x, dy = e.clientY-p.y; p.x = e.clientX; p.y = e.clientY; var ids = Object.keys(pts);
      if(Math.abs(e.clientX-sx)>8 || Math.abs(e.clientY-sy)>8) moved = true;
      if(ids.length===2){ var a = pts[ids[0]], b = pts[ids[1]], d = Math.hypot(a.x-b.x, a.y-b.y); if(startD>0){ sc = Math.min(5, Math.max(1, startS*d/startD)); clamp(); apply(false); } }
      else if(sc>1){ tx += dx; ty += dy; clamp(); apply(false); }
      else { tx = e.clientX-sx; apply(false); } });
    function up(e){ if(!pts[e.pointerId]) return; delete pts[e.pointerId]; if(Object.keys(pts).length) return;
      if(sc<=1.02){ var dx = e.clientX-sx; sc = 1; ty = 0; if(items.length>1 && Math.abs(dx)>70){ show(at+(dx<0?1:-1)); return; } tx = 0; apply(true);
        if(!moved){ var now = Date.now(); if(now-lastTap<320){ sc = 2.6; var r = box.getBoundingClientRect(); tx = (r.left+r.width/2-e.clientX)*1.6; ty = (r.top+r.height/2-e.clientY)*1.6; clamp(); apply(true); lastTap = 0; } else lastTap = now; } }
      else if(!moved){ var n2 = Date.now(); if(n2-lastTap<320){ sc = 1; tx = ty = 0; apply(true); lastTap = 0; } else lastTap = n2; } }
    box.addEventListener('pointerup', up); box.addEventListener('pointercancel', up);
    box.addEventListener('wheel', function(e){ e.preventDefault(); sc = Math.min(5, Math.max(1, sc*(e.deltaY<0?1.15:0.87))); if(sc===1){ tx = ty = 0; } clamp(); apply(false); }, {passive:false});
    z.addEventListener('pointerdown', function(e){ if(e.target===z) close(); });
    show(at);
  }

  /* ------------------------------------------------------------ buy + reveal */
  var stage = document.getElementById('stage'), skipBtn = document.getElementById('st_skip'), countEl = document.getElementById('st_count');
  function clientSeed(){ var a = new Uint8Array(9); crypto.getRandomValues(a); return Array.from(a, function(b){ return b.toString(16).padStart(2,'0'); }).join(''); }
  /* recent hits on this pack (mid tier and up): scroll sideways for older ones, tap one for who pulled it and when */
  function ago(at){ var s = Math.max(0, (Date.now() - new Date(at).getTime())/1000); return s<60 ? 'just now' : s<3600 ? Math.floor(s/60)+' min ago' : s<86400 ? Math.floor(s/3600)+(Math.floor(s/3600)===1?' hour ago':' hours ago') : Math.floor(s/86400)+(Math.floor(s/86400)===1?' day ago':' days ago'); }
  async function loadHits(g, more){
    if(S.hitBusy) return; S.hitBusy = true; if(!more) S.hits = { g:g.id, list:[], end:false };
    var H = S.hits, last = more && H.list.length ? H.list[H.list.length-1].id : null, r = await rpc('rips_hits', {p_token:S.token, p_game:g.id, p_before:last}); S.hitBusy = false;
    if(!r || !r.ok || S.hits!==H){ if(S.hits===H) H.end = true; return; } H.list = H.list.concat(r.hits); if(r.hits.length<30) H.end = true; paintHits(g);
  }
  function paintHits(g){
    var box = document.getElementById('g_hits'), row = document.getElementById('g_hitrow'), H = S.hits; if(!box || !row) return;
    if(!H || H.g!==g.id || !H.list.length){ box.style.display = 'none'; return; }
    var x = row.scrollLeft; box.style.display = '';
    row.innerHTML = H.list.map(function(t, i){ return '<button data-hit="'+i+'" style="--tc:'+TC[t.tier]+'"><div class="hp">'+cardPhoto(t.photo_url)+'</div><b>'+money(t.value_cents)+'</b><small>'+esc(t.by)+'</small></button>'; }).join('')+(H.end ? '' : '<button class="more" id="g_hitmore">Older hits</button>');
    row.scrollLeft = x;
    row.querySelectorAll('[data-hit]').forEach(function(b){ b.onclick = function(){ var t = H.list[Number(b.dataset.hit)];
      var s = sheet('<div style="display:flex;gap:14px;align-items:center"><div style="width:110px;flex:none;border-radius:10px;overflow:hidden;border:3px solid '+TC[t.tier]+';box-shadow:0 0 22px -4px '+TC[t.tier]+'">'+cardPhoto(t.photo_url)+'</div><div><div>'+Reveal.gem(t.tier, 22)+'</div><h2 style="margin:4px 0 2px">'+esc(t.name||'Card')+'</h2><div style="font-size:26px;font-weight:900;color:'+TC[t.tier]+'">'+money(t.value_cents)+'</div><p style="margin:8px 0 0">Pulled by <b style="color:var(--ink)">'+esc(t.by)+'</b><br>'+ago(t.at)+' · '+new Date(t.at).toLocaleString([], {month:'short', day:'numeric', hour:'numeric', minute:'2-digit'})+'</p></div></div><button class="btn" id="sh_close" style="width:100%;margin-top:16px">Close</button>');
      s.querySelector('#sh_close').onclick = closeSheet; }; });
    var mo = document.getElementById('g_hitmore'); if(mo) mo.onclick = function(){ loadHits(g, true); };
    row.onscroll = function(){ if(!H.end && row.scrollLeft+row.clientWidth > row.scrollWidth-160) loadHits(g, true); };
  }
  async function buy(g, qty, kind, giftId){
    if(S.busy) return; S.busy = true;
    stage.classList.add('on'); skipBtn.hidden = true; countEl.textContent = ''; Reveal.charge();
    var pre = Reveal.preload(g.cards.map(function(c){ return c.photo_url; }));
    var r = giftId ? await rpc('rips_gift_open', {p_token:S.token, p_gift:giftId, p_client_seed:clientSeed()}) : await rpc('rips_buy', {p_token:S.token, p_game:g.id, p_qty:qty, p_client_seed:clientSeed()});
    if(!r || !r.ok){ endStage(); toast((r && r.error) || 'Could not buy. You were not charged.'); refresh(true); return; }
    if(giftId && S.gifts) S.gifts.inbox = S.gifts.inbox.filter(function(f){ return f.id!==giftId; });
    S.me.credits_cents = r.credits_cents; paintBal();
    if(r.game){ var i = S.games.findIndex(function(x){ return String(x.id)===String(g.id); }); if(i>=0) S.games[i] = r.game; }
    if(r.bought<qty) toast('Only '+r.bought+' left, so you were charged for '+r.bought+'.');
    await pre;
    var out = await runPulls(r.pulls, g, kind);
    S.pulls = r.pulls.filter(function(p){ return p.decision!=='sold'; }).concat(S.pulls);   // show kept / undecided right away
    S.hits = null; endStage(); paint(); refresh(true);
    if(out==='again') ripAgain(g);
  }
  function ripAgain(g0){
    var g = game(g0.id)||g0, s = sheet('<h2>Rip again · '+esc(g.name)+'</h2><p>How many packs this time?</p><div class="amts">'+[1,5,10,25].map(function(q){ return '<button class="btn" data-q="'+q+'">'+q+'<br><small style="color:var(--mute)">'+money(g.price_cents*q)+'</small></button>'; }).join('')+'</div><button class="btn" id="sh_close" style="width:100%;margin-top:10px">Not now</button>');
    s.querySelector('#sh_close').onclick = closeSheet;
    s.querySelectorAll('[data-q]').forEach(function(b){ b.onclick = function(){ var q = Number(b.dataset.q); closeSheet(); if(S.me.credits_cents < g.price_cents*q){ if(S.me.is_beta || TEST) testAdd(); else openAddFunds(); return; } Reveal.unlock(); buy(g, q, 'rip'); }; });
  }
  function endStage(){ stage.classList.remove('on'); Reveal.reset(); S.busy = false; }
  async function decide(p, choice){
    var r = await rpc('rips_decide', {p_token:S.token, p_pull:p.id, p_choice:choice});
    if(r && r.ok){ p.decision = r.decision; S.me.credits_cents = r.credits_cents; paintBal(); return true; }
    toast((r && r.error) || 'Could not save that. It is waiting in My Cards.'); return false;
  }
  function askDecision(p){
    return new Promise(function(res){
      var acts = Reveal.showResult(p, money), locked = false;
      acts.innerHTML = '<button class="btn good" data-c="sell">Sell back<br>+'+money(p.buyback_cents)+'</button><button class="btn gold" data-c="keep">Keep<br>in My Cards</button>';
      acts.querySelectorAll('button').forEach(function(b){ b.onclick = async function(){ if(locked) return; locked = true; b.style.opacity = .6; await decide(p, b.dataset.c); res(); }; });
    });
  }
  async function runPulls(pulls, g, kind){
    if(kind==='instant'){ skipBtn.hidden = true; stage.onpointerdown = null; await summary(pulls, true); return; }
    if(kind==='rip' && window.HRRip){ skipBtn.hidden = true; countEl.textContent = ''; stage.onpointerdown = null; Reveal.reset(); return await HRRip.play(stage, pulls, g, { money:money, decide:decide }); }   // show every pull at once, then choose
    var all = false; skipBtn.onclick = function(){ all = true; Reveal.abort(); };
    stage.onpointerdown = function(e){ if(e.target.closest('button,.pk,.result,.vault,.egg,.ctl')) return; Reveal.skip(); };
    for(var i=0;i<pulls.length;i++){
      if(all) break;
      countEl.textContent = pulls.length>1 ? (i+1)+' of '+pulls.length : ''; skipBtn.hidden = !(pulls.length>1 && i<pulls.length-1);
      await Reveal.play(kind, pulls[i], g, i>0);
      if(all) break;
      skipBtn.hidden = true;
      await askDecision(pulls[i]);
    }
    stage.onpointerdown = null;
    var left = pulls.filter(function(p){ return p.decision==='pending'; });
    if(left.length) await summary(left);
  }
  function summary(pulls, instant){
    if(instant) pulls = pulls.slice().sort(function(a,b){ return b.value_cents-a.value_cents; });   // best hits first
    return new Promise(function(res){
      Reveal.reset(); skipBtn.hidden = true; countEl.textContent = pulls.length+' cards'; document.getElementById('mech').style.visibility = 'hidden';
      var r = document.getElementById('result'); r.classList.add('on');
      var best = pulls.slice().sort(function(a,b){ return b.value_cents-a.value_cents; })[0], sr = stage.getBoundingClientRect(); Reveal.firework(sr.width/2, sr.height*0.3, 60, [TC[best.tier], '#ffffff'], 8);
      var drawn = false; countEl.textContent = pulls.length+(pulls.length===1?' card':' cards');
      if(instant){ var lv = {floor:0, mid:1, legendary:2, grand:3}[best.tier]||0; Reveal.Snd.whoosh(); setTimeout(function(){ Reveal.Snd.win(lv); if(lv>=1) Reveal.Snd.pop(); }, 260); try{ if(navigator.vibrate) navigator.vibrate(lv>=2?[30,50,30,50,80]:20); }catch(e){} }
      function draw(){
        var open = pulls.filter(function(p){ return p.decision==='pending'; }), sum = open.reduce(function(a,p){ return a+p.buyback_cents; }, 0);
        r.innerHTML = '<div class="sumg">'+pulls.map(function(p){ return '<div class="sm" style="--tc:'+TC[p.tier]+'"><div class="tn">'+Reveal.gem(p.tier, 15)+'</div><div class="ph">'+cardPhoto(p.photo_url)+'</div><b>'+money(p.value_cents)+'</b>'+(p.decision==='pending' ? '<div class="two"><button class="s" data-s="'+p.id+'">Sell '+money(p.buyback_cents)+'</button><button data-k="'+p.id+'">Keep</button></div>' : '<div class="done">'+(p.decision==='sold'?'Sold':'Keeping')+'</div>')+'</div>'; }).join('')+'</div>'+
          '<div class="acts" style="display:flex;gap:10px;width:100%;max-width:400px;margin-top:10px">'+(open.length ? '<button class="btn good" id="s_all" style="flex:1;padding:15px">Sell all · +'+money(sum)+'</button><button class="btn gold" id="s_keep" style="flex:1;padding:15px">Keep all</button>' : '<button class="btn gold" id="s_done" style="flex:1;padding:15px">Done</button>')+'</div>';
        if(instant && !drawn){ drawn = true; r.querySelectorAll('.sm').forEach(function(el, i){ el.animate([{transform:'scale(.3) rotateY(-180deg)', opacity:0},{transform:'scale(1.08) rotateY(0)', opacity:1, offset:.75},{transform:'scale(1)', opacity:1}], {duration:420, delay:i*45, easing:'cubic-bezier(.2,.9,.3,1.2)', fill:'both'}); }); }
        r.querySelectorAll('[data-s]').forEach(function(b){ b.onclick = async function(){ b.disabled = true; await decide(pulls.find(function(p){ return String(p.id)===b.dataset.s; }), 'sell'); draw(); }; });
        r.querySelectorAll('[data-k]').forEach(function(b){ b.onclick = async function(){ b.disabled = true; await decide(pulls.find(function(p){ return String(p.id)===b.dataset.k; }), 'keep'); draw(); }; });
        var sa = document.getElementById('s_all'); if(sa) sa.onclick = async function(){ sa.disabled = true; for(var i=0;i<open.length;i++) await decide(open[i], 'sell'); draw(); };
        var sk = document.getElementById('s_keep'); if(sk) sk.onclick = async function(){ sk.disabled = true; for(var i=0;i<open.length;i++) await decide(open[i], 'keep'); draw(); };
        var sd = document.getElementById('s_done'); if(sd) sd.onclick = res;
      }
      draw();
    });
  }

  /* ------------------------------------------------------------ my cards */
  function paintCards(m){
    var pend = S.pulls.filter(function(p){ return p.decision==='pending'; }), kept = S.pulls.filter(function(p){ return p.decision==='kept' && !p.redeem; }), red = S.pulls.filter(function(p){ return p.decision==='kept' && p.redeem && !p.ship_order; });
    var bulk = S.bulk, sellable = pend.concat(kept);
    function due(p){ if(!p.decided_at || p.redeem) return null; var d = Math.floor((Date.now()-new Date(p.decided_at).getTime())/86400000); return d>=30 ? 37-d : null; }   // 30 days stored, then 7 days to choose
    var dueN = kept.filter(function(p){ return due(p)!==null; }).length;
    if(bulk){ Object.keys(bulk).forEach(function(id){ if(!sellable.some(function(p){ return String(p.id)===id; })) delete bulk[id]; }); }
    function row(p, btns){ if(bulk && !p.redeem) btns = '<span class="ck'+(bulk[p.id]?' on':'')+'">'+(bulk[p.id]?'✓':'')+'</span><small style="color:var(--mute);font-weight:700">+'+money(p.buyback_cents)+'</small>';
      return '<div class="li tier'+(bulk && !p.redeem?' pickable':'')+(bulk && bulk[p.id]?' picked':'')+'"'+(bulk && !p.redeem?' data-bk="'+p.id+'"':'')+' style="--tc:'+TC[p.tier]+'"><div class="ph">'+cardPhoto(p.photo_url)+'</div><div class="g"><b>'+esc(p.name||'Card')+'</b><small style="display:flex;align-items:center;gap:6px;color:var(--good);font-weight:800;font-size:15px">'+Reveal.gem(p.tier, 16)+money(p.value_cents)+'</small>'+(due(p)!==null ? '<small class="duebad">'+(due(p)>0 ? 'Choose within '+due(p)+' day'+(due(p)===1?'':'s')+' or it is sold back' : 'Being sold back automatically')+'</small>' : '')+'</div><div style="display:flex;flex-direction:column;gap:6px">'+btns+'</div></div>'; }
    function bt(cls, attr, id, label){ return '<button class="btn '+cls+'" style="padding:8px 10px;font-size:13px" data-'+attr+'="'+id+'">'+label+'</button>'; }
    var h = '';
    if(kept.length && !S.me.email && !S.me.is_test) h += '<button class="wait" id="mc_email" style="width:100%;text-align:left;cursor:pointer"><div><b>Add your email</b><br><small style="color:var(--mute)">We email you before a stored card is sold back, so you never lose one by surprise.</small></div></button>';
    if(dueN) h += '<div class="wait" style="border-color:var(--bad);background:rgba(255,93,108,.08)"><div><b>'+dueN+' card'+(dueN===1?' needs':'s need')+' a decision</b><br><small style="color:var(--mute)">Cards can be stored for 30 days. After that you have 7 days to sell them back or request pickup, or they are sold back automatically for credits.</small></div></div>';
    if(sellable.length>1 || bulk) h += bulk ? '<div class="row" style="margin-bottom:10px"><button class="btn" id="bk_all">'+(Object.keys(bulk).length===sellable.length?'Clear all':'Select all')+'</button><button class="btn" id="bk_off">Cancel</button></div>' : '<button class="btn" id="bk_on" style="width:100%;margin-bottom:10px">Sell several at once</button>';
    if(pend.length) h += '<div class="sec"><h2>Choose: keep or sell back</h2>'+pend.map(function(p){ return row(p, bt('good','s',p.id,'Sell +'+money(p.buyback_cents))+bt('','k',p.id,'Keep')); }).join('')+'</div>';
    h += '<div class="sec"><h2>My cards</h2>'+(kept.length ? kept.map(function(p){ return row(p, (S.me.is_beta?'':bt('gold','r',p.id,'Redeem'))+bt('good','s',p.id,'Sell +'+money(p.buyback_cents))); }).join('')+'<p style="color:var(--mute);font-size:13px;margin:6px 0 0">Cards can be stored here for 30 days. Sell one back for credits, or tap Redeem to have it shipped to you or to pick it up at a show. After 30 days you have 7 more days to choose, then it is sold back automatically.</p>' : '<div class="empty" style="padding:20px">Cards you keep are stored here. You can sell them back or redeem them any time.</div>')+'</div>';
    if(window.HRX){ if(!S.me.is_beta && HRX.shippable().length>1) h += '<button class="btn" id="mc_ship" style="width:100%;margin-bottom:12px;border-color:var(--gold);color:var(--gold)">Ship several cards in one order</button>'; h += HRX.shipSection(); }
    if(red.length) h += '<div class="sec"><h2>Waiting for staff to hand over</h2>'+red.map(function(p){ return row(p, bt('','x',p.id,'Cancel')); }).join('')+'<p style="color:var(--mute);font-size:13px;margin:6px 0 0">Show this screen at the House of Cards table or shop to collect.</p></div>';
    if(bulk){ var ids = Object.keys(bulk), sum = ids.reduce(function(a, id){ var p = sellable.find(function(x){ return String(x.id)===id; }); return a+(p?p.buyback_cents:0); }, 0);
      h += '<div style="height:70px"></div><div class="buybar"><div><button class="cta" id="bk_go" '+(ids.length?'':'disabled')+'>'+(ids.length?'Sell '+ids.length+' card'+(ids.length===1?'':'s')+' · +'+money(sum):'Tap the cards you want to sell')+'</button></div></div>'; }
    m.innerHTML = h;
    function find(id){ return S.pulls.find(function(x){ return String(x.id)===String(id); }); }
    var e1;
    if((e1 = document.getElementById('mc_email'))) e1.onclick = openEmail;
    if((e1 = document.getElementById('bk_on'))) e1.onclick = function(){ S.bulk = {}; paint(); };
    if((e1 = document.getElementById('bk_off'))) e1.onclick = function(){ S.bulk = null; paint(); };
    if((e1 = document.getElementById('bk_all'))) e1.onclick = function(){ var all = Object.keys(bulk).length===sellable.length; S.bulk = {}; if(!all) sellable.forEach(function(p){ S.bulk[p.id] = 1; }); paint(); };
    m.querySelectorAll('[data-bk]').forEach(function(r){ r.onclick = function(){ if(bulk[r.dataset.bk]) delete bulk[r.dataset.bk]; else bulk[r.dataset.bk] = 1; paint(); }; });
    if((e1 = document.getElementById('bk_go'))) e1.onclick = async function(){
      var list = Object.keys(bulk).map(find).filter(Boolean), total = list.reduce(function(a,p){ return a+p.buyback_cents; }, 0);
      if(!list.length || !confirm('Sell '+list.length+' card'+(list.length===1?'':'s')+' back for '+money(total)+' in credits? This cannot be undone.')) return;
      S.busy = true; e1.disabled = true; var done = 0, got = 0;
      for(var i=0;i<list.length;i++){ e1.textContent = 'Selling '+(i+1)+' of '+list.length+'…'; if(await decide(list[i], 'sell')){ done++; got += list[i].buyback_cents; } }
      S.busy = false; S.bulk = null; toast(done===list.length ? 'Sold '+done+' card'+(done===1?'':'s')+' for '+money(got) : 'Sold '+done+' of '+list.length+' ('+money(got)+'). The rest are still in My Cards.'); refresh(true);
    };
    m.querySelectorAll('[data-s]').forEach(function(b){ b.onclick = async function(){ var p = find(b.dataset.s); if(p.decision==='kept' && !confirm('Sell this card back for '+money(p.buyback_cents)+' in credits?')) return; b.disabled = true; if(await decide(p, 'sell')) toast('Sold for '+money(p.buyback_cents)); refresh(true); }; });
    m.querySelectorAll('[data-k]').forEach(function(b){ b.onclick = async function(){ b.disabled = true; if(await decide(find(b.dataset.k), 'keep')) toast('Stored in My Cards'); refresh(true); }; });
    async function setRedeem(id, on){ var r = await rpc('rips_redeem', {p_token:S.token, p_pull:Number(id), p_on:on}); toast(r && r.ok ? (on?'Requested. It can take up to 4 weeks to source.':'Back in My Cards') : ((r&&r.error)||'Try again.')); refresh(true); }
    function redeem(b, on){ b.onclick = function(){
      if(!on){ b.disabled = true; setRedeem(b.dataset.x, false); return; }
      var p = S.pulls.find(function(x){ return String(x.id)===b.dataset.r; }); if(!p) return;
      if(pendingReq()){ toast('Finish or cancel your waiting request first.'); return; }
      HRX.redeemStart(p, function(){ setRedeem(p.id, true); }); }; }
    if(window.HRX) HRX.wireShip(m);
    m.querySelectorAll('[data-r]').forEach(function(b){ redeem(b, true); }); m.querySelectorAll('[data-x]').forEach(function(b){ redeem(b, false); });
  }

  /* ------------------------------------------------------------ account */
  async function loadHist(){ var r = await rpc('rips_history', {p_token:S.token}); if(r && r.ok){ S.hist = r; if(S.tab==='account' && !S.busy) paint(); } }
  var KIND = { referral:'Referral bucks', load:'Added funds', buy:'Packs', buyback:'Sold back', cashout:'Cash out', fee:'Cash out fee', test:'Test money', gift:'Gift credits', refund:'Refund' };
  function paintAccount(m){
    var pr = pendingReq();
    var h = '<button class="btn" id="ac_feat" style="width:100%;margin-bottom:12px;border-color:var(--gold);color:var(--gold)">Request a feature</button><div class="sec"><h2>Your account</h2><div style="font-size:20px;font-weight:800">'+esc(S.me.name)+'</div><div style="color:var(--mute)">'+(S.me.is_test?'Staff test account':esc(String(S.me.phone).replace(/^(\d{3})(\d{3})(\d{4})$/, '($1) $2-$3')))+'</div>'+(S.me.is_test ? '' : '<div style="color:var(--mute);display:flex;align-items:center;gap:8px;flex-wrap:wrap">'+(S.me.email ? esc(S.me.email) : '<span style="color:var(--gold)">No email on file</span>')+'<button class="lnkb" id="ac_email">'+(S.me.email?'Change':'Add email')+'</button></div>')+'<div style="font-size:34px;font-weight:900;color:var(--good);margin:10px 0 2px;font-variant-numeric:tabular-nums">'+money(S.me.credits_cents)+'</div><div style="color:var(--mute);font-size:13px;margin-bottom:12px">'+(S.me.is_beta ? 'Beta test money. Not real, and it cannot be cashed out.' : 'Credits never expire.')+'</div>'+
      (!S.me.is_test && S.me.locked_cents>0 ? '<div class="wait" style="border-color:var(--gold);text-align:left"><div><b>'+money(S.me.locked_cents)+' of this is a gift</b><br><small style="color:var(--mute)">Gift credits are spent on packs first and cannot be cashed out. Anything you sell back from the cards you pull is yours to cash out.</small></div></div>' : '')+
      (S.me.is_beta ? '<button class="btn good" id="ac_tadd" style="width:100%">Add test money</button>' :
       pr ? '<div class="wait"><div class="spin"></div><div style="flex:1"><b>'+(pr.kind==='ship'?'Shipping payment '+money(pr.amount_cents):pr.kind==='add'?'Add '+money(pr.amount_cents):'Cash out '+money(pr.amount_cents))+'</b><br><small style="color:var(--mute)">Waiting for staff</small></div><button class="btn bad" id="ac_cancel" style="padding:8px 12px">Cancel</button></div>' : '<div class="row"><button class="btn good" id="ac_add">Add funds</button><button class="btn" id="ac_out">Cash out</button></div>')+'</div>';
    if(S.me.is_staff && !TEST) h += '<div class="sec"><h2>Staff demo mode</h2><p style="color:var(--mute);font-size:13px;margin:0 0 10px">Show people how House Rips works. Demo uses pretend money, big hits come up 10 times easier, and nothing you do counts: no stock, no profit, no real cards.</p><button class="btn" id="ac_demo" style="width:100%;border-color:var(--gold);color:var(--gold)">Turn demo mode on</button></div>';
    h += '<div class="sec"><h2>History</h2>'+(S.hist ? (S.hist.ledger.length ? S.hist.ledger.map(function(l){ return '<div class="li"><div class="g"><b>'+esc(KIND[l.kind]||l.kind)+(l.ref && l.kind!=='load' && l.kind!=='cashout' && l.kind!=='fee' ? ' · '+esc(l.ref) : '')+'</b><small>'+new Date(l.created_at).toLocaleString([], {month:'short', day:'numeric', hour:'numeric', minute:'2-digit'})+(l.method?' · '+esc(l.method):'')+'</small></div><div class="amt '+(l.delta_cents>0?'pos':'neg')+'">'+(l.delta_cents>0?'+':'')+money(l.delta_cents)+'</div></div>'; }).join('') : '<div class="empty" style="padding:20px">Nothing yet.</div>') : '<div class="empty" style="padding:20px">Loading…</div>')+'</div>';
    if(!S.me.is_test) h += '<div class="row"><button class="btn" id="ac_pin">Change PIN</button><button class="btn bad" id="ac_bye">Sign out</button></div>';
    m.innerHTML = h;
    var e;
    if((e = document.getElementById('ac_add'))) e.onclick = openAddFunds;
    if((e = document.getElementById('ac_tadd'))) e.onclick = testAdd;
    if((e = document.getElementById('ac_demo'))) e.onclick = async function(){ this.disabled = true; var r = await rpc('rips_demo_start', {p_token:S.token}); if(r && r.ok){ try{ localStorage.setItem('hr_test_token', r.token); }catch(x){} location.href = './?test=1'; } else { this.disabled = false; toast((r&&r.error)||'Could not start demo mode.'); } };
    if((e = document.getElementById('ac_out'))) e.onclick = openCashOut;
    if((e = document.getElementById('ac_cancel'))) e.onclick = async function(){ await rpc('rips_request_cancel', {p_token:S.token, p_req:pr.id}); refresh(true); };
    if((e = document.getElementById('ac_bye'))) e.onclick = async function(){ await rpc('rips_logout', {p_token:S.token}); setToken(null); S.me = null; clearTimeout(polling); paintAuth('in'); };
    if((e = document.getElementById('ac_pin'))) e.onclick = openPin;
    if((e = document.getElementById('ac_feat'))) e.onclick = openFeature;
    if((e = document.getElementById('ac_email'))) e.onclick = openEmail;
  }

  /* ------------------------------------------------------------ referrals */
  async function loadRef(){ var r = await rpc('rips_ref_info', {p_token:S.token}); if(r && r.ok){ S.ref = r; if(S.tab==='refer' && !S.busy) paint(); } else if(S.tab==='refer'){ S.ref = {error:(r&&r.error)||'Could not load.'}; paint(); } }
  function paintRefer(m){
    var r = S.ref;
    if(!r){ m.innerHTML = '<div class="empty"><div class="spin" style="margin:40px auto 14px"></div>Loading…</div>'; return; }
    if(S.me.is_beta){ m.innerHTML = '<div class="empty">Referrals are switched off for beta test accounts.</div>'; return; }
    if(r.error){ m.innerHTML = '<div class="empty">Referrals are not available yet.</div>'; return; }
    var link = location.origin + location.pathname.replace(/[^/]*$/, '') + '?ref=' + r.code, can = r.bank_cents >= r.min_transfer_cents;
    var h = '<div class="sec" style="text-align:center"><h2>Referral bucks</h2><div style="font-size:40px;font-weight:900;color:var(--gold);font-variant-numeric:tabular-nums">'+money(r.bank_cents)+'</div><div style="color:var(--mute);font-size:13px;margin:2px 0 12px">Earned so far: '+money(r.earned_cents)+'</div>'+
      '<button class="cta" id="rf_move" '+(can?'':'disabled')+'>'+(can?'Move '+money(r.bank_cents)+' to my credits':'Reach '+money(r.min_transfer_cents)+' to move it to credits')+'</button></div>';
    h += '<div class="sec"><h2>Your link</h2><div style="background:#0b0d14;border:1px dashed var(--gold);border-radius:12px;padding:12px;word-break:break-all;font-size:13px;margin-bottom:10px">'+esc(link)+'</div><div class="row"><button class="btn gold" id="rf_copy">Copy link</button>'+(navigator.share?'<button class="btn" id="rf_share">Share</button>':'')+'</div>'+
      '<div style="text-align:center;margin-top:14px;color:var(--mute);font-size:12px;letter-spacing:1px">OR GIVE THEM YOUR CODE</div><div style="text-align:center;font-size:30px;font-weight:900;letter-spacing:6px">'+esc(r.code)+'</div></div>';
    h += '<div class="sec"><h2>How it works</h2><div class="li"><div class="g"><b>1% of everything they add</b><small style="white-space:normal">Every time someone you referred adds credits, 1% goes into your referral bucks.</small></div></div><div class="li"><div class="g"><b>$5.00 bonus per friend</b><small style="white-space:normal">Paid once, when they have added $25.00 and opened $25.00 of packs.</small></div></div><div class="li"><div class="g"><b>Move it to credits at $2.00</b><small style="white-space:normal">Referral bucks build up here until you move them.</small></div></div></div>';
    if(window.HRX) h += HRX.sentHtml();
    h += '<div class="sec"><h2>People you referred ('+r.referred.length+')</h2>'+(r.referred.length ? r.referred.map(function(x){ return '<div class="li"><div class="g"><b>'+esc(x.name)+'</b><small>Joined '+new Date(x.joined).toLocaleDateString()+' · '+(x.bonus_paid?'$5.00 bonus earned':'Bonus not earned yet')+'</small></div><div class="amt pos">+'+money(x.earned_cents)+'</div></div>'; }).join('') : '<div class="empty" style="padding:20px">Nobody yet. Send your link to get started.</div>')+'</div>';
    m.innerHTML = h;
    document.getElementById('rf_copy').onclick = async function(){ try{ await navigator.clipboard.writeText(link); toast('Link copied'); }catch(e){ try{ var t = document.createElement('textarea'); t.value = link; document.body.appendChild(t); t.select(); document.execCommand('copy'); t.remove(); toast('Link copied'); }catch(e2){ toast('Press and hold the link to copy it'); } } };
    var sh = document.getElementById('rf_share'); if(sh) sh.onclick = function(){ navigator.share({ title:'House Rips', text:'Rip packs with me on House Rips. Use my code '+r.code+'.', url:link }).catch(function(){}); };
    document.getElementById('rf_move').onclick = async function(){ if(!can) return; this.disabled = true; var t = await rpc('rips_ref_transfer', {p_token:S.token}); if(t && t.ok){ toast(money(t.moved_cents)+' moved to your credits'); S.me.credits_cents = t.credits_cents; paintBal(); } else toast((t&&t.error)||'Try again.'); S.ref = null; loadRef(); refresh(true); };
  }

  /* ------------------------------------------------------------ sheets */
  function closeSheet(){ var s = document.querySelector('.sheet'); if(!s) return; s.remove(); if(!stage.classList.contains('on')) S.busy = false; }
  function sheet(html){ closeSheet(); var s = document.createElement('div'); s.className = 'sheet'; s.innerHTML = '<div>'+html+'</div>'; document.body.appendChild(s); S.busy = true; s.addEventListener('pointerdown', function(e){ if(e.target===s) closeSheet(); }); return s; }
  function dollars(v){ var n = Math.round(parseFloat(String(v).replace(/[^0-9.]/g,''))*100); return isFinite(n) ? n : 0; }
  function cashLink(cents){ return 'https://cash.app/$'+encodeURIComponent(S.cashtag)+'/'+(cents/100).toFixed(2); }
  function myPhone(){ return String(S.me.phone||'').replace(/^(\d{3})(\d{3})(\d{4})$/, '($1) $2-$3'); }
  function waitingHtml(pr){
    var cash = (pr.kind==='add' || pr.kind==='ship') && pr.via==='cashapp' && S.cashtag, ord = pr.kind==='ship' ? (S.orders||[]).find(function(o){ return o.request_id===pr.id; }) : null;
    return '<h2>'+(pr.kind==='ship'?'Pay shipping '+money(pr.amount_cents):pr.kind==='add'?'Add '+money(pr.amount_cents):'Cash out '+money(pr.amount_cents))+'</h2><p>'+
      (pr.kind==='ship' ? 'Send <b style="color:var(--ink)">'+money(pr.amount_cents)+'</b> to <b style="color:var(--ink)">$'+esc(S.cashtag)+'</b> on Cash App. In the Cash App note write <b style="color:var(--ink)">Cards'+(ord?' order '+ord.id:'')+'</b> so we can match your payment. Your order moves to pending shipment as soon as staff confirm it arrived.'
       : cash ? 'Send <b style="color:var(--ink)">'+money(pr.amount_cents)+'</b> to <b style="color:var(--ink)">$'+esc(S.cashtag)+'</b> on Cash App and put your phone number <b style="color:var(--ink)">'+esc(myPhone())+'</b> in the note. Your credits are added as soon as staff confirm the payment arrived.'
       : pr.kind==='add' ? 'Pay staff at the House of Cards table. Your credits load as soon as they confirm.' : 'Staff will pay you '+money(pr.amount_cents - pr.fee_cents)+' after the '+money(pr.fee_cents)+' fee. Cash outs are paid in person at a show.')+'</p>'+
      (cash ? '<a class="cta cash" id="sh_cash" href="'+esc(cashLink(pr.amount_cents))+'" target="_blank" rel="noopener" style="display:block;text-align:center;text-decoration:none;margin-bottom:12px">Open Cash App</a>' : '')+
      '<div class="wait"><div class="spin"></div><b>'+(cash?'Waiting for staff to confirm your payment…':'Waiting for staff…')+'</b></div><div class="row"><button class="btn bad" id="sh_cancel">Cancel request</button><button class="btn" id="sh_close">Close</button></div>'; }
  function declined(q){ var s = sheet('<h2>Request declined</h2><p>Staff declined your '+(q.kind==='ship'?'shipping payment':q.kind==='add'?'add funds':'cash out')+' request for '+money(q.amount_cents)+'.</p>'+(q.kind==='ship'?' Your cards are back in My Cards.':'')+(q.deny_reason?'<div class="wait" style="border-color:var(--bad);background:rgba(255,93,108,.08)"><div><b>Reason from staff</b><br>'+esc(q.deny_reason)+'</div></div>':'')+'<button class="btn" id="sh_close" style="width:100%">OK</button>'); s.querySelector('#sh_close').onclick = closeSheet; }
  function showWaiting(){ var p = pendingReq(); if(p) wireWaiting(sheet(waitingHtml(p)), p); }
  function wireWaiting(s, pr){ s.querySelector('#sh_cancel').onclick = async function(){ await rpc('rips_request_cancel', {p_token:S.token, p_req:pr.id}); closeSheet(); refresh(true); }; s.querySelector('#sh_close').onclick = closeSheet; }
  /* Add funds: enter an amount, then pay by Cash App or in person. Staff confirm before credits load. */
  function openAddFunds(){
    var pr = pendingReq(); if(pr){ wireWaiting(sheet(waitingHtml(pr)), pr); return; }
    var tag = S.cashtag;
    var s = sheet('<h2>Add funds</h2><p>Enter the amount, then choose how you are paying.</p><div class="amts">'+[10,20,50,100].map(function(a){ return '<button class="btn" data-a="'+a+'">$'+a+'</button>'; }).join('')+'</div><label class="fld"><span>AMOUNT</span><input id="sh_amt" inputmode="decimal" placeholder="$0.00"></label><div class="err" id="sh_err"></div>'+
      (tag ? '<button class="cta cash" id="af_cash">Pay with Cash App</button><p style="font-size:12px;margin:8px 0 12px">Opens Cash App to send it to <b>$'+esc(tag)+'</b>. Put your phone number in the note. Credits are added as soon as staff confirm the payment.</p>' : '')+
      '<button class="btn" id="af_show" style="width:100%">Pay staff in person at a show</button>');
    var inp = s.querySelector('#sh_amt'), err = s.querySelector('#sh_err'); s.querySelectorAll('[data-a]').forEach(function(b){ b.onclick = function(){ inp.value = b.dataset.a+'.00'; err.textContent = ''; }; });
    async function send(via, btn){
      var a = dollars(inp.value); if(!(a>=100 && a<=500000)){ err.textContent = 'Enter an amount from $1 to $5,000.'; return; }
      if(btn.disabled) return; btn.disabled = true;
      if(via==='cashapp'){ try{ window.open(cashLink(a), '_blank', 'noopener'); }catch(e){} }      // opened straight from the tap so the phone allows it
      var args = {p_token:S.token, p_kind:'add', p_amount:a}; if(via) args.p_via = via;
      var r = await rpc('rips_request', args);
      if(r && r.ok){ fn('rips-notify', {token:S.token, id:r.id}); closeSheet(); await refresh(true); var p = pendingReq(); if(p) wireWaiting(sheet(waitingHtml(p)), p); }
      else { btn.disabled = false; err.textContent = (r && r.error)||'Try again.'; }
    }
    var cb = s.querySelector('#af_cash'); if(cb) cb.onclick = function(){ send('cashapp', cb); };
    s.querySelector('#af_show').onclick = function(){ send('show', this); };
  }
  function cardTotal(a, info){ return Math.ceil((a + Math.max(0, info.fee_fixed)) * 10000 / (10000 - Math.min(2000, Math.max(0, info.fee_bp)))); }
  function openAddCard(info){
    var s = sheet('<h2>Pay by card</h2><p>Credits are added as soon as Square confirms your payment.</p><div class="amts">'+[10,20,50,100].map(function(a){ return '<button class="btn" data-a="'+a+'">$'+a+'</button>'; }).join('')+'</div><label class="fld"><span>CREDITS TO ADD</span><input id="sh_amt" inputmode="decimal" placeholder="$0.00"></label><div id="sh_calc" class="cardcalc"></div><div class="err" id="sh_err"></div><button class="cta" id="sh_go" disabled>Enter an amount</button><p style="font-size:12px;margin:10px 0 0">The card fee covers what the card processor charges. Card payments cannot be sent back to a card: cash outs are paid at a show.</p>');
    var inp = s.querySelector('#sh_amt'), go = s.querySelector('#sh_go'), calc = s.querySelector('#sh_calc');
    function upd(){ var a = dollars(inp.value), okA = a>=info.min_cents && a<=info.max_cents;
      if(!okA){ calc.innerHTML = a>0 ? '<span style="color:var(--bad)">Enter '+money(info.min_cents)+' to '+money(info.max_cents)+'.</span>' : ''; go.disabled = true; go.textContent = 'Enter an amount'; return; }
      var t = cardTotal(a, info); calc.innerHTML = '<div><span>Credits you get</span><b>'+money(a)+'</b></div><div><span>Card fee</span><b>'+money(t-a)+'</b></div><div class="tot"><span>You pay</span><b>'+money(t)+'</b></div>'; go.disabled = false; go.textContent = 'Pay '+money(t)+' with Square'; }
    s.querySelectorAll('[data-a]').forEach(function(b){ b.onclick = function(){ inp.value = b.dataset.a+'.00'; upd(); }; }); inp.oninput = upd;
    go.onclick = async function(){ if(go.disabled) return; go.disabled = true; go.textContent = 'Opening Square…';
      var r = await fn('rips-square', {action:'create', token:S.token, amount_cents:dollars(inp.value)});
      if(r && r.ok && r.url){ pref('hr_paying', String(r.id)); location.href = r.url; } else { s.querySelector('#sh_err').textContent = (r && r.error)||'Try again.'; upd(); } };
  }
  /* Ask the server (which asks Square) whether a card payment went through. Never trusts the browser. */
  async function checkCard(id, tries, loud){
    for(var i=0;i<tries;i++){
      var r = await fn('rips-square', {action:'verify', token:S.token, id:Number(id)});
      if(r && r.ok && r.status==='paid'){ pref('hr_paying', ''); if(!r.already || loud) toast(money(r.amount_cents)+' added to your credits'); refresh(true); return true; }
      if(r && !r.ok && r.error==='auth') return false;
      if(i<tries-1) await new Promise(function(res){ setTimeout(res, 2500); });
    }
    if(loud) toast('Still waiting for Square to confirm. Your credits will appear here as soon as it does.');
    return false;
  }
  async function cardReturn(){
    var id = qs.get('paid'); if(id){ try{ history.replaceState(null, '', location.pathname); }catch(e){} toast('Checking your payment…'); await checkCard(id, 8, true); var i2 = await rpc('rips_card_info', {p_token:S.token}); if(i2 && i2.ok) S.cardInfo = i2; return; }
    var info = await rpc('rips_card_info', {p_token:S.token}); if(info && info.ok) S.cardInfo = info;
    if(info && info.ok) (info.pending||[]).slice(0, 3).forEach(function(p){ checkCard(p.id, 1, false); });
  }
  function openAddShow(){
    var pr = pendingReq(); if(pr){ wireWaiting(sheet(waitingHtml(pr)), pr); return; }
    var s = sheet('<h2>Reload at a card show</h2><p>Pick an amount, then pay staff at the table. They confirm it and your credits load right away.</p><div class="amts">'+[10,20,50,100].map(function(a){ return '<button class="btn" data-a="'+a+'">$'+a+'</button>'; }).join('')+'</div><label class="fld"><span>OR ENTER AN AMOUNT</span><input id="sh_amt" inputmode="decimal" placeholder="$0.00"></label><div class="err" id="sh_err"></div><button class="cta" id="sh_go">Request</button>');
    var inp = s.querySelector('#sh_amt'); s.querySelectorAll('[data-a]').forEach(function(b){ b.onclick = function(){ inp.value = b.dataset.a+'.00'; }; });
    s.querySelector('#sh_go').onclick = async function(){ var b = this; if(b.disabled) return; b.disabled = true; var r = await rpc('rips_request', {p_token:S.token, p_kind:'add', p_amount:dollars(inp.value)});
      if(r && r.ok){ closeSheet(); await refresh(true); var p = pendingReq(); if(p) wireWaiting(sheet(waitingHtml(p)), p); } else { b.disabled = false; s.querySelector('#sh_err').textContent = (r && r.error)||'Try again.'; } };
  }
  function openCashOut(){
    var bal = S.me.credits_cents;
    var s = sheet('<h2>Cash out</h2><p>You have '+money(bal)+'. A fee of 5% applies (minimum $1, maximum $50).</p><label class="fld"><span>AMOUNT OF CREDITS TO CASH OUT</span><input id="sh_amt" inputmode="decimal" value="'+(bal/100).toFixed(2)+'"></label><div id="sh_calc" style="margin-bottom:8px;font-weight:800"></div><div class="err" id="sh_err"></div><button class="cta" id="sh_go">Request cash out</button>');
    var inp = s.querySelector('#sh_amt'), calc = s.querySelector('#sh_calc');
    function upd(){ var a = dollars(inp.value); calc.textContent = a>=200 ? 'Fee '+money(RipsMath.cashoutFee(a))+' · You receive '+money(a - RipsMath.cashoutFee(a)) : 'The smallest cash out is $2.00'; } inp.oninput = upd; upd();
    s.querySelector('#sh_go').onclick = async function(){ var b = this; if(b.disabled) return; b.disabled = true; var r = await rpc('rips_request', {p_token:S.token, p_kind:'cashout', p_amount:dollars(inp.value)});
      if(r && r.ok){ fn('rips-notify', {token:S.token, id:r.id}); closeSheet(); await refresh(true); var p = pendingReq(); if(p) wireWaiting(sheet(waitingHtml(p)), p); } else { b.disabled = false; s.querySelector('#sh_err').textContent = (r && r.error)||'Try again.'; } };
  }
  function openPin(){
    var s = sheet('<h2>Change PIN</h2><p>&nbsp;</p><label class="fld"><span>CURRENT PIN</span><input id="p_old" type="password" inputmode="numeric" maxlength="8"></label><label class="fld"><span>NEW PIN (4 TO 8 DIGITS)</span><input id="p_new" type="password" inputmode="numeric" maxlength="8"></label><div class="err" id="sh_err"></div><button class="cta" id="sh_go">Save</button>');
    s.querySelector('#sh_go').onclick = async function(){ var r = await rpc('rips_change_pin', {p_token:S.token, p_old:s.querySelector('#p_old').value, p_new:s.querySelector('#p_new').value}); if(r && r.ok){ closeSheet(); toast('PIN changed'); } else s.querySelector('#sh_err').textContent = (r && r.error)||'Try again.'; };
  }
  function openEmail(){
    var s = sheet('<h2>Your email</h2><p>We use it to reach you about your account and your cards.</p><label class="fld"><span>EMAIL</span><input id="e_val" type="email" inputmode="email" autocomplete="email" maxlength="120" value="'+esc(S.me.email||'')+'"></label><div class="err" id="sh_err"></div><button class="cta" id="sh_go">Save</button>');
    s.querySelector('#sh_go').onclick = async function(){ var r = await rpc('rips_set_email', {p_token:S.token, p_email:s.querySelector('#e_val').value}); if(r && r.ok){ S.me = r.me; closeSheet(); toast('Email saved'); paint(); } else s.querySelector('#sh_err').textContent = (r && r.error)||'Try again.'; };
  }
  function openFeature(){
    var s = sheet('<h2>Request a feature</h2><p>What would make House Rips better? Staff reads every request.</p><textarea id="f_body" maxlength="1000" placeholder="I would love it if…"></textarea><div class="err" id="sh_err"></div><button class="cta" id="sh_go">Send to staff</button>');
    s.querySelector('#sh_go').onclick = async function(){ var b = this; if(b.disabled) return; b.disabled = true; var r = await rpc('rips_feature_request', {p_token:S.token, p_body:s.querySelector('#f_body').value}); if(r && r.ok){ closeSheet(); toast('Sent. Thank you!'); } else { b.disabled = false; s.querySelector('#sh_err').textContent = (r && r.error)||'Try again.'; } };
  }
  function testAdd(){
    var s = sheet('<h2>Add test money</h2><p>Test credits only. Nothing here touches real money, stock or Show Stats.</p><div class="amts">'+[20,100,500,5000].map(function(a){ return '<button class="btn" data-a="'+a+'">$'+a+'</button>'; }).join('')+'</div>');
    s.querySelectorAll('[data-a]').forEach(function(b){ b.onclick = async function(){ var r = await rpc('rips_test_add', {p_token:S.token, p_amount:Number(b.dataset.a)*100}); closeSheet(); if(r && r.ok) toast('Added $'+b.dataset.a+' test money'); else toast((r&&r.error)||'Failed'); refresh(true); }; });
  }
  async function testReset(){ if(!confirm('Clear your test balance and test history?')) return; await rpc('rips_test_reset', {p_token:S.token}); S.hist = null; toast('Test account reset'); refresh(true); }

  /* ------------------------------------------------------------ boot */
  /* cards stored past 37 days are sold back for credits; tell the customer when it happened */
  async function autoSold(){ var r = await rpc('rips_auto_sell_mine', {p_token:S.token}); if(r && r.ok && r.sold>0){ var s = sheet('<h2>'+r.sold+' card'+(r.sold===1?' was':'s were')+' sold back</h2><p>Cards can be stored for 30 days, then you have 7 days to sell them or request pickup. '+(r.sold===1?'This one':'These')+' passed that, so '+(r.sold===1?'it was':'they were')+' sold back automatically.</p><div class="wait" style="border-color:var(--good);background:rgba(53,214,138,.08)"><b>'+money(r.credits_cents)+' added to your credits</b></div><button class="btn" id="sh_close" style="width:100%">OK</button>'); s.querySelector('#sh_close').onclick = closeSheet; refresh(true); } }
  function boot(){
    S.gate = needGate();
    if(S.gate){ paintGate(); return; }
    if(TEST && !S.token){ app.innerHTML = '<div class="empty">Open "View as customer" from the staff page to start a test session.</div>'; return; }
    if(!S.token){ paintAuth(); return; }
    app.innerHTML = '<div class="empty"><div class="spin" style="margin:60px auto 14px"></div>Loading…</div>';
    refresh(true).then(function(){ if(!S.me) return; autoSold(); if(!S.me.is_test) cardReturn(); });
  }
  if('serviceWorker' in navigator){ try{ navigator.serviceWorker.register('sw.js', {scope:'./'}); }catch(e){} }
  window.HR = { S:S, refresh:refresh, rpc:rpc, fn:fn, money:money, esc:esc, toast:toast, sheet:sheet, closeSheet:closeSheet, paint:paint, TEST:TEST, cardPhoto:cardPhoto, showWaiting:showWaiting,
    openGame:function(id){ S.tab = 'packs'; S.game = id; S.qty = 1; S.rv = null; S.flt = 'all'; S.enter = true; paint(); window.scrollTo(0, 0); } };
  var nl = 0; ['rip.js?v=20261215a', 'battle.js?v=20261215a', 'extras.js?v=20261215a', 'pool.js?v=20261215a'].forEach(function(u){ var sc = document.createElement('script'); sc.src = u; sc.onload = sc.onerror = function(){ if(++nl===4){ if(window.HRX) HRX.init().then(boot, boot); else boot(); } }; document.body.appendChild(sc); });   // the arena needs HR above, so it loads after this file
})();
