import { desktopJsLiteral } from './desktop-ui-controls.ts';

/** Timing faults only: the shared original adapter still performs every physical read once. */
export function desktopF08ReadFaultExpression(handleId: string, selection: string): string {
  return `(async () => {
    const {api}=await import('/api/index.ts'), backend=api.agentBackend;
    if(window.__TEST_f08)throw Error('F08 already installed');
    const original=backend.invoke, previousStackLimit=Error.stackTraceLimit;
    Error.stackTraceLimit=50;
    const state=()=>window.__agentTeamsDevStore.getState();
    const selected=()=>{const s=state();return {team:s.selectedTeamName,dataTeam:s.selectedTeamData?.teamName??null,
      loading:s.selectedTeamLoading,nonce:s.selectedTeamLoadNonce,contextId:s.activeContextId};};
    const f={records:[],ignored:[],events:[],observerReads:[],observerErrors:[],transitions:[],pendingObserverReads:0,
      holdArmed:false,staleArmed:false,staleProductArmed:false,stalePending:false,lossArmed:false,gapArmed:false,recoveryPending:false,observerInstalledAfterMutation:false,releases:[],original,backend,selected,
      selection:${desktopJsLiteral(selection)},handleId:${desktopJsLiteral(handleId)},priorNonce:null,watchTarget:null,finalOpenTeamIdentity:null,violations:[]};
    window.__TEST_f08=f;
    const dialogIdentity=()=>{const s=state(),d=s.globalTaskDetail;
      return d&&d.contextId===s.activeContextId?{contextId:d.contextId,teamName:d.teamName,taskId:d.taskId}:null;};
    f.dialogIdentity=dialogIdentity;
    const stopStore=window.__agentTeamsDevStore.subscribe(()=>{
      const s=selected();if(f.transitions.length<128)f.transitions.push(s);
      if(f.watchTarget&&(s.team!==f.watchTarget||s.dataTeam!==null&&s.dataTeam!==f.watchTarget))f.violations.push(s);
    });
    backend.invoke=async function(request){
      const stack=String(new Error('F08 original read provenance').stack), before=selected();
      const same=request?.handle?.handleId===f.handleId, shared=stack.includes('createHostTeamChanges')||/poll/.test(stack);
      let kind=null;
      if(same&&request.operation==='team.snapshot'&&request.payload?.cursor===undefined&&f.holdArmed){
        const provenance=/getData/.test(stack)&&before.team===f.selection&&before.loading===true&&before.nonce>f.priorNonce;
        if(provenance){kind='selected-snapshot-hold';f.holdArmed=false;}
        else if(f.ignored.length<8)f.ignored.push({request:structuredClone(request),stack,selected:before});
      }
      const callers=['TEST_F08_originalStaleProductRead','TEST_F08_originalNewerProductRead'];
      const caller=callers.find(name=>stack.includes('at async '+name+' (')||stack.includes('at '+name+' ('));
      // One logical public getData may now make several signed Owner reads.
      // Fault only its first physical page; authentic cursor continuations pass.
      if(!kind&&same&&request.operation==='team.snapshot'&&caller&&request.payload?.cursor===undefined){
        if(before.team!==f.selection||before.loading||typeof request.commandId!=='string')throw Error('F08 explicit read scope changed');
        kind=caller===callers[0]?'same-A-stale-product-snapshot':'same-A-newer-snapshot';
        if(kind==='same-A-stale-product-snapshot'&&!f.staleProductArmed)throw Error('F08 stale product read not armed');
        if(f.records.some(record=>record.kind===kind||record.request.commandId===request.commandId))throw Error('F08 duplicate explicit product read');
        f.staleProductArmed=false;
      }
      if(same&&request.operation==='team.changes.read'&&shared){
        if(f.staleArmed){kind='same-A-stale-feed';f.staleArmed=false;}
        else if(f.stalePending){kind='same-A-after-stale';f.stalePending=false;}
        else if(f.lossArmed){kind='shared-feed-response-loss';f.lossArmed=false;}
        else if(f.gapArmed){kind='shared-feed-cursor-loss';f.gapArmed=false;}
        else if(f.recoveryPending){kind='shared-feed-after-loss';f.recoveryPending=false;}
      }
      if(!kind&&same&&request.operation==='team.project-context.read'&&f.finalOpenTeamIdentity&&
        JSON.stringify(dialogIdentity())===JSON.stringify(f.finalOpenTeamIdentity)&&
        stack.includes('readOpenTeamDestination')&&Object.keys(request.payload??{}).length===0){
        kind='final-open-team-hold';f.finalOpenTeamIdentity=null;
      }
      if(!kind&&same&&request.operation==='team.roster.read'&&/getData/.test(stack)&&!f.tailTracked&&
        f.records.some(record=>record.kind==='selected-snapshot-hold'&&record.status==='released')){
        kind='selected-getData-tail';f.tailTracked=true;
      }
      let sent=request;
      if(kind==='shared-feed-cursor-loss'){
        if(typeof request.payload?.cursor!=='string')throw Error('F08 expected the actual retained cursor');
        sent={...request,payload:{...request.payload}};delete sent.payload.cursor;
      }
      const record=kind?{kind,caller:caller??null,request:structuredClone(request),sent:structuredClone(sent),stack,selected:before,priorNonce:f.priorNonce,physicalCalls:0,status:'dispatched'}:null;
      if(record)f.records.push(record);
      if(record)record.physicalCalls++;
      const result=await Reflect.apply(original,backend,[sent]);
      if(!record)return result;
      record.result=result;record.resultJson=JSON.stringify(result);record.status='received';
      if(kind==='selected-snapshot-hold'||kind==='final-open-team-hold'||kind==='same-A-stale-feed'||kind==='same-A-stale-product-snapshot'||kind==='shared-feed-response-loss'){
        record.status='held';await new Promise(resolve=>{record.release=resolve;f.releases.push(resolve);});
        if(record.result!==result||record.resultJson!==JSON.stringify(result))throw Error('F08 original read result changed');
        if(kind==='shared-feed-response-loss'){
          f.recoveryPending=true;record.status='lost';throw Error('TEST F08 discards one original read response');
        }
        if(kind==='same-A-stale-feed')f.stalePending=true;
        record.status='released';
      }
      return result;
    };
    f.restore=()=>{
      for(const release of f.releases)release();
      if(f.stopObserver)f.stopObserver();stopStore();backend.invoke=original;Error.stackTraceLimit=previousStackLimit;
      f.restored=backend.invoke===original;
    };
    return {installed:true,selected:selected()};
  })()`;
}
