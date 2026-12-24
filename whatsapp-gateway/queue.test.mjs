import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {createHash} from 'node:crypto';
const src=fs.readFileSync(new URL('./index.js',import.meta.url),'utf8');
const fn=src.slice(src.indexOf('function groupMessageId('),src.indexOf('async function connect('));
const state={job:{id:'job1',group_ids:['a@g.us','b@g.us'],ends_at:new Date(Date.now()+600000).toISOString(),image_url:'photo',group_delivery:{}},sent:[],completions:[],broken:true};
const ctx={state:'ONLINE',busy:false,manualDisconnect:false,token:'test',receipts:new Map(),sock:null};
const sock={async sendMessage(jid,payload,{messageId}){state.sent.push({jid,payload,messageId});if(jid==='b@g.us'&&state.broken)throw Error('Connection Closed');return {key:{id:messageId}}},end(){ctx.state='CONECTANDO'}};
ctx.sock=sock;
const sandbox={createHash,console,Date,Map,Set,Math,Promise,setTimeout,clearTimeout,sessions:new Map(),Buffer,sleep:async()=>{},withTimeout:p=>p,report:async()=>{},captionFor:()=> 'leilao',fetchMediaBuffer:async()=>Buffer.from('foto'),rpc:async(name,p)=>{
 if(name==='whatsapp_worker_pull')return structuredClone(state.job);
 if(name==='whatsapp_worker_group_progress'){const old=state.job.group_delivery[p.p_group_id];if(old?.state==='confirmed'||old?.state==='submitted'&&p.p_state==='sending')return old.state;state.job.group_delivery[p.p_group_id]={state:p.p_state,message_id:p.p_message_id};return p.p_state}
 if(name==='whatsapp_worker_complete'){state.completions.push(p);return true}
 throw Error(name)
}};
vm.createContext(sandbox);vm.runInContext(fn,sandbox);
await sandbox.processOne(ctx);
assert.equal(state.sent.length,2);
assert.equal(state.job.group_delivery['a@g.us'].state,'submitted');
assert.equal(state.completions.at(-1).p_success,false);
assert.equal(ctx.state,'CONECTANDO');
const previous=state.sent[1].messageId;
state.broken=false;ctx.state='ONLINE';await sandbox.processOne(ctx);
assert.equal(state.sent.length,3);assert.equal(state.sent[2].jid,'b@g.us');assert.equal(state.sent[2].messageId,previous);assert.equal(state.completions.at(-1).p_success,true);
sandbox.receiveReceipts(ctx,[{key:{id:previous,remoteJid:'b@g.us'},receipt:{receiptTimestamp:123}}]);await new Promise(r=>setImmediate(r));
assert.equal(state.job.group_delivery['b@g.us'].state,'confirmed');
await sandbox.processOne(ctx);assert.equal(state.sent.length,3);
state.job={...state.job,id:'job2',group_delivery:{},ends_at:new Date(Date.now()-1000).toISOString()};await sandbox.processOne(ctx);assert.equal(state.sent.length,3);assert.equal(state.completions.at(-1).p_success,false);
console.log('PASS: group retry, stable ID, no repeat successful target, receipt, expiry, no text fallback after send error');
