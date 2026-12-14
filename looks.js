/* CGMax FFTP — carries the coach's chosen app look (Broadcast / Daylight / Turf) onto the
   standalone pages: live parent scoreboard, stat coach, tournament, play designer, consent form.
   The look comes from ?look= on the link the coach shares, or from the look saved on this
   device by the main app. No look saved and none on the link → the page is left exactly as is. */
(function(){
  var LOOKS={
    broadcast:{cls:'bx-look',meta:'#0B0C0F',display:"'FFTP Display'",ui:"'FFTP UI'",body:"'FFTP Body'",
      vars:'--dark:#0B0C0F;--bg:#0B0C0F;--dark2:#15171C;--dark3:#1B1E25;--dark4:#1F232B;--dark5:#2B303A;--sur:#15171C;--txt:#F4F5F7;--dim:#9BA3B0;--dimmer:#8791A0;--green:#3DD68C;--blue:#6EA8FF;--purple:#B79CFF;'},
    daylight:{cls:'dl-look',meta:'#F2F4F7',display:"'FFTP Round Display'",ui:"'FFTP Round'",body:"'FFTP Round'",
      vars:'--dark:#F2F4F7;--bg:#F2F4F7;--dark2:#FFFFFF;--dark3:#F2F4F7;--dark4:#EEF1F5;--dark5:#E3E7ED;--sur:#FFFFFF;--txt:#0F172A;--dim:#566173;--dimmer:#667085;--green:#0B7A4B;--blue:#1D4ED8;--purple:#6D3FD1;--orange:#B45309;--teal:#0F766E;--rose:#C8102E;--red:#B91C1C;--red2:#991B1B;--s:#9A5B00 !important;--s2:#7A4800;--gold:#9A5B00;--gold2:#7A4800;'},
    turf:{cls:'tf-look',meta:'#0C4A32',display:"'FFTP Turf Display'",ui:"'FFTP Turf'",body:"'FFTP Turf'",
      vars:'--dark:#0C4A32;--bg:#0C4A32;--dark2:#07301F;--dark3:#0A3F2B;--dark4:#115C40;--dark5:#3E7A62;--sur:#07301F;--txt:#FFFFFF;--dim:#BFDCCD;--dimmer:#A5C9B7;--green:#7CF2B0;--blue:#9CC4FF;--purple:#D3C2FF;--orange:#FFB86B;--teal:#7FE3D6;--rose:#FF9A9A;--red:#0C4A32;--red2:#07301F;--p:#115C40 !important;--p2:#07301F !important;--s:#FFD21F !important;--s2:#E0B400;--gold:#FFD21F;--gold2:#E0B400;'}
  };
  var look=null;
  try{var q=new URLSearchParams(location.search).get('look');if(q&&LOOKS[q])look=q;else if(q==='classic')look='classic';}catch(e){}
  if(!look){try{var s=localStorage.getItem('cgx_look');if(s&&LOOKS[s])look=s;}catch(e){}}
  if(!look||!LOOKS[look])return;
  var L=LOOKS[look],root=document.documentElement,H='html.'+L.cls;
  root.classList.add(L.cls);
  window.FFTP_LOOK=look;
  var css=''
    +"@font-face{font-family:'FFTP Display';src:url('./fonts/fftp-display.woff2') format('woff2');font-weight:100 900;font-display:swap;}"
    +"@font-face{font-family:'FFTP UI';src:url('./fonts/fftp-ui.woff2') format('woff2');font-weight:100 900;font-display:swap;}"
    +"@font-face{font-family:'FFTP Body';src:url('./fonts/fftp-body.woff2') format('woff2');font-weight:100 900;font-display:swap;}"
    +"@font-face{font-family:'FFTP Round';src:url('./fonts/fftp-round.woff2') format('woff2');font-weight:200 800;font-display:swap;}"
    +"@font-face{font-family:'FFTP Round Display';src:url('./fonts/fftp-round-display.woff2') format('woff2');font-weight:100 900;font-display:swap;}"
    +"@font-face{font-family:'FFTP Turf';src:url('./fonts/fftp-turf.woff2') format('woff2');font-weight:100 1000;font-display:swap;}"
    +"@font-face{font-family:'FFTP Turf Display';src:url('./fonts/fftp-turf-display.woff2') format('woff2');font-weight:100 900;font-display:swap;}"
    +H+'{'+L.vars+'}'
    +H+','+H+' body{background:var(--dark) !important;color:var(--txt);}'
    +H+' .bg-grid,'+H+' #grid-bg{display:none !important;}';
  if(look==='turf'){css+=H+' [style*="color:var(--p)"],'+H+' [style*="color:var(--red)"]{color:#FFD21F !important;}';}
  if(look==='daylight'){
    css+=H+' [style*="color:#fff"],'+H+' [style*="color: #fff"],'+H+' [style*="color:rgba(255,255,255"],'+H+' [style*="color:#f2f2f2"]{color:var(--txt) !important;}'
      +H+' input,'+H+' select,'+H+' textarea{color:var(--txt);background-color:#fff;border-color:var(--dark5);}'
      +H+' ::placeholder{color:var(--dimmer);}'
      +H+' .pill{filter:brightness(.62) saturate(1.5);}';
  }
  var st=document.createElement('style');st.id='fftp-look';st.textContent=css;
  (document.head||root).appendChild(st);
  try{var m=document.querySelector('meta[name="theme-color"]');if(m)m.setAttribute('content',L.meta);}catch(e){}

  // Swap the page's three font roles for the look's fonts, and fix hard-coded dark surfaces on Daylight
  function isDarkBg(v){var m=/^rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\)$/.exec(v);if(!m)return false;return (+m[1]+ +m[2]+ +m[3])<150&&(m[4]===undefined||+m[4]>0.5);}
  function isLightFg(v){var m=/^rgba?\((\d+),\s*(\d+),\s*(\d+)/.exec(v);if(!m)return false;return (+m[1]+ +m[2]+ +m[3])>600;}
  function fixRule(r){
    if(!r.style)return;
    var f=r.style.fontFamily;
    if(f){
      var n=/Bebas Neue/i.test(f)?L.display:/Barlow Condensed/i.test(f)?L.ui:/Barlow/i.test(f)?L.body:null;
      if(n)r.style.fontFamily=n+','+f;
    }
    if(look==='turf'){
      // Turf swaps the team colors for green, so text that was drawn in the team color turns gold
      var tc=r.style.color;
      if(tc&&/var\(--(p|p2|red|red2)[,)]/.test(tc))r.style.color='#FFD21F';
    }
    if(look==='daylight'){
      var sel=r.selectorText||'';
      var bgs=(r.style.background||'')+(r.style.backgroundColor||'')+(r.style.backgroundImage||'');
      if(/var\(--(red|red2|p|p2|green|teal|blue|purple)[,)]/.test(bgs)&&/var\(--txt\)/.test(r.style.color||'')){r.style.color='#fff';return;}
      if(/btn|badge|chip|pill|toast|live-dot|canvas|field|qr|logo|score-num|hero/i.test(sel))return;
      var bg=r.style.backgroundColor;
      if(bg&&isDarkBg(bg)){r.style.backgroundColor='#FFFFFF';r.style.backgroundImage='none';}
      var c=r.style.color;
      if(c&&isLightFg(c))r.style.color='var(--txt)';
      else if(c&&/^rgba?\(255,\s*215,\s*0/.test(c))r.style.color='var(--s)';
      var bc=r.style.borderColor;
      if(bc&&/rgba\(255,\s*255,\s*255/.test(bc))r.style.borderColor='#E3E7ED';
    }
  }
  function walk(rules){for(var i=0;i<rules.length;i++){var r=rules[i];if(r.cssRules&&r.type!==1)walk(r.cssRules);else fixRule(r);}}
  function run(){
    for(var i=0;i<document.styleSheets.length;i++){
      var sh=document.styleSheets[i];
      if(sh.ownerNode&&sh.ownerNode.id==='fftp-look')continue;
      try{walk(sh.cssRules);}catch(e){}
    }
  }
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',run);else run();
})();
