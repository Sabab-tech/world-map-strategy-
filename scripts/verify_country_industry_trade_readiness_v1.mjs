import fs from 'node:fs';
import path from 'node:path';
const root=process.cwd(),index=JSON.parse(fs.readFileSync(path.join(root,'country_industry_trade_readiness_index_v1.json'),'utf8'));
if(index.countryCount!==197||Object.keys(index.countries).length!==197)throw new Error('Expected 197 country profiles');
const shards=new Map();
for(const row of Object.values(index.countries)){
 if(!/^data\/country-industry-trade-readiness\/part-\d{2}\.json$/.test(row.profilePath))throw new Error('Invalid profile shard path '+row.countryId);
 if(!shards.has(row.profilePath))shards.set(row.profilePath,JSON.parse(fs.readFileSync(path.join(root,row.profilePath),'utf8')));
 const profile=shards.get(row.profilePath).countries[row.profileKey||row.countryId];
 if(!profile||profile.countryId!==row.countryId||profile.factoryNetwork.factories.length!==21)throw new Error('Invalid country profile '+row.countryId);
}
console.log('Country industry readiness verified:',Object.keys(index.countries).length,'countries;',shards.size,'lazy-loaded shards.');
