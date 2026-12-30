import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile,mkdir,writeFile} from 'node:fs/promises';
import {extname} from 'node:path';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url),root=new URL('../',import.meta.url),engine=process.env.STORAGE_TEST_BROWSER||'chromium';
const directory=process.env.SYNC_RUNNING_SCREENSHOTS,screenshots=[];
const server=createServer(async(req,res)=>{const path=new URL(req.url,'http://localhost').pathname;if(path==='/cloud-runtime-config.js'){res.writeHead(200,{'Content-Type':'text/javascript'});res.end('window.REGULA_RUSTICA_CLOUD_CONFIG={};');return;}try{const f=new URL('.'+(path==='/'?'/index.html':path),root);if(!f.href.startsWith(root.href))throw Error('Invalid path');const bytes=await readFile(f);res.writeHead(200,{'Content-Type':({'.html':'text/html','.js':'text/javascript','.mjs':'text/javascript','.css':'text/css','.png':'image/png'})[extname(f.pathname)]||'application/octet-stream'});res.end(bytes);}catch{res.writeHead(404);res.end();}});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const url='http://127.0.0.1:'+server.address().port;let browser;
const ready=page=>page.waitForFunction(()=>window.RegulaRusticaLocal&&window.RegulaRusticaSync&&!document.querySelector('.device-storage-startup'));
async function openDetails(page){await page.locator('button[data-view=settings]:visible').click();await page.locator('[data-settings-category=cloud]').click();await page.locator('[data-account-cloud-open=accountCloudDeviceDetails]').click();await page.locator('#syncSupportDetails > summary').focus();await page.keyboard.press('Enter');await page.waitForFunction(()=>document.querySelector('#syncSupportDetails').open);}
async function capture(page,state){
 if(!directory)return;await mkdir(directory,{recursive:true});
 for(const width of [360,390,1440]){
  await page.setViewportSize({width,height:844});await page.locator('#syncSupportDetails').evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}));await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
  const controls=await page.evaluate(()=>['#syncNow','#syncSupportDetails > summary','#syncCopySupport'].map(selector=>{
   const el=document.querySelector(selector),r=el.getBoundingClientRect(),head=document.querySelector('#accountCloudDeviceDetails .account-cloud-dialog-head').getBoundingClientRect(),dialog=document.querySelector('#accountCloudDeviceDetails').getBoundingClientRect();
   const ceiling=Math.max(0,head.bottom),floor=Math.min(innerHeight,dialog.bottom);
   return {selector,disabled:el.disabled===true,bounds:r.toJSON(),ceiling,floor,stickyFooterPresent:false,clear:r.top>=ceiling&&r.bottom<=floor,hit:[.2,.5,.8].every(f=>{const hit=document.elementFromPoint(r.x+r.width*f,r.y+r.height/2);return hit===el||el.contains(hit);})};
  }));
  // Sync now retains its existing button geometry; expanded support controls have a 44px minimum.
  for(const c of controls)assert.ok(c.clear&&c.hit&&(c.selector==='#syncNow'||c.bounds.height>=44),JSON.stringify({state,width,control:c}));assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
  await page.locator('#syncNow').focus();assert.equal(await page.locator('#syncNow').evaluate(el=>el===document.activeElement),true);
  await page.locator('#syncSupportDetails > summary').focus();await page.keyboard.press('Enter');assert.equal(await page.locator('#syncSupportDetails').evaluate(el=>el.open),false);
  await page.keyboard.press('Enter');assert.equal(await page.locator('#syncSupportDetails').evaluate(el=>el.open),true);
  await page.locator('#syncCopySupport').focus();await page.keyboard.press('Enter');assert.match(await page.locator('#syncSupportCopyStatus').textContent(),/copied/);
  const path=directory+'/'+engine+'-'+state+'-'+width+'.png';await page.screenshot({path,animations:'disabled'});screenshots.push({state,width,path,controls});
 }
}
try {
 browser=await require('playwright')[engine].launch({headless:true});
 const context=await browser.newContext({viewport:{width:390,height:844}}),page=await context.newPage(),errors=[];
 page.on('pageerror',e=>errors.push(e.stack));
 await context.addInitScript(()=>{if(sessionStorage.getItem('seeded'))return;sessionStorage.setItem('seeded','1');localStorage.setItem('regulaRusticaV5',JSON.stringify({schemaVersion:14,settings:{homesteadName:'Synthetic Retry Homestead',onboarding:{version:1,completed:true,step:8}},records:[],tasks:[],people:[],documents:[],attachments:[],events:[],notes:[],ledger:[],ledgerAllocations:[],relationships:[],assignments:[],calendarEvents:[],yieldEntries:[],choreWindows:[]}));});
 await page.goto(url);await ready(page);
 const original=await page.evaluate(async()=>{
  const {LocalSyncState}=await import('/sync/local-state.mjs');const {toCloud,DOMAIN_ORDER,COLLECTIONS}=await import('/sync/entities.mjs');
  const local=window.RegulaRusticaLocal.read(),stamp='2026-10-01T12:00:00.000Z';
  local.records=[{id:crypto.randomUUID(),name:'Synthetic retry cow',type:'Animal',status:'Active',identity:{species:'Cattle',purpose:'Dairy'},stewardship:{},createdAt:stamp,updatedAt:stamp}];
  await window.RegulaRusticaLocal.write(local,'sync');
  const data=window.RegulaRusticaLocal.read(),state=new LocalSyncState(window.RegulaRusticaStorage);
  state.bind(crypto.randomUUID());state.state.initialSyncCompleted=true;
  for(const table of DOMAIN_ORDER)for(const row of data[COLLECTIONS[table]]||[]){const entity=state.entity(table,row.id);entity.cloudVersion=1;entity.cloudRow={...toCloud(table,row,state),homestead_id:state.state.homesteadId,version:1,created_at:row.createdAt,updated_at:row.updatedAt,deleted_at:row.deletedAt||null};}
  const entity=state.entity('records',data.records[0].id);entity.cloudVersion=null;entity.cloudRow=null;
  state.enqueue({table:'records',localId:data.records[0].id,type:'create',payload:toCloud('records',data.records[0],state)});
  state.save();await state.flush();
  return {state:structuredClone(state.state),data};
 });
 await page.reload();await ready(page);
 const documentMarker=await page.evaluate(async original=>{
  window.retryFixture={fail:true,readFailures:0,calls:[],copied:null,marker:crypto.randomUUID()};
  const {SyncEngine}=await import('/sync/engine.mjs?v=sync-running-recovery-v1');
  const reconcile=SyncEngine.prototype.reconcileUntrackedLocalChanges;
  // Wrap the real engine's read callback during startup reconciliation. Every
  // startup read fails until restored; unrelated UI reads remain available.
  SyncEngine.prototype.reconcileUntrackedLocalChanges=function(...args){
   const read=this.readLocal;
   this.readLocal=()=>{if(window.retryFixture.fail){window.retryFixture.readFailures++;throw Object.assign(new Error('Synthetic working-copy read failure'),{code:'DEVICE_STORAGE_READ'});}return read();};
   try{return reconcile.apply(this,args);}finally{this.readLocal=read;}
  };
  Object.defineProperty(navigator,'clipboard',{configurable:true,value:{async writeText(text){window.retryFixture.copied=text;}}});
  const client={
   from(){const q={select(){return this;},eq(){return this;},is(){return this;},or(){return this;},order(){return this;},limit(){return this;},then(resolve,reject){return Promise.resolve({data:[],count:0,error:null}).then(resolve,reject);}};return q;},
   async rpc(name,args){
    const bytes=(await window.RegulaRusticaStorage.backend.readAll()).get('regulaRusticaSyncV1'),durable=JSON.parse(bytes).outbox;
    const op=durable.find(op=>op.idempotencyKey===args.operation_key);
    if(!op||JSON.stringify(op.payload)!==JSON.stringify(args.operation_payload))throw Error('Queued identity/payload was not durable before mutation');
    window.retryFixture.calls.push({name,args,durable:structuredClone(op)});
    return {data:{status:'applied',row:{...args.operation_payload,id:args.target_id,homestead_id:original.state.homesteadId,version:1,created_at:'2026-10-01T12:00:00.000Z',updated_at:'2026-10-01T12:00:00.000Z'}},error:null};
   }
  };
  const ctx={client,session:{access_token:'synthetic-token',user:{id:'synthetic-account'}},homesteadId:original.state.homesteadId,role:'steward',premium:{plan_key:'premium',status:'active',ends_at:null}};
  window.REGULA_RUSTICA_CLOUD_CONTEXT=ctx;window.dispatchEvent(new CustomEvent('regula-rustica:cloud-context',{detail:ctx}));
  return window.retryFixture.marker;
 },original);
 // Let the ordinary foreground attempt finish before testing the actual manual control.
 await page.waitForFunction(()=>window.retryFixture.readFailures>0&&document.querySelector('#syncLatestAttempt').textContent.includes('working copy')&&!document.querySelector('#syncNow').disabled);
 await openDetails(page);
 const copyReport=async()=>{await page.locator('#syncCopySupport').focus();await page.keyboard.press('Enter');return JSON.parse(await page.evaluate(()=>window.retryFixture.copied));};
 const durable=()=>page.evaluate(async()=>({cached:window.RegulaRusticaStorage.getItem('regulaRusticaSyncV1'),stored:(await window.RegulaRusticaStorage.backend.readAll()).get('regulaRusticaSyncV1')}));
 const before=await durable();assert.deepEqual(JSON.parse(before.stored).outbox,original.state.outbox);
 for(let attempt=0;attempt<2;attempt++){
  await page.setViewportSize({width:attempt===0?360:390,height:844});
  const previous=await page.evaluate(()=>window.retryFixture.readFailures);
  await page.locator('#syncNow').focus();await page.keyboard.press('Enter');
  await page.waitForFunction(previous=>window.retryFixture.readFailures>previous&&!document.querySelector('#syncNow').disabled&&document.querySelector('#syncSupportSummary').textContent.includes('Stopped before finishing'),previous);
  const failed=await copyReport();assert.equal(failed.lastManualAttempt.outcome,'failed');assert.equal(failed.lastManualAttempt.errorCode,'DEVICE_STORAGE_READ');assert.equal(failed.activity.engineRunning,false);assert.equal(failed.activity.actionInProgress,false);assert.equal(failed.waitingCount,1);
  assert.equal(await page.evaluate(()=>window.retryFixture.calls.length),0);assert.deepEqual(await durable(),before);
 }
 await capture(page,'failed-pending');
 await page.evaluate(()=>{window.retryFixture.fail=false;});
 await page.locator('#syncNow').focus();await page.keyboard.press('Enter');
 await page.waitForFunction(()=>!document.querySelector('#syncNow').disabled&&window.RegulaRusticaSync.getStatus().label==='Synced');
 const recovered=await copyReport();assert.equal(recovered.lastManualAttempt.outcome,'completed');assert.equal(recovered.activity.engineRunning,false);assert.equal(recovered.waitingCount,0);assert.equal(recovered.unresolvedConflicts,0);
 assert.match(await page.locator('#syncSupportSummary').textContent(),/yield-task-diagnostics-v1.*Finished; no changes waiting/);
 assert.equal(await page.locator('#syncLatestAttempt').isVisible(),false);
 const calls=await page.evaluate(()=>window.retryFixture.calls);assert.equal(calls.length,1);assert.equal(calls[0].name,'apply_document_sync_operation');assert.equal(calls[0].args.operation_key,original.state.outbox[0].idempotencyKey);assert.deepEqual(calls[0].args.operation_payload,original.state.outbox[0].payload);assert.equal(calls[0].durable.id,original.state.outbox[0].id);assert.equal(calls[0].args.target_id,original.state.outbox[0].rowId);
 assert.equal(await page.evaluate(()=>window.retryFixture.marker),documentMarker,'retry must use the same live document');
 assert.deepEqual(JSON.parse((await durable()).stored).outbox,[]);
 assert.deepEqual(await page.evaluate(()=>window.RegulaRusticaLocal.read().records.map(row=>({id:row.id,name:row.name}))),original.data.records.map(row=>({id:row.id,name:row.name})));
 await capture(page,'recovered-after-retry');
 assert.deepEqual(errors,[]);
 if(directory)await writeFile(directory+'/'+engine+'-manifest.json',JSON.stringify(screenshots,null,2));
 console.log('PASS '+engine+': persistent pre-push read failures; actual keyboard Sync now retries in same document, durable queue/key/payload preserved, exactly one durably guarded RPC, Synced and support controls; '+screenshots.length+' captures');
 await context.close();
}finally{await browser?.close();await new Promise(resolve=>server.close(resolve));}
