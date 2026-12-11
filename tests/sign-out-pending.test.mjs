import assert from 'node:assert/strict';
import test from 'node:test';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';
import {pendingWorkSnapshot} from '../sync/pending-work.mjs';
const clean=()=>({homesteadId:'home',initialSyncCompleted:true,outbox:[],conflicts:[],entities:{'records:record':{cloudVersion:1}}});
const data=()=>({records:[{id:'record'}],settings:{},attachments:[]});
test('pending inspection uses queue, blocked dependencies and unresolved conflicts without mutation',()=>{const state=clean(),local=data();state.outbox=[{id:'operation',table:'records',localId:'record',status:'dependency'},{status:'retryable'}];state.conflicts=[{status:'unresolved'},{status:'resolved'}];const before=JSON.stringify({state,local});const result=pendingWorkSnapshot(state,local,'home');assert.equal(result.queued,2);assert.equal(result.blocked,2);assert.equal(result.conflicts,1);assert.equal(result.hasPending,true);assert.equal(JSON.stringify({state,local}),before);assert.equal(Object.isFrozen(result),true);});
test('known legacy entity version is shared but unmapped local entries and uncommitted storage are warned',()=>{const state=clean(),local=data();assert.equal(pendingWorkSnapshot(state,local,'home').hasPending,false);local.records.push({id:'unshared'});assert.equal(pendingWorkSnapshot(state,local,'home').localEntries,1);local.records.pop();assert.equal(pendingWorkSnapshot(state,local,'home',{uncommitted:true}).hasPending,true);state.initialSyncCompleted=false;assert.equal(pendingWorkSnapshot(state,local,'home').localEntries,1);});
test('pending identity is scoped by own Homestead entries and other work is acknowledged',()=>{const local=data();local.settings.identityPending={version:1,homesteads:{home:{},other:{}}};assert.equal(pendingWorkSnapshot(clean(),local,'home').identity,1);assert.equal(pendingWorkSnapshot(clean(),local,'home').otherHomestead,true);local.settings.identityPending.homesteads={};assert.equal(pendingWorkSnapshot(clean(),local,'constructor').identity,0);});
test('uploads and pending remote deletions remain known work, deleted local-only files do not',()=>{const local=data();local.attachments=[{id:'upload',syncState:'local'},{id:'uploaded',syncState:'synced',storagePath:'remote/file'},{id:'remove',deletedAt:'now',storagePath:'remote/remove',syncState:'pending'},{id:'local-deleted',deletedAt:'now'}];assert.equal(pendingWorkSnapshot(clean(),local,'home').attachments,2);});
test('unknown state fails safe without claiming a clean device',()=>{assert.deepEqual(pendingWorkSnapshot(null,data(),'home'),{hasPending:true,unknown:true});assert.deepEqual(pendingWorkSnapshot(clean(),null,'home'),{hasPending:true,unknown:true});});

test('malformed collections, queue entries and identity state cannot report clean',()=>{
  for(const value of [null,{},'bad']) { const state=clean();state.outbox=value;assert.equal(pendingWorkSnapshot(state,data(),'home').unknown,true); }
  for(const change of [local=>local.records={},local=>local.attachments=[null],local=>local.settings.identityPending={version:2,homesteads:{}}]){const local=data();change(local);assert.equal(pendingWorkSnapshot(clean(),local,'home').unknown,true);}
});
test('identity and entity lookups ignore inherited keys and count hostile own keys',()=>{
  const local=data(),state=clean();local.settings.identityPending={version:1,homesteads:Object.create({home:{}})};
  assert.equal(pendingWorkSnapshot(state,local,'home').identity,0);
  Object.defineProperty(local.settings.identityPending.homesteads,'__proto__',{value:{},enumerable:true});
  assert.equal(pendingWorkSnapshot(state,local,'__proto__').identity,1);
  state.entities=Object.create({'records:record':{cloudVersion:8}});
  assert.equal(pendingWorkSnapshot(state,local,'home').localEntries,1);
});
test('failed, retryable, blocked and dependency operations retain all identities during repeated frozen inspection',()=>{
  const state=clean(),local=data();state.outbox=['failed','retryable','blocked','dependency','pending'].map((status,index)=>({id:'op-'+index,idempotencyKey:'key-'+index,table:'records',localId:'record',status}));
  const before=structuredClone({state,local});for(let i=0;i<3;i++)assert.equal(pendingWorkSnapshot(state,local,'home').blocked,4);
  assert.deepEqual({state,local},before);
});
test('uncommitted writes remain explicit even when state is unknown',()=>{
  const result=pendingWorkSnapshot(null,data(),'home',{uncommitted:true});assert.equal(result.uncommitted,true);assert.equal(result.unknown,true);assert.equal(result.hasPending,true);
});
test('late reminder enrollment lookup cannot delete under changed cleanup authority',async()=>{const source=await readFile(new URL('../chore-push-client.mjs',import.meta.url),'utf8');const body=source.slice(source.indexOf('window.RegulaRusticaChorePushPrepare ='),source.indexOf('async function refresh()'));let allowed=true,release,lookups=0,deletes=0;const pending=new Promise(resolve=>release=resolve);const window={};const client={from(){return {delete(){deletes++;return this;},eq(){return Promise.resolve({error:null});}};}};vm.runInNewContext(body,{window,supported:()=>true,context:()=>({session:{},client}),localStorage:{getItem:()=> 'existing-device'},deviceKey:'key',navigator:{serviceWorker:{getRegistration:async()=>({pushManager:{getSubscription:async()=>null}})}},ownRow:async()=>{lookups++;return pending;},console});const completion=window.RegulaRusticaChorePushDisable({isCurrent:()=>allowed});while(!lookups)await new Promise(resolve=>setImmediate(resolve));allowed=false;release({id:'old-enrollment'});await completion;assert.equal(deletes,0);});
