/* House Rips — staff side. There is no sign-in form here on purpose: it uses the staff
   sign-in already saved by the House of Cards app on this device, and every action is
   re-checked on the server. */
(function(){
  'use strict';
  var CFG = window.HOC_CONFIG||{}, BASE = (CFG.SUPABASE_URL||'').replace(/\/$/,''), KEY = CFG.SUPABASE_ANON_KEY||'';
  var app = document.getElementById('app');
  var TC = { floor:'#7f8db3', mid:'#3fc7ff', legendary:'#b46bff', grand:'#ffc83d' }, TL = { floor:'Floor', mid:'Mid Tier', legendary:'Legendary', grand:'Grand (grail)' };
  var TIERS = ['grand','legendary','mid','floor'], METHODS = [['cash','Cash'],['cashapp','Cash App'],['venmo','Venmo'],['paypal','PayPal'],['zelle','Zelle'],['square','Square']];
  var REVEALS = [['reel','Reel'],['wheel','Wheel'],['pick','Pick a Card'],['vault','Vault'],['rip','Rip']];
  var A = { cred:null, tab:'queue', data:null, game:null, sig:'', busy:false, custs:null, custQ:'', seen:{}, seenF:{} };
  try{ A.cred = JSON.parse(localStorage.getItem('hoc_savedstaff')||'null'); }catch(e){}
  if(/^#(queue|packs|pool|customers|ads|settings)$/.test(location.hash)) A.tab = location.hash.slice(1);   // e.g. coming back from "View as customer"

  function esc(s){ return String(s==null?'':s).replace(/[&<>"']/g, function(c){ return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]; }); }
  function money(c){ c = Math.round(Number(c)||0); var n = Math.abs(c); return (c<0?'-':'')+'$'+Math.floor(n/100).toLocaleString('en-US')+'.'+String(n%100).padStart(2,'0'); }
  function pct(f){ var p = f*100; if(p<=0) return '0%'; if(p>=10) return p.toFixed(1)+'%'; if(p>=1) return p.toFixed(2)+'%'; if(p>=0.01) return p.toFixed(3)+'%'; return p.toFixed(4)+'%'; }
  function cents(v){ var n = Math.round(parseFloat(String(v).replace(/[^0-9.]/g,''))*100); return isFinite(n) ? n : 0; }
  function phone(p){ return String(p||'').replace(/^(\d{3})(\d{3})(\d{4})$/, '($1) $2-$3'); }
  function toast(t){ var e = document.getElementById('toast'); e.textContent = t; e.classList.add('on'); clearTimeout(toast._t); toast._t = setTimeout(function(){ e.classList.remove('on'); }, 2800); }
  function img(u){ return u ? '<img src="'+esc(u)+'" alt="" loading="lazy">' : ''; }
  async function rpc(fn, args){
    args = Object.assign({ p_user:A.cred.u, p_pass:A.cred.pw }, args||{});
    try{ var r = await fetch(BASE+'/rest/v1/rpc/'+fn, { method:'POST', headers:{ apikey:KEY, Authorization:'Bearer '+KEY, 'Content-Type':'application/json' }, body:JSON.stringify(args) });
      if(!r.ok) return { ok:false, error:'Could not reach the server ('+r.status+').' }; return await r.json();
    }catch(e){ return { ok:false, error:'No connection.' }; }
  }
  async function compress(file, maxDim){
    try{
      var b = await createImageBitmap(file), sc = Math.min(1, maxDim/Math.max(b.width,b.height));
      var c = document.createElement('canvas'); c.width = Math.round(b.width*sc); c.height = Math.round(b.height*sc); c.getContext('2d').drawImage(b,0,0,c.width,c.height);
      var blob = await new Promise(function(res){ c.toBlob(res, 'image/jpeg', .84); }); return blob && blob.size<file.size ? blob : file;
    }catch(e){ return file; }
  }
  async function upload(file, maxDim){
    var f = /png$/i.test(file.type) && maxDim>1000 ? file : await compress(file, maxDim), ext = f===file ? ((file.name||'').split('.').pop()||'jpg').toLowerCase().replace(/[^a-z0-9]/g,'') : 'jpg';
    var path = 'rips-'+Date.now()+'-'+Math.random().toString(36).slice(2,8)+'.'+ext;
    try{ var r = await fetch(BASE+'/storage/v1/object/show-media/'+path, { method:'POST', headers:{ apikey:KEY, Authorization:'Bearer '+KEY, 'Content-Type':f.type||'image/jpeg', 'x-upsert':'true' }, body:f });
      if(!r.ok){ toast('Upload failed ('+r.status+')'); return null; } return BASE+'/storage/v1/object/public/show-media/'+path;
    }catch(e){ toast('Upload failed'); return null; }
  }
  function pickFile(camera){ return new Promise(function(res){ var i = document.createElement('input'); i.type = 'file'; i.accept = 'image/*'; if(camera) i.capture = 'environment'; i.onchange = function(){ res(i.files[0]||null); }; i.click(); }); }
  async function sendReminders(){ try{ var r = await fetch(BASE+'/functions/v1/rips-reminders', { method:'POST', headers:{ apikey:KEY, Authorization:'Bearer '+KEY, 'Content-Type':'application/json' }, body:'{}' }); return r.ok ? await r.json() : null; }catch(e){ return null; } }
  function modal(html){ closeModal(); var m = document.createElement('div'); m.className = 'modal'; m.innerHTML = '<div>'+html+'</div>'; document.body.appendChild(m); A.busy = true; m.addEventListener('pointerdown', function(e){ if(e.target===m) closeModal(); }); return m; }
  function closeModal(){ var m = document.querySelector('.modal'); if(m){ m.remove(); A.busy = false; } }
  function isPoke(g){ var c = A.data.categories.find(function(k){ return String(k.id)===String(g.category_id); }); return !!(c && /pok[eé]mon/i.test(c.name)); }
  function game(id){ return A.data.games.find(function(g){ return String(g.id)===String(id); }); }

  /* ---------------------------------------------------------------- load + poll */
  var timer = null;
  function noAccess(msg){ app.innerHTML = '<div class="empty" style="padding-top:80px"><h2 style="color:var(--ink)">Staff only</h2><p>'+esc(msg)+'</p><p><a class="btn gold" style="text-decoration:none;display:inline-block" href="./">Open House of Cards</a></p></div>'; }
  async function load(force){
    var r = await rpc('rips_staff_state');
    if(r && r.error==='auth'){ noAccess('Sign in to the staff area in the House of Cards app on this device, then come back.'); return; }
    if(!r || !r.ok){ if(!A.data) app.innerHTML = '<div class="empty" style="padding-top:80px">'+esc((r&&r.error)||'Could not load.')+'<br><br><button class="btn" onclick="location.reload()">Try again</button></div>'; schedule(); return; }
    var fresh = r.requests.filter(function(q){ return !A.seen[q.id]; }); r.requests.forEach(function(q){ A.seen[q.id] = 1; });
    if(A.data && fresh.length) alertNew(fresh[0]);
    var ff = (r.features||[]).filter(function(f){ return !A.seenF[f.id]; }); (r.features||[]).forEach(function(f){ A.seenF[f.id] = 1; });
    if(A.data && ff.length) toast('New feature request from '+ff[0].customer);
    A.data = r;
    var sig = JSON.stringify(r), typing = document.activeElement && /INPUT|SELECT/.test(document.activeElement.tagName) && app.contains(document.activeElement);
    if(force || (sig!==A.sig && !A.busy && !typing && !A.sliding && A.tab!=='ads' && A.tab!=='pool')){ A.sig = sig; paint(); }
    schedule();
  }
  function schedule(){ clearTimeout(timer); timer = setTimeout(function(){ if(document.hidden) schedule(); else load(false); }, 4000); }
  document.addEventListener('visibilitychange', function(){ if(!document.hidden && A.cred) load(false); });
  function alertNew(q){
    toast((q.kind==='ship' ? 'Shipping payment' : q.kind==='add' ? 'Add funds' : 'Cash out')+' request: '+q.customer+' '+money(q.amount_cents));
    try{ if(navigator.vibrate) navigator.vibrate([120,80,120]); }catch(e){}
    try{ var ac = new (window.AudioContext||window.webkitAudioContext)(), o = ac.createOscillator(), g = ac.createGain(); o.frequency.value = 880; o.connect(g); g.connect(ac.destination); g.gain.setValueAtTime(.15, ac.currentTime); g.gain.exponentialRampToValueAtTime(.001, ac.currentTime+.5); o.start(); o.stop(ac.currentTime+.5); }catch(e){}
  }

  /* ---------------------------------------------------------------- shell */
  function paint(){
    var d = A.data, nq = d.requests.length + d.handover.length + (d.features||[]).length + (d.ship_orders||[]).filter(function(o){ return o.status==='pending_shipment'; }).length, y = window.scrollY;
    var h = '<div class="top"><h1><img src="houserips/logo.svg?v=2" alt="" style="width:38px;height:38px;margin:-5px 0 -5px -5px">House Rips · Staff <a href="./">‹ App</a></h1><div class="tabs">'+[['queue','Queue'],['packs','Packs'],['pool','Pool'],['customers','People'],['ads','Ads'],['settings','Settings']].map(function(t){ return '<button data-t="'+t[0]+'" class="'+(A.tab===t[0]?'on':'')+'">'+t[1]+(t[0]==='queue'&&nq?'<span class="dot">'+nq+'</span>':'')+'</button>'; }).join('')+'</div></div><div id="body"></div>';
    app.innerHTML = h;
    app.querySelectorAll('.tabs button').forEach(function(b){ b.onclick = function(){ A.tab = b.dataset.t; A.game = null; paint(); window.scrollTo(0,0); if(A.tab==='customers') loadCusts(); if(A.tab==='ads') loadAds(); if(A.tab==='pool') loadPool(); }; });
    var b = document.getElementById('body');
    if(A.tab==='queue') paintQueue(b); else if(A.tab==='packs'){ if(A.game && game(A.game)) paintBuilder(b, game(A.game)); else paintPacks(b); } else if(A.tab==='customers') paintCusts(b); else if(A.tab==='ads') paintAds(b); else if(A.tab==='pool') paintPool(b); else paintSettings(b);
    window.scrollTo(0, y);
  }

  var CARRIERS = [['usps','USPS'],['ups','UPS'],['fedex','FedEx'],['other','Other']];
  function trackUrl(o){ var n = encodeURIComponent(o.tracking||''); return o.carrier==='usps' ? 'https://tools.usps.com/go/TrackConfirmAction?tLabels='+n : o.carrier==='ups' ? 'https://www.ups.com/track?tracknum='+n : o.carrier==='fedex' ? 'https://www.fedex.com/fedextrack/?trknbr='+n : 'https://www.google.com/search?q='+n; }
  function orderHtml(o, compact){ return '<div style="margin:8px 0;padding:10px;border-radius:10px;background:rgba(0,0,0,.25)"><b>'+esc(o.first_name+' '+o.last_name)+'</b><br><span style="user-select:all;-webkit-user-select:all">'+esc(o.addr1)+(o.addr2?', '+esc(o.addr2):'')+'<br>'+esc(o.city)+', '+esc(o.state)+' '+esc(o.zip)+'</span>'+
    '<div style="margin-top:8px">'+o.cards.map(function(c){ return '<div class="li" style="padding:6px 0"><div class="ph" style="width:34px;height:48px">'+img(c.photo_url)+'</div><div class="grow"><span class="pill" style="--tc:'+TC[c.tier]+'">'+TL[c.tier]+'</span> <b>'+money(c.value_cents)+'</b><br><small>'+esc(c.name||'Card')+(compact?' · shipping '+money(c.fee_cents):'')+'</small></div></div>'; }).join('')+'</div></div>'; }
  /* ---------------------------------------------------------------- queue */
  function paintQueue(b){
    var d = A.data, t = d.totals, h = '';
    h += '<div class="sec"><h2>Requests waiting '+(d.requests.length?'<span class="dot">'+d.requests.length+'</span>':'')+'</h2>'+(d.requests.length ? d.requests.map(function(q){
      var out = q.kind==='cashout', ord = q.kind==='ship' ? (d.ship_orders||[]).find(function(o){ return o.request_id===q.id; }) : null;
      return '<div class="req '+(out?'out':'')+'" data-req="'+q.id+'"><div class="row"><div class="grow"><b>'+esc(q.customer)+'</b> '+(q.is_test?'<span class="pill test">TEST</span>':'')+'<br><small class="note">'+(q.is_test?'Staff test account':phone(q.phone))+' · has '+money(q.credits_cents)+'</small></div><div style="text-align:right"><small class="note">'+(q.kind==='ship'?'SHIPPING PAYMENT':out?'CASH OUT':'ADD FUNDS')+'</small><div class="big">'+money(q.amount_cents)+'</div></div></div>'+
        (out ? '<div style="margin-top:8px;font-weight:800">Pay the customer '+money(q.amount_cents - q.fee_cents)+' <span class="note">(fee '+money(q.fee_cents)+')</span></div>' : q.via==='cashapp' ? '<div style="margin-top:8px;font-weight:800;color:#00d64f">Says they sent it by Cash App</div><div class="note">Open Cash App and check that '+money(q.amount_cents)+' arrived from this customer (their phone number should be in the note) before you confirm.</div>' : '<div style="margin-top:8px" class="note">Collect '+money(q.amount_cents)+' from the customer first.</div>')+
        (ord ? '<div class="note" style="margin-top:8px">For shipping order #'+ord.id+' ('+ord.cards.length+' card'+(ord.cards.length===1?'':'s')+'). The Cash App note should say Cards order '+ord.id+'. Confirming moves the order to Pending shipment.</div>'+orderHtml(ord, true) : '')+'<div class="note" style="margin-top:8px">'+(out?'How are you paying them?':'How did they pay?')+'</div><div class="chips">'+METHODS.map(function(m){ return '<button class="chip'+(q.via==='cashapp'&&m[0]==='cashapp'?' on':'')+'" data-m="'+m[0]+'">'+m[1]+'</button>'; }).join('')+'</div><div class="row"><button class="btn good grow" data-acc '+(q.via==='cashapp'?'':'disabled')+'>'+(q.via==='cashapp'?'Confirm payment received':'Accept')+'</button><button class="btn bad" data-deny>Deny</button></div></div>'; }).join('') : '<div class="empty">Nothing waiting. New requests pop up here on every staff device.</div>')+'</div>';
    var feats = d.features||[];
    h += '<div class="sec"><h2>Cards to hand over '+(d.handover.length?'<span class="dot">'+d.handover.length+'</span>':'')+'</h2>'+(d.handover.length ? d.handover.map(function(p){ return '<div class="li"><div class="ph">'+img(p.photo_url)+'</div><div class="grow"><b>'+esc(p.customer)+'</b> '+(p.is_test?'<span class="pill test">TEST</span>':'')+'<br><small>'+esc(p.name||'Card')+' · '+money(p.value_cents)+' · '+esc(p.game)+'</small></div><button class="btn good sm" data-del="'+p.id+'">Handed over</button></div>'; }).join('') : '<div class="empty">No cards waiting. Cards show here when a customer taps Redeem.</div>')+'</div>';
    var SO = (d.ship_orders||[]).filter(function(o){ return o.status!=='payment'; }), nship = SO.filter(function(o){ return o.status!=='delivered'; }).length;
    h += '<div class="sec"><h2>Shipments '+(nship?'<span class="dot">'+nship+'</span>':'')+'</h2>'+(SO.length ? ['pending_shipment','in_transit','delivered'].map(function(stt){ var L = SO.filter(function(o){ return o.status===stt; }); if(!L.length) return '';
        return '<div class="note" style="font-weight:800;letter-spacing:1px;margin:10px 0 6px;color:'+(stt==='pending_shipment'?'var(--gold)':stt==='in_transit'?'var(--good)':'var(--mute)')+'">'+(stt==='pending_shipment'?'PENDING SHIPMENT':stt==='in_transit'?'IN TRANSIT':'DELIVERED (LAST 14 DAYS)')+' · '+L.length+'</div>'+L.map(function(o){
          return '<div style="border:1px solid var(--line);border-radius:14px;padding:12px;margin-bottom:10px;background:var(--panel2)" data-ord="'+o.id+'"><div class="row"><div class="grow"><b>Order #'+o.id+' · '+esc(o.customer)+'</b> '+(o.is_test?'<span class="pill test">TEST</span>':'')+'<br><small class="note">'+phone(o.phone)+(o.email?' · '+esc(o.email):'')+' · shipping paid '+money(o.total_cents)+'</small></div></div>'+orderHtml(o, false)+
            (stt==='pending_shipment' ? '<div class="chips" style="margin-bottom:6px">'+CARRIERS.map(function(c){ return '<button class="chip'+((A.shipCar||{})[o.id]===c[0]?' on':'')+'" data-car="'+c[0]+'">'+c[1]+'</button>'; }).join('')+'</div><div class="row"><input data-trk value="'+esc((A.shipTrk||{})[o.id]||'')+'" placeholder="Tracking number" autocapitalize="characters" style="flex:1;min-width:0;padding:11px;border-radius:11px;background:var(--panel);border:1px solid var(--line)"><button class="btn good" data-shipgo>Mark shipped</button></div>'
             : stt==='in_transit' ? '<div class="row"><a class="btn grow" style="text-align:center;text-decoration:none" target="_blank" rel="noopener" href="'+esc(trackUrl(o))+'">Open tracking · '+esc(String(o.carrier||'').toUpperCase())+' '+esc(o.tracking||'')+'</a></div><div class="row" style="margin-top:8px"><button class="btn good grow" data-delv>Mark delivered</button><button class="btn sm" data-fix>Fix tracking</button></div>'
             : '<div class="note">Delivered '+new Date(o.delivered_at).toLocaleDateString()+' · '+esc(String(o.carrier||'').toUpperCase())+' '+esc(o.tracking||'')+'</div>')+'</div>'; }).join(''); }).join('') : '<div class="empty">No shipments. Orders show here once the shipping payment is confirmed.</div>')+'</div>';
    h += '<div class="sec"><h2>Feature requests '+(feats.length?'<span class="dot">'+feats.length+'</span>':'')+'</h2>'+(feats.length ? feats.map(function(f){ return '<div class="li" style="align-items:flex-start"><div class="grow"><b>'+esc(f.customer)+'</b> '+(f.is_test?'<span class="pill test">TEST</span>':'')+' <small>'+new Date(f.created_at).toLocaleDateString()+'</small><br>'+esc(f.body)+'</div><button class="btn sm" data-fd="'+f.id+'">Done</button></div>'; }).join('') : '<div class="empty">No new requests.</div>')+'</div>';
    h += '<button class="btn" id="q_log" style="width:100%;margin-bottom:12px">Review log: who accepted and denied</button>';
    h += '<div class="sec"><h2>Real money so far</h2><div class="kpis"><div class="kpi"><b>'+money(t.loaded_cents)+'</b><small>Credits sold</small></div><div class="kpi"><b>'+money(t.cashed_out_cents)+'</b><small>Paid out</small></div><div class="kpi"><b>'+money(t.fees_cents)+'</b><small>Cash-out fees</small></div><div class="kpi"><b>'+money(t.credits_owed_cents)+'</b><small>Credits customers hold</small></div><div class="kpi"><b>'+t.customers+'</b><small>Customers</small></div><div class="kpi"><b>'+(t.stored_cards||0)+'</b><small>Cards stored for customers</small></div>'+(t.overdue_cards>0?'<div class="kpi"><b style="color:var(--bad)">'+t.overdue_cards+'</b><small>Cards waiting to auto-sell</small></div>':'')+'<div class="kpi"><b>'+money(Number(t.loaded_cents)-Number(t.cashed_out_cents)-Number(t.credits_owed_cents))+'</b><small>Kept by the house</small></div></div><p class="note" style="margin:10px 0 0">"Credits customers hold" is money you still owe if they cash out. Test accounts are never counted.</p></div>';
    b.innerHTML = h;
    b.querySelectorAll('.req').forEach(function(el){
      var id = el.dataset.req, pre = el.querySelector('.chip.on'), method = pre ? pre.dataset.m : null, acc = el.querySelector('[data-acc]');
      el.querySelectorAll('.chip').forEach(function(c){ c.onclick = function(){ method = c.dataset.m; el.querySelectorAll('.chip').forEach(function(x){ x.classList.toggle('on', x===c); }); acc.disabled = false; }; });
      async function go(accept, reason){ acc.disabled = true; var args = {p_req:Number(id), p_accept:accept, p_method:method}; if(reason) args.p_reason = reason; var r = await rpc('rips_staff_request_resolve', args); toast(r && r.ok ? (accept?'Accepted':'Denied') : ((r&&r.error)||'Failed')); load(true); return r; }
      acc.onclick = function(){ if(method) go(true); };
      el.querySelector('[data-deny]').onclick = function(){
        var m = modal('<h3>Deny this request</h3><p class="note">Write why. The customer sees this, and it is saved with your name for other staff to review.</p><textarea id="dn_why" maxlength="300" placeholder="For example: no Cash App payment for this amount has arrived." style="width:100%;min-height:110px;padding:11px;border-radius:11px;background:var(--panel2);border:1px solid var(--line);color:inherit;font:inherit"></textarea><div class="row" style="margin-top:12px"><button class="btn grow" id="dn_cancel">Cancel</button><button class="btn bad grow" id="dn_go">Deny request</button></div>');
        m.querySelector('#dn_cancel').onclick = closeModal;
        m.querySelector('#dn_go').onclick = async function(){ var why = m.querySelector('#dn_why').value.trim(); if(why.length<3){ toast('Write why you are denying it'); return; } closeModal(); await go(false, why); };
      };
    });
    b.querySelectorAll('[data-ord]').forEach(function(el){ A.shipCar = A.shipCar||{}; A.shipTrk = A.shipTrk||{}; var oid = Number(el.dataset.ord), car = A.shipCar[oid]||null, o = (d.ship_orders||[]).find(function(x){ return x.id===oid; });
      el.querySelectorAll('[data-car]').forEach(function(c){ c.onclick = function(){ car = A.shipCar[oid] = c.dataset.car; el.querySelectorAll('[data-car]').forEach(function(x){ x.classList.toggle('on', x===c); }); }; });
      var trk = el.querySelector('[data-trk]'); if(trk){ trk.oninput = function(){ A.shipTrk[oid] = trk.value; }; }
      async function ship(carrier, number){ var r = await rpc('rips_staff_ship', {p_order:oid, p_action:'ship', p_carrier:carrier, p_tracking:number}); toast(r && r.ok ? 'Marked shipped. The customer can now see the tracking.' : ((r&&r.error)||'Failed')); if(r && r.ok){ delete A.shipCar[oid]; delete A.shipTrk[oid]; } load(true); }
      var sg = el.querySelector('[data-shipgo]'); if(sg) sg.onclick = function(){ if(!car){ toast('Choose the carrier'); return; } ship(car, trk.value); };
      var fx = el.querySelector('[data-fix]'); if(fx) fx.onclick = function(){ var n = prompt('Tracking number for order #'+oid, o.tracking||''); if(n==null) return; ship(o.carrier||'other', n); };
      var dv = el.querySelector('[data-delv]'); if(dv) dv.onclick = async function(){ if(!confirm('Mark order #'+oid+' as delivered? Only do this once tracking shows it arrived.')) return; dv.disabled = true; var r = await rpc('rips_staff_ship', {p_order:oid, p_action:'deliver'}); toast(r && r.ok ? 'Marked delivered' : ((r&&r.error)||'Failed')); load(true); }; });
    document.getElementById('q_log').onclick = openLog;
    b.querySelectorAll('[data-fd]').forEach(function(x){ x.onclick = async function(){ x.disabled = true; await rpc('rips_staff_feature_done', {p_id:Number(x.dataset.fd)}); load(true); }; });
    b.querySelectorAll('[data-del]').forEach(function(x){ x.onclick = async function(){ x.disabled = true; var r = await rpc('rips_staff_deliver', {p_pull:Number(x.dataset.del)}); toast(r && r.ok ? 'Marked handed over' : ((r&&r.error)||'Failed')); load(true); }; });
  }

  /* ---------------------------------------------------------------- packs list */
  function paintPacks(b){
    var d = A.data;
    var h = '<div class="row" style="margin-bottom:12px"><button class="btn gold grow" id="p_new">+ New pack</button><button class="btn" id="p_test">View as customer (test mode)</button></div>';
    h += d.games.length ? d.games.map(function(g){
      var profit = Number(g.sales_cents)-Number(g.payout_cents), cat = d.categories.find(function(c){ return String(c.id)===String(g.category_id); });
      return '<button class="sec" data-g="'+g.id+'" style="display:flex;gap:12px;width:100%;text-align:left;align-items:center"><div class="art" style="width:72px;height:72px;border:0">'+HRArt.html(g.art_url, g.art_style)+'</div><div class="grow"><b style="font-size:17px">'+esc(g.name)+'</b> <span class="pill st '+(g.status==='live'?'live':'')+'">'+g.status+'</span><br><small class="note">'+esc(cat?cat.name:'No category')+' · '+g.cards.length+' cards · '+g.opened+' opened</small><br><small class="note">Sales '+money(g.sales_cents)+' · Profit '+money(profit)+(Number(g.sales_cents)>0?' ('+Math.round(profit*100/Number(g.sales_cents))+'%)':'')+'</small></div><div style="font-size:20px;font-weight:900;color:var(--gold)">'+(g.price_cents?money(g.price_cents):'—')+'</div></button>'; }).join('') : '<div class="empty">No packs yet. Tap "New pack" to build the first one.</div>';
    b.innerHTML = h;
    document.getElementById('p_new').onclick = newPack; document.getElementById('p_test').onclick = viewAsCustomer;
    b.querySelectorAll('[data-g]').forEach(function(x){ x.onclick = function(){ A.game = x.dataset.g; paint(); window.scrollTo(0,0); }; });
  }
  function newPack(){
    var m = modal('<h3>New pack</h3><label class="fld"><span>PACK NAME</span><input id="n_name" maxlength="40" placeholder="Delta Reign"></label><label class="fld"><span>CATEGORY</span><select id="n_cat">'+A.data.categories.filter(function(c){ return c.active; }).map(function(c){ return '<option value="'+c.id+'">'+esc(c.name)+'</option>'; }).join('')+'</select></label><p class="note">Next you will add the grail first, then the rest of the cards. The pack price updates as you go.</p><button class="btn gold" id="n_go" style="width:100%">Create</button>');
    m.querySelector('#n_go').onclick = async function(){ var r = await rpc('rips_staff_game_save', {p_game:{name:m.querySelector('#n_name').value, category_id:m.querySelector('#n_cat').value, house_pct:50, rate_pcm:200, status:'draft'}}); if(r && r.ok){ closeModal(); A.game = r.game.id; A.tab = 'packs'; await load(true); } else toast((r&&r.error)||'Failed'); };
  }
  async function viewAsCustomer(){ var r = await rpc('rips_staff_test_session'); if(r && r.ok){ try{ localStorage.setItem('hr_test_token', r.token); }catch(e){} window.open('houserips/?test=1', '_blank'); } else toast((r&&r.error)||'Failed'); }

  /* ---------------------------------------------------------------- builder */
  function payload(g, over){ return Object.assign({ id:g.id, name:g.name, category_id:g.category_id, art_url:g.art_url, art_style:g.art_style||'chest-gold', shares:g.shares||RipsMath.DEFAULT_SHARES, house_pct:g.house_pct, rate_pcm:g.rate_pcm, reveals:g.reveals, status:g.status }, over||{}); }
  async function saveGame(g, over, quiet){ var r = await rpc('rips_staff_game_save', {p_game:payload(g, over)}); if(r && r.game){ var i = A.data.games.findIndex(function(x){ return x.id===g.id; }); if(i>=0) A.data.games[i] = r.game; } if(!r || !r.ok) toast((r&&r.error)||'Could not save'); else if(!quiet) toast('Saved'); A.sig = ''; paint(); return r; }
  function previewHtml(g, h, r){
    var sh = g.shares||RipsMath.DEFAULT_SHARES, d = RipsMath.describe(g.cards, h, r, sh), live = RipsMath.tierOdds(g.cards, Number(g.surplus_cents), sh), hasG = d.pool.gq>0, nJ = d.pool.t.grand.list.length;
    if(d.pool.sact<=0) return '<div class="empty">'+(hasG?'Grail is in. Now add the other cards to see the pack price.':'Start by adding the grail.')+'</div>';
    return '<div class="row" style="align-items:flex-end"><div class="grow"><small class="note">PACK PRICE</small><div class="price">'+money(d.price_cents)+'</div></div><div style="text-align:right"><small class="note">AVERAGE PULL</small><div style="font-size:20px;font-weight:800">'+money(d.avg_pull_cents)+'</div></div></div>'+
      '<div class="kpis" style="margin-top:12px"><div class="kpi"><b>'+Math.round(d.margin_if_keep*100)+'%</b><small>House keeps, long run</small></div><div class="kpi"><b>'+(hasG?'1 in '+d.grail_every.toLocaleString():'—')+'</b><small>Projected grail rate</small></div><div class="kpi"><b>'+(hasG?money(d.grail_avg_cents):'—')+'</b><small>Average jackpot</small></div></div>'+
      '<div class="odds" style="margin-top:14px;grid-template-columns:auto 1fr auto auto auto"><b></b><b class="note">TIER</b><b class="note">CHANCE</b><b class="note">AVG CARD</b><b class="note">STOCK</b>'+TIERS.map(function(t){ var q = d.pool.stock[t], has = d.pool.t[t].list.length>0; if(!has && t!=='grand' && !(sh[t]>0)) return '';
        return '<i style="background:'+TC[t]+'"></i><span>'+(t==='grand'?TL[t]:'<button class="lnk" data-tier="'+t+'">'+TL[t]+' ✎</button>')+'</span><b>'+(t==='grand' ? (hasG?pct(live[t]):'none') : (has ? pct(live[t]) : '<span style="color:var(--bad)">no cards</span>'))+'</b><span class="note">'+(has?money(d.tier_avg_cents[t]):'—')+'</span><span class="note">'+q+'</span>'; }).join('')+'</div>'+
      '<p class="note" style="margin:8px 0 0">Tap Floor, Mid Tier or Legendary to set its percentage. Quantity is only stock: it never changes the odds. Inside each tier the cheapest card hits most (a card worth twice as much is half as likely).'+(NG_EMPTY(d, sh) ? ' <span style="color:var(--gold)">A tier with a percentage has no cards in stock, so its share is being spread over the other tiers.</span>' : '')+'</p>'+
      (hasG && nJ>1 ? '<p class="note" style="margin:10px 0 0">This pack has '+nJ+' jackpot cards. When the jackpot hits, pricier ones are rarer.</p>' : '')+
      (hasG ? '<p class="note" style="margin:10px 0 0">Grail chance slides from '+pct(d.odds_start.grand)+' (no spare profit) up to '+pct(d.odds_max.grand)+' (spare profit covers the top grail). Customers see the live number. "1 in '+d.grail_every.toLocaleString()+'" is a long-run projection only: any single grail can come much sooner or take many times longer. When customers sell cards back, the extra profit raises the grail chance, so the house share stays near '+h+'% over time.</p>' : '<p class="note" style="margin:10px 0 0;color:var(--bad)">No grail in stock. Add one to switch the grail tier back on.</p>');
  }
  function NG_EMPTY(d, sh){ return ['floor','mid','legendary'].some(function(t){ return sh[t]>0 && !d.pool.t[t].list.length; }); }
  function paintBuilder(b, g){
    var d = A.data, profit = Number(g.sales_cents)-Number(g.payout_cents), noCards = !g.cards.length;
    var shares = RipsMath.tierShares(g.cards, g.shares), inTier = {}; g.cards.forEach(function(c){ if(c.qty>0) inTier[c.tier] = (inTier[c.tier]||0)+1; });
    var h = '<button class="btn sm" id="b_back" style="margin-bottom:10px">‹ All packs</button>';
    h += '<div class="sec"><div class="row" style="align-items:flex-start"><button class="art" id="b_art" style="width:124px;height:124px;border:0">'+HRArt.html(g.art_url, g.art_style)+'</button><div class="grow"><label class="fld"><span>PACK NAME</span><input id="b_name" value="'+esc(g.name)+'" maxlength="40"></label><label class="fld" style="margin:0"><span>CATEGORY</span><select id="b_cat">'+d.categories.map(function(c){ return '<option value="'+c.id+'" '+(String(c.id)===String(g.category_id)?'selected':'')+'>'+esc(c.name)+'</option>'; }).join('')+'</select></label></div></div>'+
      '<p class="note" style="margin:10px 0 6px">Tap the picture to upload the card that shows on the pack. Then pick how it is displayed:</p><div class="styles">'+Object.keys(HRArt.THEMES).map(function(k){ return '<button class="sty '+((g.art_style||'chest-gold')===k?'on':'')+'" data-sty="'+k+'"><div>'+HRArt.html(g.art_url, k)+'</div><small>'+HRArt.THEMES[k].name+'</small></button>'; }).join('')+'</div>'+
      '<div class="row" style="margin-top:12px"><span class="pill st '+(g.status==='live'?'live':'')+'">'+g.status+'</span><span class="grow"></span>'+(g.status==='live' ? '<button class="btn sm" data-st="paused">Pause</button>' : '<button class="btn good sm" data-st="live">Go live</button>')+(g.status!=='draft'?'':'')+'</div></div>';
    if(g.battle!==undefined){ var std = g.standard===undefined ? !g.battle : g.standard;
      h += '<div class="sec"><h2>Where this pack is offered</h2><label class="sw"><input type="checkbox" id="b_mstd"'+(std?' checked':'')+'><span><b>Standard pack</b><br><small class="note">Customers open it themselves from the Packs tab.</small></span></label><label class="sw"><input type="checkbox" id="b_mbat"'+(g.battle?' checked':'')+'><span><b>Battle Arena</b><br><small class="note">2 to 10 players each pay the pack price as the buy-in and pull one card. The highest card wins every card pulled.</small></span></label><p class="note" style="margin:6px 0 0">Check both to offer it in both places. They share the same cards and stock.</p></div>'; }
    h += '<div class="sec"><h2>Price and odds</h2><div id="b_prev">'+previewHtml(g, g.house_pct, g.rate_pcm)+'</div>'+
      '<label class="fld" style="margin-top:14px"><span>HOUSE KEEPS: <b id="b_hv" style="color:var(--ink)">'+g.house_pct+'%</b> of every dollar spent on this pack</span><input type="range" class="sl" id="b_house" min="0" max="95" step="1" value="'+g.house_pct+'"></label>'+
      '<label class="fld" style="margin:0"><span>GRAIL FUNDING: <b id="b_rv" style="color:var(--ink)">'+(g.rate_pcm/1000).toFixed(3)+'%</b> of each pack is set aside for the grail</span><input type="range" class="sl" id="b_rate" min="1" max="500" step="1" value="'+g.rate_pcm+'"></label></div>';
    h += '<div class="sec"><h2>Cards in this pack</h2><p class="note" style="margin-top:0">Stock is not counted down. Every card stays in the pool at its set chance however many are pulled, and you source a card when a customer redeems it. Set a card\'s quantity to 0 to switch it off.</p>'+(noCards?'<p class="note" style="margin-top:0">Step 1: add the grail. Then add the rest and watch the price settle where you want it.</p>':'')+'<div class="row" style="margin-bottom:6px"><button class="btn gold grow" id="b_add">+ Add '+(noCards?'the grail':'a card')+'</button>'+(noCards?'':'<button class="btn grow" id="b_plan">Auto-plan this pack</button>')+'</div>'+
      g.cards.map(function(c){ return '<div class="li"><div class="ph">'+img(c.photo_url)+'</div><div class="grow"><span class="pill" style="--tc:'+TC[c.tier]+'">'+TL[c.tier]+'</span> <b>'+money(c.value_cents)+'</b>'+(c.qty>0 && inTier[c.tier]>1 ? ' <small class="note">'+Math.round((shares[c.id]||0)*100)+'% of '+(c.tier==='grand'?'jackpots':TL[c.tier].toLowerCase()+' hits')+'</small>' : '')+'<br><small>'+esc(c.name||'')+(c.name?' · ':'')+'Buyback '+c.buyback_pct+'% ('+money(c.buyback_cents)+') · Qty <b style="color:'+(c.qty>0?'var(--ink)':'var(--bad)')+'">'+c.qty+'</b></small></div><button class="btn sm" data-ed="'+c.id+'">Edit</button></div>'; }).join('')+'</div>';
    h += '<div class="sec"><h2>Ways customers can open it</h2><div class="chips" style="margin:0">'+REVEALS.map(function(r){ return '<button class="chip '+(g.reveals.indexOf(r[0])>=0?'on':'')+'" data-rv="'+r[0]+'">'+(r[0]==='vault' && isPoke(g) ? 'Hatch (egg)' : r[1])+'</button>'; }).join('')+'</div><p class="note" id="b_rvnote" style="margin:8px 0 0"></p></div>';
    if(g.rip_bgs!==undefined) h += '<div class="sec"><h2>Rip backgrounds</h2><p class="note" style="margin-top:0">For the Rip opening style. Upload up to 5 pictures; one is shown at random while the customer tears the pack. With none, the background is outer space.</p><div class="row">'+(g.rip_bgs||[]).map(function(u, i){ return '<div style="position:relative;width:64px;height:100px;border-radius:8px;overflow:hidden;background:#000"><img src="'+esc(u)+'" style="width:100%;height:100%;object-fit:cover"><button data-bgx="'+i+'" style="position:absolute;right:2px;top:2px;width:22px;height:22px;border-radius:50%;background:rgba(0,0,0,.7);color:#fff;font-weight:900;line-height:1">×</button></div>'; }).join('')+((g.rip_bgs||[]).length<5 ? '<button class="art" id="b_bgadd" style="width:64px;height:100px;border-radius:8px">+ Add</button>' : '')+'</div></div>';
    h += '<div class="sec"><h2>This pack so far (real play only)</h2><div class="kpis"><div class="kpi"><b>'+g.opened+'</b><small>Packs opened</small></div><div class="kpi"><b>'+money(g.sales_cents)+'</b><small>Sales</small></div><div class="kpi"><b>'+money(g.payout_cents)+'</b><small>Paid out in cards and buybacks</small></div><div class="kpi"><b>'+money(profit)+'</b><small>Profit</small></div><div class="kpi"><b>'+(Number(g.sales_cents)>0?Math.round(profit*100/Number(g.sales_cents))+'%':'—')+'</b><small>Actual margin</small></div><div class="kpi"><b>'+money(g.surplus_cents)+'</b><small>Spare profit above target</small></div></div>'+
      '<p class="note" style="margin:10px 0 0">Packs since last hit: '+TIERS.map(function(t){ return TL[t].split(' ')[0]+' '+(g.since[t]||0); }).join(' · ')+'</p></div>';
    var bp = (d.settings.beta_pulls||{})[g.id]||0;
    if(d.settings.beta_on) h += '<div class="sec" style="border-color:var(--gold)"><h2>Beta testing</h2><p class="note" style="margin-top:0">Beta testers have opened <b style="color:var(--ink)">'+bp+'</b> pack'+(bp===1?'':'s')+' here since the last reset. Reset puts every card they pulled back in stock and removes their sales and payouts from this pack, so it is exactly as it was before they played.</p><button class="btn gold" id="b_breset" style="width:100%"'+(bp?'':' disabled')+'>Reset pack</button></div>';
    h += '<div class="row"><button class="btn sm" id="b_seed">Publish seed and start a new one</button><span class="grow"></span><button class="btn bad sm" id="b_del">Delete pack</button></div>';
    b.innerHTML = h;
    document.getElementById('b_back').onclick = function(){ A.game = null; paint(); };
    async function saveBgs(list){ var r = await rpc('rips_staff_game_bgs', {p_game:g.id, p_urls:list}); toast(r && r.ok ? 'Backgrounds saved' : ((r&&r.error)||'Failed')); load(true); }
    var ba = document.getElementById('b_bgadd'); if(ba) ba.onclick = async function(){ var f = await pickFile(false); if(!f) return; ba.textContent = '…'; var u = await upload(f, 1600); if(u) saveBgs((g.rip_bgs||[]).concat([u])); else load(true); };
    b.querySelectorAll('[data-bgx]').forEach(function(x){ x.onclick = function(){ var l = (g.rip_bgs||[]).slice(); l.splice(Number(x.dataset.bgx), 1); saveBgs(l); }; });
    var ms = document.getElementById('b_mstd'), mb = document.getElementById('b_mbat');
    if(ms && mb) ms.onchange = mb.onchange = async function(){ var me = this; if(!ms.checked && !mb.checked){ me.checked = true; toast('Keep at least one box checked.'); return; } ms.disabled = mb.disabled = true;
      var r = await rpc('rips_staff_game_modes', {p_game:g.id, p_standard:ms.checked, p_battle:mb.checked}); toast(r && r.ok ? 'Saved: '+(ms.checked && mb.checked ? 'Packs and Battle Arena' : mb.checked ? 'Battle Arena only' : 'standard pack only') : ((r&&r.error)||'Failed')); load(true); };
    var br = document.getElementById('b_breset'); if(br) br.onclick = async function(){ if(!confirm('Reset "'+g.name+'"? Cards beta testers pulled go back in stock, and their cards from this pack leave their accounts.')) return; br.disabled = true; var r = await rpc('rips_staff_beta_reset', {p_game:g.id}); toast(r && r.ok ? 'Pack reset ('+r.undone+' beta pull'+(r.undone===1?'':'s')+' undone)' : ((r&&r.error)||'Failed')); load(true); };
    document.getElementById('b_art').onclick = async function(){ var f = await pickFile(false); if(!f) return; toast('Uploading…'); var u = await upload(f, 900); if(u) saveGame(g, {art_url:u}); };
    b.querySelectorAll('[data-sty]').forEach(function(x){ x.onclick = function(){ saveGame(g, {art_style:x.dataset.sty}, true); }; });
    document.getElementById('b_name').onchange = function(){ saveGame(g, {name:this.value}); };
    document.getElementById('b_cat').onchange = function(){ saveGame(g, {category_id:this.value}); };
    b.querySelectorAll('[data-st]').forEach(function(x){ x.onclick = function(){ if(x.dataset.st==='live' && !confirm('Go live? Customers will be able to buy this pack at '+money(g.price_cents)+'.')) return; saveGame(g, {status:x.dataset.st}); }; });
    var hs = document.getElementById('b_house'), rs = document.getElementById('b_rate'), prev = document.getElementById('b_prev');
    function wireTiers(){ prev.querySelectorAll('[data-tier]').forEach(function(x){ x.onclick = function(){ tierTool(g, x.dataset.tier); }; }); }
    wireTiers();
    function slide(){ A.sliding = true; document.getElementById('b_hv').textContent = hs.value+'%'; document.getElementById('b_rv').textContent = (rs.value/1000).toFixed(3)+'%'; prev.innerHTML = previewHtml(g, Number(hs.value), Number(rs.value)); wireTiers(); }
    function commit(){ A.sliding = false; saveGame(g, {house_pct:Number(hs.value), rate_pcm:Number(rs.value)}, true); }
    hs.oninput = slide; rs.oninput = slide; hs.onchange = commit; rs.onchange = commit;
    document.getElementById('b_add').onclick = function(){ cardForm(g, null); };
    var bp = document.getElementById('b_plan'); if(bp) bp.onclick = function(){ planTool(g); };
    b.querySelectorAll('[data-ed]').forEach(function(x){ x.onclick = function(){ cardForm(g, g.cards.find(function(c){ return String(c.id)===x.dataset.ed; })); }; });
    b.querySelectorAll('[data-rv]').forEach(function(x){ x.onclick = function(){ var s = g.reveals.slice(), i = s.indexOf(x.dataset.rv); if(i>=0){ if(s.length===1){ toast('Keep at least one'); return; } s.splice(i,1); } else s.push(x.dataset.rv); saveGame(g, {reveals:s}, true); }; });
    var rvn = document.getElementById('b_rvnote'); if(rvn) rvn.textContent = 'Instant (show every pull at once) is always offered on every pack.'+(isPoke(g) ? ' In the Pokemon category the vault is an egg the customer taps to hatch.' : '');
    document.getElementById('b_seed').onclick = async function(){ if(!confirm('Publish the current seed so past pulls can be verified, and start a fresh one?')) return; var r = await rpc('rips_staff_rotate_seed', {p_game:g.id}); toast(r && r.ok ? 'New seed started' : ((r&&r.error)||'Failed')); load(true); };
    document.getElementById('b_del').onclick = async function(){ if(!confirm('Delete "'+g.name+'"? Customers will no longer see it.')) return; var r = await rpc('rips_staff_game_delete', {p_game:g.id}); if(r && r.ok){ A.game = null; toast('Deleted'); } else toast((r&&r.error)||'Failed'); load(true); };
  }
  /* Set the share of pulls each tier gets. */
  function pctIn(v){ return Math.round((parseFloat(v)||0)*100); }
  function tierTool(g, focus){
    var T = ['floor','mid','legendary'], sh = Object.assign({}, g.shares||RipsMath.DEFAULT_SHARES);
    var m = modal('<h3>Set tier percentages</h3><p class="note">Share of pulls for each tier (the grail has its own sliding chance on top). They must add up to 100.</p><div class="three">'+T.map(function(t){ return '<label class="fld"><span style="color:'+TC[t]+'">'+TL[t].toUpperCase()+' %</span><input inputmode="decimal" data-w="'+t+'" value="'+(sh[t]/100)+'"></label>'; }).join('')+'</div><div id="tt_out"></div><div class="row"><button class="btn grow" id="tt_cancel">Cancel</button><button class="btn gold grow" id="tt_apply" disabled>Apply new numbers</button></div>');
    var out = m.querySelector('#tt_out'), ap = m.querySelector('#tt_apply'), want = null;
    function calc(){
      want = {}; m.querySelectorAll('[data-w]').forEach(function(i){ want[i.dataset.w] = pctIn(i.value); });
      var sum = want.floor+want.mid+want.legendary, bad = sum!==10000 || T.some(function(t){ return want[t]<0; });
      ap.disabled = bad;
      if(bad){ out.innerHTML = '<p class="note" style="color:var(--bad)">The three percentages must add up to 100 (now '+(sum/100)+'%).</p>'; return; }
      var d = RipsMath.describe(g.cards, g.house_pct, g.rate_pcm, want), sp = RipsMath.tierShares(g.cards, want);
      out.innerHTML = T.map(function(t){ var cs = g.cards.filter(function(c){ return c.tier===t && c.qty>0; }).sort(function(a,b){ return a.value_cents-b.value_cents; });
          return '<div class="sec" style="margin:0 0 8px;border-left:4px solid '+TC[t]+';padding:10px 12px"><b style="color:'+TC[t]+'">'+TL[t]+' · '+(want[t]/100)+'% of pulls</b>'+(cs.length ? cs.map(function(c){ return '<div class="row" style="margin-top:4px"><span class="grow">'+money(c.value_cents)+' <small class="note">'+esc(c.name||'')+'</small></span><b>'+pct(want[t]/10000*(sp[c.id]||0))+'</b></div>'; }).join('') : '<div class="note" style="margin-top:4px;color:'+(want[t]>0?'var(--gold)':'var(--mute)')+'">'+(want[t]>0?'No cards in stock yet. Its share is spread over the other tiers until you add one.':'No cards.')+'</div>')+'</div>'; }).join('')+
        '<p class="note" style="margin:6px 0 10px">Pack price becomes <b style="color:var(--gold)">'+(d.price_cents?money(d.price_cents):'—')+'</b> (now '+money(g.price_cents)+').</p>';
    }
    m.querySelectorAll('[data-w]').forEach(function(i){ i.oninput = calc; if(i.dataset.w===focus) setTimeout(function(){ i.focus(); i.select(); }, 50); }); calc();
    m.querySelector('#tt_cancel').onclick = closeModal;
    ap.onclick = async function(){ ap.disabled = true; closeModal(); var r = await saveGame(g, {shares:want}, true); if(r && r.ok) toast('Applied. Pack price is now '+money(r.game.price_cents)); load(true); };
  }
  /* Pack planner: from the card values, the pack price you want and the tier percentages,
     sort the cards into tiers, set the jackpot funding, and list what is still missing. */
  function planTool(g){
    var saved = {}; try{ saved = JSON.parse(localStorage.getItem('hr_plan_'+g.id)||'{}'); }catch(e){}
    var sh0 = g.shares||RipsMath.DEFAULT_SHARES, T = ['floor','mid','legendary'];
    var m = modal('<h3>Auto-plan this pack</h3><p class="note">Enter the pack price you want and the share of pulls for each tier. It sorts your cards into tiers, says what each tier\'s cards should be worth, and what you still need to add.</p>'+
      '<div class="three"><label class="fld"><span>PACK PRICE FROM ($)</span><input id="pl_lo" inputmode="decimal" value="'+(saved.lo||'2.00')+'"></label><label class="fld"><span>TO ($)</span><input id="pl_hi" inputmode="decimal" value="'+(saved.hi||'5.00')+'"></label><label class="fld"><span>PACKS YOU EXPECT TO SELL</span><input id="pl_n" inputmode="numeric" value="'+(saved.n||200)+'"></label></div>'+
      '<div class="three">'+T.map(function(t){ return '<label class="fld"><span style="color:'+TC[t]+'">'+TL[t].toUpperCase()+' %</span><input inputmode="decimal" data-ps="'+t+'" value="'+((saved.sh&&saved.sh[t]!=null?saved.sh[t]:sh0[t])/100)+'"></label>'; }).join('')+'</div>'+
      '<div id="pl_out"></div><div class="row"><button class="btn grow" id="pl_cancel">Cancel</button><button class="btn gold grow" id="pl_apply">Apply</button></div>');
    var q = function(x){ return m.querySelector(x); }, plan = null;
    function calc(){
      var lo = cents(q('#pl_lo').value), hi = cents(q('#pl_hi').value), n = parseInt(q('#pl_n').value,10)||200, sh = {}; m.querySelectorAll('[data-ps]').forEach(function(i){ sh[i.dataset.ps] = pctIn(i.value); });
      plan = null; q('#pl_apply').disabled = true;
      if(!(lo>0) || !(hi>=lo)){ q('#pl_out').innerHTML = '<p class="note" style="color:var(--bad)">Enter a price range, lowest first.</p>'; return; }
      var p = RipsMath.plan({cards:g.cards, lo:lo, hi:hi, house_pct:g.house_pct, size:n, shares:sh});
      if(!p.ok){ q('#pl_out').innerHTML = '<p class="note" style="color:var(--bad)">'+esc(p.error)+' (now '+((sh.floor+sh.mid+sh.legendary)/100)+'%)</p>'; return; }
      try{ localStorage.setItem('hr_plan_'+g.id, JSON.stringify({lo:q('#pl_lo').value, hi:q('#pl_hi').value, n:n, sh:sh})); }catch(e){}
      plan = p; q('#pl_apply').disabled = false;
      var byId = {}; g.cards.forEach(function(c){ byId[c.id] = c; });
      var h = '<div class="sec" style="margin:0 0 10px;border-color:'+(plan.in_range?'var(--good)':'var(--bad)')+'"><small class="note">PACK PRICE'+(plan.estimate?' (ESTIMATE)':'')+'</small><div class="price" style="font-size:34px;margin:2px 0 6px">'+money(plan.price_cents)+'</div><small class="note">House keeps '+g.house_pct+'% · grail funding '+(plan.rate_pcm/1000).toFixed(3)+'% (about 1 in '+Math.round(100000/plan.rate_pcm).toLocaleString()+', projected)</small>'+
        plan.notes.map(function(x){ return '<p class="note" style="color:var(--bad);margin:8px 0 0">'+esc(x)+'</p>'; }).join('')+(plan.estimate?'<p class="note" style="margin:8px 0 0">The price is an estimate until you add the missing cards below.</p>':'')+'</div>';
      ['grand','legendary','mid','floor'].forEach(function(t){ var X = plan.tiers[t]; if(X.off && !X.cards.length) return; var rg = X.range;
        h += '<div class="sec" style="margin:0 0 10px;border-left:4px solid '+TC[t]+'"><b style="color:'+TC[t]+';font-size:16px">'+TL[t]+(t==='grand'||X.off?'':' · '+(X.share*100).toFixed(X.share*100%1?1:0)+'% of pulls')+'</b><div class="note" style="margin:2px 0 4px">'+
          (X.off ? 'This tier is set to 0%, so these cards will not be pulled.' : t==='grand' ? 'Cards worth '+money(rg[0])+' or more. Sliding chance, pricier ones rarer.' : 'Best fit: cards worth '+money(rg[0])+' to '+money(rg[1])+', averaging about <b style="color:var(--ink)">'+money(X.aim)+'</b>'+(X.avg?' (yours average '+money(X.avg)+')':'')+'. Expect about '+X.stock+' pulls from this tier.')+'</div>'+
          X.cards.map(function(r){ var c = byId[r.id], moved = c.tier!==t; return '<div class="li"><div class="ph" style="width:30px;height:42px">'+img(c.photo_url)+'</div><div class="grow"><b>'+money(r.value_cents)+'</b> <small>'+esc(c.name||'')+'</small>'+(moved?'<br><small style="color:var(--gold)">moves from '+TL[c.tier]+'</small>':'')+(t!=='grand'&&!X.off?'<br><small class="note">'+Math.round(r.share*100)+'% of this tier</small>':'')+'</div><div style="text-align:right"><b>bring '+r.qty+'</b>'+(c.qty!==r.qty?'<br><small class="note">have '+c.qty+'</small>':'')+'</div></div>'; }).join('')+
          (X.need ? '<p class="note" style="margin:8px 0 0;color:var(--gold)"><b>Still needed:</b> '+(t==='grand' ? 'a jackpot card worth '+money(rg[0])+' or more.' : 'at least one card worth '+money(rg[0])+' to '+money(rg[1])+' (around '+money(X.aim)+' is ideal), with about '+X.stock+' copies in total.')+'</p>' : '')+'</div>'; });
      q('#pl_out').innerHTML = h;
      q('#pl_apply').textContent = plan.estimate ? 'Apply to the cards I have' : 'Apply';
    }
    m.querySelectorAll('input').forEach(function(i){ i.oninput = calc; }); calc();
    q('#pl_cancel').onclick = closeModal;
    q('#pl_apply').onclick = async function(){ if(!plan) return; this.disabled = true;
      var r = await rpc('rips_staff_plan_apply', {p_game:g.id, p_cards:plan.assign, p_rate_pcm:plan.rate_pcm, p_shares:plan.shares});
      if(r && r.ok){ closeModal(); toast('Applied. Pack price is now '+money(r.game.price_cents)); load(true); } else { this.disabled = false; toast((r&&r.error)||'Run the newest database update first.'); } };
  }
  function cardForm(g, c){
    var isNew = !c, hasGrail = g.cards.some(function(x){ return x.tier==='grand'; }), lastBb = 80; try{ lastBb = Number(localStorage.getItem('hr_last_bb')||80); }catch(e){}
    var st = { photo: c ? c.photo_url : '', tier: c ? c.tier : (hasGrail ? 'auto' : 'grand') };
    function autoTier(v){ var sv = null; try{ sv = JSON.parse(localStorage.getItem('hr_plan_'+g.id)||'null'); }catch(e){}
      var lo = sv && cents(sv.lo)>0 ? cents(sv.lo) : Math.max(100, Math.round((g.price_cents||350)*0.6)), hi = sv && cents(sv.hi)>=lo ? cents(sv.hi) : Math.max(lo, Math.round((g.price_cents||350)*1.4));
      var p = RipsMath.plan({cards:g.cards.concat([{id:-1, value_cents:v, qty:1}]), lo:lo, hi:hi, house_pct:g.house_pct, size:200, shares:(sv&&sv.sh)||g.shares||RipsMath.DEFAULT_SHARES});
      var a = p.ok ? p.assign.find(function(x){ return x.id===-1; }) : null; return a ? a.tier : 'floor'; }
    var m = modal('<h3>'+(isNew ? (hasGrail?'Add a card':'Add the grail') : 'Edit card')+'</h3><div class="row" style="align-items:flex-start;margin-bottom:10px"><div class="ph" id="c_ph" style="width:92px;height:128px">'+img(st.photo)+'</div><div class="grow"><button class="btn" id="c_cam" style="width:100%;margin-bottom:8px">Take photo</button><button class="btn" id="c_gal" style="width:100%">Choose from gallery</button></div></div>'+
      '<div class="note">TIER</div><div class="chips">'+(isNew?'<button class="chip '+(st.tier==='auto'?'on':'')+'" data-t="auto">Auto</button>':'')+TIERS.map(function(t){ return '<button class="chip '+(st.tier===t?'on':'')+'" data-t="'+t+'">'+TL[t]+'</button>'; }).join('')+'</div>'+
      '<label class="fld"><span>CARD NAME (OPTIONAL)</span><input id="c_name" maxlength="60" value="'+esc(c?c.name:'')+'"></label>'+
      '<div class="three"><label class="fld"><span>VALUE ($)</span><input id="c_val" inputmode="decimal" value="'+(c?(c.value_cents/100).toFixed(2):'')+'"></label><label class="fld"><span>BUYBACK %</span><input id="c_bb" inputmode="numeric" value="'+(c?c.buyback_pct:lastBb)+'"></label><label class="fld"><span>QUANTITY</span><input id="c_qty" inputmode="numeric" value="'+(c?c.qty:1)+'"></label></div>'+
      '<div class="note" id="c_calc" style="margin-bottom:12px"></div><div class="row"><button class="btn gold grow" id="c_save">'+(isNew?'Add card':'Save')+'</button>'+(isNew?'':'<button class="btn bad" id="c_del">Remove</button>')+'</div>');
    var q = function(s){ return m.querySelector(s); };
    function calc(){ var v = cents(q('#c_val').value), bb = Math.min(100, Math.max(0, parseInt(q('#c_bb').value,10)||0)); q('#c_calc').textContent = v>0 ? ((st.tier==='auto' ? 'Auto tier: '+TL[autoTier(v)]+'. ' : '')+'Customer can sell it back for '+money(Math.floor(v*bb/100))+' in credits.') : (st.tier==='auto' ? 'Auto picks the tier from the value. "Auto-plan this pack" can re-sort everything later.' : ''); }
    q('#c_val').oninput = calc; q('#c_bb').oninput = calc; calc();
    m.querySelectorAll('[data-t]').forEach(function(x){ x.onclick = function(){ st.tier = x.dataset.t; m.querySelectorAll('[data-t]').forEach(function(y){ y.classList.toggle('on', y===x); }); calc(); }; });
    async function photo(cam){ var f = await pickFile(cam); if(!f) return; try{ q('#c_ph').innerHTML = '<img src="'+URL.createObjectURL(f)+'" alt="">'; }catch(e){} q('#c_save').disabled = true; var u = await upload(f, 1400); q('#c_save').disabled = false; if(u) st.photo = u; }
    q('#c_cam').onclick = function(){ photo(true); }; q('#c_gal').onclick = function(){ photo(false); };
    q('#c_save').onclick = async function(){
      var bb = parseInt(q('#c_bb').value,10), body = { game_id:g.id, name:q('#c_name').value, photo_url:st.photo, value_cents:cents(q('#c_val').value), tier:st.tier==='auto' ? autoTier(cents(q('#c_val').value)) : st.tier, buyback_pct:isFinite(bb)?bb:80, qty:parseInt(q('#c_qty').value,10)||0 };
      if(c) body.id = c.id; this.disabled = true;
      var r = await rpc('rips_staff_card_save', {p_card:body}); this.disabled = false;
      if(r && r.ok){ try{ localStorage.setItem('hr_last_bb', String(body.buyback_pct)); }catch(e){} closeModal(); toast(isNew ? 'Added. Pack price is now '+money(r.game.price_cents) : 'Saved'); load(true); } else toast((r&&r.error)||'Failed');
    };
    if(!isNew) q('#c_del').onclick = async function(){ if(!confirm('Remove this card from the pack?')) return; var r = await rpc('rips_staff_card_save', {p_card:{id:c.id, delete:true}}); closeModal(); toast(r && r.ok ? 'Removed' : ((r&&r.error)||'Failed')); load(true); };
  }

  /* ---------------------------------------------------------------- customers */
  async function loadCusts(){ var r = await rpc('rips_staff_customers', {p_q:A.custQ}); if(r && r.ok){ A.custs = r.customers; A.custTot = r.totals||null; if(A.tab==='customers' && !A.busy) paintCustList(); } }
  function paintCusts(b){
    b.innerHTML = '<div class="sec" id="cu_tot"></div><label class="fld"><span>FIND A CUSTOMER BY NAME, PHONE OR EMAIL</span><input id="cu_q" value="'+esc(A.custQ)+'" placeholder="Search"></label><div class="chips" id="cu_who" style="margin-top:0"></div><div class="note" style="margin:2px 0 4px">LEADERBOARD: SORT BY</div><div class="chips" id="cu_sort" style="margin-top:0"></div><div class="sec" id="cu_list"><div class="empty">Loading…</div></div>';
    var t; document.getElementById('cu_q').oninput = function(){ A.custQ = this.value; clearTimeout(t); t = setTimeout(loadCusts, 250); };
    if(A.custs) paintCustList(); loadCusts();
  }
  function paintCustList(){
    var el = document.getElementById('cu_list'), tt = document.getElementById('cu_tot'); if(!el) return;
    if(tt){ var T = A.custTot; tt.innerHTML = T ? '<h2>All customers together</h2><div class="kpis"><div class="kpi"><b>'+T.customers+'</b><small>Customers</small></div><div class="kpi"><b>'+money(T.credits_cents)+'</b><small>Total credit balance</small></div><div class="kpi"><b>'+money(T.cards_value_cents)+'</b><small>Value of stored cards</small></div><div class="kpi"><b>'+T.cards+'</b><small>Cards stored</small></div><div class="kpi"><b>'+money(T.cards_buyback_cents)+'</b><small>If every card was sold back</small></div><div class="kpi"><b>'+money(Number(T.credits_cents)+Number(T.cards_buyback_cents))+'</b><small>Most you could owe in credits</small></div></div>' : '<div class="note">Totals appear after the newest database update.</div>'; }
    var who = A.custWho||'all', sort = A.custSort||'name', WHO = [['all','Everyone'],['cust','Customers'],['beta','Beta testers'],['staff','Staff']], SORT = [['name','Name'],['up','Most up'],['down','Most down'],['packs','Most packs'],['spent','Most spent']];
    var cw = document.getElementById('cu_who'), cs = document.getElementById('cu_sort');
    if(cw){ cw.innerHTML = WHO.map(function(x){ return '<button class="chip '+(who===x[0]?'on':'')+'" data-who="'+x[0]+'">'+x[1]+'</button>'; }).join(''); cw.querySelectorAll('[data-who]').forEach(function(x){ x.onclick = function(){ A.custWho = x.dataset.who; paintCustList(); }; }); }
    if(cs){ cs.innerHTML = SORT.map(function(x){ return '<button class="chip '+(sort===x[0]?'on':'')+'" data-sort="'+x[0]+'">'+x[1]+'</button>'; }).join(''); cs.querySelectorAll('[data-sort]').forEach(function(x){ x.onclick = function(){ A.custSort = x.dataset.sort; paintCustList(); }; }); }
    var list = A.custs.filter(function(c){ return who==='all' || (who==='beta' ? c.is_beta : who==='staff' ? c.is_staff : (!c.is_beta && !c.is_staff)); });
    var num = function(v){ return Number(v)||0; };
    if(sort==='up') list.sort(function(a, b2){ return num(b2.net_cents)-num(a.net_cents); }); else if(sort==='down') list.sort(function(a, b2){ return num(a.net_cents)-num(b2.net_cents); });
    else if(sort==='packs') list.sort(function(a, b2){ return num(b2.packs)-num(a.packs); }); else if(sort==='spent') list.sort(function(a, b2){ return num(b2.spent_cents)-num(a.spent_cents); });
    el.innerHTML = list.length ? list.map(function(c, i){ return '<div class="li" style="align-items:flex-start;flex-wrap:wrap"><button class="grow" data-view="'+c.id+'" style="text-align:left">'+(sort==='name'?'':'<small style="color:var(--gold);font-weight:800">#'+(i+1)+'</small> ')+'<b style="font-size:16px">'+esc(c.name)+'</b>'+(c.is_beta?' <span class="pill test">BETA</span>':'')+(c.is_staff?' <span class="pill st">STAFF</span>':'')+(c.locked?' <span class="pill" style="--tc:var(--bad)">LOCKED</span>':'')+(c.overdue>0?' <span class="pill" style="--tc:var(--bad)">'+c.overdue+' OVERDUE</span>':'')+'<br><small>'+phone(c.phone)+'</small><br><small>'+(c.email?esc(c.email):'<span style="color:var(--gold)">no email</span>')+'</small><br><small>'+(c.cards||0)+' card'+(c.cards===1?'':'s')+' stored'+(c.cards?' · worth '+money(c.cards_value_cents):'')+'</small>'+(c.packs===undefined ? '' : '<br><small>'+(c.packs||0)+' pack'+(c.packs===1?'':'s')+' · spent '+money(c.spent_cents)+' · '+upDown(c)+'</small>')+'</button><div style="text-align:right"><b style="color:var(--good);font-size:17px">'+money(c.credits_cents)+'</b><br><button class="btn sm" data-view="'+c.id+'" style="margin-top:6px">View</button></div></div>'; }).join('') : '<div class="empty">No customers found.</div>';
    el.querySelectorAll('[data-view]').forEach(function(x){ x.onclick = function(){ custView(A.custs.find(function(c){ return String(c.id)===x.dataset.view; })); }; });
  }
  function upDown(c){ var n = Number(c.net_cents)||0; return !c.packs ? '<span>no packs yet</span>' : n>0 ? '<b style="color:var(--good)">UP '+money(n)+'</b>' : n<0 ? '<b style="color:var(--bad)">DOWN '+money(-n)+'</b>' : '<b>EVEN</b>'; }
  async function custView(c){
    var m = modal('<h3>'+esc(c.name)+'</h3><div class="note">'+phone(c.phone)+'<br>'+(c.email?esc(c.email):'No email on file')+'<br>Joined '+new Date(c.created_at).toLocaleDateString()+'</div><div class="kpis" style="margin:12px 0"><div class="kpi"><b style="color:var(--good)">'+money(c.credits_cents)+'</b><small>Credit balance</small></div><div class="kpi"><b>'+(c.cards||0)+'</b><small>Cards stored</small></div><div class="kpi"><b>'+money(c.cards_value_cents||0)+'</b><small>Cards value</small></div></div>'+
      (c.packs===undefined ? '' : '<div class="sec" style="margin:0 0 12px;background:var(--panel2)"><h2>Overall results'+(c.is_beta?' (beta test money)':'')+'</h2><div style="font-size:22px;font-weight:900;margin-bottom:8px">'+upDown(c)+'</div><div class="kpis"><div class="kpi"><b>'+(c.packs||0)+'</b><small>Packs opened</small></div><div class="kpi"><b>'+money(c.spent_cents)+'</b><small>Spent on packs</small></div><div class="kpi"><b>'+money(c.won_cents)+'</b><small>Got back</small></div><div class="kpi"><b>'+money(c.best_cents)+'</b><small>Best pull</small></div><div class="kpi"><b>'+money(c.loaded_cents)+'</b><small>Money added</small></div><div class="kpi"><b>'+money(c.cashed_cents)+'</b><small>Cashed out</small></div><div class="kpi"><b>'+money(c.gifted_cents)+'</b><small>Gifted</small></div><div class="kpi"><b>'+money(c.locked_cents)+'</b><small>Gift not spent yet</small></div></div><p class="note" style="margin:8px 0 0">Got back = sell-back credits for cards they sold, plus the value of cards they kept. Up or down = got back minus spent on packs.</p></div>')+
      '<div class="row" style="margin-bottom:12px">'+(c.is_beta?'':'<button class="btn sm grow" id="cv_load">Add funds</button>')+'<button class="btn sm grow" id="cv_gift" style="border-color:var(--gold);color:var(--gold)">Gift credits</button><button class="btn sm grow" id="cv_pin">Reset PIN</button></div><div id="cv_cards"><div class="empty">Loading cards…</div></div><button class="btn" id="cv_close" style="width:100%;margin-top:10px">Close</button>');
    m.querySelector('#cv_close').onclick = closeModal;
    if(m.querySelector('#cv_load')) m.querySelector('#cv_load').onclick = function(){ loadForm(c); };
    m.querySelector('#cv_gift').onclick = function(){ giftForm(c); };
    m.querySelector('#cv_pin').onclick = async function(){ var p = prompt('New PIN for '+c.name+' (4 to 8 digits). Confirm it is really them first.'); if(p==null) return; var r = await rpc('rips_staff_reset_pin', {p_customer:c.id, p_pin:p.trim()}); toast(r && r.ok ? 'PIN reset. Tell them the new PIN.' : ((r&&r.error)||'Failed')); };
    var r = await rpc('rips_staff_customer_cards', {p_customer:c.id}), box = m.querySelector('#cv_cards'); if(!box) return;
    if(!r || !r.ok){ box.innerHTML = '<div class="empty">Card list needs the newest database update.</div>'; return; }
    box.innerHTML = r.cards.length ? r.cards.map(function(p){ var d = p.decided_at ? Math.floor((Date.now()-new Date(p.decided_at).getTime())/86400000) : 0, st = p.redeem ? '<span style="color:var(--gold)">asked to pick up</span>' : d>=37 ? '<span style="color:var(--bad)">past 37 days: being sold back automatically</span>' : d>=30 ? '<span style="color:var(--bad)">must choose within '+(37-d)+' day'+(37-d===1?'':'s')+'</span>' : 'stored '+d+' day'+(d===1?'':'s');
        return '<div class="li"><div class="ph">'+img(p.photo_url)+'</div><div class="grow"><span class="pill" style="--tc:'+TC[p.tier]+'">'+TL[p.tier]+'</span> <b>'+money(p.value_cents)+'</b><br><small>'+esc(p.name||'Card')+' · '+esc(p.game)+'</small><br><small>Sells back for '+money(p.buyback_cents)+' · '+st+'</small></div></div>'; }).join('') : '<div class="empty">No cards stored.</div>';
  }
  async function openLog(){
    var m = modal('<h3>Review log</h3><p class="note">Every add-funds and cash-out request, with who accepted or denied it.</p><div id="lg_out"><div class="empty">Loading…</div></div><button class="btn" id="lg_close" style="width:100%;margin-top:10px">Close</button>');
    m.querySelector('#lg_close').onclick = closeModal;
    var r = await rpc('rips_staff_request_log'), out = m.querySelector('#lg_out'); if(!out) return;
    if(!r || !r.ok){ out.innerHTML = '<div class="empty">The log needs the newest database update.</div>'; return; }
    out.innerHTML = r.log.length ? r.log.map(function(q){ var acc = q.status==='accepted', den = q.status==='denied';
      return '<div class="li" style="align-items:flex-start"><div class="grow"><b>'+esc(q.customer)+'</b> '+(q.is_test?'<span class="pill test">TEST</span>':'')+' <small>'+phone(q.phone)+'</small><br><small>'+(q.kind==='ship'?'Shipping payment':q.kind==='add'?'Add funds':'Cash out')+' '+money(q.amount_cents)+(q.method?' · '+esc(q.method):q.via==='cashapp'?' · said Cash App':'')+'</small><br><small><b style="color:'+(acc?'var(--good)':den?'var(--bad)':'var(--mute)')+'">'+(acc?'Accepted':den?'Denied':'Cancelled by customer')+'</b>'+(q.staff?' by <b style="color:var(--ink)">'+esc(q.staff)+'</b>':'')+' · '+new Date(q.resolved_at||q.created_at).toLocaleString([], {month:'short', day:'numeric', hour:'numeric', minute:'2-digit'})+'</small>'+(q.deny_reason?'<br><small style="color:var(--bad)">Reason: '+esc(q.deny_reason)+'</small>':'')+'</div></div>'; }).join('') : '<div class="empty">Nothing yet.</div>';
  }
  function giftForm(c){
    var m = modal('<h3>Gift credits to '+esc(c.name)+'</h3><p class="note">Free credits from the house. They can be spent on packs but not cashed out. If they sell back cards they pull, those credits are theirs.</p><label class="fld"><span>AMOUNT ($1 TO $1,000)</span><input id="g_amt" inputmode="decimal" placeholder="0.00"></label><div class="row"><button class="btn grow" id="g_no">Cancel</button><button class="btn gold grow" id="g_go">Send gift</button></div>');
    m.querySelector('#g_no').onclick = closeModal;
    m.querySelector('#g_go').onclick = async function(){ this.disabled = true; var r = await rpc('rips_staff_gift', {p_customer:c.id, p_amount:cents(m.querySelector('#g_amt').value)}); if(r && r.ok){ closeModal(); toast('Gift sent. '+c.name+' now has '+money(r.credits_cents)); loadCusts(); } else { this.disabled = false; toast((r&&r.error)||'Failed'); } };
  }
  function loadForm(c){
    var method = null, m = modal('<h3>Add funds for '+esc(c.name)+'</h3><p class="note">Collect the money first. This loads credits right away.</p><label class="fld"><span>AMOUNT ($)</span><input id="l_amt" inputmode="decimal" placeholder="0.00"></label><div class="note">HOW DID THEY PAY?</div><div class="chips">'+METHODS.map(function(x){ return '<button class="chip" data-m="'+x[0]+'">'+x[1]+'</button>'; }).join('')+'</div><button class="btn good" id="l_go" style="width:100%" disabled>Load credits</button>');
    m.querySelectorAll('.chip').forEach(function(x){ x.onclick = function(){ method = x.dataset.m; m.querySelectorAll('.chip').forEach(function(y){ y.classList.toggle('on', y===x); }); m.querySelector('#l_go').disabled = false; }; });
    m.querySelector('#l_go').onclick = async function(){ this.disabled = true; var r = await rpc('rips_staff_load', {p_customer:c.id, p_amount:cents(m.querySelector('#l_amt').value), p_method:method}); if(r && r.ok){ closeModal(); toast('Loaded. '+c.name+' now has '+money(r.credits_cents)); loadCusts(); load(true); } else { this.disabled = false; toast((r&&r.error)||'Failed'); } };
  }

  /* ---------------------------------------------------------------- settings */
  /* ---------------------------------------------------------------- mystery pool */
  var PKIND = [['single','Single'],['sealed','Sealed'],['slab','Slab'],['plush','Plush'],['merch','Merch']], PTIERS = [500,1000,2500,5000,10000]; (function(){ for(var v = 15000; v<=100000; v += 5000) PTIERS.push(v); })();
  function poolPct(t){ var r = (A.pool && A.pool.rates)||{}; return r[t]!==undefined ? r[t] : t<=500 ? 60 : t<=1000 ? 65 : t<=2500 ? 70 : t<=5000 ? 75 : t<=10000 ? 80 : 85; }
  async function loadPool(){ var r = await rpc('rips_staff_pool'); A.poolErr = !(r && r.ok); A.pool = r && r.ok ? r : null; if(A.tab==='pool' && !A.busy) paint(); }
  function paintPool(b){
    if(A.poolErr){ b.innerHTML = '<div class="sec"><div class="empty">Mystery Pool is not switched on yet (run the newest database update).</div></div>'; return; }
    if(!A.pool){ b.innerHTML = '<div class="empty">Loading…</div>'; return; }
    var cats = A.data.categories.filter(function(c){ return c.active; }); if(!A.poolCat || !cats.some(function(c){ return c.id===A.poolCat; })) A.poolCat = cats.length ? cats[0].id : null;
    var mine = A.pool.prizes.filter(function(z){ return z.category_id===A.poolCat; }), stat = A.pool.stats.find(function(x){ return x.category_id===A.poolCat; }), tiers = [];
    mine.forEach(function(z){ if(tiers.indexOf(z.tier_cents)<0) tiers.push(z.tier_cents); }); tiers.sort(function(a, c){ return a-c; });
    var h = '<div class="sec"><h2>Mystery Pool</h2><p class="note" style="margin-top:0">Load prizes into a price tier. A customer pays the tier price, plays the crane and wins one prize from that tier. Lower-value prizes come up more often. Each prize can be sold back for the tier\'s percentage, kept, or shipped.</p><div class="chips" style="margin:0 0 10px">'+cats.map(function(c){ return '<button class="chip '+(c.id===A.poolCat?'on':'')+'" data-pcat="'+c.id+'">'+esc(c.name)+'</button>'; }).join('')+'</div><button class="btn gold" id="pl_add" style="width:100%">+ Add a prize</button>'+
      (stat ? '<div class="kpis" style="margin-top:12px"><div class="kpi"><b>'+stat.plays+'</b><small>Plays</small></div><div class="kpi"><b>'+money(stat.sales_cents)+'</b><small>Sales</small></div><div class="kpi"><b>'+money(Number(stat.sales_cents)-Number(stat.payout_cents))+'</b><small>Profit so far</small></div></div>' : '')+'</div>';
    if(!tiers.length) h += '<div class="sec"><div class="empty">No prizes in this category yet.</div></div>';
    tiers.forEach(function(t){ var L = mine.filter(function(z){ return z.tier_cents===t; }), live = L.filter(function(z){ return z.qty>0; }), inv = live.reduce(function(a, z){ return a+1/z.value_cents; }, 0), ev = live.length ? live.length/inv : 0, pct = poolPct(t);
      h += '<div class="sec"><h2>'+money(t).replace(/\.00$/, '')+' tier · '+live.length+' prize'+(live.length===1?'':'s')+' in play</h2>'+(live.length ? '<div class="note" style="margin-bottom:8px">Average prize per play: <b style="color:'+(ev>t?'var(--bad)':'var(--ink)')+'">'+money(Math.round(ev))+'</b> ('+Math.round(ev/t*100)+'% of the price).'+(ev>t?' <b style="color:var(--bad)">This tier pays out more than it costs. Add lower-value prizes or move the big ones up a tier.</b>':' If every prize were sold back you would keep about '+Math.max(0, Math.round((1-ev*pct/100/t)*100))+'%.')+'</div>' : '<div class="note" style="margin-bottom:8px;color:var(--gold)">Nothing in stock, so customers do not see this tier.</div>')+
        '<div class="row" style="margin-bottom:6px"><span class="note grow">Sell-back for this tier</span><input data-rate="'+t+'" inputmode="numeric" value="'+pct+'" style="width:70px;padding:9px;border-radius:10px;background:var(--panel2);border:1px solid var(--line);text-align:center"><b>%</b><button class="btn sm" data-ratego="'+t+'">Save</button></div>'+
        L.map(function(z){ return '<div class="li"><div class="ph" style="width:54px;height:54px">'+img(z.photo_url)+'</div><div class="grow"><b>'+esc(z.name)+'</b> <span class="pill st">'+esc(z.kind)+'</span><br><small>Worth '+money(z.value_cents)+' · sells back for '+money(Math.floor(z.value_cents*pct/100))+' · '+(z.qty>0?z.qty+' in stock':'<span style="color:var(--bad)">out of stock</span>')+' · won '+z.won+'</small></div><button class="btn sm" data-pz="'+z.id+'">Edit</button></div>'; }).join('')+'</div>'; });
    b.innerHTML = h;
    b.querySelectorAll('[data-pcat]').forEach(function(x){ x.onclick = function(){ A.poolCat = Number(x.dataset.pcat); paint(); }; });
    document.getElementById('pl_add').onclick = function(){ prizeForm(null); };
    b.querySelectorAll('[data-pz]').forEach(function(x){ x.onclick = function(){ prizeForm(A.pool.prizes.find(function(z){ return String(z.id)===x.dataset.pz; })); }; });
    b.querySelectorAll('[data-ratego]').forEach(function(x){ x.onclick = async function(){ var v = parseInt(b.querySelector('[data-rate="'+x.dataset.ratego+'"]').value, 10); var r = await rpc('rips_staff_pool_rate', {p_tier:Number(x.dataset.ratego), p_pct:v}); toast(r && r.ok ? 'Sell-back saved' : ((r&&r.error)||'Failed')); loadPool(); }; });
  }
  function prizeForm(z){
    var st = { photo:z?z.photo_url:'', kind:z?z.kind:'single' };
    var m = modal('<h3>'+(z?'Edit prize':'Add a prize')+'</h3><div class="row" style="align-items:flex-start;margin-bottom:10px"><button class="art" id="pz_ph">'+(st.photo?'<img src="'+esc(st.photo)+'">':'Tap to add a photo')+'</button><div class="grow"><label class="fld"><span>NAME</span><input id="pz_name" maxlength="80" value="'+esc(z?z.name:'')+'" placeholder="Booster bundle, plush, slab…"></label></div></div>'+
      '<div class="note">WHAT IS IT?</div><div class="chips" id="pz_kinds">'+PKIND.map(function(k){ return '<button class="chip '+(st.kind===k[0]?'on':'')+'" data-kd="'+k[0]+'">'+k[1]+'</button>'; }).join('')+'</div>'+
      '<div class="three"><label class="fld"><span>WORTH ($)</span><input id="pz_val" inputmode="decimal" value="'+(z?(z.value_cents/100).toFixed(2):'')+'"></label><label class="fld"><span>TIER</span><select id="pz_tier">'+PTIERS.map(function(t){ return '<option value="'+t+'"'+(z&&z.tier_cents===t?' selected':'')+'>'+money(t).replace(/\.00$/, '')+'</option>'; }).join('')+'</select></label><label class="fld"><span>IN STOCK</span><input id="pz_qty" inputmode="numeric" value="'+(z?z.qty:1)+'"></label></div>'+
      '<p class="note">Stock counts down as the prize is won and goes back up if it is sold back. At 0 it leaves the pool.</p><div class="row">'+(z?'<button class="btn bad" id="pz_del">Remove</button>':'')+'<button class="btn grow" id="pz_no">Cancel</button><button class="btn gold grow" id="pz_go">Save</button></div>');
    m.querySelector('#pz_no').onclick = closeModal;
    m.querySelectorAll('[data-kd]').forEach(function(x){ x.onclick = function(){ st.kind = x.dataset.kd; m.querySelectorAll('[data-kd]').forEach(function(y){ y.classList.toggle('on', y===x); }); }; });
    m.querySelector('#pz_ph').onclick = async function(){ var f = await pickFile(false); if(!f) return; this.textContent = 'Uploading…'; var u = await upload(f, 1280); if(u){ st.photo = u; this.innerHTML = '<img src="'+esc(u)+'">'; } else this.textContent = 'Tap to add a photo'; };
    m.querySelector('#pz_go').onclick = async function(){ this.disabled = true; var r = await rpc('rips_staff_prize_save', {p_prize:{ id:z?z.id:null, category_id:A.poolCat, tier_cents:Number(m.querySelector('#pz_tier').value), name:m.querySelector('#pz_name').value, photo_url:st.photo, kind:st.kind, value_cents:cents(m.querySelector('#pz_val').value), qty:parseInt(m.querySelector('#pz_qty').value, 10)||0 }});
      if(r && r.ok){ closeModal(); toast('Prize saved'); loadPool(); } else { this.disabled = false; toast((r&&r.error)||'Failed'); } };
    var dl = m.querySelector('#pz_del'); if(dl) dl.onclick = async function(){ if(!confirm('Remove "'+z.name+'" from the pool?')) return; await rpc('rips_staff_prize_delete', {p_id:z.id}); closeModal(); toast('Removed'); loadPool(); };
  }
  /* ---------------------------------------------------------------- advertisements */
  var SHARE_TEXT = 'Rip packs at House Rips! Refer friends and earn credits.', SHARE_LINK = 'https://houseofcardsftwalton.com/houserips/';
  function adUrl(u){ try{ return new URL(u, location.href).href; }catch(e){ return u; } }
  function adFileName(a){ var ext = (String(a.video_url).split('?')[0].split('.').pop()||'mp4').toLowerCase(); if(!/^(mp4|mov|webm|m4v)$/.test(ext)) ext = 'mp4'; return (String(a.name).replace(/[^A-Za-z0-9 _-]/g,'').trim().replace(/\s+/g,'-')||'advertisement')+'.'+ext; }
  async function loadAds(){ var r = await rpc('rips_staff_ads'); A.adsErr = !(r && r.ok); A.ads = r && r.ok ? r.ads : null; if(A.tab==='ads' && !A.busy) paint(); }
  function uploadVideo(file, onProg){
    return new Promise(function(res){
      var ext = ((file.name||'').split('.').pop()||'mp4').toLowerCase().replace(/[^a-z0-9]/g,''); if(!/^(mp4|mov|webm|m4v)$/.test(ext)) ext = 'mp4';
      var path = 'rips-ad-'+Date.now()+'-'+Math.random().toString(36).slice(2,8)+'.'+ext, x = new XMLHttpRequest();
      x.open('POST', BASE+'/storage/v1/object/show-media/'+path); x.setRequestHeader('apikey', KEY); x.setRequestHeader('Authorization', 'Bearer '+KEY); x.setRequestHeader('Content-Type', file.type||'video/mp4'); x.setRequestHeader('x-upsert', 'true');
      x.upload.onprogress = function(e){ if(e.lengthComputable) onProg(e.loaded/e.total); };
      x.onload = function(){ res(x.status>=200 && x.status<300 ? { url:BASE+'/storage/v1/object/public/show-media/'+path } : { error:x.status===413 ? 'That video is too large to store.' : 'Upload failed ('+x.status+').' }); };
      x.onerror = function(){ res({ error:'Upload failed. Check your connection and try again.' }); };
      x.send(file);
    });
  }
  function paintAds(b){
    if(A.adsErr){ b.innerHTML = '<div class="sec"><div class="empty">Advertisements are not switched on yet (run the newest database update).</div></div>'; return; }
    if(!A.ads){ b.innerHTML = '<div class="empty">Loading…</div>'; return; }
    var h = '<div class="sec"><h2>Advertisements</h2><p class="note" style="margin-top:0">Videos to post on social media or send to customers. Upload your own, rename any of them, and use Share to post, text or save one.</p><button class="btn gold" id="ad_up" style="width:100%">Upload a video</button><div id="ad_prog" class="note" style="margin-top:8px"></div></div>';
    if(!A.ads.length) h += '<div class="sec"><div class="empty">No advertisements yet.</div></div>';
    A.ads.forEach(function(a){
      h += '<div class="sec" data-ad="'+a.id+'"><div class="row" style="margin-bottom:10px"><div class="grow"><b style="font-size:17px">'+esc(a.name)+'</b><br><small class="note">Added '+esc(new Date(a.created_at).toLocaleDateString())+(a.created_by?' by '+esc(a.created_by):'')+'</small></div><button class="btn sm" data-ren="'+a.id+'">Rename</button></div>'
        + '<video controls playsinline preload="metadata" src="'+esc(adUrl(a.video_url))+'#t=0.1" style="width:100%;max-height:62vh;background:#000;border-radius:12px;display:block"></video>'
        + '<div class="row" style="margin-top:10px"><button class="btn gold grow" data-share="'+a.id+'">Share</button><button class="btn bad" data-del="'+a.id+'">Delete</button></div></div>';
    });
    b.innerHTML = h;
    function ad(id){ return A.ads.find(function(a){ return String(a.id)===String(id); }); }
    document.getElementById('ad_up').onclick = function(){
      var i = document.createElement('input'); i.type = 'file'; i.accept = 'video/*';
      i.onchange = async function(){
        var f = i.files[0], pr = document.getElementById('ad_prog'), btn = document.getElementById('ad_up'); if(!f) return;
        if(!/^video\//.test(f.type) && !/\.(mp4|mov|webm|m4v)$/i.test(f.name||'')){ toast('Choose a video file.'); return; }
        if(f.size > 50*1024*1024){ toast('That video is over 50 MB. Trim or shrink it and try again.'); return; }
        btn.disabled = true; A.busy = true;
        var r = await uploadVideo(f, function(p){ if(pr) pr.textContent = 'Uploading… '+Math.round(p*100)+'%'; });
        A.busy = false;
        if(r.error){ btn.disabled = false; if(pr) pr.textContent = ''; toast(r.error); return; }
        var name = (f.name||'').replace(/\.[^.]*$/, '').replace(/[_-]+/g, ' ').trim().slice(0, 80) || 'New advertisement';
        var s2 = await rpc('rips_staff_ad_save', { p_id:null, p_name:name, p_url:r.url });
        toast(s2 && s2.ok ? 'Video added. Tap Rename to name it.' : ((s2&&s2.error)||'Could not save the video.')); loadAds();
      };
      i.click();
    };
    b.querySelectorAll('[data-ren]').forEach(function(x){ x.onclick = function(){
      var a = ad(x.dataset.ren), m = modal('<h3>Rename advertisement</h3><label class="fld"><span>NAME</span><input id="ad_name" maxlength="80" value="'+esc(a.name)+'"></label><div class="row"><button class="btn grow" id="ad_cancel">Cancel</button><button class="btn gold grow" id="ad_save">Save</button></div>');
      m.querySelector('#ad_cancel').onclick = closeModal;
      m.querySelector('#ad_save').onclick = async function(){ var r = await rpc('rips_staff_ad_save', { p_id:a.id, p_name:m.querySelector('#ad_name').value, p_url:null }); if(!r || !r.ok){ toast((r&&r.error)||'Could not rename.'); return; } closeModal(); toast('Renamed'); loadAds(); };
    }; });
    b.querySelectorAll('[data-del]').forEach(function(x){ x.onclick = async function(){ var a = ad(x.dataset.del); if(!confirm('Delete "'+a.name+'"? It will be removed from this list for all staff.')) return; var r = await rpc('rips_staff_ad_delete', { p_id:a.id }); toast(r && r.ok ? 'Deleted' : 'Could not delete.'); loadAds(); }; });
    b.querySelectorAll('[data-share]').forEach(function(x){ x.onclick = function(){ openShare(ad(x.dataset.share)); }; });
  }
  function openShare(a){
    var url = adUrl(a.video_url), file = null, blobUrl = null;
    var m = modal('<h3>Share "'+esc(a.name)+'"</h3><p class="note" id="sh_note">Getting the video ready…</p>'
      + '<button class="btn gold" id="sh_go" style="width:100%;margin-bottom:8px" disabled>Share to an app (Instagram, Facebook, TikTok, Messages…)</button>'
      + '<button class="btn" id="sh_save" style="width:100%;margin-bottom:8px" disabled>Save the video to this device</button>'
      + '<button class="btn" id="sh_sms" style="width:100%;margin-bottom:8px">Send a link by text</button>'
      + '<button class="btn" id="sh_copy" style="width:100%;margin-bottom:8px">Copy the video link</button>'
      + '<button class="btn" id="sh_close" style="width:100%">Close</button>');
    var note = m.querySelector('#sh_note'), go = m.querySelector('#sh_go'), save = m.querySelector('#sh_save');
    m.querySelector('#sh_close').onclick = closeModal;
    m.querySelector('#sh_sms').onclick = function(){ location.href = 'sms:?&body='+encodeURIComponent(SHARE_TEXT+' '+url+'  Join: '+SHARE_LINK); };
    m.querySelector('#sh_copy').onclick = async function(){ try{ await navigator.clipboard.writeText(url); toast('Link copied'); }catch(e){ prompt('Copy this link:', url); } };
    // the file is fetched first, so the Share press itself can open the phone's share sheet straight away
    fetch(url).then(function(r){ if(!r.ok) throw 0; return r.blob(); }).then(function(bl){
      if(!document.body.contains(m)) return;
      var type = /^video\//.test(bl.type) ? bl.type : 'video/mp4'; file = new File([bl], adFileName(a), { type:type }); blobUrl = URL.createObjectURL(file);
      save.disabled = false;
      var can = false; try{ can = !!(navigator.canShare && navigator.canShare({ files:[file] })); }catch(e){}
      if(can){ go.disabled = false; note.textContent = 'Ready. Share opens your phone\'s share menu with the video attached, so you can post it or send it in a text.'; }
      else { go.style.display = 'none'; note.textContent = 'This device cannot hand a video straight to other apps. Save the video, then post it from your gallery, or send the link.'; }
    }).catch(function(){ if(document.body.contains(m)) note.textContent = 'Could not load the video. You can still send or copy the link.'; });
    go.onclick = async function(){ try{ await navigator.share({ files:[file], title:a.name, text:SHARE_TEXT+' '+SHARE_LINK }); }catch(e){ if(e && e.name!=='AbortError') toast('Sharing did not open. Save the video instead.'); } };
    save.onclick = function(){ var l = document.createElement('a'); l.href = blobUrl; l.download = adFileName(a); document.body.appendChild(l); l.click(); l.remove(); toast('Saved to your downloads'); };
  }

  function paintSettings(b){
    var s = A.data.settings, sp = s.split, url = location.origin + location.pathname.replace(/[^/]*$/, '') + 'houserips/';
    var h = '<div class="sec"><h2>Test it like a customer</h2><p class="note" style="margin-top:0">Opens the customer screens with test money. Test play never touches real profit, stock, grail odds or Show Stats.</p><button class="btn gold" id="s_test" style="width:100%">View as customer (test mode)</button></div>';
    h += '<div class="sec"><h2>Open to customers</h2><div class="row"><div class="grow"><b>'+(s.public_open?'OPEN: customers can sign up and play':'CLOSED: staff test mode only')+'</b><br><small class="note">Customer link: '+esc(url)+'</small></div><button class="btn '+(s.public_open?'bad':'good')+'" id="s_open">'+(s.public_open?'Close':'Open')+'</button></div></div>';
    var bl = url + '?beta=' + (s.beta_code||''), nbp = Object.keys(s.beta_pulls||{}).reduce(function(a, k){ return a + Number(s.beta_pulls[k]); }, 0);
    if(s.beta_on!==undefined) h += '<div class="sec"><h2>Beta testing</h2><div class="row"><div class="grow"><b>'+(s.beta_on?'ON: beta testers can sign up and play':'OFF')+'</b><br><small class="note">'+(s.beta_testers||0)+' beta account'+(s.beta_testers===1?'':'s')+(s.beta_on?' · '+nbp+' beta pull'+(nbp===1?'':'s')+' since the last reset':'')+'</small></div><button class="btn '+(s.beta_on?'bad':'good')+'" id="s_beta">'+(s.beta_on?'Turn off':'Turn on')+'</button></div>'+
      '<p class="note" style="margin:10px 0">Beta testers sign up from your invite link and get test money they can top up themselves. Their pulls come out of the real pack stock and totals so you can watch how a pack behaves, but they cannot cash out, redeem cards or add real money. While this is on, each pack has a Reset pack button.</p>'+
      (s.beta_on ? '<div class="note" style="word-break:break-all;background:var(--panel2);border-radius:10px;padding:10px;margin-bottom:8px">'+esc(bl)+'</div><div class="row"><button class="btn gold grow" id="s_bshare">Send invite</button><button class="btn grow" id="s_bcopy">Copy link</button><button class="btn sm" id="s_bnew">New code</button></div>' : '')+'</div>';
    h += '<div class="sec"><h2>Who gets House Rips money</h2><p class="note" style="margin-top:0">Used when credits are sold or cashed out during a live show, so Show Stats splits it the right way. Must add up to 100.</p><div class="three">'+['reggie','manny','hailey'].map(function(p){ return '<label class="fld"><span>'+p.toUpperCase()+' %</span><input inputmode="numeric" data-sp="'+p+'" value="'+(sp[p]||0)+'"></label>'; }).join('')+'</div><button class="btn" id="s_split">Save split</button></div>';
    h += '<div class="sec"><h2>Cash App for add funds</h2><p class="note" style="margin-top:0">Customers are sent to this Cash App to pay. You confirm each payment in the Queue before credits load.</p><div class="row"><b style="font-size:18px">$</b><input id="s_tag" value="'+esc(s.cashtag||'')+'" placeholder="cashtag" style="flex:1;padding:11px;border-radius:11px;background:var(--panel2);border:1px solid var(--line)"><button class="btn" id="s_tagsave">Save</button></div></div>';
    h += '<div class="sec"><h2>Day-30 reminder emails</h2><div id="s_rem" class="note">Loading…</div></div>';
    h += '<div class="sec"><h2>Card payments (Square)</h2><div id="s_card" class="note">Loading…</div></div>';
    h += '<div class="sec"><h2>Referrals</h2><div id="s_ref" class="note">Loading…</div></div>';
    h += '<div class="sec"><h2>Categories</h2>'+A.data.categories.map(function(c){ return '<div class="li"><div class="grow"><b>'+esc(c.name)+'</b></div><button class="btn sm" data-cat="'+c.id+'" data-on="'+(c.active?1:0)+'">'+(c.active?'Hide':'Show')+'</button></div>'; }).join('')+'<div class="row" style="margin-top:10px"><input id="s_cat" placeholder="New category, e.g. One Piece" style="flex:1;padding:11px;border-radius:11px;background:var(--panel2);border:1px solid var(--line)"><button class="btn" id="s_catadd">Add</button></div></div>';
    b.innerHTML = h;
    document.getElementById('s_test').onclick = viewAsCustomer;
    document.getElementById('s_tagsave').onclick = async function(){ var r = await rpc('rips_staff_cashtag', {p_tag:document.getElementById('s_tag').value}); toast(r && r.ok ? 'Cash App saved: $'+r.cashtag : ((r&&r.error)||'Failed')); load(true); };
    function paintCard(c){ var el = document.getElementById('s_card'); if(!el) return; if(!c || !c.ok){ el.textContent = 'Card payments are not installed yet (run the newest database update).'; return; }
      var ex = 10000, tot = Math.ceil((ex + c.fee_fixed)*10000/(10000 - c.fee_bp));
      el.innerHTML = '<div class="row"><div class="grow"><b style="color:var(--ink)">'+(c.on?'ON: customers can add funds by card':'OFF: customers can only reload at a show')+'</b></div><button class="btn '+(c.on?'bad':'good')+'" id="sc_tog">'+(c.on?'Turn off':'Turn on')+'</button></div>'+
        '<p style="margin:10px 0 6px">Card fee charged to the customer. Set these to your Square online rate so the fee covers what Square takes:</p><div class="two"><label class="fld"><span>PERCENT (%)</span><input id="sc_bp" inputmode="decimal" value="'+(c.fee_bp/100)+'"></label><label class="fld"><span>PLUS FIXED ($)</span><input id="sc_fx" inputmode="decimal" value="'+(c.fee_fixed/100).toFixed(2)+'"></label></div><button class="btn sm" id="sc_save">Save fee</button>'+
        '<p style="margin:10px 0 0">Example: for $100.00 of credits the customer pays <b style="color:var(--ink)">'+money(tot)+'</b>.</p>'+
        '<div class="kpis" style="margin-top:12px"><div class="kpi"><b>'+c.paid_count+'</b><small>Card payments</small></div><div class="kpi"><b>'+money(c.credits_cents)+'</b><small>Credits sold by card</small></div><div class="kpi"><b>'+money(c.fees_charged_cents)+'</b><small>Card fees charged</small></div><div class="kpi"><b>'+money(c.fees_square_cents)+'</b><small>Fees Square kept</small></div><div class="kpi"><b>'+money(Number(c.fees_charged_cents)-Number(c.fees_square_cents))+'</b><small>Difference</small></div><div class="kpi"><b>'+c.unconfirmed+'</b><small>Started, not confirmed</small></div></div>'+
        '<p style="margin:10px 0 0">Credits are only added after Square confirms the payment. Card money goes to your Square account, and it cannot be sent back to a card from here, so cash outs still happen at a show.</p>';
      document.getElementById('sc_tog').onclick = async function(){ if(!c.on && !confirm('Turn on card payments? Customers will be able to buy credits online through your Square account.')) return; paintCard(await rpc('rips_staff_card', {p_on:!c.on})); };
      document.getElementById('sc_save').onclick = async function(){ var r = await rpc('rips_staff_card', {p_fee_bp:Math.round(parseFloat(document.getElementById('sc_bp').value)*100), p_fee_fixed:Math.round(parseFloat(document.getElementById('sc_fx').value)*100)}); if(r && r.ok){ toast('Fee saved'); paintCard(r); } else toast((r&&r.error)||'Failed'); };
    }
    rpc('rips_staff_card').then(paintCard);
    function paintRem(r, note){ var el = document.getElementById('s_rem'); if(!el) return; if(!r || !r.ok){ el.textContent = 'Reminder emails are not installed yet (run the newest database update).'; return; }
      el.innerHTML = '<p style="margin:0 0 10px">When a stored card reaches 30 days, the customer is emailed that it will be sold back for credits in 7 days unless they sell it or request to redeem it.</p><div class="kpis"><div class="kpi"><b>'+r.sent+'</b><small>Cards reminded so far</small></div><div class="kpi"><b>'+r.waiting+'</b><small>Due, not sent yet</small></div><div class="kpi"><b style="color:'+(r.no_email>0?'var(--gold)':'inherit')+'">'+r.no_email+'</b><small>Customers with cards, no email</small></div></div>'+(note?'<p style="margin:10px 0 0;color:var(--gold)">'+esc(note)+'</p>':'')+'<button class="btn sm" id="s_remgo" style="margin-top:10px">Send due reminders now</button><div class="row" style="margin-top:12px"><input id="s_remto" type="email" inputmode="email" placeholder="Email address for a test" style="flex:1;min-width:0;padding:11px;border-radius:11px;background:var(--panel2);border:1px solid var(--line)"><button class="btn sm" id="s_remtest">Send a test email</button></div><p id="s_remres" style="margin:8px 0 0"></p>';
      document.getElementById('s_remtest').onclick = async function(){ var to = document.getElementById('s_remto').value.trim(), out = document.getElementById('s_remres'), me = this; if(!to){ toast('Type an email address first.'); return; } me.disabled = true; out.style.color = 'inherit'; out.textContent = 'Sending…';
        var x = null; try{ var q = await fetch(BASE+'/functions/v1/rips-reminders', { method:'POST', headers:{ apikey:KEY, Authorization:'Bearer '+KEY, 'Content-Type':'application/json' }, body:JSON.stringify({ test_to:to, user:A.cred.u, pass:A.cred.pw }) }); x = q.ok ? await q.json() : null; }catch(e){}
        me.disabled = false; out.style.color = x && x.ok ? 'var(--good)' : 'var(--bad)'; out.textContent = x && x.ok ? 'Sent. Check that inbox (and the spam folder) for a message marked [TEST].' : ((x && x.error) || 'The reminder function did not answer.'); };
      document.getElementById('s_remgo').onclick = async function(){ this.disabled = true; var x = await sendReminders(); paintRem(await rpc('rips_staff_reminders'), x && x.ok ? (x.note || ('Sent '+x.sent+(x.failed?' ('+x.failed+' failed)':'')+'.')) : 'The reminder function is not installed yet.'); }; }
    rpc('rips_staff_reminders').then(function(r){ paintRem(r); });
    rpc('rips_staff_ref_totals').then(function(t){ var el = document.getElementById('s_ref'); if(!el) return; if(!t || !t.ok){ el.textContent = 'Referrals are not switched on yet.'; return; }
      el.innerHTML = '<div class="kpis"><div class="kpi"><b>'+t.referred+'</b><small>Customers referred</small></div><div class="kpi"><b>'+t.bonuses+'</b><small>$5 bonuses paid</small></div><div class="kpi"><b>'+money(t.earned_cents)+'</b><small>Referral bucks earned</small></div><div class="kpi"><b>'+money(t.bank_owed_cents)+'</b><small>Still in referral banks</small></div></div><p class="note" style="margin:10px 0 0">Referrers earn 1% of what their friends add, plus $5.00 once a friend has added $25.00 and opened $25.00 of packs. Referral bucks become credits when the customer moves them.</p>'; });
    var e2, inv = 'You are invited to beta test House Rips by House of Cards! Open packs with test money and tell us what you think. Sign up here: '+bl;
    if((e2 = document.getElementById('s_beta'))) e2.onclick = async function(){ if(s.beta_on && !confirm('Turn beta testing off? Every pack is reset to how it was before beta testers played, and beta accounts can no longer sign in.')) return; var r = await rpc('rips_staff_beta', {p_on:!s.beta_on}); toast(r && r.ok ? (r.beta_on ? 'Beta testing is on' : 'Beta testing is off. Packs were reset.') : ((r&&r.error)||'Failed')); load(true); };
    if((e2 = document.getElementById('s_bcopy'))) e2.onclick = async function(){ try{ await navigator.clipboard.writeText(bl); toast('Invite link copied'); }catch(x){ prompt('Copy this link:', bl); } };
    if((e2 = document.getElementById('s_bshare'))) e2.onclick = async function(){ if(navigator.share){ try{ await navigator.share({ title:'House Rips beta', text:inv }); }catch(x){} } else location.href = 'sms:?&body='+encodeURIComponent(inv); };
    if((e2 = document.getElementById('s_bnew'))) e2.onclick = async function(){ if(!confirm('Make a new invite code? The old link stops working for new sign-ups. Existing beta accounts keep working.')) return; var r = await rpc('rips_staff_beta', {p_new_code:true}); toast(r && r.ok ? 'New invite code made' : 'Failed'); load(true); };
    document.getElementById('s_open').onclick = async function(){ if(!s.public_open && !confirm('Open House Rips to customers? Anyone with the link will be able to sign up, and live packs can be bought with real credits.')) return; var r = await rpc('rips_staff_settings', {p_open:!s.public_open, p_split:null}); toast(r && r.ok ? 'Saved' : ((r&&r.error)||'Failed')); load(true); };
    document.getElementById('s_split').onclick = async function(){ var o = {}; b.querySelectorAll('[data-sp]').forEach(function(i){ o[i.dataset.sp] = parseInt(i.value,10)||0; }); var r = await rpc('rips_staff_settings', {p_open:null, p_split:o}); toast(r && r.ok ? 'Split saved' : ((r&&r.error)||'Failed')); load(true); };
    b.querySelectorAll('[data-cat]').forEach(function(x){ x.onclick = async function(){ var c = A.data.categories.find(function(k){ return String(k.id)===x.dataset.cat; }); await rpc('rips_staff_category_save', {p_id:c.id, p_name:c.name, p_active:x.dataset.on!=='1'}); load(true); }; });
    document.getElementById('s_catadd').onclick = async function(){ var r = await rpc('rips_staff_category_save', {p_id:null, p_name:document.getElementById('s_cat').value, p_active:true}); toast(r && r.ok ? 'Added' : ((r&&r.error)||'Failed')); load(true); };
  }

  if(!A.cred || !A.cred.u || !A.cred.pw) noAccess('Sign in to the staff area in the House of Cards app on this device, then come back.');
  else { app.innerHTML = '<div class="empty" style="padding-top:80px">Loading…</div>'; load(true); sendReminders(); if(A.tab==='ads') loadAds(); if(A.tab==='pool') loadPool(); }   // backup trigger in case the daily job did not run
  window.HRS = { A:A, load:load };
})();
