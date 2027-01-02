import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { lstat, mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createPeerModelFixture } from './opencode-peer-model-fixture.ts';
import { DEFAULT_HOST_OPENCODE_V1_INSTALL_VERSION } from '../../src/features/opencode-runtime-installer/core/domain/hostBootstrapVersion.ts';
import { readPeerInstalledSelection } from './opencode-native-desktop-environment.ts';
const nonce='57d2b81b-c0c0-4921-be92-968a2d0b7739', teamName='test-host-peer', seed='TEST-seed';
function fixture() {
  const candidates=new Map([[nonce,{from:'alice',to:'bob'}]]), actions=new Map(), seedReports=new Map(), observations=new Map();
  const model=createPeerModelFixture({protocol:'host',teamName,candidates,actions,seedReports,observations});
  const request=(actor,text,continuation=[])=>({tools:[{type:'function',function:{name:'team_message_send'}}],messages:[
    {role:'system',content:`You are ${actor}, member of team ${teamName}. Work in /TEST. Use the team MCP tools for shared tasks and messages.`},
    {role:'user',content:text},...continuation]});
  const human=`Message context: ${JSON.stringify({from:'user',to:'alice',messageId:seed,actionMode:'do'})}\n\nPEER_SEED:alice:bob:${nonce}`;
  const result=(decision,from,messageId)=>({role:'tool',tool_call_id:decision.id,content:JSON.stringify({
    schemaVersion:1,commandId:decision.input.commandId,phase:'completed',binding:{teamName},
    command:{commandId:decision.input.commandId,operation:'message.send',payload:{to:decision.input.to,text:decision.input.text}},
    effects:{messageId,deliveryId:'delivery-'+messageId},result:{messageId,message:{messageId,from,to:decision.input.to,text:decision.input.text}},
  })});
  return {model,request,human,result,candidates,actions,seedReports,observations};
}
test('Host peer fixture uses actual member identity and strict native message_send receipt',async()=>{
  const f=fixture(), sent=await f.model(f.request('alice',f.human));
  assert.equal(sent?.name,'team_message_send');
  assert.deepEqual(Object.keys(sent.input).sort(),['commandId','text','to']);
  assert.equal(f.candidates.get(nonce).seedMessageId,seed);
  const report=await f.model(f.request('alice',f.human,[f.result(sent,'alice','challenge')]));
  assert.equal(report?.input?.to,'user');
  await f.model(f.request('alice',f.human,[f.result(sent,'alice','challenge'),f.result(report,'alice','report')]));
  const ack=await f.model(f.request('bob','CHALLENGE:'+nonce));
  assert.equal(ack?.input?.to,'alice');
  await f.model(f.request('bob','CHALLENGE:'+nonce,[f.result(ack,'bob','ack')]));
  const done=await f.model(f.request('alice','ACK:'+nonce));
  assert.equal(done?.text,''); assert.equal(f.actions.size,2); assert.equal(f.seedReports.size,1);
  assert.equal(f.observations.get('ack:'+nonce)?.messageId,'ack');
  assert.equal(f.seedReports.get('seed-report:'+nonce)?.sourceMessageId,seed);
});
test('Host peer fixture refuses foreign actor and unsolicited challenge',async()=>{
  const f=fixture();
  for(const [actor,text] of [['bob',f.human],['bob','CHALLENGE:'+nonce],['alice','ACK:'+nonce]]) {
    const value=await f.model(f.request(actor,text));
    assert.match(value?.id??'',/^rejected_/); assert.equal(value?.name,undefined);
  }
  assert.equal(f.actions.size,0);
});
test('Host peer fixture never treats failed or mismatched tool results as delivery',async()=>{
  for(const mutate of [row=>{row.phase='held';},row=>{row.commandId='other';},row=>{row.result.message.from='bob';}]){
    const f=fixture(), sent=await f.model(f.request('alice',f.human)); assert.ok(sent?.name);
    const result=f.result(sent,'alice','challenge'), raw=JSON.parse(result.content); mutate(raw); result.content=JSON.stringify(raw);
    const value=await f.model(f.request('alice',f.human,[result]));
    assert.match(value?.id??'',/^rejected_/); assert.equal(f.actions.size,0); assert.equal(f.seedReports.size,0);
  }
});

test('Host early delivery waits only for the exact issued send and wakes on failure',async()=>{
  for(const fail of [false,true]) {
    const f=fixture(), sent=await f.model(f.request('alice',f.human));
    const early=f.model(f.request('bob','CHALLENGE:'+nonce)); let settled=false;
    void early.then(()=>{settled=true;}); await Promise.resolve(); assert.equal(settled,false);
    const result=f.result(sent,'alice','challenge');
    if(fail) {const raw=JSON.parse(result.content);raw.phase='held';result.content=JSON.stringify(raw);}
    await f.model(f.request('alice',f.human,[result]));
    const decision=await early;
    if(fail) assert.match(decision.id,/^rejected_/); else assert.equal(decision.input.text,'ACK:'+nonce);
  }
});
test('Host duplicate uncertain send does not produce a second native tool call',async()=>{
  const f=fixture(); await f.model(f.request('alice',f.human));
  const second=await f.model(f.request('alice',f.human));
  assert.equal(second.name,undefined); assert.equal(f.actions.size,0);
});

import { hasCommittedHostPeerRead } from './opencode-peer-read-proof.ts';
function committedAck() {
  const binding={backendId:'TEST-backend',teamId:'TEST-team',runId:'TEST-run',memberId:'TEST-alice',generation:'1'};
  const message={from:'bob',to:'alice',text:'ACK:'+nonce,messageId:'ack',read:false};
  const command={schemaVersion:1,phase:'completed',commandId:'TEST-ack',binding:{teamName,teamId:binding.teamId,backendId:binding.backendId},deliveryBinding:binding,
    command:{commandId:'TEST-ack',operation:'message.send',payload:{to:'alice',text:message.text}},
    effects:{messageId:'ack',deliveryId:'delivery-ack'},result:{messageId:'ack',message}};
  const intent={binding,deliveryId:'delivery-ack',inputId:'delivery-ack',messageId:'ack',content:message.text};
  const input={intent,fingerprint:'TEST-fingerprint',operationRef:'TEST-native-operation',phase:'terminal',terminal:'succeeded'};
  const delivery={...intent,schemaVersion:1,phase:'admitted',commandId:'TEST-ack',runtimeReceipt:{schemaVersion:1,binding,
    inputId:intent.inputId,phase:'admitted',fingerprint:input.fingerprint,operationRef:input.operationRef}};
  return {original:{binding,sessionRef:'TEST-native-session'},session:{binding,sessionRef:'TEST-native-session',inputs:[input]},
    message,command,delivery,observation:{kind:'ack',actor:'alice',nonce,messageId:'ack'},candidate:{from:'alice',to:'bob',seedMessageId:seed},nonce,
    senderAction:{kind:'ack',nonce,completedToolResult:true,commandId:'TEST-ack',messageId:'ack',from:'bob',to:'alice',text:message.text,receipt:command}};
}
test('Host committed peer read requires original physical message, native session and successful input',()=>{
  const value=committedAck(); assert.equal(hasCommittedHostPeerRead(value),true);
  for(const mutate of [v=>{v.session.sessionRef='other';},v=>{v.session.binding={...v.session.binding,generation:'2'};},
    v=>{v.delivery.phase='pending';},v=>{v.session.inputs[0].phase='claimed';},v=>{v.session.inputs[0].terminal='failed';},
    v=>{v.observation.messageId='other';},v=>{v.senderAction.completedToolResult=false;},v=>{v.message={...v.message,text:'ACK:foreign'};},
    v=>{v.delivery.runtimeReceipt.operationRef='other';},v=>{v.session.inputs.push(structuredClone(v.session.inputs[0]));}]) {
    const invalid=structuredClone(committedAck());mutate(invalid);assert.equal(hasCommittedHostPeerRead(invalid),false);
  }
});
test('Host peer proof compares public tool receipts without internal attribution',()=>{
  const value=committedAck(), publicReceipt=structuredClone(value.command);
  value.command={...value.command,nativeInputSource:{kind:'host-recovery',binding:{teamName},inputId:'ack'}};
  value.senderAction.receipt=publicReceipt;
  assert.equal(hasCommittedHostPeerRead(value),true);
  const human=committedAck(), text='PEER_SEED:alice:bob:'+nonce;
  human.message={...human.message,messageId:seed,from:'user',text};
  human.command={...human.command,commandId:'TEST-human',command:{commandId:'TEST-human',operation:'message.send',payload:{to:'alice',text}},
    effects:{messageId:seed,deliveryId:'delivery-seed'},result:{messageId:seed,message:human.message}};
  human.senderAction.receipt=structuredClone(human.command);
  human.command.nativeInputSource={kind:'host-recovery',binding:{teamName},inputId:'delivery-seed'};
  const intent={...human.delivery,inputId:'delivery-seed',deliveryId:'delivery-seed',messageId:seed,content:text};
  human.delivery={...intent,commandId:'TEST-human',runtimeReceipt:{...human.delivery.runtimeReceipt,inputId:'delivery-seed'}};
  human.session.inputs=[{...human.session.inputs[0],intent}];human.observation={kind:'seed',actor:'alice',nonce,messageId:seed};
  const report={messageId:'report',from:'alice',to:'user',text:`Sent the requested peer challenge CHALLENGE:${nonce} to bob.`,read:false};
  human.replyCommand={schemaVersion:1,phase:'completed',commandId:'TEST-report',command:{commandId:'TEST-report',operation:'message.send',payload:{to:'user',text:report.text}},
    effects:{messageId:'report'},result:{messageId:'report',message:report}};
  human.replyAction={kind:'seed-report',nonce,completedToolResult:true,commandId:'TEST-report',sourceMessageId:seed,from:'alice',to:'user',text:report.text,messageId:'report',receipt:structuredClone(human.replyCommand)};
  human.replyCommand.nativeInputSource={kind:'host-recovery',binding:{teamName},inputId:'report'};
  human.replies=[report];assert.equal(hasCommittedHostPeerRead(human),true);
});
test('Host human reply proof is correlated to its exact original seed command, not a visible old response',()=>{
  const value=committedAck(), text='PEER_SEED:alice:bob:'+nonce;
  value.message={...value.message,messageId:seed,from:'user',text};
  value.command={...value.command,commandId:'TEST-human',command:{commandId:'TEST-human',operation:'message.send',payload:{to:'alice',text}},
    effects:{messageId:seed,deliveryId:'delivery-seed'},result:{messageId:seed,message:value.message}};
  const intent={...value.delivery,inputId:'delivery-seed',deliveryId:'delivery-seed',messageId:seed,content:text};
  value.delivery={...intent,commandId:'TEST-human',runtimeReceipt:{...value.delivery.runtimeReceipt,inputId:'delivery-seed'}};
  value.session.inputs=[{...value.session.inputs[0],intent}];value.observation={kind:'seed',actor:'alice',nonce,messageId:seed};
  const report={messageId:'report',from:'alice',to:'user',text:`Sent the requested peer challenge CHALLENGE:${nonce} to bob.`,read:false};
  value.replyCommand={schemaVersion:1,phase:'completed',commandId:'TEST-report',command:{commandId:'TEST-report',operation:'message.send',payload:{to:'user',text:report.text}},
    effects:{messageId:'report'},result:{messageId:'report',message:report}};
  value.replyAction={kind:'seed-report',nonce,completedToolResult:true,commandId:'TEST-report',sourceMessageId:seed,from:'alice',to:'user',text:report.text,messageId:'report',receipt:value.replyCommand};
  value.replies=[report]; assert.equal(hasCommittedHostPeerRead(value),true);
  value.replyAction.sourceMessageId='other-seed';assert.equal(hasCommittedHostPeerRead(value),false);
  value.replyAction.sourceMessageId=seed;value.replies.push(report);assert.equal(hasCommittedHostPeerRead(value),false);
});

async function selectedHostFiles(t) {
  const root=await mkdtemp(path.join(os.tmpdir(),'TEST-peer-selection-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const host=path.join(root,'agent-backend/host'),store=path.join(host,'store');
  await mkdir(path.join(store,'runtime-sources'),{recursive:true});
  const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
  const json=async(file,value)=>{const bytes=JSON.stringify(value);await writeFile(file,bytes);return hash(bytes);};
  const binary=path.join(root,'TEST-native-never-executed'),nativeBytes='TEST fixture bytes, not a native runtime';
  await writeFile(binary,nativeBytes);const info=await lstat(binary,{bigint:true});
  const pin={path:binary,sha256:hash(nativeBytes),device:String(info.dev),inode:String(info.ino),size:String(info.size)};
  const ownerRef={ownerId:'TEST-owner',revision:'TEST-owner-revision'},profileId='TEST-profile';
  const executable={path:pin.path,sha256:pin.sha256};
  const profile={owner:{...ownerRef,storageRoot:store,profileId,nodeSha256:'a'.repeat(64),hostEntrySha256:'b'.repeat(64)},
    runtime:{providerTemplates:[{provider:'opencode',protocolRevision:'1.19.4',executable}]},
    management:[{provider:'opencode',profileId:'TEST-management',configRevision:'TEST-config',executable}]};
  const profilePath=path.join(host,'profile.json'),descriptorPath=path.join(host,'descriptor.json'),pointerPath=path.join(host,'current-selection.json');
  const descriptor={defaultOwner:ownerRef,owners:[{...ownerRef,storageRoot:store,profile:{profileId,
    nodeExecutable:'/TEST/staged-node',nodeSha256:'a'.repeat(64),hostEntry:'/TEST/host.js',hostEntrySha256:'b'.repeat(64),
    env:{LEGACY_AGENT_HOST_PROFILE_PATH:profilePath,LEGACY_AGENT_HOST_PROFILE_SHA256:''}}}],
    management:[{owner:ownerRef,runtimeId:'opencode',contextId:'local',projectPath:null,profileId:'TEST-management',configRevision:'TEST-config'}]};
  const publish=async()=>{descriptor.owners[0].profile.env.LEGACY_AGENT_HOST_PROFILE_SHA256=await json(profilePath,profile);
    await json(pointerPath,{version:1,descriptor:{path:descriptorPath,sha256:await json(descriptorPath,descriptor)}});};
  await publish();
  const status={installed:true,state:'ready',nativeGeneration:'v1',source:'captured-host',sourceRevision:'c'.repeat(64)};
  return {root,host,store,pin,status,profile,descriptor,pointerPath,profilePath,publish,json};
}
test('peer source file witness preserves the exact installed pin when captured status omits installer fields',async t=>{
  const f=await selectedHostFiles(t),proof=await readPeerInstalledSelection(f.root,f.pin,f.status);
  assert.equal(proof.owner.ownerId,'TEST-owner');assert.equal(proof.publication,null);await proof.assertCurrent();
  await f.json(f.pointerPath,{version:1,descriptor:{path:f.profilePath,sha256:'f'.repeat(64)}});
  await assert.rejects(proof.assertCurrent(),/digest changed/);
});
test('peer source file witness admits only the expected default Host V1 pin',async t=>{
  const f=await selectedHostFiles(t),expected=DEFAULT_HOST_OPENCODE_V1_INSTALL_VERSION;
  await assert.rejects(readPeerInstalledSelection(f.root,f.pin,f.status,expected),/Original installed V1 protocol changed/);
  f.profile.runtime.providerTemplates[0].protocolRevision=expected;
  await f.publish();
  const proof=await readPeerInstalledSelection(f.root,f.pin,f.status,expected);
  assert.equal(proof.version,expected);await proof.assertCurrent();
  await assert.rejects(readPeerInstalledSelection(f.root,f.pin,{...f.status,version:'1.19.4'},expected));
});
test('peer source file witness keeps the V1 template pin and refuses management protocol metadata',async t=>{
  for(const target of ['template','management']) {
    const f=await selectedHostFiles(t);
    if(target==='template')f.profile.runtime.providerTemplates[0].protocolRevision='1.18.35';
    else f.profile.management[0].protocolRevision='1.19.4';
    await f.publish();
    await assert.rejects(readPeerInstalledSelection(f.root,f.pin,f.status),
      target==='template'?/Original installed V1 protocol changed/:/Original V1 management protocol must be absent/);
  }
});
test('peer source file witness refuses foreign owner, wrong digest and changed installed pin',async t=>{
  for(const kind of ['owner','digest','pin']) {
    const f=await selectedHostFiles(t);
    if(kind==='owner'){f.profile.owner.ownerId='FOREIGN';await f.publish();}
    if(kind==='digest')await f.json(f.pointerPath,{version:1,descriptor:{path:path.join(f.host,'descriptor.json'),sha256:'f'.repeat(64)}});
    if(kind==='pin')f.pin={...f.pin,sha256:'e'.repeat(64)};
    await assert.rejects(readPeerInstalledSelection(f.root,f.pin,f.status),
      kind==='owner'?/owner changed/:kind==='digest'?/digest changed/:/native pin changed/);
  }
});
test('peer source file witness refuses replacement of the original pointer by identical bytes',async t=>{
  const f=await selectedHostFiles(t),proof=await readPeerInstalledSelection(f.root,f.pin,f.status);
  const replacement=f.pointerPath+'.replacement';
  await writeFile(replacement,await readFile(f.pointerPath));await rename(replacement,f.pointerPath);
  await assert.rejects(proof.assertCurrent(),/Original Host file identity changed/);
});
test('peer source file witness requires the current publication and retains an originally absent index',async t=>{
  const f=await selectedHostFiles(t),proof=await readPeerInstalledSelection(f.root,f.pin,f.status);
  const {runtimeSourceFamilyAddress}=await import('../../packages/legacy-agent-host/dist/composition/runtimeSourceContracts.js');
  const {runtimeDigest}=await import('../../packages/legacy-agent-host/dist/runtime/identity.js');
  const {sourceId}=runtimeSourceFamilyAddress({version:1,kind:'desktop',owner:{ownerId:'TEST-owner',profileId:'TEST-profile',storageRoot:f.store},
    slot:{runtimeId:'opencode',contextId:'local',projectPath:null}});
  const revision='d'.repeat(64),commandId='TEST-source',index={schemaVersion:2,current:[{sourceId,revision,commandId}],records:[{
    revision,commandId,grant:{targetId:sourceId,ownerId:'TEST-owner',ownerRevision:'TEST-owner-revision',runtimeId:'opencode',
      contextId:'local',projectPath:null,profileId:'TEST-management',configRevision:'TEST-config'},candidate:{executable:{path:f.pin.path,sha256:f.pin.sha256}}}]};
  await f.json(path.join(f.store,'runtime-sources/index.json'),{...index,digest:runtimeDigest(index)});
  await assert.rejects(proof.assertCurrent(),/absent source index/);
  await assert.rejects(readPeerInstalledSelection(f.root,f.pin,f.status),/current publication/);
  const current=await readPeerInstalledSelection(f.root,f.pin,{...f.status,sourceRevision:revision});assert.equal(current.publication,revision);
  index.current=[];await f.json(path.join(f.store,'runtime-sources/index.json'),{...index,digest:runtimeDigest(index)});
  await assert.rejects(readPeerInstalledSelection(f.root,f.pin,{...f.status,sourceRevision:revision}),/Historical publication/);
});
