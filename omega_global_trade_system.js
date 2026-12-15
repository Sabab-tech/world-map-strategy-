/* OMEGA GLOBAL TRADE AUTONOMY SYSTEM v1.1.0
 * One deterministic world trade coordinator. Every country uses the same pipeline:
 * request -> counterparty review -> negotiation -> pressure/retry -> settlement.
 * Cross-country writes are split into owner-ministry transactions.
 */
(function(g){
  'use strict';
  const VERSION='1.1.0';
  const MAX_HISTORY=256, RETRY_COOLDOWN=2, MILITARY_ESCALATION_AFTER=3;
  const MAX_AUTONOMOUS_REQUESTS_PER_COUNTRY_PER_TURN=24;
  let unregisterSchedulerHandler=null;
  const scheduledCountryTurns=new Map();
  let handlerInstallReport={ready:false,registered:0,total:0,actionRegistrationWarnings:[],errors:[]};
  let worldActivityCache=null;
  const TYPES=Object.freeze({
    SENT:'SENT',COUNTER_OFFERED:'COUNTER_OFFERED',ACCEPTED:'ACCEPTED',REJECTED:'REJECTED',
    SETTLEMENT_PREPARING:'SETTLEMENT_PREPARING',SETTLED:'SETTLED',FAILED:'FAILED',
    WAITING_DATA:'WAITING_DATA'
  });
  const clone=(v,seen=new WeakMap())=>{
    if(v===null||typeof v!=='object')return v;
    if(seen.has(v))return seen.get(v);
    if(Array.isArray(v)){const a=[];seen.set(v,a);for(const x of v)a.push(clone(x,seen));return a;}
    const o={};seen.set(v,o);
    for(const k of Object.keys(v))if(k!=='__proto__'&&k!=='constructor'&&typeof v[k]!=='function'&&v[k]!==undefined)o[k]=clone(v[k],seen);
    return o;
  };
  const id=v=>String(v??'').trim().toUpperCase();
  const num=v=>{const n=Number(v);return Number.isFinite(n)?n:null;};
  const clamp=(v,a=0,b=1)=>{const n=num(v);return n===null?null:Math.max(a,Math.min(b,n));};
  const token=v=>String(v??'').normalize('NFKC').trim().toLowerCase().replace(/[^a-z0-9]+/g,'_').replace(/^_+|_+$/g,'');
  const state=()=>g.Game?.state||g.gameState||null;
  const turn=()=>{const s=state();return num(s?.simulation?.turn??s?.turn??s?.simulationTurn??g.Omega?.Simulation?.clock?.turn)??0;};
  const registry=()=>g.OmegaCanonicalIdentityRegistry||g.OmegaCountrySemanticBridge||g.Omega?.CanonicalIdentity||null;
  const canonical=v=>{const raw=String(v??'').trim();if(/^[A-Z]{3}$/i.test(raw))return id(raw);try{const r=registry()?.resolveCountry?.(v);if(r?.id)return id(r.id);}catch(_){}return id(v);};
  const interop=()=>g.Omega?.MinistryInteroperability||g.OmegaMinistryInteroperability||null;
  function playableCountry(value){
 const runtime=g.OmegaCountryRuntimeData||g.Omega?.CountryRuntimeData;
 try{
  if(typeof runtime?.isPlayableCountry==='function'&&runtime.diagnostics?.().ready===true)
   return runtime.isPlayableCountry(value)===true;
 }catch(_){}
 const pool=g.OmegaMinisterIdentityPool||g.Omega?.MinisterIdentityPool;
 try{
  const roster=pool?.getPlayableCountryIds?.();
  if(Array.isArray(roster)&&roster.length===197&&new Set(roster).size===197)
   return pool.isPlayableCountry(value)===true;
 }catch(_){}
 const rules=g.OmegaOpponentCountryRules||g.Omega?.OpponentCountryRules;
 try{
  if(typeof rules?.isPlayableCountry==='function')return rules.isPlayableCountry(value)===true;
 }catch(_){}
 return false;
})(typeof window!=='undefined'?window:globalThis);
