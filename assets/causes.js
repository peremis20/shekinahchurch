/* Giving causes on /give/ (Nov 30, 2026). Fills #gv-causes from the API. */
(function(){
  var API='https://br-old-sea-b51wuht3-api.compute.c-7.us-east-2.aws.neon.tech',data=null,wait=[];
  var CSS='.gvc{--n:#13294B;--g:#B8862F;--gl:#E2B85C;--ln:#DED6C6;--ink:#2F3642;--mu:#6B6F78;max-width:1080px;margin:0 auto;padding:72px 24px 8px;color:var(--ink);font-family:Mulish,system-ui,sans-serif;font-size:16.5px;line-height:1.65;text-align:left}'+
  '.gvc *{box-sizing:border-box}.gvc .eye{font-size:12.5px;font-weight:800;letter-spacing:.16em;text-transform:uppercase;color:#8A6420;margin:0 0 12px}'+
  '.gvc .h{font-family:"Libre Baskerville",serif;font-weight:400;color:var(--n);font-size:clamp(28px,4vw,40px);line-height:1.2;margin:0;max-width:720px}'+
  '.gvc .lead{max-width:640px;margin:16px 0 36px;font-size:17.5px}'+
  '.gvc .feat{background:#fff;border:1px solid var(--ln);display:grid;grid-template-columns:1.25fr 1fr}.gvc .feat>div{padding:36px}'+
  '.gvc .side{background:#F6F1E6;border-left:1px solid var(--ln);display:flex;flex-direction:column}'+
  '.gvc .no{font-family:"Libre Baskerville",serif;color:var(--g);font-size:15px;display:block;margin-bottom:10px}'+
  '.gvc h3{font-family:"Libre Baskerville",serif;font-weight:400;color:var(--n);font-size:26px;line-height:1.2;margin:0 0 14px}'+
  '.gvc .story{margin:0 0 14px}.gvc .does{margin:0;padding-left:14px;border-left:2px solid var(--gl);color:var(--mu);font-size:15.5px}'+
  '.gvc .lbl{font-size:12px;font-weight:800;letter-spacing:.14em;text-transform:uppercase;color:var(--mu);margin:0 0 10px}'+
  '.gvc .pj{list-style:none;margin:0 0 22px;padding:0;border-top:1px solid var(--ln)}.gvc .pj li{display:flex;justify-content:space-between;gap:10px;padding:11px 0;border-bottom:1px solid var(--ln)}.gvc .pj b{color:var(--n)}'+
  '.gvc .amt{display:flex;justify-content:space-between;align-items:baseline;margin-bottom:8px}.gvc .amt b{font-family:"Libre Baskerville",serif;font-weight:400;font-size:26px;color:var(--n)}.gvc .amt span{color:var(--mu);font-size:15px}'+
  '.gvc .bar{height:4px;background:#E4DBC8}.gvc .bar i{display:block;height:100%;background:var(--g)}.gvc .sp{flex:1;min-height:22px}'+
  '.gvc .go{display:inline-block;text-decoration:none;background:var(--n);color:#fff;font-weight:700;font-size:16px;padding:14px 22px;border-radius:3px}.gvc .go:hover{background:#1D3A66}.gvc .go span{margin-left:8px}.gvc .feat .go{display:block;text-align:center}'+
  '.gvc .list{display:grid;grid-template-columns:1fr 1fr;column-gap:56px;margin-top:56px}.gvc .it{border-top:1px solid var(--n);padding:26px 0 44px;display:flex;flex-direction:column}.gvc .it h3{font-size:23px}'+
  '.gvc .meta{font-size:14px;color:var(--mu);margin:18px 0 14px}'+
  '.gvc .how{border-top:1px solid var(--ln);padding-top:36px;display:grid;grid-template-columns:repeat(3,1fr);gap:36px}.gvc .how b{display:block;font-family:"Libre Baskerville",serif;font-weight:400;font-size:32px;color:var(--g);line-height:1;margin-bottom:10px}.gvc .how strong{display:block;color:var(--n);margin-bottom:4px}'+
  '.gvc .close{background:var(--n);margin-top:48px;padding:40px 36px}.gvc .close p{font-family:"Libre Baskerville",serif;font-size:clamp(19px,2.6vw,24px);line-height:1.45;color:#fff;margin:0;max-width:720px}.gvc .close small{display:block;margin-top:14px;font-size:15px;color:var(--gl)}'+
  '.gvc .empty{padding:30px;background:#fff;border:1px solid var(--ln)}'+
  '@media (max-width:820px){.gvc{padding-top:48px}.gvc .feat{grid-template-columns:1fr}.gvc .side{border-left:0;border-top:1px solid var(--ln)}.gvc .feat>div{padding:26px 22px}.gvc .list{grid-template-columns:1fr}.gvc .how{grid-template-columns:1fr;gap:22px}.gvc .close{padding:30px 22px}}';
  function esc(s){return String(s==null?'':s).replace(/[&<>"']/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c];});}
  function usd(c){return '$'+Math.round(Number(c||0)/100).toLocaleString('en-US');}
  function num(i){return (i<9?'0':'')+(i+1);}
  function body(c){var p=String(c.description||'').split(/\n\s*\n/);
    return (p[0]?'<p class="story">'+esc(p[0])+'</p>':'')+(p.length>1?'<p class="does">'+esc(p.slice(1).join(' '))+'</p>':'');}
  function btn(c){return '<a class="go" href="/order/?i='+encodeURIComponent(c.code)+'">Give to '+esc(c.title)+'<span aria-hidden="true">&rarr;</span></a>';}
  function feat(c){var g=c.goal_cents,r=c.raised_cents||0,pct=g?Math.min(100,Math.round(r/g*100)):0;
    return '<article class="feat"><div><span class="no">01</span><h3>'+esc(c.title)+'</h3>'+body(c)+'</div><div class="side">'+
      (c.projects&&c.projects.length?'<p class="lbl">Approved projects</p><ul class="pj">'+c.projects.map(function(p){return '<li><span>'+esc(p.name)+'</span><b>'+usd(p.cost_cents)+'</b></li>';}).join('')+'</ul>':'')+
      (g?'<div class="amt"><b>'+usd(r)+'</b><span>raised of '+usd(g)+'</span></div><div class="bar" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="'+pct+'" aria-label="'+pct+' percent of the goal"><i style="width:'+pct+'%"></i></div>':'')+
      '<div class="sp"></div>'+btn(c)+'</div></article>';}
  function item(c,i){var r=c.raised_cents||0;
    return '<article class="it"><span class="no">'+num(i)+'</span><h3>'+esc(c.title)+'</h3>'+body(c)+'<div class="sp"></div><p class="meta">'+
      (r?usd(r)+' given so far'+(c.gifts?' by '+c.gifts+(c.gifts===1?' giver':' givers'):''):'An ongoing need')+'</p><div>'+btn(c)+'</div></article>';}
  function causes(L){if(!L)return '<div class="empty">Loading causes...</div>';
    if(!L.length)return '<div class="empty">Causes are being set up. Please check back soon.</div>';
    L=L.slice();var f=L[0].goal_cents?L.shift():null;
    return (f?feat(f):'')+'<div class="list">'+L.map(function(c,i){return item(c,i+(f?1:0));}).join('')+'</div>';}
  function html(L){return '<style>'+CSS+'</style><div class="gvc"><p class="eye">Give with purpose</p><h2 class="h">Your gift can change someone\'s story this week.</h2>'+
    '<p class="lead">You want your giving to reach real people, not disappear into a fund. We walk beside these families every week, so we know where help is needed most. Choose a cause, and we will tell you exactly where your gift goes.</p>'+
    '<div class="gv-list">'+causes(L)+'</div>'+
    '<div class="how"><div><b>1</b><strong>Choose a cause</strong>Pick the need on your heart and the amount you want to give.</div><div><b>2</b><strong>Get your gift code</strong>We give you a short code, like HO-1234, and email it to you.</div><div><b>3</b><strong>Send with Zelle or Cash App</strong>Add the code to the memo. When your gift arrives, we send you a thank you.</div></div>'+
    '<div class="close"><p>Because of people like you, no one here has to face their hardest season alone.</p></div></div>';}
  function load(){if(data||wait.length>1)return;
    fetch(API+'/give/causes').then(function(r){return r.json();}).then(function(j){data=j.causes||[];draw();})
      .catch(function(){data=null;wait=[];var e=document.getElementById('gv-causes');if(e){var l=e.querySelector('.gv-list');if(l)l.innerHTML='<div class="empty">Could not load the causes right now. Please refresh the page.</div>';}});}
  function draw(){var e=document.getElementById('gv-causes');if(e)e.innerHTML=html(data);}
  window.gvCauses=function(){var e=document.getElementById('gv-causes');if(!e)return;e.innerHTML=html(data);if(!data){wait.push(1);load();}
    if(location.hash==='#causes'&&!window.__gvJumped){window.__gvJumped=1;setTimeout(function(){var t=document.getElementById('causes');if(t)t.scrollIntoView();},60);}};
})();
