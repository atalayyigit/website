import fs from 'fs'; import vm from 'vm';
// Regression check: every language link on 404.html must land on that language,
// whatever the browser language or the saved site language is (run from repo root).
const root=process.cwd()+'/';
const nf=fs.readFileSync(root+'404.html','utf8');
const links=[...nf.matchAll(/<li><a href="([^"]+)" lang="([^"]+)"/g)].map(m=>[m[1],m[2]]);
const want={en:'/',tr:'/tr/',ru:'/ru/',de:'/de/',es:'/es/',fr:'/fr/','pt-BR':'/pt/',ar:'/ar/',ja:'/ja/',ko:'/ko/','zh-Hans':'/zh-hans/',el:'/el/'};
const scenarios=[['tr-TR browser',['tr-TR'],null],['de-DE browser',['de-DE'],null],['saved ja',['en-US'],'ja'],['en-US browser',['en-US'],null]];
let fail=0;
for(const [href,lang] of links){
  const u=new URL(href,'https://lunareaderapp.com/x/y/z');
  // resolve file by pathname
  const p=u.pathname.endsWith('/')?u.pathname+'index.html':u.pathname; const file=root+p.slice(1);
  if(!fs.existsSync(file)){console.log('MISSING',file);fail++;continue}
  const html=fs.readFileSync(file,'utf8');
  const scripts=[...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m=>m[1]).filter(t=>t.includes('luna_site_language')&&t.includes('location.replace'));
  for(const [name,langs,saved] of scenarios){
    let dest=u.pathname;
    const ctx={location:{search:u.search,pathname:u.pathname,hash:'',origin:u.origin,replace:x=>{dest=new URL(x).pathname}},navigator:{languages:langs,language:langs[0]},localStorage:{getItem:()=>saved},URL,URLSearchParams};
    for(const s of scripts) vm.runInNewContext(s,ctx);
    const ok=dest===want[lang]; if(!ok)fail++;
    if(!ok)console.log('FAIL',lang.padEnd(8),href.padEnd(12),name.padEnd(14),'->',dest);
  }
}
console.log(links.length,'links, failures',fail); process.exit(fail?1:0);
