// Consent and two-tab navigation smoke test. Never contact an SDK, API or store.
import {chromium,webkit,firefox} from 'playwright-core';
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
const engine=process.argv[2]||'chromium', base='https://lunareaderapp.com';
const b=await ({chromium,webkit,firefox})[engine].launch(engine==='chromium'?{channel:'chrome'}:{});
const headers={'Content-Security-Policy':JSON.parse(fs.readFileSync('staticwebapp.config.json')).globalHeaders['Content-Security-Policy-Report-Only']};
let checks=0;
try{
 for(const source of ['instagram','facebook']){
  const c=await b.newContext({serviceWorkers:'block',locale:'en-US'});
  const network=[],errors=[];
  c.on('page',p=>p.on('pageerror',e=>errors.push(e.message)));
  await c.route('**/*',r=>{
    const req=r.request(),u=new URL(req.url());
    if(u.origin===base&&req.method()==='GET'&&!u.pathname.startsWith('/api/')){
      const f=path.resolve('.','.'+u.pathname+(u.pathname.endsWith('/')?'index.html':''));
      if(f.startsWith(process.cwd()+path.sep)&&fs.statSync(f,{throwIfNoEntry:false})?.isFile())
        return r.fulfill({path:f,headers:f.endsWith('.html')?headers:undefined});
      errors.push(u.pathname);return r.abort();
    }
    network.push(u.hostname+u.pathname);
    return r.fulfill({status:200,body:'',contentType:'application/javascript'});
  });
  // These checks cover the normal rule (ask first): move the page clock past the default-on period (CMP_OFF_UNTIL).
  await c.addInitScript(()=>{const now=Date.now.bind(Date);Date.now=()=>now()+4e10});
  const p=await c.newPage(),q=await c.newPage();
  const query='?utm_source='+source+'&utm_campaign=testcase&utm_extra=unexpected&fbclid=sample';
  await p.goto(base+'/tr/'+query);
  await q.goto(base+'/ar/learn/learn-german-with-stories/index.html'+query);
  async function test(ad){
    for(const tab of [p,q]){
      const result=await tab.evaluate(()=>{
        const links=[...document.querySelectorAll('[data-locale-link]')].map(a=>new URL(a.href));
        return [LunaConsent.granted.m,!!sessionStorage.luna_campaign,playReferrer('tap').includes('testcase'),
         links.every(l=>l.searchParams.get('utm_campaign')==='testcase'),
         links.some(l=>l.searchParams.has('utm_extra')||l.searchParams.has('fbclid')),
         !!localStorage.luna_eid];
      });
      assert.deepEqual(result,[ad,ad,ad,ad,false,ad]);
      checks++;
    }
  }
  await test(false);
  await p.locator('[data-cmp-act=reject]').click();
  await q.waitForFunction(()=>window.LunaConsent?.choice?.m===false);
  await test(false);
  assert.equal(network.length,0);
  await p.evaluate(()=>LunaConsent.set({a:true}));
  await q.waitForFunction(()=>window.LunaConsent?.granted.a);
  await test(false);
  await p.waitForTimeout(150);
  assert(network.length>0&&network.every(u=>u.startsWith('www.googletagmanager.com/')));
  await p.evaluate(()=>LunaConsent.set({a:true,r:true,m:true}));
  await q.waitForFunction(()=>window.LunaConsent?.granted.m);
  await test(true);
  await p.waitForTimeout(250);
  for(const host of ['www.clarity.ms','connect.facebook.net'])assert(network.some(x=>x.startsWith(host+'/')));
  const requests=network.length;
  await Promise.all([p.waitForEvent('load'),q.waitForEvent('load'),p.evaluate(()=>LunaConsent.set({}))]);
  await test(false);
  await q.reload();
  await test(false);
  assert.equal(network.length,requests);
  assert.deepEqual(errors,[]);
  await c.close();
 }
 // Default-on period: the page clock is set inside it. No panel, all three providers are tried,
 // a stored "reject" is kept, and switching off from the footer stops them in both tabs.
 {
  const shift=Date.parse('2027-01-10T12:00:00Z')-Date.now();
  const c=await b.newContext({serviceWorkers:'block',locale:'en-US'});
  await c.addInitScript(ms=>{const now=Date.now.bind(Date);Date.now=()=>now()+ms},shift);
  const network=[],errors=[];
  c.on('page',p=>p.on('pageerror',e=>errors.push(e.message)));
  await c.route('**/*',r=>{
    const req=r.request(),u=new URL(req.url());
    if(u.origin===base&&req.method()==='GET'&&!u.pathname.startsWith('/api/')){
      const f=path.resolve('.','.'+u.pathname+(u.pathname.endsWith('/')?'index.html':''));
      if(f.startsWith(process.cwd()+path.sep)&&fs.statSync(f,{throwIfNoEntry:false})?.isFile())
        return r.fulfill({path:f,headers:f.endsWith('.html')?headers:undefined});
      errors.push(u.pathname);return r.abort();
    }
    network.push(u.hostname+u.pathname);
    return r.fulfill({status:200,body:'',contentType:'application/javascript'});
  });
  const tried=()=>['www.googletagmanager.com','www.clarity.ms','connect.facebook.net'].map(h=>network.some(x=>x.startsWith(h+'/')));
  const state=tab=>tab.evaluate(()=>[LunaConsent.defaultOn(),!!LunaConsent.choice?.implied,Object.values(LunaConsent.granted).join(),
    getComputedStyle(document.getElementById('cmp')).display!=='none',localStorage.getItem('luna_consent')!==null]);
  const p=await c.newPage(),q=await c.newPage();
  await p.goto(base+'/tr/?utm_source=instagram&utm_campaign=testcase');
  await q.goto(base+'/ar/learn/learn-german-with-stories/');
  await p.waitForTimeout(500);
  for(const tab of [p,q]){assert.deepEqual(await state(tab),[true,true,'true,true,true',false,false]);checks++}
  assert.deepEqual(tried(),[true,true,true]);
  assert(network.includes('lunareaderapp.com/api/capi'));
  assert(await p.evaluate(()=>playReferrer('tap').includes('testcase')));
  // Footer "Cookie settings": the panel explains the default and every switch is on.
  await p.locator('[data-cmp-open]').click();
  assert.deepEqual(await p.evaluate(()=>[document.querySelector('[data-cmp-text=on]').hidden,document.querySelector('[data-cmp-text=ask]').hidden,
    [...document.querySelectorAll('input[data-cmp]')].every(i=>i.checked)]),[false,true,true]);
  for(const k of ['a','r','m'])await p.locator('input[data-cmp='+k+']').uncheck();
  await Promise.all([p.waitForEvent('load'),q.waitForEvent('load'),p.locator('[data-cmp-act=save]').click()]);
  await p.waitForTimeout(300);
  const before=network.length;
  await p.reload();await q.reload();await p.waitForTimeout(500);
  for(const tab of [p,q]){assert.deepEqual(await state(tab),[true,false,'false,false,false',false,true]);checks++}
  assert.equal(network.length,before);
  assert(await p.evaluate(()=>!playReferrer('tap').includes('testcase')&&!document.cookie.match(/_ga|_fbp|_clck/)));
  assert.deepEqual(errors,[]);
  await c.close();
 }
 console.log(engine,checks,'two-tab state checks passed');
}finally{await b.close()}
