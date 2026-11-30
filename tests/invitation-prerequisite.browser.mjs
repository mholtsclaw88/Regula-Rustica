import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile,mkdir,writeFile} from 'node:fs/promises';
import {extname,resolve} from 'node:path';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url), root=new URL('../',import.meta.url);
const engine=process.env.STORAGE_TEST_BROWSER||'chromium';
const server=createServer(async(req,res)=>{
 const pathname=new URL(req.url,'http://localhost').pathname;
 if(pathname==='/cloud-runtime-config.js'){res.writeHead(200,{'Content-Type':'text/javascript'});res.end('window.REGULA_RUSTICA_CLOUD={url:"https://fixture.invalid",publishableKey:"fixture-key"};');return;}
 try{const file=new URL(`.${pathname==='/'?'/index.html':pathname}`,root);if(!file.href.startsWith(root.href))throw Error('Invalid path');const bytes=await readFile(file);res.writeHead(200,{'Content-Type':({'.html':'text/html','.js':'text/javascript','.mjs':'text/javascript','.css':'text/css'})[extname(file.pathname)]||'application/octet-stream'});res.end(bytes);}catch{res.writeHead(404);res.end('Not found');}
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const url=`http://127.0.0.1:${server.address().port}`, shots=[];
const browser=await require('playwright')[engine].launch({headless:true});
async function capture(page,state){
 if(!process.env.INVITATION_SCREENSHOTS&&!process.env.INVITATION_PROBE)return;const dir=resolve(process.env.INVITATION_SCREENSHOTS||'../development-probe');await mkdir(dir,{recursive:true});
 for(const width of [360,390,1440]){await page.setViewportSize({width,height:844});
  await page.locator(state==='readonly-guest'?'#cloudMembership':'#cloudMemberManagement').evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}));
  await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
  const controls=await page.evaluate(()=>{
   const native=document.querySelector('#cloudInvitationRole'),trigger=native.parentElement.querySelector('.rr-selector-trigger');
   const candidates=[['role',trigger||native],['create',document.querySelector('#cloudInvitationForm button[type=submit]')||document.querySelector('#cloudInvitationForm button')],['plan',document.querySelector('#cloudInvitationPlan')],['revoke',document.querySelector('#cloudInvitationList button')],['copy',document.querySelector('#cloudCopyInvitation')]];
   return candidates.filter(([,el])=>el&&el.getClientRects().length).map(([name,el])=>{const r=el.getBoundingClientRect(),head=document.querySelector('#accountCloudAccountDetails .account-cloud-dialog-head').getBoundingClientRect(),dialog=document.querySelector('#accountCloudAccountDetails').getBoundingClientRect();return {name,tag:el.tagName,classes:el.className,bounds:r.toJSON(),ceiling:Math.max(0,head.bottom),floor:Math.min(innerHeight,dialog.bottom),clear:r.top>=Math.max(0,head.bottom)&&r.bottom<=Math.min(innerHeight,dialog.bottom),hit:[.2,.5,.8].map(f=>{const hit=document.elementFromPoint(r.x+r.width*f,r.y+r.height/2);return hit===el||el.contains(hit);})};});
  });
  for(const c of controls)assert.ok(c.clear&&c.hit.every(Boolean)&&(c.name!=='plan'||c.bounds.height>=44),JSON.stringify({state,width,control:c}));
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
  if(process.env.INVITATION_PROBE)console.log('CONTROL '+JSON.stringify({state,width,controls}));
  if(process.env.INVITATION_SCREENSHOTS){const path=dir+'/'+state+'-'+width+'.png';await page.screenshot({path,animations:'disabled'});shots.push({path,state,width,controls,ui:await page.evaluate(()=>({status:document.querySelector('#cloudInvitationPrerequisite')?.textContent,formHidden:document.querySelector('#cloudInvitationForm').classList.contains('hidden'),disabled:document.querySelector('#cloudInvitationEmail').disabled,managementHidden:document.querySelector('#cloudMemberManagement').classList.contains('hidden')}))});}
 }
 if(process.env.INVITATION_SCREENSHOTS)await writeFile(dir+'/manifest.json',JSON.stringify(shots,null,2));await page.setViewportSize({width:390,height:844});
}
async function open(options={}){
 const context=await browser.newContext({viewport:{width:390,height:844}});
 await context.route('https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.112.1/+esm',r=>r.fulfill({contentType:'text/javascript',body:'export const createClient=()=>window.invitationFixture.client;'}));
 await context.addInitScript(options=>{
  localStorage.setItem('regulaRusticaV5',JSON.stringify({schemaVersion:14,settings:{homesteadName:'Local untouched',onboarding:{version:1,completed:true,step:8}},records:[],tasks:[],people:[],documents:[],attachments:[],events:[],notes:[],ledger:[],ledgerAllocations:[],relationships:[],assignments:[],calendarEvents:[],yieldEntries:[],choreWindows:[]}));
  Object.defineProperty(navigator,'clipboard',{configurable:true,value:{async writeText(value){window.invitationFixture.copied=value;}}});
  const state=window.invitationFixture={role:'steward',plan:'standard',writes:[],revokes:[],reads:[],unrequestedMutations:[],queries:[],...options};
  const session={access_token:'synthetic-invitation-token',user:{id:'fixture-steward',email:'steward@example.test'}};state.session=session;
  state.client={auth:{async getSession(){return {data:{session:state.session},error:null};},onAuthStateChange(callback){state.callback=callback;return {data:{subscription:{unsubscribe(){}}}};}},
   from(table){state.queries.push(table);return {select(){return this;},eq(){return this;},is(){return this;},or(){return this;},order(){return this;},limit(){return this;},range(){return this;},async maybeSingle(){return {data:null,error:null};},async single(){return {data:{name:'Shared fixture',motto:'',location:'',logo_storage_path:null},error:null};},then(resolve,reject){return Promise.resolve({data:[],count:0,error:null}).then(resolve,reject);}};},
   async rpc(name,args){state.reads.push(name);if(name==='current_premium_entitlement'&&state.holdPremium)await new Promise(resolve=>state.releasePremium=resolve);
    if(name==='current_homestead_id')return {data:state.session?(state.homesteadId||'00000000-0000-4000-8000-000000000001'):null};
    if(name==='current_member_role'){if(state.roleCheckFailure==='throw')throw Error('Synthetic role lookup rejected');if(state.roleCheckFailure==='error')return {error:{message:'Synthetic role lookup unavailable'}};return {data:state.role};}
    if(name==='has_capability'){if(state.capabilityCheckFailure==='throw')throw Error('Synthetic capability lookup rejected');if(state.capabilityCheckFailure==='error')return {error:{message:'Synthetic capability lookup unavailable'}};return {data:state.role==='steward'&&state.hasManage!==false};}
    if(name==='current_premium_entitlement'){if(state.plan==='throw')throw Error('Fixture entitlement rejected');return state.plan==='error'?{data:null,error:{message:'Fixture entitlement unavailable'}}:{data:state.plan==='standard'?[]:[{plan_key:'premium',status:'active',ends_at:state.plan==='expired'?'2000-01-01T00:00:00Z':'2099-01-01T00:00:00Z'}],error:null};}
    if(name==='list_invitations')return {data:state.revokes.length?[]:[{invitation_id:'prior-invite',email:'existing@example.test',role:'guest',expires_at:'2099-01-01T00:00:00Z'}]};
    if(name==='revoke_invitation'){state.revokes.push(args);return {data:null,error:null};}
    if(name==='create_invitation'){state.writes.push(args);if(state.holdCreate)await new Promise(resolve=>state.releaseCreate=resolve);if(state.plan!=='active'||state.role!=='steward')return {error:{message:'Premium is required for Cloud Sync'}};return {data:[{raw_token:'synthetic-private-token'}],error:null};}
    state.unrequestedMutations.push({name,args});throw Error('Unrequested RPC '+name);
   }};
  state.refresh=next=>{Object.assign(state,next);state.callback('TOKEN_REFRESHED',state.session);};
 },options);
 const page=await context.newPage();const errors=[];page.on('pageerror',e=>errors.push(e.message));page.invitationErrors=errors;await page.goto(url);await page.waitForFunction(()=>window.REGULA_RUSTICA_CLOUD_CONTEXT&&window.RegulaRustica&&!document.querySelector('.device-storage-startup'));
 await page.evaluate(async()=>{const data=window.RegulaRusticaLocal.read();data.notes.push({id:'local-note',recordId:'local-record',title:'Ordinary local work',body:'Keep this local note',createdAt:'2026-11-17T00:00:00Z'});await window.RegulaRusticaLocal.write(data,'fixture');window.invitationFixture.localNotes=JSON.stringify(window.RegulaRusticaLocal.read().notes);});
 await page.locator('button[data-view=settings]:visible').click();await page.locator('[data-settings-category=cloud]').click();await page.locator('[data-account-cloud-open=accountCloudAccountDetails]').click();
 return {context,page};
}
async function localUnchanged(page){assert.deepEqual(page.invitationErrors,[],'no browser runtime errors');assert.deepEqual(await page.evaluate(()=>window.invitationFixture.unrequestedMutations),[],'no unrequested sync mutation RPCs');assert.equal(await page.evaluate(()=>JSON.stringify(window.RegulaRusticaLocal.read().notes)===window.invitationFixture.localNotes),true,'entitlement changes must preserve ordinary local work');}
const results=[];
try{
 for(const plan of ['standard','expired','error']){
  const {context,page}=await open({plan});
  if(process.env.INVITATION_BASELINE){assert.equal(await page.locator('#cloudInvitationForm').isVisible(),true);assert.equal(await page.locator('#cloudInvitationEmail').isDisabled(),false);await capture(page,`${plan}-steward`);console.log(`BASELINE exposed ${plan}`);await context.close();continue;}
  await capture(page,`${plan}-steward`);
  try{assert.equal(await page.locator('#cloudInvitationForm').isVisible(),false,`${plan}: prerequisite must precede invitation form`);assert.equal(await page.locator('#cloudInvitationEmail').isDisabled(),true);
   const text=await page.locator('#cloudInvitationPrerequisite').textContent();assert.match(text,plan==='error'?/could not be checked/:/Premium/);
   assert.equal(await page.locator('#cloudInvitationPlan').isVisible(),true);assert.equal(await page.locator('#cloudInvitationList button').isEnabled(),true,'existing revoke management remains available');
   const result=await page.evaluate(async()=>{try{await window.RegulaRusticaCloudAuth.createInvitation('direct@example.test','guest');return 'created';}catch(e){return e.message;}});assert.notEqual(result,'created');
   await page.evaluate(()=>document.querySelector('#cloudInvitationForm').dispatchEvent(new Event('submit',{bubbles:true,cancelable:true})));
   await page.waitForFunction(()=>!document.querySelector('#cloudSignOut').disabled);assert.equal(await page.evaluate(()=>window.invitationFixture.writes.length),0);
   page.once('dialog',d=>d.accept());await page.locator('#cloudInvitationList button').focus();await page.keyboard.press('Enter');await page.waitForFunction(()=>window.invitationFixture.revokes.length===1&&!document.querySelector('#cloudSignOut').disabled);
   assert.equal(await page.evaluate(()=>window.RegulaRusticaLocal.read().settings.homesteadName),'Shared fixture');
   await page.locator('#cloudInvitationPlan').focus();await page.keyboard.press('Enter');assert.equal(await page.locator('#accountCloudPremiumDetails').isVisible(),true);
   await localUnchanged(page);
   results.push({case:plan,status:'passed'});console.log(`PASS ${plan}: prerequisite, guarded direct submit, existing revoke, plan action`);
  }catch(e){results.push({case:plan,status:'failed',message:e.message});console.error(`FAIL ${plan}: ${e.stack}`);}finally{await context.close();}
 }
 if(process.env.INVITATION_BASELINE)process.exitCode=0;else {
 if(results.some(r=>r.status==='failed'))throw Error('Invitation prerequisite baseline assertions failed');
 const {context,page}=await open({plan:'active'});
 try{
  assert.equal(await page.locator('#cloudInvitationForm').isVisible(),true);await page.waitForFunction(()=>window.invitationFixture.queries.includes('notes'));assert.equal(await page.evaluate(()=>window.REGULA_RUSTICA_CLOUD_CONTEXT.session.access_token),'synthetic-invitation-token');await capture(page,'active-steward');
  await page.locator('#cloudInvitationEmail').fill('new@example.test');await page.locator('#cloudInvitationRole').focus();await page.keyboard.press('Home');await page.keyboard.press('ArrowDown');await page.keyboard.press('ArrowDown');await page.keyboard.press('Tab');assert.equal(await page.locator('#cloudRoleDescription').textContent(),'Read-only access.');
  await page.locator('#cloudInvitationForm button').focus();await page.keyboard.press('Enter');await page.waitForFunction(()=>!document.querySelector('#cloudInvitationResult').classList.contains('hidden'));
  assert.deepEqual(await page.evaluate(()=>window.invitationFixture.writes),[{invitation_email:'new@example.test',invitation_role:'guest'}]);
  await capture(page,'created-invitation');await page.locator('#cloudCopyInvitation').focus();await page.keyboard.press('Enter');await page.waitForFunction(()=>window.invitationFixture.copied);assert.match(await page.evaluate(()=>window.invitationFixture.copied),/synthetic-private-token/);
  await page.locator('#cloudInvitationEmail').fill('retained@example.test');
  await page.evaluate(()=>window.invitationFixture.refresh({plan:'expired'}));await page.waitForFunction(()=>document.querySelector('#cloudInvitationForm').classList.contains('hidden'));
  assert.equal(await page.locator('#cloudInvitationEmail').inputValue(),'retained@example.test');assert.equal(await page.locator('#cloudInvitationEmail').isDisabled(),true);
  await page.evaluate(()=>document.querySelector('#cloudInvitationForm').dispatchEvent(new Event('submit',{cancelable:true})));await page.waitForFunction(()=>!document.querySelector('#cloudSignOut').disabled);
  assert.equal(await page.evaluate(()=>window.invitationFixture.writes.length),1);
  await page.evaluate(()=>window.invitationFixture.refresh({plan:'active',holdPremium:true}));await page.waitForFunction(()=>typeof window.invitationFixture.releasePremium==='function');
  assert.equal(await page.locator('#cloudInvitationEmail').isDisabled(),true,'unknown refresh must fail closed');assert.notEqual(await page.evaluate(async()=>{try{await window.RegulaRusticaCloudAuth.createInvitation('pending@example.test','guest');return 'created';}catch(e){return e.message;}}),'created');await page.evaluate(()=>document.querySelector('#cloudInvitationForm').dispatchEvent(new Event('submit',{cancelable:true})));assert.equal(await page.evaluate(()=>window.invitationFixture.writes.length),1);
  await page.evaluate(()=>{window.invitationFixture.holdPremium=false;window.invitationFixture.releasePremium();});await page.waitForFunction(()=>!document.querySelector('#cloudInvitationEmail').disabled);
  assert.equal(await page.locator('#cloudInvitationEmail').inputValue(),'retained@example.test');
  await page.evaluate(()=>{window.invitationFixture.plan='error';});
  const failure=await page.evaluate(async()=>{try{await window.RegulaRusticaCloudAuth.createInvitation('stale@example.test','keeper');return 'created';}catch(e){return e.message;}});assert.notEqual(failure,'created');assert.equal(await page.evaluate(()=>window.invitationFixture.writes.length),1,'fresh entitlement failure blocks stale active form');
  assert.equal(await page.locator('#cloudInvitationEmail').isDisabled(),true);
  await page.evaluate(()=>window.invitationFixture.refresh({plan:'active',role:'guest'}));await page.waitForFunction(()=>window.REGULA_RUSTICA_CLOUD_CONTEXT.role==='guest');
  assert.equal(await page.locator('#cloudMemberManagement').isVisible(),false);assert.equal(await page.locator('#cloudInvitationEmail').inputValue(),'retained@example.test');
  await page.evaluate(()=>document.querySelector('#cloudInvitationForm').dispatchEvent(new Event('submit',{cancelable:true})));await page.waitForFunction(()=>!document.querySelector('#cloudSignOut').disabled);assert.equal(await page.evaluate(()=>window.invitationFixture.writes.length),1);
  await localUnchanged(page);console.log('PASS active: normal creation, Guest explanation, filled form refresh/role loss, unknown/error fail closed');
 }finally{await context.close();}
 for(const role of ['keeper','hand','guest']){const {context,page}=await open({plan:'active',role});try{assert.equal(await page.locator('#cloudMemberManagement').isVisible(),false);assert.equal(await page.locator('#cloudInvitationEmail').isDisabled(),true);assert.equal(await page.locator('#cloudRole').textContent(),role);const blocked=await page.evaluate(async()=>{try{await window.RegulaRusticaCloudAuth.createInvitation('no@example.test','steward');return false;}catch{return true;}});assert.equal(blocked,true);assert.equal(await page.evaluate(()=>window.invitationFixture.writes.length),0);await localUnchanged(page);if(role==='guest')await capture(page,'readonly-guest');console.log(`PASS ${role}: no administrative controls or direct-submit write`);}finally{await context.close();}}
 {const {context,page}=await open({plan:'throw'});try{assert.equal(await page.locator('#cloudInvitationEmail').isDisabled(),true);assert.match(await page.locator('#cloudInvitationPrerequisite').textContent(),/could not be checked/);assert.equal(await page.evaluate(()=>window.invitationFixture.writes.length),0);await localUnchanged(page);console.log('PASS rejected entitlement request: failclosed, local work retained');}finally{await context.close();}}
 for(const change of ['role','capability','session','homestead']){const {context,page}=await open({plan:'active'});try{
  await page.evaluate(change=>{const state=window.invitationFixture;if(change==='role')state.role='guest';if(change==='capability')state.hasManage=false;if(change==='session')state.session={user:{id:'different-user'}};if(change==='homestead')state.homesteadId='00000000-0000-4000-8000-000000000002';},change);
  assert.equal(await page.evaluate(async()=>{try{await window.RegulaRusticaCloudAuth.createInvitation('stale@example.test','keeper');return false;}catch{return true;}}),true);
  assert.equal(await page.evaluate(()=>window.invitationFixture.writes.length),0);assert.equal(await page.locator('#cloudInvitationEmail').isDisabled(),true);await localUnchanged(page);console.log(`PASS fresh ${change} preflight: stale active form cannot create`);
 }finally{await context.close();}}
 {const {context,page}=await open({plan:'active',holdCreate:true});try{
  await page.locator('#cloudInvitationEmail').fill('once@example.test');await page.locator('#cloudInvitationForm button').click();await page.waitForFunction(()=>typeof window.invitationFixture.releaseCreate==='function');
  await page.evaluate(()=>document.querySelector('#cloudInvitationForm').dispatchEvent(new Event('submit',{cancelable:true})));
  assert.match(await page.evaluate(async()=>{try{await window.RegulaRusticaCloudAuth.createInvitation('twice@example.test','guest');return 'created';}catch(e){return e.message;}}),/already being created/);
  assert.equal(await page.locator('#cloudInvitationEmail').isDisabled(),true);assert.equal(await page.locator('#cloudSignOut').isDisabled(),true);assert.equal(await page.evaluate(()=>window.invitationFixture.writes.length),1);
  await page.evaluate(()=>window.invitationFixture.releaseCreate());await page.waitForFunction(()=>!document.querySelector('#cloudInvitationResult').classList.contains('hidden')&&!document.querySelector('#cloudSignOut').disabled);assert.equal(await page.evaluate(()=>window.invitationFixture.writes.length),1);console.log('PASS held creation: DOM/API duplicates blocked, controls remain busy, exact one invitation');
  await page.evaluate(()=>{window.invitationFixture.releaseCreate=null;});await page.locator('#cloudInvitationEmail').fill('late@example.test');await page.locator('#cloudInvitationForm button').click();await page.waitForFunction(()=>typeof window.invitationFixture.releaseCreate==='function');
  await page.evaluate(()=>window.invitationFixture.refresh({role:'guest'}));await page.waitForFunction(()=>window.REGULA_RUSTICA_CLOUD_CONTEXT.role==='guest');
  await page.evaluate(()=>{window.invitationFixture.role='steward';window.invitationFixture.releaseCreate();});await page.waitForFunction(()=>!document.querySelector('#cloudSignOut').disabled);
  assert.equal(await page.locator('#cloudInvitationResult').isVisible(),false);assert.equal(await page.locator('#cloudMemberManagement').isVisible(),false);assert.notEqual(await page.locator('#cloudStatus').textContent(),'Private invitation created. Copy the link below.');await localUnchanged(page);console.log('PASS late creation response: no invitation link or success under changed context');
 }finally{await context.close();}}


 for(const authority of ['roleCheckFailure','capabilityCheckFailure'])for(const failureType of ['error','throw']){const {context,page}=await open({plan:'active'});try{
  await page.evaluate(({authority,failureType})=>{window.invitationFixture[authority]=failureType;},{authority,failureType});
  const message=await page.evaluate(async()=>{try{await window.RegulaRusticaCloudAuth.createInvitation('authority-unknown@example.test','guest');return 'created';}catch(e){return e.message;}});
  assert.notEqual(message,'created');assert.match(await page.locator('#cloudInvitationPrerequisite').textContent(),/Invitation access could not be checked/);assert.doesNotMatch(await page.locator('#cloudInvitationPrerequisite').textContent(),/Only a Homestead Steward|Premium is required|Standard/);assert.equal(await page.locator('#cloudInvitationPlan').isVisible(),false);assert.equal(await page.locator('#cloudInvitationEmail').isDisabled(),true);assert.equal(await page.locator('#cloudInvitationForm').isVisible(),false);assert.equal(await page.evaluate(()=>window.invitationFixture.writes.length),0);await localUnchanged(page);console.log('PASS fresh '+authority+' '+failureType+': unknown authority fails closed with verification guidance and no upgrade claim/Plan action');
 }finally{await context.close();}}

 for(const plan of ['error','throw']){const {context,page}=await open({plan:'active'});try{
  await page.locator('#cloudInvitationEmail').fill('fresh-failure@example.test');await page.locator('#cloudInvitationRole').selectOption('guest');
  const durableBefore=await page.evaluate(async()=>{await window.RegulaRusticaStorage.flush();return (await window.RegulaRusticaStorage.backend.readAll()).get('regulaRusticaV5');});
  await page.evaluate(plan=>{window.invitationFixture.plan=plan;},plan);
  const failure=await page.evaluate(async()=>{try{await window.RegulaRusticaCloudAuth.createInvitation('fresh-failure@example.test','guest');return 'created';}catch(e){return e.message;}});
  assert.match(failure,/Premium status could not be checked/);assert.doesNotMatch(failure,/Only a Homestead Steward|Premium is required/);
  assert.match(await page.locator('#cloudInvitationPrerequisite').textContent(),/Premium status could not be checked/);assert.equal(await page.locator('#cloudInvitationPlan').isVisible(),true);assert.equal(await page.locator('#cloudInvitationForm').isVisible(),false);assert.equal(await page.locator('#cloudInvitationEmail').isDisabled(),true);assert.equal(await page.locator('#cloudInvitationEmail').inputValue(),'fresh-failure@example.test');assert.equal(await page.locator('#cloudInvitationRole').inputValue(),'guest');assert.equal(await page.locator('#cloudInvitationList button').isEnabled(),true);
  await page.evaluate(()=>document.querySelector('#cloudInvitationForm').dispatchEvent(new Event('submit',{cancelable:true})));await page.waitForFunction(()=>!document.querySelector('#cloudSignOut').disabled);assert.equal(await page.evaluate(()=>window.invitationFixture.writes.length),0);
  assert.equal(await page.evaluate(async()=>{await window.RegulaRusticaStorage.flush();return (await window.RegulaRusticaStorage.backend.readAll()).get('regulaRusticaV5');}),durableBefore);await localUnchanged(page);
  if(plan==='error')await capture(page,'fresh-error-steward');
  await page.locator('#cloudInvitationPlan').focus();await page.keyboard.press('Enter');assert.equal(await page.locator('#accountCloudPremiumDetails').isVisible(),true);
  console.log('PASS fresh '+plan+' Premium failure: verified Steward guidance/Plan/revoke retained, creation denied, durable bytes and zero mutation RPC preserved');
 }finally{await context.close();}}

 for(const change of ['session','homestead']){const {context,page}=await open({plan:'active',holdCreate:true});try{
  await page.locator('#cloudInvitationEmail').fill('late-context@example.test');await page.locator('#cloudInvitationForm button').click();await page.waitForFunction(()=>typeof window.invitationFixture.releaseCreate==='function');
  await page.evaluate(change=>{const state=window.invitationFixture;state.refresh(change==='session'?{session:{access_token:'different-synthetic-token',user:{id:'different-user',email:'different@example.test'}}}:{homesteadId:'00000000-0000-4000-8000-000000000002'});},change);
  await page.waitForFunction(change=>change==='session'?window.REGULA_RUSTICA_CLOUD_CONTEXT.session.user.id==='different-user':window.REGULA_RUSTICA_CLOUD_CONTEXT.homesteadId.endsWith('2'),change);
  await page.evaluate(()=>window.invitationFixture.releaseCreate());await page.waitForFunction(()=>!document.querySelector('#cloudSignOut').disabled);
  assert.equal(await page.locator('#cloudInvitationResult').isVisible(),false);assert.equal(await page.locator('#cloudInvitationLink').inputValue(),'');assert.notEqual(await page.locator('#cloudStatus').textContent(),'Private invitation created. Copy the link below.');await localUnchanged(page);console.log('PASS late '+change+' response: no private link or success');
 }finally{await context.close();}}
 {const {context,page}=await open({plan:'standard'});try{
  await page.locator('#accountCloudAccountDetails [data-account-cloud-close]').click();await page.locator('#settingCloud .settings-back').click();await page.locator('[data-settings-category=identity]').click();await page.locator('#homesteadName').fill('Pending local invitation identity');await page.locator('#homesteadMotto').fill('Pending motto');await page.locator('#saveHomesteadIdentity').click();await page.waitForFunction(()=>document.querySelector('#homesteadForm').getAttribute('aria-busy')==='false');
  const saved=await page.evaluate(()=>JSON.stringify(window.RegulaRusticaLocal.read().settings));assert.ok(await page.evaluate(()=>window.RegulaRusticaLocal.read().settings.identityPending.homesteads['00000000-0000-4000-8000-000000000001']));
  for(const next of [{plan:'error'},{plan:'expired'},{plan:'active'},{plan:'active',role:'guest'}]){await page.evaluate(next=>window.invitationFixture.refresh(next),next);await page.waitForFunction(next=>window.REGULA_RUSTICA_CLOUD_CONTEXT.role===(next.role||'steward')&&(next.plan==='active'?window.REGULA_RUSTICA_CLOUD_CONTEXT.premium?.ends_at?.startsWith('2099'):next.plan==='expired'?window.REGULA_RUSTICA_CLOUD_CONTEXT.premium?.ends_at?.startsWith('2000'):!window.REGULA_RUSTICA_CLOUD_CONTEXT.premium),next);assert.equal(await page.evaluate(()=>JSON.stringify(window.RegulaRusticaLocal.read().settings)),saved);await localUnchanged(page);}
  console.log('PASS saved pending local identity/settings preserved through error, expiry, Premium refresh and role loss');
 }finally{await context.close();}}

}
}finally{await browser.close();await new Promise(resolve=>server.close(resolve));}
