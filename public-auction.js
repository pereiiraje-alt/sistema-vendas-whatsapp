/* Public auction presentation — JP Leilões. No changes to private seller screens. */
(()=>{
  const clock=v=>v?endTime(v):'';
  const lotUrl=id=>'/o/'+encodeURIComponent(String(id||'').replace(/-/g,''));
  const safeImage=value=>{if(!value)return '';try{const u=new URL(value,location.origin);return u.protocol==='https:'?u.href:''}catch{return ''}};
  const timeLabel=seconds=>{const n=Math.max(0,Number(seconds)||0);return n>=60&&n%60===0?n/60+' min':n+' s'};
  const isLiveLot=(l,now=Date.now())=>l.status==='live'&&(!l.starts_at||Date.parse(l.starts_at)<=now)&&!!l.ends_at&&Date.parse(l.ends_at)>now;
  const auctionStatus=(l,now=Date.now())=>l.status==='cancelled'||l.status==='canceled'?'cancelled':l.status==='scheduled'&&l.starts&&Date.parse(l.starts)>now?'scheduled':l.status==='live'&&l.ends&&Date.parse(l.ends)>now?'live':'ended';
  const auctionLabels={live:'Ao vivo',scheduled:'Agendado',ended:'Encerrado',cancelled:'Cancelado'};
  const elapsedStatus=l=>auctionStatus(l);
  const extensionText=()=>{
    const windowSeconds=Number(currentAuction?.extension_window_seconds),extensionSeconds=Number(currentAuction?.extension_seconds);
    return windowSeconds>0&&extensionSeconds>0?'Lance nos últimos '+timeLabel(windowSeconds)+': o tempo passa para '+timeLabel(extensionSeconds)+'.':'A maior oferta válida no encerramento vence.';
  };
  function gallery(l){
    const images=(l.images||[]).map(safeImage).filter(Boolean);
    if(!images.length)return '<div class="jp-gallery jp-gallery-empty"><span aria-hidden="true">◇</span><p>Produto sem foto</p></div>';
    return `<div class="jp-gallery" data-image-index="0">
      <div class="jp-gallery-stage"><button class="jp-gallery-image" type="button" data-jp-zoom aria-label="Ampliar foto do produto"><img src="${esc(images[0])}" alt="${esc(l.name)}" fetchpriority="high"></button>
      ${images.length>1?'<button type="button" class="jp-gallery-arrow jp-gallery-prev" data-jp-prev aria-label="Foto anterior">‹</button><button type="button" class="jp-gallery-arrow jp-gallery-next" data-jp-next aria-label="Próxima foto">›</button>':''}
      <button type="button" class="jp-gallery-zoom" data-jp-zoom aria-label="Ampliar foto">＋</button><span class="jp-gallery-count" data-jp-photo-count>1 / ${images.length}</span></div>
      ${images.length>1?`<div class="jp-gallery-thumbs" aria-label="Fotos do produto">${images.map((url,i)=>`<button type="button" class="jp-gallery-thumb${i===0?' selected':''}" data-jp-photo="${i}" aria-label="Ver foto ${i+1}" aria-pressed="${i===0}"><img src="${esc(url)}" alt="" loading="lazy"></button>`).join('')}</div>`:''}
      </div>`;
  }
  function makeDialog(title,body,cls=''){
    let d=document.getElementById('jpAuctionDialog');
    if(!d){d=document.createElement('dialog');d.id='jpAuctionDialog';d.addEventListener('click',e=>{if(e.target===d)d.close()});document.body.appendChild(d)}
    d.className='jp-auction-dialog '+cls;d.setAttribute('aria-labelledby','jpAuctionDialogTitle');
    d.innerHTML=`<div class="jp-dialog-head"><h2 id="jpAuctionDialogTitle">${esc(title)}</h2><button type="button" class="jp-icon-btn" data-close-dialog aria-label="Fechar">×</button></div><div class="jp-dialog-body">${body}</div>`;
    d.querySelector('[data-close-dialog]').onclick=()=>d.close();
    if(!d.open)d.showModal();
    return d;
  }
  function setupGallery(root,l){
    const container=root.querySelector('.jp-gallery[data-image-index]');
    if(!container)return;
    const images=(l.images||[]).map(safeImage).filter(Boolean);
    const main=container.querySelector('.jp-gallery-image img');
    const count=container.querySelector('[data-jp-photo-count]');
    let index=0;
    const set=i=>{
      index=(i+images.length)%images.length;container.dataset.imageIndex=String(index);
      main.src=images[index];count.textContent=(index+1)+' / '+images.length;
      container.querySelectorAll('[data-jp-photo]').forEach((b,n)=>{b.classList.toggle('selected',n===index);b.setAttribute('aria-pressed',String(n===index))});
    };
    container.querySelector('[data-jp-prev]')?.addEventListener('click',()=>set(index-1));
    container.querySelector('[data-jp-next]')?.addEventListener('click',()=>set(index+1));
    container.querySelectorAll('[data-jp-photo]').forEach(b=>b.addEventListener('click',()=>set(Number(b.dataset.jpPhoto))));
    container.querySelectorAll('[data-jp-zoom]').forEach(b=>b.addEventListener('click',()=>makeDialog('Foto do produto',`<img class="jp-zoom-photo" src="${esc(images[index])}" alt="${esc(l.name)}">`,'jp-photo-dialog')));
  }
  function historyRows(bids){
    const list=(bids||[]).slice(0,30);
    const row=(b,i)=>`<div class="jp-history-row${i===0?' is-leading':''}"><span class="jp-history-avatar" aria-hidden="true">${i===0?'★':esc(String(b.user||'P').trim().slice(0,1).toUpperCase())}</span><span class="jp-history-name"><b>${esc(b.user||'Participante')}</b><small>${i===0?'Maior lance':''}</small></span><time>${b.time?new Date(b.time).toLocaleTimeString('pt-BR',{timeZone:'America/Sao_Paulo',hour:'2-digit',minute:'2-digit',second:'2-digit'}):''}</time><strong>${money(b.value)}</strong></div>`;
    if(!list.length)return '<div class="jp-history-empty"><span aria-hidden="true">◇</span><b>Ainda não há lances</b><p>Seja o primeiro a participar.</p></div>';
    return list.slice(0,3).map(row).join('')+(list.length>3?`<details class="jp-more-history"><summary>Ver todos os lances recentes (${list.length})</summary>${list.slice(3).map((b,i)=>row(b,i+3)).join('')}</details>`:'');
  }
  function summary(l,status){
    if(status==='live')return `<div class="jp-bid-summary-metrics"><div><span data-jp-price-label>${l.bids.length?'Lance atual':'Lance inicial'}</span><strong class="bigprice" data-jp-current>${money(l.current)}</strong></div><div class="jp-countdown"><span>◷ Encerra em</span><strong class="bigtime timer" data-jp-auction-end data-end="${esc(l.ends)}">${remaining(l.ends)}</strong></div></div><p class="jp-bid-note">${esc(extensionText())}</p><div class="jp-current-leader" data-jp-leader ${l.bids.length?'':'hidden'}>Maior ofertante: <b>${esc(l.bids[0]?.user||'')}</b></div>`;
    if(status==='scheduled')return `<div class="jp-bid-summary-metrics"><div><span>Lance inicial</span><strong class="bigprice">${money(l.start)}</strong></div><div class="jp-countdown"><span>Começa em</span><strong class="bigtime timer" data-end="${esc(l.starts)}">${remaining(l.starts)}</strong></div></div><p class="jp-bid-note">Início: ${esc(clock(l.starts))}</p>`;
    return `<div class="ended"><small>RESULTADO DO LEILÃO</small><h3>${status==='cancelled'?'Leilão cancelado':'Leilão encerrado'}</h3><div class="bigprice">${money(l.current)}</div><p>${status==='cancelled'?'Esta oferta não aceita mais lances.':l.winnerId?'Produto arrematado.':'Acompanhe o resultado do leilão.'}</p></div>`;
  }
  function bidDock(l){
    const amount=Number(l.current)+Number(l.step);
    const joined=participant&&participant.companyId===l.companyId;
    return `<section class="jp-live-dock" aria-label="Dar lance"><div class="jp-dock-meta"><div><small>Próximo lance</small><strong data-jp-next>${money(amount)}</strong></div><span>+ ${money(l.step)} por lance</span></div>
      <div class="public-slide-bid" data-lot-id="${esc(l.id)}" data-ready="0" data-amount="${amount}" data-slide-label="${esc('Arraste para ofertar '+money(amount))}" aria-label="Arraste para confirmar a oferta"><div class="slide-fill"></div><div class="slide-circle" role="presentation">›</div><span class="slide-label">Arraste para ofertar ${money(amount)}</span><span class="slide-gavel" aria-hidden="true">✓</span></div>
      <div class="jp-dock-account">${joined?'✓ Você está participando como '+esc(participant.name):'Primeiro acesso? Identifique-se ao arrastar.'}</div></section>`;
  }
  function ruleBody(){
    return `<ul class="jp-rule-list"><li>O lance é registrado somente após a confirmação e a identificação do participante.</li><li>${esc(extensionText())}</li><li>O vencedor recebe as opções de pagamento no encerramento.</li><li>Você pode acompanhar os lances e o cronômetro nesta página.</li></ul>`;
  }
  let relatedTimer=null;
  async function loadOthers(root,l){
    const target=root.querySelector('[data-jp-other-list]');
    if(!target||root.dataset.othersLoading==='1')return;
    root.dataset.othersLoading='1';
    try{
      const {data:auctions,error}=await timeout(db.rpc('public_live_auctions'),7000,'buscar leilões ao vivo');
      if(error)throw error;
      if(!root.isConnected)return;
      const now=Date.now();
      // The RPC allows a short grace period for auction end; lot status and expiry are definitive.
      const active=(auctions||[]).filter(a=>a.status==='live');
      if(!active.length){target.innerHTML='<p class="jp-others-empty">Nenhum outro leilão ao vivo agora.</p>';return}
      const map=new Map(active.map(a=>[String(a.id),a]));
      const {data:rows,error:lotError}=await timeout(db.from('lots').select('id,auction_id,company_id,lot_number,title,image_url,current_bid,starting_bid,starts_at,ends_at,status').in('auction_id',active.map(a=>a.id)).eq('status','live').neq('id',l.id).gt('ends_at',new Date(now).toISOString()).order('ends_at',{ascending:true}).limit(60),7000,'buscar outros produtos');
      if(lotError)throw lotError;
      if(!root.isConnected)return;
      const live=(rows||[]).filter(x=>isLiveLot(x)&&map.has(String(x.auction_id))).sort((a,b)=>Number(b.company_id===l.companyId)-Number(a.company_id===l.companyId)||Date.parse(a.ends_at)-Date.parse(b.ends_at)).slice(0,6);
      target.innerHTML=live.length?live.map(x=>{
        const image=safeImage(x.image_url);const a=map.get(String(x.auction_id));
        return `<a class="jp-other-card" href="${lotUrl(x.id)}"><div class="jp-other-photo">${image?`<img src="${esc(image)}" alt="${esc(x.title)}" loading="lazy">`:'<span aria-hidden="true">◇</span>'}<span class="jp-other-live">● Ao vivo</span></div><div class="jp-other-body"><small>${esc(a?.company_name||'JP Leilões')}</small><h3>${esc(x.title||'Produto')}</h3><strong>${money(x.current_bid??x.starting_bid)}</strong><span class="jp-other-time timer" data-end="${esc(x.ends_at)}">${remaining(x.ends_at)}</span><span class="jp-other-action">Ver leilão <span aria-hidden="true">→</span></span></div></a>`;
      }).join(''):'<p class="jp-others-empty">Nenhum outro leilão ao vivo agora.</p>';
    }catch(e){if(root.isConnected)target.innerHTML='<p class="jp-others-empty">Não foi possível carregar os outros leilões. <a href="/explorar.html">Abrir catálogo</a>.</p>'}finally{root.dataset.othersLoading='0'}
  }
  async function showMyBids(l){
    const d=makeDialog('Meus lances','<p class="jp-others-empty">Carregando sua participação...</p>');
    const zone=d.querySelector('.jp-dialog-body');
    const authClient=window.jpQuickBidClient||db;
    const stillOpen=()=>d.open&&d.querySelector('.jp-dialog-body')===zone;
    try{
      const {data:authData}=await timeout(authClient.auth.getUser(),5000,'verificar participante');
      const user=authData?.user;
      if(!user){if(!stillOpen())return;zone.innerHTML='<p>Entre com seu cadastro de participante para acompanhar seus lances.</p><button type="button" class="jp-solid-button" data-jp-enter>Entrar para ver meus lances</button>';zone.querySelector('[data-jp-enter]').onclick=()=>{d.close();pendingBid=l.id;registerModal.showModal()};return}
      const {data:people,error:pe}=await timeout(authClient.from('participants').select('id').eq('auth_user_id',user.id),7000,'carregar participação');
      if(pe)throw pe;
      const ids=(people||[]).map(p=>p.id);
      if(!ids.length){if(stillOpen())zone.innerHTML='<p>Você ainda não tem lances registrados.</p>';return}
      const {data:bids,error:be}=await timeout(authClient.from('bids').select('lot_id,amount,created_at').in('participant_id',ids).order('created_at',{ascending:false}).limit(100),7000,'consultar seus lances');
      if(be)throw be;
      const latest=new Map();for(const b of bids||[])if(!latest.has(b.lot_id))latest.set(b.lot_id,b);
      if(!latest.size){if(stillOpen())zone.innerHTML='<p>Você ainda não deu nenhum lance.</p>';return}
      const {data:lots,error:le}=await timeout(authClient.from('lots').select('id,title,image_url,status,ends_at,winner_participant_id').in('id',[...latest.keys()]),7000,'carregar seus produtos');
      if(le)throw le;
      if(!stillOpen())return;
      const idSet=new Set(ids);
      zone.innerHTML=(lots||[]).map(p=>`<a class="jp-my-bid" href="${lotUrl(p.id)}"><div><b>${esc(p.title)}</b><small>${idSet.has(p.winner_participant_id)?'Arrematado por você':isLiveLot(p)?'Ao vivo':'Ver resultado'}</small></div><strong>${money(latest.get(p.id)?.amount)}</strong><span aria-hidden="true">›</span></a>`).join('')||'<p>Não há produtos disponíveis para consultar.</p>';
    }catch(e){if(stillOpen())zone.innerHTML='<p>Não foi possível carregar seus lances. Tente novamente.</p>'}
  }
  window.jpPublicHistoryRows=historyRows;
  window.jpPublicAuctionStatus=auctionStatus;
  window.jpRenderPublicAuction=function(l){
    const status=elapsedStatus(l),name=esc(l.name),seller=esc(currentSeller?.name||'Vendedor JP Leilões');
    const location=[currentSeller?.city,currentSeller?.state].filter(Boolean).join(' · ');
    app.innerHTML=`<div class="jp-public-v3${status==='live'?' has-live':''}" data-jp-public-lot="${esc(l.id)}" data-jp-status="${status}">
      <div class="jp-auction-topbar"><a class="jp-top-logo" href="/apresentacao.html" aria-label="JP Leilões - Início"><img src="/jp-leiloes-logo.svg?v=20260930-5" alt="JP Leilões"></a><nav class="jp-top-actions" aria-label="Navegação"><a class="jp-top-catalog" href="/explorar.html">Catálogo <span aria-hidden="true">→</span></a><a class="jp-group-link" data-jp-group hidden>Grupo de ofertas <span aria-hidden="true">↗</span></a></nav></div>
      <div class="jp-auction-heading"><div class="jp-auction-heading-main"><span class="jp-auction-label">Leilão</span><span class="jp-auction-state ${status}"><span aria-hidden="true">●</span> ${auctionLabels[status]}</span></div><button type="button" class="jp-text-btn" data-jp-rules>Regras <span aria-hidden="true">↗</span></button></div>
      <div class="jp-auction-grid">
        <div class="jp-auction-left">
          <section class="jp-auction-media">${gallery(l)}</section>
          <section class="jp-auction-intro"><div class="jp-intro-pre"><span>LOTE #${esc(l.number)}</span><button type="button" class="jp-text-btn" data-jp-details>Detalhes <span aria-hidden="true">›</span></button></div><h1>${name}</h1><p>Valor de avaliação <b>${money(l.valuation)}</b></p></section>
          <section class="jp-auction-actions"><div class="jp-seller-brief"><span class="jp-seller-avatar" aria-hidden="true">JP</span><div><b>${seller}</b><small>${esc(location||'Publicado em JP Leilões')}</small></div></div><div class="jp-public-share"><button type="button" class="jp-outline-button" data-jp-share>Compartilhar oferta</button><button type="button" class="jp-outline-button" data-jp-copy>Copiar link</button></div></section>
        </div>
        <div class="jp-auction-right">
          <section class="bidbox jp-bid-summary">${summary(l,status)}${status==='live'?bidDock(l):''}</section>
          <section class="bidhistory jp-bid-history"><div class="jp-section-title"><h2>Últimos lances</h2><span class="jp-history-indicator">● Em tempo real</span></div><div data-jp-history-rows>${historyRows(l.bids)}</div></section>
          <button type="button" class="jp-account-button" data-jp-account><span aria-hidden="true">▤</span> Meus lances e arremates <span aria-hidden="true">›</span></button>
        </div>
      </div>
      <section class="jp-other-section" id="outros-leiloes"><div class="jp-section-title"><h2>Outros leilões ao vivo</h2><a class="jp-text-link" href="/explorar.html?status=live">Ver todos →</a></div><div class="jp-other-grid" data-jp-other-list><p class="jp-others-empty">Buscando outros leilões...</p></div></section>
      <footer class="jp-auction-footer"><img src="/jp-leiloes-logo.svg?v=20260930-5" alt="JP Leilões"><a href="/termos.html">Termos</a><a href="/privacidade.html">Privacidade</a></footer>
    </div>`;
    const root=app.querySelector('.jp-public-v3');
    setupGallery(root,l);
    if(window.jpGroupInvite){
      void timeout(window.jpGroupInvite.get(db,l.companyId),7000,'carregar convite do grupo').then(groups=>{
        if(root.isConnected&&groups.length)window.jpGroupInvite.makeLink(root.querySelector('[data-jp-group]'),groups[0].invite_url);
      }).catch(()=>{});
    }
    root.querySelector('[data-jp-rules]').onclick=()=>makeDialog('Regras do leilão',ruleBody());
    root.querySelector('[data-jp-details]').onclick=()=>makeDialog('Detalhes do produto',`<h3>${name}</h3>${l.desc?`<p class="jp-detail-description">${esc(l.desc)}</p>`:'<p>Não há descrição adicional cadastrada.</p>'}<dl class="jp-detail-list"><div><dt>Valor de avaliação</dt><dd>${money(l.valuation)}</dd></div><div><dt>Lance inicial</dt><dd>${money(l.start)}</dd></div><div><dt>Incremento</dt><dd>${money(l.step)}</dd></div><div><dt>Vendedor</dt><dd>${seller}</dd></div></dl>`);
    root.querySelector('[data-jp-share]').onclick=()=>shareWhats(l.id);
    root.querySelector('[data-jp-copy]').onclick=()=>copyOfferLink(l.id);
    root.querySelector('[data-jp-account]').onclick=()=>void showMyBids(l);
    clearInterval(relatedTimer);void loadOthers(root,l);
    relatedTimer=setInterval(()=>{if(!root.isConnected){clearInterval(relatedTimer);return}if(!document.hidden)void loadOthers(root,l)},20000);
    document.dispatchEvent(new CustomEvent('jp-public-auction-rendered',{detail:{id:l.id}}));
  };
})();

