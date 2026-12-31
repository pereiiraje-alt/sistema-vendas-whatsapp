(()=>{
  if(typeof openLot!=='function'||typeof loadPublicLot!=='function')return;
  const baseOpenLot=openLot;
  const PAYMENT_LIMIT_MS=30*60*1000;
  let lastFinalization=null;
  let endWatcher=null;
  let paymentWatcher=null;
  let deadlineWatcher=null;
  let syncingReturn=false;
  const finalizationInflight=new Map();
  let authFailureAt=0;

  function styleOnce(){
    if(document.getElementById('winner-payment-style'))return;
    const s=document.createElement('style');
    s.id='winner-payment-style';
    s.textContent=`
      .winner-pay{margin-top:18px;padding:18px;border:1px solid #bbf7d0;border-radius:16px;background:#f0fdf4;text-align:left}
      .winner-pay h3{margin:0 0 6px;color:#065f46;font-size:20px}
      .winner-pay .pay-total{font-size:28px;font-weight:800;color:#047857;margin:8px 0 14px}
      .winner-pay .pay-label{display:block;font-weight:700;margin:10px 0 8px}
      .pay-methods{display:grid;grid-template-columns:repeat(2,1fr);gap:8px}
      .pay-method{border:1px solid #d1d5db;background:#fff;border-radius:12px;padding:14px 8px;font-weight:700;cursor:pointer;color:#111827}
      .pay-method:hover,.pay-method.active{border-color:#16a34a;background:#dcfce7;color:#166534}
      .pay-note{font-size:13px;color:#6b7280;margin:12px 0 0;line-height:1.4}
      .pay-status{margin-top:12px;padding:10px 12px;border-radius:10px;background:#fff;border:1px solid #d1fae5;font-size:14px}
      .pay-success{color:#166534;font-weight:700}
      .pay-checkout{display:block;text-align:center;margin-top:12px;padding:12px;border-radius:10px;background:#16a34a;color:#fff;text-decoration:none;font-weight:800}
      .payment-approved{padding:22px 16px;border-radius:14px;background:#dcfce7;text-align:center;border:1px solid #86efac}
      .payment-approved .check{font-size:52px;line-height:1;margin-bottom:8px}
      .payment-approved h2{margin:0;color:#166534;font-size:25px}
      .payment-approved p{margin:8px 0 0;color:#166534}
      .payment-deadline{margin:12px 0;padding:12px;border-radius:12px;background:#fff7ed;border:1px solid #fdba74;color:#9a3412;text-align:center;font-weight:800}
      .payment-deadline strong{display:block;font-size:26px;margin-top:4px}
      .payment-expired{padding:20px 14px;border-radius:14px;background:#fef2f2;border:1px solid #fecaca;color:#991b1b;text-align:center}
      .payment-expired h3{color:#991b1b;margin:0 0 8px}
      .pix-box{margin-top:12px;padding:14px;border:1px solid #86efac;border-radius:14px;background:#fff;text-align:center}
      .pix-box h4{margin:0 0 8px;color:#166534;font-size:17px}.pix-box p{margin:6px 0 12px;color:#4b5563;font-size:13px}
      .pix-qr{display:block;width:min(240px,80vw);height:auto;margin:0 auto 12px;border-radius:10px;background:#fff}
      .pix-code{width:100%;min-height:82px;box-sizing:border-box;border:1px solid #d1d5db;border-radius:10px;padding:10px;font-size:12px;resize:none;background:#f9fafb;color:#111827}
      .pix-copy{width:100%;margin-top:8px;border:0;border-radius:10px;padding:11px;background:#065f46;color:#fff;font-weight:800;cursor:pointer}
      .seller-contact{margin-top:12px;padding:14px;border:1px solid #86efac;border-radius:14px;background:#fff;text-align:left}
      .seller-contact strong{display:block;color:#065f46;font-size:16px;margin-bottom:5px}.seller-contact p{margin:0 0 10px;color:#4b5563;font-size:13px;line-height:1.45}
      .seller-whatsapp{display:block;text-align:center;padding:12px;border-radius:10px;background:#25d366;color:#fff;text-decoration:none;font-weight:800}
      @media(max-width:520px){.pay-methods{grid-template-columns:1fr}.winner-pay .pay-total{font-size:24px}}
    `;
    document.head.appendChild(s);
  }

  async function finalize(id){
    if(finalizationInflight.has(id))return finalizationInflight.get(id);
    if(Date.now()-authFailureAt<15000)return null;
    const task=(async()=>{
      const authClient=window.jpQuickBidClient||db;
      let session=await authClient.auth.getSession();
      let token=session?.data?.session?.access_token;
      if(!token)return null;
      const request=async accessToken=>fetch('/api/finalize-lot',{
        method:'POST',
        headers:{'Content-Type':'application/json',Authorization:`Bearer ${accessToken}`},
        body:JSON.stringify({lotId:id})
      });
      let response=await request(token);
      if(response.status===401&&typeof authClient.auth.refreshSession==='function'){
        const refreshed=await authClient.auth.refreshSession().catch(()=>null);
        token=refreshed?.data?.session?.access_token||'';
        if(token)response=await request(token);
      }
      const data=await response.json().catch(()=>({}));
      if(response.status===401){
        authFailureAt=Date.now();
        return null;
      }
      if(!response.ok)throw new Error(data.error||'Não foi possível finalizar o produto.');
      authFailureAt=0;
      return data;
    })().finally(()=>finalizationInflight.delete(id));
    finalizationInflight.set(id,task);
    return task;
  }

  function methodLabel(m){return m==='pix'?'PIX':m==='card'?'Cartão':''}
  function stopPaymentWatch(){if(paymentWatcher){clearInterval(paymentWatcher);paymentWatcher=null}}
  function stopDeadlineWatch(){if(deadlineWatcher){clearInterval(deadlineWatcher);deadlineWatcher=null}}
  function stopEndWatch(){if(endWatcher){clearInterval(endWatcher);endWatcher=null}}

  function watchEnd(id,ends){
    stopEndWatch();if(!ends)return;
    const endMs=new Date(ends).getTime();if(!Number.isFinite(endMs))return;
    endWatcher=setInterval(()=>{if(Date.now()>=endMs){stopEndWatch();enhancedOpenLot(id)}},500);
  }

  async function syncReturnedPayment(id){
    if(syncingReturn)return;
    const params=new URLSearchParams(location.search);
    const returned=params.get('payment');
    const providerPaymentId=params.get('payment_id')||params.get('collection_id');
    if(!returned||!providerPaymentId)return;
    syncingReturn=true;
    try{
      const authClient=window.jpQuickBidClient||db;const session=await authClient.auth.getSession();const token=session?.data?.session?.access_token;if(!token)return;
      await fetch('/api/payment-status',{method:'POST',headers:{'Content-Type':'application/json',Authorization:`Bearer ${token}`},body:JSON.stringify({lotId:id,providerPaymentId})});
    }catch(e){console.error('Sincronização do pagamento:',e)}finally{syncingReturn=false}
  }

  async function checkPaymentStatus(id){
    const authClient=window.jpQuickBidClient||db;const session=await authClient.auth.getSession();const token=session?.data?.session?.access_token;if(!token)return null;
    const response=await fetch('/api/payment-status',{method:'POST',headers:{'Content-Type':'application/json',Authorization:`Bearer ${token}`},body:JSON.stringify({lotId:id})});
    const data=await response.json().catch(()=>({}));
    if(!response.ok)throw new Error(data.error||'Não foi possível verificar o pagamento.');
    return data;
  }

  function watchPaymentApproval(id){
    stopPaymentWatch();let checking=false;
    const check=async()=>{
      if(checking)return;checking=true;
      try{
        const result=await checkPaymentStatus(id);const payment=result?.payment;
        if(payment?.status==='paid'||payment?.status==='cancelled'){
          stopPaymentWatch();stopDeadlineWatch();await enhancedOpenLot(id,true);
        }
      }catch(e){console.error('Verificação do pagamento:',e)}finally{checking=false}
    };
    check();paymentWatcher=setInterval(check,3000);
  }

  function remainingDeadline(deadline){
    const total=Math.max(0,Math.ceil((deadline-Date.now())/1000));
    const m=Math.floor(total/60),s=total%60;
    return `${String(m).padStart(2,'0')}:${String(s).padStart(2,'0')}`;
  }

  function watchDeadline(id,deadline){
    stopDeadlineWatch();
    const el=document.getElementById('paymentDeadlineClock');
    if(!el)return;
    const render=async()=>{
      const left=deadline-Date.now();el.textContent=remainingDeadline(deadline);
      if(left<=0){
        stopDeadlineWatch();
        try{await checkPaymentStatus(id)}catch(e){console.error(e)}
        await enhancedOpenLot(id,true);
      }
    };
    render();deadlineWatcher=setInterval(render,1000);
  }

  function pixHtml(qrCode,qrCodeBase64){
    if(!qrCode&&!qrCodeBase64)return '';
    return `<div class="pix-box"><h4>💠 PIX Copia e Cola</h4><p>Copie o código abaixo, abra o aplicativo do seu banco, escolha PIX → Copia e Cola e confirme os dados antes de pagar.</p>${qrCode?`<label class="pay-label" for="pixCopyCode">Código PIX</label><textarea class="pix-code" id="pixCopyCode" readonly>${esc(qrCode)}</textarea><button class="pix-copy" type="button" onclick="copyPixCode()">📋 Copiar PIX Copia e Cola</button>`:''}${qrCodeBase64?`<p>Ou escaneie o QR Code:</p><img class="pix-qr" src="data:image/png;base64,${qrCodeBase64}" alt="QR Code PIX">`:''}</div>`;
  }

  function sellerWhatsHtml(data,amount){
    const seller=data?.sellerContact;const sale=data?.saleInfo||{};
    if(!seller?.phone)return '';
    const message=[
      `Olá, ${seller.name||'vendedor'}!`,
      `Meu pagamento foi aprovado na JP Leilões.`,
      sale.auctionTitle?`Venda por ofertas: ${sale.auctionTitle}`:'',
      sale.lotNumber!=null?`Produto: #${sale.lotNumber}`:'',
      sale.lotTitle?`Produto: ${sale.lotTitle}`:'',
      `Valor pago: ${money(amount)}`,
      sale.vendaId?`Venda: ${sale.vendaId}`:'',
      `Gostaria de combinar os próximos passos para retirada/entrega.`
    ].filter(Boolean).join('\n');
    const href=`https://wa.me/${String(seller.phone).replace(/\D/g,'')}?text=${encodeURIComponent(message)}`;
    return `<div class="seller-contact"><strong>📱 Fale com o vendedor</strong><p>${esc(seller.companyName||'Empresa vendedora')} · ${esc(seller.name||'Responsável')}</p><a class="seller-whatsapp" href="${href}" target="_blank" rel="noopener">Chamar vendedor no WhatsApp</a></div>`;
  }

  window.copyPixCode=async function(){
    const el=document.getElementById('pixCopyCode');if(!el)return;
    try{await navigator.clipboard.writeText(el.value)}catch(_){el.focus();el.select();el.setSelectionRange(0,el.value.length);if(!document.execCommand('copy')){alert('Selecione e copie o código PIX exibido.');return}}
    const btn=document.querySelector('.pix-copy');if(btn){const old=btn.textContent;btn.textContent='Código PIX copiado ✓';setTimeout(()=>btn.textContent=old,1800)}
  };

  function renderWinnerPayment(box,id,data,lotEnds){
    const a=data.arremate||data.venda;const payment=data.payment;
    if(!a){box.insertAdjacentHTML('beforeend','<div class="pay-status">Não foi possível carregar os dados do arremate. Atualize a página.</div>');return}
    const amount=Number(a.total_amount||a.winning_bid||0);
    const paid=payment?.status==='paid';
    const expired=payment?.status==='cancelled'||data?.expired===true;
    const selected=['pix','card'].includes(payment?.method)?payment.method:'';
    const startMs=data.paymentDeadline?new Date(data.paymentDeadline).getTime()-PAYMENT_LIMIT_MS:(lotEnds?new Date(lotEnds).getTime():new Date(a.created_at).getTime());
    const deadline=startMs+PAYMENT_LIMIT_MS;
    const currentPix=selected==='pix'?pixHtml(data.qrCode||'',data.qrCodeBase64||''):'';
    box.insertAdjacentHTML('beforeend',`
      <div class="winner-pay" id="winnerPayment">
        ${paid?`<div class="payment-approved"><div class="check">✅</div><h2>Pagamento aprovado</h2><p>Recebemos a confirmação do Mercado Pago.</p><div class="pay-total">${money(amount)}</div></div>${sellerWhatsHtml(data,amount)}`:
        expired?`<div class="payment-expired"><h3>Prazo de pagamento encerrado</h3><p>O pagamento não foi confirmado em até 30 minutos após o encerramento do venda por ofertas. Este venda foi cancelado e a empresa poderá entrar em contato com o segundo maior oferta.</p></div>`:
        `<h3>🏆 Parabéns, você arrematou!</h3><div>Valor do produto:</div><div class="pay-total">${money(amount)}</div>
          <div class="payment-deadline">O prazo começou quando o venda por ofertas encerrou. Você tem 30 minutos para confirmar o pagamento.<strong id="paymentDeadlineClock">${remainingDeadline(deadline)}</strong></div>
          <span class="pay-label">Escolha a forma de pagamento</span>
          <div class="pay-methods"><button class="pay-method ${selected==='pix'?'active':''}" type="button" onclick="choosePaymentMethod('${id}','pix')">PIX</button><button class="pay-method ${selected==='card'?'active':''}" type="button" onclick="choosePaymentMethod('${id}','card')">Cartão</button></div>
          <div id="paymentChoiceStatus" class="pay-status">${selected?`Forma selecionada: <b>${methodLabel(selected)}</b>`:'Selecione PIX ou cartão para continuar.'}</div>
          <div id="paymentCheckoutWrap">${currentPix||(payment?.checkout_url&&selected!=='pix'?`<a class="pay-checkout" href="${esc(payment.checkout_url)}" target="_blank" rel="noopener">Continuar para pagamento</a>`:'')}</div>
          <p class="pay-note">Sair da página não reinicia o prazo. O contador continua a partir do horário em que o venda por ofertas terminou.</p>`}
      </div>`);
    if(!paid&&!expired){watchDeadline(id,deadline);watchPaymentApproval(id)}else{stopPaymentWatch();stopDeadlineWatch()}
  }

  async function enhancedOpenLot(id,skipReturnSync=false){
    let l;try{l=await loadPublicLot(id)}catch{return baseOpenLot(id)}
    const ended=!!(l.ends&&Date.now()>=new Date(l.ends));
    if(!ended){stopPaymentWatch();stopDeadlineWatch();await baseOpenLot(id);watchEnd(id,l.ends);return}
    stopEndWatch();if(!skipReturnSync)await syncReturnedPayment(id);
    try{lastFinalization=await finalize(id)}catch(e){console.error('Finalização do produto:',e);lastFinalization=null}
    await baseOpenLot(id);styleOnce();
    const box=document.querySelector('.bidbox');if(!box||!lastFinalization)return;
    if(!lastFinalization.sold){stopPaymentWatch();stopDeadlineWatch();box.insertAdjacentHTML('beforeend','<div class="pay-status">Venda por ofertas encerrado sem comprador.</div>');return}
    if(lastFinalization.isWinner===true){
      if(lastFinalization.payment?.status!=='paid'){
        try{
          const checked=await checkPaymentStatus(id);
          if(checked?.payment)lastFinalization.payment=checked.payment;
          if(checked?.paymentDeadline)lastFinalization.paymentDeadline=checked.paymentDeadline;
          lastFinalization.expired=checked?.expired===true;
          lastFinalization.qrCode=checked?.qrCode||'';
          lastFinalization.qrCodeBase64=checked?.qrCodeBase64||'';
          lastFinalization.ticketUrl=checked?.ticketUrl||'';
        }catch(e){console.error(e)}
      }
      if(lastFinalization.payment?.status==='paid'&&!lastFinalization.sellerContact){
        try{lastFinalization=await finalize(id)||lastFinalization}catch(e){console.error('Contato do vendedor:',e)}
      }
      renderWinnerPayment(box,id,lastFinalization,l.ends);
    }else{
      stopPaymentWatch();stopDeadlineWatch();box.insertAdjacentHTML('beforeend','<div class="pay-status">Venda por ofertas encerrado. A forma de pagamento aparece somente para o participante vencedor.</div>');
    }
  }

  window.choosePaymentMethod=async function(id,method){
    const status=document.getElementById('paymentChoiceStatus');
    try{
      if(!['pix','card'].includes(method))throw new Error('Escolha PIX ou cartão.');
      const checked=await checkPaymentStatus(id);
      if(checked?.payment?.status==='cancelled'||checked?.expired)throw new Error('O prazo de 30 minutos contado desde o encerramento do venda por ofertas terminou. Este venda foi cancelado.');
      if(status)status.textContent=method==='pix'?'Gerando QR Code PIX...':'Preparando pagamento no Mercado Pago...';
      const authClient=window.jpQuickBidClient||db;const session=await authClient.auth.getSession();const token=session?.data?.session?.access_token;
      if(!token)throw new Error('Não foi possível recuperar sua sessão de participante. Atualize a página e tente novamente.');
      const response=await fetch('/api/select-payment-method',{method:'POST',headers:{'Content-Type':'application/json',Authorization:`Bearer ${token}`},body:JSON.stringify({lotId:id,method})});
      const data=await response.json().catch(()=>({}));if(!response.ok)throw new Error(data.error||'Não foi possível salvar a forma de pagamento.');
      document.querySelectorAll('.pay-method').forEach(b=>b.classList.remove('active'));
      const labels={pix:'PIX',card:'Cartão'};const buttons=[...document.querySelectorAll('.pay-method')];const active=buttons.find(b=>b.textContent.trim()===labels[method]);if(active)active.classList.add('active');
      const wrap=document.getElementById('paymentCheckoutWrap');
      if(method==='pix'){
        if(status)status.innerHTML=data.onlineReady?'PIX gerado. <b>Escaneie com qualquer banco ou use o código copia e cola.</b>':'A empresa ainda precisa conectar o Mercado Pago.';
        if(wrap)wrap.innerHTML=data.onlineReady?pixHtml(data.qrCode||'',data.qrCodeBase64||''):'';
        if(data.onlineReady)watchPaymentApproval(id);
      }else{
        if(status)status.innerHTML=`Forma selecionada: <b>Cartão</b>. ${data.onlineReady?'Pagamento pronto. Clique abaixo para continuar.':'A empresa ainda precisa conectar o Mercado Pago.'}`;
        if(wrap)wrap.innerHTML=data.checkoutUrl?`<a class="pay-checkout" href="${esc(data.checkoutUrl)}" target="_blank" rel="noopener">Pagar com Cartão</a>`:'';
        if(data.checkoutUrl)watchPaymentApproval(id);
      }
    }catch(e){if(status)status.textContent=e.message;else alert(e.message)}
  };

  openLot=enhancedOpenLot;window.openLot=enhancedOpenLot;
  const publicParams=new URLSearchParams(location.search);
  const publicId=publicParams.get('lote')||publicParams.get('produto');
  if(publicId){
    const started=Date.now();
    const init=setInterval(()=>{
      if(!window.lanceCertoBootDone&&Date.now()-started<8000)return;
      clearInterval(init);
      const page=document.querySelector('[data-jp-public-lot]');
      // Live and scheduled public pages are refreshed by bid-history-live.js.
      // Restore the existing winner/payment panel for already closed public offers.
      if(!page||page.dataset.jpStatus==='ended')void enhancedOpenLot(publicId);
    },250);
  }
})();
