from pathlib import Path
import json,statistics as st,sys,os,math,random
os.chdir(Path(__file__).resolve().parent)
def read(name):return {x['id']:x for x in map(json.loads,open(name+'.jsonl',encoding='utf8'))}
boards={x['id']:x for x in json.load(open('joint.json'))}
def stats(a):
 return [len(a),sum(x[0] for x in a),sum(x[1] for x in a),sum(x[2] for x in a),sum(x[3] for x in a),sum(x[4] for x in a),round(st.mean(x[5] for x in a),5)]
def measure(pair,b,k,decl):
  d=pair['dd'];t=b['p']['contract']['level']+6
  lo=min(d.values());hi=max(d.values())
  m=pair[k] if 'card' in pair[k] else pair['blind']
  loss=abs((hi if decl else lo)-d[m['card']])
  critical=lo<t<=hi
  assert d.keys()==m['pred'].keys()
  return (int(not loss),loss,int(critical and ((d[m['card']]>=t)==decl)),int(critical),int(lo!=hi),st.mean((pr-int((d[c]>=t)==decl))**2 for c,pr in m['pred'].items()))
def paired_ci(subset,left,right):
 # Resample boards (not positions, let alone the 13 correlated leads) as clusters.
 totals={}
 for a,b,(_,_,board) in zip(left,right,subset):
  r=totals.setdefault(board['id'],[0]*6)
  r[0]+=1;r[1]+=b[0]-a[0];r[2]+=b[1]-a[1];r[3]+=b[2]-a[2];r[4]+=a[3];r[5]+=b[5]-a[5]
 rows=list(totals.values())
 rng=random.Random(741019)
 draws=[]
 for _ in range(3000):
  n,h,l,c,d,p=map(sum,zip(*rng.choices(rows,k=len(rows))))
  if d:draws.append([100*h/n,100*l/n,100*c/d,p/n])
 return [[round(sorted(v)[int(x*len(v))],5) for x in (.025,.975)] for v in zip(*draws)]
def scores(n=64):
  suffix=str(n)+('-two' if n==256 else '')
  A,B=read('before'+suffix),read('after'+suffix)
  print(len(A),len(B))
  assert boards.keys()==A.keys()==B.keys()
  for kind,subset in [('joint',boards),('discovery',{i:b for i,b in boards.items() if not i.startswith('202')}),('holdout',{i:b for i,b in boards.items() if i.startswith('202')})]:
    print(kind)
    report(A,B,subset,n)
def report(A,B,boards,n):
  print('n hits loss criticalHit critical diff brier')
  for decl in ([True] if n==256 else [False,True]):
    data=[]
    for i,b in boards.items():
      a=A[i]['two'] if decl else [A[i]['lead']]
      c=B[i]['two'] if decl else [B[i]['lead']]
      assert len(a)==len(c)
      for x,y in zip(a,c):
        assert x['dd']==y['dd'] and x.get('j')==y.get('j')
        data.append((x,y,b))
    print('two' if decl else 'lead',len(data),'coverage',*[sum('card' in r[j]['auto'] for r in data) for j in [0,1]])
    print('full',*[sum(r[j]['auto'].get('exhaustive',False) or r[j]['auto'].get('count',0)>=(n//2 if decl else n) for r in data) for j in [0,1]])
    for name,k,subset in [('blind','blind',data),('auto','auto',data),('common','auto',[r for r in data if all('card' in r[j]['auto'] for j in [0,1])])]+([('trick'+str(t),'auto',[r for r in data if r[0]['trick']==t]) for t in (1,4,7,10)] if decl else []):
      if not subset or (n==256 and k=='blind'):continue
      left,right=([measure(r[j],r[2],k,decl) for r in subset] for j in [0,1])
      print(name,stats(left),stats(right),'win/loss',sum(x[0]<y[0] for x,y in zip(left,right)),sum(x[0]>y[0] for x,y in zip(left,right)))
      if name=='auto':
        print('Paired 95% CI [optimal pp, loss/100, critical pp, brier]',paired_ci(subset,left,right))
def timings():
 for file in ['browser','default']:
  if not Path(file+'.jsonl').exists():continue
  data=read(file);print(file,len(data))
  for metric in ['cold','more','opening','single','line','flow','fresh','repeated']:
   def get(v):
    if metric=='opening':return v['cold']['ms']+v['more']['ms']
    if metric=='flow':return v['single']['ms']+v['line']['ms']
    return v[metric]['ms']
   series=[[get(r[key]) for r in data.values()] for key in 'AB']
   m=[st.median(v) for v in series]
   print(metric,*[round(x,2) for x in m],round(100*(1-m[1]/m[0]),1),'% P90',*[round(sorted(v)[math.ceil(.9*len(v))-1]) for v in series])
 if Path('live1000.jsonl').exists():
  data=read('live1000')
  print('Direct 1000 median ms',len(data))
  for metric in ['preview','cold']:
   print(metric,*[round(st.median((row[k].get(metric) or row[k]['cold'])['ms'] for row in data.values()),2) for k in 'AB'])
if __name__=='__main__':
 if 'time' not in sys.argv:scores(int(sys.argv[1]) if len(sys.argv)>1 else 64)
 timings()
