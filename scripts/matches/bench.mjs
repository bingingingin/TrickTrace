import fs from 'node:fs'
import assert from 'node:assert/strict'
import { Worker,workerData,isMainThread,parentPort } from 'node:worker_threads'
const mode=process.argv[2]??'before'
const E=await import('./'+mode+'.mjs')
const {default:create}=await import('./'+mode+'/public/dds/dds.mjs')
import {fileURLToPath} from 'node:url'
import {dirname} from 'node:path'
if(isMainThread) process.chdir(dirname(fileURLToPath(import.meta.url)))
const n=+(process.argv[3]??64),jobs=+(process.argv[4]??8),limit=+(process.argv[5]??486),seed=20260905
const twoOnly=process.argv[6]==='two'
const boards=JSON.parse(fs.readFileSync('joint.json')).slice(0,limit)
const now=()=>performance.now()
function truth(p,solver) {
 const res=solver.solvePosition(p)
 return Object.fromEntries(res.moves.map(m=>[m.card,m.tricks]))
}
function predict(p,cs,model,declaring,solver,amount){
 const start=now()
 try{
 const {samples,attempts,exhaustive}=declaring?E.twoHandDeals(p,amount,seed,cs,model):E.sampleDeals(p,amount,seed,cs,undefined,1,undefined,model?E.dealLikelihood(p,model,seed):undefined)
 const sampling=now()-start
 const method=declaring?'exact':'beat'
 const batch=E.solveLeadBatch(solver,samples,method,declaring)
 const r=E.mergeLeadBatches([batch],attempts,seed,method,'contract',declaring,!!exhaustive,1,p.contract.strain)
 return {ms:now()-start,sampling,attempts,count:r.samples,exhaustive,card:r.moves[0].card,pred:Object.fromEntries(r.moves.map(m=>[m.card,m.success]))}
 }catch(e){if(!/约束|样本|分布|条件|范围|点力/.test(e.message))throw e;return {error:e.message}}
}
function exec(i,solvers){
 const b=boards[i],{constraints,error}=E.inferCCBA(b.auction,b.dealer,b.vul)
 function pos(p,declaring){
  const hidden=declaring?E.twoHandPosition(p):E.openingLeadPosition(p)
  const size=declaring?n/2:n
  assert.equal(Object.values(hidden.hands).filter(Boolean).length,declaring?2:1)
  let blind=twoOnly?null:predict(hidden,[],E.inferenceSettings?.("",b.dealer,b.vul,{}).model,declaring,solvers.S,size)
  const settings=E.inferenceSettings?.(b.auction,b.dealer,b.vul,{})??{constraints,error}
  const auto=settings.error?{error:settings.error}:predict(hidden,settings.constraints,settings.model,declaring,solvers.S,size)
  if(twoOnly&&auto.error)blind=predict(hidden,[],E.inferenceSettings?.("",b.dealer,b.vul,{}).model,declaring,solvers.S,size)
  return {dd:truth(p,solvers.O),blind,auto}
 }
 let p=b.p
 const lead=twoOnly?null:pos(p,false),two=[],seen=new Set()
 for(let j=0;j<b.play.length&&j<40;j++){
  const card=b.play[j],trick=1+Math.floor(j/4)
  assert(E.legalCards(p).includes(card))
  if([1,4,7,10].includes(trick)&&!seen.has(trick)&&E.side(E.turn(p))===E.side(p.contract.declarer)&&E.legalCards(p).length>=2){
   seen.add(trick);two.push({trick,j,...pos(p,true)})
  }
  p=E.play(p,card)
 }
 return {id:b.id,lead,two}
}
if(isMainThread){
 const out=mode+n+(twoOnly?'-two':'')+'.jsonl'
 const complete=new Set((fs.existsSync(out)?fs.readFileSync(out,'utf8'):'').split('\n').filter(Boolean).map(x=>JSON.parse(x).id))
 let q=boards.map((b,i)=>i).filter(i=>!complete.has(boards[i].id)),count=0
 const start=now()
 console.log({mode,n,jobs,remaining:q.length})
 await Promise.all(Array.from({length:Math.min(jobs,q.length)},()=>new Promise((resolve,reject)=>{
  const w=new Worker(new URL(import.meta.url),{workerData:1,argv:process.argv.slice(2)})
  function next(){if(!q.length){w.terminate().then(resolve);return}w.postMessage(q.shift())}
  w.on('message',d=>{fs.appendFileSync(out,JSON.stringify(d)+'\n');if(++count%10===0||count<=2)console.log(count,d.id,Math.round(now()-start));next()})
  w.on('error',reject);next()
 })))
 console.log('completed',count,(now()-start)/1000)
}else{
 const solvers={}
 for(const k of ['S','O']){
   const m=await create({wasmBinary:fs.readFileSync(mode+'/public/dds/dds.wasm')})
   solvers[k]=E.createSolver(m)
 }
 parentPort.on('message',async i=>{try{parentPort.postMessage(await exec(i,solvers))}catch(e){console.error(i,boards[i].id,e);throw e}})
}