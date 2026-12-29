import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {createHash} from 'node:crypto';
import makeWASocket,{DisconnectReason,useMultiFileAuthState,fetchLatestWaWebVersion,Browsers,generateWAMessageContent} from '@whiskeysockets/baileys';
import QRCode from 'qrcode';
import pino from 'pino';

const PORT=Number(process.env.PORT||8080);
const SUPABASE_URL=process.env.SUPABASE_URL||'https://dsgnyfnddyxilakjwavu.supabase.co';
const SUPABASE_KEY=process.env.SUPABASE_KEY||'';
const GATEWAY_SECRET=process.env.GATEWAY_SECRET||'';
const logger=pino({level:'silent'});
const sessions=new Map();
const VERSION='central-15-safe-link';
const sleep=ms=>new Promise(r=>setTimeout(r,ms));

if(!SUPABASE_KEY) console.warn('SUPABASE_KEY não configurada');
if(!GATEWAY_SECRET) console.warn('GATEWAY_SECRET não configurado; auto-resume desativado');

async function getLiveWhatsAppVersion(){
  try{
    const response=await fetch('https://web.whatsapp.com/sw.js',{
      signal:AbortSignal.timeout(10000),
      headers:{
        'sec-fetch-site':'none',
        'user-agent':'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
      }
    });
    if(!response.ok)throw new Error('WhatsApp Web respondeu '+response.status);
    const body=await response.text();
    const match=body.match(/\\?"client_revision\\?":\s*(\d+)/);
    if(match?.[1])return [2,3000,Number(match[1])];
  }catch(e){
    console.warn('live wa version',e.message||e);
  }
  const {version}=await fetchLatestWaWebVersion({});
  return version;
}

async function rpc(name,body){
  const r=await fetch(SUPABASE_URL+'/rest/v1/rpc/'+name,{
    method:'POST',
    signal:AbortSignal.timeout(15000),
    headers:{apikey:SUPABASE_KEY,'Content-Type':'application/json'},
    body:JSON.stringify(body)
  });
  const text=await r.text();
  let data=null;
  try{data=text?JSON.parse(text):null}catch{data=text}
  if(!r.ok) throw new Error(data?.message||data?.error||String(data||r.status));
  return data;
}

function digits(v){return String(v||'').replace(/\D/g,'')}
function sessionDir(token){return path.join(os.tmpdir(),'jp-wa-'+Buffer.from(token).toString('hex').slice(0,32))}

async function validateToken(token){
  token=String(token||'').trim();
  if(!token) throw new Error('Token não informado');
  await rpc('whatsapp_worker_validate',{p_token:token});
  return token;
}

function readSessionFiles(dir){
  const out={};
  if(!fs.existsSync(dir)) return out;
  const walk=(base,rel='')=>{
    for(const name of fs.readdirSync(base)){
      const abs=path.join(base,name),next=rel?path.join(rel,name):name;
      const st=fs.statSync(abs);
      if(st.isDirectory()) walk(abs,next);
      else out[next.replaceAll('\\','/')]=fs.readFileSync(abs).toString('base64');
    }
  };
  walk(dir);
  return out;
}

function writeSessionFiles(dir,files){
  fs.mkdirSync(dir,{recursive:true});
  for(const [rel,b64] of Object.entries(files||{})){
    const safe=String(rel).replace(/\\/g,'/');
    if(safe.includes('..')) continue;
    const abs=path.join(dir,safe);
    fs.mkdirSync(path.dirname(abs),{recursive:true});
    fs.writeFileSync(abs,Buffer.from(String(b64),'base64'));
  }
}

async function restoreSession(token){
  const files=await rpc('whatsapp_gateway_session_load',{p_token:token});
  if(files&&typeof files==='object'&&Object.keys(files).length) writeSessionFiles(sessionDir(token),files);
}

async function persistSessionNow(ctx){
  if(ctx.manualDisconnect||sessions.get(ctx.token)!==ctx)return;
  const files=readSessionFiles(sessionDir(ctx.token));
  await rpc('whatsapp_gateway_session_save',{p_token:ctx.token,p_files:files});
}

async function persistSession(ctx){
  if(ctx.manualDisconnect||sessions.get(ctx.token)!==ctx)return;
  if(ctx.persistPromise){
    ctx.persistAgain=true;
    return ctx.persistPromise;
  }
  ctx.persistPromise=(async()=>{
    do{
      ctx.persistAgain=false;
      await persistSessionNow(ctx);
    }while(ctx.persistAgain);
  })().finally(()=>{ctx.persistPromise=null});
  return ctx.persistPromise;
}

function schedulePersist(ctx){
  if(ctx.manualDisconnect||sessions.get(ctx.token)!==ctx)return;
  clearTimeout(ctx.persistTimer);
  ctx.persistTimer=setTimeout(()=>persistSession(ctx).catch(e=>console.error('persist',e.message)),2500);
}

async function resolveDirectJid(sock,raw){
  const p=digits(raw);
  if(!p) throw new Error('Telefone do destinatário não informado');
  const candidates=[p];
  if(p.startsWith('55')){
    const local=p.slice(2);
    if(local.length===11&&local[2]==='9') candidates.push('55'+local.slice(0,2)+local.slice(3));
    if(local.length===10) candidates.push('55'+local.slice(0,2)+'9'+local.slice(2));
  }
  const unique=[...new Set(candidates)];
  const checks=await sock.onWhatsApp(...unique);
  const found=(checks||[]).find(x=>x?.exists&&x?.jid);
  if(!found) throw new Error('Número não encontrado no WhatsApp');
  return found.jid;
}

function captionFor(job){
  const money=v=>Number(v||0).toLocaleString('pt-BR',{style:'currency',currency:'BRL'});
  const date=v=>v?new Date(v).toLocaleString('pt-BR',{timeZone:'America/Sao_Paulo',day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false}):'a definir';
  const fallback=`🚨 *BORA PARA MAIS UM LEILÃO!* 🚨\n\n🔨 *{produto}*\n\n📦 Produto #{numero}\n💰 Avaliação: {avaliacao}\n🔥 Lance inicial: {lance_inicial}\n➕ Acréscimo mínimo: {incremento}\n\n🕐 Começa: {inicio}\n⏳ Termina: {fim}\n\n👉 *Clique no link abaixo e faça sua oferta:*\n\n{link}\n\n🚨 *Não fique de fora. Bora para mais um leilão!* 🔨`;
  const values={
    empresa:job.company_name||'JP Leilões',
    produto:job.title||'JP Leilões',
    numero:job.product_number||'-',
    avaliacao:money(job.valuation),
    lance_inicial:money(job.starting_bid),
    incremento:money(job.min_increment),
    inicio:date(job.starts_at),
    fim:date(job.ends_at),
    link:job.share_url||''
  };
  return String(job.product_message_template||fallback)
    .replace(/\{([a-z0-9_]+)\}/gi,(full,key)=>Object.prototype.hasOwnProperty.call(values,key)?String(values[key]??''):full)
    .replace(/\n{3,}/g,'\n\n')
    .trim();
}

async function report(ctx){
  try{
    await rpc('whatsapp_worker_status',{
      p_token:ctx.token,
      p_status:ctx.state,
      p_phone:ctx.phone||null,
      p_groups:ctx.groups||[],
      p_error:ctx.lastError||null,
      p_worker_version:VERSION
    });
  }catch(e){console.error('status',e.message)}
}

async function refreshGroups(ctx){
  if(!ctx.sock||ctx.state!=='ONLINE') return;
  const sock=ctx.sock;
  const all=await withTimeout(sock.groupFetchAllParticipating(),20000,'Carregar grupos');
  if(ctx.sock!==sock||ctx.state!=='ONLINE')return;
  for(const g of Object.values(all||{})){if(g.id&&Array.isArray(g.participants))ctx.groupMetadataCache.set(g.id,{data:g,at:Date.now()})}
  ctx.groups=Object.values(all||{}).map(g=>({id:g.id,name:g.subject||g.id})).sort((a,b)=>a.name.localeCompare(b.name,'pt-BR'));
  await report(ctx);
}

function withTimeout(promise,ms,label){
  let timer;
  return Promise.race([
    Promise.resolve(promise),
    new Promise((_,reject)=>{timer=setTimeout(()=>reject(new Error((label||'Operação')+' excedeu '+Math.ceil(ms/1000)+'s')),ms)})
  ]).finally(()=>clearTimeout(timer));
}

async function fetchMediaBuffer(url){
  const response=await fetch(url,{cache:'no-store',signal:AbortSignal.timeout(10000)});
  if(!response.ok)throw new Error('Não foi possível baixar a foto do produto');
  const arrayBuffer=await response.arrayBuffer();
  return Buffer.from(arrayBuffer);
}

function groupMessageId(jobId,jid){
  // Stable across retries and restarts. Use the same ID even if delivery is ambiguous.
  return '3EB0'+createHash('sha256').update(jobId+'|'+jid).digest('hex').slice(0,18).toUpperCase();
}

function isConnectionError(e){
  const code=e?.output?.statusCode;
  return [408,428,440,503,515].includes(code)||/connection closed|connection lost|socket closed|not connected|reconectando|timed out|timeout|excedeu/i.test(String(e?.message||e));
}

function assertOnline(ctx,sock){
  if(ctx.state!=='ONLINE'||ctx.sock!==sock||ctx.manualDisconnect)throw new Error('WhatsApp reconectando; aguarde');
}

async function groupProgress(ctx,jobId,jid,messageId,state){
  let error;
  for(let attempt=0;attempt<3;attempt++){
    try{
      return await rpc('whatsapp_worker_group_progress',{p_token:ctx.token,p_job_id:jobId,p_group_id:jid,p_message_id:messageId,p_state:state});
    }catch(e){error=e;if(attempt<2)await sleep(500*(attempt+1))}
  }
  throw error;
}

function rememberReceipt(ctx,jobId,jid,messageId){
  ctx.receipts.set(messageId,{jobId,jid});
  // Bound memory while keeping recent messages available for delivery receipts.
  if(ctx.receipts.size>1000)ctx.receipts.delete(ctx.receipts.keys().next().value);
}

function receiveReceipts(ctx,updates){
  for(const item of updates||[]){
    const id=item.key?.id;
    const info=ctx.receipts.get(id);
    if(!info||item.key?.remoteJid!==info.jid)continue;
    if(!item.receipt?.receiptTimestamp&&!item.receipt?.readTimestamp&&!item.receipt?.playedTimestamp)continue;
    groupProgress(ctx,info.jobId,info.jid,id,'confirmed').then(()=>ctx.receipts.delete(id))
      .catch(e=>console.warn('receipt-progress',e.message||e));
  }
}

// Prepare media separately: uploading an image does not send anything to a group.
// If media preparation times out, switch to text BEFORE relaying a message.
async function prepareGroupContent(ctx,sock,job,caption){
  if(job.image_url){
    try{
      const image=await withTimeout(fetchMediaBuffer(job.image_url),12000,'Baixar foto');
      assertOnline(ctx,sock);
      const content=await withTimeout(generateWAMessageContent({image,caption},{
        upload:sock.waUploadToServer,mediaUploadTimeoutMs:10000,logger
      }),15000,'Preparar foto no WhatsApp');
      assertOnline(ctx,sock);
      return {content,format:'image'};
    }catch(e){
      console.warn('group-media-preparation-failed',String(e?.message||e));
      assertOnline(ctx,sock);
    }
  }
  // No external URL preview look-up in the sending path.
  return {content:await generateWAMessageContent({text:caption,linkPreview:null},{logger}),format:'text'};
}

function rememberMessage(ctx,jid,messageId,content){
  ctx.messageCache.set(jid+'|'+messageId,{content,at:Date.now()});
  if(ctx.messageCache.size>200)ctx.messageCache.delete(ctx.messageCache.keys().next().value);
}

async function processOne(ctx){
  if(ctx.busy||ctx.state!=='ONLINE'||!ctx.sock||ctx.manualDisconnect)return;
  ctx.busy=true;
  const sock=ctx.sock;
  let job;
  try{
    job=await rpc('whatsapp_worker_pull',{p_token:ctx.token});
    if(!job)return;
    try{
      assertOnline(ctx,sock);
      const directMessage=String(job.direct_message||'').trim();
      if(directMessage){
        const jid=await resolveDirectJid(sock,job.direct_phone);
        assertOnline(ctx,sock);
        await withTimeout(sock.sendMessage(jid,{text:directMessage}),30000,'Envio direto');
      }else{
        const targetIds=[...new Set(Array.isArray(job.group_ids)?job.group_ids:[])];
        if(!targetIds.length)throw new Error('Nenhum grupo selecionado');
        const remaining=targetIds.filter(jid=>!['submitted','confirmed'].includes(job.group_delivery?.[jid]?.state));
        // A slow group must not indefinitely block other groups. On retry,
        // groups which were not yet attempted have priority.
        remaining.sort((a,b)=>Number(job.group_delivery?.[a]?.state==='sending')-Number(job.group_delivery?.[b]?.state==='sending'));
        if(remaining.length){
          const caption=captionFor(job);
          const prepared=await prepareGroupContent(ctx,sock,job,caption);
          const errors=[];
          for(const jid of remaining){
            assertOnline(ctx,sock);
            if(job.ends_at&&Date.parse(job.ends_at)<=Date.now())throw new Error('Leilão encerrado; envio cancelado');
            const previous=job.group_delivery?.[jid];
            const messageId=previous?.message_id||groupMessageId(job.id,jid);
            const current=await groupProgress(ctx,job.id,jid,messageId,'sending');
            if(['submitted','confirmed'].includes(current))continue;
            if(current!=='sending')throw new Error('Fila não está mais disponível para envio');
            try{
              assertOnline(ctx,sock);
              rememberReceipt(ctx,job.id,jid,messageId);
              rememberMessage(ctx,jid,messageId,prepared.content);
              // The message ID is reused after ambiguous failures; never create
              // a second message as a fallback after relay has already started.
              const sentId=await withTimeout(sock.relayMessage(jid,prepared.content,{
                messageId,useCachedGroupMetadata:true
              }),35000,'Envio '+prepared.format+' para grupo');
              if(sentId!==messageId)throw new Error('WhatsApp não retornou a identificação esperada');
              const recorded=await groupProgress(ctx,job.id,jid,messageId,'submitted');
              if(!['submitted','confirmed'].includes(recorded))throw new Error('Envio não pôde ser registrado');
              await sleep(700);
            }catch(e){
              errors.push(String(e?.message||e));
              console.warn('group-relay-failed',String(e?.message||e));
              if(isConnectionError(e))throw e;
            }
          }
          if(errors.length)throw new Error(errors.join('; ').slice(0,900));
        }
      }
      await rpc('whatsapp_worker_complete',{p_token:ctx.token,p_job_id:job.id,p_success:true,p_error:null});
      ctx.lastError='';
      await report(ctx);
    }catch(e){
      ctx.lastError='Envio: '+(e.message||e);
      await rpc('whatsapp_worker_complete',{p_token:ctx.token,p_job_id:job.id,p_success:false,p_error:e.message||String(e)}).catch(err=>console.warn('complete',err.message));
      await report(ctx);
      if(ctx.sock===sock&&ctx.state==='ONLINE'&&isConnectionError(e)){
        try{sock.end(new Error('Reconectando após falha de envio'))}catch(err){console.warn('socket-end',err.message)}
      }
    }
  }catch(e){
    ctx.lastError='Fila: '+e.message;
    await report(ctx);
  }finally{ctx.busy=false}
}

function scheduleReconnect(ctx,delay){
  if(ctx.manualDisconnect||ctx.reconnectTimer||sessions.get(ctx.token)!==ctx)return;
  ctx.reconnectTimer=setTimeout(async()=>{
    ctx.reconnectTimer=null;
    if(ctx.manualDisconnect||sessions.get(ctx.token)!==ctx)return;
    try{await connect(ctx.token,true)}
    catch(e){console.warn('reconnect',e.message);scheduleReconnect(ctx,Math.min(60000,Math.max(2500,delay*2)))}
  },delay);
}

async function connect(rawToken,automatic=false){
  const token=await validateToken(rawToken);
  let ctx=sessions.get(token);
  if(ctx?.state==='ONLINE'||ctx?.connecting) return ctx;
  if(ctx&&automatic&&ctx.manualDisconnect)return ctx;
  if(!ctx){
    ctx={token,state:'OFFLINE',phone:'',groups:[],lastError:'',qr:'',pairingCode:'',connecting:false,busy:false,sock:null,poll:null,persistTimer:null,persistPromise:null,persistAgain:false,manualDisconnect:false,reconnectTimer:null,retries:0,restored:false,receipts:new Map(),groupMetadataCache:new Map(),messageCache:new Map(),credsPromise:Promise.resolve(),pairingPromise:null,pairingPhone:null};
    sessions.set(token,ctx);
  }
  clearTimeout(ctx.reconnectTimer);ctx.reconnectTimer=null;
  ctx.manualDisconnect=false;
  ctx.connecting=true;ctx.state='CONECTANDO';ctx.lastError='';await report(ctx);
  try{
    // Restore from database only once per running session. Do not overwrite fresh local keys on reconnect.
    if(!ctx.restored){await restoreSession(token);ctx.restored=true}
    const {state:authState,saveCreds}=await useMultiFileAuthState(sessionDir(token));
    const version=await getLiveWhatsAppVersion();
    const sock=makeWASocket({
      version,
      auth:authState,
      logger,
      printQRInTerminal:false,
      browser:Browsers.windows('Chrome'),
      markOnlineOnConnect:false,
      syncFullHistory:false,
      defaultQueryTimeoutMs:20000,
      cachedGroupMetadata:async jid=>{
        const entry=ctx.groupMetadataCache.get(jid);
        return entry&&Date.now()-entry.at<300000?entry.data:undefined;
      },
      getMessage:async key=>ctx.messageCache.get(key.remoteJid+'|'+key.id)?.content
    });
    if(ctx.manualDisconnect||sessions.get(token)!==ctx){sock.end(new Error('Sessão encerrada'));return ctx}
    ctx.sock=sock;
    sock.ev.on('creds.update',()=>{
      if(ctx.sock!==sock||ctx.manualDisconnect)return;
      ctx.credsPromise=ctx.credsPromise.catch(()=>{}).then(async()=>{
        if(ctx.sock!==sock||ctx.manualDisconnect||sessions.get(token)!==ctx)return;
        await saveCreds();
        schedulePersist(ctx);
      }).catch(e=>{
        console.warn('credentials-save',String(e?.message||e));
      });
    });
    sock.ev.on('message-receipt.update',updates=>receiveReceipts(ctx,updates));
    sock.ev.on('groups.update',updates=>{for(const g of updates||[])ctx.groupMetadataCache.delete(g.id)});
    sock.ev.on('group-participants.update',update=>ctx.groupMetadataCache.delete(update.id));
    sock.ev.on('connection.update',u=>{
      void (async()=>{
      if(ctx.sock!==sock||sessions.get(token)!==ctx)return;
      if(u.qr){
        const qr=await QRCode.toDataURL(u.qr,{margin:1,width:320});
        if(ctx.sock!==sock||ctx.manualDisconnect)return;
        ctx.qr=qr;
        ctx.state='AGUARDANDO_QR';ctx.lastError='';
        await report(ctx);
      }
      if(u.connection==='open'){
        if(ctx.manualDisconnect)return;
        ctx.qr='';ctx.pairingCode='';ctx.state='ONLINE';ctx.connecting=false;ctx.retries=0;
        clearTimeout(ctx.reconnectTimer);ctx.reconnectTimer=null;
        ctx.phone=String(sock.user?.id||'').split(':')[0].split('@')[0]||'';
        ctx.lastError='';
        if(ctx.poll)clearInterval(ctx.poll);
        ctx.poll=setInterval(()=>processOne(ctx),3000);
        await report(ctx);
        persistSession(ctx).catch(e=>console.warn('persist-open',e.message));
        refreshGroups(ctx).catch(e=>console.warn('refresh-groups',e.message));
      }
      if(u.connection==='close'){
        const code=u.lastDisconnect?.error?.output?.statusCode;
        const loggedOut=code===DisconnectReason.loggedOut;
        const restartRequired=code===DisconnectReason.restartRequired;
        const replaced=code===DisconnectReason.connectionReplaced;
        const manualDisconnect=ctx.manualDisconnect===true;
        ctx.sock=null;ctx.connecting=false;ctx.qr='';ctx.pairingCode='';ctx.groupMetadataCache.clear();
        ctx.state=loggedOut||manualDisconnect||replaced?'OFFLINE':'CONECTANDO';
        if(ctx.poll){clearInterval(ctx.poll);ctx.poll=null}
        if(manualDisconnect){
          // The disconnect endpoint owns cleanup. Avoid racing local file deletion
          // against an in-flight credential write or calling deactivation twice.
          return;
        }
        if(loggedOut){
          clearTimeout(ctx.persistTimer);ctx.persistTimer=null;
          ctx.manualDisconnect=true;
          await withTimeout(ctx.credsPromise.catch(()=>{}),2000,'Finalizar credenciais').catch(()=>{});
          if(ctx.persistPromise)await withTimeout(ctx.persistPromise,2000,'Finalizar sessão').catch(()=>{});
          fs.rmSync(sessionDir(token),{recursive:true,force:true});
          ctx.restored=false;
          ctx.phone='';ctx.groups=[];ctx.lastError='Sessão encerrada pelo WhatsApp.';
          await rpc('whatsapp_gateway_session_deactivate',{p_token:token}).catch(()=>{});
        }else{
          ctx.lastError=replaced?'Sessão substituída por outra conexão.':restartRequired?'':'Reconectando após queda do WhatsApp ('+(code||'sem código')+').';
          await persistSession(ctx).catch(e=>console.warn('persist-close',e.message));
        }
        if(!manualDisconnect)await report(ctx);
        if(!loggedOut&&!manualDisconnect&&!replaced){
          const delay=restartRequired?800:Math.min(60000,2500*2**Math.min(ctx.retries++,5));
          scheduleReconnect(ctx,delay);
        }
      }
      })().catch(e=>{
        console.warn('connection-event',String(e?.message||e));
        if(ctx.manualDisconnect||sessions.get(token)!==ctx)return;
        ctx.lastError='Falha ao atualizar conexão';
        report(ctx).catch(()=>{});
        if(ctx.sock===sock){try{sock.end(new Error('Falha ao atualizar conexão'))}catch{}}
        else scheduleReconnect(ctx,3000);
      });
    });
    return ctx;
  }catch(e){
    ctx.state='ERRO';ctx.lastError=e.message||String(e);ctx.connecting=false;await report(ctx);throw e;
  }
}

async function waitPairingReady(ctx,timeoutMs=12000){
  if(ctx.qr)return;
  const started=Date.now();
  while(Date.now()-started<timeoutMs){
    if(ctx.qr)return;
    if(ctx.state==='ONLINE')throw new Error('O WhatsApp já está conectado. Atualize a página.');
    if(ctx.state==='OFFLINE'||ctx.state==='ERRO'){
      throw new Error(ctx.lastError||'A conexão foi encerrada antes de gerar o código.');
    }
    await new Promise(r=>setTimeout(r,180));
  }
  throw new Error('O WhatsApp demorou para preparar o vínculo. Tente gerar o código novamente.');
}

async function pairing(token,phone){
  let n=digits(phone);
  if(!n)throw new Error('Informe o número com DDD');
  if(n.length===10||n.length===11)n='55'+n;
  if(n.length<12||n.length>15)throw new Error('Número inválido. Informe DDD + número.');
  const ctx=await connect(token);
  if(ctx.state==='ONLINE')throw new Error('O WhatsApp já está conectado. Atualize a página.');
  if(ctx.pairingPromise){
    if(ctx.pairingPhone!==n)throw new Error('Já existe outro vínculo em preparação. Aguarde.');
    return ctx.pairingPromise;
  }
  ctx.pairingPhone=n;
  ctx.pairingPromise=(async()=>{
    await waitPairingReady(ctx);
    const sock=ctx.sock;
    if(!sock||ctx.manualDisconnect)throw new Error('Conector indisponível');
    const code=await withTimeout(sock.requestPairingCode(n),15000,'Gerar código');
    if(ctx.sock!==sock||ctx.manualDisconnect)throw new Error('Conexão reiniciada. Gere o código novamente.');
    ctx.pairingCode=code;
    ctx.state='AGUARDANDO_CODIGO';
    ctx.lastError='';
    await report(ctx);
    return code;
  })().finally(()=>{ctx.pairingPromise=null;ctx.pairingPhone=null});
  return ctx.pairingPromise;
}

async function disconnect(rawToken){
  const token=await validateToken(rawToken);
  const ctx=sessions.get(token);
  if(ctx){
    ctx.manualDisconnect=true;
    clearTimeout(ctx.reconnectTimer);ctx.reconnectTimer=null;
    ctx.state='OFFLINE';
    ctx.connecting=false;
    ctx.qr='';ctx.pairingCode='';ctx.phone='';ctx.groups=[];ctx.lastError='';
    if(ctx.poll){clearInterval(ctx.poll);ctx.poll=null}
    if(ctx.persistTimer){clearTimeout(ctx.persistTimer);ctx.persistTimer=null}
    const sock=ctx.sock;
    if(sock){
      try{await withTimeout(sock.logout(),5000,'Desconectar WhatsApp')}
      catch(e){console.warn('logout',String(e?.message||e))}
      try{sock.end(new Error('Desconectado pelo usuário'))}catch{}
    }
    // Allow credential writes already in flight to settle before removing files.
    await withTimeout(ctx.credsPromise.catch(()=>{}),2000,'Finalizar credenciais').catch(()=>{});
    if(ctx.persistPromise)await withTimeout(ctx.persistPromise,2000,'Finalizar sessão').catch(()=>{});
    if(sessions.get(token)===ctx)sessions.delete(token);
  }
  try{fs.rmSync(sessionDir(token),{recursive:true,force:true})}
  catch(e){console.warn('session-cleanup',String(e?.message||e))}
  await withTimeout(rpc('whatsapp_gateway_session_deactivate',{p_token:token}),8000,'Limpar sessão do WhatsApp').catch(()=>{});
  return true;
}

function publicState(ctx){
  return {status:ctx?.state||'OFFLINE',phone:ctx?.phone||'',groups:ctx?.groups||[],qr:ctx?.qr||'',pairingCode:ctx?.pairingCode||'',error:ctx?.lastError||''};
}

async function readJson(req){
  let b=''; for await(const c of req)b+=c;
  return b?JSON.parse(b):{};
}

function cors(req,res){
  const origin=String(req.headers.origin||'');
  const allowed=[
    'https://jpleiloes.com.br',
    'https://www.jpleiloes.com.br',
    'https://sistema-vendas-whatsapp.vercel.app',
    'https://sistema-vendas-whatsapp-pereiiraje-5610.vercel.app',
    'https://sistema-vendas-whatsapp-git-main-pereiiraje-5610.vercel.app',
    'http://localhost:3000',
    'http://127.0.0.1:5500'
  ];
  if(allowed.includes(origin)) res.setHeader('Access-Control-Allow-Origin',origin);
  res.setHeader('Vary','Origin');
  res.setHeader('Access-Control-Allow-Headers','Content-Type');
  res.setHeader('Access-Control-Allow-Methods','GET,POST,OPTIONS');
}

const server=http.createServer(async(req,res)=>{
  cors(req,res);
  if(req.method==='OPTIONS'){res.writeHead(204);res.end();return}
  res.setHeader('Content-Type','application/json; charset=utf-8');
  if(req.method==='GET'&&(req.url==='/health'||req.url==='/health-central-2')){res.setHeader('Cache-Control','no-store');res.end(JSON.stringify({ok:true,service:'jp-leiloes-whatsapp-gateway',version:VERSION,sessions:sessions.size}));return}
  try{
    const data=await readJson(req);
    if(req.method==='POST'&&req.url==='/connect'){
      const ctx=await connect(data.token);res.end(JSON.stringify({ok:true,...publicState(ctx)}));return;
    }
    if(req.method==='POST'&&req.url==='/pairing-code'){
      const code=await pairing(data.token,data.phone);res.end(JSON.stringify({ok:true,code}));return;
    }
    if(req.method==='POST'&&req.url==='/status'){
      const token=await validateToken(data.token);
      const ctx=sessions.get(token);res.end(JSON.stringify({ok:true,...publicState(ctx)}));return;
    }
    if(req.method==='POST'&&req.url==='/disconnect'){
      await disconnect(data.token);res.end(JSON.stringify({ok:true}));return;
    }
    res.writeHead(404);res.end(JSON.stringify({error:'Não encontrado'}));
  }catch(e){
    res.writeHead(400);res.end(JSON.stringify({error:e.message||String(e)}));
  }
});

async function resumeAll(){
  if(!GATEWAY_SECRET) return;
  try{
    const tokens=await rpc('whatsapp_gateway_resume_tokens',{p_gateway_secret:GATEWAY_SECRET});
    for(const token of Array.isArray(tokens)?tokens:[]){
      connect(token).catch(e=>console.error('resume',e.message));
      await new Promise(r=>setTimeout(r,800));
    }
  }catch(e){console.error('resumeAll',e.message)}
}

server.listen(PORT,'0.0.0.0',async()=>{
  console.log('JP Leilões WhatsApp Gateway na porta '+PORT);
  await resumeAll();
});
