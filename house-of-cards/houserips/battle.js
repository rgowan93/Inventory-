/* House Rips — Battle Arena. Lobbies, the simultaneous reveal, straws, rock-paper-scissors and the winner show.
   The server decides everything (pulls, straw lengths, who is out); this file only shows it. */
(function(){
  'use strict';
  var H = window.HR, S = H.S, rpc = H.rpc, money = H.money, esc = H.esc, toast = H.toast, TC = Reveal.TC, Snd = Reveal.Snd;
  var B = { home:null, sig:'', cat:null, id:null, st:null, scene:'', off:0, timers:[], poll:null, homeT:null, busy:false, live:{} };
  var HANDS = { rock:'✊', paper:'✋', scissors:'✌️' }, BEATS = { rock:'scissors', paper:'rock', scissors:'paper' };
  var SWORDS = '<svg class="sw" viewBox="0 0 64 64" fill="none" stroke-linecap="round" stroke-linejoin="round"><path d="M10 8l6 0 26 26-6 6L10 14z" fill="#ffd0dc" stroke="#ff5d7e" stroke-width="2.5"/><path d="M54 8l-6 0-26 26 6 6L54 14z" fill="#fff0c4" stroke="#ff9d2e" stroke-width="2.5"/><path d="M30 44l-8 8M20 42l8 8M14 58l6-6M34 44l8 8M44 42l-8 8M50 58l-6-6" stroke="#fff" stroke-width="3.5"/></svg>';
  function ini(n){ var p = String(n||'?').trim().split(/\s+/); return ((p[0]||'?')[0] + (p[1] ? p[1][0] : '')).toUpperCase(); }
  function hue(seat){ return (seat*47+330)%360; }
  function now(){ return Date.now() + B.off; }
  function later(fn, ms){ var t = setTimeout(fn, Math.max(0, ms)); B.timers.push(t); return t; }
  function clearT(){ B.timers.forEach(clearTimeout); B.timers = []; }
  function rng(seed){ var a = seed>>>0; return function(){ a |= 0; a = a + 0x6D2B79F5 | 0; var t = Math.imul(a ^ a>>>15, 1 | a); t = t + Math.imul(t ^ t>>>7, 61 | t) ^ t; return ((t ^ t>>>14)>>>0)/4294967296; }; }
  function snd(k, a){ try{ if(Snd[k]) Snd[k](a); }catch(e){} }
  function buzz(p){ try{ if(navigator.vibrate) navigator.vibrate(p); }catch(e){} }

  /* ------------------------------------------------------------ home (the Battle tab) */
  async function loadHome(){
    var r = await rpc('rips_battle_home', {p_token:S.token}); if(!r || !r.ok) return;
    B.home = r; var sig = JSON.stringify([r.games, r.lobbies, r.mine, r.recent]);
    if(r.mine && !B.id && r.lobbies.every(function(l){ return l.id!==r.mine; })) open(r.mine);          // my match is already under way
    if(sig!==B.sig){ B.sig = sig; if(S.tab==='battle' && !S.busy) H.paint(); }
  }
  function homeLoop(){ clearTimeout(B.homeT); B.homeT = setTimeout(function(){ if(S.tab!=='battle') return; if(!document.hidden && !B.id) loadHome(); homeLoop(); }, 3500); }
  function home(m){
    homeLoop();
    if(!B.home){ m.innerHTML = '<div class="empty"><div class="spin" style="margin:40px auto 14px"></div>Loading the arena…</div>'; loadHome(); return; }
    var d = B.home, cats = S.cats.filter(function(c){ return d.games.some(function(g){ return String(g.category_id)===String(c.id); }); });
    var gs = d.games.filter(function(g){ return B.cat==null || String(g.category_id)===String(B.cat); });
    var h = '<div class="bhero">'+SWORDS+'<h2>BATTLE <em>ARENA</em></h2><div class="wta">WINNER TAKES ALL</div><p>Everyone pulls one card at the same moment. The highest card takes <b>every card on the table</b>.</p></div>';
    h += '<div class="brules"><div><b>1</b><strong>Pay the buy-in</strong>2 to 10 players, same price each</div><div><b>2</b><strong>Everyone pulls</strong>All cards flip at once</div><div><b>3</b><strong>Highest wins it all</strong>Ties go to straws, then rock paper scissors</div></div>';
    h += '<div class="bwarn"><b>This is a battle.</b> Only the winner leaves with cards. If you do not have the highest card you get <b>nothing back</b> for your buy-in. Leave a tie-break for 15 seconds and you forfeit.</div>';
    if(d.mine) h += '<button class="bban" id="b_mine">'+SWORDS.replace('class="sw"','width="30" height="30"')+'<span>You are in a battle lobby. Tap to go back in.</span></button>';
    if(cats.length>1) h += '<div class="chips"><button class="chip '+(B.cat==null?'on':'')+'" data-bc="">All</button>'+cats.map(function(c){ return '<button class="chip '+(String(B.cat)===String(c.id)?'on':'')+'" data-bc="'+c.id+'">'+esc(c.name)+'</button>'; }).join('')+'</div>';
    if(!gs.length) h += '<div class="empty">No battles are set up here yet. Check back soon.</div>';
    gs.forEach(function(g){
      var lob = d.lobbies.filter(function(l){ return l.game_id===g.id && l.players.length<l.size; }), cards = g.cards.filter(function(c){ return c.qty>0; });
      h += '<div class="bpack"><div class="hd"><div class="bart">'+HRArt.html(g.art_url, g.art_style)+'</div><div style="flex:1;min-width:0"><h3>'+esc(g.name)+'</h3><div class="buy">'+money(g.price_cents)+' <small style="font-size:12px;font-weight:700">buy-in each</small></div><small>'+cards.length+' cards you could pull'+(g.status!=='live'?' · '+esc(g.status.toUpperCase()):'')+'</small></div></div>'+
        '<div class="bpool">'+cards.slice(0, 14).map(function(c){ return '<div class="pc" style="--tc:'+TC[c.tier]+'"><div><img loading="lazy" src="'+esc(c.photo_url)+'" alt=""></div><b>'+money(c.value_cents)+'</b></div>'; }).join('')+'</div>'+
        (lob.length ? '<small style="display:block;margin-top:6px;font-weight:800;letter-spacing:1px">OPEN MATCHES</small>'+lob.map(function(l){ return '<div class="blob"><span class="n">'+l.players.length+'/'+l.size+'</span><span class="who">'+esc(l.players.join(', '))+' waiting</span><button data-join="'+l.id+'" data-g="'+g.id+'">Join</button></div>'; }).join('') : '')+
        '<button class="bstart" data-start="'+g.id+'">⚔ Start a new match</button></div>';
    });
    if(d.recent && d.recent.length) h += '<div class="sec"><h2>Latest winners</h2>'+d.recent.map(function(x){ return '<div class="li"><div class="g"><b>'+esc(x.winner)+'</b><small>'+esc(x.game)+' · '+x.size+' players</small></div><div class="amt pos">'+money(x.pot_cents)+'</div></div>'; }).join('')+'</div>';
    m.innerHTML = h;
    m.querySelectorAll('[data-bc]').forEach(function(b){ b.onclick = function(){ B.cat = b.dataset.bc || null; H.paint(); }; });
    m.querySelectorAll('[data-start]').forEach(function(b){ b.onclick = function(){ openStart(d.games.find(function(g){ return String(g.id)===b.dataset.start; })); }; });
    m.querySelectorAll('[data-join]').forEach(function(b){ b.onclick = function(){ var l = d.lobbies.find(function(x){ return String(x.id)===b.dataset.join; }), g = d.games.find(function(x){ return String(x.id)===b.dataset.g; }); confirmJoin(g, l.size, l.id, l.players.length); }; });
    var mine = document.getElementById('b_mine'); if(mine) mine.onclick = function(){ open(d.mine); };
  }
  function terms(g, size){ return '<div class="bwarn" style="margin:0 0 14px"><b>WINNER TAKES ALL.</b> '+size+' players pay '+money(g.price_cents)+' each and pull one card. The highest card wins all '+size+' cards. Everyone else leaves with <b>nothing</b>.</div>'; }
  function openStart(g){
    Reveal.unlock(); var size = 2;
    var s = H.sheet('<h2>Start a match · '+esc(g.name)+'</h2><p>How many players? You are matched into an open match of that size first. If there is none, a new one opens and waits for players.</p><div class="bsizes">'+[2,3,4,5,6,7,8,9,10].map(function(n){ return '<button data-n="'+n+'" class="'+(n===2?'on':'')+'">'+n+'</button>'; }).join('')+'</div><div id="bs_terms"></div><div class="err" id="sh_err"></div><button class="cta" id="bs_go"></button>');
    function upd(){ s.querySelector('#bs_terms').innerHTML = terms(g, size); s.querySelector('#bs_go').textContent = 'Enter the battle · '+money(g.price_cents); }
    s.querySelectorAll('[data-n]').forEach(function(b){ b.onclick = function(){ size = Number(b.dataset.n); snd('pick'); s.querySelectorAll('[data-n]').forEach(function(x){ x.classList.toggle('on', x===b); }); upd(); }; });
    s.querySelector('#bs_go').onclick = function(){ join(g, size, null, this, s); }; upd();
  }
  function confirmJoin(g, size, id, have){
    Reveal.unlock();
    var s = H.sheet('<h2>Join this match · '+esc(g.name)+'</h2><p>'+have+' of '+size+' players are waiting.</p>'+terms(g, size)+'<div class="err" id="sh_err"></div><button class="cta" id="bs_go">Enter the battle · '+money(g.price_cents)+'</button>');
    s.querySelector('#bs_go').onclick = function(){ join(g, size, id, this, s); };
  }
  async function join(g, size, id, btn, s){
    if(btn.disabled) return; btn.disabled = true;
    var r = await rpc('rips_battle_join', {p_token:S.token, p_game:g.id, p_size:size, p_battle:id});
    if(r && r.ok){ H.closeSheet(); snd('chest'); open(r.battle); }
    else { btn.disabled = false; s.querySelector('#sh_err').textContent = (r && r.error) || 'Could not join. Try again.'; loadHome(); }
  }

  /* ------------------------------------------------------------ particles */
  var cv = null, cx = null, ps = [], raf = 0, CW = 0, CH = 0;
  function fx(){ var dpr = Math.min(2, window.devicePixelRatio||1); CW = cv.clientWidth; CH = cv.clientHeight; if(cv.width!==Math.round(CW*dpr)){ cv.width = Math.round(CW*dpr); cv.height = Math.round(CH*dpr); } cx = cv.getContext('2d'); cx.setTransform(dpr,0,0,dpr,0,0); }
  function loop(){ if(raf) return; var last = performance.now(); raf = requestAnimationFrame(function f(t){ var dt = Math.min(2.5, (t-last)/16.7), alive = 0; last = t; cx.clearRect(0,0,CW,CH); cx.globalCompositeOperation = 'lighter';
    for(var i=0;i<ps.length;i++){ var p = ps[i]; if(p.life<=0) continue; alive++; p.vy += p.g*dt; p.vx *= p.d; p.vy *= p.d; p.x += p.vx*dt; p.y += p.vy*dt; p.life -= p.k*dt; cx.globalAlpha = Math.max(0, Math.min(1, p.life*1.4)); cx.fillStyle = p.c;
      if(p.rect){ cx.save(); cx.translate(p.x, p.y); cx.rotate(p.rot += p.vr*dt); cx.fillRect(-p.r, -p.r*.45, p.r*2, p.r*.9); cx.restore(); } else { cx.beginPath(); cx.arc(p.x, p.y, p.r*Math.max(.3, p.life), 0, 6.283); cx.fill(); } }
    cx.globalAlpha = 1; cx.globalCompositeOperation = 'source-over'; if(ps.length>1200) ps = ps.filter(function(p){ return p.life>0; });
    if(alive && B.id) raf = requestAnimationFrame(f); else { raf = 0; ps = []; cx.clearRect(0,0,CW,CH); } }); }
  function boom(x, y, n, cols, power){ if(!cv) return; fx(); for(var i=0;i<n;i++){ var a = Math.random()*6.283, s = power*(.3+Math.random()*.7); ps.push({x:x, y:y, vx:Math.cos(a)*s, vy:Math.sin(a)*s, g:.08, d:.965, r:1.6+Math.random()*2.6, c:cols[i%cols.length], life:1, k:.012+Math.random()*.01}); } loop(); }
  function confetti(ms, cols){ if(!cv) return; fx(); var end = Date.now()+ms; (function drop(){ if(Date.now()>end || !B.id) return; for(var i=0;i<8;i++) ps.push({x:Math.random()*CW, y:-10, vx:(Math.random()-.5)*1.6, vy:2+Math.random()*3, g:.05, d:1, r:3+Math.random()*4, c:cols[i%cols.length], life:1, k:.006, rect:true, rot:Math.random()*6, vr:(Math.random()-.5)*.3}); loop(); later(drop, 70); })(); }
  function flash(){ var a = document.getElementById('arena'), f = document.createElement('div'); f.className = 'aflash'; a.appendChild(f); setTimeout(function(){ f.remove(); }, 600); }

  /* ------------------------------------------------------------ the arena */
  function el(id){ return document.getElementById(id); }
  function open(id){
    if(B.id===id) return; var a = el('arena');
    if(!a){ a = document.createElement('div'); a.id = 'arena'; a.innerHTML = '<div class="rays"></div><div class="agrid"></div><canvas></canvas><div class="ahd"><div><b>BATTLE <em>ARENA</em></b><small id="a_sub"></small></div><button class="x" id="a_x"></button></div><div class="pot"><span id="a_pot"></span></div><div class="astrip" id="a_strip"></div><div class="abody" id="a_body"></div><div class="afoot" id="a_foot"></div>'; document.body.appendChild(a); cv = a.querySelector('canvas'); }
    H.closeSheet(); a.classList.add('on'); S.busy = true; B.id = id; B.scene = ''; B.st = null; B.live = {}; clearT();
    el('a_body').innerHTML = '<div class="spin" style="margin:0 auto"></div>'; el('a_foot').innerHTML = ''; el('a_strip').innerHTML = ''; el('a_x').style.display = 'none';
    try{ Reveal.unlock(); }catch(e){} tick();
  }
  function close(tab){
    clearTimeout(B.poll); clearT(); B.id = null; B.scene = ''; var a = el('arena'); if(a) a.classList.remove('on'); S.busy = false;
    if(tab) S.tab = tab; B.sig = ''; H.refresh(true); if(S.tab==='battle') loadHome();
  }
  async function tick(){
    clearTimeout(B.poll); if(!B.id) return; var id = B.id;
    var r = await rpc('rips_battle_state', {p_token:S.token, p_battle:id}); if(B.id!==id) return;
    if(r && r.ok && r.battle){ B.st = r.battle; B.off = Date.parse(r.battle.now) - Date.now(); try{ render(); }catch(e){ console.error(e); } }
    else if(r && r.error && r.error!=='No connection.' && !/reach the server/.test(r.error)){ toast(r.error==='auth' ? 'Sign in again.' : r.error); close(); return; }
    B.poll = setTimeout(tick, 900);
  }
  document.addEventListener('visibilitychange', function(){ if(!document.hidden && B.id) tick(); });
  function me(b){ return b.players.find(function(p){ return p.me; }); }
  function by(b, seat){ return b.players.find(function(p){ return p.seat===Number(seat); }); }
  function cols(n){ return n<=2 ? 2 : n<=4 ? 2 : n<=6 ? 3 : n<=8 ? 4 : 5; }
  function strip(b, winSeat){ el('a_strip').innerHTML = b.players.map(function(p){ return '<div class="pp'+(p.alive?'':' gone')+(p.me?' me':'')+(winSeat===p.seat?' win':'')+'"><div class="av" style="--h:'+hue(p.seat)+'">'+esc(ini(p.name))+'</div><span>'+esc(p.me?'You':p.name)+'</span></div>'; }).join(''); }
  function timer(until, total){ var left = Math.max(0, new Date(until).getTime() - now()); return '<div class="atimer"><i style="transform:scaleX('+Math.min(1, left/total).toFixed(3)+');transition:transform '+Math.round(left)+'ms linear" data-tm="1"></i></div>'; }
  function runTimers(root){ requestAnimationFrame(function(){ requestAnimationFrame(function(){ root.querySelectorAll('[data-tm]').forEach(function(i){ i.style.transform = 'scaleX(0)'; }); }); }); }

  function render(){
    var b = B.st, tb = b.tb, key = b.status==='open' || b.status==='ready' ? 'lobby' : b.status==='reveal' ? 'reveal' : b.status==='tiebreak' ? tb.kind+':'+tb.round+':'+(tb.result?'r':'c') : b.status;
    el('a_sub').textContent = b.game+' · '+b.size+' players · '+money(b.price_cents)+' buy-in';
    el('a_pot').textContent = 'WINNER TAKES ALL · '+b.size+' CARDS';
    if(key!==B.scene){ clearT(); B.scene = key; B.live = {}; (SCENES[key.split(':')[0]+(key.indexOf(':r')>0?'R':'')] || SCENES.lobby).build(b); }
    var sc = SCENES[key.split(':')[0]+(key.indexOf(':r')>0?'R':'')]; if(sc && sc.update) sc.update(b);
    var x = el('a_x'), m = me(b), canGo = b.status==='done' || b.status==='cancelled' || (b.status==='tiebreak' && m && !m.alive);
    x.style.display = (b.status==='open' || b.status==='ready' || canGo) ? '' : 'none'; x.textContent = canGo ? 'Close' : 'Leave';
    x.onclick = canGo ? function(){ close(); } : leave;
  }
  async function leave(){ if(!confirm('Leave this match? Your buy-in is refunded.')) return; var r = await rpc('rips_battle_leave', {p_token:S.token, p_battle:B.id}); if(r && r.ok){ toast('You left the match. Buy-in refunded.'); close(); } else toast((r&&r.error)||'Could not leave.'); }

  var SCENES = {};
  /* ---- lobby ---- */
  SCENES.lobby = { build:function(b){ el('a_strip').innerHTML = '';
      el('a_body').innerHTML = '<div class="atitle">'+b.size+'-PLAYER BATTLE</div><div class="asub" id="l_sub"></div><div class="seats" id="l_seats" style="--cols:'+cols(b.size)+'"></div>'; el('a_foot').innerHTML = ''; },
    update:function(b){
      var m = me(b), full = b.status==='ready', sig = JSON.stringify(b.players.map(function(p){ return [p.seat, p.ready, p.away]; }))+b.status;
      if(sig!==B.live.sig){
        var had = B.live.n||0, first = B.live.sig===undefined; B.live.sig = sig; B.live.n = b.players.length; if(!first && b.players.length>had){ snd('pop'); buzz(20); }
        var st = el('l_seats'); st.classList.toggle('still', !first); var h = '';
        for(var i=1;i<=b.size;i++){ var p = by(b, i);
          h += p ? '<div class="seat'+(p.me?' me':'')+(p.ready?' rdy':'')+'" style="--i:'+i+'"><div class="av" style="--h:'+hue(i)+'">'+esc(ini(p.name))+'</div><div class="pn">'+esc(p.me?'You':p.name)+'</div><div class="stt">'+(p.ready?'READY':full?(p.away?'AWAY':'NOT READY'):'IN')+'</div></div>'
                 : '<div class="seat vacant" style="--i:'+i+'"><div class="av">?</div><div class="pn">Searching…</div><div class="stt">OPEN SEAT</div></div>'; }
        st.innerHTML = h;
        el('l_sub').textContent = full ? 'The match is full. Everyone press READY to pull.' : b.players.length+' of '+b.size+' players are in. The battle starts when every seat is filled.';
        var f = '';
        if(full){ if(!B.live.full){ B.live.full = true; snd('tell'); buzz([60,40,60]); }
          f = timer(b.ready_deadline, 90000)+(m && m.ready ? '<button class="abtn" disabled>READY ✓ waiting for the others</button>' : '<button class="abtn red pulse" id="l_ready">I AM READY. PULL!</button>')+'<div class="asub" style="font-size:12px">Anyone not ready in time is refunded and their seat reopens.</div>'; }
        else { B.live.full = false; f = (S.me && S.me.is_test ? '<button class="abtn ghost" id="l_bots">Fill the empty seats with practice opponents (test only)</button>' : '')+'<div class="asub" style="font-size:12px">Keep this screen open. You can leave and get your buy-in back any time before the cards are pulled.</div>'; }
        el('a_foot').innerHTML = f; runTimers(el('a_foot'));
        var rb = el('l_ready'); if(rb) rb.onclick = async function(){ rb.disabled = true; snd('pick'); buzz(30); var r = await rpc('rips_battle_ready', {p_token:S.token, p_battle:B.id}); if(r && r.ok && r.battle){ B.st = r.battle; render(); } else rb.disabled = false; };
        var bb = el('l_bots'); if(bb) bb.onclick = async function(){ bb.disabled = true; await rpc('rips_battle_bots', {p_token:S.token, p_battle:B.id}); tick(); };
      }
    } };
  /* ---- everyone pulls at once ---- */
  SCENES.reveal = { build:function(b){
      el('a_strip').innerHTML = ''; el('a_foot').innerHTML = '';
      var top = Math.max.apply(null, b.players.map(function(p){ return p.card ? p.card.value_cents : 0; })), nTop = b.players.filter(function(p){ return p.card && p.card.value_cents===top; }).length;
      el('a_body').innerHTML = '<div id="r_head" style="min-height:100px;display:grid;place-items:center"></div><div class="bcards" style="--cols:'+cols(b.size)+'">'+b.players.map(function(p, i){ var c = p.card||{};
        return '<div class="bcard shake'+(p.me?' me':'')+'" data-seat="'+p.seat+'" style="--i:'+i+';--tc:'+(TC[c.tier]||'#fff')+'"><div class="fl"><div class="f"><img src="'+esc(c.photo_url||'')+'" alt=""></div><div class="cb"><img src="logo.svg?v=2" alt=""></div></div><div class="who">'+esc(p.me?'You':p.name)+'</div><div class="val" data-v="'+(c.value_cents||0)+'">$0.00</div></div>'; }).join('')+'</div>';
      var head = el('r_head'), e = now() - new Date(b.started_at).getTime(), cards = [].slice.call(document.querySelectorAll('.bcard'));
      function at(t, fn){ if(e>=t+400) fn(true); else later(function(){ fn(false); }, t-e); }
      [3,2,1].forEach(function(n, i){ at(300+i*1000, function(late){ if(late) return; head.innerHTML = '<div class="count" style="font-size:96px">'+n+'</div>'; snd('wheelTick'); buzz(15); }); });
      at(3300, function(late){ head.innerHTML = '<div class="atitle">BATTLE!</div>'; if(!late){ flash(); snd('whoosh'); buzz(60); } });
      at(4000, function(late){ cards.forEach(function(c){ c.classList.remove('shake'); c.classList.add('open'); }); if(!late){ snd('burst'); buzz([40,30,80]); cards.forEach(function(c){ var r = c.getBoundingClientRect(), a = el('arena').getBoundingClientRect(); boom(r.left+r.width/2-a.left, r.top+r.height/2-a.top, 26, ['#fff', getComputedStyle(c).getPropertyValue('--tc').trim()||'#ff5d7e', '#ffc83d'], 7); }); } });
      at(4500, function(late){ cards.forEach(function(c){ var v = c.querySelector('.val'), to = Number(v.dataset.v), t0 = performance.now(), dur = late ? 1 : 1100; (function up(t){ var p = Math.min(1, (t-t0)/dur); v.textContent = money(Math.round(to*(1-Math.pow(1-p, 3)))); if(p<1 && B.scene==='reveal') requestAnimationFrame(up); else v.textContent = money(to); })(t0); }); if(!late) snd('riffle'); });
      at(6200, function(late){ cards.forEach(function(c){ var p = by(b, c.dataset.seat); c.classList.add(p.card && p.card.value_cents===top ? 'best' : 'lost'); });
        head.innerHTML = nTop>1 ? '<div class="atitle">'+(nTop===2?'IT IS A TIE!':nTop+'-WAY TIE!')+'</div>' : '<div class="atitle au">'+esc((function(){ var w = b.players.find(function(p){ return p.card && p.card.value_cents===top; }); return w.me ? 'YOU WIN!' : w.name.toUpperCase()+' WINS!'; })())+'</div>';
        if(!late){ snd('win', nTop>1 ? 1 : 2); buzz([30,50,30,50,60]); }
        el('a_foot').innerHTML = '<div class="asub">'+(nTop>1 ? (nTop===2 ? 'Two players tied. Rock paper scissors decides it.' : nTop+' players tied. They draw straws: shortest is out.') : 'Highest card takes all '+b.size+' cards.')+'</div>'; });
    } };
  /* ---- straws: choosing ---- */
  SCENES.straws = { build:function(b){
      var tb = b.tb, n = tb.straws, r = rng(b.id*131+tb.round*17), m = me(b), mine = m && m.alive; strip(b); snd('tell'); buzz(40);
      el('a_body').innerHTML = '<div class="atitle">DRAW STRAWS</div><div class="asub">'+(mine ? 'You are tied for the win. Pick a straw. <b>Shortest straw is OUT.</b>' : 'The tied players are drawing straws. Shortest is out.')+'</div><div class="cup" id="s_cup">'+
        Array.apply(null, Array(n)).map(function(_, i){ var hgt = 96+Math.round(r()*86); return '<div class="straw" data-s="'+i+'" style="--i:'+i+';--h:'+((i*67+20)%360)+';left:'+(18+64*(n===1?.5:i/(n-1)))+'%;height:'+hgt+'px"><i></i></div>'; }).join('')+'<div class="mug">PICK ONE</div></div>';
      el('a_foot').innerHTML = timer(tb.deadline, 20000)+'<div class="asub" style="font-size:12px">How long a straw looks here means nothing. The real lengths are random and measured after everyone has picked.</div>'; runTimers(el('a_foot'));
      document.querySelectorAll('.straw').forEach(function(s){ s.onclick = async function(){ var st = B.st, mm = me(st); if(!mm || !mm.alive || mm.picked || B.live.sent || s.classList.contains('taken')) return; B.live.sent = true; snd('pick'); buzz(25); s.classList.add('mine');
        var q = await rpc('rips_battle_pick', {p_token:S.token, p_battle:B.id, p_pick:s.dataset.s}); if(q && q.ok && q.battle){ B.st = q.battle; render(); } else { B.live.sent = false; s.classList.remove('mine'); toast((q&&q.error)||'Pick again.'); tick(); } }; });
    },
    update:function(b){ var m = me(b), mine = m && m.alive && !m.picked, taken = b.tb.taken||[];
      document.querySelectorAll('.straw').forEach(function(s){ var i = Number(s.dataset.s), isMine = m && m.pick!=null && Number(m.pick)===i, tk = taken.indexOf(i)>=0;
        s.classList.toggle('mine', !!isMine); s.classList.toggle('taken', tk && !isMine); s.classList.toggle('can', !!mine && !tk); s.querySelector('i').textContent = isMine ? 'YOURS' : tk ? 'TAKEN' : ''; });
      var mug = document.querySelector('.cup .mug'); if(mug) mug.textContent = m && m.alive ? (m.picked ? 'LOCKED IN' : 'PICK ONE') : taken.length+' PICKED'; } };
  /* ---- straws: the measurement ---- */
  SCENES.strawsR = { build:function(b){
      var res = b.tb.result, out = by(b, res.out), seats = Object.keys(res.straws).map(Number).sort(function(a, c){ return a-c; });
      var before = JSON.parse(JSON.stringify(b)); by(before, res.out).alive = true; strip(before);
      el('a_body').innerHTML = '<div class="atitle" id="m_t">MEASURING…</div><div class="asub">Real lengths, in inches. Shortest is out.</div><div class="ruler">'+seats.map(function(s){ var p = by(b, s), L = res.straws[s].len;
        return '<div class="rl" data-seat="'+s+'" data-len="'+L+'" style="--h:'+((res.straws[s].straw*67+20)%360)+'"><div class="pn">'+esc(p.me?'You':p.name)+'</div><div class="tr"><div class="sbar"></div></div><div class="in">0.0"</div></div>'; }).join('')+'</div>';
      el('a_foot').innerHTML = ''; snd('riffle');
      requestAnimationFrame(function(){ requestAnimationFrame(function(){ document.querySelectorAll('.rl').forEach(function(r){ var L = Number(r.dataset.len); r.querySelector('.sbar').style.width = L+'%'; var lab = r.querySelector('.in'), t0 = performance.now(); (function up(t){ var p = Math.min(1, (t-t0)/1600); lab.textContent = (L/10*(1-Math.pow(1-p, 3))).toFixed(1)+'"'; if(p<1) requestAnimationFrame(up); })(t0); }); }); });
      later(function(){ var r = document.querySelector('.rl[data-seat="'+res.out+'"]'); if(r) r.classList.add('short'); el('m_t').outerHTML = '<div class="atitle" id="m_t">'+(out.me ? 'YOU ARE OUT!' : esc(out.name.toUpperCase())+' IS OUT!')+'</div>'; snd('crack', 1); buzz([80,40,80]); strip(b);
        el('a_foot').innerHTML = '<div class="asub">'+(out.me ? 'Shortest straw. You are eliminated.' : 'Shortest straw at '+(res.straws[res.out].len/10).toFixed(1)+' inches.')+'</div>'; }, 2300);
    } };
  /* ---- rock paper scissors: choosing ---- */
  function fighters(b){ var f = b.players.filter(function(p){ return p.alive || p.out==='rps'; }).filter(function(p){ return b.tb.result ? b.tb.result.picks[p.seat]!==undefined : p.alive; }); f.sort(function(a, c){ return (c.me?1:0)-(a.me?1:0) || a.seat-c.seat; }); return f; }
  function ftr(p, side, score, hand, lock){ return '<div class="ftr '+side+(p.me?' me':'')+'" data-seat="'+p.seat+'"><div class="av" style="--h:'+hue(p.seat)+'">'+esc(ini(p.name))+'</div><div class="pn">'+esc(p.me?'You':p.name)+'</div><div class="pips">'+[0,1,2].map(function(i){ return '<i class="'+(i<score?'on':'')+'"></i>'; }).join('')+'</div><div class="hand">'+hand+'</div><div class="lock">'+lock+'</div></div>'; }
  SCENES.rps = { build:function(b){
      var f = fighters(b), m = me(b), mine = m && m.alive; strip(b); if(b.tb.round===1){ snd('tell'); buzz(40); }
      el('a_body').innerHTML = '<div class="atitle" style="font-size:clamp(24px,7.4vw,40px)">ROCK · PAPER · SCISSORS</div><div class="asub">First to 3 wins every card. Throw '+b.tb.round+'.</div><div class="rps">'+ftr(f[0], 'l', f[0].score, '✊', '')+'<div class="vs">VS</div>'+ftr(f[1], 'r', f[1].score, '✊', '')+'</div>';
      el('a_foot').innerHTML = (mine ? '<div class="rpsbtns">'+['rock','paper','scissors'].map(function(k){ return '<button data-k="'+k+'">'+HANDS[k]+'<small>'+k.toUpperCase()+'</small></button>'; }).join('')+'</div>' : '<div class="asub">Watching the tie-break…</div>')+timer(b.tb.deadline, 20000)+'<div class="asub" style="font-size:12px">'+(mine ? 'Your choice stays hidden until you have both chosen.' : '')+'</div>'; runTimers(el('a_foot'));
      document.querySelectorAll('.rpsbtns button').forEach(function(x){ x.onclick = async function(){ var mm = me(B.st); if(!mm || mm.picked || B.live.sent) return; B.live.sent = true; snd('pick'); buzz(25); x.classList.add('on');
        var q = await rpc('rips_battle_pick', {p_token:S.token, p_battle:B.id, p_pick:x.dataset.k}); if(q && q.ok && q.battle){ B.st = q.battle; render(); } else { B.live.sent = false; x.classList.remove('on'); tick(); } }; });
    },
    update:function(b){ b.players.forEach(function(p){ var n = document.querySelector('.ftr[data-seat="'+p.seat+'"]'); if(!n) return; var l = n.querySelector('.lock'); l.textContent = p.picked ? 'LOCKED IN' : p.away ? 'AWAY…' : 'CHOOSING…'; l.classList.toggle('in', !!p.picked); if(p.me && p.pick){ n.querySelector('.hand').textContent = HANDS[p.pick]; document.querySelectorAll('.rpsbtns button').forEach(function(x){ x.classList.toggle('on', x.dataset.k===p.pick); x.disabled = true; }); } }); } };
  /* ---- rock paper scissors: the throw ---- */
  SCENES.rpsR = { build:function(b){
      var res = b.tb.result, f = fighters(b), w = res.win; strip(b);
      el('a_body').innerHTML = '<div class="atitle" id="m_t" style="font-size:clamp(24px,7.4vw,40px)">ROCK… PAPER… SCISSORS…</div><div class="rps">'+f.map(function(p, i){ return (i?'<div class="vs">VS</div>':'')+ftr(p, i?'r':'l', p.score-(w===p.seat?1:0), '✊', ''); }).join('')+'</div>';
      el('a_foot').innerHTML = ''; document.querySelectorAll('.ftr .hand').forEach(function(h){ h.classList.add('pump'); }); [0,420,840].forEach(function(t){ later(function(){ snd('wheelTick'); buzz(12); }, t); });
      later(function(){ f.forEach(function(p){ var n = document.querySelector('.ftr[data-seat="'+p.seat+'"]'), h = n.querySelector('.hand'); h.classList.remove('pump'); h.textContent = HANDS[res.picks[p.seat]]; if(w!=null) h.classList.add(w===p.seat ? 'winp' : 'losep');
          if(w===p.seat){ var pip = n.querySelectorAll('.pips i')[p.score-1]; if(pip) pip.classList.add('on'); var r = h.getBoundingClientRect(), a = el('arena').getBoundingClientRect(); boom(r.left+r.width/2-a.left, r.top+r.height/2-a.top, 40, ['#ffc83d','#fff','#ff5d7e'], 8); } });
        var wp = w!=null ? by(b, w) : null, lp = w!=null ? f.find(function(p){ return p.seat!==w; }) : null;
        el('m_t').outerHTML = '<div class="atitle'+(w!=null?' au':'')+'" id="m_t" style="font-size:clamp(24px,7.4vw,40px)">'+(w==null ? 'DRAW! THROW AGAIN' : res.picks[w].toUpperCase()+' BEATS '+res.picks[lp.seat].toUpperCase())+'</div>';
        el('a_foot').innerHTML = '<div class="asub">'+(w==null ? 'Same throw. Nobody scores.' : (wp.me ? 'You take' : esc(wp.name)+' takes')+' the point: '+f.map(function(p){ return p.score; }).join(' – '))+'</div>';
        snd(w==null ? 'click' : 'smash', 1); if(w!=null){ snd('pop'); flash(); } buzz(w==null ? 30 : [60,30,90]); }, 1300);
    } };
  /* ---- winner takes all ---- */
  SCENES.done = { build:function(b){
      var w = by(b, b.winner_seat), m = me(b), won = m && m.seat===b.winner_seat, cards = b.players.filter(function(p){ return p.card; }).map(function(p){ return p.card; }).sort(function(a, c){ return a.value_cents-c.value_cents; });
      var total = cards.reduce(function(a, c){ return a+c.value_cents; }, 0), back = cards.reduce(function(a, c){ return a+c.buyback_cents; }, 0), ff = b.players.filter(function(p){ return p.out==='forfeit'; }); strip(b, b.winner_seat);
      el('a_body').innerHTML = '<div class="crown">👑</div><div class="wav" style="--h:'+hue(w.seat)+'">'+esc(ini(w.name))+'</div><div class="atitle au">'+(won ? 'YOU WIN IT ALL!' : esc(w.name.toUpperCase())+' TAKES IT ALL')+'</div>'+
        '<div class="fan">'+cards.map(function(c, i){ return '<div style="--i:'+i+';--mid:'+((cards.length-1)/2)+';--tc:'+TC[c.tier]+'"><img src="'+esc(c.photo_url)+'" alt=""></div>'; }).join('')+'</div><div class="wtot" id="w_tot">$0.00</div><div class="asub">'+cards.length+' cards · winner takes all</div>'+
        (ff.length ? '<div class="asub" style="font-size:12px">'+esc(ff.map(function(p){ return p.me?'You':p.name; }).join(', '))+' left the tie-break and forfeited.</div>' : '');
      var tot = el('w_tot'), t0 = performance.now(); (function up(t){ var p = Math.min(1, (t-t0-700)/1400); if(p>0) tot.textContent = money(Math.round(total*(1-Math.pow(1-p, 3)))); if(p<1 && B.scene==='done') requestAnimationFrame(up); })(t0);
      el('a_foot').innerHTML = (won ? '<div class="asub">All '+cards.length+' cards are yours. Keep them, or sell them back for '+money(back)+' in credits.</div><button class="abtn" id="w_cards">Go to my cards</button>' : '<div class="asub">'+(m ? 'You leave with nothing this time. That is the battle.' : '')+'</div>')+'<button class="abtn '+(won?'ghost':'red')+'" id="w_again">'+(won?'Back to the arena':'Battle again')+'</button>';
      var wc = el('w_cards'); if(wc) wc.onclick = function(){ close('cards'); }; el('w_again').onclick = function(){ close('battle'); };
      flash(); snd('burst'); later(function(){ snd('win', won ? 3 : 1); }, 500); buzz(won ? [60,40,60,40,60,40,200] : [40]);
      fx(); var cl = ['#ffc83d','#fff3c4','#ff5d7e','#ffffff','#ff9d2e'];
      for(var i=0;i<(won?14:5);i++) (function(i){ later(function(){ if(B.scene!=='done') return; boom(CW*(.12+Math.random()*.76), CH*(.12+Math.random()*.4), 70, cl, 10); snd('pop'); }, 300+i*380); })(i);
      if(won) later(function(){ confetti(6000, cl); }, 400);
    } };
  SCENES.cancelled = { build:function(b){ el('a_strip').innerHTML = ''; el('a_body').innerHTML = '<div class="atitle">MATCH CANCELLED</div><div class="asub">'+esc(b.note && b.note!=='empty' ? b.note : 'This match was closed. Any buy-in was refunded.')+'</div>'; el('a_foot').innerHTML = '<button class="abtn red" id="w_again">Back to the arena</button>'; el('w_again').onclick = function(){ close('battle'); }; } };

  /* the main app tells us when the customer is in a battle (so a full lobby pulls them in from any tab) */
  function notice(info){ if(!info || B.id || document.getElementById('stage').classList.contains('on')) return; if(info.status!=='open') open(info.id); }
  window.HRBattle = { home:home, open:open, notice:notice, B:B };
})();
