(()=>{
  const $=id=>document.getElementById(id),grid=$('catalogGrid'),counter=$('catalogCount'),search=$('catalogSearch'),sort=$('catalogSort'),more=$('catalogMore'),stats=$('catalogStats'),dialog=$('catalogDialog'),dialogBody=$('dialogBody');
  const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const money=n=>(Number(n)||0).toLocaleString('pt-BR',{style:'currency',currency:'BRL'});
  const remaining=t=>{const s=Math.max(0,Math.ceil((Date.parse(t)-Date.now())/1000));return [Math.floor(s/3600),Math.floor(s%3600/60),s%60].map(n=>String(n).padStart(2,'0')).join(':')};
  const localDate=t=>t?new Date(t).toLocaleString('pt-BR',{timeZone:'America/Sao_Paulo',day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'}):'';
  const safeImage=v=>{if(!v)return '';try{const u=new URL(v,location.origin);return u.protocol==='https:'?u.href:''}catch{return ''}};
  const photos=l=>[...new Set([l.image_url,...(Array.isArray(l.image_urls)?l.image_urls:[])].map(safeImage).filter(Boolean))];
  const lotUrl=id=>'/o/'+encodeURIComponent(String(id||'').replace(/-/g,''));
  function state(l,now=Date.now()){
    if(l.status==='sold')return 'sold';
    if(l.auctions?.status==='ended'||l.status==='unsold'||l.ends_at&&Date.parse(l.ends_at)<=now)return 'ended';
    if(l.status==='live'&&l.auctions?.status==='live'&&(!l.starts_at||Date.parse(l.starts_at)<=now)&&l.ends_at&&Date.parse(l.ends_at)>now)return 'live';
    if(l.status==='scheduled'||l.status==='live'&&l.starts_at&&Date.parse(l.starts_at)>now)return 'scheduled';
    return 'ended';
  }
  const labels={live:'Ao vivo',scheduled:'Agendado',sold:'Vendido',ended:'Encerrado'};
  const allowedFilters=['all','live','scheduled','sold','ended'];
  const initial=new URLSearchParams(location.search).get('status');
  let filter=allowedFilters.includes(initial)?initial:'all',pageSize=24,data=[],groups=[],loaded=false,busy=false,lastStates='',photoIndices=new Map();
  if(!window.supabase){grid.innerHTML='<div class="catalog-empty">Não foi possível conectar. Atualize a página.</div>';return}
  const url='https://dsgnyfnddyxilakjwavu.supabase.co',key='sb_publishable_4-pk8-WndWKwy_8plTVTAA_KXUNf-Lr';
  const db=window.supabase.createClient(url,key,{auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}});
  const limited=p=>Promise.race([p,new Promise((_,reject)=>setTimeout(()=>reject(new Error('Tempo limite')),8000))]);
  const setFilter=f=>{filter=f;pageSize=24;document.querySelectorAll('[data-filter]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.filter===filter)));if(loaded)render()};
  function openDialog(title,body){$('dialogTitle').textContent=title;dialogBody.innerHTML=body;if(!dialog.open)dialog.showModal()}
  $('closeDialog').onclick=()=>dialog.close();
  dialog.addEventListener('click',e=>{if(e.target===dialog)dialog.close()});
  function renderGroups(){
    const direct=$('groupDirect'),select=$('groupSelect');
    window.jpGroupInvite.makeLink(direct,groups.length===1?groups[0].invite_url:'');select.hidden=groups.length<2;
    select.onclick=()=>openDialog('Grupos de ofertas',groups.map(g=>`<a class="group-option" href="${esc(g.invite_url)}" target="_blank" rel="noopener noreferrer">${esc(g.company_name)} <span aria-hidden="true">↗</span></a>`).join(''));
  }
  function render(){
    const now=Date.now(),counts={live:0,scheduled:0,sold:0,ended:0};
    const withState=data.map(l=>({...l,viewState:state(l,now)}));
    withState.forEach(l=>counts[l.viewState]++);
    stats.textContent=`${data.length} produtos · ${counts.live} ao vivo · ${counts.sold} vendidos`;
    const query=search.value.trim().toLocaleLowerCase('pt-BR');
    const visible=withState.filter(l=>(filter==='all'||l.viewState===filter)&&(!query||[l.title,l.companyName,String(l.lot_number||'')].some(v=>String(v||'').toLocaleLowerCase('pt-BR').includes(query))));
    const rank={live:0,scheduled:1,sold:2,ended:3};
    const val=l=>Number(l.current_bid??l.starting_bid)||0;
    const recent=(a,b)=>Date.parse(b.created_at)-Date.parse(a.created_at);
    visible.sort((a,b)=>{
      if(sort.value==='priceAsc')return val(a)-val(b)||recent(a,b);
      if(sort.value==='priceDesc')return val(b)-val(a)||recent(a,b);
      if(sort.value==='ending')return rank[a.viewState]-rank[b.viewState]||(a.viewState==='live'?Date.parse(a.ends_at)-Date.parse(b.ends_at):recent(a,b));
      return rank[a.viewState]-rank[b.viewState]||recent(a,b);
    });
    counter.textContent=visible.length;lastStates=data.map(l=>state(l,now)).join(',');
    more.hidden=visible.length<=pageSize;
    if(!visible.length){grid.innerHTML='<div class="catalog-empty"><b>'+(query?'Nenhum produto encontrado.':filter==='live'?'Nenhum leilão ao vivo agora.':'Nenhum produto nesta categoria.')+'</b>'+(query?'Experimente outra busca.':filter==='live'?'Novos leilões aparecerão aqui quando começarem.':'')+'</div>';return}
    grid.innerHTML=visible.slice(0,pageSize).map(l=>{
      const imgs=photos(l),index=Math.min(photoIndices.get(l.id)||0,Math.max(0,imgs.length-1)),st=l.viewState,href=lotUrl(l.id);
      const status=st==='live'?'Encerra em <b class="catalog-time" data-end="'+esc(l.ends_at)+'">'+remaining(l.ends_at)+'</b>':st==='scheduled'?(l.starts_at?'Início: '+esc(localDate(l.starts_at)):'Aguardando início'):st==='sold'?'Valor do arremate':'Leilão finalizado';
      const action=st==='live'?'Ver leilão e dar lance':st==='scheduled'?'Ver leilão':st==='sold'?'Vendido · Ver resultado':'Ver resultado';
      return `<article class="catalog-card ${st}" data-id="${esc(l.id)}"><div class="catalog-photo"><a href="${href}" aria-label="${esc(l.title)}">${imgs.length?`<img src="${esc(imgs[index])}" alt="${esc(l.title)}" loading="lazy">`:'<span class="photo-placeholder">◇</span>'}</a><span class="catalog-tag ${st}">${st==='live'?'● ':''}${labels[st]}</span>${imgs.length>1?`<div class="catalog-photos"><button type="button" data-photo-step="-1" aria-label="Foto anterior">‹</button><span data-photo-count>${index+1}/${imgs.length}</span><button type="button" data-photo-step="1" aria-label="Próxima foto">›</button></div>`:''}</div><div class="catalog-content"><small>${esc(l.companyName||('Lote #'+l.lot_number))}</small><h2><a href="${href}">${esc(l.title||'Produto')}</a></h2><div class="catalog-price">${money(val(l))}</div><div class="catalog-meta">${status}</div><a class="catalog-action" href="${href}">${action}</a></div></article>`;
    }).join('');
  }
  grid.addEventListener('click',e=>{
    const btn=e.target.closest('[data-photo-step]');if(!btn)return;
    const card=btn.closest('[data-id]'),l=data.find(x=>x.id===card?.dataset.id);if(!l)return;
    const imgs=photos(l);if(imgs.length<2)return;
    const next=((photoIndices.get(l.id)||0)+Number(btn.dataset.photoStep)+imgs.length)%imgs.length;photoIndices.set(l.id,next);
    card.querySelector('img').src=imgs[next];card.querySelector('[data-photo-count]').textContent=(next+1)+'/'+imgs.length;
  });
  async function refreshGroups(){
    try{groups=await limited(window.jpGroupInvite.get(db));renderGroups()}catch(e){console.warn('Convites públicos indisponíveis')}
  }
  async function refresh(){
    if(busy||document.hidden)return;busy=true;
    try{
      // RLS plus an explicit public status filter prevents draft/private lots entering the catalog.
      const rows=[];
      for(let from=0;from<5000;from+=500){
        const {data:batch,error}=await limited(db.from('lots').select('id,company_id,lot_number,title,image_url,image_urls,starting_bid,current_bid,starts_at,ends_at,status,created_at,auctions!inner(status)').in('status',['scheduled','live','sold','unsold']).in('auctions.status',['scheduled','live','ended']).order('created_at',{ascending:false}).order('id').range(from,from+499));
        if(error)throw error;rows.push(...(batch||[]));if((batch||[]).length<500)break;
      }
      const names=new Map(groups.map(g=>[g.company_id,g.company_name]));
      const next=rows.map(l=>({...l,companyName:names.get(l.company_id)||''}));
      const changed=!loaded||JSON.stringify(next)!==JSON.stringify(data);data=next;loaded=true;if(changed)render();
    }catch(err){
      if(!loaded){counter.textContent='—';grid.innerHTML='<div class="catalog-empty"><b>Não foi possível carregar o catálogo.</b><button type="button" id="retryCatalog">Tentar novamente</button></div>';grid.querySelector('#retryCatalog').onclick=refresh}
    }finally{busy=false}
  }
  $('myOrders').onclick=async()=>{
    openDialog('Meus lances e arremates','<p>Carregando seus lances...</p>');
    try{
      const auth=window.supabase.createClient(url,key,{auth:{storageKey:'jp_quick_participant_session',persistSession:true,autoRefreshToken:false,detectSessionInUrl:false}});
      const {data:ud}=await auth.auth.getUser();
      if(!ud?.user){if(dialog.open&&$('dialogTitle').textContent==='Meus lances e arremates')dialogBody.innerHTML='<p>Para acompanhar seus lances, abra um leilão e entre com seu cadastro de participante. Depois, volte ao catálogo.</p>';return}
      const {data:p,error:pe}=await auth.from('participants').select('id').eq('auth_user_id',ud.user.id);if(pe)throw pe;
      const ids=(p||[]).map(x=>x.id);
      let latest=new Map();
      if(ids.length){const {data:b,error:be}=await auth.from('bids').select('lot_id,amount,created_at').in('participant_id',ids).order('created_at',{ascending:false}).limit(100);if(be)throw be;for(const x of b||[])if(!latest.has(x.lot_id))latest.set(x.lot_id,x);}
      let won=[];
      if(latest.size){const {data:l,error:le}=await auth.from('lots').select('id,title,status,winner_participant_id').in('id',[...latest.keys()]);if(le)throw le;won=l||[];}
      if(!dialog.open||$('dialogTitle').textContent!=='Meus lances e arremates')return;
      dialogBody.innerHTML=won.length?won.map(l=>`<a class="order-link" href="${lotUrl(l.id)}"><span>${esc(l.title)}<small>${ids.includes(l.winner_participant_id)?'Arrematado por você':'Ver leilão'}</small></span><strong>${money(latest.get(l.id).amount)}</strong></a>`).join(''):'<p>Você ainda não possui lances registrados.</p>';
    }catch(e){if(dialog.open&&$('dialogTitle').textContent==='Meus lances e arremates')dialogBody.innerHTML='<p>Não foi possível carregar seus lances. Tente novamente.</p>'}
  };
  document.querySelectorAll('[data-filter]').forEach(b=>b.onclick=()=>setFilter(b.dataset.filter));
  search.addEventListener('input',()=>{pageSize=24;if(loaded)render()});sort.addEventListener('change',()=>{pageSize=24;if(loaded)render()});more.onclick=()=>{pageSize+=24;render()};
  setFilter(filter);
  void (async()=>{await refreshGroups();await refresh()})();
  document.addEventListener('visibilitychange',()=>{if(!document.hidden)void refresh()});
  setInterval(()=>{if(!loaded)return;if(data.map(l=>state(l)).join(',')!==lastStates)render();else document.querySelectorAll('.catalog-time').forEach(e=>e.textContent=remaining(e.dataset.end))},1000);
  setInterval(refresh,15000);setInterval(()=>{void refreshGroups()},60000);
})();
