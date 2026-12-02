/* OMEGA CANONICAL AI CONTEXT BRIDGE v1.3.0
 * Browser-side transport bridge for canonical semantic context and repository-data entity discovery.
 * Country identity is discovered from the canonical country registry / countries.json.
 * No country facts or country mappings are hardcoded here.
 */
(function(global){
  'use strict';
  if(global.OmegaCanonicalAIContextBridge?.VERSION === '1.3.0')return;

  const VERSION='1.3.0';
  const text=v=>String(v==null?'':v).trim();
  const norm=v=>text(v).normalize('NFKC').toLowerCase().replace(/[?!,.:;'"“”‘’(){}[\]<>—–]/g,' ').replace(/\s+/g,' ').trim();
  const tokens=v=>norm(v).split(' ').filter(Boolean);
  const clone=v=>{try{return v===undefined?undefined:JSON.parse(JSON.stringify(v))}catch(_){return null}};
  const lastHistory=()=>{
    try{
      if(global.OmegaUniversalAIRuntime&&typeof global.OmegaUniversalAIRuntime.readHistory==='function'){
        const h=global.OmegaUniversalAIRuntime.readHistory();
        return Array.isArray(h)?h.slice(-24):[];
      }
    }catch(_){ }
    return [];
  };

  function countryNameScore(question,name){
    const q=norm(question),n=norm(name);
    if(!q||!n)return 0;
    if(q===n)return 1;
    if(q.includes(n))return Math.min(.998,.92+n.length/Math.max(100,q.length*2));
    const qt=tokens(q),nt=tokens(n);
    if(!qt.length||!nt.length||nt.length>qt.length)return 0;
    let best=0;
    for(let start=0;start<=qt.length-nt.length;start++){
      let matched=0;
      for(let i=0;i<nt.length;i++){
        const a=qt[start+i],b=nt[i];
        if(a===b||(a.length>=2&&b.startsWith(a)))matched++;else break;
      }
      if(matched===nt.length){
        const coverage=nt.length/Math.max(1,qt.length);
        const compactness=nt.length/Math.max(1,nt.length+(qt.length-nt.length));
        best=Math.max(best,.80+.14*coverage+.04*compactness+.02*(q.length/Math.max(1,n.length)));
      }
    }
    return Math.min(.99,best);
  }

  function installQuestionAwareCountryResolver(){
    const registry=global.OmegaCanonicalIdentityRegistry||global.OmegaCountrySemanticBridge;
    if(!registry||registry.__omegaQuestionAwareResolverV130)return false;
    const originalRegistry=typeof registry.resolveCountry==='function'?registry.resolveCountry.bind(registry):null;
    const originalBridge=typeof global.OmegaCountrySemanticBridge?.resolveCountry==='function'?global.OmegaCountrySemanticBridge.resolveCountry.bind(global.OmegaCountrySemanticBridge):null;
    let countryExportIndex=null;
    const buildCountryExportIndex=()=>{
      if(countryExportIndex)return countryExportIndex;
      const exported=registry?.exportData?.();
      const rows=Array.isArray(exported?.countries)?exported.countries:[];
      if(!rows.length)return null;
      const byFirstTokenPrefix=new Map();
      for(const row of rows){
        const id=text(row?.id).toUpperCase();
        if(!id)continue;
        const names=[...(Array.isArray(row?.names)?row.names:[]),row?.officialName].filter(Boolean).map(text);
        for(const name of names){
          const normalized=norm(name),first=tokens(normalized)[0];
          if(!first)continue;
          const candidate={id,name,row};
          for(let length=1;length<=first.length;length++){
            const prefix=first.slice(0,length),bucket=byFirstTokenPrefix.get(prefix)||[];
            bucket.push(candidate);
            byFirstTokenPrefix.set(prefix,bucket);
          }
        }
      }
      countryExportIndex=byFirstTokenPrefix;
      return countryExportIndex;
    };
    const resolveFromExport=(question)=>{
      const index=buildCountryExportIndex();
      if(!index)return null;
      const candidates=new Set();
      for(const token of tokens(question)){
        const bucket=index.get(token);
        if(bucket)for(const candidate of bucket)candidates.add(candidate);
      }
      let best=null;
      for(const item of candidates){
        const score=countryNameScore(question,item.name);
        if(score<=0)continue;
        const candidate={id:item.id,type:'COUNTRY',confidence:score,surface:item.name,source:'OMEGA_COUNTRIES_JSON_ENTITY_DISCOVERY',raw:item.row};
        if(!best||candidate.confidence>best.confidence||candidate.confidence===best.confidence&&candidate.surface.length>best.surface.length)best=candidate;
      }
      return best;
    };
    const wrapped=q=>{
      try{const direct=originalRegistry?.(q);if(direct?.id)return direct;}catch(_){ }
      try{return resolveFromExport(q)}catch(_){return null}
    };
    try{if(originalRegistry)registry.resolveCountry=wrapped;}catch(_){ }
    try{if(global.OmegaCountrySemanticBridge&&originalBridge)global.OmegaCountrySemanticBridge.resolveCountry=wrapped;}catch(_){ }
    try{registry.__omegaQuestionAwareResolverV130=true;}catch(_){ }
    return true;
  }

  function context(overrides={}){
    const gs=global.Game?.state||global.gameState||global.Omega?.World?.state||{};
    const ui=global.OmegaCabinetUI||{};
    const m=ui.currentInterrogatedMinister||ui.currentMinister||ui.activeMinister||{};
    const registry=global.OmegaMinisterStateRegistry;
    const countryId=text(overrides.countryCode||overrides.countryId||gs.countryCode||gs.countryId||gs.playerCountryId||ui.activeCountry||'');
    const ministryId=text(overrides.ministryId||m.ministryId||ui.currentMinistryId||gs.activeMinistryId||'');
    const direct=registry&&countryId&&ministryId&&typeof registry.getActiveMinister==='function'?registry.getActiveMinister(countryId,ministryId):null;
    const interoperability=global.OmegaMinistryInteroperability || global.Omega?.MinistryInteroperability || null;
    let ministryInteroperability=null;
    if(interoperability && ministryId && typeof interoperability.getContext==='function'){
      try{
        ministryInteroperability=clone(interoperability.getContext(ministryId,{
          turn:gs.turn||gs.currentTurn||null,
          dt:0
        }));
      }catch(_){}
    }
    return {
      countryId,
      countryName:text(overrides.countryName||gs.countryName||gs.country?.name||ui.activeCountry||''),
      ministerId:text(overrides.ministerId||direct?.ministerId||m.ministerId||m.id||ui.currentMinisterId||''),
      ministerName:text(overrides.ministerName||m.ministerName||m.name||m.displayName||direct?.profile?.baseName||direct?.profile?.name||''),
      ministerRole:text(overrides.ministerRole||m.role||m.title||direct?.profile?.role||''),
      ministryId,
      language:text(overrides.language||global.OmegaLanguageSystem?.getContext?.()?.language||''),
      gameState:clone(overrides.gameState||gs)||{},
      reservesData:clone(overrides.reservesData||gs.reservesData||null),
      timeHorizon:overrides.timeHorizon??gs.timeHorizon??null,
      ministryInteroperability
    };
  }

  function ministerSnapshot(ctx){
    const r=global.OmegaMinisterStateRegistry;
    if(!r||!ctx?.ministerId)return null;
    try{
      const profile=typeof r.getMinister==='function'?r.getMinister(ctx.ministerId):null;
      const runtime=typeof r.getRuntime==='function'?r.getRuntime(ctx.ministerId):null;
      const learning=typeof r.getLearning==='function'?r.getLearning(ctx.ministerId):null;
      const active=typeof r.getActiveMinister==='function'&&ctx.countryId&&ctx.ministryId?r.getActiveMinister(ctx.countryId,ctx.ministryId):null;
      return {profile:clone(profile),runtime:clone(runtime),learning:clone(learning),active:clone(active)};
    }catch(_){return null;}
  }

  async function discoverCountry(question){
    const unified=global.OmegaUniversalEntityIdentityEngine||global.OmegaUnifiedIdentity;
    try{const hit=unified?.resolve?.(question,'COUNTRY');if(hit?.status==='RESOLVED'&&hit.id)return hit;}catch(_){}
    const registry=global.OmegaCanonicalIdentityRegistry||global.OmegaCountrySemanticBridge;
    try{if(registry?.init)await registry.init();}catch(_){ }
    installQuestionAwareCountryResolver();
    try{
      const direct=registry?.resolveCountry?.(question);
      if(direct?.id)return direct;
    }catch(_){ }
    return null;
  }

  function groundedCountryPlan(question,plan,country){
    if(!country?.id)return plan;
    const out=clone(plan)||{};
    const semantic=out.semantic&&typeof out.semantic==='object'?{...out.semantic}:{};
    const existing=semantic.entities&&typeof semantic.entities==='object'?{...semantic.entities}:{};
    existing.country={id:country.id,canonicalId:country.id,type:'COUNTRY',surface:country.surface,confidence:country.confidence,source:country.source,raw:clone(country.raw)};
    semantic.entities=existing;
    semantic.targetDomain='COUNTRY';
    semantic.operation=semantic.operation&&semantic.operation!=='UNKNOWN'?semantic.operation:'IDENTIFY';
    semantic.unresolved=Array.isArray(semantic.unresolved)?semantic.unresolved.filter(x=>x!=='COUNTRY'):[];
    semantic.identityAuthority='OMEGA_CANONICAL_IDENTITY_BRIDGE';
    semantic.executable=semantic.unresolved.length===0&&semantic.operation!=='UNKNOWN';
    const name=country.raw?.officialName||country.raw?.name||country.raw?.names?.[0]||country.surface||country.id;
    const bn=/[\u0980-\u09FF]/.test(question);
    out.semantic=semantic;
    out.countryId=country.id;
    out.countryName=name;
    out.result=out.result&&typeof out.result==='object'?out.result:{ok:true,status:'VERIFIED_FACT',operation:semantic.operation,targetDomain:'COUNTRY',countryId:country.id,text:bn?`${name} একটি দেশ; ক্যানোনিক্যাল ডেটা আইডি ${country.id}.`:`${name} is a country; canonical data ID: ${country.id}.`,value:country.id,entity:clone(country.raw),source:'countries.json',evidence:{dataset:'countries.json',recordIdentity:country.id,fieldPath:'code',canonicalEntityId:country.id,rawValue:country.id,surface:country.surface,confidence:country.confidence}};
    return out;
  }

  function build(question,request={},preResolved=null){
    const rt=global.OmegaProductionSemanticRuntime;
    const ctx=context(request);
    installQuestionAwareCountryResolver();
    if(!rt||typeof rt.buildAnswerPlan!=='function')return{ok:false,reason:'CANONICAL_SEMANTIC_RUNTIME_UNAVAILABLE',context:ctx};
    try{
      const minister=ministerSnapshot(ctx);
      const identity={countryCode:ctx.countryId,countryName:ctx.countryName,ministerId:ctx.ministerId,ministerName:ctx.ministerName,ministerRole:ctx.ministerRole,ministryId:ctx.ministryId,ministerState:minister};
      const history=Array.isArray(request.history)?request.history.slice(-24):lastHistory();
      const state=clone(ctx.gameState)||{};
      if(ctx.reservesData!=null)state.reservesData=clone(ctx.reservesData);
      if(ctx.timeHorizon!=null)state.timeHorizon=ctx.timeHorizon;
      const plan=rt.buildAnswerPlan(question,identity,state,history);
      if(!plan||typeof plan!=='object')return{ok:false,reason:'CANONICAL_SEMANTIC_RUNTIME_RETURNED_INVALID_PLAN',context:ctx};
      return groundedCountryPlan(question,plan,preResolved);
    }catch(e){return{ok:false,reason:'CANONICAL_CONTEXT_BUILD_FAILED',error:text(e.message||e),context:ctx};}
  }

  async function buildAsync(question,request={}){
    installQuestionAwareCountryResolver();
    const country=await discoverCountry(question);
    const plan=build(question,request,country);
    if(plan?.ok===false&&country?.id)return groundedCountryPlan(question,{semantic:{operation:'IDENTIFY',targetDomain:'COUNTRY',entities:{},unresolved:[]}},country);
    if(country?.id&&plan&&!plan.countryId)return groundedCountryPlan(question,plan,country);
    return plan;
  }

  function shouldBridge(url){try{const u=new URL(url,typeof location!=='undefined'?location.href:undefined);return u.pathname.endsWith('/api/ai/minister-consult')||u.pathname.endsWith('/api/ai/semantic-query')}catch(_){return false}}

  function mergeRequestBody(body,packet){
    const history=Array.isArray(body.conversationHistory)?body.conversationHistory.slice(-24):undefined;
    return {...body,canonicalAuthority:'OMEGA_PRODUCTION_SEMANTIC_RUNTIME',canonicalSemanticPlan:packet.semanticPlan,canonicalContextPacket:{version:packet.version,question:packet.question,authority:packet.authority,identity:packet.identity,context:packet.context,ministerState:packet.ministerState,runtimeDiagnostics:packet.runtimeDiagnostics,languageDiagnostics:packet.languageDiagnostics,history}};
  }

  function installFetch(){
    if(global.__omegaCanonicalFetchBridgeInstalled||typeof global.fetch!=='function')return false;
    const nativeFetch=global.fetch.bind(global);global.__omegaCanonicalFetchBridgeInstalled=true;
    global.fetch=async function(input,init={}){
      let target='';try{target=typeof input==='string'?input:(input?.url||'')}catch(_){}
      if(!shouldBridge(target)||!init?.body)return nativeFetch(input,init);
      let body;try{body=JSON.parse(String(init.body))}catch(_){return nativeFetch(input,init)}
      if(!body?.prompt||typeof body.prompt!=='string')return nativeFetch(input,init);
      const packet=await buildAsync(body.prompt,body);
      if(!packet?.ok)return nativeFetch(input,init);
      const semanticPlan=packet.semanticPlan&&typeof packet.semanticPlan==='object'?packet.semanticPlan:packet;
      const envelope={...packet,semanticPlan};
      const next={...init,headers:{'Content-Type':'application/json',...(init.headers||{})},body:JSON.stringify(mergeRequestBody(body,envelope))};
      return nativeFetch(input,next);
    };
    return true;
  }

  installQuestionAwareCountryResolver();
  global.OmegaCanonicalAIContextBridge=Object.freeze({VERSION,context,discoverCountry,build,buildAsync,installFetch});
  if(typeof document!=='undefined'){
    const boot=()=>{installQuestionAwareCountryResolver();installFetch();global.dispatchEvent?.(new CustomEvent('OMEGA_CANONICAL_AI_CONTEXT_BRIDGE_READY',{detail:{version:VERSION}}));};
    if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',boot,{once:true});else boot();
  }
})(typeof globalThis!=='undefined'?globalThis:window);
