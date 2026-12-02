/* House Rips — redeem by mail (shipping cart and shipments) and "send a pack" gift links. */
(function(){
  'use strict';
  var H = window.HR, S = H.S, rpc = H.rpc, money = H.money, esc = H.esc, toast = H.toast, TC = Reveal.TC;
  var X = { peek:null, code:null };
  function pref(k, v){ try{ if(v===undefined) return localStorage.getItem(k); if(v===null) localStorage.removeItem(k); else localStorage.setItem(k, v); }catch(e){} return null; }
  function fee(v){ return v<5100 ? 672 : v<=20000 ? 972 : v<=50000 ? 1472 : 2972; }
  var RATES = [['Cards worth up to $50', 672], ['$51 to $200', 972], ['Over $200 to $500', 1472], ['Over $500', 2972]];
  function trackUrl(o){ var n = encodeURIComponent(o.tracking||''); return o.carrier==='usps' ? 'https://tools.usps.com/go/TrackConfirmAction?tLabels='+n : o.carrier==='ups' ? 'https://www.ups.com/track?tracknum='+n : o.carrier==='fedex' ? 'https://www.fedex.com/fedextrack/?trknbr='+n : 'https://www.google.com/search?q='+n; }
  function shippable(){ return S.pulls.filter(function(p){ return p.decision==='kept' && !p.redeem && !p.ship_order; }); }

  /* ------------------------------------------------------------ redeem: ship it or pick it up */
  function redeemStart(pull, pickup){
    var s = H.sheet('<h2>Redeem '+esc(pull.name||'this card')+'</h2><p>We source each card when you ask for it. Depending on the market and availability it can take <b style="color:var(--ink)">up to 4 weeks</b> before your card is ready.</p>'+
      '<button class="cta" id="rd_ship">Ship it to me</button><p style="font-size:13px;margin:8px 0 14px">Shipping is paid per card: '+money(fee(pull.value_cents))+' for this one. You can add more cards to the same order.</p>'+
      '<button class="btn" id="rd_show" style="width:100%">Pick it up at a House of Cards show (free)</button><button class="btn" id="rd_no" style="width:100%;margin-top:8px">Not now</button>');
    s.querySelector('#rd_no').onclick = H.closeSheet;
    s.querySelector('#rd_show').onclick = function(){ H.closeSheet(); pickup(); };
    s.querySelector('#rd_ship').onclick = function(){ var c = {}; c[pull.id] = 1; openCart(c); };
  }
  function openCart(sel){
    var cards = shippable(); sel = sel||{}; var last = (S.orders||[])[0] || (function(){ try{ return JSON.parse(pref('hr_addr')||'null'); }catch(e){ return null; } })() || {};
    var F = { first:last.first_name||'', last:last.last_name||'', a1:last.addr1||'', a2:last.addr2||'', city:last.city||'', state:last.state||'', zip:last.zip||'' }, agree = false;
    var s = H.sheet('<h2>Ship my cards</h2><p>Tap the cards you want in this order. Shipping is charged per card, by the card\'s value.</p><div id="sc_body"></div>');
    function draw(){
      var ids = Object.keys(sel).filter(function(id){ return sel[id] && cards.some(function(p){ return String(p.id)===id; }); }), picked = cards.filter(function(p){ return sel[p.id]; }), total = picked.reduce(function(a, p){ return a+fee(p.value_cents); }, 0);
      var by = {}; picked.forEach(function(p){ var f = fee(p.value_cents); by[f] = (by[f]||0)+1; });
      var h = '<div style="max-height:34vh;overflow:auto;margin:0 -4px 10px;padding:0 4px">'+cards.map(function(p){ var on = !!sel[p.id];
          return '<div class="li tier pickable'+(on?' picked':'')+'" data-sc="'+p.id+'" style="--tc:'+TC[p.tier]+'"><div class="ph">'+H.cardPhoto(p.photo_url)+'</div><div class="g"><b>'+esc(p.name||'Card')+'</b><small style="color:var(--good);font-weight:800">'+money(p.value_cents)+'</small></div><div style="text-align:right"><span class="ck'+(on?' on':'')+'">'+(on?'✓':'')+'</span><br><small style="color:var(--mute);font-weight:700">'+money(fee(p.value_cents))+' shipping</small></div></div>'; }).join('')+'</div>';
      h += '<div class="sec" style="margin-bottom:10px"><h2>Shipping cost</h2>'+(picked.length ? RATES.filter(function(r){ return by[r[1]]; }).map(function(r){ return '<div class="li"><div class="g"><b>'+by[r[1]]+' × '+money(r[1])+'</b><small>'+r[0]+'</small></div><div class="amt">'+money(by[r[1]]*r[1])+'</div></div>'; }).join('')+'<div class="li"><div class="g"><b style="font-size:17px">Total for '+picked.length+' card'+(picked.length===1?'':'s')+'</b></div><div class="amt" style="font-size:19px;color:var(--gold)" id="sc_total">'+money(total)+'</div></div>'
          : '<div class="empty" style="padding:14px">No cards selected yet.</div>')+'<p style="font-size:12px;color:var(--mute);margin:8px 0 0">'+RATES.map(function(r){ return r[0]+': '+money(r[1]); }).join(' · ')+' per card.</p></div>';
      h += '<div class="two" style="display:grid;grid-template-columns:1fr 1fr;gap:10px"><label class="fld"><span>FIRST NAME</span><input id="sc_first" autocomplete="given-name" maxlength="40" value="'+esc(F.first)+'"></label><label class="fld"><span>LAST NAME</span><input id="sc_last" autocomplete="family-name" maxlength="40" value="'+esc(F.last)+'"></label></div>'+
        '<label class="fld"><span>STREET ADDRESS</span><input id="sc_a1" autocomplete="address-line1" maxlength="100" value="'+esc(F.a1)+'"></label><label class="fld"><span>APT, SUITE (OPTIONAL)</span><input id="sc_a2" autocomplete="address-line2" maxlength="100" value="'+esc(F.a2||'')+'"></label>'+
        '<label class="fld"><span>CITY</span><input id="sc_city" autocomplete="address-level2" maxlength="60" value="'+esc(F.city)+'"></label><div style="display:grid;grid-template-columns:1fr 1fr;gap:10px"><label class="fld"><span>STATE</span><input id="sc_state" autocomplete="address-level1" maxlength="20" value="'+esc(F.state)+'"></label><label class="fld"><span>ZIP</span><input id="sc_zip" inputmode="numeric" autocomplete="postal-code" maxlength="10" value="'+esc(F.zip)+'"></label></div>'+
        '<label style="display:flex;gap:10px;align-items:flex-start;margin:4px 0 12px"><input type="checkbox" id="sc_agree" style="width:22px;height:22px;accent-color:var(--gold);flex:none"'+(agree?' checked':'')+'><span style="font-size:13px">I agree to pay '+(picked.length?'<b>'+money(total)+'</b>':'the')+' shipping for these cards, and I understand sourcing can take up to 4 weeks before they ship.</span></label>'+
        '<div class="err" id="sh_err"></div><button class="cta" id="sc_go"'+(picked.length?'':' disabled')+'>'+(picked.length ? 'Continue to pay '+money(total)+' on Cash App' : 'Select at least one card')+'</button><button class="btn" id="sc_no" style="width:100%;margin-top:8px">Cancel</button>';
      var body = s.querySelector('#sc_body'), sc = body.firstChild ? body.firstChild.scrollTop : 0; body.innerHTML = h; if(body.firstChild) body.firstChild.scrollTop = sc;
      function keep(){ ['first','last','a1','a2','city','state','zip'].forEach(function(k){ F[k] = s.querySelector('#sc_'+k).value; }); agree = s.querySelector('#sc_agree').checked; }
      body.querySelectorAll('[data-sc]').forEach(function(el){ el.onclick = function(){ keep(); sel[el.dataset.sc] = !sel[el.dataset.sc]; draw(); }; });
      s.querySelector('#sc_no').onclick = H.closeSheet;
      s.querySelector('#sc_go').onclick = async function(){
        keep(); var err = s.querySelector('#sh_err'), btn = this;
        if(!F.first.trim() || !F.last.trim()){ err.textContent = 'Enter your first and last name.'; return; }
        if(F.a1.trim().length<4 || F.city.trim().length<2 || F.state.trim().length<2){ err.textContent = 'Enter your full shipping address.'; return; }
        if(!/^\d{5}(-\d{4})?$/.test(F.zip.trim())){ err.textContent = 'Enter a 5-digit ZIP code.'; return; }
        if(!agree){ err.textContent = 'Tick the box to agree to the shipping fee.'; return; }
        btn.disabled = true;
        var r = await rpc('rips_ship_create', {p_token:S.token, p_pulls:ids, p_first:F.first, p_last:F.last, p_addr1:F.a1, p_addr2:F.a2, p_city:F.city, p_state:F.state, p_zip:F.zip.trim()});
        if(!r || !r.ok){ btn.disabled = false; err.textContent = (r && r.error) || 'Could not create the order. Try again.'; return; }
        pref('hr_addr', JSON.stringify({first_name:F.first, last_name:F.last, addr1:F.a1, addr2:F.a2, city:F.city, state:F.state, zip:F.zip}));
        H.fn('rips-notify', {token:S.token, id:r.request}); H.closeSheet(); await H.refresh(true); H.showWaiting();
      };
    }
    draw();
  }
  var STAT = { payment:['Waiting for staff to confirm your payment', 'var(--gold)'], pending_shipment:['Pending shipment', 'var(--mid)'], in_transit:['In transit', 'var(--good)'], delivered:['Delivered', 'var(--mute)'] };
  function shipSection(){
    var os = S.orders||[]; if(!os.length) return '';
    return '<div class="sec"><h2>Shipments</h2>'+os.map(function(o){ var st = STAT[o.status]||[o.status, 'var(--mute)'];
      return '<div style="border:1px solid var(--line);border-radius:14px;padding:12px;margin-bottom:10px"><div style="display:flex;justify-content:space-between;gap:8px;align-items:center"><b>Order #'+o.id+'</b><span style="font-size:12px;font-weight:800;color:'+st[1]+'">'+st[0].toUpperCase()+'</span></div>'+
        '<div style="display:flex;gap:6px;overflow-x:auto;margin:8px 0">'+o.cards.map(function(c){ return '<div style="flex:none;width:46px;height:64px;border-radius:6px;overflow:hidden;border:2px solid '+TC[c.tier]+'">'+H.cardPhoto(c.photo_url)+'</div>'; }).join('')+'</div>'+
        '<small style="color:var(--mute)">'+o.cards.length+' card'+(o.cards.length===1?'':'s')+' · shipping '+money(o.total_cents)+'<br>To '+esc(o.first_name+' '+o.last_name)+', '+esc(o.addr1)+(o.addr2?' '+esc(o.addr2):'')+', '+esc(o.city)+', '+esc(o.state)+' '+esc(o.zip)+'</small>'+
        (o.status==='payment' ? '<button class="btn" data-shpay="1" style="width:100%;margin-top:10px">Payment details</button>'
         : o.status==='pending_shipment' ? '<p style="font-size:13px;color:var(--mute);margin:8px 0 0">Paid. We are sourcing and packing your cards. This can take up to 4 weeks. Tracking shows here when it ships.</p>'
         : o.status==='in_transit' ? '<a class="btn good" href="'+esc(trackUrl(o))+'" target="_blank" rel="noopener" style="display:block;text-align:center;text-decoration:none;margin-top:10px">Track package · '+esc(String(o.carrier||'').toUpperCase())+' '+esc(o.tracking||'')+'</a>'
         : '<p style="font-size:13px;color:var(--mute);margin:8px 0 0">Delivered '+new Date(o.delivered_at).toLocaleDateString()+'.</p>')+'</div>'; }).join('')+'</div>';
  }
  function wireShip(m){ m.querySelectorAll('[data-shpay]').forEach(function(b){ b.onclick = function(){ H.showWaiting(); }; }); var sb = m.querySelector('#mc_ship'); if(sb) sb.onclick = function(){ openCart({}); }; }

  /* ------------------------------------------------------------ send a pack */
  function giftLink(code){ return location.origin + location.pathname.replace(/[^/]*$/, '') + '?gift=' + code; }
  function shareGift(code, gname){
    var url = giftLink(code), msg = 'I got you a '+gname+' pack on House Rips! Open it free here: '+url;
    var s = H.sheet('<h2>Your gift pack is ready</h2><p>Send this link to your friend. When they sign in or sign up, the pack is theirs to open for free.</p><div style="word-break:break-all;background:var(--panel2);border:1px solid var(--line);border-radius:12px;padding:12px;margin-bottom:12px;font-size:13px" id="gf_url">'+esc(url)+'</div>'+
      '<button class="cta" id="gf_share">Share the link</button><div class="row" style="margin-top:8px"><button class="btn" id="gf_copy">Copy link</button><button class="btn" id="gf_sms">Send by text</button></div><p style="font-size:12px;margin:12px 0 0">The link works once. Until someone claims it you can take the pack back for a full refund from the Refer tab.</p><button class="btn" id="sh_close" style="width:100%;margin-top:8px">Done</button>');
    s.querySelector('#sh_close').onclick = H.closeSheet;
    s.querySelector('#gf_copy').onclick = async function(){ try{ await navigator.clipboard.writeText(url); toast('Link copied'); }catch(e){ prompt('Copy this link:', url); } };
    s.querySelector('#gf_sms').onclick = function(){ location.href = 'sms:?&body='+encodeURIComponent(msg); };
    s.querySelector('#gf_share').onclick = async function(){ if(navigator.share){ try{ await navigator.share({ title:'A House Rips pack for you', text:msg }); }catch(e){} } else { try{ await navigator.clipboard.writeText(url); toast('Link copied'); }catch(e){ prompt('Copy this link:', url); } } };
  }
  function sendPack(g){
    var s = H.sheet('<h2>Send a '+esc(g.name)+' pack</h2><p>Buy one pack for a friend or family member. You get a link to text or email them. They open the pack for free in their own account'+(S.me.is_test||S.me.is_beta?'':', and if they are new they count as your referral')+'.</p><div class="wait" style="text-align:left"><div><b>'+money(g.price_cents)+' comes out of your credits now</b><br><small style="color:var(--mute)">The card they pull is theirs. If nobody claims the link you can take the pack back for a full refund.</small></div></div><div class="err" id="sh_err"></div><button class="cta" id="gf_go">Buy and get the link · '+money(g.price_cents)+'</button><button class="btn" id="sh_close" style="width:100%;margin-top:8px">Not now</button>');
    s.querySelector('#sh_close').onclick = H.closeSheet;
    s.querySelector('#gf_go').onclick = async function(){ var b = this; if(b.disabled) return; if(S.me.credits_cents<g.price_cents){ s.querySelector('#sh_err').textContent = 'Not enough credits. Add funds first.'; return; } b.disabled = true;
      var r = await rpc('rips_gift_buy', {p_token:S.token, p_game:g.id}); if(r && r.ok){ S.me.credits_cents = r.credits_cents; H.closeSheet(); H.refresh(true); shareGift(r.code, g.name); } else { b.disabled = false; s.querySelector('#sh_err').textContent = (r && r.error) || 'Could not buy it. You were not charged.'; } };
  }
  function sentHtml(){
    var l = (S.gifts && S.gifts.sent)||[]; if(!l.length) return '';
    return '<div class="sec"><h2>Packs you sent</h2>'+l.map(function(f){ return '<div class="li"><div class="g"><b>'+esc(f.game)+'</b><small>'+(f.status==='sent' ? 'Link not used yet' : f.status==='claimed' ? 'Claimed by '+esc(f.to||'a friend')+', not opened yet' : 'Opened by '+esc(f.to||'a friend'))+' · '+new Date(f.created_at).toLocaleDateString()+'</small></div>'+(f.status==='sent' ? '<div style="display:flex;flex-direction:column;gap:6px"><button class="btn" style="padding:8px 10px;font-size:13px" data-gfl="'+esc(f.code)+'" data-gfn="'+esc(f.game)+'">Link</button><button class="btn bad" style="padding:8px 10px;font-size:13px" data-gfx="'+f.id+'">Take back</button></div>' : '<div class="amt">'+money(f.price_cents)+'</div>')+'</div>'; }).join('')+'</div>';
  }
  function wireSent(m){
    m.querySelectorAll('[data-gfl]').forEach(function(b){ b.onclick = function(){ shareGift(b.dataset.gfl, b.dataset.gfn); }; });
    m.querySelectorAll('[data-gfx]').forEach(function(b){ b.onclick = async function(){ if(!confirm('Take this pack back? The link stops working and you are refunded.')) return; b.disabled = true; var r = await rpc('rips_gift_cancel', {p_token:S.token, p_gift:Number(b.dataset.gfx)}); toast(r && r.ok ? 'Pack taken back. Credits refunded.' : ((r&&r.error)||'Could not take it back.')); H.refresh(true); }; });
  }
  function inbox(){ return (S.gifts && S.gifts.inbox)||[]; }
  function giftFor(g){ return inbox().find(function(f){ return String(f.game_id)===String(g.id); }) || null; }
  function inboxHtml(){ return inbox().map(function(f){ return '<button class="giftbar" data-gopen="'+f.game_id+'"><span style="font-size:26px">🎁</span><span style="flex:1;text-align:left"><b>'+esc(f.from)+' sent you a pack</b><br><small>'+esc(f.game)+' · tap to open it free</small></span><span style="font-weight:900">OPEN ›</span></button>'; }).join(''); }
  function wireInbox(m){ m.querySelectorAll('[data-gopen]').forEach(function(b){ b.onclick = function(){ Reveal.unlock(); H.openGame(b.dataset.gopen); }; }); }

  /* the link a friend opens: remember the code, show who it is from on the sign-in screen, claim it once they are in */
  async function init(){
    var qs = new URLSearchParams(location.search), c = (qs.get('gift')||'').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 16); if(c) pref('hr_gift', c);
    X.code = pref('hr_gift'); if(!X.code || H.TEST) return;
    var r = await rpc('rips_gift_peek', {p_code:X.code}); X.peek = r && r.ok ? r : null;
    if(r && r.ok===false && !S.token){ X.dead = r.error; }
    if(X.peek && X.peek.ref_code && !pref('hr_ref')) pref('hr_ref', X.peek.ref_code);       // a new sign-up from this link is the sender's referral
  }
  function authBanner(){
    if(X.peek) return '<div class="giftbar" style="cursor:default"><span style="font-size:30px">🎁</span><span style="flex:1;text-align:left"><b>'+esc(X.peek.from)+' sent you a '+esc(X.peek.game)+' pack</b><br><small>Sign in or sign up and it is yours to open, free.</small></span></div>';
    if(X.dead) return '<div class="wait" style="text-align:left"><div><b>About your gift link</b><br><small style="color:var(--mute)">'+esc(X.dead)+'</small></div></div>';
    return '';
  }
  async function afterAuth(){
    var code = pref('hr_gift'); if(!code || !S.token || H.TEST || X.claiming) return; X.claiming = true;
    var r = await rpc('rips_gift_claim', {p_token:S.token, p_code:code}); X.claiming = false;
    if(r && r.error==='auth') return;
    pref('hr_gift', null); X.peek = null; X.code = null;
    if(r && r.ok){ await H.refresh(true);
      var s = H.sheet('<div style="text-align:center"><div style="font-size:60px;line-height:1">🎁</div><h2 style="margin-top:8px">'+esc(r.from)+' sent you a pack!</h2><p>'+esc(r.game)+' is waiting for you. It is free to open and the card you pull is yours.</p></div><button class="cta" id="gf_open">Open it now</button><button class="btn" id="sh_close" style="width:100%;margin-top:8px">Later</button>');
      s.querySelector('#sh_close').onclick = H.closeSheet; s.querySelector('#gf_open').onclick = function(){ H.closeSheet(); Reveal.unlock(); H.openGame(r.game_id); };
    } else if(r && r.error && !r.mine) toast(r.error);
  }
  window.HRX = { init:init, afterAuth:afterAuth, authBanner:authBanner, redeemStart:redeemStart, openCart:openCart, shipSection:shipSection, wireShip:wireShip, shippable:shippable,
                 sendPack:sendPack, sentHtml:sentHtml, wireSent:wireSent, giftFor:giftFor, inboxHtml:inboxHtml, wireInbox:wireInbox, fee:fee, X:X };
})();
