/* OMEGA Country Runtime Data Bridge v1.0.0
 * Canonical identity, flags, and source-backed country records.
 * Missing observations remain null; no national statistics are fabricated.
 */
(function (root) {
  'use strict';
  const CORE_COUNTRY_COUNT=197;
  const state = { ready:false, settled:false, error:null, promise:null, countryRosterManifest:null, profiles:[], extras:new Map(), byCode:new Map(), byIso3:new Map(), byNumeric:new Map(), aliases:new Map(), cities:new Map(), legacyEconomy:{}, legacyPopulation:{}, countryRecords:new Map(), countryLoads:new Map(), legacyLoads:new Map(), countryEpochs:new Map(), datasets:new Map(), strategicProfiles:new Map(), strategicProfileDiagnostics:{available:false,profileCount:0,error:'COUNTRY_SCOPED_PROFILE_NOT_REQUESTED'} };
  const s = v => String(v == null ? '' : v).trim();
  const norm = v => s(v).normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/&/g, ' AND ').replace(/[_’'`-]+/g, ' ').replace(/[^A-Z0-9]+/gi, ' ').trim().toUpperCase().replace(/\s+/g, ' ');
  const fixedAliases = {
    USA:'US','UNITED STATES':'US','UNITED STATES OF AMERICA':'US',UK:'GB','GREAT BRITAIN':'GB',BRITAIN:'GB',
    'RUSSIAN FEDERATION':'RU','SOUTH KOREA':'KR','REPUBLIC OF KOREA':'KR','KOREA REPUBLIC OF':'KR',
    'NORTH KOREA':'KP','TAIWAN':'TW',MACAU:'MO',MACAO:'MO','CZECH REPUBLIC':'CZ',
    'COTE D IVOIRE':'CI','IVORY COAST':'CI','DEMOCRATIC REPUBLIC OF CONGO':'CD',
    'DEMOCRATIC REPUBLIC OF THE CONGO':'CD','DR CONGO':'CD','REPUBLIC OF CONGO':'CG',
    'REPUBLIC OF THE CONGO':'CG','KOSOVO':'XK',
    'CONGO BRAZZAVILLE':'CG','BRITISH VIRGIN ISLANDS':'VG','US VIRGIN ISLANDS':'VI',
    'UNITED STATES VIRGIN ISLANDS':'VI','SINT MAARTEN':'SX','FALKLAND ISLANDS':'FK',
    MICRONESIA:'FM','FEDERATED STATES OF MICRONESIA':'FM','PITCAIRN ISLANDS':'PN',
    UAE:'AE','UNITED ARAB EMIRATES':'AE','CAPE VERDE':'CV','CABO VERDE':'CV',
    SWAZILAND:'SZ',ESWATINI:'SZ',MACEDONIA:'MK','NORTH MACEDONIA':'MK',MOLDOVA:'MD',
    LAOS:'LA',BRUNEI:'BN',BOLIVIA:'BO',VENEZUELA:'VE',IRAN:'IR',SYRIA:'SY',
    TANZANIA:'TZ',TURKEY:'TR',TURKIYE:'TR',PALESTINE:'PS'
  };
  function addAlias(value, profile, force) {
    const key = norm(value);
    if (!key || !profile) return;
    const old = state.aliases.get(key);
    if (!old || old.countryCode === profile.countryCode || force) state.aliases.set(key, profile);
  }
  function buildProfiles(rows) {
    state.profiles = rows.filter(p => p && /^[A-Z]{2}$/.test(s(p.countryCode).toUpperCase()) && s(p.name));
    state.byCode.clear(); state.byIso3.clear(); state.byNumeric.clear(); state.aliases.clear();
    state.profiles.forEach(p => {
      const code=s(p.countryCode).toUpperCase(), iso3=s(p.iso3).toUpperCase(), num=s(p.numericCode);
      state.byCode.set(code,p); if (iso3) state.byIso3.set(iso3,p); if (num) state.byNumeric.set(num.padStart(3,'0'),p);
      [p.name,p.officialName,p.shortName,p.countryCode,p.iso3,p.numericCode,p.economyKey,p.populationKey].forEach(a => addAlias(a,p,false));
    });
    Object.entries(fixedAliases).forEach(([name,code]) => { const p=state.byCode.get(code); if (p) addAlias(name,p,true); });
  }
  function addSupplementalIdentities() {
    // Kosovo occurs in the repository's legacy economy, population, and city datasets
    // but is not part of the ISO country roster. Keep it as a transparent runtime-only
    // identity rather than losing its existing records.
    const kosovo = {
      countryCode:'XK',
      iso3:'XKX',
      numericCode:null,
      name:'Kosovo',
      officialName:'Republic of Kosovo',
      economyKey:'KOSOVO',
      populationKey:'KOSOVO',
      profileStatus:'RUNTIME_ONLY_ALIAS',
      sourceValues:null,
      populationValues:null,
      indicators:{},
      metricAvailability:{},
      provenance:{status:'LEGACY_DATASET_ALIAS; no canonical profile row'}
    };
    state.extras.set('XK', kosovo);
    ['XK','XKX','KOSOVO','REPUBLIC OF KOSOVO'].forEach(alias => addAlias(alias,kosovo,true));
  }
  function resolveCountry(value) {
    if (value && typeof value === 'object') value=value.countryCode||value.iso2||value.iso3||value.countryId||value.code||value.name;
    const key=norm(value); if (!key) return null;
    const found=state.aliases.get(key); if (found) return found;
    const compact=key.replace(/\s+/g,'');
    if (/^[A-Z]{2}$/.test(compact)) return state.byCode.get(compact)||null;
    if (/^[A-Z]{3}$/.test(compact)) return state.byIso3.get(compact)||null;
    if (/^\d{1,3}$/.test(compact)) return state.byNumeric.get(compact.padStart(3,'0'))||null;
    return null;
  }
  function flagFor(value) {
    const code=s(resolveCountry(value)?.countryCode).toUpperCase();
    return /^[A-Z]{2}$/.test(code) ? Array.from(code,c=>String.fromCodePoint(0x1F1E6+c.charCodeAt(0)-65)).join('') : null;
  }
  function candidateKeys(profile,input) {
    return new Set([input,profile?.countryCode,profile?.iso3,profile?.numericCode,profile?.name,profile?.officialName,profile?.economyKey,profile?.populationKey].map(norm).filter(Boolean));
  }
  function embeddedMatch(record, profile, keys) {
    if (!record || typeof record!=='object' || Array.isArray(record)) return false;
    const fields=[record.countryCode,record.country_code,record.countryId,record.country_id,record.iso2,record.iso3,record.countryName,record.country_name,record.sovereignCountryId,record.ownerCountryId].filter(v=>v!=null);
    return fields.some(v=>{const n=norm(v);const resolved=resolveCountry(v);return keys.has(n)||(profile&&resolved&&resolved.countryCode===profile.countryCode);});
  }
  function liveRecord(domain,profile,input) {
    const aliases={economy:['economy'],population:['population'],country:['countries','country']};
    const names=aliases[norm(domain).toLowerCase()]||[String(domain||'')];
    const roots=[root.Game?.state,root.gameState,root.Omega?.Simulation?.state,root.Omega?.World?.state].filter((v,i,a)=>v&&typeof v==='object'&&a.indexOf(v)===i);
    const keys=candidateKeys(profile,input),countryCode=s(profile?.countryCode).toUpperCase();
    for (const r of roots) for (const name of names) {
      const bucket=r[name]; if (!bucket||typeof bucket!=='object') continue;
      const cachedIndex=liveBucketLookupCache.get(bucket),cached=cachedIndex?.get(countryCode);
      if(cached){
        const row=bucket[cached.key];
        if(row&&typeof row==='object'&&!Array.isArray(row)&&
           (!cached.embedded||embeddedMatch(row,profile,keys)))return row;
        cachedIndex.delete(countryCode);
      }
      // Build a temporary normalized-key lookup in one bucket pass. This
      // preserves direct-key priority over embedded identity matching.
      const entries=Object.entries(bucket),byNormalizedKey=new Map();
      for(const [bucketKey,value] of entries){
        const normalized=norm(bucketKey);
        if(normalized&&!byNormalizedKey.has(normalized))byNormalizedKey.set(normalized,[bucketKey,value]);
      }
      for(const key of keys){
        const found=byNormalizedKey.get(key);
        if(found&&found[1]&&typeof found[1]==='object'&&!Array.isArray(found[1])){
          rememberLiveBucketKey(bucket,profile,found[0],false);
          return found[1];
        }
      }
      for(const [bucketKey,value] of entries){
        if(embeddedMatch(value,profile,keys)){
          rememberLiveBucketKey(bucket,profile,bucketKey,true);
          return value;
        }
      }
    }
    return null;
  }
  const COUNTRY_DATA_FILES = Object.freeze({cities:'cities.json',economy:'economy.json',population:'population.json',society:'society.json'});
  const COUNTRY_RECORD_CACHE_LIMIT = 8;
  // Successful live-country lookups retain only the resolved bucket key. The
  // value itself is read again on every access, so normal simulation updates
  // remain visible without rescanning every country's records.
  const liveBucketLookupCache = new WeakMap();
  function rememberLiveBucketKey(bucket,profile,key,embedded) {
    const countryCode=s(profile?.countryCode).toUpperCase();
    if(!countryCode)return;
    let index=liveBucketLookupCache.get(bucket);
    if(!index){index=new Map();liveBucketLookupCache.set(bucket,index);}
    index.set(countryCode,{key,embedded:embedded===true});
  }
  function legacyRecord(domain,profile,input) {
    if(!profile?.countryCode)return null;
    const key=domain+':'+profile.countryCode,row=state.countryRecords.get(key);
    if(!row)return null;
    state.countryRecords.delete(key);state.countryRecords.set(key,row);
    return row;
  }
  async function loadLegacyCountrySource(domain,profile){
    const file=COUNTRY_DATA_FILES[domain];if(!file)return null;
    let pending=state.legacyLoads.get(domain);
    if(!pending){pending=load('./'+file,true);state.legacyLoads.set(domain,pending);}
    let data;
    try{data=await pending;}finally{if(state.legacyLoads.get(domain)===pending)state.legacyLoads.delete(domain);}
    if(!data||typeof data!=='object'||Array.isArray(data))return null;
    if(domain==='cities'){
      const rows=Array.isArray(data.countries)?data.countries:[];
      return rows.find(row=>norm(row?.name)===norm(profile.name)||norm(row?.name)===norm(profile.officialName))||null;
    }
    const candidates=[profile.name,profile.officialName,profile.economyKey,profile.populationKey,profile.countryCode,profile.iso3].map(norm).filter(Boolean);
    const hit=Object.entries(data).find(([key])=>candidates.includes(norm(key)));
    return hit&&hit[1]&&typeof hit[1]==='object'&&!Array.isArray(hit[1])?hit[1]:null;
  }
  async function loadCountrySource(domain,profile){
    const key=domain==='economy'?(profile.economyKey||profile.name):
      domain==='population'?(profile.populationKey||profile.name):(profile.name||profile.countryCode);
    if(!key)return null;
    const url='./api/omega/country-domain/'+encodeURIComponent(domain)+'/'+encodeURIComponent(key);
    const result=await load(url,true);
    if(result?.record&&typeof result.record==='object')return result.record;
    return loadLegacyCountrySource(domain,profile);
  }
  async function loadCountryData(value,domains=['cities']){
    const initialized=state.ready||await init();
    if(!initialized)return{status:'REGISTRY_UNAVAILABLE',countryCode:null,records:{},error:state.error};
    const profile=resolveCountry(value);
    if(!profile)return{status:'COUNTRY_NOT_RESOLVED',countryCode:null,records:{}};
    const requested=(Array.isArray(domains)?domains:[domains]).map(x=>String(x||'').toLowerCase())
      .filter((x,i,a)=>COUNTRY_DATA_FILES[x]&&a.indexOf(x)===i);
    const records={};
    const countryEpoch=state.countryEpochs.get(profile.countryCode)||0;
    for(const domain of requested){
      if((state.countryEpochs.get(profile.countryCode)||0)!==countryEpoch)
        return{status:'RELEASED',countryCode:profile.countryCode,records};
      const key=domain+':'+profile.countryCode;
      if(state.countryRecords.has(key)){records[domain]=legacyRecord(domain,profile,value);continue;}
      if(state.countryLoads.has(key)){records[domain]=await state.countryLoads.get(key);continue;}
      let task;
      task=(async()=>{
        const row=await loadCountrySource(domain,profile);
        if(state.countryLoads.get(key)!==task)return null;
        if(!row)return null;
        state.countryRecords.set(key,row);
        if(domain==='cities')state.cities.set(profile.countryCode,row);
        while(state.countryRecords.size>COUNTRY_RECORD_CACHE_LIMIT){
          const oldest=state.countryRecords.keys().next().value;
          state.countryRecords.delete(oldest);
          if(oldest.startsWith('cities:'))state.cities.delete(oldest.slice(7));
        }
        return row;
      })().finally(()=>{if(state.countryLoads.get(key)===task)state.countryLoads.delete(key)});
      state.countryLoads.set(key,task);records[domain]=await task;
    }
    return{status:'READY',countryCode:profile.countryCode,records};
  }
  function releaseCountryData(value,domains=Object.keys(COUNTRY_DATA_FILES)){
    const profile=resolveCountry(value);if(!profile)return false;
    const selected=(Array.isArray(domains)?domains:[domains]).map(x=>String(x||'').toLowerCase());
    state.countryEpochs.set(profile.countryCode,(state.countryEpochs.get(profile.countryCode)||0)+1);
    let released=0;
    for(const domain of selected){
      const key=domain+':'+profile.countryCode;
      if(state.countryLoads.has(key)){state.countryLoads.delete(key);released++;}
      if(state.countryRecords.delete(key))released++;
      if(domain==='cities')state.cities.delete(profile.countryCode);
    }
    return released>0;
  }
  function getRecord(domain,input) {
    const kind=norm(domain).toLowerCase(), p=resolveCountry(input);
    if (['country','countries','profile'].includes(kind)) return p?Object.assign({},p):null;
    let base=null; if (p&&kind==='economy') base=p.sourceValues; if (p&&kind==='population') base=p.populationValues;
    const legacy=legacyRecord(kind,p,input);
    const live=liveRecord(kind,p,input);
    if ((!base||typeof base!=='object')&&(!legacy||typeof legacy!=='object')&&(!live||typeof live!=='object')) return null;
    return Object.assign({},legacy&&typeof legacy==='object'?legacy:{},base&&typeof base==='object'?base:{},live&&typeof live==='object'?live:{});
  }
  // Return only the selected country's live simulation record. This lets screens
  // prefer player-driven state over historical/source baselines without cloning
  // or maintaining a second country dataset.
  function getLiveRecord(domain,input) {
    const kind=norm(domain).toLowerCase(), p=resolveCountry(input);
    const live=liveRecord(kind,p,input);
    return live&&typeof live==='object'&&!Array.isArray(live)?Object.assign({},live):null;
  }
  function getCities(value) {
    const p=resolveCountry(value), row=p&&state.cities.get(p.countryCode);
    if(!row||typeof row!=='object')return [];

    // The canonical cities.json schema stores city locations in grouped fields
    // (capital/economic/military/secret), not necessarily in a flat cities[] list.
    // Return one country-scoped, deduplicated list without loading other countries.
    const byName=new Map();
    const add=(items,role)=>{
      const list=Array.isArray(items)?items:(items&&typeof items==='object'?[items]:[]);
      for(const item of list){
        if(!item||typeof item!=='object')continue;
        const name=s(item.name||item.cityName||item.city||item.label);
        if(!name)continue;
        const key=norm(name).toLowerCase();
        const prior=byName.get(key);
        const normalized=Object.assign({},prior||{},item,{
          name,
          role:item.role||role,
          isCapital:item.isCapital===true||role==='capital'||String(item.role||'').toLowerCase()==='capital'
        });
        byName.set(key,normalized);
      }
    };
    add(row.capital,'capital');
    add(row.economic,'economic');
    add(row.military,'military');
    add(row.secret,'secret');
    add(row.cities,'city');
    return Array.from(byName.values());
  }
  function getCapital(value) {
    const p=resolveCountry(value), row=p&&state.cities.get(p.countryCode);
    return s(row?.capital?.name)||null;
  }
  function buildStrategicProfiles(registry) {
    const profiles = new Map();
    const schema = registry && registry.metadata && registry.metadata.recordSchema;
    const identityFields = schema && Array.isArray(schema.identityFields) ? schema.identityFields : [];
    const strategicFields = schema && Array.isArray(schema.strategicProfileFields) ? schema.strategicProfileFields : [];
    if (!registry || !Array.isArray(registry.countries) || !identityFields.length || !strategicFields.length) {
      return {
        profiles,
        diagnostics: {
          available:false,
          profileCount:0,
          error:'STRATEGIC_PROFILE_REGISTRY_MISSING_OR_SCHEMA_UNAVAILABLE',
          expectedSource:'country_general_data_registry_v1.json'
        }
      };
    }
    const fieldValue = (fields, row, key) => {
      if (Array.isArray(row)) {
        const index = fields.indexOf(key);
        return index >= 0 ? row[index] : null;
      }
      return row && typeof row === 'object' ? row[key] : null;
    };
    let invalidRows = 0;
    let validProfileCount = 0;
    for (const row of registry.countries) {
      const identityRow = row && row.identity;
      const iso2 = String(fieldValue(identityFields, identityRow, 'iso2') || fieldValue(identityFields, identityRow, 'code') || '').trim().toUpperCase();
      const iso3 = String(fieldValue(identityFields, identityRow, 'iso3') || '').trim().toUpperCase();
      const profileRow = row && row.strategicProfile;
      let profile = null;
      if (Array.isArray(profileRow)) {
        profile = Object.fromEntries(strategicFields.map((key, index) => [key, profileRow[index] === undefined ? null : profileRow[index]]));
      } else if (profileRow && typeof profileRow === 'object' && !Array.isArray(profileRow)) {
        profile = Object.assign({}, profileRow);
      }
      if (!iso2 || !profile || !profile.profileVersion || (!iso3 && !fieldValue(identityFields, identityRow, 'name'))) {
        invalidRows += 1;
        continue;
      }
      profiles.set(iso2, profile);
      validProfileCount += 1;
      if (iso3) profiles.set(iso3, profile);
      const name = fieldValue(identityFields, identityRow, 'name');
      if (name) profiles.set(norm(name), profile);
    }
    return {
      profiles,
      diagnostics: {
        available:profiles.size > 0,
        profileCount:validProfileCount,
        indexEntryCount:profiles.size,
        invalidRows,
        sourceId:'country_general_data_registry_v1.json',
        schemaVersion:registry.metadata.schemaVersion || null,
        profileVersion:registry.metadata.profileVersion || 'PER_RECORD_VERSION',
        canonicalIdentityCount:Array.isArray(registry.countries) ? registry.countries.length : 0,
        error:profiles.size ? null : 'STRATEGIC_PROFILE_REGISTRY_CONTAINS_NO_VALID_PROFILE_ROWS'
      }
    };
  }
  function getStrategicProfile(value) {
    const identity=resolveCountry(value);if(!identity)return null;
    const scoped=root.OmegaCountryGeneralDataRuntime?.getStrategicProfile?.(identity.countryCode);
    if(scoped)return scoped;
    return state.strategicProfiles.get(String(identity.countryCode||'').toUpperCase())||
      (identity.iso3?state.strategicProfiles.get(String(identity.iso3).toUpperCase()):null)||null;
  }

  function getProfile(value) {
    const p=resolveCountry(value); if (!p) return null;
    return Object.assign({},p,{flag:flagFor(p),capital:getCapital(p.countryCode),cities:getCities(p.countryCode)});
  }
  function listGeographicProfiles() {
    const seen = new Map();
    state.profiles.concat(Array.from(state.extras.values())).forEach(p => {
      if (!p || !p.countryCode) return;
      const code = String(p.countryCode).trim().toUpperCase();
      if (!code) return;
      if (!seen.has(code)) seen.set(code, {
        countryCode:code,
        iso3:String(p.iso3 || '').trim().toUpperCase() || null,
        numericCode:p.numericCode == null ? null : String(p.numericCode),
        name:s(p.name),
        officialName:s(p.officialName || p.name),
        economyKey:s(p.economyKey) || null,
        populationKey:s(p.populationKey) || null,
        profileStatus:p.profileStatus || 'IDENTITY_ONLY'
      });
    });
    return Array.from(seen.values()).sort((a,b)=>a.name.localeCompare(b.name));
  }
  function isPlayableCountry(value) {
    const profile=resolveCountry(value),manifest=state.countryRosterManifest?.countries;
    const iso3=s(profile?.iso3).toUpperCase();
    return !!profile&&!!manifest&&!!iso3&&Object.prototype.hasOwnProperty.call(manifest,iso3);
  }
  function listProfiles() {
    if(!state.ready||!state.countryRosterManifest)return [];
    const playable=new Set(Object.keys(state.countryRosterManifest.countries||{}));
    return listGeographicProfiles().filter(profile=>profile.iso3&&playable.has(profile.iso3));
  }
  function listPlayableProfiles() { return listProfiles(); }
  function resolvePlayableCountry(value) {
    const profile=resolveCountry(value);
    return profile&&isPlayableCountry(profile.iso3||profile.countryCode)?profile:null;
  }
  function diagnostics() {
    return {version:'1.1.0',ready:state.ready,settled:state.settled,error:state.error,profileCount:state.profiles.length,countryIdentityCount:state.byCode.size+state.extras.size,playableCountryCount:listProfiles().length,geographicIdentityCount:listGeographicProfiles().length,flagCount:state.profiles.concat(Array.from(state.extras.values())).filter(p=>!!flagFor(p)).length,capitalCount:state.cities.size,profilesWithEconomy:state.profiles.filter(p=>p.sourceValues&&typeof p.sourceValues==='object').length,profilesWithPopulation:state.profiles.filter(p=>p.populationValues&&typeof p.populationValues==='object').length,legacyEconomyRecords:Object.keys(state.legacyEconomy).length,legacyPopulationRecords:Object.keys(state.legacyPopulation).length,strategicProfiles:state.strategicProfileDiagnostics};
  }
  const CORE_DATA_FETCH_ATTEMPTS=3,CORE_DATA_FETCH_TIMEOUT_MS=3500;
  const scheduleTimer=(callback,ms)=>{
    const schedule=typeof root.setTimeout==='function'?root.setTimeout.bind(root):(typeof setTimeout==='function'?setTimeout:null);
    return schedule?schedule(callback,ms):null;
  };
  const clearTimer=id=>{
    if(id===null||id===undefined)return;
    const cancel=typeof root.clearTimeout==='function'?root.clearTimeout.bind(root):(typeof clearTimeout==='function'?clearTimeout:null);
    if(cancel)cancel(id);
  };
  const pause=ms=>new Promise(resolve=>{if(scheduleTimer(resolve,ms)===null)resolve();});
  async function load(path,optional) {
    const fetchPayload=async function(){
      if (typeof root.fetch!=='function') { if(optional)return null; throw new Error('FETCH_UNAVAILABLE:'+path); }
      let lastError=null;
      for(let attempt=0;attempt<CORE_DATA_FETCH_ATTEMPTS;attempt++){
        let controller=null,timer=null;
        try{
          controller=typeof root.AbortController==='function'?new root.AbortController():null;
          const request=(async()=>{
            const response=await root.fetch(path,{cache:'no-store',signal:controller?controller.signal:undefined});
            if(!response||response.ok===false){
              const error=new Error('DATA_FETCH_FAILED:'+path+(response&&response.status?':'+response.status:''));
              error.status=response&&response.status||0;
              throw error;
            }
            const sharedParser=root.OmegaSharedJsonAssetLoader;
            return sharedParser&&typeof sharedParser.parseResponse==='function'
              ?await sharedParser.parseResponse(response,path)
              :await response.json();
          })();
          const timeout=new Promise((resolve,reject)=>{
            timer=scheduleTimer(()=>{
              try{controller&&controller.abort()}catch(_){}
              const error=new Error('DATA_FETCH_TIMEOUT:'+path);
              error.code='DATA_FETCH_TIMEOUT';
              reject(error);
            },CORE_DATA_FETCH_TIMEOUT_MS);
          });
          return await Promise.race([request,timeout]);
        }catch(error){
          lastError=error;
          if(error&&(error.status===404||error.status===410))break;
          if(attempt+1<CORE_DATA_FETCH_ATTEMPTS)await pause(180*(attempt+1));
        }finally{clearTimer(timer);}
      }
      if(optional)return null;
      throw lastError||new Error('DATA_FETCH_FAILED:'+path);
    };
    const shared=root.OmegaSharedJsonAssetLoader;
    return shared&&typeof shared.loadWith==='function'
      ?shared.loadWith(path,fetchPayload):fetchPayload();
  }
  function init() {
    if(state.ready)return Promise.resolve(true);
    if(state.promise)return state.promise;
    state.settled=false;state.error=null;
    let task;
    task=Promise.all([
      load('./economy_global_profiles_v1.json',false),
      load('./minister_country_roster_manifest_v1.json',false)
    ]).then(([data,manifest])=>{
        if(!data||!Array.isArray(data.countries))throw new Error('COUNTRY_PROFILE_REGISTRY_INVALID');
        const manifestCountries=manifest?.countries;
        const rosterIds=manifestCountries&&typeof manifestCountries==='object'&&!Array.isArray(manifestCountries)
          ?Object.keys(manifestCountries):[];
        if(Number(manifest?.counts?.countryEntities)!==CORE_COUNTRY_COUNT||
           rosterIds.length!==CORE_COUNTRY_COUNT||rosterIds.some(code=>!/^[A-Z]{3}$/.test(code)))
          throw new Error('MINISTER_COUNTRY_ROSTER_MANIFEST_INVALID');
        buildProfiles(data.countries);
        for(const iso3 of rosterIds){
          const expectedIso2=s(manifestCountries[iso3]?.iso2).toUpperCase(),profile=state.byIso3.get(iso3);
          if(!profile||!expectedIso2||s(profile.countryCode).toUpperCase()!==expectedIso2)
            throw new Error('MINISTER_COUNTRY_ROSTER_GEOGRAPHY_MAPPING_INVALID:'+iso3);
        }
        state.countryRosterManifest=manifest;
        addSupplementalIdentities();
        state.datasets.clear();state.datasets.set('economy_global_profiles_v1.json',data);
        state.datasets.set('minister_country_roster_manifest_v1.json',manifest);
        state.cities.clear();state.countryRecords.clear();state.countryLoads.clear();
        state.legacyEconomy={};state.legacyPopulation={};state.strategicProfiles.clear();
        state.strategicProfileDiagnostics={available:false,profileCount:0,error:'COUNTRY_SCOPED_PROFILE_NOT_REQUESTED'};
        state.ready=true;state.settled=true;state.error=null;return true;
      }).catch(error=>{state.ready=false;state.settled=true;state.error=String(error?.message||error);return false;})
      .finally(()=>{if(state.promise===task&&!state.ready)state.promise=null;});
    state.promise=task;
    return task;
  }
  function getSourceDataset(id){return state.datasets.get(String(id||'').trim())||null;}
  function diagnostics(){
    return{version:'1.4.0',ready:state.ready,settled:state.settled,error:state.error,profileCount:state.profiles.length,
      countryIdentityCount:state.byCode.size+state.extras.size,playableCountryCount:listProfiles().length,geographicIdentityCount:listGeographicProfiles().length,
      flagCount:state.profiles.concat(Array.from(state.extras.values())).filter(p=>!!flagFor(p)).length,
      capitalCount:state.cities.size,profilesWithEconomy:state.profiles.filter(p=>p.sourceValues&&typeof p.sourceValues==='object').length,
      profilesWithPopulation:state.profiles.filter(p=>p.populationValues&&typeof p.populationValues==='object').length,
      legacyEconomyRecords:0,legacyPopulationRecords:0,retainedCountryRecords:state.countryRecords.size,
      inFlightCountryLoads:state.countryLoads.size,countryRecordCacheLimit:COUNTRY_RECORD_CACHE_LIMIT,
      strategicProfiles:state.strategicProfileDiagnostics};
  }
  let activeCountryForCities=null,countryContextSequence=0;
  if(typeof root.addEventListener==='function')root.addEventListener('OMEGA_COUNTRY_CONTEXT_CHANGED',event=>{
    const value=event?.detail?.countryId||event?.detail?.country;if(!value)return;
    const sequence=++countryContextSequence;
    (async()=>{
      const initialized=state.ready||await init();
      if(!initialized||sequence!==countryContextSequence)return;
      const profile=resolveCountry(value);if(!profile)return;
      const previous=activeCountryForCities;activeCountryForCities=profile.countryCode;
      if(previous&&previous!==activeCountryForCities)releaseCountryData(previous);
      const result=await loadCountryData(profile.countryCode,['cities']);
      if(result.status==='READY'&&activeCountryForCities===profile.countryCode&&sequence===countryContextSequence){
        try{root.dispatchEvent(new CustomEvent('OMEGA_COUNTRY_RUNTIME_COUNTRY_DATA_READY',{detail:{countryId:profile.countryCode,domains:['cities']}}));}catch(_){}
        try{root.Game?.Map?.renderCountryHubs?.();}catch(_){}
      }
    })().catch(error=>{state.error=String(error?.message||error)});
  });
  root.OmegaCountryRuntimeData=Object.freeze({version:'1.4.0',init,ready:init(),isReady:()=>state.ready,isSettled:()=>state.settled,
    resolveCountry,resolvePlayableCountry,isPlayableCountry,flagFor,getProfile,getStrategicProfile,getRecord,getLiveRecord,getSourceDataset,getCapital,getCities,
    loadCountryData,releaseCountryData,diagnostics,listProfiles,listPlayableProfiles,listGeographicProfiles});
  if(root.navigator?.serviceWorker?.addEventListener){
    root.navigator.serviceWorker.addEventListener('message',event=>{
      const message=event?.data;if(!['OMEGA_CACHE_DATA_UPDATED','OMEGA_CACHE_DATA_REMOVED'].includes(message?.type))return;
      const marker='/api/omega/country-domain/',url=String(message.url||''),at=url.indexOf(marker);
      if(at<0)return;
      try{root.OmegaSharedJsonAssetLoader?.clear?.(url);}catch(_){}
      const parts=url.slice(at+marker.length).split('/');
      const domain=String(parts[0]||'').toLowerCase();
      let countryKey='';try{countryKey=decodeURIComponent(parts.slice(1).join('/').split('?')[0]);}catch(_){return;}
      if(!COUNTRY_DATA_FILES[domain]||!countryKey)return;
      const identity=resolveCountry(countryKey);if(!identity)return;
      releaseCountryData(identity.countryCode,[domain]);
      try{root.dispatchEvent(new CustomEvent('OMEGA_COUNTRY_DATA_INVALIDATED',{detail:{countryId:identity.countryCode,domain,url:message.url}}));}catch(_){}
    });
  }
})(window);
