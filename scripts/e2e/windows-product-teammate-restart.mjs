#!/usr/bin/env node
// Product-driven Windows teammate E2E through the ordinary Host Desktop UI.
// The real official SDK and Windows broker use a local controlled model; no paid vendor inference.
import assert from 'node:assert/strict';
import {spawn,spawnSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {createServer} from 'node:net';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {prepareNativeDesktopEnvironment} from './opencode-native-desktop-environment.ts';
import {startGroupChatModelServer} from './group-chat-model-server.ts';
import {CdpClient} from './comment-notification/cdp.mjs';
import {readAppLogCensus,readCreateCheckDiagnostics} from './opencode-diagnostics/real-runtime-diagnostics.mjs';
import {processes, ownedTree, sameIdentity, powershell} from './opencode-diagnostics/platform.mjs';
import { windowsNativeToolchainEnvironment } from './opencode-diagnostics/windows-build-environment.mjs';
import {createWindowsProductHostUi, readWindowsHostMemberGeneration,
readWindowsHostRestartGeneration,isRetryableWindowsHostRead} from './windows-product-host-ui.ts';
import {captureWindowsNativeActor, nativeIdentityCommand,
readDefaultWindowsHostSelection, readWindowsHostStartupFailure} from './windows-product-native-identity.mjs';
assert.equal(process.platform,'win32','Native Windows runner required');
const repo=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..');
const f=await prepareNativeDesktopEnvironment();
const out=process.env.WINDOWS_PRODUCT_CONSOLE_EVIDENCE||path.join(os.tmpdir(),'windows-product-console-'+randomUUID());
await mkdir(out,{recursive:true});
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const literal=value=>JSON.stringify(value);
const quoted=value=>"'"+value.replaceAll("'","''")+"'";
const token='WIN_TOOL_'+randomUUID().replaceAll('-','');
const psFile=path.join(f.projectPath,'owned-tool.ps1');
const proofFile=path.join(f.projectPath,'owned-tool.json');
await writeFile(psFile,[
"$ErrorActionPreference='Stop'",
'Set-Location -LiteralPath '+quoted(f.projectPath),
'$cmd=(& cmd.exe /d /s /c "echo owned-cmd").Trim()',
"if($LASTEXITCODE -ne 0 -or $cmd -ne 'owned-cmd'){throw 'cmd failed'}",
'$git=(& git.exe --version).Trim()',
"if($LASTEXITCODE -ne 0 -or !$git.StartsWith('git version')){throw 'git failed'}",
"Add-Type -TypeDefinition 'using System; using System.Runtime.InteropServices; public static class CProof { [DllImport(\"kernel32.dll\")] public static extern IntPtr GetConsoleWindow(); [DllImport(\"user32.dll\")] public static extern bool IsWindowVisible(IntPtr p); }'",
'$h=[CProof]::GetConsoleWindow()',
'$visible=$h -ne [IntPtr]::Zero -and [CProof]::IsWindowVisible($h)',
'$proof=@{token='+quoted(token)+';pid=$PID;cmd=$cmd;git=$git;visible=$visible;launchedAt=(Get-Date).ToUniversalTime().ToString("o")}',
'$receiptTemp = '+quoted(proofFile+'.partial'),
'[IO.File]::WriteAllText($receiptTemp,($proof|ConvertTo-Json -Compress))',
// Publish only complete JSON; the reader polls for the final path.
'[IO.File]::Move($receiptTemp,'+quoted(proofFile)+')',
// Block well beyond the bounded Stop+retirement window; only product Stop may retire this tool.
'while ($true) { Start-Sleep -Seconds 30 }'
].join('\r\n')+'\r\n');
const command='powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "'+psFile.replaceAll('"','')+'"';
let toolRequests=0;
let toolsAvailable=[];
let protocolFailure;
const identityRequests=new Map(), identityProofs=new Set();
const contentText=value=>typeof value==='string'?value:Array.isArray(value)?value
  .map(part=>typeof part?.text==='string'?part.text:typeof part?.content==='string'?part.content:'').join('\n'):'';
const model=await startGroupChatModelServer(path.join(f.root,'model.ndjson'),body=>{
  const messages=Array.isArray(body.messages)?body.messages:[];
  const text=messages.filter(message=>message?.role==='user').map(message=>contentText(message.content)).join('\n');
  const identity=[...text.matchAll(/WIN_NATIVE_TOOL:identity:([a-f0-9-]{36})/g)].at(-1)?.[1];
  if(!text.includes(token)&&!identity)return undefined;
  const names=(Array.isArray(body.tools)?body.tools:[]).map(x=>String(x.function?.name??x.name??''));
  toolsAvailable=names.slice(0,90);
  const bash=names.find(name=>/^(?:Bash|bash|shell|functions\.shell)$/.test(name));
  if(!bash){protocolFailure='Original SDK did not expose its native Bash tool';return {id:'no-tool',text:'NO_SHELL_TOOL'};}
  if(text.includes(token)){
    if(toolRequests++===0)return {id:'toolu_'+randomUUID().replaceAll('-',''),name:bash,
      input:{command,description:'Isolated product Windows console verification',timeout:600000}};
    return {id:'done_'+randomUUID().replaceAll('-',''),text:'OWNED_TOOL_DISPATCHED'};
  }
  const request=identityRequests.get(identity);
  if(!request){protocolFailure='Unowned native identity directive';return {id:'unowned',text:'No owned action'};}
  const toolResult=messages.flatMap(message=>{
    if(message?.role==='tool'&&message.tool_call_id===request.toolId)
      return [{text:contentText(message.content),error:message.is_error===true}];
    return Array.isArray(message?.content)?message.content
      .filter(part=>part?.type==='tool_result'&&part.tool_use_id===request.toolId)
      .map(part=>({text:contentText(part.content),error:part.is_error===true})):[];
  }).at(-1);
  if(toolResult){
    if(toolResult.error||!toolResult.text.includes(request.marker))protocolFailure='Native identity tool result did not qualify';
    else identityProofs.add(identity);
    return {id:'identity-done-'+identity,text:'Native identity completed.'};
  }
  if(request.dispatched){protocolFailure='Duplicate native identity dispatch';return {id:'duplicate',text:'Identity result unavailable'};}
  request.dispatched=true;
  return {id:request.toolId,name:bash,input:{
    command:nativeIdentityCommand(request.path,identity,request.marker),
    description:'Disposable Windows native identity proof'}};
},'claude-sonnet-4-6');
// Preserve the existing Windows compiler discovery and CIM allowlist only.
// The disposable TEST profile and local model boundary still override it.
const env={...windowsNativeToolchainEnvironment(),...f.env,
ANTHROPIC_BASE_URL:model.baseUrl,ANTHROPIC_API_KEY:'synthetic-owned-key',
NODE_BINARY:process.execPath,CLAUDE_TEAM_PROCESS_RUNTIME_READY_TIMEOUT_MS:'180000',
CLAUDE_TEAM_PROCESS_INBOX_POLLER_READY_TIMEOUT_MS:'180000',
// Enable the existing passive Host diagnostics consumed by the closed failure collector below; retain original launch guards.
LEGACY_DESKTOP_STARTUP_DIAGNOSTICS:'1',
AGENT_TEAMS_DISABLE_SOURCEMAPS:'1',pnpm_config_verify_deps_before_run:'false'};
await writeFile(path.join(env.CLAUDE_CONFIG_DIR,'settings.json'),
JSON.stringify({env:{ANTHROPIC_BASE_URL:model.baseUrl,ANTHROPIC_API_KEY:'synthetic-owned-key'}}));
await writeFile(path.join(env.AGENT_TEAMS_ELECTRON_CLAUDE_ROOT,'agent-teams-config.json'),
JSON.stringify({general:{appLocale:'en',agentLanguage:'en',theme:'dark',defaultTab:'teams'}}));
await mkdir(path.join(env.AGENT_TEAMS_ELECTRON_CLAUDE_ROOT,'projects'),{recursive:true});
const reservePort=()=>new Promise((resolve,reject)=>{const s=createServer();s.once('error',reject);
s.listen(0,'127.0.0.1',()=>{const a=s.address();s.close(e=>e?reject(e):resolve(a.port));});});
const port=await reservePort(), rendererPort=await reservePort();
assert.notEqual(port,rendererPort);
const app=spawn(process.execPath,[path.join(repo,'scripts/dev-with-runtime.mjs'),
'--remoteDebuggingPort',String(rendererPort),'--inspect='+port],
{cwd:repo,env,windowsHide:true,detached:false,stdio:['ignore','pipe','pipe']});
let logs='';
for(const stream of [app.stdout,app.stderr])stream?.on('data',b=>{logs=(logs+b.toString()).slice(-28000);});
let client,inspector,hostUi,hostSelection,mainBirth,createdTeam,connectionReference;
let teamCreated=false,stopAttempted=false,workerPid,toolPid,originalLauncherIdentity;
const uiSteps=[];
const team=f.teamName;
const result={schemaVersion:1,kind:'real-windows-product-synthetic-model',
team,realProductTeammateLaunch:false,realProviderInference:false,success:false,phase:'launch'};
const save=()=>writeFile(path.join(out,'result.json'),JSON.stringify(result,null,2)+'\n');
async function until(label,read,timeout=180000){const deadline=Date.now()+timeout;let last;
while(Date.now()<deadline){
if(protocolFailure)throw new Error(protocolFailure);
assert(app.exitCode===null&&app.signalCode===null,'Original owned Desktop exited');
try{const v=await read();if(v)return v;}catch(e){
if(!/execution context was destroyed|cannot find.*execution context/i.test(String(e))&&!isRetryableWindowsHostRead(e))throw e;
last=e;}await delay(250);}throw new Error('Timeout: '+label+(last?': '+String(last).slice(0,400):''));}
async function api(exp){assert(client);return client.evaluate('(async()=>await ('+exp+'))()');}
async function main(exp){assert(inspector);const r=await inspector.send('Runtime.evaluate',
{expression:exp,awaitPromise:true,returnByValue:true});if(r.exceptionDetails)throw Error('Main inspector error');return r.result.value;}
function ownedAlive(pid,tag){assert(Number.isSafeInteger(pid)&&pid>0);
const ps="$ErrorActionPreference='Stop'; $p=Get-CimInstance Win32_Process -Filter 'ProcessId = "+pid+
"' -ErrorAction Stop; if($p -and $p.CommandLine -like '*"+tag+"*'){'alive'}else{'gone'}";
const r=spawnSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',ps],
{windowsHide:true,encoding:'utf8',timeout:15000,maxBuffer:16384});
assert(!r.error&&r.status===0,'CIM failure; process state unknown');
const x=r.stdout.trim();assert(x==='alive'||x==='gone');return x==='alive';}
// A census that filters missing CreationDate is sufficient for positive
// ownership, not for negative retirement proof. Query the original target
// PIDs without that filter and refuse an unreadable target birth.
function strictTargetCensus(identities){
  const ids=identities.map(p=>p.pid);
  assert(ids.length>0&&ids.every(pid=>Number.isSafeInteger(pid)&&pid>0));
  const filter=ids.map(pid=>'ProcessId = '+pid).join(' OR ');
  const rows=JSON.parse(powershell(
    '$rows=@(Get-CimInstance Win32_Process -Filter "'+filter+'" -ErrorAction Stop | ForEach-Object {'+
    ' [pscustomobject]@{pid=[int]$_.ProcessId; birth=$(if ($_.CreationDate) {$_.CreationDate.ToUniversalTime().ToString("o")} else {$null})} });'+
    ' ConvertTo-Json -InputObject $rows -Compress'
  ).replace(/^\uFEFF/,'').trim());
  assert(Array.isArray(rows),'Native target census is not an array');
  const seen=new Set();
  for(const row of rows){
    assert(row&&ids.includes(row.pid)&&!seen.has(row.pid)&&typeof row.birth==='string'&&
      Number.isFinite(Date.parse(row.birth)),'Native target identity unavailable');
    seen.add(row.pid);
  }
  return rows;
}
function originalBirthsRetired(identities){
  const census=strictTargetCensus(identities);
  return identities.every(expected=>!census.some(p=>
    p.pid===expected.pid&&p.birth===expected.birth));
}
const remaining=deadline=>{const value=deadline-Date.now();assert(value>0,'Original scenario deadline expired');return value;};
const getProcess=async pid=>{
  const found=processes([pid]).find(row=>row.pid===pid);
  return found?{...found,creation:found.birth}:null;
};
async function retainConnection(){
  const current=await hostSelection.readConnectionReference(f.projectPath);
  if(connectionReference)assert.deepEqual(current,connectionReference,'Original captured project connection changed');
  else connectionReference=current;
}
async function captureWorker(deadline){
  const before=await hostUi.readTeam(createdTeam);
  const generation=readWindowsHostMemberGeneration(before.runtime.members.worker);
  assert.equal(before.runtime.members.worker.providerId,'anthropic');
  assert.equal(before.runtime.members.worker.runtimeModel,'claude-sonnet-4-6');
  await retainConnection();
  const nonce=randomUUID(), marker='WIN_IDENTITY_'+nonce;
  const markerPath=path.join(f.projectPath,'native-identity-'+nonce+'.json');
  identityRequests.set(nonce,{path:markerPath,marker,toolId:'toolu_'+nonce.replaceAll('-',''),dispatched:false});
  await hostUi.sendMember(createdTeam,'worker','WIN_NATIVE_TOOL:identity:'+nonce);
  await until('actual addressed worker identity tool result',async()=>identityProofs.has(nonce),remaining(deadline));
  const evidence=JSON.parse(await readFile(markerPath,'utf8'));
  const actor=await captureWindowsNativeActor(evidence,nonce,hostSelection,mainBirth,getProcess);
  const after=await hostUi.readTeam(createdTeam);
  assert.equal(after.runtime.runId,before.runtime.runId,'Original roster changed during native proof');
  assert.equal(readWindowsHostMemberGeneration(after.runtime.members.worker),generation,
    'Original worker generation changed during native proof');
  await retainConnection();
  return {actor,generation,runtime:after.runtime,identity:{...actor.member,birth:actor.member.creation}};
}
try{
originalLauncherIdentity=await until('original Desktop launcher native identity',async()=>{
  const observed=processes().find(p=>p.pid===app.pid);
  return observed?.birth?observed:false;
},30000);
const url=await until('owned Main inspector',async()=>{const m=/Debugger listening on (ws:\/\/(?:127\.0\.0\.1|localhost):\d+\/[a-z0-9-]+)/i.exec(logs);
return m&&m[1].includes(':'+port+'/')?m[1]:false;},150000);
inspector=await CdpClient.connect(url);
result.mainPid=await main('process.pid');
client=await until('owned Electron renderer',async()=>{const p=/DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)\//.exec(logs)?.[1];
if(Number(p)!==rendererPort)return false;try{const targets=await fetch('http://127.0.0.1:'+p+'/json/list').then(r=>r.json());
const t=targets.find(x=>x.type==='page'&&x.url?.startsWith('http://localhost:'));
return t?CdpClient.connect(t.webSocketDebuggerUrl):false;}catch{return false;}},150000);
await client.send('Page.enable');
await until('app startup',async()=>api('window.electronAPI?.startup?.getStatus().then(s=>s.ready)').catch(()=>false));
const startupProcesses=processes([result.mainPid]);
mainBirth=await getProcess(result.mainPid);
assert(mainBirth&&ownedTree(startupProcesses,originalLauncherIdentity).some(row=>
  row.pid===mainBirth.pid&&row.birth===mainBirth.creation),'Inspector Main must belong to the original Desktop launcher');
hostSelection=await readDefaultWindowsHostSelection(env.AGENT_TEAMS_ELECTRON_USER_DATA_DIR,model.baseUrl);
result.hostSelection={descriptorSha256:hostSelection.descriptorSha256,profileSha256:hostSelection.profileSha256,
  sdkVersion:hostSelection.sdkVersion,sdkSha256:hostSelection.native.sha256,brokerSha256:hostSelection.broker.sha256};
hostUi=createWindowsProductHostUi(client,{
  projectPath:f.projectPath,wait:until,
  assertOwnedRenderer(){
    assert(app.exitCode===null&&app.signalCode===null,'Original owned Desktop retired');
    if(protocolFailure)throw new Error(protocolFailure);
  },
  step(value){assert(uiSteps.length<1024,'Original UI input evidence exceeded its bound');uiSteps.push(value);},
});
result.phase='create-real-team';
createdTeam=await hostUi.createTeam(team,{
  memberName:'worker',prompt:'TEST project only. Never access other paths or install packages.',createTimeoutMs:240000,deferAliveRead:true,
});
teamCreated=true;
result.originalRunId=createdTeam.runId;
result.hostTeamKey=createdTeam.key;
result.phase='real-member-ready';
const originalReadyDeadline=Date.now()+240000;
await until('ready tracked Host Team and live worker',async()=>{
  const progress=await client.evaluate(`(async()=>{const {api}=await import('/api/index.ts');return api.teams.getProvisioningStatus(${literal(createdTeam.runId)});})()`);
  assert.equal(progress?.runId,createdTeam.runId,'Provisioning status belongs to a different launch');
  result.provisioningStateBeforeRestart=progress.state;
  assert(!['failed','cancelled','disconnected'].includes(progress.state),'Original provisioning ended before Restart');
  if(progress.state!=='ready'||Date.now()>=originalReadyDeadline)return false;
  const observed=await hostUi.readTeam(createdTeam);
  result.teamRunAliveBeforeRestart=observed.alive;
  result.aliveTeamNamesBeforeRestart=observed.aliveTeams;
  return Date.now()<originalReadyDeadline&&observed.alive&&observed.aliveTeams.includes(createdTeam.key)&&
    observed.runtime.members.worker?.alive===true;
},remaining(originalReadyDeadline));
const original=await captureWorker(originalReadyDeadline);
workerPid=original.actor.member.pid;
const originalWorkerIdentity=original.identity;
const originalBrokerIdentity={...original.actor.launcher,birth:original.actor.launcher.creation};
result.originalBootstrapConfirmed=true;
result.bootstrapProof='ordinary addressed turn with real SDK native tool result';
result.realProductTeammateLaunch=true;result.initialWorkerPid=workerPid;
result.restartRuntimeEvidence={runtimeGeneration:original.generation,
  providerId:original.runtime.members.worker.providerId,runtimeModel:original.runtime.members.worker.runtimeModel,
  runtimePid:workerPid,birth:originalWorkerIdentity.birth,brokerPid:original.actor.launcher.pid};
result.phase='real-manual-restart';
await retainConnection();
const restarted=await hostUi.restartMember(createdTeam,'worker');
assert.equal(restarted.generation,original.generation);
const replacement=await captureWorker(restarted.readyDeadline);
assert.equal(replacement.generation,restarted.newGeneration);
readWindowsHostRestartGeneration(original.runtime,replacement.runtime,'worker');
workerPid=replacement.actor.member.pid;
assert.notEqual(workerPid,originalWorkerIdentity.pid,'Restart must launch a new native worker');
const restartedWorkerIdentity=replacement.identity;
const restartedBrokerIdentity={...replacement.actor.launcher,birth:replacement.actor.launcher.creation};
result.restartWorkerPid=workerPid;
result.restartGeneration=replacement.generation;
assert(originalBirthsRetired([originalWorkerIdentity,originalBrokerIdentity]),
  'Original pre-restart worker or broker birth survived replacement');
result.originalWorkerRetiredDuringRestart=true;
result.originalBrokerRetiredDuringRestart=true;
result.phase='real-tool-turn';
// The inspector runs in Main's global context, where bare require may be
// undefined; use the entry-module fallback and focus only our own window.
const nativeFocusBefore=await until('focused owned Electron window',async()=>main(`(()=>{
const req=typeof require==='function'?require:process.mainModule?.require?.bind(process.mainModule);
if(typeof req!=='function')throw Error('Electron Main module resolver unavailable');
const win=req('electron').BrowserWindow.getAllWindows().find(w=>w.webContents.getURL().startsWith('http://localhost:'));
if(!win)throw Error('Owned Electron window missing');
if(!win.isFocused())win.focus();
if(!globalThis.__winRestartFocus){
  globalThis.__winRestartFocus={blur:0};
  win.on('blur',()=>{globalThis.__winRestartFocus.blur++;});
}
return win.isFocused();
})()`),30000);
const focusBefore=await client.evaluate('document.hasFocus()');
assert(nativeFocusBefore&&focusBefore,'Could not establish focused owned Electron window');
await retainConnection();
await hostUi.sendMember(createdTeam,'worker',token+' Execute the current local TEST model shell command.');
const proof=await until('original shell PID and tool receipt',async()=>{try{return JSON.parse(await readFile(proofFile,'utf8'));}
catch(e){if(e?.code==='ENOENT')return false;throw e;}},180000);
assert.equal(proof.token,token);assert.equal(proof.cmd,'owned-cmd');
assert.match(proof.git,/^git version /);
assert.equal(proof.visible,false,'Visible Windows console window was created');
assert.equal(toolRequests,1,'Unexpected synthetic-model tool dispatches');
toolPid=proof.pid;assert(ownedAlive(toolPid,psFile),'Original tool process not alive');
// A tool receipt proves subprocess execution, not which agent owned it.
// Verify the exact worker birth still exists and the actual PowerShell PID
// descends from it through a current, birth-ordered native process tree.
const nativeSnapshot=processes();
sameIdentity(restartedWorkerIdentity,nativeSnapshot.find(p=>p.pid===workerPid));
const workerDescendants=ownedTree(nativeSnapshot,restartedWorkerIdentity);
const originalToolIdentity=workerDescendants.find(p=>p.pid===toolPid);
assert(originalToolIdentity?.birth,'PowerShell tool is not a birth-bound descendant of the restarted teammate');
result.toolOwnedByRestartedWorker={
  workerPid,workerBirth:restartedWorkerIdentity.birth,
  toolPid,toolBirth:originalToolIdentity.birth
};
const focusAfter=await client.evaluate('document.hasFocus()');
const nativeFocusAfter=await main(`(()=>{
const req=typeof require==='function'?require:process.mainModule?.require?.bind(process.mainModule);
if(typeof req!=='function')throw Error('Electron Main module resolver unavailable');
const win=req('electron').BrowserWindow.getAllWindows().find(w=>w.webContents.getURL().startsWith('http://localhost:'));
return Boolean(win?.isFocused()&&globalThis.__winRestartFocus?.blur===0);
})()`);
assert(focusAfter&&nativeFocusAfter,'Owned Electron lost focus during real tool execution');
result.focus={focusBefore,nativeFocusBefore,focusAfter,nativeFocusAfter};
result.tool=proof;result.realWindowsToolExecuted=true;
await client.screenshot(path.join(out,'real-team.png'));
result.phase='normal-product-stop';
// The native tool has a 10-minute execution cap. Its age must leave enough
// room for the entire 150s Stop IPC plus 60s retirement check, with margin.
assert(Number.isFinite(Date.parse(proof.launchedAt)) &&
  Date.now()-Date.parse(proof.launchedAt)<300000,
  'Tool lifetime too old to distinguish product Stop from tool timeout');
await retainConnection();
assert.equal(readWindowsHostMemberGeneration((await hostUi.readTeam(createdTeam)).runtime.members.worker),replacement.generation);
sameIdentity(restartedWorkerIdentity,processes([workerPid]).find(row=>row.pid===workerPid));
assert(ownedAlive(toolPid,psFile),'Original tool died naturally before product Stop');
const stopIdentities=[restartedWorkerIdentity,restartedBrokerIdentity,originalToolIdentity];
const stopCensus=strictTargetCensus(stopIdentities);
for(const identity of stopIdentities)
  sameIdentity(identity,stopCensus.find(p=>p.pid===identity.pid));
result.workerAndToolAliveImmediatelyBeforeStop=true;
stopAttempted=true;
await hostUi.stopTeam(createdTeam);
await until('ordinary Host Stop completes',async()=>{
  // Only while this original Stop is applying may a read cross its mutation boundary.
  let observed;
  try{observed=await hostUi.readTeam(createdTeam);}
  catch(e){if(/^(?:Error: )*Host read crossed a mutation boundary$/u.test(String(e).split('\n',1)[0]))return false;throw e;}
  return observed.alive===false&&!observed.aliveTeams.includes(createdTeam.key);
},150000);
await until('original worker, broker and tool births retired',()=>originalBirthsRetired(stopIdentities),60000);
result.originalWorkerAndToolRetired=true;
result.originalBrokerRetiredAfterStop=true;
result.originalBirthRetirement={
  workerPid:restartedWorkerIdentity.pid,workerBirth:restartedWorkerIdentity.birth,
  brokerPid:restartedBrokerIdentity.pid,brokerBirth:restartedBrokerIdentity.birth,
  toolPid:originalToolIdentity.pid,toolBirth:originalToolIdentity.birth
};
// Physical child retirement alone is not proof that the product has cleared
// its active-run tracking. Verify the same team through the public product IPC.
await until('product active run retired after Stop',async()=>{
  const observed=await hostUi.readTeam(createdTeam);
  return observed.alive===false&&!observed.aliveTeams.includes(createdTeam.key);
},30000);
result.productRunRetiredAfterStop=true;
result.connectionReference={sourceId:connectionReference.sourceId,revision:connectionReference.revision,
  fingerprint:connectionReference.connection.fingerprint};
result.controlledModelRouteObserved=true;result.apiKeyAuthenticationTested=false;
result.uiSteps=uiSteps;result.success=true;result.phase='product-local-model-qualified';
}catch(e){result.error=String(e).slice(0,1500);result.toolNames=toolsAvailable;result.toolRequests=toolRequests;
 result.hostStartup=await readWindowsHostStartupFailure(repo,originalLauncherIdentity?.birth,logs);
 result.createChecks=await readCreateCheckDiagnostics(
   env.AGENT_TEAMS_ELECTRON_USER_DATA_DIR,{includeWindowsCustody:true}).catch(()=>undefined);
 // Closed counts of the app log (no message text), read before cleanup removes the profile.
 result.appLog=await readAppLogCensus(env.AGENT_TEAMS_ELECTRON_USER_DATA_DIR);
 try{console.error('TEST_WINDOWS_HOST_STARTUP_FAILURE '+JSON.stringify(result.hostStartup));}
 catch{/* Preserve the original product failure. */}
 // Keep only this synthetic team's existing Stop warning, before cleanup can obscure it.
 if(result.phase==='normal-product-stop'){
   const marker='['+team+'] Regular stop failed before force stop cleanup: ';
   result.regularStopFailureWarnings=logs.split(/\r?\n/).filter(line=>line.includes(marker))
     .map(line=>line.slice(line.indexOf(marker)+marker.length)
       .replaceAll(f.root,'<TEST-root>').replaceAll('synthetic-owned-key','<synthetic-key>').slice(0,600)).slice(-2);
 }
 throw e;}
finally{if(teamCreated&&hostUi&&!stopAttempted){
  try{if((await hostUi.readTeam(createdTeam)).alive){stopAttempted=true;await hostUi.stopTeam(createdTeam);}}
  catch{result.teamStopCleanup='unconfirmed';}
}
result.uiSteps=uiSteps;
try{client?.socket?.close();}catch{/* Native process cleanup below remains authoritative. */}
try{inspector?.socket?.close();}catch{/* Native process cleanup below remains authoritative. */}
// Retire the whole owned normal Desktop launcher tree, including Electron. Do not trust a reused PID when the original launcher has exited.
if(app?.pid){
  const launcherKnownAlive=app.exitCode===null&&app.signalCode===null;
  let currentLauncher=null,launcherCensusError=null;
  try{currentLauncher=processes().find(p=>p.pid===app.pid)??null;}
  catch(e){launcherCensusError=String(e);}
  const launcherMatches=Boolean(!launcherCensusError&&launcherKnownAlive&&originalLauncherIdentity?.birth&&
    currentLauncher?.birth===originalLauncherIdentity.birth);
  if(launcherMatches){
    const cleanup=spawnSync('taskkill.exe',['/T','/F','/PID',String(app.pid)],
      {windowsHide:true,encoding:'utf8',timeout:30000,maxBuffer:65536});
    result.appTreeCleanup={
      exitCode:cleanup.status,
      error:cleanup.error?String(cleanup.error):null,
      output:String(cleanup.stdout||'').slice(-1000),
      stderr:String(cleanup.stderr||'').slice(-1000)
    };
    if(cleanup.error||cleanup.status!==0){
      result.cleanupUnconfirmed=true;
      result.success=false;
    }
  }else{
    // The launcher can exit while pnpm or Electron descendants survive.
    // A numeric PID is no longer sufficient authority for taskkill.
    result.appTreeCleanup={exitCode:null,error:launcherCensusError??'original_launcher_exited_or_identity_changed_before_cleanup'};
    result.cleanupUnconfirmed=true;
    result.success=false;
  }
  const pipeClosed=async(stream)=>{
    if(!stream||stream.closed||stream.destroyed)return true;
    return new Promise(resolve=>{
      const done=(ok)=>{clearTimeout(timer);stream.off('close',closed);resolve(ok);};
      const closed=()=>done(true);
      const timer=setTimeout(()=>{stream.off('close',closed);resolve(false);},15000);
      stream.once('close',closed);
    });
  };
  const closed=await Promise.all([pipeClosed(app.stdout),pipeClosed(app.stderr)]);
  result.appTreePipesClosed=closed.every(Boolean);
  if(!result.appTreePipesClosed){result.cleanupUnconfirmed=true;result.success=false;}
}
await model.close().catch(()=>{});result.modelCatalogRequests=model.catalogRequestCount();await save();
if(result.cleanupUnconfirmed)throw Error('Owned development process tree cleanup unconfirmed');}
console.log(JSON.stringify({success:result.success,phase:result.phase,realProductTeammateLaunch:result.realProductTeammateLaunch}));
