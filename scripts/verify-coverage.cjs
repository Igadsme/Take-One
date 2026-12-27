const fs=require('node:fs');
const path=require('node:path');
const {createCoverageMap}=require('istanbul-lib-coverage');
const map=createCoverageMap({});
for(const file of process.argv.slice(2).length?process.argv.slice(2):['coverage/coverage-final.json'])map.merge(JSON.parse(fs.readFileSync(file,'utf8')));
const global=map.getCoverageSummary().data;
const checks=[['global statements',global.statements.pct,85],['global branches',global.branches.pct,80]];
for(const suffix of ['src/auth/auth.service.ts','src/matching/matching.service.ts','src/communication/chat.service.ts','src/activities/activity.service.ts']){
 const file=map.files().find(f=>path.normalize(f).endsWith(path.normalize(suffix)));
 checks.push([suffix+' statements',file?map.fileCoverageFor(file).toSummary().data.statements.pct:0,95]);
}
for(const [label,actual,min] of checks)console.log((actual>=min?'PASS':'FAIL')+' '+label+': '+actual+'% (minimum '+min+'%)');
console.log('Global coverage: '+JSON.stringify(Object.fromEntries(Object.entries(global).map(([k,v])=>[k,v.pct]))));
if(checks.some(([,actual,min])=>actual<min))process.exitCode=1;
