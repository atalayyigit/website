// Model the HTML returned by SWA without hitting Azure, SDKs, stores or CAPI.
import { chromium, webkit, firefox } from 'playwright-core';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
const engine=process.argv[2] || 'chromium';
const browser=await ({chromium,webkit,firefox})[engine].launch(engine==='chromium'?{channel:'chrome'}:{});
const site='https://lunareaderapp.com';
const urls=[...fs.readFileSync('sitemap.xml','utf8').matchAll(/<loc>https:\/\/lunareaderapp\.com(\/[^<]+\/)<\/loc>/g)].map(m=>m[1]);
// Every locale has a homepage and 7 guides; the English homepage (/) is not matched here.
assert.equal(urls.length,JSON.parse(fs.readFileSync('site-src/locales.json','utf8')).length*8-1);
const query='?utm_source=instagram&utm_campaign=qa%20sample&noredirect=1#top';
const cfg=JSON.parse(fs.readFileSync('staticwebapp.config.json'));
const errors=[];
let loads=0;
try{
 const ctx=await browser.newContext({serviceWorkers:'block',locale:'en-US',reducedMotion:'reduce'});
 await ctx.route('**/*',r=>{
   const req=r.request(),u=new URL(req.url());
   if(u.origin!==site||req.method()!=='GET'||u.pathname.startsWith('/api/')){
     errors.push('unexpected network '+u.hostname);return r.abort();
   }
   const rewrite=cfg.routes.find(it=>it.route===u.pathname)?.rewrite;
   let file=path.resolve('.','.'+(rewrite||u.pathname));
   if(fs.statSync(file,{throwIfNoEntry:false})?.isDirectory())file=path.join(file,'index.html');
   if(!file.startsWith(process.cwd()+path.sep)||!fs.statSync(file,{throwIfNoEntry:false})?.isFile()){
     errors.push(u.pathname);return r.abort();
   }
   const headers=file.endsWith('.html')?{'Content-Security-Policy':cfg.globalHeaders['Content-Security-Policy-Report-Only']}:undefined;
   return r.fulfill({path:file,headers});
 });
 // These checks cover the normal rule (ask first): move the page clock past the default-on period (CMP_OFF_UNTIL).
 await ctx.addInitScript(()=>{const now=Date.now.bind(Date);Date.now=()=>now()+4e10});
 const p=await ctx.newPage();
 p.setDefaultTimeout(5000);
 p.on('pageerror',e=>errors.push(e.message));
 p.on('console',m=>{if(m.type()==='error')errors.push(m.text().slice(0,100))});
 for(const route of urls){
   if(engine!=='chromium'&&!['/tr/','/ar/','/ru/learn/learn-german-with-stories/'].includes(route))continue;
   for(const alias of [route.slice(0,-1),route+'index.html']){
     const resp=await p.goto(site+alias+query);
     assert.equal(resp.status(),200);
     assert.equal(p.url(),site+route+query);
     const state=await p.evaluate(()=>[
       document.querySelector('link[rel=canonical]').href,
       window.LunaConsent?.choice === null,
       document.querySelector('[data-locale-link][aria-current]').pathname,
       sessionStorage.getItem('luna_campaign'),
       [...document.querySelectorAll('a[data-locale-link],a[data-store]')].some(a=>a.href.includes('qa%20sample')||a.href.includes('qa+sample'))
     ]);
     assert.deepEqual(state,[site+route,true,route,null,false]);
     loads++;
   }
 }
 for(const route of cfg.routes.filter(it=>it.rewrite==='/luna/legacy-redirect.html')){
   await p.goto(site+route.route+query,{waitUntil:'commit'});
   await p.waitForURL(site+'/'+query);
   loads++;
 }
 assert.deepEqual(errors,[]);
 console.log(engine,loads,'alias/legacy loads OK, consent pending, local CSP enforced');
}finally{await browser.close()}
