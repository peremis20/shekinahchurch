/* /guides/ catalog and guide detail. DRAFT mock, Dec 2, 2026.
   All content comes from guides.json. Add a guide by adding one row to items. */
(function(){
  'use strict';
  var root=document.querySelector('[data-guides]');
  if(!root)return;
  var SRC=root.getAttribute('data-guides')||'guides.json';
  var PAGE=24; /* listings per "show more" step */

  function esc(s){return String(s==null?'':s).replace(/[&<>"']/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c];});}
  function two(i){return (i<9?'0':'')+(i+1);}
  function arr(v){return v==null?[]:(Array.isArray(v)?v:[v]);}
  function titleCase(id){return String(id).split('-').map(function(w){return w.charAt(0).toUpperCase()+w.slice(1);}).join(' ');}
  function plural(n,one,many){return n+' '+(n===1?one:many);}

  fetch(SRC,{cache:'no-cache'}).then(function(r){if(!r.ok)throw new Error(r.status);return r.json();})
    .then(function(D){prep(D);if(root.hasAttribute('data-guide'))detail(D,root.getAttribute('data-guide'));else catalog(D);})
    .catch(function(){root.querySelectorAll('[data-slot]').forEach(function(el,i){if(!i)el.innerHTML='<div class="empty"><h3>Guides could not load</h3><p>Please refresh the page. If you opened this file from disk, serve the folder over http so guides.json can load.</p></div>';});});

  /* derive categories and types from the rows */
  function prep(D){
    var meta={},order={};(D.categories||[]).forEach(function(c,i){meta[c.id]=c;order[c.id]=c.order!=null?c.order:100+i;});
    var cats={},types={};
    D.items.forEach(function(it){
      var c=cats[it.category]||(cats[it.category]={id:it.category,name:(meta[it.category]&&meta[it.category].name)||titleCase(it.category),blurb:(meta[it.category]&&meta[it.category].blurb)||'',order:order[it.category]!=null?order[it.category]:999,count:0,coming:0});
      if(it.status==='available'){c.count++;arr(it.type).forEach(function(t){types[t]=(types[t]||0)+1;});}else c.coming++;
    });
    D.catList=Object.keys(cats).map(function(k){return cats[k];}).sort(function(a,b){return a.order-b.order||a.name.localeCompare(b.name);});
    D.catMap=cats;
    D.typeList=Object.keys(types).sort().map(function(t){return {id:t,name:(D.types&&D.types[t])||titleCase(t),count:types[t]};});
    D.avail=D.items.filter(function(it){return it.status==='available';});
    D.coming=D.items.filter(function(it){return it.status!=='available';});
    D.byId={};D.items.forEach(function(it){D.byId[it.id]=it;});
  }
  function typeName(D,t){return (D.types&&D.types[t])||titleCase(t);}
  function metaLine(D,it){
    var t=arr(it.type).map(function(x){return typeName(D,x);}).join(' and ');
    return t+(it.pages?' · '+plural(it.pages,'page','pages'):'')+(it.format?' · '+it.format:'');
  }
  function href(it){return it.page||it.file||'#';}
  function bullet(b){return typeof b==='string'?esc(b):esc(b.text)+(b.draft?'<br><span class="draft">'+esc(b.draft)+'</span>':'');}

  /* one listing in the grid */
  function card(D,it,i){
    var c=D.catMap[it.category];
    var acc=it.access==='free'
      ?'<b>Free</b>'+(it.file?'<a class="dl" href="'+esc(it.file)+'" download>Download PDF<span class="sr"> of '+esc(it.title)+'</span></a>':'')
      :'<span class="dn">Suggested donation<em>Supports the ministry</em></span>';
    return '<article class="li">'+
      '<a class="im" href="'+esc(href(it))+'" tabindex="-1" aria-hidden="true">'+(it.cover?'<img src="'+esc(it.cover)+'" alt=""'+(i>7?' loading="lazy"':'')+' width="1100" height="1424">':'')+(it.cover_label?'<span class="tag">'+esc(it.cover_label)+'</span>':'')+'</a>'+
      '<div class="tx"><p class="ey"><span>'+esc(c?c.name:'')+'</span><span class="no">'+two(i)+'</span></p>'+
      '<h3><a href="'+esc(href(it))+'">'+esc(it.title)+'</a></h3>'+
      '<p class="meta">'+esc(metaLine(D,it))+'</p>'+
      (it.summary?'<p class="sum">'+esc(it.summary)+'</p>':'')+
      '<div class="sp"></div><div class="acc">'+acc+'</div></div></article>';
  }

  /* ---------------- catalog ---------------- */
  function catalog(D){
    var S={cat:'all',access:[],type:[],q:'',sort:'featured',limit:PAGE};
    var P=new URLSearchParams(location.search);
    if(P.get('cat')&&D.catMap[P.get('cat')])S.cat=P.get('cat');
    if(P.get('access'))S.access=P.get('access').split(',');
    if(P.get('type'))S.type=P.get('type').split(',');
    if(P.get('q'))S.q=P.get('q');
    if(P.get('sort'))S.sort=P.get('sort');

    /* ledger, real counts only */
    var open=D.catList.filter(function(c){return c.count;}).length;
    slot('ledger').innerHTML='<span><b class="num">'+D.avail.length+'</b>'+(D.avail.length===1?'guide':'guides')+' available</span>'+
      '<span><b class="num">'+open+'</b>'+(open===1?'category':'categories')+' open</span>'+
      '<span><b class="num">'+D.coming.length+'</b>more in preparation</span>'+
      '<span class="note"><i></i>Free, or a suggested donation that supports the ministry</span>';

    /* featured */
    var F=D.avail.filter(function(it){return it.featured;})[0];
    if(F)slot('featured').innerHTML=featured(D,F);
    else slot('featured').closest('section').hidden=true;

    /* search */
    var form=document.getElementById('gd-search'),qi=document.getElementById('gd-q');
    qi.value=S.q;
    form.addEventListener('submit',function(e){e.preventDefault();S.q=qi.value.trim();S.limit=PAGE;draw();document.getElementById('browse').scrollIntoView({behavior:'smooth'});});
    qi.addEventListener('input',function(){S.q=qi.value.trim();S.limit=PAGE;draw();});

    /* rail */
    var rail=slot('rail');
    rail.innerHTML='<h3 id="cat-h">Categories</h3><ul class="cats" aria-labelledby="cat-h">'+
      '<li><button type="button" data-cat="all"><span class="nm">All guides</span><span class="ct">'+D.avail.length+'</span></button></li>'+
      D.catList.map(function(c){return '<li'+(c.count?'':' class="soon"')+'><button type="button" data-cat="'+esc(c.id)+'"><span class="nm">'+esc(c.name)+'</span><span class="ct">'+(c.count?c.count:'Coming')+'</span></button></li>';}).join('')+'</ul>'+
      '<details class="filters" open><summary>Filters</summary><div class="fbody">'+
      '<fieldset><legend>Access</legend>'+
        chk('access','free','Free',D.avail.filter(function(i){return i.access==='free';}).length)+
        chk('access','donation','Suggested donation',D.avail.filter(function(i){return i.access==='donation';}).length)+'</fieldset>'+
      '<fieldset><legend>Format</legend>'+D.typeList.map(function(t){return chk('type',t.id,t.name,t.count);}).join('')+'</fieldset>'+
      '</div></details>';
    function chk(g,v,l,n){return '<label class="chk"><input type="checkbox" name="'+g+'" value="'+esc(v)+'"><span>'+esc(l)+'</span><span class="ct">'+n+'</span></label>';}
    var det=rail.querySelector('details'),mq=window.matchMedia('(max-width:820px)');
    function syncDet(){if(mq.matches){if(!S.access.length&&!S.type.length)det.removeAttribute('open');}else det.setAttribute('open','');}
    syncDet();(mq.addEventListener?mq.addEventListener('change',syncDet):mq.addListener(syncDet));
    det.querySelector('summary').addEventListener('click',function(e){if(!mq.matches)e.preventDefault();});
    rail.addEventListener('click',function(e){var b=e.target.closest('[data-cat]');if(!b)return;S.cat=b.getAttribute('data-cat');S.limit=PAGE;draw();});
    rail.addEventListener('change',function(e){var t=e.target;if(t.type!=='checkbox')return;var L=S[t.name],k=L.indexOf(t.value);if(t.checked&&k<0)L.push(t.value);if(!t.checked&&k>=0)L.splice(k,1);S.limit=PAGE;draw();});

    var sortSel=document.getElementById('gd-sort');sortSel.value=S.sort;
    sortSel.addEventListener('change',function(){S.sort=sortSel.value;draw();});

    var bar=slot('bar'),grid=slot('grid'),more=slot('more');
    bar.addEventListener('click',function(e){var b=e.target.closest('[data-x]');if(!b)return;var k=b.getAttribute('data-x').split(':');
      if(k[0]==='cat')S.cat='all';else if(k[0]==='q'){S.q='';qi.value='';}else if(k[0]==='all'){S.cat='all';S.access=[];S.type=[];S.q='';qi.value='';}else S[k[0]].splice(S[k[0]].indexOf(k[1]),1);draw();});
    grid.addEventListener('click',function(e){if(e.target.closest('[data-x=all]')){S.cat='all';S.access=[];S.type=[];S.q='';qi.value='';draw();}});
    more.addEventListener('click',function(e){if(e.target.closest('button')){S.limit+=PAGE;draw();}});

    function match(it){
      if(S.cat!=='all'&&it.category!==S.cat)return false;
      if(S.access.length&&S.access.indexOf(it.access)<0)return false;
      if(S.type.length&&!arr(it.type).some(function(t){return S.type.indexOf(t)>=0;}))return false;
      if(S.q){var hay=(it.title+' '+(it.subtitle||'')+' '+(it.summary||'')+' '+(D.catMap[it.category]||{}).name+' '+arr(it.type).map(function(t){return typeName(D,t);}).join(' ')).toLowerCase();
        if(!S.q.toLowerCase().split(/\s+/).every(function(w){return hay.indexOf(w)>=0;}))return false;}
      return true;
    }
    var sorts={
      featured:function(a,b){return (b.featured?1:0)-(a.featured?1:0)||(a.order||999)-(b.order||999)||a.title.localeCompare(b.title);},
      newest:function(a,b){return String(b.added||'').localeCompare(String(a.added||''))||(a.order||999)-(b.order||999);},
      title:function(a,b){return a.title.localeCompare(b.title);},
      short:function(a,b){return (a.pages||0)-(b.pages||0);},
      long:function(a,b){return (b.pages||0)-(a.pages||0);}
    };
    function draw(){
      rail.querySelectorAll('[data-cat]').forEach(function(b){b.setAttribute('aria-pressed',String(b.getAttribute('data-cat')===S.cat));});
      rail.querySelectorAll('input[type=checkbox]').forEach(function(c){c.checked=S[c.name].indexOf(c.value)>=0;});
      var res=D.avail.filter(match).sort(sorts[S.sort]||sorts.featured),shown=res.slice(0,S.limit);
      var c=D.catMap[S.cat];
      document.getElementById('browse-h').textContent=c?c.name:'All guides';
      var chips=[];
      if(c)chips.push('<button type="button" data-x="cat">'+esc(c.name)+'<span aria-hidden="true">×</span><span class="sr"> remove</span></button>');
      S.access.forEach(function(a){chips.push('<button type="button" data-x="access:'+a+'">'+(a==='free'?'Free':'Suggested donation')+'<span aria-hidden="true">×</span><span class="sr"> remove</span></button>');});
      S.type.forEach(function(t){chips.push('<button type="button" data-x="type:'+esc(t)+'">'+esc(typeName(D,t))+'<span aria-hidden="true">×</span><span class="sr"> remove</span></button>');});
      if(S.q)chips.push('<button type="button" data-x="q">“'+esc(S.q)+'”<span aria-hidden="true">×</span><span class="sr"> clear search</span></button>');
      if(chips.length>1)chips.push('<button type="button" data-x="all">Clear all</button>');
      bar.innerHTML='<div><p class="count" role="status" aria-live="polite">Showing <b class="num">'+shown.length+'</b> of <b class="num">'+res.length+'</b> '+(res.length===1?'guide':'guides')+'</p>'+(chips.length?'<div class="active">'+chips.join('')+'</div>':'')+'</div>';
      if(c&&!c.count){
        var L=D.coming.filter(function(it){return it.category===c.id;});
        grid.className='';grid.innerHTML='<div class="soonnote"><p class="eye">Coming to this shelf</p><h3>'+esc(c.name)+'</h3>'+(c.blurb?'<p>'+esc(c.blurb)+'</p>':'')+
          L.map(function(it){return '<p><b>'+esc(it.title)+'.</b> '+esc(it.summary||'')+' <span class="meta">('+esc(it.when||'Coming')+')</span></p>';}).join('')+'</div>';
      }else if(!res.length){
        grid.className='';grid.innerHTML='<div class="empty"><h3>No guides match yet</h3><p>Try a shorter search or fewer filters.</p><button type="button" class="clear" data-x="all">Clear all filters</button></div>';
      }else{grid.className='grid';grid.innerHTML=shown.map(function(it,i){return card(D,it,i);}).join('');}
      more.innerHTML=res.length>shown.length?'<span>You have seen '+shown.length+' of '+res.length+'</span><span class="prog" aria-hidden="true"><i style="width:'+Math.round(shown.length/res.length*100)+'%"></i></span><button type="button" class="btn ghost">Show more guides</button>':'';
      var q=new URLSearchParams();if(S.cat!=='all')q.set('cat',S.cat);if(S.access.length)q.set('access',S.access.join(','));if(S.type.length)q.set('type',S.type.join(','));if(S.q)q.set('q',S.q);if(S.sort!=='featured')q.set('sort',S.sort);
      try{history.replaceState(null,'',location.pathname+(q.toString()?'?'+q:''));}catch(e){}
    }
    draw();

    /* coming ledger */
    slot('soon').innerHTML=D.coming.length?D.coming.map(function(it,i){var cc=D.catMap[it.category];
      return '<li><span class="no">'+two(i)+'</span><span class="c">'+esc(cc?cc.name:'')+'</span><span class="t"><b>'+esc(it.title)+'</b><span>'+esc(it.summary||'')+'</span></span><span class="st">'+esc(it.when||'Coming')+'<i></i></span></li>';}).join(''):'';
    if(!D.coming.length)slot('soon').closest('section').hidden=true;
  }

  function featured(D,it){
    var c=D.catMap[it.category],pv=it.preview&&D.byId[it.preview];
    var specs=[['Format',it.format],['Pages',it.pages],['Paper',it.size],['Language',it.language]].filter(function(s){return s[1];});
    var look=(it.gallery||[]).slice(1,5);
    return '<div class="fx"><figure class="fx-stage" style="margin:0"><a class="fx-stack" href="'+esc(it.page)+'" style="display:block"><img src="'+esc(it.cover)+'" alt="'+esc(it.cover_alt||it.title)+'" width="1100" height="1424"></a>'+
      '<figcaption>Printed from the PDF. Every page is US Letter.</figcaption></figure>'+
      '<div class="fx-body"><p class="eye crumbs"><a href="?cat='+esc(it.category)+'#browse">'+esc(c.name)+'</a><span aria-hidden="true">/</span><span>'+esc(arr(it.type).map(function(t){return typeName(D,t);}).join(' and '))+'</span></p>'+
      '<h3>'+esc(it.title)+'</h3>'+(it.subtitle?'<p class="sub">'+esc(it.subtitle)+'</p>':'')+
      '<p class="sum">'+esc(it.summary)+'</p><span class="draft">Draft: subtitle line and summary are placeholder copy. Jimmy writes the final.</span>'+
      '<ul class="blist">'+(it.bullets||[]).map(function(b,i){return '<li'+(i>3?' class="mx"':'')+'>'+bullet(b)+'</li>';}).join('')+'</ul>'+
      ((it.bullets||[]).length>4?'<a class="tlink allin" href="'+esc(it.page)+'">See everything inside</a>':'')+
      '<dl class="specline">'+specs.map(function(s){return '<div><dt>'+s[0]+'</dt><dd>'+esc(s[1])+'</dd></div>';}).join('')+'</dl>'+
      accessBlock(it)+
      '<div class="acts"><a class="btn" href="'+esc(it.page)+'">Get the guide <span class="ar" aria-hidden="true">→</span></a>'+
      (pv?'<a class="tlink" href="'+esc(pv.file)+'">See a preview <span class="sr">(free, '+pv.pages+' page PDF)</span></a><span class="meta" style="font-size:14px;color:var(--mu)">Free, '+pv.pages+' pages</span>':'')+'</div></div></div>'+
      (look.length?'<div class="inside" aria-label="Look inside">'+look.map(function(g){return '<a href="'+esc(it.page)+'#p'+g.page+'"><div class="pg"><img src="'+esc(g.src)+'" alt="" loading="lazy" width="1100" height="1424"></div><p><b>Page '+g.page+'</b>'+esc(g.caption)+'</p></a>';}).join('')+'</div>':'');
  }
  function accessBlock(it){
    if(it.access==='free')return '<div class="access"><span class="lbl">Access</span><span class="amt">Free</span></div>';
    return '<div class="access"><span class="lbl">Suggested donation</span><span class="amt">'+(it.donation?esc(it.donation):'<span class="draft" style="font-size:13px">Amount: set by Jimmy</span>')+'</span>'+
      '<p class="why">We are not selling the gospel. A gift supports the ministry that makes these guides.</p><span class="draft">Draft: donation wording is placeholder. Jimmy writes the final.</span></div>';
  }

  /* ---------------- detail ---------------- */
  function detail(D,id){
    var it=D.byId[id];if(!it){slot('detail').innerHTML='<div class="empty"><h3>Guide not found</h3></div>';return;}
    var c=D.catMap[it.category],pv=it.preview&&D.byId[it.preview],G=it.gallery&&it.gallery.length?it.gallery:[{src:it.cover,page:1,caption:'Cover',alt:it.cover_alt}];
    document.title=it.title+' | Guides | Shekinah SDA Church';
    slot('crumbs').innerHTML='<a href="index.html">Guides</a><span aria-hidden="true">/</span><a href="index.html?cat='+esc(it.category)+'#browse">'+esc(c.name)+'</a><span aria-hidden="true">/</span><span style="color:var(--ink);margin:0" aria-current="page">'+esc(it.title)+'</span>';
    var checkout=it.checkout||'#checkout';
    slot('detail').innerHTML='<div class="dx">'+
      '<div class="gal"><ul class="thumbs" aria-label="Pages">'+G.map(function(g,i){return '<li><button type="button" data-i="'+i+'" aria-label="Show page '+g.page+': '+esc(g.caption)+'"><img src="'+esc(g.src)+'" alt="" width="1100" height="1424"></button></li>';}).join('')+'</ul>'+
      '<figure class="stage" style="margin:0"><img id="gal-img" src="'+esc(G[0].src)+'" alt="'+esc(G[0].alt||'')+'" width="1100" height="1424">'+
      '<div class="nav"><button type="button" id="gal-prev" aria-label="Previous page"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M15 6l-6 6 6 6"/></svg></button>'+
      '<p id="gal-cap" aria-live="polite"></p>'+
      '<button type="button" id="gal-next" aria-label="Next page"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M9 6l6 6-6 6"/></svg></button></div>'+
      '<p class="note">'+G.length+' of '+it.pages+' pages shown. Page images are from the review draft.</p></figure></div>'+
      '<aside class="buy" aria-label="Get this guide"><p class="eye"><a href="index.html?cat='+esc(it.category)+'#browse" style="text-decoration:none">'+esc(c.name)+'</a> · '+esc(arr(it.type).map(function(t){return typeName(D,t);}).join(' and '))+'</p>'+
      '<h1>'+esc(it.title)+'</h1>'+(it.subtitle?'<p class="sub">'+esc(it.subtitle)+'</p>':'')+'<p class="sum">'+esc(it.summary)+'</p>'+
      '<span class="draft">Draft: summary is placeholder copy.</span>'+
      '<dl class="specline">'+[['Format',it.format],['Pages',it.pages],['Paper',it.size],['Language',it.language]].filter(function(s){return s[1];}).map(function(s){return '<div><dt>'+s[0]+'</dt><dd>'+esc(s[1])+'</dd></div>';}).join('')+'</dl>'+
      '<div class="box">'+(it.access==='free'?'<span class="lbl">Access</span><div class="amt">Free</div>':
        '<span class="lbl">Suggested donation</span><div class="amt">'+(it.donation?esc(it.donation):'<span class="draft" style="font-size:13px">Amount: set by Jimmy</span>')+'</div><p>We are not selling the gospel. Your gift supports the ministry that makes these guides.</p><span class="draft">Draft: wording is placeholder. Jimmy writes the final.</span>')+
      '<div class="stack">'+(it.access==='free'&&it.file?'<a class="btn" href="'+esc(it.file)+'" download>Download the PDF</a>':'<a class="btn" href="'+esc(checkout)+'">Get the guide <span class="ar" aria-hidden="true">→</span></a>')+
      (pv?'<a class="btn ghost" href="'+esc(pv.file)+'">See the free preview <small>'+pv.pages+' pages, PDF</small></a>':'')+'</div>'+
      (it.checkout?'':'<span class="draft">Checkout is a placeholder. Jimmy decides: the church orders system (Zelle and Cash App) or the donation page. Treasurer to confirm receipting.</span>')+'</div>'+
      '<div class="help"><span class="ln" aria-hidden="true"></span><p><b style="color:var(--n)">Need prayer?</b> You do not need a guide to talk with us. <a class="tlink" href="/contact/">Contact Shekinah</a></p></div></aside></div>'+

      '<div class="dsec"><div><p class="eye">What’s inside</p><h2>Made for the hours when worry keeps you awake</h2><span class="draft">Draft: this heading is placeholder copy.</span>'+
      '<ul class="blist">'+(it.bullets||[]).map(function(b){return '<li>'+bullet(b)+'</li>';}).join('')+'</ul></div>'+
      '<div><p class="eye">Page by page</p><h2>'+plural(it.pages,'page','pages')+', one PDF</h2><ul class="pmap">'+(it.inside||[]).map(function(r){return '<li><span class="pg">'+(/to/.test(r.pages)?'Pages ':'Page ')+esc(r.pages)+'</span><span>'+esc(r.label)+'</span></li>';}).join('')+'</ul>'+
      (it.contents?'<ol class="nights" aria-label="The nights">'+it.contents.map(function(n,i){return '<li><span class="n">'+(i+1)+'</span><span><b>'+esc(n.title)+'</b><span>'+esc(n.ref)+', KJV</span></span></li>';}).join('')+'</ol>':'')+
      '</div></div>'+
      (it.specs?'<div class="dsec"><div><p class="eye">Details</p><h2>About this guide</h2>'+(it.about||[]).map(function(p){return '<p class="about">'+esc(p)+'</p>';}).join('')+(it.about?'<span class="draft">Draft: this description is placeholder copy. Jimmy writes the final.</span>':'')+'</div><div><dl class="specs">'+it.specs.map(function(s){return '<div><dt>'+esc(s[0])+'</dt><dd>'+esc(s[1])+'</dd></div>';}).join('')+'</dl>'+
      '<div class="care"><p>If you are thinking about hurting yourself, call or text 988 to reach the 988 Suicide and Crisis Lifeline. If someone is in danger, call 911.</p></div></div></div>':'');

    /* related: same category, plus items made from this one */
    var rel=D.avail.filter(function(x){return x.id!==it.id&&(x.category===it.category||x.parent===it.id);});
    if(rel.length){slot('related').innerHTML='<div class="head"><h2>More in '+esc(c.name)+'</h2><a class="tlink" href="index.html?cat='+esc(it.category)+'#browse">See all</a></div><div class="grid">'+rel.map(function(x,i){return card(D,x,i);}).join('')+'</div>';}

    /* gallery */
    var cur=0,img=document.getElementById('gal-img'),cap=document.getElementById('gal-cap'),thumbs=root.querySelectorAll('.thumbs button');
    function show(i,focus){cur=(i+G.length)%G.length;var g=G[cur];img.src=g.src;img.alt=g.alt||'';cap.innerHTML='<b>Page '+g.page+' of '+it.pages+'</b>'+esc(g.caption);
      thumbs.forEach(function(t,k){t.setAttribute('aria-current',String(k===cur));});if(focus)thumbs[cur].focus();}
    var h=(location.hash.match(/^#p(\d+)$/)||[])[1],start=0;if(h)G.forEach(function(g,i){if(String(g.page)===h)start=i;});
    show(start);
    document.getElementById('gal-prev').onclick=function(){show(cur-1);};
    document.getElementById('gal-next').onclick=function(){show(cur+1);};
    thumbs.forEach(function(t){t.addEventListener('click',function(){show(+t.getAttribute('data-i'));});
      t.addEventListener('keydown',function(e){if(e.key==='ArrowDown'||e.key==='ArrowRight'){e.preventDefault();show(cur+1,true);}if(e.key==='ArrowUp'||e.key==='ArrowLeft'){e.preventDefault();show(cur-1,true);}});});
  }

  function slot(n){return root.querySelector('[data-slot="'+n+'"]');}
})();
