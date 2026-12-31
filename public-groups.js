/* The public invite is independent of WhatsApp automation and contains no gateway credentials. */
(()=>{
  const normalize=value=>{
    const raw=String(value||'').trim();
    if(!raw)return '';
    try{
      const u=new URL(raw);
      if(u.origin!=='https://chat.whatsapp.com'||u.username||u.password||!/^\/[A-Za-z0-9_-]{10,128}\/?$/.test(u.pathname))return null;
      return 'https://chat.whatsapp.com'+u.pathname.replace(/\/$/,'');
    }catch{return null}
  };
  async function get(client,companyId){
    let q=client.from('company_public_offer_groups').select('company_id,company_name,invite_url');
    if(companyId)q=q.eq('company_id',companyId);
    const {data,error}=await q.not('invite_url','is',null).order('company_name');
    if(error)throw error;
    return (data||[]).map(x=>({...x,invite_url:normalize(x.invite_url)})).filter(x=>x.invite_url);
  }
  function makeLink(element,url){
    const safe=normalize(url);
    if(!safe){element.hidden=true;element.removeAttribute('href');return}
    element.href=safe;element.target='_blank';element.rel='noopener noreferrer';element.hidden=false;
  }
  window.jpGroupInvite={normalize,get,makeLink};
})();
