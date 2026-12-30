from pathlib import Path
import os,re,json,zipfile,hashlib,collections,subprocess
os.chdir(Path(__file__).absolute().parent)
seats='NESW'
def seat(idx):return seats[(seats.index(t['Dealer'])+idx)%4]
def parse(raw):
    global t
    raw=re.sub(r'\{[^}]*\}','',raw)
    t=dict(re.findall(r'\[(\w+) "([^"]*)"\]',raw))
    if 'Play' not in t:raise ValueError('no play')
    match=re.fullmatch(r'([1-7])(NT|[SHDC])(X{0,2})',t['Contract'])
    assert match and t['Dealer']==t['Auction'],'contract/dealer'
    level,strain,dbl=match.groups()
    leader=t['Play'];dec=t['Declarer']
    assert leader==seats[(seats.index(dec)+1)%4],'leader'
    calls=[c if c!='Pass' else 'P' for c in re.search(r'\[Auction "."\]([^\[]*)',raw)[1].split() if not c.startswith(('=','$'))]
    if calls and calls[-1]=='AP':calls[-1:]=['P']*3
    bids=[i for i,c in enumerate(calls) if c[0].isdigit()]
    assert calls[-3:]==['P']*3 and bids and calls[bids[-1]]==level+strain,'auction contract'
    assert next(seat(i) for i in bids if calls[i][1:]==strain and i%2==bids[-1]%2)==dec,'declarer'
    assert ''.join(c for c in calls[bids[-1]+1:] if c!='P') in ([dbl] if dbl!='XX' else ['XXX']),'double'
    rawhands=t['Deal'][2:].split()
    hands={seats[(seats.index(t['Deal'][0])+i)%4]:[s+c for s,rs in zip('SHDC',h.split('.')) for c in rs] for i,h in enumerate(rawhands)}
    assert len(hands)==4 and all(len(h)==13 for h in hands.values()) and set(sum(hands.values(),[]))=={s+c for s in 'SHDC' for c in 'AKQJT98765432'},'hand'
    hc={s:h[:] for s,h in hands.items()}
    move=[];tricks=0;start=leader
    for line in re.search(r'\[Play "."\]([^\[]*)',raw)[1].strip().splitlines():
        row=line.split()
        if not row or row==['*']:continue
        assert len(row)==4,'columns'
        played=[]
        for i in range(4):
            player=seats[(seats.index(start)+i)%4]
            card=row[(seats.index(player)-seats.index(leader))%4]
            if card=='-':continue
            assert i==len(played) and card in hc[player],'card'
            if played:assert card[0]==played[0][1][0] or not any(x[0]==played[0][1][0] for x in hc[player]),'revoke'
            hc[player].remove(card);played.append((player,card));move.append(card)
        if len(played)!=4:break
        start=max(played,key=lambda z: (z[1][0]==strain,z[1][0]==played[0][1][0],'23456789TJQKA'.index(z[1][1])))[0]
        tricks+=seats.index(start)%2==seats.index(dec)%2
    assert move and tricks<=int(t['Result'])<=tricks+13-len(move)//4,'result'
    k=hashlib.sha256(' '.join(''.join(sorted(hands[s])) for s in seats).encode()).hexdigest()
    return dict(key=k,event=['Soloway','Vanderbilt','Swedish','Spingold'][ix],id=f"{ix}:{n[:-4]}:{t['Board']}:{t['Room']}",stage=t['Site'],board=t['Board'],room=t['Room'],dealer=t['Dealer'],vul=t['Vulnerable'],auction=' '.join(calls),result=int(t['Result']),play=move,p=dict(hands=hands,contract=dict(level=int(level),strain=strain,declarer=dec,doubled=len(dbl)),leader=leader,current=[],won=[0,0],history=[]))
allrows=[];excluded=[]
for ix,src in enumerate(json.load(open('sources.json'))):
    file=Path(src['name'])
    if not file.exists():subprocess.run(['curl.exe','-fsSL','--retry','3',src['url'],'-o',str(file)],check=True)
    assert hashlib.sha256(file.read_bytes()).hexdigest()==src['sha256']
    z=zipfile.ZipFile(file)
    for n in sorted(z.namelist()):
        for j,raw in enumerate(re.split(r'(?=\[Event ")',z.read(n).decode('latin1').replace('\r',''))[1:]):
            try:allrows.append(parse(raw))
            except Exception as e:excluded.append([n,j,str(e)])
pools=collections.defaultdict(list)
for r in allrows:pools[r['key']].append(r)
select=[min(pools[k],key=lambda b:hashlib.sha256(('tricktrace2026'+b['id']).encode()).digest()) for k in sorted(pools)]
for name,rs in [('all',allrows),('boards',select),('excluded',excluded)]:
    Path(name+'.json').write_text(json.dumps(rs,separators=(',',':')))
print('Excluded',collections.Counter(r[2] for r in excluded))
for group in [allrows,select]:
    print(len(group),collections.Counter(r['event'] for r in group),collections.Counter(r['room'] for r in group),sum(len(r['play'])==52 for r in group))
print(collections.Counter(map(len,pools.values())))

if Path('../real-match/boards.json').exists():assert not ({x['key'] for x in select}&{r['key']for r in json.load(open('../real-match/boards.json'))})
