/* House Rips pack art: the uploaded card image is placed into one of our own display
   designs (treasure chests in six colours, or a graded-card slab case). Pure CSS + SVG,
   so it stays sharp at any size and costs no extra downloads. */
(function(){
  'use strict';
  var THEMES = {
    'chest-gold':   { a:'#ffd75e', b:'#c98a12', d:'#5d3b06', glow:'#ffe9a0', name:'Gold chest' },
    'chest-red':    { a:'#ff7a6b', b:'#b3261e', d:'#4c0d0a', glow:'#ffc2b8', name:'Red chest' },
    'chest-blue':   { a:'#6fc3ff', b:'#1f5fbf', d:'#0b2350', glow:'#c4e6ff', name:'Blue chest' },
    'chest-purple': { a:'#c79bff', b:'#6a2fc0', d:'#2a0f55', glow:'#e6d3ff', name:'Purple chest' },
    'chest-green':  { a:'#7fe6a3', b:'#1f8f4d', d:'#0b3a1f', glow:'#cdf7dc', name:'Green chest' },
    'chest-dark':   { a:'#9aa3c0', b:'#3b425e', d:'#12141f', glow:'#dfe4ff', name:'Shadow chest' },
    'slab':         { a:'#dfe8ff', b:'#7f8db3', d:'#1b2033', glow:'#9fe8ff', name:'Graded slab' }
  };
  var n = 0;
  function esc(s){ return String(s==null?'':s).replace(/[&<>"']/g, function(c){ return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]; }); }
  function css(){
    if(document.getElementById('pa-css')) return;
    var s = document.createElement('style'); s.id = 'pa-css';
    s.textContent = '.pa{position:relative;width:100%;aspect-ratio:1;overflow:hidden;border-radius:inherit;background:radial-gradient(circle at 50% 38%,#262d4a 0,#10131e 72%)}'+
      '.pa svg{position:absolute;inset:0;width:100%;height:100%;display:block}.pa .pa-back{z-index:1}.pa .pa-front{z-index:3}'+
      '.pa .pa-glow{position:absolute;left:8%;right:8%;top:30%;height:46%;border-radius:50%;background:radial-gradient(ellipse,var(--pg) 0,transparent 68%);opacity:.75;z-index:1;filter:blur(4px)}'+
      '.pa .pa-card{position:absolute;z-index:2;left:28%;top:3%;width:44%;aspect-ratio:5/7;border-radius:5%;overflow:hidden;transform:rotate(-3deg);box-shadow:0 6px 16px rgba(0,0,0,.55),0 0 22px var(--pg);background:#0b0d14}'+
      '.pa .pa-card img{width:100%;height:100%;object-fit:cover;display:block}'+
      '.pa.slab .pa-card{left:31.5%;top:22%;width:37%;transform:none;border-radius:3%;box-shadow:0 2px 8px rgba(0,0,0,.6)}'+
      '.pa.slab .pa-glow{top:54%;height:34%;opacity:.55}'+
      /* life: the card floats, the glow breathes, sparkles twinkle, the slab catches the light */
      '.pa .pa-card{animation:paFloat 3.8s ease-in-out infinite;will-change:transform}'+
      '.pa.slab .pa-card{animation:paSlab 4.6s ease-in-out infinite}'+
      '.pa .pa-glow{animation:paGlow 3s ease-in-out infinite}'+
      '.pa .pa-sp{position:absolute;z-index:4;width:7%;aspect-ratio:1;background:#fff;clip-path:polygon(50% 0,60% 40%,100% 50%,60% 60%,50% 100%,40% 60%,0 50%,40% 40%);opacity:0;animation:paTwinkle 2.6s ease-in-out infinite;pointer-events:none}'+
      '.pa.slab::after{content:"";position:absolute;z-index:4;left:19%;top:4%;width:62%;height:79%;border-radius:4%;background:linear-gradient(115deg,transparent 38%,rgba(255,255,255,.42) 50%,transparent 62%);background-size:260% 100%;animation:paSheen 4.2s ease-in-out infinite;pointer-events:none}'+
      '.pa.enter .pa-card{animation:paEnter .7s cubic-bezier(.2,.9,.3,1.25) both, paFloat 3.8s ease-in-out .7s infinite}'+
      '.pa.slab.enter .pa-card{animation:paEnterSlab .6s cubic-bezier(.2,.9,.3,1.2) both, paSlab 4.6s ease-in-out .6s infinite}'+
      '.pa.pop .pa-card{animation:paPop .42s cubic-bezier(.2,.9,.3,1.5) forwards}'+
      '.pa.slab.pop .pa-card{animation:paPopSlab .42s cubic-bezier(.2,.9,.3,1.5) forwards}'+
      '.pa.pop .pa-glow{animation:paFlash .42s ease-out forwards}'+
      '.pa.pop .pa-front,.pa.pop .pa-back{animation:paShake .42s ease-out}'+
      '@keyframes paFloat{0%,100%{transform:rotate(-3deg) translateY(0)}50%{transform:rotate(-1.500deg) translateY(-6%)}}'+
      '@keyframes paSlab{0%,100%{transform:translateY(0)}50%{transform:translateY(-2.500%)}}'+
      '@keyframes paGlow{0%,100%{opacity:.55;transform:scale(1)}50%{opacity:.95;transform:scale(1.12)}}'+
      '@keyframes paTwinkle{0%,100%{opacity:0;transform:scale(.3) rotate(0)}50%{opacity:.95;transform:scale(1) rotate(45deg)}}'+
      '@keyframes paSheen{0%,55%{background-position:120% 0}100%{background-position:-60% 0}}'+
      '@keyframes paEnter{from{transform:rotate(-12deg) translateY(55%) scale(.6);opacity:0}to{transform:rotate(-3deg) translateY(0) scale(1);opacity:1}}'+
      '@keyframes paEnterSlab{from{transform:scale(.6);opacity:0}to{transform:scale(1);opacity:1}}'+
      '@keyframes paPop{to{transform:rotate(0deg) translateY(-16%) scale(1.16)}}'+
      '@keyframes paPopSlab{to{transform:translateY(-4%) scale(1.1)}}'+
      '@keyframes paFlash{to{opacity:1;transform:scale(1.5)}}'+
      '@keyframes paShake{0%,100%{transform:translateX(0)}25%{transform:translateX(-2%)}55%{transform:translateX(2%)}80%{transform:translateX(-1%)}}'+
      '@media (prefers-reduced-motion:reduce){.pa .pa-card,.pa .pa-glow,.pa .pa-sp,.pa.slab::after{animation:none!important}}'+
      '.pa .pa-none{position:absolute;inset:0;z-index:2;display:grid;place-items:center;color:#8d95b3;font-size:12px;text-align:center;padding:0 22%}';
    document.head.appendChild(s);
  }
  function chest(t, id){
    var back = '<svg class="pa-back" viewBox="0 0 200 200" aria-hidden="true"><defs><linearGradient id="'+id+'l" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="'+t.b+'"/><stop offset="1" stop-color="'+t.d+'"/></linearGradient></defs>'+
      '<path d="M28 124 Q26 58 100 52 Q174 58 172 124 Z" fill="url(#'+id+'l)" stroke="'+t.d+'" stroke-width="2"/>'+
      '<path d="M40 122 Q40 70 100 65 Q160 70 160 122 Z" fill="'+t.d+'" opacity=".75"/>'+
      '<path d="M62 122 Q60 62 66 57 M138 122 Q140 62 134 57" stroke="'+t.a+'" stroke-width="5" fill="none" opacity=".8"/></svg>';
    var front = '<svg class="pa-front" viewBox="0 0 200 200" aria-hidden="true"><defs><linearGradient id="'+id+'b" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="'+t.a+'"/><stop offset=".55" stop-color="'+t.b+'"/><stop offset="1" stop-color="'+t.d+'"/></linearGradient>'+
      '<linearGradient id="'+id+'m" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff4c8"/><stop offset="1" stop-color="#a8791a"/></linearGradient></defs>'+
      '<ellipse cx="100" cy="190" rx="78" ry="7" fill="#000" opacity=".45"/>'+
      '<path d="M22 126 L178 126 L171 184 Q100 193 29 184 Z" fill="url(#'+id+'b)" stroke="'+t.d+'" stroke-width="2"/>'+
      '<path d="M30 140 L170 140 M33 160 L167 160" stroke="'+t.d+'" stroke-width="1.5" opacity=".35"/>'+
      '<rect x="48" y="126" width="12" height="60" fill="url(#'+id+'m)" opacity=".9"/><rect x="140" y="126" width="12" height="60" fill="url(#'+id+'m)" opacity=".9"/>'+
      '<rect x="17" y="117" width="166" height="14" rx="5" fill="url(#'+id+'m)" stroke="#6b4a0c" stroke-width="1.5"/>'+
      '<rect x="88" y="124" width="24" height="28" rx="5" fill="url(#'+id+'m)" stroke="#6b4a0c" stroke-width="1.5"/><circle cx="100" cy="136" r="4" fill="#3a2705"/><rect x="98.5" y="137" width="3" height="8" fill="#3a2705"/>'+
      '<g fill="#fff8d6" opacity=".9"><circle cx="54" cy="134" r="1.8"/><circle cx="54" cy="176" r="1.8"/><circle cx="146" cy="134" r="1.8"/><circle cx="146" cy="176" r="1.8"/><circle cx="26" cy="124" r="1.6"/><circle cx="174" cy="124" r="1.6"/></g>'+
      '<path d="M30 132 L170 132" stroke="#fff" stroke-width="2" opacity=".28"/></svg>';
    return { back:back, front:front };
  }
  function slab(t, id){
    var back = '<svg class="pa-back" viewBox="0 0 200 200" aria-hidden="true"><rect x="38" y="8" width="124" height="158" rx="8" fill="rgba(255,255,255,.05)" stroke="rgba(255,255,255,.35)" stroke-width="1.5"/>'+
      '<rect x="57" y="22" width="86" height="130" rx="6" fill="rgba(235,242,255,.14)" stroke="rgba(255,255,255,.6)" stroke-width="1.5"/></svg>';
    var front = '<svg class="pa-front" viewBox="0 0 200 200" aria-hidden="true"><defs><linearGradient id="'+id+'p" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#4a5270"/><stop offset="1" stop-color="#151927"/></linearGradient></defs>'+
      '<rect x="61" y="26" width="78" height="15" rx="2.5" fill="#fff"/><rect x="61" y="26" width="78" height="4" rx="2" fill="#d62828"/>'+
      '<text x="100" y="38" text-anchor="middle" font-family="Arial,Helvetica,sans-serif" font-size="6.2" font-weight="700" fill="#1b2033">HOUSE OF CARDS · GRADED</text>'+
      '<path d="M44 12 L44 160 M50 12 L50 60" stroke="#fff" stroke-width="1.5" opacity=".35" stroke-linecap="round"/>'+
      '<ellipse cx="100" cy="192" rx="76" ry="6" fill="#000" opacity=".5"/>'+
      '<path d="M30 164 L170 164 L178 188 L22 188 Z" fill="url(#'+id+'p)" stroke="#0b0d14" stroke-width="1.5"/>'+
      '<rect x="34" y="181" width="132" height="2.5" rx="1.2" fill="'+t.glow+'"/><rect x="72" y="168" width="56" height="11" rx="5.5" fill="#0b0d14" stroke="#5c6688" stroke-width="1"/>'+
      '<text x="100" y="176" text-anchor="middle" font-family="Arial,Helvetica,sans-serif" font-size="6.5" font-weight="700" fill="#aeb8dc">HOUSE RIPS</text>'+
      '<g fill="'+t.glow+'" opacity=".8"><circle cx="24" cy="70" r="1.2"/><circle cx="178" cy="96" r="1.4"/><circle cx="170" cy="40" r="1"/><circle cx="30" cy="128" r="1"/></g></svg>';
    return { back:back, front:front };
  }
  window.HRArt = {
    THEMES: THEMES,
    html: function(url, style){
      css(); var key = THEMES[style] ? style : 'chest-gold', t = THEMES[key], id = 'pa'+(++n), parts = key==='slab' ? slab(t, id) : chest(t, id);
      var d = (n*0.37)%2.4, sp = '<i class="pa-sp" style="left:14%;top:22%;animation-delay:'+(d).toFixed(2)+'s"></i><i class="pa-sp" style="right:12%;top:38%;width:5%;animation-delay:'+(d+0.9).toFixed(2)+'s"></i><i class="pa-sp" style="left:24%;top:54%;width:4.5%;animation-delay:'+(d+1.7).toFixed(2)+'s"></i>';
      return '<div class="pa'+(key==='slab'?' slab':'')+'" style="--pg:'+t.glow+'">'+parts.back+'<div class="pa-glow"></div>'+(url?sp:'')+
        (url ? '<div class="pa-card"><img src="'+esc(url)+'" alt="" loading="lazy" decoding="async"></div>' : '<div class="pa-none">Add a card image</div>')+parts.front+'</div>';
    }
  };
})();
