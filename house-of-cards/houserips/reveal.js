/* House Rips — reveal animations. The server has already decided the pull before any of
   this runs; these only reveal it. Everything animates transform/opacity (GPU) so it stays
   smooth on phones. Filler tiles are an even sample of the cards in the pack — never
   arranged to fake a near miss. */
(function(){
  'use strict';
  var TC = { floor:'#7f8db3', mid:'#3fc7ff', legendary:'#b46bff', grand:'#ffc83d' };
  var TL = { floor:'Floor', mid:'Mid Tier', legendary:'Legendary', grand:'GRAND' };
  var running = [], skipped = false;
  var reduce = false; try{ reduce = matchMedia('(prefers-reduced-motion: reduce)').matches; }catch(e){}
  function esc(s){ return String(s==null?'':s).replace(/[&<>"']/g, function(c){ return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]; }); }
  function wait(ms){ return new Promise(function(r){ setTimeout(r, skipped ? 0 : ms); }); }
  function anim(el, frames, opts){
    opts = Object.assign({ fill:'forwards', easing:'ease' }, opts);
    if(skipped || reduce) opts.duration = Math.min(opts.duration||0, 120);
    var a = el.animate(frames, opts); running.push(a);
    return a.finished.catch(function(){}).then(function(){ var i = running.indexOf(a); if(i>=0) running.splice(i,1); });
  }
  function skip(){ skipped = true; running.slice().forEach(function(a){ try{ a.finish(); }catch(e){} }); }
  function buzz(p){ try{ if(navigator.vibrate) navigator.vibrate(p); }catch(e){} }
  function preload(urls){
    var list = urls.filter(Boolean).filter(function(u, i, a){ return a.indexOf(u)===i; }).slice(0, 40);
    var all = Promise.all(list.map(function(u){ return new Promise(function(res){ var im = new Image(); im.onload = im.onerror = res; im.src = u; if(im.decode) im.decode().then(res, res); }); }));
    return Promise.race([all, new Promise(function(r){ setTimeout(r, 2500); })]);
  }
  function filler(game, n, pull){
    var cs = (game.cards||[]).filter(function(c){ return c.photo_url; }); if(!cs.length) cs = [pull];
    /* weighted so common tiers show more often than the grail, like the real pack */
    var W = { floor:6, mid:3, legendary:2, grand:1 }, bag = []; cs.forEach(function(c){ for(var k=0;k<(W[c.tier]||1);k++) bag.push(c); });
    var out = []; for(var i=0;i<n;i++) out.push(bag[Math.floor(Math.random()*bag.length)]); return out;
  }
  function tile(c){ return '<div class="t" style="--tc:'+TC[c.tier]+'"><img src="'+esc(c.photo_url)+'" alt="" draggable="false"></div>'; }

  /* ---- 1. Reel: a strip of cards slows down under the marker ---- */
  function reel(m, pull, game, fast){
    var N = 46, at = 40, W = 142, cs = filler(game, N, pull); cs[at] = pull;
    m.innerHTML = '<div class="reel"><div class="marker"></div><div class="strip">'+cs.map(tile).join('')+'</div></div><div class="hint">Rolling…</div>';
    var strip = m.querySelector('.strip'), jit = (Math.random()*2-1)*46, end = -(at*W + 66 + jit), mid = -(at*W + 66);
    var lastTick = 0, tick = setInterval(function(){ var x = new DOMMatrixReadOnly(getComputedStyle(strip).transform).m41, i = Math.floor(-x/W); if(i!==lastTick){ lastTick = i; buzz(4); } }, 60);
    return anim(strip, [{transform:'translate3d(-66px,0,0)'},{transform:'translate3d('+end+'px,0,0)'}], {duration: fast?2300:5400, easing:'cubic-bezier(.1,.78,.1,1)'})
      .then(function(){ clearInterval(tick); return anim(strip, [{transform:'translate3d('+end+'px,0,0)'},{transform:'translate3d('+mid+'px,0,0)'}], {duration:260, easing:'ease-out'}); })
      .then(function(){ var t = strip.children[at]; return anim(t, [{transform:'scale(1)'},{transform:'scale(1.09)'},{transform:'scale(1)'}], {duration:330}); });
  }

  /* ---- 2. Wheel ---- */
  function wheel(m, pull, game, fast){
    var SEG = 12, k = Math.floor(Math.random()*SEG), cs = filler(game, SEG, pull); cs[k] = pull;
    var stops = cs.map(function(c, i){ var col = TC[c.tier], a = i*30; return col+(i%2?'cc':'88')+' '+a+'deg '+(a+30)+'deg'; }).join(',');
    m.innerHTML = '<div class="wheelwrap"><div class="pin"></div><div class="wheel" style="background:conic-gradient('+stops+'),#141826"></div><div class="hub">HR</div></div><div class="hint">Spinning…</div>';
    var w = m.querySelector('.wheel'), r = w.getBoundingClientRect().width/2;
    w.innerHTML = cs.map(function(c, i){ return '<img src="'+esc(c.photo_url)+'" alt="" style="transform:rotate('+(i*30+15)+'deg) translateY('+(-r*0.9)+'px)">'; }).join('');
    var turns = fast?4:7, rot = 360*turns - (k+0.5)*30 - (Math.random()*2-1)*10;
    return anim(w, [{transform:'rotate(0deg)'},{transform:'rotate('+rot+'deg)'}], {duration: fast?2500:5600, easing:'cubic-bezier(.12,.72,.08,1)'}).then(function(){ buzz(18); return wait(250); });
  }

  /* ---- 3. Pick a card: nine face-down cards, the one you tap is your pull ---- */
  function pick(m, pull, game, fast){
    var cs = filler(game, 9, pull);
    m.innerHTML = '<div class="pickg">'+cs.map(function(c, i){ return '<div class="pk" data-i="'+i+'"><div class="bk">HR</div><div class="ft" style="--tc:'+TC[c.tier]+'"><img alt=""></div></div>'; }).join('')+'</div><div class="hint">Tap a card</div>';
    var els = [].slice.call(m.querySelectorAll('.pk'));
    els.forEach(function(e, i){ anim(e, [{transform:'translateY(40px) scale(.8)', opacity:0},{transform:'none', opacity:1}], {duration:260, delay:i*35, easing:'cubic-bezier(.2,.9,.3,1.3)', fill:'both'}); });
    return new Promise(function(res){
      var done = false;
      function choose(i){
        if(done) return; done = true; buzz(12); m.querySelector('.hint').textContent = '';
        var e = els[i]; e.querySelector('.ft').style.setProperty('--tc', TC[pull.tier]); e.querySelector('img').src = pull.photo_url;
        els.forEach(function(o, j){ if(j!==i){ o.querySelector('img').src = cs[j].photo_url; } });
        anim(e, [{transform:'rotateY(0) scale(1)'},{transform:'rotateY(90deg) scale(1.12)'},{transform:'rotateY(180deg) scale(1.08)'}], {duration:520, easing:'ease-in-out'})
          .then(function(){ els.forEach(function(o, j){ if(j!==i) anim(o, [{transform:'rotateY(0)', opacity:1},{transform:'rotateY(180deg)', opacity:.35}], {duration:380, delay:j*25}); }); return wait(fast?450:800); })
          .then(res);
      }
      els.forEach(function(e, i){ e.addEventListener('pointerdown', function(){ choose(i); }); });
      Reveal._auto = function(){ choose(Math.floor(Math.random()*9)); };
      if(fast) setTimeout(function(){ choose(Math.floor(Math.random()*9)); }, 1500);
    });
  }

  /* ---- 4. Vault ---- */
  function vault(m, pull, game, fast){
    m.innerHTML = '<div style="perspective:900px"><div class="vault" style="--tc:'+TC[pull.tier]+'"><div class="body"></div><div class="glow"></div><div class="door"><div class="dial"></div></div></div></div><div class="hint">Cracking the vault…</div>';
    var v = m.querySelector('.vault'), d = m.querySelector('.dial'), door = m.querySelector('.door'), glow = m.querySelector('.glow'), f = fast ? .5 : 1;
    return anim(d, [{transform:'rotate(0)'},{transform:'rotate(250deg)', offset:.35},{transform:'rotate(-110deg)', offset:.7},{transform:'rotate(400deg)'}], {duration:2600*f, easing:'ease-in-out'})
      .then(function(){ buzz([20,40,20]); return anim(v, [{transform:'translateX(0)'},{transform:'translateX(-9px) rotate(-1deg)'},{transform:'translateX(9px) rotate(1deg)'},{transform:'translateX(-6px)'},{transform:'translateX(6px)'},{transform:'translateX(0)'}], {duration:520*f}); })
      .then(function(){ anim(glow, [{opacity:0},{opacity:1}], {duration:700*f}); return anim(door, [{transform:'rotateY(0)'},{transform:'rotateY(-112deg)'}], {duration:900*f, easing:'cubic-bezier(.5,0,.2,1)'}); })
      .then(function(){ return wait(200); });
  }

  /* ---- confetti ---- */
  var fxRaf = 0;
  function confetti(tier){
    var n = {grand:170, legendary:90, mid:28}[tier]||0; if(!n || reduce) return;
    var cv = document.getElementById('fx'), dpr = Math.min(2, window.devicePixelRatio||1), W = cv.clientWidth, H = cv.clientHeight;
    cv.width = W*dpr; cv.height = H*dpr; var ctx = cv.getContext('2d'); ctx.setTransform(dpr,0,0,dpr,0,0);
    var cols = tier==='grand' ? ['#ffc83d','#ff9d2e','#fff3c4','#ffffff'] : tier==='legendary' ? ['#b46bff','#e0c4ff','#ffffff'] : ['#3fc7ff','#ffffff'];
    var ps = []; for(var i=0;i<n;i++){ var a = Math.random()*Math.PI*2, s = 4+Math.random()*(tier==='grand'?13:9); ps.push({x:W/2, y:H*0.42, vx:Math.cos(a)*s, vy:Math.sin(a)*s-4, r:3+Math.random()*5, c:cols[i%cols.length], rot:Math.random()*6, vr:(Math.random()-.5)*.4, life:1}); }
    cancelAnimationFrame(fxRaf); var last = performance.now();
    (function frame(now){
      var dt = Math.min(2.5, (now-last)/16.7); last = now; ctx.clearRect(0,0,W,H); var alive = 0;
      for(var i=0;i<ps.length;i++){ var p = ps[i]; if(p.life<=0) continue; alive++; p.vy += .32*dt; p.vx *= .985; p.x += p.vx*dt; p.y += p.vy*dt; p.rot += p.vr*dt; p.life -= .0075*dt;
        ctx.save(); ctx.globalAlpha = Math.max(0, Math.min(1, p.life*1.6)); ctx.translate(p.x,p.y); ctx.rotate(p.rot); ctx.fillStyle = p.c; ctx.fillRect(-p.r,-p.r*.5,p.r*2,p.r); ctx.restore(); }
      if(alive) fxRaf = requestAnimationFrame(frame); else ctx.clearRect(0,0,W,H);
    })(last);
  }
  function clearFx(){ cancelAnimationFrame(fxRaf); var cv = document.getElementById('fx'); try{ cv.getContext('2d').clearRect(0,0,cv.width,cv.height); }catch(e){} }

  /* ---- the result card ---- */
  function showResult(pull, money){
    var r = document.getElementById('result'), big = pull.tier==='grand' || pull.tier==='legendary';
    r.style.setProperty('--tc', TC[pull.tier]);
    r.innerHTML = '<div class="tl">'+TL[pull.tier]+'</div><div class="card"><img src="'+esc(pull.photo_url)+'" alt=""></div><div class="nm">'+esc(pull.name||'')+'</div><div class="vl">'+money(pull.value_cents)+'</div><div class="acts"></div>';
    r.classList.add('on'); document.getElementById('mech').style.visibility = 'hidden';
    skipped = false; buzz(big ? [30,50,30,50,80] : 15); confetti(pull.tier);
    anim(r.querySelector('.card'), [{transform:'scale(.25) rotateY(-180deg)', opacity:0},{transform:'scale(1.08) rotateY(8deg)', opacity:1, offset:.7},{transform:'scale(1) rotateY(0)', opacity:1}], {duration: big?900:520, easing:'cubic-bezier(.2,.9,.25,1.15)'});
    return r.querySelector('.acts');
  }
  function reset(){ skipped = false; running.slice().forEach(function(a){ try{ a.cancel(); }catch(e){} }); running = []; clearFx(); var r = document.getElementById('result'); r.classList.remove('on'); r.innerHTML = ''; var m = document.getElementById('mech'); m.style.visibility = ''; m.innerHTML = ''; }
  function charge(){ reset(); document.getElementById('mech').innerHTML = '<div class="charge"></div><div class="hint">Opening…</div>'; }

  var MECH = { reel:reel, wheel:wheel, pick:pick, vault:vault };
  window.Reveal = {
    TC:TC, TL:TL, NAMES:{ reel:'Reel', wheel:'Wheel', pick:'Pick a Card', vault:'Vault' },
    preload:preload, charge:charge, reset:reset, skip:skip, showResult:showResult, confetti:confetti,
    play:function(kind, pull, game, fast){ reset(); var m = document.getElementById('mech'); return (MECH[kind]||reel)(m, pull, game, !!fast); }
  };
})();
