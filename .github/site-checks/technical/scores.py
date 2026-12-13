"""Check the Lighthouse thresholds per form factor, language and run set."""
from pathlib import Path
from statistics import median
import json, sys

def read(folder):
    rows={}
    for f in sorted(Path(folder).glob('*.json')):
        report=json.loads(f.read_text())
        if report.get('runtimeError'): raise ValueError(f)
        values=[report['categories'][k]['score']*100 for k in ('performance','accessibility','best-practices','seo')]
        values.extend(report['audits'][k]['numericValue'] for k in ('largest-contentful-paint','cumulative-layout-shift','total-blocking-time','total-byte-weight'))
        rows.setdefault(f.stem.rsplit('-',1)[0],[]).append(values)
    if set(rows)!={a+'-'+b for a in ('mobile','desktop') for b in ('en','tr','ar')}: raise ValueError('Incomplete test matrix')
    return rows

fail=False
for folder in sys.argv[1:]:
    for route,rows in read(folder).items():
        vals=[median(col) for col in zip(*rows)]
        print(Path(folder).name,route,len(rows),*[round(v,3) for v in vals])
        fail |= min(vals[:3])<95 or vals[3]<100 or vals[4]>2500 or vals[5]>.1
if fail or len(sys.argv)<2: sys.exit(1)
