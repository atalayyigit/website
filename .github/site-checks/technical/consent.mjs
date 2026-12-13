// Offline regression: corrupt/expired persisted choices and cross-tab removal.
// No network, DOM or user data. The stub records attempts to load providers.
import vm from 'node:vm';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const core=fs.readFileSync('site-src/partials/head-tracking.html','utf8').match(/<script>([\s\S]*?)<\/script>/)[1];
const valid={v:1,ts:Date.now(),a:false,r:false,m:false};
const errors=[];
for(const [label,raw] of Object.entries({
  missing:null, broken:'{', future:JSON.stringify({...valid,ts:Date.now()+86400000,m:true}),
  string:JSON.stringify({...valid,m:'false'}),expired:JSON.stringify({...valid,ts:1,m:true}),
  reject:JSON.stringify(valid), removed:null, blocked:null
})){
 const mock={location:{hostname:'localhost',search:''},document:{querySelector(){return null},cookie:'',documentElement:{classList:{toggle(){}}},dispatchEvent(){},getElementsByTagName(){return [{parentNode:{insertBefore(){}}}]},createElement(){return {}},head:{appendChild(){}}},
 localStorage:{getItem(){if(label==='blocked')throw Error('blocked');return raw},removeItem(){},setItem(){}},
 addEventListener(type,f){if(type==='storage')mock.onStorage=f},setTimeout(){},CustomEvent:class {}};
 mock.window=mock;
 vm.runInNewContext(core,mock);
 const c=mock.LunaConsent;
 if(label==='removed'||label==='blocked'){
  c.set({a:true,r:false,m:false});
  assert.equal(c.granted.a,true);
  if(label==='blocked'){assert.equal(c.read().a,true);continue}
  mock.onStorage({key:'luna_consent'});
 }
 if(Object.values(c.granted).some(Boolean)||Boolean(c.choice)!==(label==='reject'))errors.push(label);
}
assert.deepEqual(errors,[]);
console.log('OK: 8 offline consent cases');
