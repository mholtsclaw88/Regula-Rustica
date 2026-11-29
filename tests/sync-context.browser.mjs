import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile,mkdir,writeFile} from 'node:fs/promises';
import {extname} from 'node:path';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url),root=new URL('../',import.meta.url),engine=process.env.STORAGE_TEST_BROWSER||'chromium';
const directory=process.env.SYNC_CONTEXT_SCREENSHOTS,screenshots=[];
const server=createServer(async(req,res)=>{const path=new URL(req.url,'http://localhost').pathname;if(path==='/cloud-runtime-config.js'){res.writeHead(200,{'Content-Type':'text/javascript'});res.end('window.REGULA_RUSTICA_CLOUD_CONFIG={};');return;}try{const f=new URL('.'+(path==='/'?'/index.html':path),root);if(!f.href.startsWith(root.href))throw Error('Invalid path');const bytes=await readFile(f);res.writeHead(200,{'Content-Type':({'.html':'text/html','.js':'text/javascript','.mjs':'text/javascript','.css':'text/css','.png':'image/png'})[extname(f.pathname)]||'application/octet-stream'});res.end(bytes);}catch{res.writeHead(404);res.end();}});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const url='http://127.0.0.1:'+server.address().port;let browser;
const ready=page=>page.waitForFunction(()=>window.RegulaRusticaLocal&&window.RegulaRusticaSync&&!document.querySelector('.device-storage-startup'));
async function openDetails(page){await page.locator('button[data-view=settings]:visible').click();await page.locator('[data-settings-category=cloud]').click();await page.locator('[data-account-cloud-open=accountCloudDeviceDetails]').click();await page.locator('#syncSupportDetails > summary').focus();await page.keyboard.press('Enter');await page.waitForFunction(()=>document.querySelector('#syncSupportDetails').open);}
async function copy(page){await page.locator('#syncCopySupport').focus();await page.keyboard.press('Enter');return JSON.parse(await page.evaluate(()=>window.contextFixture.copied));}
async function capture(page,state){
 if(!directory)return;await mkdir(directory,{recursive:true});
 for(const width of [360,390,1440]){
  await page.setViewportSize({width,height:844});await page.locator('#syncSupportDetails').evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}));await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
  const controls=await page.evaluate(()=>['#syncNow','#syncSupportDetails > summary','#syncCopySupport'].map(selector=>{
   const el=document.querySelector(selector),r=el.getBoundingClientRect(),head=document.querySelector('#accountCloudDeviceDetails .account-cloud-dialog-head').getBoundingClientRect(),dialog=document.querySelector('#accountCloudDeviceDetails').getBoundingClientRect();
   const ceiling=Math.max(0,head.bottom),floor=Math.min(innerHeight,dialog.bottom);
   return {selector,disabled:el.disabled===true,bounds:r.toJSON(),ceiling,floor,stickyFooterPresent:false,clear:r.top>=ceiling&&r.bottom<=floor,hit:[.2,.5,.8].every(f=>{const hit=document.elementFromPoint(r.x+r.width*f,r.y+r.height/2);return hit===el||el.contains(hit);})};
  }));
  for(const c of controls)assert.ok(c.clear&&c.hit,JSON.stringify({state,width,control:c}));assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
  const path=directory+'/'+engine+'-'+state+'-'+width+'.png';await page.screenshot({path,animations:'disabled'});screenshots.push({state,width,path,controls});
 }
}
async function setup(page,{queue=true}={}){
 await page.goto(url);await ready(page);
 await page.evaluate(async({queue})=>{const {LocalSyncState}=await import('/sync/local-state.mjs');const state=new LocalSyncState(window.RegulaRusticaStorage);state.bind(crypto.randomUUID());state.state.initialSyncCompleted=true;if(queue){const op=state.enqueue({table:'records',type:'create',localId:crypto.randomUUID(),payload:{name:'Synthetic protected work'}});state.fail(op,Object.assign(new Error('Synthetic server guard'),{code:'23503'}));}state.save();await state.flush();},{queue});
 await page.reload();await ready(page);
 await page.evaluate(()=>{
  const state=JSON.parse(window.RegulaRusticaStorage.getItem('regulaRusticaSyncV1'));window.contextFixture={calls:[],reads:0,attachments:0,copied:null};
  Object.defineProperty(navigator,'clipboard',{configurable:true,value:{async writeText(s){window.contextFixture.copied=s;}}});
  const client={from(){const q={select(){return this;},eq(){return this;},is(){return this;},or(){return this;},order(){return this;},limit(){return this;},then(resolve,reject){window.contextFixture.reads++;return Promise.resolve({data:[],count:0,error:null}).then(resolve,reject);}};return q;},async rpc(name,args){window.contextFixture.calls.push({name,args});return {data:null,error:{code:'23503',message:'Synthetic guard'}};}};
  const ctx={client,session:{access_token:'synthetic-token',user:{id:'synthetic-account'}},homesteadId:state.homesteadId,premium:{plan_key:'premium',status:'active',ends_at:null}};
  window.REGULA_RUSTICA_CLOUD_CONTEXT=ctx;window.dispatchEvent(new CustomEvent('regula-rustica:cloud-context',{detail:ctx}));
 });
 await page.waitForTimeout(800);await openDetails(page);await page.waitForFunction(()=>!document.querySelector('#syncNow').disabled);
}
async function holdAttachment(page){await page.evaluate(()=>{window.RegulaRustica.syncLocalAttachments=()=>{window.contextFixture.attachments++;return new Promise(resolve=>{window.releaseContextAttachment=resolve;});};const data=window.RegulaRusticaLocal.read();window.dispatchEvent(new CustomEvent('regula-rustica:data-saved',{detail:{before:data,after:data,source:'synthetic-attachment'}}));});await page.waitForFunction(()=>window.contextFixture.attachments>0);}
async function transition(page,kind){return page.evaluate(kind=>{const old=window.REGULA_RUSTICA_CLOUD_CONTEXT;const next=kind==='signout'?null:{...old,homesteadId:kind==='mismatch'?crypto.randomUUID():old.homesteadId,session:{access_token:kind==='session'?'new-synthetic-token':'synthetic-token',user:{id:kind==='account'?'another-synthetic-account':'synthetic-account'}}};window.dispatchEvent(new CustomEvent('regula-rustica:cloud-context',{detail:next}));return {queue:window.RegulaRusticaStorage.getItem('regulaRusticaSyncV1'),reads:window.contextFixture.reads,calls:window.contextFixture.calls.length};},kind);}
async function newContext(){const context=await browser.newContext({viewport:{width:390,height:844}});await context.addInitScript(()=>{if(sessionStorage.getItem('seeded'))return;sessionStorage.setItem('seeded','1');localStorage.setItem('regulaRusticaV5',JSON.stringify({schemaVersion:14,settings:{homesteadName:'Synthetic Test Homestead',onboarding:{version:1,completed:true,step:8}},records:[],tasks:[],people:[],documents:[],attachments:[],events:[],notes:[],ledger:[],ledgerAllocations:[],relationships:[],assignments:[],calendarEvents:[],yieldEntries:[],choreWindows:[]}));});return context;}
try{
 browser=await require('playwright')[engine].launch({headless:true});
 for(const kind of ['mismatch','signout','account','session','valid-reconnect']){
  const context=await newContext(),page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));await setup(page);await holdAttachment(page);
  const before=await transition(page,kind);if(kind==='mismatch')await capture(page,'protected-mismatch');
  await page.evaluate(()=>window.releaseContextAttachment());await page.waitForTimeout(100);
  const after=await page.evaluate(()=>({queue:window.RegulaRusticaStorage.getItem('regulaRusticaSyncV1'),reads:window.contextFixture.reads,calls:window.contextFixture.calls.length,status:document.querySelector('#syncStatus').textContent,latest:document.querySelector('#syncLatestAttempt').textContent}));
  assert.equal(after.reads,before.reads,'late '+kind+' attachment must not start a cloud read');assert.equal(after.calls,0);assert.equal(after.queue,before.queue);assert.equal(after.latest,'');
  if(kind==='mismatch'||kind==='signout'){
   assert.equal(await page.locator('#syncNow').isDisabled(),true);await page.evaluate(()=>{for(const id of ['syncNow','syncResetFromCloud','syncRetryCloudRecovery','syncUpload','syncDownload','syncUseCloud','syncInitializeEmpty'])document.getElementById(id).dispatchEvent(new Event('click'));});
   await page.waitForTimeout(100);const report=await copy(page);assert.equal(report.lastManualAttempt,null);assert.equal(report.connection.engineConnected,false);assert.equal(report.syncNow.disabled,true);assert.equal(report.syncNow.prerequisite,kind==='mismatch'?'CONTEXT_MISMATCH':'SIGN_IN_NEEDED');assert.notEqual(await page.evaluate(()=>window.RegulaRusticaSync.getStatus().label),'Synced');
   assert.equal(await page.evaluate(()=>window.RegulaRusticaStorage.getItem('regulaRusticaSyncV1')),before.queue);assert.equal(await page.evaluate(()=>window.contextFixture.calls.length),0);
   if(kind==='mismatch'){assert.match(after.status,/different Homestead/);await capture(page,'late-attachment-ignored');}
  }
  if(kind!=='mismatch'&&kind!=='signout'){await holdAttachment(page);assert.equal(await page.evaluate(()=>window.contextFixture.attachments),2);await page.evaluate(()=>window.releaseContextAttachment());await page.waitForTimeout(150);assert.ok(await page.evaluate(()=>window.contextFixture.reads)>after.reads);assert.equal(await page.evaluate(()=>window.contextFixture.calls.length),0);}
  assert.deepEqual(errors,[]);await context.close();
 }
 const context=await newContext(),page=await context.newPage();
 await setup(page,{queue:false});await transition(page,'signout');await transition(page,'valid-reconnect');await page.waitForTimeout(800);await page.locator('#syncNow').focus();await page.keyboard.press('Enter');await page.waitForFunction(()=>!document.querySelector('#syncNow').disabled&&document.querySelector('#syncSupportSummary').textContent.includes('Finished; no changes waiting'));
 const report=await copy(page);assert.equal(report.lastManualAttempt.outcome,'completed');assert.equal(report.syncNow.prerequisite,'READY');assert.equal(report.connection.engineConnected,true);assert.equal(await page.evaluate(()=>window.RegulaRusticaSync.getStatus().label),'Synced');assert.equal(await page.evaluate(()=>window.contextFixture.calls.length),0);await capture(page,'reconnected-valid-sync');await context.close();
 if(directory)await writeFile(directory+'/manifest.json',JSON.stringify({engine,screenshots},null,2));
 console.log('PASS '+engine+': deferred attachment transitions, guarded manual actions, unchanged queue and zero RPC; valid reconnect and keyboard controls; '+screenshots.length+' viewport captures');
}finally{await browser?.close();await new Promise(resolve=>server.close(resolve));}
