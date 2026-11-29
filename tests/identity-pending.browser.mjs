import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile,mkdir,writeFile} from 'node:fs/promises';
import {extname} from 'node:path';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url);const root=new URL('../',import.meta.url);const engine=process.env.STORAGE_TEST_BROWSER||'chromium';
const server=createServer(async(req,res)=>{const pathname=new URL(req.url,'http://localhost').pathname;if(pathname==='/cloud-runtime-config.js'){res.writeHead(200,{'Content-Type':'text/javascript'});res.end('window.REGULA_RUSTICA_CLOUD_CONFIG={};');return;}try{const file=new URL(`.${pathname==='/'?'/index.html':pathname}`,root);if(!file.href.startsWith(root.href))throw Error('Invalid path');const content=await readFile(file);res.writeHead(200,{'Content-Type':({'.html':'text/html','.js':'text/javascript','.mjs':'text/javascript','.css':'text/css'})[extname(file.pathname)]||'application/octet-stream'});res.end(content);}catch{res.writeHead(404);res.end('Not found');}});await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const url=`http://127.0.0.1:${server.address().port}`;
const homestead='00000000-0000-4000-8000-000000000001';
const remote={name:'Shared original',motto:'Shared motto',location:'Shared location',logo_storage_path:null,logo_crop:{x:50,y:50,zoom:1}};
const data={schemaVersion:14,settings:{homesteadName:'Initial local',onboarding:{version:1,completed:true,step:8}},records:[],tasks:[],people:[],documents:[],attachments:[],events:[],notes:[],ledger:[],ledgerAllocations:[],relationships:[],assignments:[],calendarEvents:[],yieldEntries:[],choreWindows:[]};
const shots=[];
async function capture(page,state) {
 const directory=process.env.IDENTITY_SCREENSHOTS;if(!directory)return;
 await mkdir(directory,{recursive:true});
 for(const width of [360,390,1440]) {
  await page.setViewportSize({width,height:844});
  await page.locator('#saveHomesteadIdentity').evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}));
  await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  const controls=[];
  for (const selector of ['#saveHomesteadIdentity','#discardPendingHomesteadIdentity']) {
   if (!await page.locator(selector).isVisible()) continue;
   const measurement=await page.locator(selector).evaluate(el=>{
    const r=el.getBoundingClientRect(),top=document.querySelector('.top').getBoundingClientRect(),utility=document.querySelector('.app-navigation')?.getBoundingClientRect(),bottom=document.querySelector('.mobile-primary-nav')?.getBoundingClientRect();
    const ceiling=Math.max(top.top<=0?top.bottom:0,utility?.bottom||0),footer=bottom&&bottom.height?bottom.top:innerHeight;
    return {bounds:r.toJSON(),ceiling,footer,clear:r.top>=ceiling&&r.bottom<=footer,hit:[.2,.5,.8].every(f=>{const hit=document.elementFromPoint(r.x+r.width*f,r.y+r.height/2);return hit===el||el.contains(hit);})};
   });
   assert.equal(measurement.clear,true,`${engine} ${state} ${width} ${selector} clears header and footer`);
   assert.equal(measurement.hit,true,`${engine} ${state} ${width} ${selector} hit targets`);
   controls.push({selector,...measurement});
  }
  const ui=await page.evaluate(()=>({
   name:document.querySelector('#homesteadName').value,
   motto:document.querySelector('#homesteadMotto').value,
   location:document.querySelector('#homesteadLocation').value,
   status:document.querySelector('#homesteadIdentityStatus').textContent,
   detail:document.querySelector('#homesteadIdentityPendingDetail').textContent,
   readonly:document.querySelector('#saveHomesteadIdentity').disabled,
   saveBounds:document.querySelector('#saveHomesteadIdentity').getBoundingClientRect().toJSON(),
   discardBounds:document.querySelector('#discardPendingHomesteadIdentity').getBoundingClientRect().toJSON()
  }));
  const path=`${directory}/${state}-${width}-viewport.png`;
  await page.screenshot({path,animations:'disabled'});shots.push({path,state,width,fullPage:false,ui,controls});
  if(['standard-pending','premium-error','shared-success','read-only-pending'].includes(state)) {
   const full=`${directory}/${state}-${width}-full.png`;
   await page.screenshot({path:full,fullPage:true,animations:'disabled'});shots.push({path:full,state,width,fullPage:true,ui,controls});
  }
 }
 await writeFile(`${directory}/manifest.json`,JSON.stringify(shots,null,2));
 await page.setViewportSize({width:390,height:844});
}
async function install(page,{premium=false,canManage=true,id=homestead,identity=remote,failShared=true,user='fixture-user'}={}){await page.evaluate(options=>{
 window.identityFixture ||= {writes:[],uploads:[]};Object.assign(window.identityFixture,options);
 const state=window.identityFixture;
 const client={from(table){let update=null,filter=null;return {select(){return this;},eq(key,value){filter=value;return this;},is(){return this;},order(){return this;},limit(){return this;},update(value){update=value;return this;},async single(){state.writes.push({table,id:filter,value:update});if(state.holdShared)await new Promise(resolve=>state.releaseShared=resolve);if(state.failShared)return {error:{message:'Fixture shared update failed'}};if(state.id===filter)state.identity={...update};return {data:{...update},error:null};},then(resolve,reject){return Promise.resolve({data:[],count:0,error:null}).then(resolve,reject);}};},storage:{from(){return {async upload(path){state.uploads.push(path);return {error:null};},async remove(){return {error:null};},async createSignedUrl(){return {data:{signedUrl:''},error:null};}};}}};
 window.publishIdentityFixture=next=>{Object.assign(state,next);const context={client,session:state.user?{user:{id:state.user}}:null,homesteadId:state.id,role:state.canManage?'steward':'guest',canManageHomestead:state.canManage,homesteadIdentity:state.identity,premium:state.premium?{plan_key:'premium',status:'active'}:null};window.REGULA_RUSTICA_CLOUD={url:'https://fixture.invalid',publishableKey:'fixture-key'};window.REGULA_RUSTICA_CLOUD_CONTEXT=context;window.dispatchEvent(new CustomEvent('regula-rustica:cloud-context',{detail:context}));};window.publishIdentityFixture({});
 },{premium,canManage,id,identity,failShared,user});await page.evaluate(()=>window.RegulaRusticaStorage.flush());}
async function ready(page){await page.waitForFunction(()=>window.RegulaRustica&&!document.querySelector('.device-storage-startup'));}
async function controls(page){await page.locator('button[data-view=settings]:visible').click();await page.locator('[data-settings-category=identity]').click();}
const logoBytes = async page => page.evaluate(async () => {
  const logo = window.RegulaRusticaLocal.read().settings.homesteadLogo;
  return logo ? { id: logo.id, bytes: [...new Uint8Array(await (await window.RegulaRusticaDocuments.readLocal(logo.id)).blob.arrayBuffer())] } : null;
});
async function refresh(page, options) {
  await page.evaluate(options => window.publishIdentityFixture(options), options);
  await page.evaluate(() => window.RegulaRusticaStorage.flush());
}
async function chooseLogo(page) {
  const png = await page.evaluate(() => { const canvas=document.createElement('canvas');canvas.width=2;canvas.height=2;const ctx=canvas.getContext('2d');ctx.fillStyle='#284536';ctx.fillRect(0,0,2,2);return canvas.toDataURL('image/png').split(',')[1]; });
  await page.locator('#homesteadLogoInput').setInputFiles({name:'identity.png',mimeType:'image/png',buffer:Buffer.from(png,'base64')});
  await page.locator('#homesteadLogoZoom').evaluate(el=>{el.value='1.5';el.dispatchEvent(new Event('input',{bubbles:true}));});
}
async function submit(page) {
  await page.locator('#saveHomesteadIdentity').click();
  await page.waitForFunction(()=>document.querySelector('#homesteadForm').getAttribute('aria-busy')==='false');
}
const name = page => page.evaluate(()=>window.RegulaRusticaLocal.read().settings.homesteadName);
const pending = page => page.evaluate(()=>window.RegulaRusticaLocal.read().settings.identityPending);
let browser;const failures=[];
async function scenario(label, run) {
  const context=await browser.newContext({viewport:{width:390,height:844}});
  try {
    await context.addInitScript(data=>{if(sessionStorage.getItem('seeded'))return;sessionStorage.setItem('seeded','yes');localStorage.setItem('regulaRusticaV5',JSON.stringify(data));},data);
    const page=await context.newPage();const errors=[];page.on('pageerror',error=>errors.push(error.message));
    await page.goto(url);await ready(page);await run(page);assert.deepEqual(errors,[]);console.log(`PASS ${label}`);
  } catch(error) { failures.push({label,message:error.message});console.error(`FAIL ${label}: ${error.stack}`); }
  finally {await context.close();}
}
try {
 browser=await require('playwright')[engine].launch({headless:true});
 for(const premium of [false,true]) await scenario(premium?'Premium pending logo retry':'Standard local pending identity',async page=>{
   await install(page,{premium});await controls(page);
   await page.locator('#homesteadName').fill('Saved local identity');await page.locator('#homesteadMotto').fill('Saved local motto');await page.locator('#homesteadLocation').fill('Saved local location');await chooseLogo(page);await submit(page);
   const saved=await page.evaluate(()=>window.RegulaRusticaLocal.read().settings);const originalBytes=await logoBytes(page);
   assert.equal(saved.onboarding.step,8);assert.equal(saved.homesteadLogoCrop.zoom,1.5);assert.ok(saved.identityPending.homesteads[homestead]);
   assert.equal(await page.evaluate(()=>window.identityFixture.writes.length),premium?1:0);
   await capture(page,premium?'premium-error':'standard-pending');
   for(let i=0;i<2;i++){await refresh(page,{identity:{...remote,name:'Refreshed remote identity'}});assert.equal(await name(page),'Saved local identity');assert.deepEqual(await logoBytes(page),originalBytes);}
   await page.evaluate(()=>window.dispatchEvent(new Event('online')));assert.equal(await name(page),'Saved local identity');
   await page.reload();await ready(page);await install(page,{premium,identity:{...remote,name:'Remote after reload'}});await controls(page);
   assert.equal(await name(page),'Saved local identity');assert.deepEqual(await logoBytes(page),originalBytes);
   assert.equal(await page.evaluate(()=>window.RegulaRusticaLocal.read().settings.onboarding.step),8);
   await refresh(page,{premium:true,failShared:false,identity:{...remote,name:'Latest shared identity'}});
   assert.equal(await page.evaluate(()=>window.identityFixture.writes.length),0,'activation/refresh must not upload automatically');
   assert.equal(await page.locator('#saveHomesteadIdentity').textContent(),'Retry shared update');
   await submit(page);await page.waitForFunction(()=>document.querySelector('#homesteadIdentityStatus').textContent==='Shared Homestead identity saved.');
   assert.equal(await page.evaluate(()=>window.identityFixture.writes.length),1);assert.equal((await pending(page)).homesteads[homestead],undefined);
   assert.equal(await name(page),'Saved local identity');assert.deepEqual(await logoBytes(page),originalBytes);
   assert.ok(await page.evaluate(()=>window.RegulaRusticaLocal.read().settings.homesteadLogo.storagePath));
   assert.equal(await page.locator('#homesteadIdentityPendingDetail').isVisible(),false);if(premium)await capture(page,'shared-success');
   await refresh(page,{identity:{...remote,name:'Fresh remote without pending'}});assert.equal(await name(page),'Fresh remote without pending');
 });
 await scenario('discard cancellation, failed local commit, and explicit adoption',async page=>{
   await install(page);await controls(page);await page.locator('#homesteadName').fill('Discard candidate');await submit(page);
   const before=await page.evaluate(()=>window.RegulaRusticaStorage.getItem('regulaRusticaV5'));
   page.once('dialog',dialog=>dialog.dismiss());await page.locator('#discardPendingHomesteadIdentity').click();assert.equal(await page.evaluate(()=>window.RegulaRusticaStorage.getItem('regulaRusticaV5')),before);
   await page.evaluate(()=>{const storage=window.RegulaRusticaStorage;window.repairCommit=storage.backend.commit.bind(storage.backend);storage.backend.commit=async()=>{throw Error('Fixture local disk failure');};});
   page.once('dialog',dialog=>dialog.accept());await page.locator('#discardPendingHomesteadIdentity').click();await page.waitForFunction(()=>document.querySelector('#homesteadForm').getAttribute('aria-busy')==='false');
   assert.equal(await name(page),'Discard candidate');assert.ok((await pending(page)).homesteads[homestead]);await capture(page,'discard-error');
   await page.evaluate(()=>{window.RegulaRusticaStorage.backend.commit=window.repairCommit;});
   page.once('dialog',dialog=>dialog.accept());await page.locator('#discardPendingHomesteadIdentity').click();await page.waitForFunction(()=>document.querySelector('#homesteadForm').getAttribute('aria-busy')==='false');
   assert.equal(await name(page),remote.name);assert.equal((await pending(page)).homesteads[homestead],undefined);assert.equal(await page.evaluate(()=>window.identityFixture.writes.length),0);await capture(page,'discarded');
 });
 await scenario('local failure retains form and never writes shared identity',async page=>{
   await install(page,{premium:true,failShared:false});await controls(page);const before=await name(page);
   await page.locator('#homesteadName').fill('Unsaved input');await page.evaluate(()=>{const storage=window.RegulaRusticaStorage;window.repairCommit=storage.backend.commit.bind(storage.backend);storage.backend.commit=async()=>{throw Error('Fixture local disk failure');};});
   await submit(page);assert.equal(await name(page),before);assert.equal(await page.locator('#homesteadName').inputValue(),'Unsaved input');assert.equal(await page.evaluate(()=>window.identityFixture.writes.length),0);assert.equal((await pending(page)).homesteads[homestead],undefined);await capture(page,'local-save-error');
   await page.evaluate(()=>{window.RegulaRusticaStorage.backend.commit=window.repairCommit;});await submit(page);assert.equal(await name(page),'Unsaved input');assert.equal(await page.evaluate(()=>window.identityFixture.writes.length),1);
 });
 await scenario('role and Homestead isolation with retained pending work',async page=>{
   await install(page);await controls(page);await page.locator('#homesteadName').fill('Homestead A local');await chooseLogo(page);await submit(page);const retained=await logoBytes(page);
   await refresh(page,{canManage:false,premium:true});assert.equal(await page.locator('#homesteadName').isEnabled(),false);assert.equal(await page.locator('#homesteadLogoZoom').isEnabled(),false);await capture(page,'read-only-pending');
   await page.evaluate(()=>document.querySelector('#homesteadForm').requestSubmit());await page.waitForFunction(()=>document.querySelector('#homesteadForm').getAttribute('aria-busy')==='false');assert.equal(await page.evaluate(()=>window.identityFixture.writes.length),0);
   const other='00000000-0000-4000-8000-000000000002';await refresh(page,{id:other,canManage:true,premium:true,identity:{...remote,name:'Homestead B shared'}});assert.equal(await name(page),'Homestead B shared');assert.equal(await page.locator('#discardPendingHomesteadIdentity').isVisible(),false);assert.equal(await page.evaluate(()=>window.identityFixture.writes.length),0);
   await refresh(page,{id:homestead,canManage:true,premium:false,identity:remote});assert.equal(await name(page),'Homestead A local');assert.deepEqual(await logoBytes(page),retained);
   await refresh(page,{id:null,user:null,identity:null});assert.equal(await name(page),'Homestead A local');assert.equal(await page.locator('#homesteadName').isEnabled(),true);
   await refresh(page,{id:other,user:'new-fixture-user',canManage:true,premium:true,identity:{...remote,name:'Other account Homestead'}});assert.equal(await name(page),'Other account Homestead');assert.equal(await page.evaluate(()=>window.identityFixture.writes.length),0);
 });
 await scenario('Homestead change while local commit is pending blocks shared write',async page=>{
   await install(page,{premium:true,failShared:false});await controls(page);await page.locator('#homesteadName').fill('Held A identity');
   await page.evaluate(()=>{const storage=window.RegulaRusticaStorage;const commit=storage.backend.commit.bind(storage.backend);storage.backend.commit=async batch=>{storage.backend.commit=commit;await new Promise(resolve=>window.releaseIdentityCommit=resolve);return commit(batch);};document.querySelector('#homesteadForm').requestSubmit();document.querySelector('#homesteadForm').requestSubmit();document.querySelector('#discardPendingHomesteadIdentity').click();});
   await page.waitForFunction(()=>typeof window.releaseIdentityCommit==='function');assert.equal(await page.locator('#homesteadName').isEnabled(),false);
   await page.evaluate(remote=>window.publishIdentityFixture({id:'00000000-0000-4000-8000-000000000002',identity:{...remote,name:'Held B shared'}}),remote);await page.evaluate(()=>window.releaseIdentityCommit());await page.waitForFunction(()=>document.querySelector('#homesteadForm').getAttribute('aria-busy')==='false');await page.evaluate(()=>window.RegulaRusticaStorage.flush());
   assert.equal(await name(page),'Held B shared');assert.ok((await pending(page)).homesteads[homestead]);assert.equal(await page.evaluate(()=>window.identityFixture.writes.length),0);
 });
 await scenario('role change during logo read blocks upload and retains bytes',async page=>{
   await install(page);await controls(page);await page.locator('#homesteadName').fill('Held logo identity');await chooseLogo(page);await submit(page);const retained=await logoBytes(page);await refresh(page,{premium:true,failShared:false});
   await page.evaluate(id=>{const original=IDBObjectStore.prototype.get;window.restoreIdentityLogoGet=original;IDBObjectStore.prototype.get=function(...args){const request=original.apply(this,args);if(this.transaction.db.name!=='regula-rustica-attachments'||args[0]!==id)return request;const delayed={};request.onsuccess=()=>{window.releaseIdentityLogoRead=()=>{delayed.result=request.result;delayed.onsuccess?.();};};request.onerror=()=>{delayed.error=request.error;delayed.onerror?.();};return delayed;};document.querySelector('#homesteadForm').requestSubmit();},retained.id);
   await page.waitForFunction(()=>typeof window.releaseIdentityLogoRead==='function');await page.evaluate(()=>window.publishIdentityFixture({canManage:false}));await page.evaluate(()=>window.releaseIdentityLogoRead());await page.waitForFunction(()=>document.querySelector('#homesteadForm').getAttribute('aria-busy')==='false');
   await page.evaluate(()=>{IDBObjectStore.prototype.get=window.restoreIdentityLogoGet;});assert.deepEqual(await logoBytes(page),retained);assert.equal(await page.evaluate(()=>window.identityFixture.uploads.length),0);assert.equal(await page.evaluate(()=>window.identityFixture.writes.length),0);assert.ok((await pending(page)).homesteads[homestead]);
 });
 await scenario('late shared response does not replace a different Homestead',async page=>{
   await install(page,{premium:true,failShared:false});await controls(page);await page.locator('#homesteadName').fill('Shared A save');await page.evaluate(()=>{window.identityFixture.holdShared=true;document.querySelector('#homesteadForm').requestSubmit();});await page.waitForFunction(()=>typeof window.identityFixture.releaseShared==='function');
   await page.evaluate(remote=>window.publishIdentityFixture({id:'00000000-0000-4000-8000-000000000002',identity:{...remote,name:'Late B shared'}}),remote);await page.evaluate(()=>window.identityFixture.releaseShared());await page.waitForFunction(()=>document.querySelector('#homesteadForm').getAttribute('aria-busy')==='false');await page.evaluate(()=>window.RegulaRusticaStorage.flush());
   assert.equal(await name(page),'Late B shared');assert.equal((await pending(page)).homesteads[homestead],undefined);assert.equal(await page.locator('#homesteadIdentityStatus').textContent(),'');const writes=await page.evaluate(()=>window.identityFixture.writes);assert.equal(writes.length,1);assert.equal(writes[0].id,homestead);
 });
 await scenario('real offline save and reconnect require explicit shared retry',async page=>{
   await install(page,{premium:true,failShared:false});await controls(page);await page.context().setOffline(true);await page.waitForFunction(()=>navigator.onLine===false);
   await page.locator('#homesteadName').fill('Offline saved identity');await submit(page);assert.equal(await name(page),'Offline saved identity');assert.ok((await pending(page)).homesteads[homestead]);assert.equal(await page.evaluate(()=>window.identityFixture.writes.length),0);
   await page.context().setOffline(false);await page.waitForFunction(()=>navigator.onLine===true);assert.equal(await name(page),'Offline saved identity');assert.equal(await page.evaluate(()=>window.identityFixture.writes.length),0);await submit(page);assert.equal(await page.evaluate(()=>window.identityFixture.writes.length),1);
 });
 await scenario('local-only identity remains usable without an account',async page=>{
   await controls(page);await page.context().setOffline(true);await page.waitForFunction(()=>navigator.onLine===false);await page.locator('#homesteadName').fill('Local-only identity');await submit(page);assert.equal(await name(page),'Local-only identity');await page.context().setOffline(false);await page.reload();await ready(page);assert.equal(await name(page),'Local-only identity');assert.equal(await page.evaluate(()=>window.RegulaRusticaLocal.read().settings.onboarding.step),8);
 });
 await scenario('pending clears only after shared success and durable local reconciliation',async page=>{
   await install(page,{premium:true,failShared:false});await controls(page);await page.locator('#homesteadName').fill('Shared but not reconciled');
   await page.evaluate(id=>{const storage=window.RegulaRusticaStorage;window.repairCommit=storage.backend.commit.bind(storage.backend);storage.backend.commit=async batch=>{const main=batch.get('regulaRusticaV5');if(main&&window.identityFixture.writes.length&&!JSON.parse(main).settings.identityPending?.homesteads[id])throw Error('Fixture reconciliation disk failure');return window.repairCommit(batch);};},homestead);
   await submit(page);assert.equal(await page.evaluate(()=>window.identityFixture.writes.length),1);assert.ok((await pending(page)).homesteads[homestead]);assert.equal(await name(page),'Shared but not reconciled');
   await page.evaluate(()=>{window.RegulaRusticaStorage.backend.commit=window.repairCommit;});await refresh(page,{});assert.ok((await pending(page)).homesteads[homestead]);assert.equal(await page.evaluate(()=>window.identityFixture.writes.length),1);await submit(page);assert.equal((await pending(page)).homesteads[homestead],undefined);assert.equal(await page.evaluate(()=>window.identityFixture.writes.length),2);
 });
 assert.deepEqual(failures,[]);
}finally{await browser?.close();await new Promise(resolve=>server.close(resolve));}
