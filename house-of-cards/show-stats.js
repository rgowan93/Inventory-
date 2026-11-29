/* House of Cards — Show Stats: live show-day ledger, vending-machine tallies,
   end-of-show settlement + PDF reports. Staff only. Money math lives in show-math.js
   (unit-tested); this file is UI + sync. Multiple staff devices can work the same
   show at once — state lives in Supabase and re-syncs every few seconds. */

const SS_FORMS=[['cash','Cash'],['cashapp','Cash App'],['venmo','Venmo'],['paypal','PayPal'],['zelle','Zelle'],['square','Square']];
const SS_PEOPLE=[['reggie','Reggie'],['manny','Manny'],['hailey','Hailey']];
const SS_BOXES=[['cash','Cash'],['cashapp','Cash App'],['venmo','Venmo'],['paypal','PayPal'],['square','Square'],['zelle_reggie','Zelle — Reggie'],['zelle_manny','Zelle — Manny'],['zelle_hailey','Zelle — Hailey']];
const SS_FORM_NAME={}; SS_FORMS.forEach(f=>SS_FORM_NAME[f[0]]=f[1]); SS_FORM_NAME.trade='Trade';
const SS_PERSON_NAME={}; SS_PEOPLE.forEach(p=>SS_PERSON_NAME[p[0]]=p[1]);
function ssCap(s){ s=String(s||''); return s.charAt(0).toUpperCase()+s.slice(1); }

let _ss={ wrap:null, data:null, tab:'sales', sel:{form:null,person:null,dir:1}, photo:null, amt:'', busy:false, poll:null, hold:null, winUp:null, pending:{}, pendingSw:{},
  sw:{ photo:null, val:'', price:'', owner:'reggie' },
  comp:{ forms:[], lines:{}, tradePersons:[], tradeVals:{} } };
function ssCompReset(){ _ss.comp={ forms:[], lines:{}, tradePersons:[], tradeVals:{} }; _ss.amt=''; _ss.sel={form:null,person:null,dir:1}; }

async function ssCreds(){ const c=await _staffCreds(); return c; }
/* Cached-creds-only variant for the background poll: never opens a login modal,
   Face ID sheet, or password prompt from a timer. Seeds the in-memory hash from the
   saved one-tap credential so staying signed in means staying unlocked. */
function ssCredsCached(){ const s=staffSession(); if(!s)return null;
  if(!_staffPw){ try{ const saved=savedStaffCred(); if(saved&&saved.u===s.username&&saved.pw)_staffPw=saved.pw; }catch(e){} }
  if(!_staffPw)return null; return {p_user:s.username,p_pass:_staffPw}; }

/* ---- safe server calls -----------------------------------------------------------
   Every tally tap and every saved sale carries a one-time id (p_op). If the reply is lost
   on a weak signal we send the SAME id again and the server refuses to count it twice.
   Until the server supports ids (older database) we never auto-resend. */
let _ssOpOk=null;
function ssOpId(){ try{ const a=new Uint8Array(12); crypto.getRandomValues(a); return Array.from(a,b=>b.toString(16).padStart(2,'0')).join(''); }catch(e){ return 'op'+Date.now()+Math.random().toString(36).slice(2); } }
async function ssPost(fn,args,ms){
  const {base,key}=sbBase(); if(!base||!key)return {status:0};
  const ac=new AbortController(), t=setTimeout(()=>ac.abort(), ms||9000);
  try{ const r=await fetch(base+'/rest/v1/rpc/'+fn,{method:'POST',signal:ac.signal,headers:{apikey:key,Authorization:'Bearer '+key,'Content-Type':'application/json'},body:JSON.stringify(args||{})});
    let j=null; try{ j=await r.json(); }catch(e){} return {status:r.status,json:j};
  }catch(e){ return {status:0}; } finally{ clearTimeout(t); }
}
async function ssCall(fn,args,op,tries){
  tries=tries||3;
  for(let i=0;i<tries;i++){
    const withOp=!!op && _ssOpOk!==false;
    const r=await ssPost(fn, withOp?Object.assign({p_op:op},args):args, 9000);
    if(r.status>=200&&r.status<300){ if(withOp)_ssOpOk=true; return r.json; }
    if(r.status===404&&withOp){ _ssOpOk=false; i--; continue; }   // database not upgraded yet: plain call
    if(!withOp)return null;                                        // cannot prove it didn't save: never resend
    await new Promise(res=>setTimeout(res,600*(i+1)));
  }
  return null;
}
/* Photo upload built for a busy table: shrink on the phone first (about 10x smaller),
   then send with a time limit and automatic re-tries to the SAME file name. */
async function ssUploadPhoto(file){
  const {base,key}=sbBase(); if(!base||!key)return null;
  let f=file; try{ f=await compressImage(file,1280,0.72); }catch(e){}
  const path=Date.now()+'-'+Math.random().toString(36).slice(2,8)+'.jpg';
  for(let i=0;i<3;i++){
    const ac=new AbortController(), t=setTimeout(()=>ac.abort(), 20000+i*10000);
    try{ const r=await fetch(base+'/storage/v1/object/show-media/'+path,{method:'POST',signal:ac.signal,headers:{apikey:key,Authorization:'Bearer '+key,'Content-Type':f.type||'image/jpeg','x-upsert':'true'},body:f});
      if(r.ok)return {path:path,url:base+'/storage/v1/object/public/show-media/'+path};
    }catch(e){} finally{ clearTimeout(t); }
    await new Promise(res=>setTimeout(res,500*(i+1)));
  }
  return null;
}
/* Pick/take the sale photo: the picture shows instantly and uploads in the background. */
function ssStartPhoto(f){
  const tok={}; _ss.photoTok=tok;
  let local=''; try{ local=URL.createObjectURL(f); }catch(e){}
  _ss.photo={url:local,local:true,file:f}; ssPhotoPaint();
  _ss.photoUp=ssUploadPhoto(f).then(up=>{
    if(_ss.photoTok!==tok)return null;
    if(up)_ss.photo=up; else { _ss.photo={url:local,local:true,failed:true,file:f}; toast('Photo did not upload. Tap Retry.'); }
    ssPhotoPaint(); return up; });
}

function openShowStats(){
  if(!staffSession()){ openLogin(); return; }
  if(_ss.poll){ clearInterval(_ss.poll); _ss.poll=null; }
  ssHoldStop();
  if(_ss.winUp){ window.removeEventListener('pointerup',_ss.winUp); window.removeEventListener('pointercancel',_ss.winUp); _ss.winUp=null; } if(_ss.winMove){ window.removeEventListener('pointermove',_ss.winMove); _ss.winMove=null; }
  const ex=document.querySelector('.ssmodal'); if(ex)ex.remove();
  const w=document.createElement('div'); w.className='scanmodal pagewrap ssmodal'; document.body.appendChild(w);
  w.innerHTML='<div class="card pagecard">'+pageHead('Show stats','ss_x')+'<div id="ss_body"><div class="muted">Loading…</div></div></div>';
  _ss.wrap=w; _ss.tab='sales'; _ss.photo=null; _ss.pending={}; _ss.pendingSw={}; _ss.sig=null; _ss.sw={photo:null,val:'',price:'',owner:'reggie'}; ssCompReset();
  ssWireTallies(w);
  ssNoPull(w);
  const close=()=>{ if(_ss.poll){ clearInterval(_ss.poll); _ss.poll=null; } ssHoldStop();
    if(_ss.winUp){ window.removeEventListener('pointerup',_ss.winUp); window.removeEventListener('pointercancel',_ss.winUp); _ss.winUp=null; } if(_ss.winMove){ window.removeEventListener('pointermove',_ss.winMove); _ss.winMove=null; }
    _ss.wrap=null; w.remove(); };
  w.querySelector('#ss_x').onclick=close;
  ssRefresh();
  _ss.poll=setInterval(()=>ssRefresh(true), 8000);   // live sync; repaints only when something changed
}

/* Hard-block pull-to-refresh while Show Stats is open: when the page is already at the
   top, a further downward drag is only the browser's refresh gesture — swallow it.
   (Some phones ignore the CSS overscroll rules, so this is enforced in JS too.) */
function ssNoPull(w){
  let y0=0;
  w.addEventListener('touchstart',e=>{ if(e.touches&&e.touches.length)y0=e.touches[0].clientY; },{passive:true});
  w.addEventListener('touchmove',e=>{
    if(!e.touches||!e.touches.length)return;
    const card=w.querySelector('.pagecard');
    const atTop=!card||card.scrollTop<=0;
    if(atTop && (e.touches[0].clientY-y0)>0){ try{ e.preventDefault(); }catch(_){} }
  },{passive:false});
}

/* true while the staffer is mid-something a repaint would destroy */
function ssUserBusy(){
  if(_ss.hold)return true;                                        // finger down on a tally box
  const w=_ss.wrap; if(!w)return false;
  const inputs=w.querySelectorAll('input');                       // anything typed anywhere (sale amount, split lines, trade values, start form)
  for(let i=0;i<inputs.length;i++){ if(inputs[i].value)return true; }
  const sf=w.querySelector('#ss_startform'); if(sf&&sf.children.length)return true; // start-show form open
  if(_ss.comp&&(_ss.comp.forms.length>1||_ss.comp.tradePersons.length))return true; // building a split/trade
  const a=document.activeElement;
  if(a&&w.contains(a)&&/^(INPUT|SELECT|TEXTAREA)$/.test(a.tagName))return true;     // focused in any field
  if(_ss.sw&&(_ss.sw.photo||_ss.sw.val||_ss.sw.price))return true;                  // setting up a stopwatch prize
  return false;
}

async function ssRefresh(silent){
  if(!_ss.wrap)return;
  const c = silent ? ssCredsCached() : await ssCreds();
  if(!c){ if(!silent)toast('Unlock to view.'); return; }
  const r=await sbRpc('show_live_get',c);
  if(!r||r.ok!==true){ if(!silent){ const b=_ss.wrap&&_ss.wrap.querySelector('#ss_body'); if(b)b.innerHTML='<div class="muted">Could not load. <button class="sm ghost" onclick="ssRefresh()">Retry</button></div>'; } return; }
  // overlay tally bumps still in flight, so a refresh can't clobber (or double-revert) them
  if(r.tallies){ const pend=_ss.pending||{}; Object.keys(pend).forEach(b=>{ if(pend[b]) r.tallies[b]=Math.max(0,(r.tallies[b]||0)+pend[b]); }); }
  if(r.prizes){ const pend=_ss.pendingSw||{}; Object.keys(pend).forEach(k=>{ const d2=pend[k]; if(!d2)return;
    const ix=k.indexOf(':'); const pid=+k.slice(0,ix), bx=k.slice(ix+1);
    for(const p of r.prizes){ if(p.id===pid){ p.plays=p.plays||{}; p.plays[bx]=Math.max(0,(p.plays[bx]||0)+d2); break; } } }); }
  const sig=JSON.stringify([r.show,r.entries,r.tallies,r.prizes]);
  // don't repaint over someone mid-entry — and do NOT record the signature, so the
  // screen catches up on the next quiet poll (_ss.sig always describes what's painted)
  if(silent && ssUserBusy()){ _ss.data=r; return; }
  // nothing changed since last paint → leave the screen alone (no flicker)
  if(silent && sig===_ss.sig){ _ss.data=r; return; }
  _ss.data=r; _ss.sig=sig; ssPaint();
}

function ssPaint(){
  if(!_ss.wrap)return; const body=_ss.wrap.querySelector('#ss_body'); if(!body)return;
  const d=_ss.data||{};
  if(!d.show){ ssPaintIdle(body); return; }
  ssPaintLive(body, d);
}

/* ---------- idle: start a show + history ---------- */
function ssPaintIdle(body){
  body.innerHTML=
    '<div class="card" style="text-align:center">'+
      '<div class="muted" style="margin-bottom:10px">No show is running.</div>'+
      '<button class="gold" style="width:100%;font-size:17px;padding:15px" onclick="ssStartForm()">'+svgIcon('plus')+' Start show</button>'+
    '</div>'+
    '<div id="ss_startform"></div>'+
    '<hr class="sep"><div class="acct-sec">'+svgIcon('chart')+' Profit per show</div><div id="ss_chart"><div class="muted">Loading…</div></div>'+
    '<div class="acct-sec" style="margin-top:14px">'+svgIcon('box')+' Past shows &amp; PDF log</div><div id="ss_hist"><div class="muted">Loading…</div></div>';
  ssLoadHistory();
}

function ssStartForm(){
  const box=_ss.wrap&&_ss.wrap.querySelector('#ss_startform'); if(!box)return;
  box.innerHTML='<div class="card">'+
    '<label class="fld"><span>Show name (optional)</span><input id="ssf_name" placeholder="e.g. Fort Walton — Aug show"/></label>'+
    '<label class="fld"><span>Cash drawer starting amount (USD)</span><input id="ssf_cash" type="text" inputmode="decimal" value="200.00" placeholder="e.g. 200.00"/></label>'+
    '<div class="muted" style="font-size:12px;margin:-4px 0 8px">At the end of the show, $200 stays in the drawer for the next show before the cash is divided.</div>'+
    '<label class="fld"><span>Whose cash is the float? (it goes back to them at the end)</span><select id="ssf_owner">'+SS_PEOPLE.map(p=>'<option value="'+p[0]+'"'+(p[0]==='reggie'?' selected':'')+'>'+p[1]+'</option>').join('')+'</select></label>'+
    '<div class="row" style="margin-top:8px"><button class="gold" id="ssf_go" style="flex:1">Start the show</button></div></div>';
  box.querySelector('#ssf_go').onclick=async()=>{
    const amt=parseFloat((box.querySelector('#ssf_cash').value||'').replace(/[^0-9.]/g,''));
    if(isNaN(amt)||amt<0){ toast('Enter the starting cash amount (0 is fine).'); return; }
    const c=await ssCreds(); if(!c)return;
    const r=await sbRpc('show_start',Object.assign({p_name:(box.querySelector('#ssf_name').value||'').trim(),p_cash_start_cents:Math.round(amt*100),p_float_owner:box.querySelector('#ssf_owner').value},c));
    if(r&&r.ok){ toast(r.existing?'A show is already running — joining it.':'Show started! 🎪'); ssRefresh(); }
    else toast((r&&r.error)||'Could not start the show.');
  };
  setTimeout(()=>{ const n=box.querySelector('#ssf_name'); if(n)n.focus(); },60);
}

async function ssLoadHistory(){
  const c=await ssCreds(); if(!c)return;
  const r=await sbRpc('show_reports_list',c);
  const hist=_ss.wrap&&_ss.wrap.querySelector('#ss_hist'), chart=_ss.wrap&&_ss.wrap.querySelector('#ss_chart');
  if(!hist||!chart)return;
  if(!r||r.ok!==true){ hist.innerHTML='<div class="muted">Could not load history.</div>'; chart.innerHTML=''; return; }
  const shows=r.shows||[];
  if(!shows.length){ hist.innerHTML='<div class="muted">No finished shows yet.</div>'; chart.innerHTML='<div class="muted">The tracking graph appears after your first show.</div>'; return; }
  hist.innerHTML=shows.map(s=>{ const dt=s.ended_at?new Date(s.ended_at).toLocaleDateString():'';
    const sameDay=s.ended_at && (new Date(s.ended_at).toDateString()===new Date().toDateString());
    return '<div class="ordcard"><div class="ordhead"><b>'+esc(s.name||('Show #'+s.show_id))+'</b><span class="ordstatus s_complete">'+mUSD(s.profit_cents||0)+'</span></div>'+
      '<div class="muted">'+dt+'</div>'+
      '<div class="row" style="gap:6px;margin-top:8px;flex-wrap:wrap"><button class="sm ghost" onclick="openShowReport('+(+s.show_id)+')">View report</button>'+
      (s.pdf_url?('<button class="sm ghost" data-url="'+esc(s.pdf_url)+'" onclick="openUrl(this.dataset.url)">PDF</button>'):'')+
      (sameDay?('<button class="sm ghost" style="color:#F4B400" onclick="ssResume('+(+s.show_id)+')">Resume show</button>'):'')+
      '<button class="sm ghost" style="color:#ff6a5c" onclick="ssDeleteShow('+(+s.show_id)+')">Delete</button>'+
      '</div></div>'; }).join('');
  // profit chart — oldest → newest bars
  const seq=shows.slice().reverse();
  const w=Math.max(280, Math.min(520, seq.length*64)), h=170, pad=26;
  const max=Math.max(1, ...seq.map(s=>s.profit_cents||0)), min=Math.min(0, ...seq.map(s=>s.profit_cents||0));
  const span=max-min||1;
  const bw=Math.min(46,(w-pad*2)/seq.length*0.7);
  let bars='';
  seq.forEach((s,i)=>{ const x=pad+((w-pad*2)/seq.length)*(i+0.5)-bw/2;
    const v=s.profit_cents||0; const y0=pad+((h-pad*2)*(max-Math.max(0,v))/span); const y1=pad+((h-pad*2)*(max-Math.min(0,v))/span);
    bars+='<rect x="'+x.toFixed(1)+'" y="'+y0.toFixed(1)+'" width="'+bw.toFixed(1)+'" height="'+Math.max(2,(y1-y0)).toFixed(1)+'" rx="4" fill="'+(v>=0?'url(#ssg)':'#ef4a3d')+'"/>'+
      '<text x="'+(x+bw/2).toFixed(1)+'" y="'+(y0-5).toFixed(1)+'" text-anchor="middle" font-size="10" fill="#c7ccdf">'+('$'+Math.round(v/100))+'</text>'+
      '<text x="'+(x+bw/2).toFixed(1)+'" y="'+(h-6)+'" text-anchor="middle" font-size="9" fill="#8f96b0">'+(s.ended_at?new Date(s.ended_at).toLocaleDateString(undefined,{month:'numeric',day:'numeric'}):'')+'</text>'; });
  chart.innerHTML='<div class="card" style="overflow-x:auto"><svg width="'+w+'" height="'+h+'" viewBox="0 0 '+w+' '+h+'" style="display:block;margin:0 auto">'+
    '<defs><linearGradient id="ssg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#c084fc"/><stop offset="1" stop-color="#38bdf8"/></linearGradient></defs>'+bars+'</svg></div>';
}

/* Same-day resume: reopen an ended show for last-minute deals. Ending it again
   recomputes everything and REPLACES the saved report + PDF. */
async function ssResume(id){
  if(!confirm('Resume this show? New sales and tallies will be added to it, and when you End Show again the saved report is REPLACED with the updated numbers.'))return;
  const c=await ssCreds(); if(!c)return;
  const r=await sbRpc('show_reopen',Object.assign({p_show:id},c));
  if(r&&r.ok){ toast('Show resumed — log those last deals! 🎪'); _ss.sig=null; ssRefresh(); }
  else toast((r&&r.error)||'Could not resume the show.');
}

/* Permanent delete, gated by the delete code (checked on the server only). */
function ssDeleteShow(id){
  if(document.querySelector('.ssdel-sheet'))return;
  const w=document.createElement('div'); w.className='wsheet-wrap show ssdel-sheet'; document.body.appendChild(w);
  const close=()=>w.remove();
  w.innerHTML='<div class="wsheet-back"></div><div class="wsheet"><div class="wsheet-grip"></div>'+
    '<div class="wsheet-h">Delete show</div>'+
    '<div style="text-align:center;margin-bottom:12px;line-height:1.5">This <b>permanently deletes</b> the show — its ledger, tallies, report and PDF link. Enter the delete code to continue.</div>'+
    '<label class="fld"><span>Delete code</span><input id="ssd_code" type="password" inputmode="numeric" autocomplete="off"/></label>'+
    '<div class="row" style="gap:10px;margin-top:8px"><button class="ghost" id="ssd_no" style="flex:1">Cancel</button><button class="red" id="ssd_yes" style="flex:1">Delete forever</button></div></div>';
  w.querySelector('.wsheet-back').onclick=close;
  w.querySelector('#ssd_no').onclick=close;
  w.querySelector('#ssd_yes').onclick=async()=>{
    const btn=w.querySelector('#ssd_yes'); if(btn.disabled)return;
    const code=(w.querySelector('#ssd_code').value||'').trim();
    if(!code){ toast('Enter the delete code.'); return; }
    btn.disabled=true; btn.textContent='Deleting…';
    const c=await ssCreds(); if(!c){ close(); return; }
    const r=await sbRpc('show_delete',Object.assign({p_show:id,p_code:code},c));
    if(r&&r.ok){ close(); toast('Show deleted.'); _ss.sig=null; ssRefresh(); }
    else { btn.disabled=false; btn.textContent='Delete forever'; toast((r&&r.error)||'Could not delete.'); }
  };
  setTimeout(()=>{ const n=w.querySelector('#ssd_code'); if(n)n.focus(); },80);
}

/* ---------- live show ---------- */
function ssPaintLive(body, d){
  const s=d.show, entries=d.entries||[], tallies=d.tallies||{};
  const started=new Date(s.started_at);
  const net={}; SS_FORMS.forEach(f=>net[f[0]]=0);
  let tradeTotal=0;
  entries.forEach(e=>{ const sg=(e.direction===-1?-1:1)*e.amount_cents;
    if(e.pay_form==='trade'){ tradeTotal+=sg; return; }               // trades are goods, not money
    if(net[e.pay_form]!=null)net[e.pay_form]+=sg; });
  const drawer=(s.cash_start_cents||0)+net.cash;
  const tallyTotal=SS_BOXES.reduce((a,b)=>a+(tallies[b[0]]||0),0)*1000;
  const salesTotal=SS_FORMS.reduce((a,f)=>a+net[f[0]],0);
  const swT=(d.prizes||[]).reduce((a,p)=>a+SS_BOXES.reduce((x,b)=>x+((p.plays||{})[b[0]]||0),0)*p.play_price_cents,0);

  body.innerHTML=
    '<div class="card"><div class="ordhead"><b>'+esc(s.name||'Live show')+'</b><span class="ordstatus s_paid">LIVE</span></div>'+
      '<div class="muted">Started '+started.toLocaleString()+' · float '+mUSD(s.cash_start_cents)+' ('+esc(SS_PERSON_NAME[s.float_owner]||s.float_owner)+')</div>'+
      '<div class="row" style="gap:10px;margin-top:10px;flex-wrap:wrap">'+
        '<div class="ss-kpi"><span>Sales</span><b>'+mUSD(salesTotal)+'</b></div>'+
        '<div class="ss-kpi"><span>Machine</span><b>'+mUSD(tallyTotal)+'</b></div>'+
        '<div class="ss-kpi"><span>Drawer</span><b>'+mUSD(drawer)+'</b></div>'+
        (swT?('<div class="ss-kpi"><span>Stopwatch</span><b id="ss_kpi_sw">'+mUSD(swT)+'</b></div>'):'')+
        (tradeTotal?('<div class="ss-kpi"><span>Trade</span><b>'+mUSD(tradeTotal)+'</b></div>'):'')+
      '</div></div>'+
    '<div class="subtabs" style="justify-content:center">'+
      '<button id="ss_tab_sales" class="'+(_ss.tab==='sales'?'on':'')+'">Sales</button>'+
      '<button id="ss_tab_game" class="'+(_ss.tab==='game'?'on':'')+'">Game</button>'+
      '<button id="ss_tab_sw" class="'+(_ss.tab==='sw'?'on':'')+'">Stopwatch</button>'+
    '</div>'+
    '<div id="ss_tabbody"></div>'+
    '<hr class="sep"><div class="row"><button class="red" id="ss_end" style="flex:1">'+svgIcon('lock')+' End show now</button></div>';
  body.querySelector('#ss_tab_sales').onclick=()=>{ _ss.tab='sales'; ssPaint(); };
  body.querySelector('#ss_tab_game').onclick=()=>{ _ss.tab='game'; ssPaint(); };
  body.querySelector('#ss_tab_sw').onclick=()=>{ _ss.tab='sw'; ssPaint(); };
  body.querySelector('#ss_end').onclick=ssEndShow;
  if(_ss.tab==='game') ssPaintGame(body.querySelector('#ss_tabbody'), d);
  else if(_ss.tab==='sw') ssPaintSw(body.querySelector('#ss_tabbody'), d);
  else ssPaintSales(body.querySelector('#ss_tabbody'), d);
}

function ssMoney(v){ const a=parseFloat(String(v||'').replace(/[^0-9.]/g,'')); return (a>0)?Math.round(a*100):0; }

function ssPaintSales(box, d){
  const entries=d.entries||[];
  const comp=_ss.comp;
  const chip=(cls,key,label,sel)=>'<button class="ss-chip'+(sel?' on':'')+'" data-'+cls+'="'+key+'">'+label+'</button>';
  const single = comp.forms.length===1 && comp.forms[0]!=='trade';
  let inner='';
  inner+='<div class="ss-lbl">Payment — tap all that apply</div><div class="ss-chips">'+
    SS_FORMS.concat([['trade','Trade']]).map(f=>chip('form',f[0],f[1],comp.forms.indexOf(f[0])>=0)).join('')+'</div>';
  if(single || !comp.forms.length){
    // classic one-line sale — shown even before a payment is picked, so entering
    // the amount (or person) first never gets lost by picking things out of order
    if(!comp.forms.length) inner+='<div class="muted" style="font-size:12px;margin:-4px 0 8px">Tap more than one payment to split, or Trade for trade-ins.</div>';
    inner+='<div class="ss-lbl">Who gets it / spent it</div><div class="ss-chips">'+SS_PEOPLE.map(p=>chip('person',p[0],p[1],_ss.sel.person===p[0])).join('')+'</div>'+
      (comp.forms[0]==='zelle'?'<div class="muted" style="font-size:12px;margin:-4px 0 8px">Zelle goes to that person\'s own Zelle account.</div>':'')+
      '<label class="fld"><span>Amount (USD)</span><input id="ssc_amt" type="text" inputmode="decimal" placeholder="0.00" value="'+esc(_ss.amt||'')+'"/></label>';
  } else {
    // split transaction: one block per selected payment form, each with its own person + amount
    comp.forms.forEach(f=>{
      if(f!=='trade'){
        const ln=comp.lines[f]||(comp.lines[f]={person:null,amt:''});
        inner+='<div class="ss-lineblk"><div class="ss-lbl">'+SS_FORM_NAME[f]+' — who &amp; how much</div>'+
          '<div class="ss-chips">'+SS_PEOPLE.map(p=>'<button class="ss-chip'+(ln.person===p[0]?' on':'')+'" data-lp="'+f+':'+p[0]+'">'+p[1]+'</button>').join('')+'</div>'+
          '<label class="fld"><span>'+SS_FORM_NAME[f]+' amount (USD)</span><input class="ssl-amt" data-f="'+f+'" type="text" inputmode="decimal" placeholder="0.00" value="'+esc(ln.amt||'')+'"/></label></div>';
      } else {
        inner+='<div class="ss-lineblk"><div class="ss-lbl">Trade — who is trading? (tap all that apply)</div>'+
          '<div class="ss-chips">'+SS_PEOPLE.map(p=>'<button class="ss-chip'+(comp.tradePersons.indexOf(p[0])>=0?' on':'')+'" data-tp="'+p[0]+'">'+p[1]+'</button>').join('')+
          '</div>'+
          comp.tradePersons.map(p=>'<label class="fld"><span>'+SS_PERSON_NAME[p]+'’s value toward the trade (USD)</span><input class="ssl-tval" data-p="'+p+'" type="text" inputmode="decimal" placeholder="0.00" value="'+esc(comp.tradeVals[p]||'')+'"/></label>').join('')+
          (comp.tradePersons.length?'':'<div class="muted" style="font-size:12px;margin:0 0 8px">Tap each person putting value into the trade.</div>')+
          '</div>';
      }
    });
  }
  inner+='<div class="ss-lbl">Direction</div><div class="ss-chips">'+
    '<button class="ss-chip ss-add'+(_ss.sel.dir===1?' on':'')+'" data-dir="1">+ Add (money in)</button>'+
    '<button class="ss-chip ss-sub'+(_ss.sel.dir===-1?' on':'')+'" data-dir="-1">− Subtract (money out)</button></div>'+
    '<div class="row" style="gap:8px"><button class="ghost" id="ssc_photo" style="flex:2">'+svgIcon('camera')+(_ss.photo?' ✓ Photo taken — tap to retake':' Take photo (required)')+'</button>'+
    '<button class="ghost" id="ssc_pick" style="flex:1">'+svgIcon('image')+' Gallery</button></div>'+
    '<div id="ssc_prev">'+ssPhotoPrevHtml()+'</div>'+
    '<div class="row" style="margin-top:10px"><button class="gold" id="ssc_save" style="flex:1">Save sale</button></div>';
  box.innerHTML=
    '<div class="card">'+inner+'</div>'+
    '<div class="acct-sec" style="margin-top:14px">'+svgIcon('tag')+' This show\'s ledger ('+entries.length+')</div>'+
    '<div id="ssc_ledger">'+ssLedgerHtml(entries)+'</div>';

  // everything typed lives in _ss.comp/_ss.amt so chip taps, photo uploads and repaints never wipe it
  { const a=box.querySelector('#ssc_amt'); if(a)a.oninput=e=>{ _ss.amt=e.target.value; }; }
  box.querySelectorAll('.ssl-amt').forEach(i=>i.oninput=e=>{ (comp.lines[i.dataset.f]||(comp.lines[i.dataset.f]={person:null,amt:''})).amt=e.target.value; });
  box.querySelectorAll('.ssl-tval').forEach(i=>i.oninput=e=>{ comp.tradeVals[i.dataset.p]=e.target.value; });
  box.querySelectorAll('[data-form]').forEach(b=>b.onclick=()=>{
    const k=b.dataset.form, ix=comp.forms.indexOf(k);
    const wasSingle = comp.forms.length===1 && comp.forms[0]!=='trade';
    if(ix>=0){ comp.forms.splice(ix,1); }
    else {
      if(wasSingle){ // carry the classic person+amount into the split line for the first form
        const f0=comp.forms[0]; const ln=comp.lines[f0]||(comp.lines[f0]={person:null,amt:''});
        if(_ss.sel.person&&!ln.person)ln.person=_ss.sel.person; if(_ss.amt&&!ln.amt)ln.amt=_ss.amt;
      }
      comp.forms.push(k);
    }
    if(comp.forms.length===1 && comp.forms[0]!=='trade'){ // back to classic: carry the line back
      const f0=comp.forms[0], ln=comp.lines[f0];
      if(ln){ if(ln.person)_ss.sel.person=ln.person; if(ln.amt)_ss.amt=ln.amt; }
    }
    ssPaint();
  });
  box.querySelectorAll('[data-person]').forEach(b=>b.onclick=()=>{ _ss.sel.person=b.dataset.person; ssPaint(); });
  box.querySelectorAll('[data-lp]').forEach(b=>b.onclick=()=>{ const kv=b.dataset.lp.split(':');
    (comp.lines[kv[0]]||(comp.lines[kv[0]]={person:null,amt:''})).person=kv[1]; ssPaint(); });
  box.querySelectorAll('[data-tp]').forEach(b=>b.onclick=()=>{ const p=b.dataset.tp, ix=comp.tradePersons.indexOf(p);
    if(ix>=0)comp.tradePersons.splice(ix,1); else comp.tradePersons.push(p); ssPaint(); });
  box.querySelectorAll('[data-dir]').forEach(b=>b.onclick=()=>{ _ss.sel.dir=+b.dataset.dir; ssPaint(); });
  // photo flow updates ONLY the photo button + preview — it never repaints the form,
  // so typed amounts and selected chips physically cannot be cleared by it
  const pickPhoto=(useCamera)=>{ const inp=document.createElement('input'); inp.type='file'; inp.accept='image/*'; if(useCamera)inp.capture='environment';
    inp.onchange=()=>{ const f=inp.files[0]; if(!f)return; ssStartPhoto(f); };
    inp.click(); };
  box.querySelector('#ssc_photo').onclick=()=>pickPhoto(true);
  box.querySelector('#ssc_pick').onclick=()=>pickPhoto(false);
  ssPhotoPaint();   // wires Remove / Retry under the photo after every repaint
  ssPhotoPaint();

  box.querySelector('#ssc_save').onclick=async()=>{
    if(_ss.busy)return;
    if(!comp.forms.length){ toast('Pick the payment type.'); return; }
    const lines=[];
    if(single){
      const cents=ssMoney(box.querySelector('#ssc_amt')&&box.querySelector('#ssc_amt').value);
      if(!_ss.sel.person){ toast('Pick the person.'); return; }
      if(!cents){ toast('Enter the amount.'); return; }
      lines.push({form:comp.forms[0],person:_ss.sel.person,amount_cents:cents});
    } else {
      for(const f of comp.forms){
        if(f!=='trade'){
          const ln=comp.lines[f]||{};
          if(!ln.person){ toast('Pick the person for '+SS_FORM_NAME[f]+'.'); return; }
          const cents=ssMoney(ln.amt);
          if(!cents){ toast('Enter the '+SS_FORM_NAME[f]+' amount.'); return; }
          lines.push({form:f,person:ln.person,amount_cents:cents});
        } else {
          if(!comp.tradePersons.length){ toast('Pick who is trading.'); return; }
          for(const p of comp.tradePersons){
            const cents=ssMoney(comp.tradeVals[p]);
            if(!cents){ toast('Enter '+SS_PERSON_NAME[p]+'’s trade value.'); return; }
            lines.push({form:'trade',person:p,amount_cents:cents});
          }
        }
      }
    }
    if(!_ss.photo){ toast('Take a photo of what was sold or bought.'); return; }
    _ss.busy=true; const btn=box.querySelector('#ssc_save'); btn.disabled=true;
    const unlock=()=>{ _ss.busy=false; btn.disabled=false; btn.textContent='Save sale'; };
    if(_ss.photo.failed){ unlock(); toast('The photo did not upload. Tap Retry under the photo.'); return; }
    if(_ss.photo.local){ btn.textContent='Finishing photo…'; try{ await _ss.photoUp; }catch(e){}
      if(!_ss.photo||_ss.photo.local){ unlock(); if(_ss.photo)toast('The photo did not upload. Tap Retry under the photo.'); return; } }
    btn.textContent='Saving…';
    const c=await ssCreds(); if(!c){ unlock(); return; }
    // the same one-time id is reused if Save is tapped again after a lost reply,
    // so a sale can never be logged twice
    const sigNow=JSON.stringify([lines,_ss.sel.dir,_ss.photo.url]);
    if(!_ss.saleOp||_ss.saleOp.sig!==sigNow)_ss.saleOp={id:ssOpId(),sig:sigNow};
    let r;
    if(lines.length===1){
      r=await ssCall('show_entry_add',Object.assign({p_show:d.show.id,p_form:lines[0].form,p_person:lines[0].person,p_dir:_ss.sel.dir,p_amount_cents:lines[0].amount_cents,p_photo:_ss.photo.url},c),_ss.saleOp.id,3);
    } else {
      // one atomic transaction: all lines land together or not at all
      r=await ssCall('show_txn_add',Object.assign({p_show:d.show.id,p_dir:_ss.sel.dir,p_photo:_ss.photo.url,p_lines:lines},c),_ss.saleOp.id,3);
    }
    _ss.busy=false;
    if(r&&r.ok){
      const money=lines.filter(l=>l.form!=='trade').reduce((a,l)=>a+l.amount_cents,0);
      const trade=lines.filter(l=>l.form==='trade').reduce((a,l)=>a+l.amount_cents,0);
      toast('Logged '+(_ss.sel.dir===-1?'−':'+')+mUSD(money)+(trade?(' + '+mUSD(trade)+' trade'):'')+' ✓');
      _ss.photo=null; _ss.photoTok=null; _ss.saleOp=null; ssCompReset(); ssRefresh();
    }
    else { btn.disabled=false; btn.textContent='Save sale';
      toast((r&&r.error)||(_ssOpOk?'No signal. Nothing was lost — tap Save sale again.':'Could not confirm it saved. Check the list below before saving again.'));
      _ss.sig=null; ssRefresh(); }
  };
}

function ssPhotoPrevHtml(){
  if(!_ss.photo)return '';
  const st=_ss.photo.failed?'<b style="color:#ff6a5c">Upload failed</b>':(_ss.photo.local?'<b style="color:#ffc83d">Uploading… you can keep going</b>':'<b style="color:#35d68a">✓ Photo saved</b>');
  return '<img class="showflyer" style="max-height:160px" src="'+esc(_ss.photo.url)+'"/><div class="row" style="margin-top:6px;align-items:center;gap:8px">'+st+(_ss.photo.failed?'<button class="sm gold" id="ssc_pretry">Retry</button>':'')+'<button class="sm ghost" id="ssc_pclear" style="color:#ff6a5c;margin-left:auto">✕ Remove photo</button></div>';
}
/* Surgical update of just the photo button + preview (leaves amount/chips untouched). */
function ssPhotoPaint(){
  const w=_ss.wrap; if(!w)return;
  const btn=w.querySelector('#ssc_photo'), prev=w.querySelector('#ssc_prev');
  if(btn)btn.innerHTML=svgIcon('camera')+(_ss.photo?' ✓ Photo taken — tap to retake':' Take photo (required)');
  if(prev){ prev.innerHTML=ssPhotoPrevHtml();
    const pc=prev.querySelector('#ssc_pclear'); if(pc)pc.onclick=()=>{ _ss.photoTok=null; _ss.photo=null; ssPhotoPaint(); };
    const pr=prev.querySelector('#ssc_pretry'); if(pr)pr.onclick=()=>{ if(_ss.photo&&_ss.photo.file)ssStartPhoto(_ss.photo.file); }; }
}

/* Ledger: split transactions render as ONE card with their parts listed. */
function ssLedgerHtml(entries){
  if(!entries.length)return '<div class="muted">Nothing logged yet.</div>';
  const groups=[]; const byG={};
  entries.forEach(e=>{ const g=e.txn_group||('single-'+e.id);
    if(!byG[g]){ byG[g]={key:e.txn_group||null,items:[]}; groups.push(byG[g]); }
    byG[g].items.push(e); });
  return groups.map(g=>(g.items.length===1?ssEntryRow(g.items[0]):ssGroupRow(g))).join('');
}

function ssGroupRow(g){
  const items=g.items, neg=items[0].direction===-1;
  const money=items.filter(i=>i.pay_form!=='trade').reduce((a,i)=>a+i.amount_cents,0);
  const trade=items.filter(i=>i.pay_form==='trade').reduce((a,i)=>a+i.amount_cents,0);
  const head=(money?((neg?'−':'+')+mUSD(money)):'')+(trade?((money?' + ':'')+mUSD(trade)+' trade'):'');
  const parts=items.map(i=>'<div class="muted" style="font-size:12.5px">'+esc(SS_FORM_NAME[i.pay_form]||i.pay_form)+' · '+esc(SS_PERSON_NAME[i.person]||i.person)+' · '+mUSD(i.amount_cents)+'</div>').join('');
  return '<div class="ordcard"><div class="ordhead">'+
      '<b style="color:'+(neg?'#ff6a5c':'#34c759')+'">'+head+'</b>'+
      '<span class="ordstatus s_paid">SPLIT</span></div>'+
    '<div class="muted">'+new Date(items[0].created_at).toLocaleTimeString([], {hour:'numeric',minute:'2-digit'})+(items[0].created_by?(' · by '+esc(items[0].created_by)):'')+'</div>'+
    parts+
    '<div class="row" style="gap:6px;margin-top:8px">'+
      (items[0].photo_url?('<button class="sm ghost" data-url="'+esc(items[0].photo_url)+'" onclick="openPhotoViewer([this.dataset.url],0)">View photo</button>'):'')+
      (g.key?('<button class="sm ghost" style="color:#ff6a5c" data-g="'+esc(g.key)+'" onclick="ssVoidGroup(this.dataset.g)">Void all</button>'):'')+'</div></div>';
}

async function ssVoidGroup(gr){
  if(!confirm('Void this whole split transaction? Every part of it is removed from the show math.'))return;
  const c=await ssCreds(); if(!c)return;
  const r=await sbRpc('show_txn_void',Object.assign({p_group:gr},c));
  if(r&&r.ok){ toast('Transaction voided.'); ssRefresh(); } else toast((r&&r.error)||'Could not void.');
}

function ssEntryRow(e){
  const neg=e.direction===-1;
  return '<div class="ordcard"><div class="ordhead">'+
      '<b style="color:'+(neg?'#ff6a5c':'#34c759')+'">'+(neg?'−':'+')+mUSD(e.amount_cents)+'</b>'+
      '<span class="ordstatus '+(neg?'s_canceled':'s_complete')+'">'+esc(SS_FORM_NAME[e.pay_form]||e.pay_form)+'</span></div>'+
    '<div class="muted">'+esc(SS_PERSON_NAME[e.person]||e.person)+' · '+new Date(e.created_at).toLocaleTimeString([], {hour:'numeric',minute:'2-digit'})+(e.created_by?(' · by '+esc(e.created_by)):'')+'</div>'+
    '<div class="row" style="gap:6px;margin-top:8px">'+
      (e.photo_url?('<button class="sm ghost" data-url="'+esc(e.photo_url)+'" onclick="openPhotoViewer([this.dataset.url],0)">View photo</button>'):'')+
      '<button class="sm ghost" style="color:#ff6a5c" onclick="ssVoid('+(+e.id)+')">Void</button></div></div>';
}

async function ssVoid(id){
  if(!confirm('Void this entry? It will be removed from the show math.'))return;
  const c=await ssCreds(); if(!c)return;
  const r=await sbRpc('show_entry_void',Object.assign({p_id:id},c));
  if(r&&r.ok){ toast('Entry voided.'); ssRefresh(); } else toast((r&&r.error)||'Could not void.');
}

/* ---------- game (vending machine tallies) ---------- */
function ssTallySvg(n){
  n=Math.max(0,n|0); let out=''; const groups=Math.floor(n/5), rem=n%5;
  const mark=(x,cross)=>{ let g=''; for(let i=0;i<(cross?4:x);i++) g+='<line x1="'+(6+i*8)+'" y1="4" x2="'+(6+i*8)+'" y2="26" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"/>';
    if(cross) g+='<line x1="1" y1="24" x2="35" y2="6" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"/>';
    return '<svg class="ss-tgrp" viewBox="0 0 38 30" width="34" height="27">'+g+'</svg>'; };
  for(let i=0;i<groups;i++) out+=mark(4,true);
  if(rem) out+=mark(rem,false);
  return out||'<span class="muted" style="font-size:12px">tap to add</span>';
}

function ssPaintGame(box, d){
  const t=d.tallies||{};
  box.innerHTML='<div class="muted" style="text-align:center;margin-bottom:10px">Tap a box each time a token is bought with that payment. Each mark = <b style="color:#F4B400">$10</b>. Press &amp; hold to erase.</div>'+
    '<div class="ss-tallygrid">'+SS_BOXES.map(b=>{ const n=t[b[0]]||0;
      return '<div class="ss-tallybox" data-box="'+b[0]+'"><div class="ss-tname">'+b[1]+'</div><div class="ss-tmarks" id="ssm_'+b[0]+'">'+ssTallySvg(n)+'</div><div class="ss-tval" id="ssv_'+b[0]+'">'+n+' · '+mUSD(n*1000)+'</div></div>'; }).join('')+
      '<div class="ss-tallybox" data-box="free"><div class="ss-tname">🎁 Free plays</div><div class="ss-tmarks" id="ssm_free">'+ssTallySvg(t.free||0)+'</div><div class="ss-tval" id="ssv_free">'+(t.free||0)+' given away free</div></div>'+
    '</div>'+
    '<div class="card" style="margin-top:12px;text-align:center"><div class="muted">Machine total (splits 50/50 Reggie &amp; Manny)</div>'+
    '<div class="big" id="ss_machtotal">'+mUSD(SS_BOXES.reduce((a,b)=>a+(t[b[0]]||0),0)*1000)+'</div></div>';
}

/* Tally taps and press-and-hold use ONE delegated listener on the modal wrap plus a single
   global hold state (_ss.hold). The tally boxes get rebuilt by repaints; per-element
   listeners could leak a running erase interval when their element was detached mid-hold.
   With delegation + global state, a repaint can never orphan a hold. */
function ssWireTallies(w){
  const findBox=e=>{ const el=e.target&&e.target.closest&&e.target.closest('.ss-tallybox'); if(!el)return null;
    if(el.dataset.swbox) return { kind:'sw', box:el.dataset.swbox, prize:+el.dataset.prize };
    if(el.dataset.box) return { kind:'m', box:el.dataset.box };
    return null; };
  w.addEventListener('pointerdown', e=>{
    const tb=findBox(e); if(!tb)return;
    if(e.pointerType==='mouse'&&e.button!==0)return;
    e.preventDefault();
    ssHoldStop();
    const showId=_ss.data&&_ss.data.show&&_ss.data.show.id; if(!showId)return;
    const h={ kind:tb.kind, box:tb.box, prize:tb.prize||0, showId:showId, downAt:Date.now(), erased:false, timer:null, rep:null, x:e.clientX, y:e.clientY, moved:false };
    _ss.hold=h;
    h.timer=setTimeout(()=>{ if(_ss.hold!==h)return; ssHoldErase(h); h.rep=setInterval(()=>{ if(_ss.hold!==h){ clearInterval(h.rep); return; } ssHoldErase(h); }, 650); }, 600);
  });
  // pointerup/cancel live on window so the hold ALWAYS ends, even if the finger drifts
  // off the box or the element under it was swapped out
  // a finger that slides (scrolling the page) is never a tap and never an erase
  const mv=e=>{ const h=_ss.hold; if(!h)return; if(Math.abs(e.clientX-h.x)>10||Math.abs(e.clientY-h.y)>10){ h.moved=true; ssHoldStop(); } };
  window.addEventListener('pointermove', mv, {passive:true}); _ss.winMove=mv;
  const up=e=>{ const h=_ss.hold; if(!h)return;
    const at=findBox(e);
    const still = Math.abs(e.clientX-h.x)<=10 && Math.abs(e.clientY-h.y)<=10 && !h.moved;
    const tap = e.type==='pointerup' && still && !h.erased && (Date.now()-h.downAt)<600 && at && at.box===h.box && at.kind===h.kind;
    ssHoldStop();
    if(tap){ if(h.kind==='sw') ssSwBump(h.prize, h.box, 1); else ssBump(h.showId, h.box, 1); } };
  window.addEventListener('pointerup', up);
  window.addEventListener('pointercancel', up);
  _ss.winUp=up;
  w.addEventListener('contextmenu', e=>{ if(findBox(e))e.preventDefault(); });
}
function ssHoldStop(){ const h=_ss.hold; if(!h)return; clearTimeout(h.timer); clearInterval(h.rep); h.timer=h.rep=null; _ss.hold=null; }
function ssHoldErase(h){ h.erased=true;
  if(h.kind==='sw'){
    const pz=ssPrizeById(h.prize); const n=pz&&pz.plays&&pz.plays[h.box]||0;
    if(n>0) ssSwBump(h.prize, h.box, -1); else ssHoldStop();
    return;
  }
  const t=_ss.data&&_ss.data.tallies;
  if(t&&(t[h.box]||0)>0) ssBump(h.showId, h.box, -1);
  else ssHoldStop(); }

function ssTallyPaintBox(box){
  const t=(_ss.data&&_ss.data.tallies)||{};
  const m=document.getElementById('ssm_'+box), v=document.getElementById('ssv_'+box), tot=document.getElementById('ss_machtotal');
  const machTotal=SS_BOXES.reduce((a,b)=>a+(t[b[0]]||0),0)*1000;
  if(m)m.innerHTML=ssTallySvg(t[box]||0);
  if(v)v.textContent = box==='free' ? ((t[box]||0)+' given away free') : ((t[box]||0)+' · '+mUSD((t[box]||0)*1000));
  if(tot)tot.textContent=mUSD(machTotal);
  const kpis=_ss.wrap&&_ss.wrap.querySelectorAll('.ss-kpi b'); if(kpis&&kpis[1])kpis[1].textContent=mUSD(machTotal);
}

let _ssBumpChain=Promise.resolve();
function ssBump(showId, box, delta){
  const t=_ss.data.tallies; t[box]=Math.max(0,(t[box]||0)+delta);
  _ss.pending[box]=(_ss.pending[box]||0)+delta;   // in flight until the server confirms
  ssTallyPaintBox(box);
  // serialize server bumps so rapid taps all land, in order; a failed bump is rolled
  // back on screen and announced — a tally mark must never silently differ from the server
  _ssBumpChain=_ssBumpChain.then(async()=>{
    const settle=()=>{ _ss.pending[box]=(_ss.pending[box]||0)-delta; };
    const c=ssCredsCached();
    if(!c){ settle(); ssBumpRevert(box, delta); toast('Sign in again — that tally didn\'t save.'); return; }
    const args=Object.assign({p_show:showId,p_box:box,p_delta:delta},c);
    const r=await ssCall('show_tally_bump',args,ssOpId(),3);
    settle();
    if(r&&r.ok&&typeof r.count==='number'){ /* server is source of truth on next poll */ }
    else { ssBumpRevert(box, delta); toast((r&&r.error)||'No connection — check that tally before tapping again.'); _ss.sig=null; ssRefresh(); }
  }).catch(()=>{});
}
function ssBumpRevert(box, delta){
  const t=_ss.data&&_ss.data.tallies; if(!t)return;
  t[box]=Math.max(0,(t[box]||0)-delta);
  ssTallyPaintBox(box);
}

/* ---------- stopwatch prize game ---------- */
function ssPrizeById(id){ const ps=_ss.data&&_ss.data.prizes; if(!ps)return null;
  for(let i=0;i<ps.length;i++){ if(ps[i].id===id)return ps[i]; } return null; }
function ssSwTotal(){ const ps=(_ss.data&&_ss.data.prizes)||[]; let t=0;
  ps.forEach(p=>{ const pl=p.plays||{}; t+=SS_BOXES.reduce((a,b)=>a+(pl[b[0]]||0),0)*p.play_price_cents; }); return t; }
function ssOwnerName(o){ return o==='split'?'50/50 Reggie & Manny':(o==='manny'?'Manny':'Reggie'); }

function ssPaintSw(box, d){
  const prizes=d.prizes||[];
  const active=prizes.find(p=>!p.hit_at);
  let inner='';
  if(!active){
    const sw=_ss.sw;
    const ochip=(k,lbl)=>'<button class="ss-chip'+(sw.owner===k?' on':'')+'" data-swowner="'+k+'">'+lbl+'</button>';
    inner+='<div class="card">'+
      '<div class="ss-lbl">New prize — photo it, value it, price the plays</div>'+
      '<div class="row" style="gap:8px"><button class="ghost" id="sw_photo" style="flex:2">'+svgIcon('camera')+(sw.photo?' ✓ Prize photo ready — tap to retake':' Photo the prize (required)')+'</button>'+
      '<button class="ghost" id="sw_pick" style="flex:1">'+svgIcon('image')+' Gallery</button></div>'+
      '<div id="sw_prev">'+(sw.photo?('<img class="showflyer" style="max-height:140px" src="'+esc(sw.photo.url)+'"/>'):'')+'</div>'+
      '<label class="fld"><span>Prize value — what the item is worth (USD)</span><input id="sw_val" type="text" inputmode="decimal" placeholder="e.g. 120.00" value="'+esc(sw.val||'')+'"/></label>'+
      '<label class="fld"><span>Price per play (USD)</span><input id="sw_price" type="text" inputmode="decimal" placeholder="e.g. 5.00" value="'+esc(sw.price||'')+'"/></label>'+
      '<div class="ss-lbl">Whose money is this prize’s game?</div><div class="ss-chips">'+ochip('reggie','Reggie')+ochip('manny','Manny')+ochip('split','Split 50/50')+'</div>'+
      '<div class="row" style="margin-top:8px"><button class="gold" id="sw_start" style="flex:1;font-size:16px;padding:14px">⏱ Start this prize</button></div></div>';
  } else {
    const price=active.play_price_cents, plays=active.plays||{};
    const paid=SS_BOXES.reduce((a,b)=>a+(plays[b[0]]||0),0), rev=paid*price, freeN=plays.free||0;
    inner+='<div class="card"><div class="row" style="gap:10px;align-items:center">'+
      '<img class="showflyer" style="height:90px;width:90px;object-fit:cover;margin:0;max-height:90px" src="'+esc(active.photo_url)+'"/>'+
      '<div style="flex:1"><b>Prize worth '+mUSD(active.value_cents)+'</b>'+
      '<div class="muted">'+mUSD(price)+' per play · money to '+esc(ssOwnerName(active.owner))+'</div>'+
      '<div class="muted" style="margin-top:4px"><b id="ss_swrev" style="color:#F4B400">'+mUSD(rev)+'</b> from <span id="ss_swplays">'+paid+'</span> plays · <span id="ss_swfree">'+freeN+'</span> free</div></div></div>'+
      '<div class="row" style="margin-top:10px"><button class="red" id="sw_hit" style="flex:1;font-size:16px;padding:14px">🏆 Item hit!</button></div></div>'+
      '<div class="muted" style="text-align:center;margin:8px 0">Tap a box for each play, by how they paid. Press &amp; hold to erase.</div>'+
      '<div class="ss-tallygrid">'+SS_BOXES.map(b=>{ const n=plays[b[0]]||0;
        return '<div class="ss-tallybox" data-swbox="'+b[0]+'" data-prize="'+active.id+'"><div class="ss-tname">'+b[1]+'</div><div class="ss-tmarks" id="ssm_sw_'+b[0]+'">'+ssTallySvg(n)+'</div><div class="ss-tval" id="ssv_sw_'+b[0]+'">'+n+' · '+mUSD(n*price)+'</div></div>'; }).join('')+
      '<div class="ss-tallybox" data-swbox="free" data-prize="'+active.id+'"><div class="ss-tname">🎁 Free plays</div><div class="ss-tmarks" id="ssm_sw_free">'+ssTallySvg(plays.free||0)+'</div><div class="ss-tval" id="ssv_sw_free">'+(plays.free||0)+' given away free</div></div>'+
      '</div>';
  }
  const done=prizes.filter(p=>p.hit_at);
  if(done.length){
    inner+='<div class="acct-sec" style="margin-top:14px">🏆 Prizes hit this show ('+done.length+')</div>'+
      done.map(p=>{ const pl=p.plays||{}; const paid=SS_BOXES.reduce((a,b)=>a+(pl[b[0]]||0),0);
        return '<div class="ordcard"><div class="ordhead"><b style="color:#34c759">'+mUSD(paid*p.play_price_cents)+' taken</b><span class="ordstatus s_complete">HIT '+new Date(p.hit_at).toLocaleTimeString([],{hour:'numeric',minute:'2-digit'})+'</span></div>'+
        '<div class="muted">Prize worth '+mUSD(p.value_cents)+' · '+mUSD(p.play_price_cents)+'/play · '+paid+' plays'+((pl.free||0)?(' · '+(pl.free||0)+' free'):'')+' · money to '+esc(ssOwnerName(p.owner))+'</div>'+
        (p.photo_url?('<div class="row" style="margin-top:8px"><button class="sm ghost" data-url="'+esc(p.photo_url)+'" onclick="openPhotoViewer([this.dataset.url],0)">View prize photo</button></div>'):'')+'</div>'; }).join('');
  }
  box.innerHTML=inner;

  if(!active){
    const sw=_ss.sw;
    const pickSwPhoto=(cam)=>{ const inp=document.createElement('input'); inp.type='file'; inp.accept='image/*'; if(cam)inp.capture='environment';
      inp.onchange=async()=>{ const f=inp.files[0]; if(!f)return;
        const pv=box.querySelector('#sw_prev'); try{ if(pv)pv.innerHTML='<img class="showflyer" style="max-height:140px;opacity:.6" src="'+URL.createObjectURL(f)+'"/><div class="muted">Uploading…</div>'; }catch(e){}
        const up=await ssUploadPhoto(f);
        if(!up){ if(pv)pv.innerHTML=''; toast('Photo did not upload. Try again.'); return; }
        sw.photo=up;
        const btn=box.querySelector('#sw_photo'); if(btn)btn.innerHTML=svgIcon('camera')+' ✓ Prize photo ready — tap to retake';
        const prev=box.querySelector('#sw_prev'); if(prev)prev.innerHTML='<img class="showflyer" style="max-height:140px" src="'+esc(up.url)+'"/>'; };
      inp.click(); };
    box.querySelector('#sw_photo').onclick=()=>pickSwPhoto(true);
    box.querySelector('#sw_pick').onclick=()=>pickSwPhoto(false);
    box.querySelector('#sw_val').oninput=e=>{ sw.val=e.target.value; };
    box.querySelector('#sw_price').oninput=e=>{ sw.price=e.target.value; };
    box.querySelectorAll('[data-swowner]').forEach(b=>b.onclick=()=>{ sw.owner=b.dataset.swowner; ssPaint(); });
    box.querySelector('#sw_start').onclick=async()=>{
      if(_ss.busy)return;
      if(!sw.photo){ toast('Photo the prize first.'); return; }
      const v=parseFloat((sw.val||'').replace(/[^0-9.]/g,''));
      if(isNaN(v)||v<0){ toast('Enter what the prize is worth.'); return; }
      const pr=ssMoney(sw.price);
      if(!pr){ toast('Enter the price per play.'); return; }
      _ss.busy=true;
      const c=await ssCreds(); if(!c){ _ss.busy=false; return; }
      const r=await sbRpc('prize_start',Object.assign({p_show:d.show.id,p_photo:sw.photo.url,p_value_cents:Math.round(v*100),p_price_cents:pr,p_owner:sw.owner},c));
      _ss.busy=false;
      if(r&&r.ok){ toast('⏱ Prize is live — tap plays as they come!'); _ss.sw={photo:null,val:'',price:'',owner:sw.owner}; _ss.sig=null; ssRefresh(); }
      else toast((r&&r.error)||'Could not start the prize.');
    };
  } else {
    box.querySelector('#sw_hit').onclick=async()=>{
      if(_ss.busy)return;
      if(!confirm('Mark this prize as HIT? That closes this round — you’ll set up the next prize fresh.'))return;
      _ss.busy=true;
      try{ await _ssBumpChain; }catch(e){}
      const c=await ssCreds(); if(!c){ _ss.busy=false; return; }
      const r=await sbRpc('prize_hit',Object.assign({p_prize:active.id},c));
      _ss.busy=false;
      if(r&&r.ok){ toast('🏆 Prize hit! Set up the next one.'); _ss.sig=null; ssRefresh(); }
      else toast((r&&r.error)||'Could not mark the hit.');
    };
  }
}

function ssSwPaintBox(prizeId, box){
  const pz=ssPrizeById(prizeId); if(!pz)return; const plays=pz.plays||(pz.plays={});
  const n=plays[box]||0, price=pz.play_price_cents;
  const m=document.getElementById('ssm_sw_'+box), v=document.getElementById('ssv_sw_'+box);
  if(m)m.innerHTML=ssTallySvg(n);
  if(v)v.textContent = box==='free' ? (n+' given away free') : (n+' · '+mUSD(n*price));
  const paid=SS_BOXES.reduce((a,b)=>a+(plays[b[0]]||0),0);
  const rev=document.getElementById('ss_swrev'); if(rev)rev.textContent=mUSD(paid*price);
  const pl=document.getElementById('ss_swplays'); if(pl)pl.textContent=paid;
  const fr=document.getElementById('ss_swfree'); if(fr)fr.textContent=(plays.free||0);
  const kpi=document.getElementById('ss_kpi_sw'); if(kpi)kpi.textContent=mUSD(ssSwTotal());
}
function ssSwBump(prizeId, box, delta){
  const pz=ssPrizeById(prizeId); if(!pz)return; const plays=pz.plays||(pz.plays={});
  plays[box]=Math.max(0,(plays[box]||0)+delta);
  const k=prizeId+':'+box; _ss.pendingSw[k]=(_ss.pendingSw[k]||0)+delta;
  ssSwPaintBox(prizeId, box);
  _ssBumpChain=_ssBumpChain.then(async()=>{
    const settle=()=>{ _ss.pendingSw[k]=(_ss.pendingSw[k]||0)-delta; };
    const c=ssCredsCached();
    if(!c){ settle(); ssSwRevert(prizeId, box, delta); toast('Sign in again — that play didn’t save.'); return; }
    const args=Object.assign({p_prize:prizeId,p_box:box,p_delta:delta},c);
    const r=await ssCall('prize_play_bump',args,ssOpId(),3);
    settle();
    if(r&&r.ok&&typeof r.count==='number'){ /* server is source of truth on next poll */ }
    else { ssSwRevert(prizeId, box, delta); toast((r&&r.error)||'No connection — check that play before tapping again.'); _ss.sig=null; ssRefresh(); }
  }).catch(()=>{});
}
function ssSwRevert(prizeId, box, delta){
  const pz=ssPrizeById(prizeId); if(!pz)return; const plays=pz.plays||(pz.plays={});
  plays[box]=Math.max(0,(plays[box]||0)-delta);
  ssSwPaintBox(prizeId, box);
}

/* ---------- end show + report ---------- */
function ssEndShow(){
  if(document.querySelector('.sse-sheet'))return;   // one confirmation sheet at a time
  const w=document.createElement('div'); w.className='wsheet-wrap show sse-sheet'; document.body.appendChild(w);
  const close=()=>w.remove();
  w.innerHTML='<div class="wsheet-back"></div><div class="wsheet"><div class="wsheet-grip"></div>'+
    '<div class="wsheet-h">End show</div>'+
    '<div style="text-align:center;margin-bottom:14px;line-height:1.5">Are you sure you want to <b>finalize the show</b>, log the results, add it to the profit tracking graph, generate the PDF breakdown of what each person made, and save the PDF to the log?</div>'+
    '<div class="row" style="gap:10px"><button class="ghost" id="sse_no" style="flex:1">No — keep going</button><button class="red" id="sse_yes" style="flex:1">Yes — finalize</button></div></div>';
  w.querySelector('.wsheet-back').onclick=close;
  w.querySelector('#sse_no').onclick=close;
  w.querySelector('#sse_yes').onclick=async()=>{
    const btn=w.querySelector('#sse_yes'); if(btn.disabled)return;
    btn.disabled=true; btn.textContent='Finalizing…';
    const c=await ssCreds(); if(!c){ close(); return; }
    try{ await _ssBumpChain; }catch(e){}   // let any in-flight tally bumps land before snapshotting
    const unlock=()=>{ btn.disabled=false; btn.textContent='Yes — finalize'; };
    // Snapshot → compute → finalize. The server compares our snapshot's fingerprint
    // (entry count, amount sum, newest entry id, exact tallies) against live data under a
    // row lock, and refuses with 'changed' if any device logged anything in between —
    // then we just re-snapshot and recompute, so the saved split always matches reality.
    for(let attempt=0; attempt<4; attempt++){
      const fresh=await sbRpc('show_live_get',c);
      if(!fresh||fresh.ok!==true){ toast('Could not reach the server — nothing was finalized. Try again.'); unlock(); return; }
      if(!fresh.show){ toast('Show was already ended.'); close(); ssRefresh(); return; }
      const s=fresh.show, entries=fresh.entries||[], tallies=fresh.tallies||{};
      const rep=HOC_SHOW_MATH.computeShowReport({cash_start_cents:s.cash_start_cents,float_owner:s.float_owner,entries:entries,tallies:tallies,prizes:fresh.prizes||[]});
      rep.name=s.name||null; rep.started_at=s.started_at; rep.ended_at=new Date().toISOString();
      const fp={ p_entry_count:entries.length,
                 p_amount_sum:entries.reduce((a,e)=>a+(e.amount_cents||0),0),
                 p_max_id:entries.reduce((a,e)=>Math.max(a,e.id||0),0),
                 p_tallies:tallies,
                 p_prizes_sig:fresh.prizes_sig||null };
      const er=await sbRpc('show_end',Object.assign({p_show:s.id,p_report:rep,p_pdf:null},fp,c));
      if(er&&er.ok===true){
        close(); toast(rep.verified?'Show finalized — math verified ✓':'Show finalized — ⚠ check the report math');
        try{
          const blob=await ssMakePdf(s, entries, rep);
          const up=await uploadMedia(new File([blob],'show-'+s.id+'-report.pdf',{type:'application/pdf'}));
          if(up&&up.url) await sbRpc('show_report_set_pdf',Object.assign({p_show:s.id,p_pdf:up.url},c));
        }catch(e){ toast('PDF will be available from the report page.'); }
        ssRefresh();
        openShowReport(s.id);
        return;
      }
      if(er&&er.error==='changed'){ continue; }   // a sale/tally landed mid-finalize — recompute with fresh numbers
      if(er&&er.error==='ended'){ toast('Another device already finalized this show.'); close(); ssRefresh(); openShowReport(s.id); return; }
      toast((er&&er.error)||'Could not finalize.'); unlock(); return;
    }
    toast('Sales kept coming in while finalizing — wait for everyone to stop, then tap End show again.');
    unlock();
  };
}

async function openShowReport(showId){
  const c=await ssCreds(); if(!c)return;
  const r=await sbRpc('show_report_get',Object.assign({p_show:showId},c));
  if(!r||r.ok!==true){ toast((r&&r.error)||'Could not load the report.'); return; }
  const s=r.show, rep=r.report||{}, entries=r.entries||[];
  const w=document.createElement('div'); w.className='scanmodal pagewrap'; document.body.appendChild(w);
  const close=()=>w.remove();
  const P=SS_PERSON_NAME, F=SS_FORM_NAME;
  const photos=entries.filter(e=>e.photo_url).map(e=>e.photo_url)
    .concat(((rep.stopwatch&&rep.stopwatch.prizes)||[]).filter(p=>p.photo_url).map(p=>p.photo_url));
  const cashLine=p=>{ const c2=(rep.cash_out||{})[p]||0; const fl=(p===rep.float_owner&&rep.cash_start_cents&&!rep.kept_cents)?(' <span class="muted">(includes '+mUSD(rep.cash_start_cents)+' float back)</span>'):'';
    return '<div class="ss-payline">'+svgIcon('wallet')+' <b>'+P[p]+'</b> takes <b>'+mUSD(c2)+'</b> cash'+fl+'</div>'; };
  const keptLine=rep.kept_cents?('<div class="ss-payline" style="color:#F4B400">'+svgIcon('box')+' Leave <b>'+mUSD(rep.kept_cents)+'</b> in the drawer for the next show <span class="muted">(counts as '+esc(P[rep.kept_by]||rep.kept_by||'')+'’s money)</span></div>'):'';
  const acctRow=k=>{ const a=(rep.accounts||{})[k]; if(!a)return '';
    if(!a.total_cents&&!a.by_person.reggie&&!a.by_person.manny&&!a.by_person.hailey)return '';
    return '<tr><td>'+esc(a.label)+'</td><td class="money"><b>'+mUSD(a.total_cents)+'</b></td><td class="money">'+mUSD(a.by_person.reggie)+'</td><td class="money">'+mUSD(a.by_person.manny)+'</td><td class="money">'+mUSD(a.by_person.hailey)+'</td></tr>'; };
  const acctRows=rep.accounts?Object.keys(rep.accounts).map(acctRow).join(''):'';
  const formRow=f=>{ const d2=(rep.forms||{})[f]||{}; return '<tr><td>'+F[f]+'</td><td class="money">'+mUSD(d2.in_cents||0)+'</td><td class="money">'+mUSD(d2.out_cents||0)+'</td><td class="money">'+mUSD(d2.machine_cents||0)+'</td><td class="money">'+mUSD(d2.stopwatch_cents||0)+'</td><td class="money"><b>'+mUSD((d2.net_cents||0)+(d2.machine_cents||0)+(d2.stopwatch_cents||0))+'</b></td></tr>'; };
  const personRow=p=>'<tr><td>'+P[p]+'</td><td class="money">'+mUSD((rep.sales_net||{})[p]||0)+'</td><td class="money">'+mUSD((rep.machine_split||{})[p]||0)+'</td><td class="money">'+(p===rep.float_owner?mUSD(rep.cash_start_cents||0):'—')+'</td><td class="money"><b>'+mUSD((rep.entitlement||{})[p]||0)+'</b></td></tr>';
  w.innerHTML='<div class="card pagecard">'+pageHead((s.name||('Show #'+s.id))+' — report','sr_x')+
    '<div class="row" style="gap:10px;flex-wrap:wrap;margin-bottom:6px">'+
      '<div class="ss-kpi"><span>Profit</span><b>'+mUSD(rep.profit_cents||0)+'</b></div>'+
      '<div class="ss-kpi"><span>Machine</span><b>'+mUSD(rep.machine_total_cents||0)+'</b></div>'+
      '<div class="ss-kpi"><span>Entries</span><b>'+(rep.entry_count||entries.length)+'</b></div>'+
      (rep.stopwatch&&rep.stopwatch.total_cents?('<div class="ss-kpi"><span>Stopwatch</span><b>'+mUSD(rep.stopwatch.total_cents)+'</b></div>'):'')+
      (rep.trades&&rep.trades.count?('<div class="ss-kpi"><span>Trades</span><b>'+mUSD(rep.trades.total_cents||0)+'</b></div>'):'')+
    '</div>'+
    (rep.verified
      ?'<div class="banner" style="background:rgba(52,199,89,.15);border:1px solid rgba(52,199,89,.4);color:#7ae0a0">✓ Every dollar is accounted for — totals verified to the cent.</div>'
      :'<div class="banner" style="background:rgba(226,59,46,.14);border:1px solid rgba(226,59,46,.4);color:#ff8a80">⚠ Math check failed — review this report manually before splitting money.</div>')+
    '<div class="acct-sec" style="margin-top:14px">'+svgIcon('wallet')+' How to split the money</div>'+
    '<div class="card">'+keptLine+SS_PEOPLE.map(p=>cashLine(p[0])).join('')+
      ((rep.transfers||[]).length?('<hr class="sep">'+rep.transfers.map(t=>'<div class="ss-payline">'+svgIcon('share')+' <b>'+P[t.from]+'</b> sends <b>'+mUSD(t.amount_cents)+'</b> to <b>'+P[t.to]+'</b> <span class="muted">(via '+esc(t.via)+')</span></div>').join('')):'<hr class="sep"><div class="muted" style="text-align:center">No transfers needed — the cash box covers the whole split. 🎉</div>')+
      '<div class="muted" style="margin-top:8px;font-size:12px">Cash on hand: drawer '+mUSD(rep.drawer_end_cents||0)+' + machine '+mUSD(rep.machine_cash_cents||0)+' = '+mUSD(rep.pot_cents||0)+(rep.kept_cents?(' · '+mUSD(rep.kept_cents)+' stays in the drawer'):'')+'</div></div>'+
    (rep.trades&&rep.trades.count?('<div class="acct-sec" style="margin-top:14px">'+svgIcon('share')+' Trades (goods, not money)</div>'+
      '<div class="card">'+SS_PEOPLE.map(p=>{ const v=(rep.trades.by_person||{})[p[0]]||0;
        return v?('<div class="ss-payline">'+svgIcon('tag')+' <b>'+p[1]+'</b> put <b>'+mUSD(v)+'</b> of value into trades</div>'):''; }).join('')+
      '<div class="muted" style="font-size:12px;margin-top:6px">Trades swap goods, not money — recorded for the books, they don\'t change the cash split.</div></div>'):'')+
    (rep.stopwatch&&(rep.stopwatch.total_cents||rep.stopwatch.free_plays||(rep.stopwatch.prizes||[]).length)?(
      '<div class="acct-sec" style="margin-top:14px">⏱ Stopwatch game</div>'+
      '<div class="card">'+
        '<div class="ss-payline">'+svgIcon('wallet')+' Took in <b>'+mUSD(rep.stopwatch.total_cents||0)+'</b>'+
          ' — Reggie <b>'+mUSD(rep.stopwatch.reggie_cents||0)+'</b> · Manny <b>'+mUSD(rep.stopwatch.manny_cents||0)+'</b></div>'+
        (rep.stopwatch.free_plays?('<div class="muted" style="font-size:13px">🎁 '+rep.stopwatch.free_plays+' free play'+(rep.stopwatch.free_plays===1?'':'s')+' given away</div>'):'')+
        (rep.stopwatch.hit_value_cents?('<div class="muted" style="font-size:13px">Prizes handed out: '+mUSD(rep.stopwatch.hit_value_cents)+' in goods (not cash)</div>'):'')+
        ((rep.stopwatch.prizes||[]).length?('<hr class="sep">'+(rep.stopwatch.prizes||[]).map(p=>
          '<div class="ss-payline" style="align-items:flex-start">'+svgIcon('tag')+' <div style="flex:1">Prize worth <b>'+mUSD(p.value_cents)+'</b> · '+mUSD(p.play_price_cents)+'/play · '+p.plays+' plays'+(p.free_plays?(' · '+p.free_plays+' free'):'')+
          ' = <b>'+mUSD(p.revenue_cents)+'</b> to '+esc(ssOwnerName(p.owner))+(p.hit?(' · HIT '+new Date(p.hit_at).toLocaleTimeString([],{hour:'numeric',minute:'2-digit'})):' · still up')+
          (p.photo_url?(' <button class="sm ghost sr-view" data-pv="'+photos.indexOf(p.photo_url)+'">Photo</button>'):'')+'</div></div>').join('')):'')+
        '<div class="muted" style="font-size:12px;margin-top:6px">A split prize’s odd cent goes to Reggie.</div></div>'):'')+
    (acctRows?('<div class="acct-sec" style="margin-top:14px">'+svgIcon('wallet')+' Each account — total &amp; whose money it is</div>'+
      '<div class="card" style="overflow-x:auto"><table><tr><th>Account</th><th>Total</th><th>Reggie</th><th>Manny</th><th>Hailey</th></tr>'+acctRows+'</table>'+
      '<div class="muted" style="font-size:12px;margin-top:6px">The transfers above move each person’s share out of accounts they don’t control.</div></div>'):'')+
    '<div class="acct-sec" style="margin-top:14px">'+svgIcon('grid')+' Payment forms</div>'+
    '<div class="card" style="overflow-x:auto"><table><tr><th>Form</th><th>In</th><th>Out</th><th>Machine</th><th>Stopwatch</th><th>Ends with</th></tr>'+SS_FORMS.map(f=>formRow(f[0])).join('')+'</table>'+
      (rep.machine_free_plays?('<div class="muted" style="font-size:12px;margin-top:6px">🎁 Machine free plays given away: '+rep.machine_free_plays+'</div>'):'')+'</div>'+
    '<div class="acct-sec" style="margin-top:14px">'+svgIcon('users')+' Per person</div>'+
    '<div class="card" style="overflow-x:auto"><table><tr><th>Person</th><th>Sales</th><th>Machine</th><th>Float</th><th>Walks with</th></tr>'+SS_PEOPLE.map(p=>personRow(p[0])).join('')+'</table></div>'+
    '<div class="row" style="gap:8px;margin-top:12px">'+
      '<button class="gold" id="sr_pdf" style="flex:1">'+svgIcon('download')+' '+(r.pdf_url?'Open PDF':'Make PDF')+'</button>'+
      (photos.length?('<button class="ghost" id="sr_gal" style="flex:1">'+svgIcon('image')+' Photos ('+photos.length+')</button>'):'')+'</div>'+
    '<div class="acct-sec" style="margin-top:14px">'+svgIcon('tag')+' Ledger</div>'+
    (entries.length?entries.map(e=>{ const neg=e.direction===-1;
      return '<div class="ordcard"><div class="ordhead"><b style="color:'+(neg?'#ff6a5c':'#34c759')+'">'+(neg?'−':'+')+mUSD(e.amount_cents)+'</b><span class="ordstatus '+(neg?'s_canceled':'s_complete')+'">'+esc(F[e.pay_form]||e.pay_form)+'</span></div>'+
      '<div class="muted">'+esc(P[e.person]||e.person)+' · '+new Date(e.created_at).toLocaleString()+'</div>'+
      (e.photo_url?('<div class="row" style="margin-top:8px"><button class="sm ghost sr-view" data-pv="'+photos.indexOf(e.photo_url)+'">View photo</button></div>'):'')+'</div>'; }).join(''):'<div class="muted">No entries.</div>')+
    (photos.length?('<div class="acct-sec" style="margin-top:14px">'+svgIcon('image')+' All item photos</div><div class="ss-gal">'+photos.map((u,i)=>'<img loading="lazy" src="'+esc(u)+'" data-pv="'+i+'"/>').join('')+'</div>'):'')+
    '</div>';
  w.querySelector('#sr_x').onclick=close;
  const gal=w.querySelector('#sr_gal'); if(gal)gal.onclick=()=>openPhotoViewer(photos,0);
  w.querySelectorAll('.sr-view').forEach(b=>b.onclick=()=>openPhotoViewer(photos,+b.dataset.pv));
  w.querySelectorAll('.ss-gal img').forEach(img=>img.onclick=()=>openPhotoViewer(photos,+img.dataset.pv));
  // "Open PDF" fires straight from the tap (popup blockers allow it). Building happens on a
  // first tap, saves the link in place, then asks for one more tap to open — never a
  // window.open after long awaits, never a duplicate upload on a double-tap.
  const pb=w.querySelector('#sr_pdf');
  let pdfBusy=false;
  pb.onclick=async()=>{
    if(r.pdf_url){ openUrl(r.pdf_url); return; }
    if(pdfBusy)return; pdfBusy=true; pb.disabled=true; pb.textContent='Building PDF…';
    try{
      const blob=await ssMakePdf(s, entries, rep);
      const up=await uploadMedia(new File([blob],'show-'+s.id+'-report.pdf',{type:'application/pdf'}));
      if(up&&up.url){
        const c2=await ssCreds(); if(c2)await sbRpc('show_report_set_pdf',Object.assign({p_show:s.id,p_pdf:up.url},c2));
        r.pdf_url=up.url;
        pb.disabled=false; pb.innerHTML=svgIcon('download')+' Open PDF';
        toast('PDF is ready — tap Open PDF.');
      } else { pb.disabled=false; pb.innerHTML=svgIcon('download')+' Make PDF'; toast('Could not upload the PDF — try again.'); }
    }catch(e){ pb.disabled=false; pb.innerHTML=svgIcon('download')+' Make PDF'; toast('Could not build the PDF on this device.'); }
    pdfBusy=false;
  };
}

/* ---------- fullscreen photo viewer ---------- */
function openPhotoViewer(urls, idx){
  if(!urls||!urls.length)return; let i=Math.max(0,Math.min(urls.length-1, idx|0));
  const w=document.createElement('div'); w.className='pv-wrap'; document.body.appendChild(w);
  w.innerHTML='<button class="pv-x">✕</button>'+
    (urls.length>1?'<button class="pv-arrow pv-prev">‹</button><button class="pv-arrow pv-next">›</button>':'')+
    '<img class="pv-img" src="'+esc(urls[i])+'"/><div class="pv-count"></div>';
  const img=w.querySelector('.pv-img'), count=w.querySelector('.pv-count');
  const paint=()=>{ img.src=urls[i]; count.textContent=(i+1)+' / '+urls.length; };
  const close=()=>{ document.removeEventListener('keydown',onkey); w.remove(); };
  const prev=()=>{ i=(i-1+urls.length)%urls.length; paint(); };
  const next=()=>{ i=(i+1)%urls.length; paint(); };
  const onkey=e=>{ if(e.key==='Escape')close(); if(e.key==='ArrowLeft')prev(); if(e.key==='ArrowRight')next(); };
  w.querySelector('.pv-x').onclick=close;
  const pb=w.querySelector('.pv-prev'), nb=w.querySelector('.pv-next');
  if(pb)pb.onclick=prev; if(nb)nb.onclick=next;
  w.onclick=e=>{ if(e.target===w)close(); };
  document.addEventListener('keydown',onkey);
  paint();
}

/* ---------- PDF ---------- */
function ssLoadJsPdf(){ return new Promise((res,rej)=>{ if(window.jspdf&&window.jspdf.jsPDF)return res();
  const s=document.createElement('script'); s.src='https://cdn.jsdelivr.net/npm/jspdf@2.5.2/dist/jspdf.umd.min.js';
  s.onload=()=>res(); s.onerror=()=>rej(new Error('Could not load the PDF library.')); document.head.appendChild(s); }); }

/* Download a sale photo and re-encode it as a reasonably-sized JPEG for the PDF. */
function ssFetchPhoto(url){
  return new Promise(resolve=>{
    const done=v=>resolve(v);
    try{
      const i=new Image(); i.crossOrigin='anonymous';
      const timer=setTimeout(()=>done(null),15000);
      i.onload=()=>{ clearTimeout(timer);
        try{
          const maxW=1100, sc=Math.min(1, maxW/i.naturalWidth);
          const c=document.createElement('canvas');
          c.width=Math.max(1,Math.round(i.naturalWidth*sc)); c.height=Math.max(1,Math.round(i.naturalHeight*sc));
          c.getContext('2d').drawImage(i,0,0,c.width,c.height);
          done({ data:c.toDataURL('image/jpeg',0.82), w:c.width, h:c.height });
        }catch(e){ done(null); } };
      i.onerror=()=>{ clearTimeout(timer); done(null); };
      i.src=url;
    }catch(e){ done(null); }
  });
}

async function ssMakePdf(show, entries, rep){
  await ssLoadJsPdf();
  // pull the sale + prize photos down first so the appendix can embed them
  const withPhotos=entries.filter(e=>e.photo_url).map(e=>({kind:'entry',e:e,url:e.photo_url}))
    .concat((((rep||{}).stopwatch||{}).prizes||[]).filter(p=>p.photo_url).map(p=>({kind:'prize',p:p,url:p.photo_url})));
  let photoImgs=[];
  if(withPhotos.length){
    toast('Adding '+withPhotos.length+' photo'+(withPhotos.length>1?'s':'')+' to the PDF…');
    photoImgs=await Promise.all(withPhotos.map(it=>ssFetchPhoto(it.url)));
  }
  const doc=new window.jspdf.jsPDF({unit:'mm',format:'a4'});
  const P=SS_PERSON_NAME, F=SS_FORM_NAME;
  const $=c=>'$'+((c||0)/100).toFixed(2);
  let y=16;
  const room=n=>{ if(y+n>282){ doc.addPage(); y=16; } };
  const H=(t)=>{ room(12); doc.setFont('helvetica','bold'); doc.setFontSize(13); doc.setTextColor(20,20,20); doc.text(t,14,y); y+=2.5; doc.setDrawColor(200); doc.line(14,y,196,y); y+=6; };
  const L=(t,opts)=>{ room(6); doc.setFont('helvetica',(opts&&opts.bold)?'bold':'normal'); doc.setFontSize((opts&&opts.size)||10); doc.setTextColor.apply(doc,(opts&&opts.color)||[40,40,40]); doc.text(String(t),(opts&&opts.x)||14,y); y+=(opts&&opts.h)||5.5; };
  doc.setFont('helvetica','bold'); doc.setFontSize(18); doc.text('House of Cards — Show report',14,y); y+=7;
  doc.setFont('helvetica','normal'); doc.setFontSize(10); doc.setTextColor(90,90,90);
  doc.text((show.name?show.name+' · ':'')+new Date(rep.started_at||show.started_at).toLocaleString()+'  →  '+new Date(rep.ended_at||show.ended_at||Date.now()).toLocaleString(),14,y); y+=8;
  L('Profit this show: '+$(rep.profit_cents)+'   ·   Machine: '+$(rep.machine_total_cents)+'   ·   Entries: '+(rep.entry_count||entries.length),{bold:true,size:11}); y+=2;
  L(rep.verified?'MATH VERIFIED — every dollar accounted for, to the cent.':'WARNING: math check FAILED — review manually before splitting money.',{bold:true,color:rep.verified?[20,130,60]:[190,30,30]}); y+=3;

  H('How to split the money');
  if(rep.kept_cents) L('LEAVE '+$(rep.kept_cents)+' IN THE DRAWER for the next show  (counts as '+(P[rep.kept_by]||rep.kept_by||'')+"'s money).",{bold:true,color:[180,120,0]});
  SS_PEOPLE.forEach(p=>{ const k=p[0]; const c2=(rep.cash_out||{})[k]||0;
    L(P[k]+' takes '+$(c2)+' cash'+((k===rep.float_owner&&rep.cash_start_cents&&!rep.kept_cents)?('  (includes '+$(rep.cash_start_cents)+' float returned)'):''),{bold:true}); });
  (rep.transfers||[]).forEach(t=>L(P[t.from]+' sends '+$(t.amount_cents)+' to '+P[t.to]+'  (via '+t.via+')',{bold:true,color:[120,60,180]}));
  if(!(rep.transfers||[]).length) L('No transfers needed — the cash box covers the split.',{color:[20,130,60]});
  L('Cash on hand: drawer '+$(rep.drawer_end_cents)+' + machine '+$(rep.machine_cash_cents)+' = '+$(rep.pot_cents)+(rep.kept_cents?('   ('+$(rep.kept_cents)+' stays in the drawer)'):'')); y+=3;

  if(rep.trades&&rep.trades.count){
    H('Trades (goods, not money)');
    SS_PEOPLE.forEach(p=>{ const v=(rep.trades.by_person||{})[p[0]]||0; if(v)L(P[p[0]]+' put '+$(v)+' of value into trades',{bold:true}); });
    L('Trades swap goods, not money — recorded for the books, they do not change the cash split.',{size:8.5,color:[110,110,110]}); y+=3;
  }

  if(rep.accounts){
    H('Each account — total and whose money it is');
    L('Account                      Total        Reggie       Manny        Hailey',{bold:true});
    Object.keys(rep.accounts).forEach(k=>{ const a=rep.accounts[k];
      if(!a.total_cents&&!a.by_person.reggie&&!a.by_person.manny&&!a.by_person.hailey)return;
      L((a.label+'                            ').slice(0,26)+'  '+($(a.total_cents)+'          ').slice(0,11)+'  '+($(a.by_person.reggie)+'          ').slice(0,11)+'  '+($(a.by_person.manny)+'          ').slice(0,11)+'  '+$(a.by_person.hailey)); });
    L('The transfers in the split plan move each person\'s share out of accounts they don\'t control.',{size:8.5,color:[110,110,110]}); y+=3;
  }

  H('Payment forms');
  L('Form           In           Out          Machine      Ends with',{bold:true});
  SS_FORMS.forEach(f=>{ const d2=(rep.forms||{})[f[0]]||{};
    L((F[f[0]]+'              ').slice(0,13)+'  '+($(d2.in_cents)+'          ').slice(0,11)+'  '+($(d2.out_cents)+'          ').slice(0,11)+'  '+($(d2.machine_cents)+'          ').slice(0,11)+'  '+$( (d2.net_cents||0)+(d2.machine_cents||0) )); }); y+=3;

  H('Vending machine');
  SS_BOXES.forEach(b=>{ const n=Math.round((rep.box_cents&&rep.box_cents[b[0]]||0)/1000); if(n)L(b[1]+': '+n+' plays = '+$( (rep.box_cents||{})[b[0]] )); });
  L('Machine total '+$(rep.machine_total_cents)+' — split 50/50: Reggie '+$((rep.machine_split||{}).reggie)+' / Manny '+$((rep.machine_split||{}).manny),{bold:true});
  if(rep.machine_free_plays) L('Free plays given away: '+rep.machine_free_plays); y+=3;

  if(rep.stopwatch&&(rep.stopwatch.total_cents||rep.stopwatch.free_plays||(rep.stopwatch.prizes||[]).length)){
    H('Stopwatch game');
    L('Took in '+$(rep.stopwatch.total_cents)+' — Reggie '+$(rep.stopwatch.reggie_cents)+' / Manny '+$(rep.stopwatch.manny_cents)+'   (a split prize\'s odd cent goes to Reggie)',{bold:true});
    if(rep.stopwatch.free_plays) L('Free plays given away: '+rep.stopwatch.free_plays);
    if(rep.stopwatch.hit_value_cents) L('Prizes handed out: '+$(rep.stopwatch.hit_value_cents)+' in goods (not cash)');
    (rep.stopwatch.prizes||[]).forEach(p=>{
      L('Prize worth '+$(p.value_cents)+' · '+$(p.play_price_cents)+'/play · '+p.plays+' plays'+(p.free_plays?(' + '+p.free_plays+' free'):'')+' = '+$(p.revenue_cents)+' to '+ssOwnerName(p.owner)+(p.hit?('  · HIT '+new Date(p.hit_at).toLocaleTimeString([],{hour:'numeric',minute:'2-digit'})):'  · still up')); });
    y+=3;
  }

  H('Per person');
  L('Person      Sales         Machine      Float        Walks with',{bold:true});
  SS_PEOPLE.forEach(p=>{ const k=p[0];
    L((P[k]+'          ').slice(0,10)+'  '+($((rep.sales_net||{})[k])+'          ').slice(0,12)+'  '+($((rep.machine_split||{})[k])+'          ').slice(0,11)+'  '+((k===rep.float_owner?$(rep.cash_start_cents):'—')+'          ').slice(0,11)+'  '+$((rep.entitlement||{})[k])); }); y+=3;

  H('Sales ledger');
  entries.forEach((e,ix)=>{ room(6);
    const t=(e.direction===-1?'-':'+')+$(e.amount_cents)+'  '+(F[e.pay_form]||e.pay_form)+'  ·  '+(P[e.person]||e.person)+'  ·  '+new Date(e.created_at).toLocaleTimeString([],{hour:'numeric',minute:'2-digit'})+(e.created_by?('  ·  by '+e.created_by):'');
    doc.setFont('helvetica','normal'); doc.setFontSize(9.5); doc.setTextColor(e.direction===-1?190:20, e.direction===-1?30:120, e.direction===-1?30:60);
    doc.text((ix+1)+'. '+t,14,y);
    if(e.photo_url){ doc.setTextColor(30,80,200); doc.textWithLink('[View photo]',168,y,{url:e.photo_url}); }
    y+=5.2; });

  // ---- photo appendix: every sale image, labeled for printing ----
  if(withPhotos.length){
    H('Item photos');
    withPhotos.forEach((it,ix)=>{
      let label;
      if(it.kind==='prize'){ const p=it.p;
        label='PRIZE worth '+$(p.value_cents)+'   ·   '+$(p.play_price_cents)+'/play   ·   to '+ssOwnerName(p.owner)+(p.hit?('   ·   HIT '+new Date(p.hit_at).toLocaleTimeString([],{hour:'numeric',minute:'2-digit'})):'');
      } else { const e=it.e;
        label=(P[e.person]||e.person)+'   ·   '+new Date(e.created_at).toLocaleTimeString([],{hour:'numeric',minute:'2-digit'})+'   ·   '+(e.direction===-1?'-':'+')+$(e.amount_cents)+'   ·   '+(F[e.pay_form]||e.pay_form);
      }
      const im=photoImgs[ix];
      if(!im){ room(7); doc.setFont('helvetica','bold'); doc.setFontSize(10); doc.setTextColor(170,40,40);
        doc.text(label+'   (photo could not be loaded — use the ledger link)',14,y); y+=7; return; }
      const maxWmm=130, maxHmm=95;
      const s=Math.min(maxWmm/im.w, maxHmm/im.h);
      const wmm=im.w*s, hmm=im.h*s;
      if(y+hmm+18>282){ doc.addPage(); y=16; }
      const ix0=(210-wmm)/2, iy0=y+6;
      doc.addImage(im.data,'JPEG',ix0,iy0,wmm,hmm);
      doc.setDrawColor(0,0,0); doc.setLineWidth(0.35); doc.rect(ix0,iy0,wmm,hmm);   // image border
      // white label box sitting on the image's top border, bold black text
      doc.setFont('helvetica','bold'); doc.setFontSize(10.5);
      const tw=Math.min(182, doc.getTextWidth(label)+8), bh=8, bx=(210-tw)/2, by=iy0-bh/2;
      doc.setFillColor(255,255,255); doc.rect(bx,by,tw,bh,'FD');
      doc.setTextColor(0,0,0);
      doc.text(label,105,by+bh/2+1.4,{align:'center',maxWidth:tw-6});
      y=iy0+hmm+9;
    });
  }

  y+=3; L('Generated '+new Date().toLocaleString()+' · houseofcardsftwalton.com',{size:8,color:[130,130,130]});
  return doc.output('blob');
}
