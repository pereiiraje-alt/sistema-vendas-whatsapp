(()=>{
  const lotId=new URLSearchParams(location.search).get('lote');
  if(!lotId||typeof db==='undefined')return;
  const safe=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const brl=v=>(Number(v)||0).toLocaleString('pt-BR',{style:'currency',currency:'BRL'});
  const clock=v=>new Date(v).toLocaleTimeString('pt-BR',{timeZone:'America/Sao_Paulo',hour:'2-digit',minute:'2-digit'});
  let busy=false,lastRows='',lastPanel=null,lastReopenAt=0;
  async function refreshBidHistory(){
    if(busy||document.hidden)return;
    const panel=document.querySelector('.bidhistory');
    if(!panel)return;
    const root=panel.closest('[data-jp-public-lot]');
    if(root&&root.dataset.jpPublicLot!==lotId)return;
    busy=true;
    try{
      const [history,lotResult]=await Promise.all([
        timeout(db.rpc('public_bid_history',{p_lot_id:lotId}),7000,'atualizar lances'),
        timeout(db.from('lots').select('status,starts_at,ends_at,current_bid,min_increment').eq('id',lotId).maybeSingle(),7000,'atualizar oferta')
      ]);
      if(!panel.isConnected)return;
      const bids=history.error?null:history.data;
      const lot=lotResult.error?null:lotResult.data;
      if(root&&lot&&typeof window.jpPublicAuctionStatus==='function'){
        const nextStatus=window.jpPublicAuctionStatus({status:lot.status,starts:lot.starts_at,ends:lot.ends_at});
        if(nextStatus!==root.dataset.jpStatus&&Date.now()-lastReopenAt>5000){
          lastReopenAt=Date.now();await openLot(lotId);return;
        }
      }
      if(bids){
        const signature=JSON.stringify(bids.map(b=>[b.bid_id,b.participant_name,b.amount,b.created_at]));
        if(lastPanel!==panel||signature!==lastRows){
          lastPanel=panel;lastRows=signature;
          if(root&&typeof window.jpPublicHistoryRows==='function'){
            const rows=panel.querySelector('[data-jp-history-rows]');
            if(rows){const opened=rows.querySelector('details')?.open;rows.innerHTML=window.jpPublicHistoryRows(bids.map(b=>({user:b.participant_name,value:+b.amount,time:new Date(b.created_at).getTime()})));if(opened&&rows.querySelector('details'))rows.querySelector('details').open=true;}
          }else{
            const rows=bids.map((b,i)=>`<div class="row"><span><b>${i===0?'★ ':''}${safe(b.participant_name||'Participante')}</b><br><small>${clock(b.created_at)}</small></span><b>${brl(b.amount)}</b></div>`).join('');
            panel.innerHTML=`<h3>Últimos lances</h3>${rows||'<p class="muted">Nenhum lance ainda — seja o primeiro!</p>'}`;
          }
        }
        if(root){
          const label=root.querySelector('[data-jp-price-label]');if(label)label.textContent=bids.length?'Lance atual':'Lance inicial';
          const leader=root.querySelector('[data-jp-leader]');if(leader){leader.hidden=!bids.length;if(bids.length)leader.querySelector('b').textContent=bids[0].participant_name||'Participante'}
        }
      }
      if(lot){
        const big=document.querySelector('.bidbox .bigprice');
        if(big&&(!root||root.dataset.jpStatus==='live'))big.textContent=brl(lot.current_bid);
        if(root?.dataset.jpStatus==='live'){
          const end=root.querySelector('[data-jp-auction-end]');
          if(end&&lot.ends_at){end.dataset.end=lot.ends_at;end.textContent=remaining(lot.ends_at)}
          const next=Number(lot.current_bid)+Number(lot.min_increment);
          const nextEl=root.querySelector('[data-jp-next]');if(nextEl)nextEl.textContent=brl(next);
          const slider=root.querySelector('.public-slide-bid');
          if(slider&&!slider.classList.contains('dragging')&&!slider.classList.contains('confirmed')){
            slider.dataset.amount=String(next);
            slider.dataset.slideLabel='Arraste para ofertar '+brl(next);
            const label=slider.querySelector('.slide-label');if(label)label.textContent=slider.dataset.slideLabel;
          }
        }
      }
    }catch(err){console.warn('Atualização dos lances:',err?.message||err)}
    finally{busy=false}
  }
  document.addEventListener('jp-public-auction-rendered',()=>void refreshBidHistory());
  document.addEventListener('visibilitychange',()=>{if(!document.hidden)void refreshBidHistory()});
  void refreshBidHistory();
  setInterval(refreshBidHistory,4000);
})();

