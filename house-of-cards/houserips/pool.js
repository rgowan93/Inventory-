/* House Rips — Mystery Pool. Pick a price tier, then work the crane: it always comes up with a ball.
   The prize was decided by the server when the play was bought; the machine only shows it. */
(function(){
  'use strict';
  var H = window.HR, S = H.S, rpc = H.rpc, money = H.money, esc = H.esc, toast = H.toast, TC = Reveal.TC, Snd = Reveal.Snd;
  var P = { home:null, sig:'', cat:null }, C = null;
  var KIND = { single:'Single card', sealed:'Sealed product', slab:'Graded slab', plush:'Plush', merch:'Merch' };
  function snd(k, a){ try{ if(Snd[k]) Snd[k](a); }catch(e){} }
  function buzz(p){ try{ if(navigator.vibrate) navigator.vibrate(p); }catch(e){} }
  function wait(ms){ return new Promise(function(r){ setTimeout(r, ms); }); }
  function ball(h, cls){ return '<div class="mb '+(cls||'')+'" style="--h:'+h+'"></div>'; }
  function hueOf(t){ return (Math.round(t/100)*47+190)%360; }

  /* ------------------------------------------------------------ the Mystery tab */
  async function loadHome(){
    var r = await rpc('rips_pool_home', {p_token:S.token}); if(!r || !r.ok) return;
    P.home = r; var sig = JSON.stringify(r.tiers); if(sig!==P.sig){ P.sig = sig; if(S.tab==='pool' && !S.busy) H.paint(); }
  }
  function home(m){
    if(!P.home){ m.innerHTML = '<div class="empty"><div class="spin" style="margin:40px auto 14px"></div>Loading the pool…</div>'; loadHome(); return; }
    var all = P.home.tiers, cats = S.cats.filter(function(c){ return all.some(function(t){ return String(t.category_id)===String(c.id); }); });
    if(P.cat==null || !cats.some(function(c){ return String(c.id)===String(P.cat); })) P.cat = cats.length ? cats[0].id : null;
    var ts = all.filter(function(t){ return String(t.category_id)===String(P.cat); });
    var h = '<div class="phero"><div class="balls">'+[190, 320, 45, 140, 265].map(function(x, i){ return '<div class="mb" style="--h:'+x+';--i:'+i+';font-size:40px"></div>'; }).join('')+'</div><h2>MYSTERY <em>POOL</em></h2><p>Pick a tier, work the crane and grab a mystery ball. Every play wins a prize: singles, sealed product, slabs, plush and merch.</p></div>';
    if(cats.length>1) h += '<div class="chips">'+cats.map(function(c){ return '<button class="chip '+(String(P.cat)===String(c.id)?'on':'')+'" data-pc="'+c.id+'">'+esc(c.name)+'</button>'; }).join('')+'</div>';
    if(!ts.length) h += '<div class="empty">The pool is being restocked. Check back soon.</div>';
    else h += '<div class="ptiers">'+ts.map(function(t){ return '<button class="ptier" data-pt="'+t.tier_cents+'" style="--h:'+hueOf(t.tier_cents)+'"><b>'+money(t.tier_cents).replace(/\.00$/, '')+'</b><small>'+t.count+' prize'+(t.count===1?'':'s')+' inside · best '+money(t.top_cents)+'</small><small>Sell back for '+t.buyback_pct+'% of its value</small></button>'; }).join('')+'</div>';
    h += '<div class="sec" style="font-size:13px;color:var(--mute)"><h2>How it works</h2>Each tier has its own prizes. You pay the tier price for one play and the crane always brings up a ball. Open it to see your prize, then sell it back for credits, keep it in My Cards, or have it shipped. Lower-value prizes come up more often.</div>';
    m.innerHTML = h;
    m.querySelectorAll('[data-pc]').forEach(function(b){ b.onclick = function(){ P.cat = b.dataset.pc; H.paint(); }; });
    m.querySelectorAll('[data-pt]').forEach(function(b){ b.onclick = function(){ openTier(ts.find(function(t){ return String(t.tier_cents)===b.dataset.pt; })); }; });
  }
  function openTier(t){
    Reveal.unlock(); snd('pick');
    var s = H.sheet('<h2>'+money(t.tier_cents)+' Mystery Pool</h2><p>One play wins one of these '+t.count+' prizes. Sell-back in this tier is '+t.buyback_pct+'% of the prize\'s value.</p><div class="pgrid">'+t.prizes.map(function(z){ return '<div class="pz"><div class="ph">'+(z.photo_url?'<img loading="lazy" src="'+esc(z.photo_url)+'" alt="">':'')+'</div><b>'+money(z.value_cents)+'</b><span>'+esc(z.name)+'</span><i>'+esc(KIND[z.kind]||z.kind)+'</i></div>'; }).join('')+'</div><div class="err" id="sh_err"></div><button class="cta" id="pl_go">Play the crane · '+money(t.tier_cents)+'</button><button class="btn" id="sh_close" style="width:100%;margin-top:8px">Not now</button>');
    s.querySelector('#sh_close').onclick = H.closeSheet;
    s.querySelector('#pl_go').onclick = async function(){ var b = this; if(b.disabled) return;
      if(S.me.credits_cents<t.tier_cents){ s.querySelector('#sh_err').textContent = 'Not enough credits. Add funds first.'; return; }
      b.disabled = true; var r = await buy(t); if(r){ H.closeSheet(); run(t, r); } else b.disabled = false; };
  }
  async function buy(t){
    var r = await rpc('rips_pool_play', {p_token:S.token, p_category:t.category_id, p_tier:t.tier_cents});
    if(!r || !r.ok){ toast((r && r.error) || 'Could not start. You were not charged.'); loadHome(); return null; }
    S.me.credits_cents = r.credits_cents; var bv = document.getElementById('balv'); if(bv) bv.textContent = money(r.credits_cents); return r.pull;
  }

  /* ------------------------------------------------------------ particles */
  var cv = null, cx2 = null, ps = [], raf = 0, CW = 0, CH = 0;
  function fx(){ var dpr = Math.min(2, window.devicePixelRatio||1); CW = cv.clientWidth; CH = cv.clientHeight; if(cv.width!==Math.round(CW*dpr)){ cv.width = Math.round(CW*dpr); cv.height = Math.round(CH*dpr); } cx2 = cv.getContext('2d'); cx2.setTransform(dpr,0,0,dpr,0,0); }
  function boom(x, y, n, cols, power){ if(!cv) return; fx(); for(var i=0;i<n;i++){ var a = Math.random()*6.283, s = power*(.3+Math.random()*.7); ps.push({x:x, y:y, vx:Math.cos(a)*s, vy:Math.sin(a)*s, r:1.6+Math.random()*2.6, c:cols[i%cols.length], life:1, k:.012+Math.random()*.01}); }
    if(raf) return; var last = performance.now(); raf = requestAnimationFrame(function f(t){ var dt = Math.min(2.5, (t-last)/16.7), alive = 0; last = t; cx2.clearRect(0,0,CW,CH); cx2.globalCompositeOperation = 'lighter';
      for(var i=0;i<ps.length;i++){ var p = ps[i]; if(p.life<=0) continue; alive++; p.vy += .08*dt; p.vx *= .965; p.vy *= .965; p.x += p.vx*dt; p.y += p.vy*dt; p.life -= p.k*dt; cx2.globalAlpha = Math.max(0, Math.min(1, p.life*1.4)); cx2.fillStyle = p.c; cx2.beginPath(); cx2.arc(p.x, p.y, p.r*Math.max(.3, p.life), 0, 6.283); cx2.fill(); }
      cx2.globalAlpha = 1; cx2.globalCompositeOperation = 'source-over'; if(alive && C) raf = requestAnimationFrame(f); else { raf = 0; ps = []; cx2.clearRect(0,0,CW,CH); } }); }

  /* ------------------------------------------------------------ the crane machine */
  function el(id){ return document.getElementById(id); }
  function tf(t){ return 'translate('+t.x.toFixed(1)+'px,'+t.y.toFixed(1)+'px) rotate('+t.r+'deg) scale('+t.s+')'; }
  function set(e, t){ e._t = Object.assign({x:0, y:0, r:0, s:1}, e._t||{}, t); e.style.transform = tf(e._t); }
  function mv(e, t, ms, ease){ var from = tf(e._t); e._t = Object.assign({}, e._t, t); var to = tf(e._t); e.style.transform = to; return e.animate([{transform:from},{transform:to}], {duration:ms, easing:ease||'cubic-bezier(.3,.8,.3,1)'}).finished.catch(function(){}); }
  function at(e, x, y){ return { x:x-e.offsetWidth/2, y:y-e.offsetHeight/2 }; }
  function tween(ms, fn, ease){ return new Promise(function(res){ var t0 = performance.now(); (function f(t){ var p = Math.min(1, (t-t0)/ms), q = ease==='in' ? p*p : 1-Math.pow(1-p, 3); fn(q); if(p<1 && C) requestAnimationFrame(f); else res(); })(t0); }); }
  var CLAW = '<svg viewBox="0 0 68 60"><rect x="26" y="0" width="16" height="16" rx="4" fill="#dfe4f2" stroke="#6d7590" stroke-width="2"/><g fill="none" stroke="#e9edf7" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"><path class="pr pl" d="M30 14 C14 20 8 34 12 50 L20 56"/><path class="pr prr" d="M38 14 C54 20 60 34 56 50 L48 56"/></g><g fill="none" stroke="#7b84a3" stroke-width="1.5"><path class="pr pl" d="M30 14 C14 20 8 34 12 50 L20 56"/><path class="pr prr" d="M38 14 C54 20 60 34 56 50 L48 56"/></g></svg>';
  function run(t, pull){
    var a = el('crane');
    if(!a){ a = document.createElement('div'); a.id = 'crane';
      a.innerHTML = '<canvas></canvas><div class="cm-hd"><div><b>MYSTERY <em>POOL</em></b><small id="cm_sub"></small></div><button id="cm_x">Close</button></div><div class="cm"><div class="cm-marq">MYSTERY POOL</div><div class="cm-glass" id="cm_glass"></div><div class="cm-base"><div class="cm-door" id="cm_door">PRIZE</div><p id="cm_hint"></p></div></div>'+
        '<div class="cm-pad"><div class="cm-dp"><button class="u" data-k="u" aria-label="Up">▲</button><button class="l" data-k="l" aria-label="Left">◀</button><button class="r" data-k="r" aria-label="Right">▶</button><button class="d" data-k="d" aria-label="Down">▼</button></div><button class="cm-go" id="cm_go">GRAB</button></div><div class="cm-rev" id="cm_rev"></div>';
      document.body.appendChild(a); cv = a.querySelector('canvas');
      a.querySelectorAll('[data-k]').forEach(function(b){ var k = b.dataset.k;
        function on(e){ e.preventDefault(); if(C && C.phase==='aim'){ C.k[k] = true; b.classList.add('dn'); Reveal.unlock(); } } function off(){ if(C) C.k[k] = false; b.classList.remove('dn'); }
        b.addEventListener('pointerdown', on); b.addEventListener('pointerup', off); b.addEventListener('pointerleave', off); b.addEventListener('pointercancel', off); });
      el('cm_go').onclick = function(){ if(C && C.phase==='aim'){ C.auto = true; snd('pick'); buzz(20); } };
      window.addEventListener('keydown', function(e){ if(!C || C.phase!=='aim') return; var k = {ArrowLeft:'l', ArrowRight:'r', ArrowUp:'u', ArrowDown:'d'}[e.key]; if(k) C.k[k] = true; else if(e.key===' ' || e.key==='Enter') C.auto = true; });
      window.addEventListener('keyup', function(e){ if(!C) return; var k = {ArrowLeft:'l', ArrowRight:'r', ArrowUp:'u', ArrowDown:'d'}[e.key]; if(k) C.k[k] = false; });
    }
    H.closeSheet(); a.classList.add('on'); S.busy = true; el('cm_rev').className = 'cm-rev'; el('cm_rev').innerHTML = '';
    var cat = S.cats.find(function(c){ return String(c.id)===String(t.category_id); });
    el('cm_sub').textContent = money(t.tier_cents)+' tier'+(cat ? ' · '+cat.name : ''); el('cm_x').style.display = 'none';
    el('cm_hint').textContent = 'Move the claw with the arrows. Press ▼ or GRAB to go down. Every grab wins.';
    a.querySelectorAll('.cm-pad button').forEach(function(b){ b.disabled = false; });
    var G = el('cm_glass'), Gw = G.clientWidth, Gh = G.clientHeight, d = Math.max(40, Math.min(Gw*.17, 72)), chute = Gw*.22;
    G.innerHTML = '<div class="cm-rail"></div><div class="cm-chute"></div><div class="cm-claw open" id="cm_claw"><div class="tro"></div><div class="cab" id="cm_cab"></div><div class="hd" id="cm_head">'+CLAW+'</div></div>';
    var balls = [], rows = Math.max(2, Math.min(3, Math.floor((Gh*.45)/(d*.86))));
    for(var r = 0; r<rows; r++){ var y = Gh-d/2-3-r*d*.86, x0 = chute+d*.62+(r%2?d*.5:0); for(var x = x0; x<=Gw-d*.52-(r?d*.2:0); x += d*1.0){ var b = document.createElement('div'); b.className = 'cm-ball'; b.innerHTML = ball(Math.floor(Math.random()*360)); b.firstChild.style.width = b.firstChild.style.height = d+'px'; b.firstChild.style.fontSize = d+'px';
        var o = { el:b, x:x+(Math.random()-.5)*d*.12, y:y+(Math.random()-.5)*d*.08, row:r }; b.style.transform = 'translate('+(o.x-d/2)+'px,'+(o.y-d/2)+'px) rotate('+Math.round(Math.random()*50-25)+'deg)'; G.appendChild(b); balls.push(o); } }
    C = { t:t, pull:pull, phase:'aim', k:{}, auto:false, cx:Gw*.62, cy:8, balls:balls, d:d, Gw:Gw, Gh:Gh, minX:chute+12, maxX:Gw-16, lastTick:0 };
    var claw = el('cm_claw'), cab = el('cm_cab'), head = el('cm_head');
    function draw(){ claw.style.transform = 'translateX('+C.cx.toFixed(1)+'px)'; cab.style.height = C.cy.toFixed(1)+'px'; head.style.top = (C.cy+8).toFixed(1)+'px'; }
    function nearest(){ var top = balls.filter(function(o){ return !balls.some(function(u){ return u!==o && u.row>o.row && Math.abs(u.x-o.x)<d*.7; }); }), best = null; top.forEach(function(o){ if(!best || Math.abs(o.x-C.cx)<Math.abs(best.x-C.cx)) best = o; }); return best; }
    function depth(o){ return o.y-d*.36-46; }                      // cable length that puts the prongs around this ball
    draw(); var last = performance.now(), game = C;
    requestAnimationFrame(function f(now){
      if(C!==game || C.phase!=='aim') return; var dt = Math.min(.05, (now-last)/1000), sp = Gw*.55, moved = false; last = now;
      if(C.k.l){ C.cx -= sp*dt; moved = true; } if(C.k.r){ C.cx += sp*dt; moved = true; } C.cx = Math.max(C.minX, Math.min(C.maxX, C.cx));
      if(C.k.u && !C.auto){ C.cy -= Gh*.7*dt; moved = true; }
      if(C.k.d || C.auto){ var nb = nearest(); C.cy += Gh*(C.auto?.95:.7)*dt; moved = true; var tg = depth(nb); C.cx += (nb.x-C.cx)*Math.min(1, dt*(3+8*Math.max(0, C.cy/tg)));   // it homes in, so every attempt lands on a ball
        if(C.cy>=tg){ C.cy = tg; draw(); grab(nb); return; } }
      C.cy = Math.max(8, C.cy);
      if(moved && now-C.lastTick>90){ C.lastTick = now; snd('reelTick'); }
      draw(); requestAnimationFrame(f); });
    async function grab(o){
      C.phase = 'carry'; C.auto = false; C.k = {}; a.querySelectorAll('.cm-pad button').forEach(function(b){ b.disabled = true; b.classList.remove('dn'); });
      C.cx = o.x; draw(); claw.classList.remove('open'); snd('pick'); buzz([20,30,40]); o.el.classList.add('held'); el('cm_hint').textContent = 'Got one!';
      function carry(){ o.el.style.transform = 'translate('+(C.cx-d/2).toFixed(1)+'px,'+(C.cy+8+46+d*.36-d/2).toFixed(1)+'px)'; }
      await wait(260); var y0 = C.cy; await tween(800, function(q){ C.cy = y0+(8-y0)*q; draw(); carry(); }); snd('whoosh');
      var x0 = C.cx, xt = chute*.5; await tween(900, function(q){ C.cx = x0+(xt-x0)*q; draw(); carry(); if(Math.random()<.2) snd('reelTick'); });
      await wait(200); claw.classList.add('open'); snd('click'); var by = C.cy+8+46+d*.36;
      await tween(520, function(q){ o.el.style.transform = 'translate('+(C.cx-d/2).toFixed(1)+'px,'+(by+(Gh+d-by)*q-d/2).toFixed(1)+'px) rotate('+(q*200)+'deg)'; }, 'in');
      o.el.remove(); snd('chest'); buzz(40); var door = el('cm_door'); door.innerHTML = ball(o.el.firstChild.style.getPropertyValue('--h')); door.firstChild.style.cssText += ';width:44px;height:44px;font-size:44px'; door.firstChild.animate([{transform:'translateY(-40px) scale(.6)'},{transform:'translateY(4px) scale(1.05)'},{transform:'none'}], {duration:420, easing:'cubic-bezier(.3,1.5,.5,1)'});
      el('cm_hint').textContent = 'It dropped into the prize slot…'; await wait(650);
      reveal(Number(o.el.firstChild.style.getPropertyValue('--h'))||200);
    }
  }
  /* hands take the ball out of the slot, open it, and the prize is shown */
  async function reveal(hue){
    var a = el('crane'), R = el('cm_rev'), p = C.pull, t = C.t, lv = ({floor:0, mid:1, legendary:2, grand:3})[p.tier]||0, col = TC[p.tier]; C.phase = 'reveal';
    R.className = 'cm-rev on'; R.style.setProperty('--tc', col); var W = R.clientWidth, Hh = R.clientHeight;
    function add(cls, html){ var e = document.createElement('div'); e.className = 'cm-el '+cls; e.innerHTML = html; R.appendChild(e); set(e, {}); return e; }
    var hand = window.HRRip && HRRip.hand ? HRRip.hand : function(){ return ''; };
    var big = add('cm-big', '<div class="glow"></div><div class="mb half b" style="--h:'+hue+'"></div><div class="mb half t" style="--h:'+hue+'"></div>'), top = big.querySelector('.t'), bot = big.querySelector('.b'), glow = big.querySelector('.glow');
    var lh = add('cm-hand', hand(true)), rh = add('cm-hand', hand(false)), hh = lh.offsetHeight, bw = big.offsetWidth;
    set(big, Object.assign(at(big, W*.22, Hh*.80), {s:.26})); set(lh, {x:-lh.offsetWidth*.3, y:Hh+10, r:26}); set(rh, {x:W-rh.offsetWidth*.7, y:Hh+10, r:-26});
    mv(lh, Object.assign(at(lh, W*.20-bw*.10, Hh*.80+hh*.42), {r:30}), 520); await mv(rh, Object.assign(at(rh, W*.30+bw*.10, Hh*.80+hh*.42), {r:-10}), 520); snd('pick'); buzz(15);
    var cxm = W/2, cym = Hh*.38;
    mv(lh, Object.assign(at(lh, cxm-bw*.50, cym+bw*.30+hh*.36), {r:34}), 850); mv(rh, Object.assign(at(rh, cxm+bw*.50, cym+bw*.30+hh*.36), {r:-34}), 850); await mv(big, Object.assign(at(big, cxm, cym), {s:1}), 850, 'cubic-bezier(.2,1.1,.3,1)'); snd('whoosh');
    for(var i=0;i<3;i++){ snd('crack', (i+1)/3); buzz(20+i*15); await big.animate([{rotate:'0deg'},{rotate:(8+i*4)+'deg'},{rotate:(-8-i*4)+'deg'},{rotate:'0deg'}], {duration:300-i*30}).finished.catch(function(){}); glow.style.opacity = String((i+1)*.22); await wait(110); }
    /* open it */
    snd('hatch'); snd('burst'); buzz([40,30,90]); var fl = document.createElement('div'); fl.style.cssText = 'position:absolute;inset:0;z-index:6;pointer-events:none;background:radial-gradient(circle at 50% 38%,#fff 0,'+col+' 40%,transparent 75%)'; R.appendChild(fl); fl.animate([{opacity:.95},{opacity:0}], {duration:600}).finished.then(function(){ fl.remove(); }, function(){ fl.remove(); });
    glow.animate([{opacity:.8, transform:'scale(1)'},{opacity:0, transform:'scale(2.2)'}], {duration:900, fill:'forwards'});
    top.animate([{transform:'none', opacity:1},{transform:'translate(-70%,-120%) rotate(-50deg)', opacity:0}], {duration:700, easing:'cubic-bezier(.3,0,.6,1)', fill:'forwards'});
    bot.animate([{transform:'none', opacity:1},{transform:'translateY(160%) rotate(20deg)', opacity:0}], {duration:800, delay:120, easing:'cubic-bezier(.4,0,.8,.6)', fill:'forwards'});
    mv(lh, {x:-lh.offsetWidth, y:Hh+30}, 800, 'cubic-bezier(.5,0,.8,.5)'); mv(rh, {x:W, y:Hh+30}, 800, 'cubic-bezier(.5,0,.8,.5)');
    var pr = document.createElement('div'); pr.className = 'cm-prize'; pr.innerHTML = '<div class="pic">'+(p.photo_url?'<img src="'+esc(p.photo_url)+'" alt="">':'')+'</div>'; R.appendChild(pr);
    pr.animate([{transform:'translate(-50%,-50%) scale(0) rotate(-200deg)'},{transform:'translate(-50%,-50%) scale(1.14) rotate(6deg)', offset:.72},{transform:'translate(-50%,-50%) scale(1) rotate(0)'}], {duration:[700,900,1200,1600][lv], easing:'cubic-bezier(.2,.8,.2,1)', fill:'forwards'});
    var cols = lv===3 ? ['#ffc83d','#ff9d2e','#fff3c4','#fff'] : lv===2 ? ['#c264ff','#ecd2ff','#fff','#ff7ad9'] : lv===1 ? ['#2fd0ff','#c9f3ff','#fff'] : ['#8fa0cf','#fff'], game = C;
    for(var k=0;k<[2,4,8,14][lv];k++) (function(k){ setTimeout(function(){ if(C!==game) return; boom(k?W*(.12+Math.random()*.76):cxm, k?Hh*(.1+Math.random()*.45):cym, [30,50,70,90][lv], cols, [6,8,10,12][lv]); if(lv||!k) snd('pop'); }, 200+k*330); })(k);
    setTimeout(function(){ snd('win', lv); }, 350);
    if(lv>=2){ var bn = document.createElement('div'); bn.className = 'cm-banner'; bn.textContent = lv===3 ? 'JACKPOT PRIZE!' : 'BIG PRIZE!'; R.appendChild(bn); bn.animate([{transform:'skewX(-6deg) scale(3)', opacity:0},{transform:'skewX(-6deg) scale(1)', opacity:1}], {duration:450, easing:'cubic-bezier(.2,1.5,.4,1)'}); }
    await wait(700);
    var info = document.createElement('div'); info.className = 'cm-info'; R.appendChild(info);
    info.innerHTML = '<div class="kd">'+esc((KIND[p.kind]||'Prize').toUpperCase())+'</div><div class="nm">'+esc(p.name||'Mystery prize')+'</div><div class="vl">'+money(p.value_cents)+'</div><div class="cm-acts"><button class="s" data-c="sell">Sell back<br>+'+money(p.buyback_cents)+'</button><button class="k" data-c="keep">Keep it<br>in My Cards</button>'+(S.me.is_beta?'':'<button class="h" data-c="ship">Ship it<br>to me</button>')+'</div>';
    info.animate([{opacity:0, transform:'translateY(16px)'},{opacity:1, transform:'none'}], {duration:300});
    var choice = await new Promise(function(res){ info.querySelectorAll('button').forEach(function(b){ b.onclick = function(){ info.querySelectorAll('button').forEach(function(x){ x.disabled = true; }); res(b.dataset.c); }; }); });
    var r = await rpc('rips_decide', {p_token:S.token, p_pull:p.id, p_choice:choice==='sell'?'sell':'keep'});
    if(r && r.ok){ S.me.credits_cents = r.credits_cents; var bv = document.getElementById('balv'); if(bv) bv.textContent = money(r.credits_cents); } else toast((r && r.error) || 'Could not save that. It is waiting in My Cards.');
    if(choice==='ship'){ await H.refresh(true); close(true); var sel = {}; sel[p.id] = 1; if(window.HRX) HRX.openCart(sel); return; }
    snd('click'); info.querySelector('.cm-acts').innerHTML = '<button class="k" id="cm_again">Play again · '+money(t.tier_cents)+'</button><button class="g" id="cm_done">Back to the pool</button>';
    var nm = info.querySelector('.nm'); nm.textContent = choice==='sell' ? 'Sold back for '+money(p.buyback_cents)+' in credits' : (p.name||'Prize')+' is in My Cards';
    el('cm_done').onclick = function(){ close(); };
    el('cm_again').onclick = async function(){ this.disabled = true; if(S.me.credits_cents<t.tier_cents){ toast('Not enough credits. Add funds first.'); close(); return; } var np = await buy(t); if(np) run(t, np); else close(); };
  }
  function close(quiet){ C = null; var a = el('crane'); if(a) a.classList.remove('on'); S.busy = false; P.sig = ''; if(!quiet) H.refresh(true); loadHome(); }
  window.HRPool = { home:home, P:P };
})();
