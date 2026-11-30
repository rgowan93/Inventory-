/* House Rips — reveal animations. The server has already decided the pull before any of
   this runs; these only reveal it. Everything animates transform/opacity (GPU) so it stays
   smooth on phones. Filler tiles are a random sample of the cards in the pack — never
   arranged to fake a near miss. */
(function(){
  'use strict';
  var TC = { floor:'#8fa0cf', mid:'#2fd0ff', legendary:'#c264ff', grand:'#ffc83d' };
  var TL = { floor:'Floor', mid:'Mid Tier', legendary:'Legendary', grand:'GRAND' };
  var LOGO = '../logo.png';
  /* Tier gems (our own drawings): grey shard = floor, blue diamond = mid, purple hex-cut = legendary, gold star-cut = grand. */
  var GEMS = {
    floor: '<path d="M12 3 21 20H3Z" fill="#8fa0cf"/><path d="M12 3 12 20 3 20Z" fill="#c5cfee"/><path d="M12 3 16.5 20H12Z" fill="#a9b6e0"/><path d="M12 3 21 20H3Z" fill="none" stroke="#e9eeff" stroke-width=".8" stroke-linejoin="round"/>',
    mid: '<path d="M12 2 21 10 12 22 3 10Z" fill="#2fd0ff"/><path d="M12 2 16 10 12 22 8 10Z" fill="#9aeaff"/><path d="M3 10H21L12 22Z" fill="#12a6dc" opacity=".55"/><path d="M12 2 8 10H16Z" fill="#e6fbff"/><path d="M12 2 21 10 12 22 3 10Z" fill="none" stroke="#e6fbff" stroke-width=".8" stroke-linejoin="round"/>',
    legendary: '<path d="M12 2 20.5 7V17L12 22 3.5 17V7Z" fill="#c264ff"/><path d="M12 2 20.5 7 12 12 3.5 7Z" fill="#e7c2ff"/><path d="M12 12 20.5 7V17L12 22Z" fill="#8f2fe0"/><path d="M12 7.5 16 10v4.5L12 17 8 14.5V10Z" fill="#f4e3ff" opacity=".85"/><path d="M12 2 20.5 7V17L12 22 3.5 17V7Z" fill="none" stroke="#f4e3ff" stroke-width=".8" stroke-linejoin="round"/>',
    grand: '<path d="M12 1.5 15.2 5 20 4.6 19.6 9.4 22.5 12 19.6 14.6 20 19.4 15.2 19 12 22.5 8.8 19 4 19.4 4.4 14.6 1.5 12 4.4 9.4 4 4.6 8.8 5Z" fill="#ff9d2e"/><path d="M12 4.5 17 8v8l-5 3.5L7 16V8Z" fill="#ffc83d"/><path d="M12 4.5 17 8 12 12 7 8Z" fill="#fff0b8"/><path d="M12 12 17 8v8l-5 3.5Z" fill="#f08a12"/><path d="M12 8.2 14.4 12 12 15.8 9.6 12Z" fill="#fff8dd"/>'
  };
  function gem(tier, size){ return '<svg class="gem" data-tier="'+tier+'" viewBox="0 0 24 24" width="'+(size||16)+'" height="'+(size||16)+'" aria-label="'+tier+' tier" style="filter:drop-shadow(0 0 '+Math.max(2, (size||16)/5)+'px '+({floor:'#8fa0cf', mid:'#2fd0ff', legendary:'#c264ff', grand:'#ffc83d'})[tier]+')">'+(GEMS[tier]||GEMS.floor)+'</svg>'; }
  var running = [], timers = [], skipped = false, aborted = false, userRes = null;
  var reduce = false; try{ reduce = matchMedia('(prefers-reduced-motion: reduce)').matches; }catch(e){}
  function esc(s){ return String(s==null?'':s).replace(/[&<>"']/g, function(c){ return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]; }); }
  function wait(ms){ return new Promise(function(r){ var t = setTimeout(r, (skipped||aborted) ? 0 : ms); timers.push(t); }); }
  function later(fn, ms){ var t = setTimeout(fn, ms); timers.push(t); return t; }
  function anim(el, frames, opts){
    opts = Object.assign({ fill:'forwards', easing:'ease' }, opts);
    if(skipped || aborted || reduce){ opts.duration = Math.min(opts.duration||0, 120); opts.delay = 0; }
    var a = el.animate(frames, opts); running.push(a);
    return a.finished.catch(function(){}).then(function(){ var i = running.indexOf(a); if(i>=0) running.splice(i,1); });
  }
  function finishAll(){ running.slice().forEach(function(a){ try{ a.finish(); }catch(e){} }); }
  function skip(){ skipped = true; finishAll(); }                       // tap the stage: fast-forward the current spin
  function abort(){ aborted = true; skipped = true; finishAll(); if(userRes){ var r = userRes; userRes = null; r('abort'); } }   // "Reveal all"
  function user(setup){ if(aborted) return Promise.resolve('abort'); return new Promise(function(res){ userRes = res; setup(function(v){ if(userRes===res) userRes = null; res(v); }); }); }
  function buzz(p){ try{ if(navigator.vibrate) navigator.vibrate(p); }catch(e){} }
  function rnd(a, b){ return a + Math.floor(Math.random()*(b-a+1)); }
  function pref(k, v){ try{ if(v===undefined) return localStorage.getItem(k); localStorage.setItem(k, v); }catch(e){} return null; }
  function preload(urls){
    var list = urls.concat([LOGO]).filter(Boolean).filter(function(u, i, a){ return a.indexOf(u)===i; }).slice(0, 40);
    var all = Promise.all(list.map(function(u){ return new Promise(function(res){ var im = new Image(); im.onload = im.onerror = res; im.src = u; if(im.decode) im.decode().then(res, res); }); }));
    return Promise.race([all, new Promise(function(r){ setTimeout(r, 2500); })]);
  }
  function filler(game, n, pull){
    var cs = (game.cards||[]).filter(function(c){ return c.photo_url; }); if(!cs.length) cs = [pull];
    var W = { floor:6, mid:3, legendary:2, grand:1 }, bag = []; cs.forEach(function(c){ for(var k=0;k<(W[c.tier]||1);k++) bag.push(c); });
    var out = []; for(var i=0;i<n;i++) out.push(bag[Math.floor(Math.random()*bag.length)]); return out;
  }
  function tile(c){ return '<div class="t" style="--tc:'+TC[c.tier]+'"><img src="'+esc(c.photo_url)+'" alt="" draggable="false"></div>'; }
  function hint(m, t){ var h = m.querySelector('.hint'); if(h) h.textContent = t; }

  /* ---- sound: all synthesized, nothing to download ---- */
  var AC = null, master = null, nbuf = null, muted = pref('hr_mute')==='1', lastSnd = {};
  function ac(){ if(muted) return null; try{ if(!AC){ AC = new (window.AudioContext||window.webkitAudioContext)(); master = AC.createGain(); master.gain.value = .6; master.connect(AC.destination);
      nbuf = AC.createBuffer(1, AC.sampleRate, AC.sampleRate); var d = nbuf.getChannelData(0); for(var i=0;i<d.length;i++) d[i] = Math.random()*2-1; }
    if(AC.state==='suspended') AC.resume(); return AC; }catch(e){ return null; } }
  function tone(f, dur, type, vol, at, slide){ var c = ac(); if(!c) return; var t = c.currentTime+(at||0), o = c.createOscillator(), g = c.createGain(); o.type = type||'sine'; o.frequency.setValueAtTime(f, t); if(slide) o.frequency.exponentialRampToValueAtTime(Math.max(20, slide), t+dur);
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(vol, t+.006); g.gain.exponentialRampToValueAtTime(.0008, t+dur); o.connect(g); g.connect(master); o.start(t); o.stop(t+dur+.03); }
  function noise(dur, vol, at, ftype, f0, f1, q){ var c = ac(); if(!c) return; var t = c.currentTime+(at||0), s = c.createBufferSource(), fl = c.createBiquadFilter(), g = c.createGain(); s.buffer = nbuf; s.loop = true;
    fl.type = ftype||'lowpass'; fl.frequency.setValueAtTime(f0||1000, t); if(f1) fl.frequency.exponentialRampToValueAtTime(Math.max(30, f1), t+dur); fl.Q.value = q||1;
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(vol, t+.004); g.gain.exponentialRampToValueAtTime(.0008, t+dur); s.connect(fl); fl.connect(g); g.connect(master); s.start(t, Math.random()*.5); s.stop(t+dur+.03); }
  function gate(k, ms){ var n = performance.now(); if(n-(lastSnd[k]||0) < ms) return false; lastSnd[k] = n; return true; }
  var Snd = {
    click: function(){ tone(720, .05, 'square', .07); },
    chest: function(){ tone(190, .14, 'sine', .5, 0, 85); noise(.09, .35, 0, 'lowpass', 700, 200); tone(310, .2, 'sawtooth', .05, .03, 430); [1568, 2093, 2637, 3136].forEach(function(f, i){ tone(f, .22, 'sine', .11, .12+i*.055); }); },   // lid thunk, hinge creak, sparkle
    slab: function(){ tone(2400, .4, 'sine', .16); tone(3600, .32, 'sine', .08, .01); tone(4800, .2, 'sine', .04, .02); noise(.16, .1, 0, 'bandpass', 3200, 900, 1.5); },                                  // glass case "tink"
    pick: function(){ tone(520, .07, 'triangle', .16); tone(780, .12, 'triangle', .12, .05); },
    wheelTick: function(){ if(!gate('wt', 26)) return; tone(1900, .028, 'square', .13); noise(.02, .22, 0, 'highpass', 3500); tone(260, .03, 'triangle', .1); },   // the pin snapping over a peg
    reelTick: function(){ if(!gate('rt', 26)) return; tone(980, .03, 'triangle', .16); noise(.018, .12, 0, 'bandpass', 2600, 0, 3); },
    riffle: function(ms){ var n = Math.round((ms||600)/34); for(var i=0;i<n;i++) noise(.03, .16+Math.random()*.12, i*.034, 'bandpass', 2200+Math.random()*2200, 0, 2); },
    whoosh: function(){ noise(.34, .3, 0, 'bandpass', 380, 2600, 1.2); },
    land: function(){ tone(520, .16, 'triangle', .28); tone(780, .26, 'sine', .22, .07); },
    tell: function(){ tone(660, .14, 'sine', .2); tone(990, .24, 'sine', .16, .1); tone(1320, .3, 'sine', .1, .2); },
    smash: function(p){ tone(120-50*p, .26, 'sine', .85, 0, 42); noise(.16, .55+.35*p, 0, 'lowpass', 900+2200*p, 180); tone(310+Math.random()*120, .09, 'square', .09+.05*p); noise(.07, .25*p, .02, 'highpass', 3200); },   // fist on steel; cracks louder as it gives
    crack: function(p){ noise(.05, .5+.3*p, 0, 'highpass', 2600+1500*p); tone(900+700*Math.random(), .04, 'square', .1+.06*p, 0, 320); tone(170-40*p, .12, 'sine', .45, 0, 70); if(p>.5) noise(.09, .3*p, .04, 'bandpass', 1800, 900, 3); },   // eggshell: a dry snap with a soft thump
    hatch: function(){ noise(.35, .9, 0, 'highpass', 1800); noise(.5, .6, .02, 'lowpass', 2400, 300); tone(140, .35, 'sine', .7, 0, 50); [660,880,1100,1320,1760].forEach(function(f, i){ tone(f, .16, 'triangle', .12, .08+i*.055); }); },
    burst: function(){ noise(1.1, 1, 0, 'lowpass', 7000, 140); tone(75, .9, 'sine', 1, 0, 28); noise(.5, .5, .05, 'highpass', 2500); for(var i=0;i<9;i++) tone(1400+Math.random()*2600, .12, 'triangle', .07, .12+i*.06); },
    pop: function(){ if(!gate('pop', 90)) return; noise(.32, .32, 0, 'bandpass', 1500, 260, .8); tone(180, .2, 'sine', .25, 0, 60); for(var i=0;i<4;i++) noise(.03, .1, .16+i*.05+Math.random()*.03, 'highpass', 4500); },
    win: function(L){ var n = [[523],[523,784],[523,659,784,1047],[523,659,784,1047,1319,1568]][L]; n.forEach(function(f, i){ tone(f, L>=2?.42:.26, 'triangle', .26, i*(L===3?.11:.09)); tone(f*2, .3, 'sine', .08, i*(L===3?.11:.09)); });
      if(L===3){ [523,659,784,1047].forEach(function(f){ tone(f, 1.6, 'sawtooth', .07, .72); tone(f, 1.6, 'sine', .16, .72); }); } }
  };
  function setMute(m){ muted = m; pref('hr_mute', m?'1':'0'); var b = document.getElementById('st_mute'); if(b) b.textContent = m ? 'Sound off' : 'Sound on'; if(m && AC){ try{ AC.suspend(); }catch(e){} } }
  (function(){ var hud = document.querySelector('#stage .hud'); if(!hud) return; var b = document.createElement('button'); b.id = 'st_mute'; b.textContent = muted ? 'Sound off' : 'Sound on'; hud.insertBefore(b, document.getElementById('st_skip')); b.onclick = function(){ setMute(!muted); if(!muted) Snd.click(); }; })();

  /* shared "how many shuffles + press to start" controls for the reel and the wheel */
  function startControls(m, label){
    var sv = parseInt(pref('hr_shuffles2'), 10), n = isFinite(sv) ? Math.min(5, Math.max(0, sv)) : 0;
    var c = document.createElement('div'); c.className = 'ctl';
    c.innerHTML = '<div class="ctl-l">Shuffles</div><div class="ctl-n">'+[0,1,2,3,4,5].map(function(k){ return '<button data-n="'+k+'" class="'+(k===n?'on':'')+'">'+k+'</button>'; }).join('')+'</div><button class="go">'+label+'</button>';
    m.appendChild(c);
    c.querySelectorAll('[data-n]').forEach(function(b){ b.onclick = function(){ n = Number(b.dataset.n); pref('hr_shuffles2', String(n)); Snd.click(); c.querySelectorAll('[data-n]').forEach(function(x){ x.classList.toggle('on', x===b); }); }; });
    anim(c.querySelector('.go'), [{transform:'scale(1)'},{transform:'scale(1.05)'},{transform:'scale(1)'}], {duration:1100, iterations:Infinity, fill:'none'});
    return user(function(done){ c.querySelector('.go').onclick = function(){ buzz(15); Snd.click(); done(n); }; }).then(function(v){ c.remove(); return v==='abort' ? 0 : v; });
  }
  function shuffled(n){ var a = []; for(var i=0;i<n;i++) a.push(i); do { for(var j=n-1;j>0;j--){ var k = Math.floor(Math.random()*(j+1)), t = a[j]; a[j] = a[k]; a[k] = t; } } while(n>2 && a.every(function(v, i){ return v===i; })); return a; }

  /* ---- 1. Reel: a shuffle really moves the cards to new places ---- */
  function reel(m, pull, game, fast){
    var W = 142, IDLE = 9, MID = 4;
    m.innerHTML = '<div class="reel"><div class="marker"></div><div class="strip" style="transform:translate3d('+(-(MID*W+66))+'px,0,0)">'+filler(game, IDLE, pull).map(tile).join('')+'</div></div><div class="hint">'+(fast?'Rolling…':'Pick your shuffles, then roll')+'</div>';
    var strip = m.querySelector('.strip'), tiles = [].slice.call(strip.children), slot = tiles.map(function(_, i){ return i; });
    function shuffle(){
      var perm = shuffled(IDLE); Snd.riffle(640); buzz([8,30,8,30,8]);
      return Promise.all(tiles.map(function(t, i){ var from = (slot[i]-i)*W, ns = perm[slot[i]], to = (ns-i)*W, lift = (i%2?-1:1)*(70+Math.random()*60); slot[i] = ns; t.style.zIndex = String(10+Math.floor(Math.random()*9));
        return anim(t, [{transform:'translate3d('+from+'px,0,0) rotate(0)'},{transform:'translate3d('+((from+to)/2)+'px,'+lift+'px,0) rotate('+(lift>0?9:-9)+'deg) scale(1.06)', offset:.5},{transform:'translate3d('+to+'px,0,0) rotate(0)'}], {duration:640, easing:'cubic-bezier(.45,0,.3,1)'}); }));
    }
    return (fast ? Promise.resolve(0) : startControls(m, 'ROLL')).then(function(S){
      var chain = Promise.resolve();
      for(var s=1;s<=S;s++) (function(s){ chain = chain.then(function(){ hint(m, 'Shuffle '+s+' of '+S); return shuffle(); }).then(function(){ return wait(380); }); })(s);
      return chain.then(function(){
        var at = IDLE + 42, more = filler(game, at+6-IDLE, pull); more[at-IDLE] = pull;
        strip.insertAdjacentHTML('beforeend', more.map(tile).join(''));
        var pos = -(MID*W+66), last = MID, jit = (Math.random()*2-1)*46, run = true;
        (function watch(){ if(!run) return; var x = new DOMMatrixReadOnly(getComputedStyle(strip).transform).m41, i = Math.round((-x-66)/W); if(i!==last){ last = i; Snd.reelTick(); buzz(4); } requestAnimationFrame(watch); })();
        function to(x, ms, ease){ var from = pos; pos = x; return anim(strip, [{transform:'translate3d('+from+'px,0,0)'},{transform:'translate3d('+x+'px,0,0)'}], {duration:ms, easing:ease}); }
        hint(m, 'Rolling…');
        return to(-(at*W + 66 + jit), fast?3300:7600, 'cubic-bezier(.08,.72,.08,1)')
          .then(function(){ return to(-(at*W + 66), 300, 'ease-out'); })
          .then(function(){ run = false; Snd.land(); var t = strip.children[at]; t.classList.add('hit'); return anim(t, [{transform:'scale(1)'},{transform:'scale(1.12)'},{transform:'scale(1.04)'}], {duration:420}); })
          .then(function(){ return wait(250); });
      });
    });
  }

  /* ---- 2. Wheel: a shuffle pulls every card to the middle and deals them back out ---- */
  function pt(a, r){ var x = a*Math.PI/180; return (100 + r*Math.sin(x)).toFixed(2)+','+(100 - r*Math.cos(x)).toFixed(2); }
  function wedges(cs){ return cs.map(function(c, i){ var a0 = i*30, a1 = a0+30, col = TC[c.tier];
      return '<path d="M100,100 L'+pt(a0,92)+' A92,92 0 0 1 '+pt(a1,92)+' Z" fill="'+col+'" fill-opacity="'+(i%2?'.30':'.16')+'" stroke="#0b0d14" stroke-width="1.2"/><path d="M'+pt(a0+1,89)+' A89,89 0 0 1 '+pt(a1-1,89)+'" stroke="'+col+'" stroke-width="5" fill="none" stroke-linecap="round"/>'; }).join(''); }
  function cardsSvg(cs){ return cs.map(function(c, i){ return '<g class="cg" style="transform:rotate('+(i*30+15)+'deg)"><rect x="88.5" y="17.5" width="23" height="32" rx="2.5" fill="#0b0d14" stroke="'+TC[c.tier]+'" stroke-width="1.6"/><image href="'+esc(c.photo_url)+'" x="89.5" y="18.5" width="21" height="30" preserveAspectRatio="xMidYMid slice"/></g>'; }).join(''); }
  function wheel(m, pull, game, fast){
    var SEG = 12, bulbs = ''; for(var b=0;b<24;b++){ var bp = pt(b*15,97.5).split(','); bulbs += '<circle cx="'+bp[0]+'" cy="'+bp[1]+'" r="1.7" class="bulb b'+(b%2)+'"/>'; }
    var k = Math.floor(Math.random()*SEG), cur = filler(game, SEG, pull);
    m.innerHTML = '<div class="wheelwrap"><div class="pin"></div><svg class="wheel" viewBox="0 0 200 200"><circle cx="100" cy="100" r="92" fill="#141826"/><g class="wg">'+wedges(cur)+'</g><g class="cgs">'+cardsSvg(cur)+'</g></svg>'+
      '<svg class="rim" viewBox="0 0 200 200"><circle cx="100" cy="100" r="96.5" fill="none" stroke="#2a3152" stroke-width="7"/><circle cx="100" cy="100" r="96.5" fill="none" stroke="#ffc83d" stroke-width="1" opacity=".6"/>'+bulbs+'</svg>'+
      '<div class="hub"><img src="'+LOGO+'" alt=""></div></div><div class="hint">'+(fast?'Spinning…':'Pick your shuffles, then spin')+'</div>';
    var w = m.querySelector('.wheel'), wg = m.querySelector('.wg'), cgs = m.querySelector('.cgs'), pin = m.querySelector('.pin'), rot = 0;
    function arrange(final){ cur = filler(game, SEG, pull); if(final) cur[k] = pull; }
    function shuffle(final){
      var gs = [].slice.call(cgs.children); Snd.riffle(520); buzz([8,30,8,30,8]);
      anim(wg, [{opacity:1},{opacity:.12}], {duration:380});
      return Promise.all(gs.map(function(g, i){ var a = i*30+15; return anim(g, [{transform:'rotate('+a+'deg) translateY(0px) scale(1)'},{transform:'rotate('+(a+150+Math.random()*120)+'deg) translateY(46px) scale(.62)'}], {duration:520, delay:i*18, easing:'cubic-bezier(.5,0,.3,1)'}); }))
        .then(function(){ return wait(160); })
        .then(function(){ arrange(final); wg.innerHTML = wedges(cur); cgs.innerHTML = cardsSvg(cur); Snd.riffle(560); anim(wg, [{opacity:.12},{opacity:1}], {duration:520});
          return Promise.all([].slice.call(cgs.children).map(function(g, i){ var a = i*30+15; return anim(g, [{transform:'rotate('+(a-200)+'deg) translateY(46px) scale(.62)'},{transform:'rotate('+a+'deg) translateY(0px) scale(1)'}], {duration:560, delay:i*26, easing:'cubic-bezier(.2,.8,.25,1.1)', fill:'both'}); })); });
    }
    return (fast ? Promise.resolve(0) : startControls(m, 'SPIN')).then(function(S){
      var chain = Promise.resolve();
      if(!S){ arrange(true); wg.innerHTML = wedges(cur); cgs.innerHTML = cardsSvg(cur); }
      for(var s=1;s<=S;s++) (function(s){ chain = chain.then(function(){ hint(m, 'Shuffle '+s+' of '+S); return shuffle(s===S); }).then(function(){ return wait(380); }); })(s);
      return chain.then(function(){
        hint(m, 'Spinning…'); m.querySelector('.wheelwrap').classList.add('live');
        var target = 360*(fast?4:8) - (k+0.5)*30 - (Math.random()*2-1)*10, last = -1, run = true;
        /* one click each time the middle of a slice passes the pointer */
        (function watch(){ if(!run) return; var mt = new DOMMatrixReadOnly(getComputedStyle(w).transform), ang = (Math.atan2(mt.b, mt.a)*180/Math.PI + 360) % 360, i = Math.floor((((360-ang) % 360)+15)/30) % 12;
          if(i!==last){ last = i; Snd.wheelTick(); buzz(3); pin.animate([{transform:'rotate(0)'},{transform:'rotate(-16deg)'},{transform:'rotate(0)'}], {duration:90}); } requestAnimationFrame(watch); })();
        var from = rot; rot = target;
        return anim(w, [{transform:'rotate('+from+'deg)'},{transform:'rotate('+target+'deg)'}], {duration:fast?3800:8600, easing:'cubic-bezier(.1,.7,.06,1)'}).then(function(){ run = false; });
      }).then(function(){ buzz(22); Snd.land(); m.querySelector('.wheelwrap').classList.remove('live'); return anim(pin, [{transform:'scale(1)'},{transform:'scale(1.5)'},{transform:'scale(1)'}], {duration:420}); })
        .then(function(){ return wait(280); });
    });
  }

  /* ---- 3. Pick a card ---- */
  var FLIPS = ['fast','slow','tease','spin','wobble'];
  function flip(e, style){
    var s = 'scale(1.16) ';
    if(style==='fast') return anim(e, [{transform:s+'rotateY(0)'},{transform:s+'rotateY(180deg)'}], {duration:280, easing:'ease-in-out'});
    if(style==='slow') return anim(e, [{transform:s+'rotateY(0)'},{transform:s+'rotateY(180deg)'}], {duration:1700, easing:'cubic-bezier(.6,0,.35,1)'});
    if(style==='tease') return anim(e, [{transform:s+'rotateY(0)'},{transform:s+'rotateY(78deg)', offset:.28},{transform:s+'rotateY(78deg)', offset:.42},{transform:s+'rotateY(12deg)', offset:.6},{transform:s+'rotateY(12deg)', offset:.74},{transform:s+'rotateY(180deg)'}], {duration:2500, easing:'ease-in-out'});
    if(style==='spin') return anim(e, [{transform:s+'rotateY(0)'},{transform:'scale(1.3) rotateY(900deg)'}], {duration:1500, easing:'cubic-bezier(.2,.7,.2,1)'});
    return anim(e, [{transform:s+'rotate(0)'},{transform:s+'rotate(-7deg)'},{transform:s+'rotate(7deg)'},{transform:s+'rotate(-5deg)'},{transform:s+'rotate(5deg)'},{transform:s+'rotate(0)'}], {duration:700})
      .then(function(){ return anim(e, [{transform:s+'rotateY(0)'},{transform:s+'rotateY(180deg)'}], {duration:430, easing:'ease-in-out'}); });
  }
  function pick(m, pull, game, fast){
    var cs = filler(game, 9, pull);
    m.innerHTML = '<div class="pickg">'+cs.map(function(c, i){ return '<div class="pk" data-i="'+i+'"><div class="bk"><span><img src="'+LOGO+'" alt=""></span></div><div class="ft" style="--tc:'+TC[c.tier]+'"><img alt=""></div></div>'; }).join('')+'</div><div class="hint">Tap a card</div>';
    var els = [].slice.call(m.querySelectorAll('.pk'));
    els.forEach(function(e, i){ (i===0 && Snd.riffle(500)), anim(e, [{transform:'translateY(60px) scale(.6) rotate('+rnd(-25,25)+'deg)', opacity:0},{transform:'none', opacity:1}], {duration:420, delay:i*55, easing:'cubic-bezier(.2,.9,.3,1.25)', fill:'both'})
      .then(function(){ if(!e.dataset.done) e.classList.add('idle'); }); e.style.animationDelay = (i*0.13)+'s'; });
    return user(function(done){
      els.forEach(function(e, i){ e.addEventListener('pointerdown', function(){ done(i); }); });
      if(fast) later(function(){ done(rnd(0,8)); }, 1800);
    }).then(function(i){
      if(i==='abort') return;
      buzz(14); hint(m, ''); Snd.tell();
      var e = els[i], col = TC[pull.tier];
      els.forEach(function(o, j){ o.dataset.done = '1'; o.classList.remove('idle'); if(j!==i){ o.querySelector('img:last-of-type'); o.querySelector('.ft img').src = cs[j].photo_url; anim(o, [{opacity:1, transform:'scale(1)'},{opacity:.3, transform:'scale(.92)'}], {duration:300}); } });
      e.querySelector('.ft').style.setProperty('--tc', col); e.querySelector('.ft img').src = pull.photo_url; e.style.setProperty('--tc', col); e.style.zIndex = 5;
      e.classList.add('tell');                                            // the back lights up in the tier colour first
      return anim(e, [{transform:'scale(1)'},{transform:'scale(1.16)'}], {duration:380, easing:'cubic-bezier(.2,.9,.3,1.3)'})
        .then(function(){ buzz([10,60,10]); return wait(fast?450:900); })
        .then(function(){ Snd.whoosh(); return flip(e, fast ? 'fast' : FLIPS[rnd(0, FLIPS.length-1)]); })
        .then(function(){ Snd.land(); })
        .then(function(){ els.forEach(function(o, j){ if(j!==i) anim(o, [{transform:'scale(.92) rotateY(0)', opacity:.3},{transform:'scale(.92) rotateY(180deg)', opacity:.45}], {duration:420, delay:j*30}); }); return wait(fast?500:950); });
    });
  }

  /* ---- 4. Vault: the customer has to break it open ---- */
  var PRESS = { floor:[1,5], mid:[4,10], legendary:[9,15], grand:[12,18] };
  var CRACKS = ['M100 100 L84 70 L92 52 L78 30','M100 100 L128 84 L140 92 L168 70','M100 100 L112 130 L104 150 L122 176','M100 100 L70 112 L58 104 L30 124','M92 52 L108 40 L104 22','M140 92 L150 112 L172 118','M104 150 L84 160 L76 180','M58 104 L48 84 L26 80','M84 70 L62 62 L50 40','M128 84 L134 60 L156 44','M112 130 L138 140 L150 164','M70 112 L62 138 L40 150'];
  function vault(m, pull){
    var need = rnd(PRESS[pull.tier][0], PRESS[pull.tier][1]), n = 0, col = TC[pull.tier];
    m.innerHTML = '<div class="vaultwrap"><div class="vault" style="--tc:'+col+'"><div class="body"></div><div class="glow"></div><div class="door"><div class="dial"><img src="'+LOGO+'" alt=""></div>'+
      '<svg class="cracks" viewBox="0 0 200 200">'+CRACKS.map(function(d){ return '<path d="'+d+'" pathLength="1"/>'; }).join('')+'</svg></div></div></div><div class="hint">Tap the vault to break it open</div>';
    var v = m.querySelector('.vault'), door = m.querySelector('.door'), glow = m.querySelector('.glow'), dial = m.querySelector('.dial'), paths = [].slice.call(m.querySelectorAll('.cracks path'));
    return user(function(done){
      v.addEventListener('pointerdown', function(ev){
        if(n>=need) return; n++; var p = n/need, power = 4 + p*12;
        buzz(10 + Math.round(p*30)); Snd.smash(p);
        var show = Math.ceil(p*paths.length); paths.forEach(function(x, i){ if(i<show) x.classList.add('on'); });
        glow.style.opacity = String(Math.min(.9, p*.9)); door.style.setProperty('--leak', String(p));
        anim(v, [{transform:'translate(0,0) rotate(0)'},{transform:'translate('+(-power)+'px,'+(power/3)+'px) rotate('+(-power/6)+'deg)'},{transform:'translate('+power+'px,'+(-power/3)+'px) rotate('+(power/6)+'deg)'},{transform:'translate('+(-power/2)+'px,0)'},{transform:'translate(0,0)'}], {duration:240, fill:'none'});
        anim(dial, [{transform:'scale(1)'},{transform:'scale(.9)'},{transform:'scale(1)'}], {duration:200, fill:'none'});
        sparks(ev.clientX, ev.clientY, 8 + Math.round(p*16), ['#fff','#ffd75e',col]);
        hint(m, p<.34 ? 'Keep tapping!' : p<.67 ? 'It is cracking…' : p<1 ? 'Almost there!' : '');
        if(n>=need) done();
      });
    }).then(function(r){
      if(r==='abort') return;
      buzz([40,30,80]); Snd.burst(); var rc = v.getBoundingClientRect(); sparks(rc.left+rc.width/2, rc.top+rc.height/2, 70, ['#fff','#ffd75e',col]);
      flash(col);
      anim(glow, [{opacity:.9, transform:'scale(1)'},{opacity:1, transform:'scale(1.9)'}], {duration:650});
      return anim(door, [{transform:'scale(1) rotate(0)', opacity:1},{transform:'scale(1.25) rotate(8deg) translateY(-20px)', opacity:1, offset:.3},{transform:'scale(1.9) rotate(38deg) translate(160px,260px)', opacity:0}], {duration:720, easing:'cubic-bezier(.3,0,.7,1)'})
        .then(function(){ return wait(180); });
    });
  }

  /* ---- 4b. Hatch: same game as the vault, drawn as a spotted egg in a random colour (used for the Pokemon category) ---- */
  var EGGCOL = [['#6f9fd8','#4d7fbd'],['#8fce85','#62ad5c'],['#a98be0','#7f62c4'],['#f2b55c','#d98f2b'],['#f29bb8','#d96a90'],['#8a5d5d','#6b4242'],['#58c9c0','#2f9e96'],['#e8785a','#c4553a']];
  var EGGPATH = 'M100 10 C148 10 186 108 186 152 C186 200 148 232 100 232 C52 232 14 200 14 152 C14 108 52 10 100 10 Z';
  var EGGCRACKS = ['M100 118 L86 96 L96 80 L80 58','M100 118 L124 106 L134 116 L160 98','M100 118 L110 146 L100 164 L116 190','M100 118 L74 130 L62 122 L36 140','M96 80 L112 66 L108 44','M134 116 L146 136 L168 142','M100 164 L82 174 L74 198','M62 122 L52 100 L32 96','M86 96 L64 88 L54 64','M124 106 L130 82 L150 66','M110 146 L134 156 L146 182','M74 130 L66 156 L44 168'];
  var eggN = 0;
  function eggSvg(col, cracks){
    var id = 'eg'+(++eggN), sp = '';
    for(var i=0;i<6;i++){ var big = i<2, rx = big ? rnd(26,40) : rnd(9,20), ry = rx*(.75+Math.random()*.4), cx = [44,150,96,30,170,112][i]+rnd(-12,12), cy = [118,150,64,206,214,196][i]+rnd(-14,14);
      sp += '<ellipse cx="'+cx+'" cy="'+cy+'" rx="'+rx+'" ry="'+ry.toFixed(1)+'" transform="rotate('+rnd(-40,40)+' '+cx+' '+cy+')" fill="'+col[0]+'"/>'; }
    return '<svg viewBox="0 0 200 242" aria-hidden="true"><defs><radialGradient id="'+id+'g" cx="38%" cy="30%" r="80%"><stop offset="0" stop-color="#fffef4"/><stop offset=".55" stop-color="#f1ecc9"/><stop offset="1" stop-color="#b9b086"/></radialGradient>'+
      '<radialGradient id="'+id+'s" cx="38%" cy="30%" r="85%"><stop offset=".5" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity=".3"/></radialGradient><clipPath id="'+id+'c"><path d="'+EGGPATH+'"/></clipPath></defs>'+
      '<path d="'+EGGPATH+'" fill="url(#'+id+'g)"/><g clip-path="url(#'+id+'c)">'+sp+'<path d="'+EGGPATH+'" fill="url(#'+id+'s)"/><ellipse cx="76" cy="62" rx="20" ry="30" transform="rotate(-18 76 62)" fill="#fff" opacity=".7"/></g>'+
      (cracks ? '<g class="cracks">'+EGGCRACKS.map(function(d){ return '<path d="'+d+'" pathLength="1"/>'; }).join('')+'</g>' : '')+'</svg>';
  }
  function egg(m, pull){
    var need = rnd(PRESS[pull.tier][0], PRESS[pull.tier][1]), n = 0, col = TC[pull.tier], ec = EGGCOL[rnd(0, EGGCOL.length-1)], art = eggSvg(ec, true);
    m.innerHTML = '<div class="eggwrap"><div class="egg" style="--tc:'+col+'"><div class="glow"></div><div class="whole">'+art+'</div><div class="half top">'+art+'</div><div class="half bot">'+art+'</div></div></div><div class="hint">Tap the egg to hatch it</div>';
    var v = m.querySelector('.egg'), glow = v.querySelector('.glow'), whole = v.querySelector('.whole'), top = v.querySelector('.top'), bot = v.querySelector('.bot');
    [].slice.call(v.querySelectorAll('.half .cracks path')).forEach(function(x){ x.classList.add('on'); });
    var paths = [].slice.call(whole.querySelectorAll('.cracks path'));
    anim(v, [{transform:'translateY(-40px) scale(.6)', opacity:0},{transform:'translateY(6px) scale(1.04)', opacity:1, offset:.7},{transform:'none', opacity:1}], {duration:420, easing:'cubic-bezier(.2,.8,.2,1)'});
    return user(function(done){
      v.addEventListener('pointerdown', function(ev){
        if(n>=need) return; n++; var p = n/need, power = 5 + p*13, dir = n%2 ? 1 : -1;
        buzz(8 + Math.round(p*26)); Snd.crack(p);
        var show = Math.ceil(p*paths.length); paths.forEach(function(x, i){ if(i<show) x.classList.add('on'); });
        glow.style.opacity = String(Math.min(.95, p*.95));
        anim(v, [{transform:'rotate(0)'},{transform:'rotate('+(dir*power)+'deg) translateY(-'+(power/2)+'px)'},{transform:'rotate('+(-dir*power*.7)+'deg)'},{transform:'rotate('+(dir*power*.35)+'deg)'},{transform:'rotate(0)'}], {duration:300, fill:'none', easing:'ease-out'});
        sparks(ev.clientX, ev.clientY, 6 + Math.round(p*14), ['#fffef4', ec[0], col]);
        hint(m, p<.34 ? 'Keep tapping!' : p<.67 ? 'It is cracking…' : p<1 ? 'Almost hatched!' : '');
        if(n>=need) done();
      });
    }).then(function(r){
      if(r==='abort') return;
      buzz([40,30,80]); Snd.hatch(); var rc = v.getBoundingClientRect(); sparks(rc.left+rc.width/2, rc.top+rc.height/2, 70, ['#fffef4', ec[0], ec[1], col]);
      flash(col); whole.style.visibility = 'hidden'; top.style.visibility = bot.style.visibility = 'visible';
      anim(glow, [{opacity:.95, transform:'scale(1)'},{opacity:1, transform:'scale(2)'}], {duration:650});
      anim(bot, [{transform:'none', opacity:1},{transform:'translate(-30px,60px) rotate(-16deg)', opacity:1, offset:.45},{transform:'translate(-70px,300px) rotate(-50deg)', opacity:0}], {duration:760, easing:'cubic-bezier(.3,0,.7,1)'});
      return anim(top, [{transform:'none', opacity:1},{transform:'translate(26px,-90px) rotate(18deg)', opacity:1, offset:.4},{transform:'translate(120px,240px) rotate(75deg)', opacity:0}], {duration:760, easing:'cubic-bezier(.3,0,.7,1)'})
        .then(function(){ return wait(160); });
    });
  }

  /* ---- particles: sparks, fireworks, gold rain (one canvas, one loop) ---- */
  var ps = [], raf = 0, cv = null, ctx = null, CW = 0, CH = 0;
  function fxInit(){ cv = document.getElementById('fx'); var dpr = Math.min(2, window.devicePixelRatio||1); CW = cv.clientWidth; CH = cv.clientHeight; if(cv.width!==Math.round(CW*dpr)){ cv.width = Math.round(CW*dpr); cv.height = Math.round(CH*dpr); } ctx = cv.getContext('2d'); ctx.setTransform(dpr,0,0,dpr,0,0); }
  function loop(){
    if(raf) return; var last = performance.now();
    raf = requestAnimationFrame(function frame(now){
      var dt = Math.min(2.5, (now-last)/16.7); last = now; ctx.clearRect(0,0,CW,CH); var alive = 0; ctx.globalCompositeOperation = 'lighter';
      for(var i=0;i<ps.length;i++){ var p = ps[i]; if(p.life<=0) continue; alive++;
        p.vy += p.g*dt; p.vx *= p.drag; p.vy *= p.drag; p.x += p.vx*dt; p.y += p.vy*dt; p.life -= p.decay*dt;
        ctx.globalAlpha = Math.max(0, Math.min(1, p.life*1.5)); ctx.fillStyle = p.c;
        if(p.rect){ ctx.save(); ctx.translate(p.x,p.y); ctx.rotate(p.rot += p.vr*dt); ctx.fillRect(-p.r,-p.r*.45,p.r*2,p.r*.9); ctx.restore(); }
        else { ctx.beginPath(); ctx.arc(p.x,p.y,p.r*Math.max(.3,p.life),0,6.283); ctx.fill(); } }
      ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over';
      if(ps.length>900) ps = ps.filter(function(p){ return p.life>0; });
      if(alive) raf = requestAnimationFrame(frame); else { raf = 0; ps = []; ctx.clearRect(0,0,CW,CH); }
    });
  }
  function sparks(cx, cy, n, cols){ if(reduce) return; fxInit(); var r = cv.getBoundingClientRect(); cx -= r.left; cy -= r.top;
    for(var i=0;i<n;i++){ var a = Math.random()*6.283, s = 2+Math.random()*7; ps.push({x:cx,y:cy,vx:Math.cos(a)*s,vy:Math.sin(a)*s-1.5,g:.28,drag:.97,r:1.5+Math.random()*2.2,c:cols[i%cols.length],life:1,decay:.03+Math.random()*.02}); } loop(); }
  function firework(x, y, n, cols, power){ if(reduce) return; fxInit();
    for(var i=0;i<n;i++){ var a = Math.random()*6.283, s = power*(.35+Math.random()*.65); ps.push({x:x,y:y,vx:Math.cos(a)*s,vy:Math.sin(a)*s,g:.07,drag:.965,r:1.6+Math.random()*2.4,c:cols[i%cols.length],life:1,decay:.011+Math.random()*.008}); } loop(); }
  function rain(cols, ms){ if(reduce) return; fxInit(); var end = Date.now()+ms; (function drop(){ if(Date.now()>end || !document.getElementById('stage').classList.contains('on')) return;
    for(var i=0;i<7;i++) ps.push({x:Math.random()*CW,y:-10,vx:(Math.random()-.5)*1.5,vy:2+Math.random()*3,g:.06,drag:1,r:3+Math.random()*4,c:cols[i%cols.length],life:1,decay:.006,rect:true,rot:Math.random()*6,vr:(Math.random()-.5)*.3}); loop(); later(drop, 70); })(); }
  function flash(col){ var s = document.getElementById('stage'), f = document.createElement('div'); f.className = 'flash'; f.style.background = 'radial-gradient(circle,#fff 0,'+col+' 45%,transparent 75%)'; s.appendChild(f);
    f.animate([{opacity:.95},{opacity:0}], {duration:520, easing:'ease-out'}).finished.then(function(){ f.remove(); }, function(){ f.remove(); }); }
  function clearFx(){ ps = []; if(ctx) ctx.clearRect(0,0,CW,CH); }

  /* ---- the result: bigger hit = bigger show ---- */
  function level(pull){ var l = {floor:0, mid:1, legendary:2, grand:3}[pull.tier]||0, x = pull.price_cents>0 ? pull.value_cents/pull.price_cents : 0; if(x>=20) l = Math.max(l,2); else if(x>=5) l = Math.max(l,1); return l; }
  function showResult(pull, money){
    var r = document.getElementById('result'), L = level(pull), col = TC[pull.tier], st = document.getElementById('stage');
    r.style.setProperty('--tc', col); r.className = 'result on lv'+L;
    r.innerHTML = (L>=2 ? '<div class="banner">'+(pull.tier==='grand'?'JACKPOT!':L===3?'HUGE HIT!':'BIG HIT!')+'</div>' : '')+'<div class="tl" data-tier="'+pull.tier+'">'+gem(pull.tier, [30,36,44,56][L])+'</div><div class="cardwrap">'+(L>=1?'<div class="halo"></div>':'')+'<div class="card"><img src="'+esc(pull.photo_url)+'" alt=""></div></div><div class="nm">'+esc(pull.name||'')+'</div><div class="vl">'+money(pull.value_cents)+'</div><div class="acts"></div>';
    document.getElementById('mech').style.visibility = 'hidden';
    skipped = false; aborted = false; fxInit();
    var turns = [1,2,3,5][L], dur = [650,1000,1500,2300][L], card = r.querySelector('.card');
    anim(card, [{transform:'scale(.2) rotateY('+(-360*turns)+'deg)', opacity:0},{transform:'scale(1.12) rotateY(-20deg)', opacity:1, offset:.82},{transform:'scale(1) rotateY(0)', opacity:1}], {duration:dur, easing:'cubic-bezier(.15,.75,.2,1)'});
    var cols = pull.tier==='grand' ? ['#ffc83d','#ff9d2e','#fff3c4','#ffffff'] : pull.tier==='legendary' ? ['#c264ff','#ecd2ff','#ffffff','#ff7ad9'] : pull.tier==='mid' ? ['#2fd0ff','#c9f3ff','#ffffff'] : ['#8fa0cf','#ffffff'];
    var bursts = [1,3,7,16][L], power = [5,7,9,11][L], count = [26,48,70,90][L];
    buzz([[15],[20,40,20],[30,50,30,50,60],[60,40,60,40,60,40,200]][L]); Snd.whoosh(); later(function(){ Snd.win(L); }, dur*.5);
    for(var i=0;i<bursts;i++) (function(i){ later(function(){ if(!r.classList.contains('on')) return; firework(i===0 ? CW/2 : CW*(.12+Math.random()*.76), i===0 ? CH*.4 : CH*(.1+Math.random()*.42), count, cols, power); if(L>=1) Snd.pop(); if(L>=2) buzz(12); }, i===0 ? dur*.55 : dur*.55 + i*(L===3?330:420)); })(i);
    if(L>=2) later(function(){ flash(col); }, dur*.5);
    if(L===3){ later(function(){ rain(['#ffc83d','#ffe9a0','#ff9d2e','#ffffff'], 5200); anim(st, [{transform:'translate(0,0)'},{transform:'translate(-7px,4px)'},{transform:'translate(7px,-4px)'},{transform:'translate(-5px,-3px)'},{transform:'translate(5px,3px)'},{transform:'translate(0,0)'}], {duration:520, fill:'none'}); }, dur*.5); }
    var acts = r.querySelector('.acts'); anim(acts, [{opacity:0, transform:'translateY(16px)'},{opacity:1, transform:'none'}], {duration:300, delay:Math.min(dur, 1100), fill:'both'});
    return acts;
  }
  function reset(){ skipped = false; aborted = false; userRes = null; timers.forEach(clearTimeout); timers = []; running.slice().forEach(function(a){ try{ a.cancel(); }catch(e){} }); running = []; clearFx();
    var r = document.getElementById('result'); r.className = 'result'; r.innerHTML = ''; var m = document.getElementById('mech'); m.style.visibility = ''; m.innerHTML = '';
    [].slice.call(document.querySelectorAll('#stage .flash')).forEach(function(f){ f.remove(); }); }
  function charge(){ ac(); reset(); document.getElementById('mech').innerHTML = '<div class="charge"></div><div class="hint">Opening…</div>'; }

  var MECH = { reel:reel, wheel:wheel, pick:pick, vault:vault };
  function isEgg(game){ return !!(game && /pok[eé]mon/i.test(game.category_name||'')); }   // this category hatches an egg instead of breaking a vault
  window.Reveal = {
    TC:TC, TL:TL, gem:gem, NAMES:{ reel:'Reel', wheel:'Wheel', pick:'Pick a Card', vault:'Vault', instant:'Instant' }, isEgg:isEgg,
    nameFor:function(k, game){ return k==='vault' && isEgg(game) ? 'Hatch' : ({ reel:'Reel', wheel:'Wheel', pick:'Pick a Card', vault:'Vault', instant:'Instant', rip:'Rip' })[k]; },
    Snd:Snd, unlock:ac, preload:preload, charge:charge, reset:reset, skip:skip, abort:abort, showResult:showResult, firework:firework,
    play:function(kind, pull, game, fast){ reset(); var m = document.getElementById('mech'); return (kind==='vault' && isEgg(game) ? egg : (MECH[kind]||reel))(m, pull, game, !!fast); }
  };
})();
