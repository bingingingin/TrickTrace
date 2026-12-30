import {chromium} from '@playwright/test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';

const url=process.env.TRICKTRACE_URL||'http://127.0.0.1:4173/';
const browser=await chromium.launch({channel:'chrome',headless:true});
await fs.mkdir('artifacts',{recursive:true});
const errors=[];
try {
 const p=await browser.newPage({viewport:{width:1440,height:1000}});
 p.on('pageerror',e=>errors.push(e.message));
 p.on('response',r=>{if(r.status()>=400)errors.push(r.status()+' '+r.url())});
 await p.addInitScript(()=>{
   const W=Worker;
   window.twoMessages=[];
   window.Worker=class extends W{
     postMessage(d,...rest){
       if(d.method==='twoDeals'||d.limit){
         window.twoMessages.push(Object.keys(d.args[0].hands).filter(s=>d.args[0].hands[s]!==null).join(''));
       }
       return super.postMessage(d,...rest);
     }
   };
 });
 await p.goto(url,{waitUntil:'domcontentloaded',timeout:120000});
 await p.locator('.move-list button:enabled').first().waitFor({timeout:120000});
 const button=name=>p.getByRole('button',{name,exact:true});
 const panel=p.locator('.analysis-panel');
 const shot=async name=>{
  await p.evaluate(()=>document.fonts.ready);
  await p.locator(".results").screenshot({path:'artifacts/panel-'+name+'.png',animations:'disabled'});
 };
 const tabs=p.locator('.result-tabs button');
 assert.deepEqual(await tabs.allInnerTexts(),['逐张分析','定约表','首攻','两家牌']);
 for(const language of ['zh-CN','en']){
   for(const [tab,name] of [[1,'table'],[2,'lead'],[3,'two']]){
     await tabs.nth(tab).click();
     await panel.waitFor();
     if(tab===1)await panel.locator('table').waitFor({timeout:120000});
     else await panel.locator('.auction-editor').waitFor();
     for(const w of [1440,1024,900,390,320]){
       await p.setViewportSize({width:w,height:960});
       await p.evaluate(()=>document.fonts.ready);
       const overflow=await panel.evaluate(el=>{
         const bad=[el,...el.querySelectorAll('button,select,label,summary,td')].filter(n=>n.clientWidth>1 && n.scrollWidth>n.clientWidth+2).map(n=>[n.tagName,n.textContent.slice(0,16),n.scrollWidth-n.clientWidth]);
         return {page:document.documentElement.scrollWidth-innerWidth,bad};
       });
       assert.equal(overflow.page,0);
       assert.deepEqual(overflow.bad,[],JSON.stringify({w,tab,language,overflow}));
       if(w===1440||w===320)await shot(name+'-'+language+'-'+w);
     }
     await p.setViewportSize({width:1440,height:1000});
   }
   await p.locator('.header-preferences .theme-toggle').click();
   await p.locator('.header-preferences button').filter({hasText:/EN/}).first().click();
   await p.waitForFunction(lang=>document.documentElement.lang!==lang,language);
 }
 await p.locator('.start-lead select').selectOption('SK');
 await p.locator('.two-analysis .primary:enabled').waitFor();
 await p.getByLabel('样本数',{exact:true}).fill('128');
 const editor=p.locator('.auction-editor > summary');
 await editor.click();
 const strict=p.getByLabel('严格执行自动叫牌条件');
 assert.equal(await strict.isChecked(),false);
 await strict.check();
 await editor.click();
 await button('分析当前出牌').click();
 await p.locator('.ranking-summary').waitFor({timeout:180000});
 assert.match((await p.locator('.sample-move').allTextContents())[0],/♠A.*87.5%.*11.95/);
 await editor.click();
 await strict.uncheck();
 await editor.click();
 await p.locator('.ranking-summary').waitFor({state:'detached'});
 const start=Date.now();
 await button('分析当前出牌').click();
 await p.locator('.ranking-summary').waitFor({timeout:180000});
 const currentMs=Date.now()-start;
 const first=await p.locator('.sample-move').allTextContents();
 assert.equal(first.length,3);
 assert.match(first[0],/♠A.*90.6%.*12.03/);
 await shot('compare');
 const t=Date.now();
 await button('生成两家牌完整路线').click();
 await p.locator('.two-hand-route').waitFor({timeout:300000});
 const lineMs=Date.now()-t;
 assert.deepEqual(await p.locator('.sample-move').allTextContents(),first);
 assert.equal(await p.locator('.two-hand-route li').count(),13);
 const decisions=await p.locator('.decision').allTextContents();
 assert.equal(decisions.length,26);
 assert.ok(decisions.slice(0,7).every(d=>d.includes('128')));
 assert.ok(decisions.some(d=>d.includes('全枚举')));
 assert.deepEqual(await p.evaluate(()=>window.twoMessages),['NS','NS','NS']);
 await p.setViewportSize({width:320,height:750});
 await shot('route');
 assert.equal(await panel.evaluate(n=>n.scrollWidth-n.clientWidth),0);
 await p.setViewportSize({width:1440,height:960});
 await p.getByRole('button',{name:/在牌桌打出/}).click();
 await p.waitForFunction(()=>document.querySelector('.playback>span').textContent.includes('2 / 52'));
 assert.equal(await p.locator('.two-hand-route').count(),0);
 assert.ok(await button('分析当前出牌').isDisabled());
 // Reselecting the same contract must not reset the active line.
 const readProject=()=>p.evaluate(()=>JSON.parse(localStorage.getItem('tricktrace.v1')));
 const prior=await readProject();
 await tabs.nth(1).click();
 await p.locator('.table-results button[aria-pressed=true]').click();
 assert.deepEqual(await readProject(),prior);
 await p.locator('.table-results td button').first().click();
 await p.waitForFunction(()=>JSON.parse(localStorage.getItem('tricktrace.v1')).boards.length===2);
 const after=await readProject();
 assert.deepEqual(after.sessions,prior.sessions);
 assert.deepEqual(after.boards[0],prior.boards[0]);
 assert.equal(after.selected,1);
 await p.locator('.board-item').first().click();
 await p.waitForFunction(()=>document.querySelector('.playback>span').textContent.includes('2 / 52'));
 assert.deepEqual(errors,[]);
 const report={url,currentMs,lineMs,first,decisions,errors};
 await fs.writeFile('artifacts/analysis-panels.json',JSON.stringify(report,null,2));
 console.log({url,currentMs,lineMs,first,decisions:decisions.length,errors});
}finally{await browser.close()}
