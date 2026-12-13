// Run from the repository root with existing lighthouse and puppeteer-core tools.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import launcher from 'puppeteer-core';
import lighthouse from 'lighthouse';
import desktop from 'lighthouse/core/config/desktop-config.js';
const [dir,output,runs='1']=process.argv.slice(2);
const root=fs.realpathSync(dir);
const server=http.createServer((req,res)=>{
  const url=new URL(req.url,'http://localhost');
  const file=path.join(root,url.pathname,url.pathname.endsWith('/')?'index.html':'');
  if(!file.startsWith(root+'/')||!fs.existsSync(file)||!fs.statSync(file).isFile()){
    res.writeHead(404).end();return;
  }
  const type={html:'text/html',css:'text/css',js:'text/javascript',webp:'image/webp',png:'image/png',jpg:'image/jpeg',svg:'image/svg+xml',txt:'text/plain'}[file.split('.').pop()];
  res.setHeader('Content-Type',type||'application/octet-stream');
  res.end(fs.readFileSync(file));
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const origin='http://127.0.0.1:'+server.address().port;
fs.mkdirSync(output,{recursive:true});
try {
 for(let i=1;i<=Number(runs);i++) for(const form of ['mobile','desktop']) for(const route of ['/','/tr/','/ar/']){
  const browser=await launcher.launch({executablePath:process.env.CHROME||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',headless:true,args:['--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1']});
  try {
   const page=await browser.newPage();
   await page.setRequestInterception(true);
   page.on('request',r=>r.url().startsWith(origin+'/')||r.url().startsWith('data:')?r.continue():r.abort());
   const {lhr:r}=await lighthouse(origin+route+'?noredirect=1',{logLevel:'error',onlyCategories:['performance','accessibility','best-practices','seo']},form==='desktop'?desktop:undefined,page);
   if(r.runtimeError)throw Error(r.runtimeError.message);
   const scores=Object.values(r.categories).map(c=>Math.round(100*c.score));
   const metrics=['largest-contentful-paint','cumulative-layout-shift','total-blocking-time','total-byte-weight'].map(k=>r.audits[k].numericValue);
   const name=form+'-'+(route.slice(1,-1)||'en')+'-'+i;
   fs.writeFileSync(path.join(output,name+'.json'),JSON.stringify(r));
   console.log(name,...scores,...metrics);
  } finally {await browser.close()}
 }
} finally {server.close()}
