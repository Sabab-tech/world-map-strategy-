/*
 * OMEGA MINISTRY STATE TRANSACTION SYSTEM v1.0.0
 *
 * Deterministic write boundary for authoritative country-scoped state.
 * Commands may mutate their ministry-owned state plus explicitly allowlisted command-scoped paths.
 * Real timestamps are never used for simulation decisions.
 */
(function(global){
  'use strict';

  const VERSION='1.1.0';
  // Cross-ministry writes are granted only to a registered command type and exact paths.
  // Command payloads cannot add capabilities to this allowlist.
  const COMMAND_CROSS_DOMAIN_WRITE_PATHS=Object.freeze({
    OMEGA_TRADE_RESOURCE_DEBIT:Object.freeze(['trade.stateDirectiveSettlements']),
    OMEGA_STATE_PRIVATE_GOVERNMENT_PROCUREMENT:Object.freeze([
      'resource.batches','resource.inventoryLots','resource.processedWarehouse',
      'resource.inventoryLedger','economy.companyAccounts','trade.stateGovernmentProcurementLedger'
    ])
  });

  function clone(value,seen=new WeakMap()){
    if(value===null||typeof value!=='object')return value;
    if(seen.has(value))return seen.get(value);
    if(Array.isArray(value)){const out=[];seen.set(value,out);for(const v of value)out.push(clone(v,seen));return out;}
    const out={};seen.set(value,out);
    for(const k of Object.keys(value)){if(k==='__proto__'||k==='constructor')continue;const v=value[k];if(v!==undefined&&typeof v!=='function')out[k]=clone(v,seen);}
    return out;
  }

  function stable(value){
    if(value===null||typeof value!=='object')return JSON.stringify(value);
    if(Array.isArray(value))return '['+value.map(stable).join(',')+']';
    const keys=Object.keys(value).sort();
    return '{'+keys.map(k=>JSON.stringify(k)+':'+stable(value[k])).join(',')+'}';
  }

  function hash(value){
    const input=stable(value);
    let h=2166136261;
    for(let i=0;i<input.length;i++){h^=input.charCodeAt(i);h=Math.imul(h,16777619);}
    return ('00000000'+(h>>>0).toString(16)).slice(-8);
  }

  function validId(value){return String(value??'').trim().length>0;}

  function canonicalCountryId(value){
    const raw=String(value??'').trim();
    if(!raw)return '';
    // An ISO 3166-1 alpha-3 key is already the canonical country identity.
    // Keep it out of the semantic resolver hot path used for every state transaction.
    const direct=raw.toUpperCase();
    if(/^[A-Z]{3}$/.test(direct))return direct;
    const registry=global.OmegaCanonicalIdentityRegistry||global.OmegaCountrySemanticBridge||global.Omega?.CanonicalIdentity;
    if(registry&&typeof registry.resolveCountry==='function'){
      for(const candidate of [raw,raw.replace(/[_-]+/g,' ')]){
        try{
          const hit=registry.resolveCountry(candidate);
          if(hit&&hit.id){
            const row=hit.raw?.raw||hit.raw||null;
            const iso3=row?.iso3||row?.iso3Code||row?.ISO_A3||row?.iso_a3;
            return String(iso3||hit.id).trim().toUpperCase();
          }
        }catch(_){}
      }
    }
    return raw.toUpperCase();
  }

  function countryAliasKeys(countryId){
    // Preserve the canonical ISO3 key without invoking the semantic resolver
    // during every country-scoped state read on older WebView runtimes.
    const direct=String(countryId??'').trim().toUpperCase();
    if(/^[A-Z]{3}$/.test(direct))return [direct];
    const registry=global.OmegaCanonicalIdentityRegistry||global.OmegaCountrySemanticBridge||global.Omega?.CanonicalIdentity;
    if(!registry||typeof registry.resolveCountry!=='function')return [];
    for(const candidate of [countryId,String(countryId??'').replace(/[_-]+/g,' ')]){
      try{
        const hit=registry.resolveCountry(candidate);
        if(!hit||!hit.id)continue;
        const row=hit.raw?.raw||hit.raw||{};
        return [...new Set([row.iso3,row.iso3Code,row.ISO_A3,row.iso_a3,row.iso2,row.code,hit.id,row.name,row.officialName,...(Array.isArray(row.aliases)?row.aliases:[])].filter(Boolean).map(x=>String(x).trim().toUpperCase()))];
      }catch(_){}
    }
    return [];
  }

  function countryBucketKey(section,countryId){
    if(!section||typeof section!=='object')return null;
    if(Object.prototype.hasOwnProperty.call(section,countryId))return countryId;
    for(const alias of countryAliasKeys(countryId))if(Object.prototype.hasOwnProperty.call(section,alias))return alias;
    for(const key of Object.keys(section))if(canonicalCountryId(key)===countryId)return key;
    return null;
  }

  class StateTransaction{
    constructor(stateSource,ownerMinistry,countryId,turn,commandId,transactionOptions={}){
      this.version=VERSION;
      this.state=stateSource||global.Game?.state||global.gameState||null;
      this.ownerMinistry=String(ownerMinistry||'');
      this.countryId=canonicalCountryId(countryId);
      this.turn=Number.isFinite(Number(turn))?Number(turn):0;
      this.commandId=String(commandId||'');
      this.commandType=String(transactionOptions.commandType||'');
      const commandPaths=Object.prototype.hasOwnProperty.call(COMMAND_CROSS_DOMAIN_WRITE_PATHS,this.commandType)
        ?COMMAND_CROSS_DOMAIN_WRITE_PATHS[this.commandType]:[];
      this.authorizedCrossDomainWritePaths=new Set(commandPaths);
      this.transactionId='OMI-TX-'+this.turn+'-'+this.ownerMinistry+'-'+this.commandId;
      this.operations=[];
      this.writeBaseline=new Map();
      this.closed=false;
    }

    _assertOpen(){
      if(this.closed)throw new Error('STATE_TRANSACTION_CLOSED');
      if(!this.state)throw new Error('AUTHORITATIVE_STATE_UNAVAILABLE');
      if(!validId(this.ownerMinistry)||!validId(this.countryId))throw new Error('INVALID_TRANSACTION_SCOPE');
      if(!this.commandId)throw new Error('COMMAND_ID_REQUIRED');
    }

    _assertOwnedPath(path){
      const p=String(path||'').trim();
      if(!p)throw new Error('STATE_PATH_REQUIRED');
      const first=p.split('.')[0];
      const aliases={
        resourceSummary:'resource',
        resourceInventory:'resource',
        resourceDeposits:'resource',
        cities:'interior'
      };
      const owner=aliases[first]||first;
      if(owner!==this.ownerMinistry&&!this.authorizedCrossDomainWritePaths.has(p))
        throw new Error('STATE_PATH_NOT_OWNED_BY_MINISTRY:'+p);
      return p;
    }

    _scopeSnapshot(){
      const out={};
      const domains=new Set([this.ownerMinistry,...this.operations.map(operation=>String(operation.path||'').split('.')[0]).filter(Boolean)]);
      for(const domain of domains){
        const section=this.state?.[domain],key=countryBucketKey(section,this.countryId);
        out[domain]=key===null?null:clone(section[key]);
      }
      return out;
    }

    _readLivePath(path,detached=true){
      const ref=this._countryContainer(path,false);
      if(!ref)return undefined;
      let cur=ref.container;
      for(const part of ref.parts){
        if(cur==null||!Object.prototype.hasOwnProperty.call(Object(cur),part))return undefined;
        cur=cur[part];
      }
      // Fingerprints only read the live value synchronously; cloning here would
      // duplicate an already detached transaction baseline without adding safety.
      return detached?clone(cur):cur;
    }

    _valueFingerprint(value){
      return hash({present:value!==undefined,value});
    }

    _writeSetFingerprint(readCurrent=false){
      const rows=[...this.writeBaseline.keys()].sort().map(path=>{
        const value=readCurrent?this._readLivePath(path,false):this.writeBaseline.get(path);
        return{path,present:value!==undefined,value};
      });
      return hash(rows);
    }

    _countryContainer(path,create){
      const parts=String(path).split('.');
      const domain=parts.shift();
      if(!this.state[domain]||typeof this.state[domain]!=='object'){
        if(!create)return null;
        this.state[domain]={};
      }
      const key=countryBucketKey(this.state[domain],this.countryId);
      let countryKey=key;
      if(countryKey===null){
        if(!create)return null;
        countryKey=this.countryId;
        this.state[domain][countryKey]={};
      }
      if(!this.state[domain][countryKey]||typeof this.state[domain][countryKey]!=='object'){
        if(!create)return null;
        this.state[domain][countryKey]={};
      }
      return {domain,countryKey,container:this.state[domain][countryKey],parts};
    }

    set(path,value){
      this._assertOpen();
      const p=this._assertOwnedPath(path);
      if(!this.writeBaseline.has(p))this.writeBaseline.set(p,this._readLivePath(p));
      const existing=this._readEffectivePath(p);
      this.operations.push({op:'SET',path:p,before:clone(existing),after:clone(value)});
      return clone(value);
    }

    delete(path){
      this._assertOpen();
      const p=this._assertOwnedPath(path);
      if(!this.writeBaseline.has(p))this.writeBaseline.set(p,this._readLivePath(p));
      const existing=this.get(p);
      this.operations.push({op:'DELETE',path:p,before:clone(existing),after:undefined});
      return existing;
    }

    _readEffectivePath(path){
      const p=String(path||''),ref=this._countryContainer(p,false);
      let value;
      if(ref){
        value=ref.container;
        for(const part of ref.parts){
          if(value==null||!Object.prototype.hasOwnProperty.call(Object(value),part)){value=undefined;break;}
          value=value[part];
        }
      }
      // A staged ancestor (for example resource.inventory) replaces the live
      // value from that point onward. Resolve it before considering more specific
      // staged writes so parent reads always include their transaction's children.
      let lastAncestorIndex=-1;
      for(let i=0;i<this.operations.length;i++){
        const op=this.operations[i],opPath=String(op.path||'');
        if(opPath!==p&&!p.startsWith(opPath+'.'))continue;
        lastAncestorIndex=i;
        if(op.op==='DELETE'){value=undefined;continue;}
        value=op.after;
        if(opPath!==p){
          const suffix=p.slice(opPath.length+1).split('.');
          for(const part of suffix){
            if(value==null||!Object.prototype.hasOwnProperty.call(Object(value),part)){value=undefined;break;}
            value=value[part];
          }
        }
      }
      // If a child path has been staged, materialize just this requested subtree
      // and overlay those writes. Unchanged reads remain zero-copy.
      let needsOverlay=false;
      for(let i=lastAncestorIndex+1;i<this.operations.length;i++){
        if(String(this.operations[i].path||'').startsWith(p+'.')){needsOverlay=true;break;}
      }
      if(!needsOverlay)return value;
      let out=value&&typeof value==='object'?clone(value):{};
      for(let i=lastAncestorIndex+1;i<this.operations.length;i++){
        const op=this.operations[i],opPath=String(op.path||'');
        if(!opPath.startsWith(p+'.'))continue;
        const parts=opPath.slice(p.length+1).split('.');
        let target=out;
        for(let j=0;j<parts.length-1;j++){
          const part=parts[j];
          if(!target[part]||typeof target[part]!=='object')target[part]={};
          target=target[part];
        }
        const leaf=parts[parts.length-1];
        if(op.op==='SET')target[leaf]=clone(op.after);
        else if(op.op==='DELETE')delete target[leaf];
      }
      return out;
    }

    // Read-only fast path for trusted internal consumers that immediately
    // create their own copy or only inspect the value. Do not mutate the returned
    // reference; use get() when a detached mutable value is required.
    peek(path){
      this._assertOpen();
      return this._readEffectivePath(path);
    }

    get(path){
      this._assertOpen();
      return clone(this._readEffectivePath(path));
    }

    commit(){
      this._assertOpen();
      // Transactions are sovereign/country scoped. Hash only the owned country
      // state instead of the entire global Game.state. The previous global hash made
      // every country commit scan all already-materialized countries, producing O(N²)
      // extraction cost during world-scale resource simulation.
      // Guard only the exact write set. Unrelated values in this country or
      // other countries can still change without forcing a transaction retry.
      const beforeDigest=this._writeSetFingerprint(false);
      for(const [path,expected] of this.writeBaseline.entries()){
        const actual=this._readLivePath(path,false);
        if(this._valueFingerprint(actual)!==this._valueFingerprint(expected)){
          this.closed=true;
          const conflict=new Error('STATE_TRANSACTION_CONFLICT');
          conflict.code='STATE_TRANSACTION_CONFLICT';
          conflict.transactionId=this.transactionId;
          conflict.path=path;
          conflict.expectedRevision='CONTENT:'+this._valueFingerprint(expected);
          conflict.actualRevision='CONTENT:'+this._valueFingerprint(actual);
          throw conflict;
        }
      }
      const applied=[];
      for(const operation of this.operations){
        const ref=this._countryContainer(operation.path,true);
        let cur=ref.container;
        for(let i=0;i<ref.parts.length-1;i++){
          const part=ref.parts[i];
          if(!cur[part]||typeof cur[part]!=='object')cur[part]={};
          cur=cur[part];
        }
        const leaf=ref.parts[ref.parts.length-1];
        if(operation.op==='SET')cur[leaf]=clone(operation.after);
        else if(operation.op==='DELETE')delete cur[leaf];
        // Operation snapshots are already detached from authoritative state.
        // Reuse them in the returned audit envelope instead of deep-cloning them
        // once here and again when returning the committed transaction.
        applied.push({
          op:operation.op,
          path:operation.path,
          before:operation.before,
          after:operation.after
        });
      }
      const afterDigest=this._writeSetFingerprint(true);
      this.closed=true;
      return Object.freeze({
        transactionId:this.transactionId,
        commandId:this.commandId,
        ownerMinistry:this.ownerMinistry,
        countryId:this.countryId,
        simulationTurn:this.turn,
        changed:beforeDigest!==afterDigest,
        operations:clone(applied),
        beforeRevision:'CONTENT:'+beforeDigest,
        afterRevision:'CONTENT:'+afterDigest
      });
    }

    rollback(){
      this.closed=true;
      this.operations=[];
      this.writeBaseline.clear();
      return true;
    }
  }

  const api=Object.freeze({
    VERSION,
    create:(ownerMinistry,countryId,turn,commandId,stateSource,transactionOptions={})=>new StateTransaction(
      stateSource||global.Game?.state||global.gameState||null,
      ownerMinistry,countryId,turn,commandId,transactionOptions
    )
  });

  global.Omega=global.Omega||{};
  global.Omega.MinistryStateTransaction=api;
  global.OmegaMinistryStateTransaction=api;
})(typeof window!=='undefined'?window:globalThis);
