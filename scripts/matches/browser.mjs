import {chromium} from '@playwright/test'
import fs from 'node:fs'
import assert from 'node:assert/strict'
const boards=JSON.parse(fs.readFileSync('holdout.json'))
const ports=process.argv.slice(2,4),N=Number(process.argv[4]||16),times=Number(process.argv[5]||4)
// Preselect by the baseline's ability to sample, never by who wins or how fast.
const records = new Map(fs.readFileSync('before64.jsonl','utf8').trim().split('\n').map(line=>{
  const r=JSON.parse(line);return [r.id,r]
}))
const common=boards.filter(b=>{
 const old=records.get(b.id)
 return old?.lead.auto.count===64 && old.two.some(x=>x.j===1 && x.auto.count===32)
})
const browser=await chromium.launch({channel:'chrome',headless:true})
async function trial(b,k,mode){
 const p=await browser.newPage()
 try{
 const issues=[]
 p.on('pageerror',e=>issues.push(e.message))
 await p.goto('http://127.0.0.1:'+ports[k]+'/')
 const result=await p.evaluate(async ({p,lead,mode,k,calls,dealer,vul})=>{
   const {compute,play,inferenceSettings,clearSimulationCache,inferCCBA}=window.realBench
   const {model,constraints}=inferenceSettings?.(calls,dealer,vul)??inferCCBA(calls,dealer,vul)
   const seed=20260905
   const one=async (method,args)=>{
     const start=performance.now()
     const d=await compute(method,args,undefined,300000)
     const ms=performance.now()-start
     if(d.decisions) return {ms,samples:d.decisions.map(v=>v.samples),nExact:d.decisions.filter(v=>v.exhaustive).length,first:d.decisions[0],decisions:d.decisions,line:d.tricks.flatMap(t=>t.cards.map(v=>v.card)),total:d.declarerTricks}
     return {ms,workers:d.workers,used:d.samples,reused:d.reused??0,timing:[d.samplingMs,d.solveMs],moves:d.moves,card:d.moves[0].card,score:d.moves[0].success,fingerprint:d.moves.map(v=>v.card+'/'+v.success)}
   }
   if (mode===2) {
   const t=performance.now()
   let preview=null
   const cold=await one('openingLead',[p,1000,seed,constraints,'contract','beat',{model,preview:r=>{
     preview={ms:performance.now()-t,samples:r.samples,moves:r.moves}
   }}])
   return {cold,preview,cores:navigator.hardwareConcurrency}
   }
   const opening=amount=>one('openingLead',[p,amount,seed,constraints,'contract','beat',{model}])
   const cold=await opening(mode?250:64)
   const more=await opening(mode?1000:128)
   const q=play(p,lead)
   const args=[q,mode?128:32,seed,constraints,'contract',model]
   const single=await one('sample',args)
   const line=await one('twoHandLine',args)
   const repeated=await one('twoHandLine',args)
   clearSimulationCache()
   const fresh=await one('twoHandLine',args)
   return {cold,more,line,single,repeated,fresh,cores:navigator.hardwareConcurrency}
 },{p:b.p,lead:b.play[0],mode,k,calls:mode?b.auction:"",dealer:b.dealer,vul:b.vul})
 assert.deepEqual(issues,[])
 if(mode===2){
 assert.equal(result.cold.used,1000)
 if (k) {
   const accepted=JSON.parse(fs.readFileSync('after64.jsonl','utf8').trim().split('\n').find(v=>JSON.parse(v).id===b.id))
   assert.equal(result.preview.samples,64)
   assert.equal(result.preview.moves[0].card,accepted.lead.auto.card)
   assert.deepEqual(Object.fromEntries(result.preview.moves.map(m=>[m.card,m.success])),accepted.lead.auto.pred)
 }
 return result
 }
 const {line,single}=result
 assert.equal(result.cold.used,mode?250:64)
 assert.equal(result.more.used,mode?1000:128)
 assert.equal(result.single.used,mode?128:32)
 assert.equal(line.samples.length,26)
 assert.equal(line.line[0],b.play[0])
 assert.equal(new Set(line.line).size,52)
 if(single){assert.equal(single.card,line.first.card);assert.equal(single.score,line.first.success)}
 assert.equal(single.used,line.first.samples)
 assert.deepEqual(single.moves,line.first.moves)
 for(const r of [result.fresh,result.repeated]){
   assert.deepEqual(r.decisions,line.decisions)
   assert.deepEqual(r.line,line.line)
   assert.equal(r.total,line.total)
 }
 for (const r of [line,result.fresh,result.repeated]) delete r.decisions
 return result
 }finally{await p.close()}
}
try{
 for(const [mode,length] of [[0,N],[1,times],[2,times]]){
   const out=['browser.jsonl','default.jsonl','live1000.jsonl'][mode]
   const done=new Set((fs.existsSync(out)?fs.readFileSync(out,'utf8'):'').split('\n').filter(Boolean).map(x=>JSON.parse(x).id))
   for(let i=0;i<length;i++){
     const b=(mode?common:boards)[i];if(done.has(b.id))continue
     const row={id:b.id}
     for(const k of (i%2?[1,0]:[0,1]))row[k?'B':'A']=await trial(b,k,mode)
     if(mode===2){
       const fixed=JSON.parse(fs.readFileSync('default.jsonl','utf8').trim().split('\n').find(v=>JSON.parse(v).id===b.id))
       for(const key of ['A','B'])assert.deepEqual(row[key].cold.moves,fixed[key].more.moves)
     }else{
     assert.equal(row.A.more.reused,row.A.cold.used)
     assert.equal(row.B.more.reused,row.B.cold.used)
     }
     fs.appendFileSync(out,JSON.stringify(row)+'\n')
     console.log(mode,i,b.id,...[row.A,row.B].map(r=>[r.cold.ms,r.more?.ms??r.preview?.ms??0,r.line?.ms??0].map(Math.round)))
   }
 }
}finally{await browser.close()}