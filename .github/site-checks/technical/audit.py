"""Offline checks for generated pages. Run from repository root with Python 3.9+."""
from collections import Counter, deque
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import urljoin, urlsplit, unquote
import json, re, sys
import xml.etree.ElementTree as ET

BASE = 'https://lunareaderapp.com/'
languages = json.loads(Path('site-src/locales.json').read_text())
sitemap = [e.text for e in ET.parse('sitemap.xml').iter('{http://www.sitemaps.org/schemas/sitemap/0.9}loc')]
pages = {u: Path(u[len(BASE):] + 'index.html') for u in sitemap if u.startswith(BASE) and u.endswith('/')}
errors, ids, links, inventory, assets = [], {}, {}, {}, set()
def check(ok, msg):
    if not ok:
        errors.append(f'{current} {msg}')

current = 'site'
# Every locale has a homepage and 7 guides; the sitemap also lists support.html and privacy.html.
expected_pages = len(languages)*8
check(len(pages)==expected_pages and len(set(sitemap))==len(sitemap)==expected_pages+2, 'sitemap')
check(set(sitemap)-set(pages)=={BASE+'support.html', BASE+'privacy.html'},'unexpected extras')
headers = json.loads(Path('staticwebapp.config.json').read_text())['globalHeaders']
check(headers.get('X-Content-Type-Options')=='nosniff' and headers.get('X-Frame-Options') in ['DENY','SAMEORIGIN'],'headers')
check(any(h.startswith('Content-Security-Policy') for h in headers),'CSP missing')
check('Sitemap: '+BASE+'sitemap.xml' in Path('robots.txt').read_text(),'robots sitemap')

class Document(HTMLParser):
    def __init__(self):
        super().__init__()
        self.tags, self.refs, self.stack = [], [], []
    def handle_starttag(self, tag, attrs):
        d = dict(attrs)
        check(len(attrs)==len(d), f'duplicate attribute {tag} line {self.getpos()[0]}')
        self.tags.append((tag,d))
        if tag not in 'area base br col embed hr img input link meta param source track wbr'.split():
            self.stack.append(tag)
        if tag=='img':
            check('alt' in d,'missing alt')
        for key in ('src','href','data-url'):
            if key in d: self.refs.append((tag,d[key]))
        for key in ('srcset','imagesrcset'):
            for item in d.get(key,'').split(','):
                if item.strip(): self.refs.append(('asset',item.split()[0]))
    def handle_endtag(self,tag):
        check(self.stack and self.stack[-1]==tag, f'unbalanced {tag} line {self.getpos()[0]}')
        if self.stack: self.stack.pop()

for current,f in pages.items():
    html = f.read_text()
    d = Document()
    d.feed(html)
    d.close()
    check(not d.stack,'unclosed tags')
    tags = Counter(t for t,_ in d.tags)
    for key in ['html','head','body','main','title','h1']:
        check(tags[key]==1,key)
    values=[a['id'] for _,a in d.tags if 'id' in a]
    ids[current]=set(values)
    check(len(values)==len(set(values)),'duplicate id')
    for _,a in d.tags:
        for k in ('aria-controls','aria-labelledby','aria-describedby','for'):
            check(all(i in ids[current] for i in a.get(k,'').split()),k)
    lang=next(a['lang'] for t,a in d.tags if t=='html')
    loc=next(l for l in languages if l['lang']==lang)
    prefix=BASE+loc['dir']
    check(current.startswith(prefix),'locale path')
    suffix=current[len(prefix):]
    expected={l['hreflang']:BASE+l['dir']+suffix for l in languages}
    expected['x-default']=BASE+suffix
    alternates=[a for t,a in d.tags if t=='link' and 'hreflang' in a]
    check(len(alternates)==len(languages)+1 and {a['hreflang']:a['href'] for a in alternates}==expected and set(expected.values())<=pages.keys(),'hreflang')
    check([a['href'] for t,a in d.tags if t=='link' and a.get('rel')=='canonical']==[current],'canonical')
    meta={a.get('property',a.get('name')):a.get('content','') for t,a in d.tags if t=='meta'}
    check('noindex' not in meta.get('robots','').lower() and meta.get('og:url')==current,'indexability')
    check(meta.get('description') and meta.get('og:description')==meta.get('twitter:description')==meta.get('description'),'descriptions')
    check(meta.get('og:image')==meta.get('twitter:image') and meta.get('og:title')==meta.get('twitter:title'),'social')
    graph=json.loads(re.search(r'<script type="application/ld\+json">(.*?)</script>',html,re.S)[1])['@graph']
    nodes={n['@type']:n for n in graph}
    app,org,page=map(nodes.get,['SoftwareApplication','Organization','WebPage'])
    check(set(app.get('teaches',[]))=={'English','Spanish','Russian','German','Turkish'},'learning targets')
    check(app['publisher']['@id']==org['@id'] and not set(org.get('sameAs',[])).intersection(app['downloadUrl']),'publisher')
    check(set(app['downloadUrl'])=={'https://apps.apple.com/app/id6740998772','https://play.google.com/store/apps/details?id=com.luna.russianstories'},'store URLs')
    check(page['url']==current and page['inLanguage']==lang,'page language')
    check(page.get('mainEntity',{}).get('@id')==(current+'#article' if suffix else BASE+'#app'),'main entity')
    if suffix: check(nodes['Article'].get('@id')==current+'#article','article id')
    links[current]=[]
    for tag,ref in d.refs:
        if tag in ('a','option') and ref and not ref.startswith('#') and current!=BASE:
            check(urljoin(current,ref)==urljoin(current[:-1],ref)==urljoin(current+'index.html',ref),'alias changes '+ref)
        u=urlsplit(urljoin(current,ref))
        if u.netloc!='lunareaderapp.com': continue
        dest=BASE+u.path[1:]
        if dest in pages:
            if tag=='a':links[current].append((dest,unquote(u.fragment)))
        else:
            check(Path(u.path[1:]).is_file(), 'missing '+u.path)
            assets.add(u.path[1:])
    inventory[current]={'lang':lang,'description_length':len(meta['description']),'links':len(links[current])}
for current,refs in links.items():
    for dest,fragment in refs:
        if fragment: check(fragment in ids[dest],dest+'#'+fragment)
queue=deque([(BASE,0)])
while queue:
    url,depth=queue.popleft()
    if 'depth' in inventory[url]: continue
    inventory[url]['depth']=depth
    queue.extend((url2,depth+1) for url2,_ in links[url])
for current,item in inventory.items():
    check('depth' in item,'orphan')
if len(sys.argv)>1: Path(sys.argv[1]).write_text(json.dumps(inventory,indent=2))
print('pages',len(pages),'links',sum(map(len,links.values())),'assets',len(assets),'depth',Counter(i.get('depth') for i in inventory.values()),'errors',len(errors))
if errors:
    print(*errors[:12],sep='\n')
    sys.exit(1)
