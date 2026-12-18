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
base = 'https://lunareaderapp.com'
paths = [urlsplit(e.text).path for e in ET.parse(root/'sitemap.xml').iter(
    '{http://www.sitemaps.org/schemas/sitemap/0.9}loc') if e.text.startswith(base+'/') and e.text.endswith('/')]
metadata = ['/robots.txt','/sitemap.xml','/llms.txt','/llms-full.txt']
missing = '/not-a-luna-page-131226/'
aliases = ['/tr','/tr/index.html','/index.html', missing, 'https://www.lunareaderapp.com/','http://lunareaderapp.com/']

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
    # Every locale in site-src/locales.json: homepage + 7 guides.
    if len(set(paths))!=len(json.loads((root/'site-src/locales.json').read_text()))*8 or not assets:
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
    # Browsers ignore (and log a console error for) these directives in a report-only policy.
    for d in ('upgrade-insecure-requests','block-all-mixed-content','sandbox'):
        if re.search(r'(^|;)\s*'+d+r'\b',headers.get('content-security-policy-report-only','')):
            failures.append('directive ignored in report-only CSP: '+d)
    return failures

# Repository-only files that must never be served, whatever the status code (a 404 status
# with the file as its body is still a leak). Checked with GET and HEAD.
private = ['/site-src/build.mjs','/site-src/locales.json','/site-src/ppid.json','/site-src/lastmod.json',
           '/site-src/','/.github/site-checks/check-pages.mjs','/.github/workflows/technical-quality.yml','/api/capi/index.js']

def private_files():
    failures=[]
    for p in private:
        args=['curl','-q','-sS','--compressed','--max-time','18','--proto','=https','-o','-','-w','\n%{http_code}']
        for method in ('GET','HEAD'):
            r=subprocess.run(args+(['-I'] if method=='HEAD' else [])+[base+p],capture_output=True)
            body,_,code=r.stdout.rpartition(b'\n')
            file=root/p.lstrip('/')
            leaked=method=='GET' and file.is_file() and body.strip()==file.read_bytes().strip()
            if r.returncode or code.decode()!='404' or leaked:
                failures.append(f'private file reachable: {method} {p} {code.decode()}'+(' (source body served)' if leaked else ''))
    return failures

def csp_mode(raw):
    h={k.lower() for k,_ in (s.split(':',1) for s in raw.splitlines() if ':' in s)}
    return 'enforced' if 'content-security-policy' in h else 'report-only' if 'content-security-policy-report-only' in h else 'none'

if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--match',action='store_true')
    args=parser.parse_args()
    assets=versioned()
    with concurrent.futures.ThreadPoolExecutor(4) as pool:
        rows=list(pool.map(request,paths+metadata+aliases+assets))
    print(json.dumps(rows))
    raw=request('/',True)
    problems=check(rows,raw,assets,args.match)+private_files()
    print('CSP mode: '+csp_mode(raw),file=sys.stderr)
    print(f'{len(private)*2} private-file requests, {len(paths)} pages, {len(metadata)} metadata, {len(aliases)} variants, {len(assets)} assets, {len(problems)} failures',file=sys.stderr)
    if problems:
        print(*problems,sep='\n',file=sys.stderr)
        sys.exit(1)
