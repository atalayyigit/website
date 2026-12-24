// Exercise SDK scheduling without clock delays, network traffic or user data.
import fs from 'node:fs';
import assert from 'node:assert/strict';
import vm from 'node:vm';

const source=fs.readFileSync('site-src/partials/head-tracking.html','utf8').match(/<script>([\s\S]*?)<\/script>/)[1];
// Pin the default-on date (see consent.mjs): past = ask first, far future = on by default.
const until=day=>source.replace(/var CMP_OFF_UNTIL = '[^']+';/,"var CMP_OFF_UNTIL = '"+day+"';");
let core=until('2000-01-01');
const all={a:true,r:true,m:true};
function simulate(choice,visibilityState='visible'){
  const scripts=[],frames=[],timers=new Set(),events={};
  const values=new Map();
  if(choice)values.set('luna_consent',JSON.stringify({...choice,ts:Date.now(),v:1}));
  const anchor={parentNode:{insertBefore(tag){tag.parentNode=this;scripts.push(new URL(tag.src).hostname)}}};
  const document={
    querySelector(){return null},documentElement:{classList:{toggle(){}}},cookie:'',
    readyState:'loading',visibilityState,createElement(){return {}},getElementsByTagName(){return [anchor]},
    addEventListener(k,f){(events[k]??=new Set()).add(f)},removeEventListener(k,f){events[k]?.delete(f)},dispatchEvent(){}
  };
  const w={document,location:{hostname:'localhost',search:'',reload(){}},CustomEvent:class{},
    localStorage:{getItem:k=>values.get(k)??null,setItem:(k,v)=>values.set(k,v),removeItem:k=>values.delete(k)},
    addEventListener(){},setTimeout(f,ms){assert.ok(ms<=350);timers.add(f);return f},
    clearTimeout(f){timers.delete(f)},requestAnimationFrame:f=>frames.push(f)};
  w.window=w;
  vm.runInNewContext(core,w);
  return {scripts,choice:w.LunaConsent,frame:()=>frames.splice(0).forEach(f=>f()),
    timeout:()=>[...timers].forEach(f=>f()),event:k=>[...(events[k]||[])].forEach(f=>f())};
}
for(const signal of ['pointerdown','keydown','visibilitychange','timeout','frames']){
  const run=simulate(all);
  assert.equal(run.scripts.length,0);
  if(signal==='timeout')run.timeout();
  else if(signal==='frames'){run.frame();assert.equal(run.scripts.length,0);run.frame()}
  else run.event(signal);
  assert.equal(new Set(run.scripts).size,3);
  run.frame();run.frame();run.timeout();run.event('pointerdown');
  assert.equal(run.scripts.length,3);
}
const stop=simulate(all);
stop.choice.set({});
stop.frame();stop.frame();stop.timeout();
assert.equal(stop.scripts.length,0);
const partial=simulate(all);
partial.choice.set({a:true});
partial.event('pointerdown');
assert.deepEqual(partial.scripts,['www.googletagmanager.com']);
assert.equal(simulate(all,'hidden').scripts.length,3);
const pending=simulate(null);
pending.frame();pending.frame();pending.event('keydown');
assert.equal(pending.scripts.length,0);
core=until('2999-12-31');
const byDefault=simulate(null);
assert.equal(byDefault.scripts.length,0);
byDefault.frame();byDefault.frame();
assert.equal(new Set(byDefault.scripts).size,3);
const refused=simulate({a:false,r:false,m:false});
refused.frame();refused.frame();refused.timeout();refused.event('keydown');
assert.equal(refused.scripts.length,0);
console.log('OK: 11 SDK scheduling cases');
