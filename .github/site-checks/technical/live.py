"""Read-only audit. --match checks every canonical page, metadata and versioned site script/style."""
import argparse
import concurrent.futures
import hashlib
import json
from pathlib import Path
import re
import subprocess
import sys
from urllib.parse import urljoin, urlsplit
import xml.etree.ElementTree as ET

root = Path(__file__).resolve().parents[3]
base = 'https://lunasoft.com.tr'
paths = [urlsplit(e.text).path for e in ET.parse(root/'sitemap.xml').iter(
    '{http://www.sitemaps.org/schemas/sitemap/0.9}loc') if e.text.startswith(base+'/') and e.text.endswith('/')]
metadata = ['/robots.txt','/sitemap.xml','/llms.txt','/llms-full.txt']
missing = '/not-a-luna-page-131226/'
aliases = ['/tr','/tr/index.html','/index.html', missing, 'https://www.lunasoft.com.tr/','http://lunasoft.com.tr/']

def local(p):
    name = urlsplit(p).path
    file = (root / name.lstrip('/') / 'index.html') if name.endswith('/') else (root / name.lstrip('/'))
    if root not in file.resolve().parents:
        raise ValueError('unsafe path')
    return file

def versioned():
    resources=set()
    for p in paths:
        for ref in re.findall(r'(?:href|src)="([^"]+\.(?:css|js)\?v=[a-f0-9]+)"',local(p).read_text()):
            dest=urljoin(base+p,ref)
            if dest.startswith(base+'/luna/'):
                resources.add(dest[len(base):])
    return sorted(resources)

def request(p, headers=False):
    url=p if p.startswith('http') else base+p
    args=['curl','-q','-sS','--compressed','--max-time','18','--proto','=https,http','--proto-redir','=https',
          '-L','--max-redirs','5']
    if headers:
        return subprocess.check_output(args+['-I',url]).decode('latin-1')
    result=subprocess.run(args+['-w','\n%{http_code} %{num_redirects} %{url_effective} %{content_type}',url],capture_output=True)
    body,_,info=result.stdout.rpartition(b'\n')
    file=local(p)
    return [p,result.returncode,info.decode(),hashlib.sha256(body).hexdigest(),file.is_file() and body==file.read_bytes()]

def check(rows, raw, assets, match):
    failures=[]
    if len(set(paths))!=88 or not assets:
        failures.append('incomplete manifest')
    for p,err,info,digest,equal in rows:
        parts=info.split()
        if err or len(parts)<3:
            failures.append('request failed '+p)
            continue
        status,count,final=parts[:3]
        if p==missing:
            ok=(status,count)==('404','0')
        elif p in ['/tr','/tr/index.html']:
            ok=status=='200' and ((count=='0' and digest==next(r[3] for r in rows if r[0]=='/tr/')) or
                                  (count=='1' and final==base+'/tr/'))
        elif p in aliases:
            ok=status=='200' and count=='1' and final==base+'/'
        else:
            ok=status=='200' and count=='0' and final==base+p and (not match or equal)
        if not ok:
            failures.append('unexpected status, destination or body '+p)
    headers={k.lower():v.strip().lower() for k,v in (s.split(':',1) for s in raw.splitlines() if ':' in s)}
    for key,expected in [('x-content-type-options','nosniff'),('x-frame-options','sameorigin'),('referrer-policy','same-origin')]:
        if headers.get(key)!=expected:
            failures.append(key)
    age=re.search(r'max-age=(\d+)',headers.get('strict-transport-security',''))
    if not age or int(age[1])<31536000:
        failures.append('HSTS')
    if not headers.get('permissions-policy') or not any(headers.get(h) for h in ('content-security-policy','content-security-policy-report-only')):
        failures.append('CSP/Permissions-Policy')
    return failures

if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--match',action='store_true')
    args=parser.parse_args()
    assets=versioned()
    with concurrent.futures.ThreadPoolExecutor(4) as pool:
        rows=list(pool.map(request,paths+metadata+aliases+assets))
    print(json.dumps(rows))
    problems=check(rows,request('/',True),assets,args.match)
    print(f'{len(paths)} pages, {len(metadata)} metadata, {len(aliases)} variants, {len(assets)} assets, {len(problems)} failures',file=sys.stderr)
    if problems:
        print(*problems,sep='\n',file=sys.stderr)
        sys.exit(1)
