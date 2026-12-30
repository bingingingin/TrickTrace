import {dealLikelihood} from './deal-model';
import {twoHandDeals} from './two-hand-deals';
import {acceptAuction} from './auction-prior';
import {createSolver,type DDSModule} from './dds';
import {sampleDeals,validateOpeningLead,openingLeadPosition} from './sampling';
import {solveLeadBatch} from './lead-batch';
import {analyseTactics} from './tactics';
import {twoHandPosition} from '../core/two-hand';
let solver:ReturnType<typeof createSolver>|undefined;
let ready:Promise<void>|undefined;
function init(){return ready??= (async()=>{const url=new URL('/dds/dds.mjs',self.location.origin).href;const {default:create}=await import(/* @vite-ignore */url);const module=await create({locateFile:(p:string)=>'/dds/'+p}) as DDSModule;solver=createSolver(module);})();}
self.onmessage=async({data})=>{const {id,method,args}=data;try{
 if(method==='leadDeals' || method==='twoDeals'){
   const [source,n,seed,cs,prior,skip=0,model]=args;
   const lead=method==='leadDeals';
   const p=lead?openingLeadPosition(source):twoHandPosition(source);
   if(lead)validateOpeningLead(p,n);
   const draws=lead
     ? {...sampleDeals(p,n,seed,cs,undefined,1,prior ? acceptAuction(prior,seed) : undefined,model && dealLikelihood(p,model,seed)),exhaustive:false}
     : twoHandDeals(p,n,seed,cs,model);
   self.postMessage({id,result:{...draws,count:draws.samples.length,samples:draws.samples.slice(skip)}});
   return;
 }
 await init();const progress=(n:number)=>self.postMessage({id,progress:n});let result;
 if(method==='line'){const line=solver!.generateLine(args[0],progress);result={line,tactics:analyseTactics(solver!,args[0],line)};}
 else if(method==='table'){const table=solver!.calculateTable(args[0],progress);result={table,par:solver!.calculatePar(table,args[1])};}
 else if(method==='leadBatch')result=solveLeadBatch(solver!,args[0],args[1],args[2]);
 else if(method==='analyse')result=solver!.analysePlay(args[0],args[1]);
 else result=solver!.solvePosition(args[0]);
 self.postMessage({id,result});
 }catch(e){self.postMessage({id,error:e instanceof Error?e.message:String(e)});}};
