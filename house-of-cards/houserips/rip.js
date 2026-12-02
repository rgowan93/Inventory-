/* House Rips — "Rip" opening style. Pick a booster pack from an endless carousel, tear it open by sliding a finger
   across it, then two hands pull the cards out on a table and show them one at a time (keep or sell each).
   The server already decided the pulls; this only shows them. */
(function(){
  'use strict';
  var TC = Reveal.TC, Snd = Reveal.Snd, HUES = [38, 0, 205, 275, 140, 320, 180, 20];
  function esc(s){ return String(s==null?'':s).replace(/[&<>"']/g, function(c){ return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]; }); }
  function snd(k, a){ try{ if(Snd[k]) Snd[k](a); }catch(e){} }
  function buzz(p){ try{ if(navigator.vibrate) navigator.vibrate(p); }catch(e){} }
  function wait(ms){ return new Promise(function(r){ setTimeout(r, ms); }); }
  /* a foil booster: crimped, ridged ends, the pack's own art under a plastic sheen, name across the bottom */
  function packHtml(h, i, game){
    var art = game && game.art_url ? game.art_url : '', nm = game && game.name ? game.name : 'House Rips';
    return '<div class="rx-bp'+(art?' has-art':'')+'" data-h="'+h+'" style="--h:'+h+';--i:'+(i||0)+'"><div class="ptop"><span class="teeth"></span><span class="ridge"></span><span class="seal"></span></div><div class="gap"></div>'+
      '<div class="body">'+(art ? '<div class="artw" style="background-image:url(&quot;'+esc(art)+'&quot;)"></div>' : '<div class="artw plain"><img src="logo.svg?v=2" alt="" draggable="false"></div>')+
      '<div class="tint"></div><div class="foil"></div><div class="wrap"></div><div class="brand"><img src="logo.svg?v=2" alt="" draggable="false"><b>HOUSE <em>RIPS</em></b></div><div class="pname">'+esc(nm)+'</div>'+
      '<div class="pbot"><span class="seal"></span><span class="ridge"></span><span class="teeth"></span></div></div></div>'; }
  /* back of a hand reaching up out of a hoodie sleeve; the left hand is the same drawing mirrored */
  var hid = 0;
  function handHtml(left){
    var k = 'rxh'+(++hid), F = [ // finger outline, nail box, knuckle x
      ['M61 152 C58 112 60 72 65 49 C69 31 92 31 95 49 C99 73 99 114 98 152 Z', [70, 37, 20, 25], 79],
      ['M98 148 C96 102 97 54 101 29 C104 11 128 11 131 29 C135 55 135 104 134 148 Z', [106, 17, 20, 26], 116],
      ['M134 150 C133 108 135 64 138 41 C141 24 163 25 166 42 C169 67 169 110 168 150 Z', [142, 30, 19, 25], 151],
      ['M168 158 C167 126 170 94 173 77 C176 62 194 63 197 78 C200 97 200 130 199 162 Z', [177, 67, 16, 22], 184] ];
    return '<svg viewBox="0 0 240 420"'+(left?' style="transform:scaleX(-1)"':'')+'><defs>'+
      '<linearGradient id="'+k+'s" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#f9dcc3"/><stop offset=".45" stop-color="#f1c6a4"/><stop offset="1" stop-color="#d49d78"/></linearGradient>'+
      '<linearGradient id="'+k+'p" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#f7d6ba"/><stop offset=".6" stop-color="#eebf9b"/><stop offset="1" stop-color="#cf9670"/></linearGradient>'+
      '<linearGradient id="'+k+'n" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff3ea"/><stop offset="1" stop-color="#f2c4b0"/></linearGradient>'+
      '<radialGradient id="'+k+'k" cx=".4" cy=".35" r=".7"><stop offset="0" stop-color="#fff" stop-opacity=".45"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></radialGradient>'+
      '<linearGradient id="'+k+'c" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#2c3350"/><stop offset=".5" stop-color="#1c2136"/><stop offset="1" stop-color="#0e111e"/></linearGradient>'+
      '<linearGradient id="'+k+'d" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#000" stop-opacity=".45"/><stop offset="1" stop-color="#000" stop-opacity="0"/></linearGradient></defs>'+
      /* sleeve and ribbed cuff */
      '<path d="M22 352 C22 336 36 330 52 330 L190 330 C206 330 220 336 220 352 L232 1400 L10 1400 Z" fill="url(#'+k+'c)"/>'+
      '<rect x="46" y="296" width="150" height="46" rx="14" fill="url(#'+k+'c)" stroke="#3a4266" stroke-width="1.5"/>'+
      '<g stroke="#000" stroke-opacity=".35" stroke-width="2">'+[58,70,82,94,106,118,130,142,154,166,178].map(function(x){ return '<path d="M'+x+' 300V338"/>'; }).join('')+'</g>'+
      /* wrist, thumb, fingers, back of the hand */
      '<path d="M70 312 C66 280 64 262 66 244 L180 244 C182 262 180 280 176 312 Z" fill="url(#'+k+'p)"/><rect x="60" y="296" width="124" height="16" fill="url(#'+k+'d)"/>'+
      '<path d="M66 236 C44 226 24 202 15 174 C9 156 23 141 38 150 C54 160 66 184 80 204 Z" fill="url(#'+k+'s)" stroke="#c18a66" stroke-width="1.2"/>'+
      '<rect x="19" y="152" width="17" height="22" rx="8" transform="rotate(-32 27 163)" fill="url(#'+k+'n)" stroke="#c9937a" stroke-width="1"/>'+
      F.map(function(f){ return '<path d="'+f[0]+'" fill="url(#'+k+'s)" stroke="#c18a66" stroke-width="1.2"/>'; }).join('')+
      '<path d="M58 250 C48 214 46 182 54 160 C60 144 74 136 92 134 L170 136 C190 140 200 156 201 178 C202 208 196 232 186 250 Z" fill="url(#'+k+'p)" stroke="#c18a66" stroke-width="1.2"/>'+
      /* knuckles, creases, tendons, nails */
      F.map(function(f){ return '<ellipse cx="'+f[2]+'" cy="150" rx="15" ry="12" fill="url(#'+k+'k)"/>'; }).join('')+
      '<g fill="none" stroke="#a9704e" stroke-opacity=".5" stroke-width="1.6" stroke-linecap="round">'+F.map(function(f, n){ var x = f[2], y1 = [98, 88, 96, 116][n], y2 = [66, 54, 64, 92][n]; return '<path d="M'+(x-10)+' '+y1+'q10-5 20 0M'+(x-9)+' '+(y1+6)+'q9-4 18 0M'+(x-8)+' '+y2+'q8-4 16 0"/>'; }).join('')+'</g>'+
      '<g fill="none" stroke="#b07a58" stroke-opacity=".22" stroke-width="3" stroke-linecap="round"><path d="M80 162 C84 196 96 226 108 246M116 160 C118 196 120 224 122 246M150 162 C146 196 140 226 136 246M183 170 C174 200 160 228 150 246"/></g>'+
      F.map(function(f){ var b = f[1]; return '<rect x="'+b[0]+'" y="'+b[1]+'" width="'+b[2]+'" height="'+b[3]+'" rx="'+(b[2]*.46)+'" fill="url(#'+k+'n)" stroke="#c9937a" stroke-width="1"/><ellipse cx="'+(b[0]+b[2]*.38)+'" cy="'+(b[1]+b[3]*.3)+'" rx="'+(b[2]*.16)+'" ry="'+(b[3]*.2)+'" fill="#fff" opacity=".55"/>'; }).join('')+
      '</svg>'; }
  function tf(t){ return 'translate('+t.x.toFixed(1)+'px,'+t.y.toFixed(1)+'px) rotate('+t.r+'deg) scale('+t.s+')'; }
  function set(el, t){ el._t = Object.assign({x:0, y:0, r:0, s:1}, el._t||{}, t); el.style.transform = tf(el._t); }
  function mv(el, t, ms, ease){ var from = tf(el._t); el._t = Object.assign({}, el._t, t); var to = tf(el._t); el.style.transform = to; return el.animate([{transform:from},{transform:to}], {duration:ms, easing:ease||'cubic-bezier(.3,.8,.3,1)'}).finished.catch(function(){}); }
  function at(el, cx, cy){ return { x:cx-el.offsetWidth/2, y:cy-el.offsetHeight/2 }; }   // top-left that puts the element's centre at cx,cy

  function play(stage, pulls, game, api){
    return new Promise(function(done){
      stage.classList.add('ripping');
      var L = document.createElement('div'); L.className = 'rx'; stage.appendChild(L);
      var bgs = (game.rip_bgs||[]).filter(Boolean), bg = bgs.length ? bgs[Math.floor(Math.random()*bgs.length)] : null;
      L.innerHTML = '<div class="rx-bg'+(bg?'':' space')+'"'+(bg?' style="background-image:url(&quot;'+esc(bg)+'&quot;)"':'')+'></div><div class="rx-shade"></div><div class="rx-table"></div><div class="rx-title" id="rx_t"></div><div class="rx-foot" id="rx_f"></div>';
      var W = L.clientWidth, H = L.clientHeight, T = L.querySelector('#rx_t'), F = L.querySelector('#rx_f'), table = L.querySelector('.rx-table'), alive = true;
      function title(a, b){ T.innerHTML = a ? esc(a)+(b?'<small>'+esc(b)+'</small>':'') : ''; }
      function flash(col){ var f = document.createElement('div'); f.className = 'rx-flash'; if(col) f.style.setProperty('--tc', col); L.appendChild(f); setTimeout(function(){ f.remove(); }, 550); }
      function fire(x, y, n, cols, pw){ try{ Reveal.firework(x, y, n, cols, pw); }catch(e){} }
      function add(cls, html){ var e = document.createElement('div'); e.className = 'rx-el '+cls; e.innerHTML = html||''; L.appendChild(e); set(e, {}); return e; }
      function finish(v){ if(!alive) return; alive = false; L.remove(); stage.classList.remove('ripping'); done(v); }

      (async function(){
        /* ---- 1. the endless carousel ---- */
        title('PICK YOUR PACK', 'Swipe through them and tap the one that feels lucky');
        var car = document.createElement('div'); car.className = 'rx-car'; var one = HUES.map(function(h, i){ return packHtml(h, i, game); }).join('');
        car.innerHTML = '<div class="rx-track">'+one+one+one+'</div>'; L.appendChild(car);
        var setW = car.scrollWidth/3, drift = true; car.scrollLeft = setW;
        car.addEventListener('scroll', function(){ if(car.scrollLeft<setW*.5) car.scrollLeft += setW; else if(car.scrollLeft>setW*1.5) car.scrollLeft -= setW; });
        car.addEventListener('pointerdown', function(){ drift = false; });
        (function d(){ if(!drift || !car.isConnected) return; car.scrollLeft += .6; requestAnimationFrame(d); })();
        var chosen = await new Promise(function(res){ car.addEventListener('click', function(e){ var p = e.target.closest('.rx-bp'); if(p) res(p); }); });
        snd('pick'); buzz(20); drift = false;
        /* ---- 2. it floats in; slide a finger across to tear it ---- */
        var cr = chosen.getBoundingClientRect(), lr = L.getBoundingClientRect(), big = add('rx-big', packHtml(chosen.dataset.h, 0, game));
        set(big, Object.assign(at(big, cr.left-lr.left+cr.width/2, cr.top-lr.top+cr.height/2), {s:cr.width/big.offsetWidth}));
        car.classList.add('picked'); title('', '');
        await mv(big, Object.assign(at(big, W/2, H*.47), {s:1}), 650, 'cubic-bezier(.2,1.2,.3,1)'); car.remove(); snd('whoosh');
        big.classList.add('float'); title('RIP IT OPEN', 'Slide your finger across the top of the pack');
        var top = big.querySelector('.ptop'), gap = big.querySelector('.gap'), p = 0, drag = false, lastTick = 0;
        var finger = add('', '<div style="font-size:34px;filter:drop-shadow(0 4px 6px #000)">👆</div>'); finger.style.zIndex = 5; finger.style.pointerEvents = 'none';
        set(finger, {x:W/2-big.offsetWidth/2-6, y:H*.47-big.offsetHeight/2+big.offsetHeight*.12});
        var fa = finger.animate([{translate:'0 0', opacity:0},{opacity:1, offset:.15},{opacity:1, offset:.8},{translate:big.offsetWidth+'px 0', opacity:0}], {duration:1700, iterations:Infinity, easing:'ease-in-out'});
        await new Promise(function(res){
          var help = setTimeout(function(){ F.innerHTML = '<div class="rx-acts" style="max-width:260px"><button class="g" id="rx_auto">Rip it for me</button></div>'; F.querySelector('#rx_auto').onclick = function(){ var t0 = performance.now(), p0 = p; (function go(t){ upd(p0+(1-p0)*Math.min(1, (t-t0)/600)); if(p<.94) requestAnimationFrame(go); })(t0); }; }, 7000);
          function upd(np){ if(np<=p) return; p = Math.min(1, np); gap.style.width = (p*100)+'%'; top.style.transform = 'rotate('+(-p*15).toFixed(2)+'deg) translateY('+(-p*5).toFixed(1)+'px)';
            if(p-lastTick>.07){ lastTick = p; snd('reelTick'); buzz(8); var r = big.getBoundingClientRect(); fire(r.left-lr.left+r.width*p, r.top-lr.top+r.height*.15, 7, ['#fff','#ffe9a0'], 3); }
            if(p>=.94){ clearTimeout(help); big.onpointerdown = big.onpointermove = big.onpointerup = big.onpointercancel = null; res(); } }
          function fromEv(e){ var r = big.getBoundingClientRect(); upd((e.clientX-r.left)/r.width); }
          big.onpointerdown = function(e){ drag = true; fa.cancel(); finger.remove(); big.classList.remove('float'); try{ big.setPointerCapture(e.pointerId); }catch(x){} fromEv(e); };
          big.onpointermove = function(e){ if(drag) fromEv(e); };
          big.onpointerup = big.onpointercancel = function(){ drag = false; };
        });
        fa.cancel(); finger.remove(); F.innerHTML = ''; big.classList.remove('float'); gap.style.width = '100%';
        flash('#ffe9a0'); snd('crack', 1); snd('whoosh'); buzz([40,30,70]);
        top.animate([{transform:top.style.transform, opacity:1},{transform:'translate(-70%,-320%) rotate(-80deg)', opacity:0}], {duration:520, easing:'cubic-bezier(.3,0,.7,1)', fill:'forwards'});
        fire(W/2, H*.47-big.offsetHeight*.36, 46, ['#fff','#ffe9a0','hsl('+chosen.dataset.h+' 90% 60%)'], 7);
        await wait(420);
        /* ---- 3. on the table: one hand holds the pack, the other pulls the stack out ---- */
        table.classList.add('on'); title('', '');
        var n = pulls.length, pcx = W/2, pcy = H*.64, ps = .62, pw = big.offsetWidth*ps, ph = big.offsetHeight*ps;
        var lh = add('rx-hand', handHtml(true)), rh = add('rx-hand', handHtml(false)), hh = lh.offsetHeight;
        set(lh, {x:-lh.offsetWidth*.2, y:H+10, r:24}); set(rh, {x:W-rh.offsetWidth*.8, y:H+10, r:-20});
        var cards = pulls.map(function(pl, i){ var c = add('rx-c', '<span class="tag">'+Reveal.gem(pl.tier, 20)+'</span><div class="in"><div class="f"><img src="'+esc(pl.photo_url)+'" alt="" draggable="false"></div><div class="b"><img src="logo.svg?v=2" alt=""></div></div>'); c.style.setProperty('--tc', TC[pl.tier]); c.style.zIndex = 2; c.style.opacity = 0; return c; });
        var cw = cards[0].offsetWidth, chh = cards[0].offsetHeight, small = pw*.8/cw;
        await mv(big, Object.assign(at(big, pcx, pcy), {s:ps, r:-4}), 650);
        cards.forEach(function(c, i){ set(c, Object.assign(at(c, pcx, pcy-ph*.12), {s:small, r:-4})); c.style.opacity = 1; });
        mv(lh, Object.assign(at(lh, pcx-pw*.46, pcy+ph*.30+hh*.30), {r:24}), 520);
        await mv(rh, Object.assign(at(rh, pcx+pw*.34, pcy-ph*.5+hh*.44), {r:-20}), 560); snd('pick'); buzz(15); await wait(160);
        snd('riffle'); var lift = ph*.9;
        cards.forEach(function(c, i){ mv(c, Object.assign(at(c, pcx, pcy-ph*.12-lift), {r:-2}), 800, 'cubic-bezier(.3,.1,.3,1)'); });
        await mv(rh, Object.assign(at(rh, pcx+pw*.34, pcy-ph*.5+hh*.44-lift), {}), 800, 'cubic-bezier(.3,.1,.3,1)');
        var ccx = W/2, ccy = H*.38, pileX = W*.85, pileY = H*.71;
        mv(big, Object.assign(at(big, W*.14, H*.71), {s:.28, r:-16}), 650); mv(lh, {y:H+20}, 600);
        cards.forEach(function(c, i){ mv(c, Object.assign(at(c, ccx+Math.min(i, 5)*2.5, ccy-Math.min(i, 5)*2.5), {s:1, r:(i%2?1.5:-1.5)*(i?1:0)}), 650); });
        cards.forEach(function(c, i){ c.style.zIndex = 5+(n-i); });
        var hold = Object.assign(at(rh, ccx+cw*.50, ccy+chh*.5+hh*.33), {r:-26}); rh.style.zIndex = 40;
        await mv(rh, hold, 650);
        /* ---- 4. one card at a time: keep or sell, then the hand slides it onto the table ---- */
        var kept = 0, soldC = 0, soldN = 0;
        for(var i=0;i<n;i++){
          var pl = pulls[i], c = cards[i], lv = ({floor:0, mid:1, legendary:2, grand:3})[pl.tier]||0, col = TC[pl.tier];
          title(n>1 ? 'CARD '+(i+1)+' OF '+n : '', ''); c.classList.add('face'); snd('whoosh'); await wait(380);
          snd('win', lv); buzz([[15],[20,40,20],[30,50,30,50,60],[60,40,60,40,60,40,200]][lv]);
          var cols = lv===3 ? ['#ffc83d','#ff9d2e','#fff3c4','#fff'] : lv===2 ? ['#c264ff','#ecd2ff','#fff','#ff7ad9'] : lv===1 ? ['#2fd0ff','#c9f3ff','#fff'] : ['#8fa0cf','#fff'];
          for(var k=0;k<[1,3,6,12][lv];k++) (function(k){ setTimeout(function(){ if(!alive) return; fire(k?W*(.15+Math.random()*.7):ccx, k?H*(.1+Math.random()*.4):ccy, [24,44,64,84][lv], cols, [5,7,9,11][lv]); if(lv) snd('pop'); }, k*320); })(k);
          if(lv>=2) flash(col);
          F.style.setProperty('--tc', col);
          F.innerHTML = '<div class="rx-info" style="--tc:'+col+'"><div class="nm">'+esc(pl.name||'')+'</div><div class="vl">'+api.money(pl.value_cents)+'</div></div><div class="rx-acts"><button class="s" data-c="sell">Sell back<br>+'+api.money(pl.buyback_cents)+'</button><button class="k" data-c="keep">Keep<br>in My Cards</button></div>';
          var choice = await new Promise(function(res){ F.querySelectorAll('button').forEach(function(b){ b.onclick = function(){ F.querySelectorAll('button').forEach(function(x){ x.disabled = true; }); res(b.dataset.c); }; }); });
          var ok = await api.decide(pl, choice); F.innerHTML = '';
          if(ok && choice==='sell'){ soldN++; soldC += pl.buyback_cents; } else kept++;
          snd('riffle'); c.style.zIndex = 3+i; if(ok && choice==='sell') c.style.filter = 'grayscale(.75) brightness(.7)';
          var to = Object.assign(at(c, pileX-(i%4)*6, pileY-(i%3)*6), {s:.25, r:6+((i*37)%22)});
          mv(rh, Object.assign(at(rh, pileX+cw*.10, pileY+hh*.36), {r:-30}), 900, 'cubic-bezier(.4,0,.3,1)');
          await mv(c, to, 900, 'cubic-bezier(.4,0,.3,1)');
          if(i<n-1) await mv(rh, hold, 520);
        }
        /* ---- 5. hands clear the table ---- */
        title('', ''); mv(lh, Object.assign(at(lh, W*.14, H*.71+hh*.36), {r:20}), 450); await wait(380); snd('riffle');
        cards.forEach(function(c){ mv(c, {y:H+60}, 700, 'cubic-bezier(.5,0,.8,.4)'); }); mv(big, {y:H+60}, 700, 'cubic-bezier(.5,0,.8,.4)'); mv(lh, {y:H+80}, 700, 'cubic-bezier(.5,0,.8,.4)'); await mv(rh, {y:H+80}, 700, 'cubic-bezier(.5,0,.8,.4)');
        var end = document.createElement('div'); end.className = 'rx-end';
        end.innerHTML = '<h2>ALL RIPPED!</h2><p>'+n+' card'+(n===1?'':'s')+' · '+(kept ? kept+' kept in My Cards' : '')+(kept && soldN ? ' · ' : '')+(soldN ? soldN+' sold for +'+api.money(soldC) : '')+'</p><div class="rx-acts"><button class="k" id="rx_again">Rip again</button><button class="g" id="rx_home">Back to home screen</button></div>';
        L.appendChild(end); end.querySelector('#rx_again').onclick = function(){ snd('click'); finish('again'); }; end.querySelector('#rx_home').onclick = function(){ snd('click'); finish('home'); };
      })().catch(function(e){ console.error(e); finish('home'); });
    });
  }
  window.HRRip = { play:play, hand:handHtml };
})();
