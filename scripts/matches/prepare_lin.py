from pathlib import Path
import json,os,zipfile,hashlib,re,subprocess,collections
os.chdir(Path(__file__).resolve().parent)
deck={s+r for s in 'SHDC' for r in 'AKQJT98765432'}
seats='NESW'
def parse(row,result):
    t=re.findall(r'([a-z]{2})\|([^|]*)\|',row,re.I)
    f=dict(t)
    raw=f['md']
    dealer='SWNE'[int(raw[0])-1]
    hands={s:[suit+c for suit,rs in re.findall(r'([SHDC])([AKQJT98765432]*)',h.upper().replace('10','T')) for c in rs] for s,h in zip('SWNE',raw[1:].split(','))}
    if not hands.get('E'):hands['E']=sorted(deck-set(sum(hands.values(),[])))
    assert len(hands)==4 and all(len(h)==13 for h in hands.values()) and set(sum(hands.values(),[]))==deck,'hands'
    vul={'o':'None','0':'None','n':'NS','e':'EW','b':'All'}[f['sv'].lower()]
    calls=[v.upper().replace('!','').replace('?','') for k,v in t if k=='mb']
    calls=[{'D':'X','R':'XX','PASS':'P'}.get(c,c+'T' if c.endswith('N') else c) for c in calls]
    bids=[i for i,c in enumerate(calls) if c[0].isdigit()]
    assert calls[-3:]==['P']*3 and bids,'auction'
    last=bids[-1];bid=calls[last]
    dec=seats[(seats.index(dealer)+next(i for i in bids if calls[i][1:]==bid[1:] and i%2==last%2))%4]
    dbl=2 if 'XX' in calls[last:] else int('X' in calls[last:])
    c=re.fullmatch(r'(\d)([SHDCN])([NESW])(X{0,2})(=|[-+]\d+)',result.upper())
    assert c and c[1]+c[2]==bid[:2] and c[3]==dec and len(c[4])==dbl,'result vs contract'
    score=int(bid[0])+6+(int(c[5]) if c[5]!='=' else 0)
    move=[v.upper().replace('10','T') for k,v in t if k=='pc']
    assert move,'no play'
    leader=seats[(seats.index(dec)+1)%4]
    start=leader;hc={s:h[:] for s,h in hands.items()};tricks=0
    for j in range(0,len(move),4):
        row=move[j:j+4];played=[]
        for k,card in enumerate(row):
            player=seats[(seats.index(start)+k)%4]
            assert card in hc[player],'play'
            assert card[0]==row[0][0] or not any(x[0]==row[0][0] for x in hc[player]),'revoke'
            hc[player].remove(card);played.append((player,card))
        if len(row)<4:break
        start=max(played,key=lambda z: (z[1][0]==bid[1:],z[1][0]==row[0][0],'23456789TJQKA'.index(z[1][1])))[0]
        tricks+=seats.index(start)%2==seats.index(dec)%2
    assert tricks<=score<=tricks+13-len(move)//4,'result'
    key=hashlib.sha256(' '.join(''.join(sorted(hands[s])) for s in seats).encode()).hexdigest()
    return dict(key=key,event='Vanderbilt '+year,id=year+':'+name+':'+qx,room=qx[0],dealer=dealer,vul=vul,auction=' '.join(calls),result=score,play=move,p=dict(hands=hands,contract=dict(level=int(bid[0]),strain=bid[1:],declarer=dec,doubled=dbl),leader=leader,current=[],won=[0,0],history=[]))
pools=collections.defaultdict(list);excluded=[]
for src in json.load(open('lin.json')):
    file=Path(src['name'])
    if not file.exists():subprocess.run(['curl.exe','-fsSL','--retry','3',src['url'],'-o',str(file)],check=True)
    assert hashlib.sha256(file.read_bytes()).hexdigest()==src['sha256']
    z=zipfile.ZipFile(file)
    for name in sorted(z.namelist()):
        if name=='S1.lin' and 'S1-mod.lin' in z.namelist():continue
        raw=z.read(name).decode('latin1');year=re.search('202[2-5]',raw.split('|')[1])[0]
        results=re.search(r'rs\|([^|]*)',raw)[1].split(',')
        rows=re.split(r'(?=qx\|)',raw)[1:]
        start=min(int(re.search(r'qx\|.(\d+)',r)[1]) for r in rows)
        for row in rows:
            qx=re.search(r'qx\|([oc]\d+)',row)[1]
            idx=2*(int(qx[1:])-start)+int(qx[0]=='c')
            try:
                b=parse(row,results[idx])
                pools[b['key']].append(b)
            except Exception as e:excluded.append([year,name,qx,str(e)])
select=[min(pools[k],key=lambda b:hashlib.sha256(('tricktrace2026'+b['id']).encode()).digest()) for k in sorted(pools)]
for name,rs in [('holdout',select),('excluded-lin',excluded)]:
    Path(name+'.json').write_text(json.dumps(rs,separators=(',',':')))
print(len(select),collections.Counter(x['event'] for x in select),collections.Counter(r[3] for r in excluded),collections.Counter(map(len,pools.values())))
for file in ['boards.json','../real-match/boards.json']:
    if Path(file).exists():assert not ({x['key'] for x in select}&{r['key']for r in json.load(open(file))})
Path('joint.json').write_text(json.dumps(select+json.load(open('boards.json')),separators=(',',':')))
