import assert from 'node:assert/strict';
import test from 'node:test';
import { createPeerModelFixture } from './opencode-peer-model-fixture.ts';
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
