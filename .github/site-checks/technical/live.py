"""Read only public documents. No scripts, cookies or tracking."""
import hashlib, json, pathlib, subprocess, re, concurrent.futures
root=pathlib.Path(__file__).resolve().parents[3]
base='https://lunasoft.com.tr'
paths=[u for u in re.findall(r'<loc>https://lunasoft.com.tr(/[^<]+|/)</loc>',(root/'sitemap.xml').read_text()) if u.endswith('/')]
def fetch(p):
    url=p if p.startswith('http') else base+p
    result=subprocess.run(['curl','-sS','--compressed','--max-time','18','--proto','=https,http','--proto-redir','=https','-L','--max-redirs','5','-w','\n%{http_code} %{num_redirects} %{url_effective} %{content_type}',url],capture_output=True)
    body,_,info=result.stdout.rpartition(b'\n')
    path=root/(p.strip('/')+('/index.html' if p.endswith('/') and p!='/' else 'index.html' if p=='/' else ''))
    return [p,result.returncode,info.decode(),hashlib.sha256(body).hexdigest(),path.is_file() and body==path.read_bytes()]
if __name__=='__main__':
    checks=paths+['/robots.txt','/sitemap.xml','/llms.txt','/llms-full.txt','/tr','/tr/index.html','/index.html','/not-a-luna-page-131226/','https://www.lunasoft.com.tr/','http://lunasoft.com.tr/']
    with concurrent.futures.ThreadPoolExecutor(4) as pool:
        rows=list(pool.map(fetch,checks))
    print(json.dumps(rows))
    if any(r[1] or not r[2].startswith('200 0 ') for r in rows[:len(paths)]) or not rows[-3][2].startswith('404 '): raise SystemExit(1)
