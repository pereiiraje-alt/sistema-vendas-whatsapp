import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {createHash} from 'node:crypto';
const src=fs.readFileSync(new URL('./index.js',import.meta.url),'utf8');
const fn=src.slice(src.indexOf('function groupMessageId('),src.indexOf('function scheduleReconnect('));
const state={job:{id:'job',group_ids:['a@g.us','b@g.us'],ends_at:new Date(Date.now()+600000).toISOString(),image_url:'photo',group_delivery:{}},sent:[],completions:[],broken:true,mediaBroken:true,prepared:[]};
const ctx={state:'ONLINE',busy:false,manualDisconnect:false,token:'fake',receipts:new Map(),messageCache:new Map(),sock:null};
const sock={async relayMessage(jid,content,{messageId}){state.sent.push({jid,content,messageId});if(jid==='a@g.us'&&state.broken)throw Error('Connection Closed');return messageId},end(){ctx.state='CONECTANDO'}};
ctx.sock=sock;
const sandbox={createHash,console,Date,Map,Set,Math,Promise,setTimeout,clearTimeout,Buffer,logger:{},sleep:async()=>{},withTimeout:p=>p,report:async()=>{},captionFor:()=> 'oferta',fetchMediaBuffer:async()=>Buffer.from('foto'),generateWAMessageContent:async payload=>{state.prepared.push(payload);if(payload.image&&state.mediaBroken)throw Error('upload timeout');return payload.image?{imageMessage:{caption:payload.caption}}:{extendedTextMessage:{text:payload.text}}},rpc:async(name,p)=>{
 if(name==='whatsapp_worker_pull')return structuredClone(state.job);
 if(name==='whatsapp_worker_group_progress'){const old=state.job.group_delivery[p.p_group_id];if(old?.state==='confirmed'||old?.state==='submitted'&&p.p_state==='sending')return old.state;state.job.group_delivery[p.p_group_id]={state:p.p_state,message_id:p.p_message_id};return p.p_state}
 if(name==='whatsapp_worker_complete'){state.completions.push(p);return true}
 throw Error(name)
}};
vm.createContext(sandbox);vm.runInContext(fn,sandbox);
await sandbox.processOne(ctx);
assert.equal(state.sent.length,1);
assert.equal(state.sent[0].jid,'a@g.us');
assert.deepEqual(state.sent[0].content,{extendedTextMessage:{text:'oferta'}});
assert.equal(state.completions.at(-1).p_success,false);
assert.equal(ctx.state,'CONECTANDO');
const original=state.sent[0].messageId;
state.broken=false;ctx.state='ONLINE';state.mediaBroken=false;
await sandbox.processOne(ctx);
assert.equal(state.sent.length,3);assert.equal(state.sent[1].jid,'b@g.us');assert.equal(state.sent[2].jid,'a@g.us');assert.equal(state.sent[2].messageId,original);assert.equal(state.completions.at(-1).p_success,true);
await sandbox.processOne(ctx);assert.equal(state.sent.length,3);
sandbox.receiveReceipts(ctx,[{key:{id:original,remoteJid:'a@g.us'},receipt:{receiptTimestamp:123}}]);await new Promise(r=>setImmediate(r));
assert.equal(state.job.group_delivery['a@g.us'].state,'confirmed');
state.job={...state.job,id:'expired',group_delivery:{},ends_at:new Date(Date.now()-1000).toISOString()};await sandbox.processOne(ctx);assert.equal(state.sent.length,3);
console.log('PASS: media fallback before relay, retry rotation, stable ID, dedup submitted groups, receipt, expiry');