// Offline. No store clicks or native app launches. Requires playwright-core and axe-core.
import {chromium,webkit,firefox} from 'playwright-core';
import fs from 'node:fs';
import path from 'node:path';
import {createRequire} from 'node:module';
import assert from 'node:assert/strict';
const require=createRequire(import.meta.url);
const root=fs.realpathSync(process.argv[2]||'.'), origin='https://lunareaderapp.com';
const headers=JSON.parse(fs.readFileSync(path.join(root,'staticwebapp.config.json'))).globalHeaders;
const engines={chromium,webkit,firefox};
const name=process.argv[3]||'chromium';
const browser=await engines[name].launch(name==='chromium'?{channel:'chrome'}:{});
const routes=[...fs.readFileSync(root+'/sitemap.xml','utf8').matchAll(/<loc>https:\/\/lunareaderapp\.com(\/[^<]*?\/|\/)<\/loc>/g)].map(m=>m[1]);
const localeCount=JSON.parse(fs.readFileSync(path.join(root,'site-src/locales.json'))).length;
assert.equal(routes.length,localeCount*8);
let failures=[],count=0,checks=0;
try{
for(const js of [true,false]){
 const c=await browser.newContext({locale:'en-US',serviceWorkers:'block',javaScriptEnabled:js,reducedMotion:'reduce',viewport:{width:320,height:568}});
 // These checks cover the normal rule (ask first): move the page clock past the default-on period (CMP_OFF_UNTIL).
 await c.addInitScript(()=>{const now=Date.now.bind(Date);Date.now=()=>now()+4e10});
 const p=await c.newPage();
 p.setDefaultTimeout(3000);
 let current,allowMocks=false;
 const fail=(...args)=>failures.push([current,js,...args]);
 await c.route('**/*', r=>{
  const u=new URL(r.request().url()),f=path.resolve(root,'.'+u.pathname+(u.pathname.endsWith('/')?'index.html':''));
  if(u.origin===origin&&f.startsWith(root+path.sep)&&fs.statSync(f,{throwIfNoEntry:false})?.isFile())return r.fulfill({path:f,headers:f.endsWith('.html')?headers:undefined});
  if(allowMocks&&u.origin!==origin)return r.fulfill({body:'',contentType:'application/javascript'});
  fail('request',u.pathname);return r.abort();
 });
 p.on('pageerror',e=>fail('js',e.message));
 p.on('console',m=>{if(m.type()==='error')fail('console',m.text().slice(0,100))});
 for(const route of routes){
  if(!process.env.ALL_LOCALES&&name!=='chromium'&&!['/','/ar/','/tr/','/de/','/es/','/el/','/ru/learn/learn-russian-with-stories/'].includes(route))continue;
  current=route;
  await p.goto(origin+route);count++;
  const result=await p.evaluate(()=>[document.querySelector('link[rel=canonical]')?.href,document.head.querySelectorAll('link[hreflang]').length,document.documentElement.scrollWidth>innerWidth,document.querySelectorAll('h1').length]);
  if(JSON.stringify(result)!==JSON.stringify([origin+route,localeCount+1,false,1]))fail('document',result);
  if(!js)continue;
  if(process.env.CAPTURES && ['/', '/ar/', '/tr/', '/de/learn/learn-german-with-stories/'].includes(route)){
   fs.mkdirSync(process.env.CAPTURES,{recursive:true});
   for(const width of [1440,320]){
    await p.setViewportSize({width,height:width===320?568:900});
    await p.evaluate(()=>Promise.all([...document.images].filter(i=>i.loading!=='lazy').map(i=>i.decode().catch(()=>{}))));
    await p.screenshot({path:path.join(process.env.CAPTURES,route.replaceAll('/','_')+width+'.png'),animations:'disabled'});
   }
  }
  if(!route.includes('/learn/')||route.includes('/ru/learn/')){
   await p.locator('.menu-toggle').focus();await p.keyboard.press('Enter');
   await p.keyboard.press(name==='webkit'&&process.platform==='darwin'?'Alt+Tab':'Tab');
   if(!await p.locator('#navigation :focus').count())fail('tab',await p.evaluate(()=>{const e=document.activeElement,n=document.getElementById('navigation');return [e&&(e.tagName+(e.id?'#'+e.id:'')+(e.className?'.'+e.className:'')),n.getAttribute('aria-expanded')??document.querySelector('.menu-toggle').getAttribute('aria-expanded'),getComputedStyle(n).display,n.scrollHeight>n.clientHeight]}));
   await p.keyboard.press('Escape');
   if(!await p.locator('.menu-toggle:focus').count())fail('escape');
   const target=p.locator('a[data-store=ios]').last();
   if(await target.count()){
    await p.evaluate(()=>{let els=[...document.querySelectorAll('a[href],button,input,select,summary')].filter(e=>e.offsetHeight&&e.tabIndex>=0);els[els.indexOf([...document.querySelectorAll('a[data-store=ios]')].pop())-1]?.focus()});
    await p.keyboard.press(name==='webkit'&&process.platform==='darwin'?'Alt+Tab':'Tab');await p.waitForTimeout(100);
    const r=await target.evaluate(e=>{let a=e.getBoundingClientRect();return [document.activeElement===e,Math.round(a.top),Math.round(a.bottom),e.contains(document.elementFromPoint(a.x+a.width/2,a.y+a.height/2))]});
    if(!r[0]||!r[3]||r[2]>568)fail('footer',r);
   }
  }
  if(!route.includes('/learn/')){
   // The footer check above leaves the page scrolled to the bottom. Bring the demo back into view
   // and let the page finish painting before clicking: on a cold page, Linux WebKit's software
   // renderer needs 1-3 s for that first paint, which otherwise eats the click's 3 s budget.
   // The click itself still has to complete within the normal timeout.
   const settle=Date.now();
   await p.evaluate(()=>new Promise(r=>{document.querySelector('[data-story]').scrollIntoView({block:'center'});requestAnimationFrame(()=>requestAnimationFrame(r));}));
   if(process.env.LOG_SETTLE)console.log('settle',route,Date.now()-settle);
   for(const lang of ['en','tr','ru','de','es']){
    await p.locator('[data-story="'+lang+'"]').click();
    if(!await p.locator('#story-body[lang="'+lang+'"] .word').count()||!await p.locator('#drill-blank[lang="'+lang+'"]').count())fail('demo',lang);
    if(process.env.CHECK_LABELS && !await p.evaluate(lang=>{
     const b=document.querySelector('#story-body .word');
     return document.querySelector('#story-name').lang===lang &&
       b.getAttribute('aria-label').endsWith(document.querySelector('[data-translate]').dataset.translate);
    },lang))fail('language label',lang);
    checks++;
   }
  }
  if(!route.includes('/learn/')||route.endsWith('/learn/learn-german-with-stories/')){
   await p.waitForTimeout(300); // wait for the active tab's 200 ms color transition
   await p.addScriptTag({path:require.resolve('axe-core/axe.min.js')});
   const v=await p.evaluate(async()=> (await axe.run({runOnly:{type:'tag',values:['wcag2a','wcag2aa','wcag21a','wcag21aa','wcag22aa']}})).violations.map(i=>[i.id,i.nodes.length,i.nodes[0].target]));
   if(v.length)fail('axe',v);
  }
 }
 if(js){
  current='consent';
  await p.goto(origin+'/?utm_source=instagram&utm_campaign=probe&utm_extra=bad');
  await p.locator('[data-cmp-act=reject]').click();
  if(await p.evaluate(()=>!!sessionStorage.luna_campaign||playReferrer('tap').includes('probe')))fail('reject');
  allowMocks=true;
  await p.evaluate(()=>LunaConsent.set({m:true}));
  if(!await p.evaluate(()=>playReferrer('tap').includes('probe')))fail('accept');
  await p.evaluate(()=>LunaConsent.set({m:false}));await p.waitForTimeout(600);
  if(await p.evaluate(()=>!!sessionStorage.luna_campaign||playReferrer('tap').includes('probe')))fail('withdraw');
 }
 await c.close();
}
} finally {await browser.close();console.log(JSON.stringify({name,count,checks,failures}))}
if(failures.length)process.exitCode=1;
