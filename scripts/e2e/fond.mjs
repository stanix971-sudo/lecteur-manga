// Test de la tâche de fond (notifications, app fermée) : npm run test:fond
import fs from 'fs'; import vm from 'vm'; import assert from 'assert/strict';
const kv={},h={},notes=[]; let md=[],fm=[];
const ctx={CapacitorKV:{get:k=>({value:kv[k]}),set:(k,v)=>{kv[k]=v}},CapacitorNotifications:{schedule:n=>notes.push(...n)},addEventListener:(n,f)=>h[n]=f,console,Date,JSON,encodeURIComponent,
fetch:async u=>({ok:true,json:async()=>u.includes('mangadex')?{data:md}:{comic:{chapters:fm}}})};
vm.runInNewContext(fs.readFileSync('www/runners/background.js','utf8'),ctx);
const run=(n,a)=>new Promise((r,j)=>h[n](r,j,a));
const ch=n=>({id:'m'+n,attributes:{chapter:String(n),translatedLanguage:'fr',publishAt:new Date().toISOString()},relationships:[{type:'manga',id:'a'}]});
await run('syncState',{enabled:true,langs:['fr'],lastCheck:Date.now(),series:[{source:'mangadex',id:'a',key:'mangadex:a',manga:'asura:x',reached:10,title:'T',addedAt:1},{source:'fmteam',id:'f',key:'fmteam:f',manga:'asura:x',reached:10,title:'T',addedAt:1}]});
fm=[{url:'f9',chapter:9}]; md=[ch(5)]; await run('checkUpdates'); assert.equal(notes.length,0);
md=[ch(11)]; fm=[{url:'f9',chapter:9},{url:'f11',chapter:11}]; await run('checkUpdates'); assert.equal(notes.length,1); assert.equal(notes[0].body,'Nouveau : Ch. 11');
fm.push({url:'f12',chapter:12}); await run('checkUpdates'); assert.equal(notes.length,2); console.log('fond OK');
