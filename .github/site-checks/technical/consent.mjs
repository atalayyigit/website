// Offline regression: corrupt/expired persisted choices and cross-tab removal.
// No network, DOM or user data. The stub records attempts to load providers.
import vm from 'node:vm';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const source=fs.readFileSync('site-src/partials/head-tracking.html','utf8').match(/<script>([\s\S]*?)<\/script>/)[1];
// The default-on period has one date. Tests pin it instead of depending on today's date:
// a past date gives the normal rule (ask first), a far future date the temporary one.
const DATE=/var CMP_OFF_UNTIL = '(\d{4}-\d{2}-\d{2})';/;
assert.equal(source.split('CMP_OFF_UNTIL = ').length,2);
assert.ok(Number.isFinite(Date.parse(source.match(DATE)[1]+'T23:59:59Z')));
const until=day=>source.replace(DATE,"var CMP_OFF_UNTIL = '"+day+"';");
const core=until('2000-01-01'), coreOn=until('2999-12-31');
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
// Default-on period: no stored choice means all three purposes run and nothing is written;
// a stored "reject" is kept; switching off holds, also after another tab's change.
let cases=8;
for(const [label,raw] of Object.entries({missing:null,broken:'{',expired:JSON.stringify({...valid,ts:1}),
  reject:JSON.stringify(valid),partial:JSON.stringify({...valid,a:true}),off:null,removed:null,blocked:null})){
 const writes=[];let stored=raw;
 const mock={location:{hostname:'localhost',search:'',reload(){}},document:{querySelector(){return null},cookie:'',documentElement:{classList:{toggle(k,on){mock.open=on}}},dispatchEvent(){},getElementsByTagName(){return [{parentNode:{insertBefore(){}}}]},createElement(){return {}},head:{appendChild(){}}},
 localStorage:{getItem(){if(label==='blocked')throw Error('blocked');return stored},removeItem(k){if(k==='luna_consent')stored=null},setItem(k,v){writes.push(k);if(k==='luna_consent')stored=v}},
 addEventListener(type,f){if(type==='storage')mock.onStorage=f},setTimeout(){},CustomEvent:class {}};
 mock.window=mock;
 vm.runInNewContext(coreOn,mock);
 const c=mock.LunaConsent, on=()=>['a','r','m'].map(k=>c.granted[k]).join();
 assert.equal(c.defaultOn(),true);
 assert.equal(mock.open,false,label); // the panel never opens by itself
 if(['missing','broken','expired','blocked'].includes(label)){
  assert.equal(on(),'true,true,true',label);assert.equal(c.choice.implied,true,label);
  assert.equal(writes.includes('luna_consent'),false,label);
 }
 if(label==='reject'){assert.equal(on(),'false,false,false');assert.equal(c.choice.implied,undefined)}
 if(label==='partial')assert.equal(on(),'true,false,false');
 if(label==='off'){
  c.set({a:false,r:false,m:false});assert.equal(on(),'false,false,false');
  mock.onStorage({key:'luna_consent'});assert.equal(on(),'false,false,false');
 }
 if(label==='removed'){stored=null;mock.onStorage({key:'luna_consent'});assert.equal(on(),'true,true,true')}
 if(label==='blocked'){c.set({a:false,r:false,m:false});assert.equal(on(),'false,false,false');assert.equal(c.read().a,false)}
 cases++;
}
assert.equal(vm.runInNewContext(core+';LunaConsent.defaultOn()',(m=>(m.window=m,m))({location:{hostname:'localhost',search:''},document:{querySelector(){return null},cookie:'',documentElement:{classList:{toggle(){}}},dispatchEvent(){}},localStorage:{getItem(){return null},removeItem(){},setItem(){}},addEventListener(){},setTimeout(){},CustomEvent:class {}})),false);
console.log('OK: '+cases+' offline consent cases');
