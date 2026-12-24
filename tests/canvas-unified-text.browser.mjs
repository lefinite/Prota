import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import {spawn} from 'node:child_process';
import {chromium} from 'playwright';
const mod=process.platform==='darwin'?'Meta':'Control';
const app=process.cwd(),temp=await fs.mkdtemp(path.join(os.tmpdir(),'prota-canvas-test-')),root=path.join(temp,'workspace');
const dir=path.join(root,'src/pages/demo/design/v1');
const evidence=process.env.PROTA_CANVAS_EVIDENCE_DIR||temp;await fs.mkdir(evidence,{recursive:true});
const port=await new Promise(resolve=>{const s=net.createServer().listen(0,'127.0.0.1',()=>{const port=s.address().port;s.close(()=>resolve(port));});});
let child,browser,logs='';
try {
 await fs.mkdir(dir,{recursive:true});await fs.cp(path.join(app,'src/templates/infinite-canvas'),dir,{recursive:true});


 await fs.mkdir(path.join(root,'data'),{recursive:true});await fs.writeFile(path.join(root,'workspace.json'),JSON.stringify({id:'canvas-test',formatVersion:1}));
 await fs.writeFile(path.join(root,'data/projects.json'),JSON.stringify({projects:[{id:'demo',name:'Demo',pages:[{id:'design',name:'Canvas',targetDevice:'canvas',pageMode:'infinite-canvas',versions:['v1']}]}],activeProjectId:'demo',activePageId:'design'}));
 child=spawn('python3',['server/bridge.py'],{cwd:app,env:{...process.env,READIFY_WORKSPACE:root,READIFY_CONFIG_DIR:path.join(temp,'config'),READIFY_PORT:String(port),PYTHONDONTWRITEBYTECODE:'1'},stdio:['ignore','pipe','pipe']});child.stdout.on('data',d=>logs+=d);child.stderr.on('data',d=>logs+=d);
 const base=`http://127.0.0.1:${port}`;
 let ready=false;for(let i=0;i<80;i++){try{if((await fetch(base+'/api/workspace')).ok){ready=true;break;}}catch{}await new Promise(r=>setTimeout(r,100));}assert.ok(ready,logs);
 browser=await chromium.launch({headless:true});const page=await browser.newPage({viewport:{width:1440,height:1000}});page.setDefaultTimeout(10000);const errors=[];page.on('pageerror',e=>errors.push(e.message));


 const text='### 同一个三级标题\n\n这是一段正文，统一渲染与内边距。\n\n- 列表第一项\n- 列表第二项';
 const original={schemaVersion:1,revision:0,viewport:{x:0,y:0,zoom:1},nodes:[
  {id:'plain',type:'text',name:'普通文本',x:140,y:140,width:280,height:40,text,fontSize:20,padding:0},
  {id:'markdown',type:'text',name:'导入 Markdown',x:460,y:140,width:280,height:40,text,fontSize:20,padding:28,markdownDocument:true},
  {id:'linked',type:'text',name:'关联 PRD',x:780,y:140,width:280,height:40,text,fontSize:20,padding:28,prdPath:'/src/pages/demo/design/v1/reference.md'}
 ]};
 await fs.writeFile(path.join(dir,'reference.md'),text);
 await fs.writeFile(path.join(dir,'canvas-data.js'),'window.PROTA_CANVAS = '+JSON.stringify(original)+';');
 const url=base+'/src/pages/demo/design/v1/index.html';
 const node=id=>page.locator(`.node[data-id="${id}"]`);
 const state=id=>page.evaluate(id=>protaCanvas.getState().nodes.find(n=>n.id===id),id);
 const metrics=id=>node(id).evaluate(el=>{
  const inner=el.querySelector('.node-content'),h3=inner.querySelector('h3'),c=getComputedStyle(inner),h=getComputedStyle(h3);
  return {font:c.fontSize,line:c.lineHeight,padding:c.padding,h3:h.fontSize,margin:h.margin,whiteSpace:c.whiteSpace,overflow:inner.scrollHeight-inner.clientHeight};
 });
 const drag=async(id,handle,dx,dy=0,finish=true)=>{
  await node(id).click({position:{x:25,y:12}});
  const b=await page.locator(`#selection-frame i[data-handle="${handle}"]`).boundingBox();
  const zoom=await page.evaluate(()=>protaCanvas.getState().viewport.zoom);
  await page.mouse.move(b.x+b.width/2,b.y+b.height/2);await page.mouse.down();
  await page.mouse.move(b.x+b.width/2+dx*zoom,b.y+b.height/2+dy*zoom,{steps:8});
  await page.waitForTimeout(80);if(finish)await page.mouse.up();
 };
 for(const width of [1440,1024,860]){
  await page.setViewportSize({width,height:900});await page.goto(url);await page.waitForFunction(()=>window.protaCanvas);
  await node('linked').locator('h3').waitFor();
  const plain=await metrics('plain');
  assert.deepEqual(await metrics('markdown'),plain,'imported Markdown has identical typography and inset');
  assert.deepEqual(await metrics('linked'),plain,'linked PRD uses the same text renderer');
  assert.equal(plain.margin,'0px 0px 12.98px','first heading does not add a second top inset');assert.equal(plain.padding,'16px');assert.equal(plain.line,'31px');assert.equal(plain.h3,'23.6px');assert.ok(plain.overflow<=1);
  await page.screenshot({path:path.join(evidence,`text-unified-${width}.png`)});
  const before=await state('plain');
  await drag('plain','se',140,0);
  const scaled=await state('plain');
  assert.equal(scaled.fontSize,30,'corner resize scales the font, not just the box');
  assert.ok(Math.abs(scaled.width-before.width*1.5)<.01);assert.equal(scaled.x,before.x);assert.equal(scaled.y,before.y);
  const scaledMetrics=await metrics('plain');assert.equal(scaledMetrics.h3,'35.4px');assert.equal(scaledMetrics.padding,'24px');
  await page.screenshot({path:path.join(evidence,`text-scaled-${width}.png`)});
  await page.keyboard.press(`${mod}+z`);await page.waitForTimeout(80);assert.equal((await state('plain')).fontSize,20);
  const initial=await state('plain');await drag('plain','se',140,0,false);await page.keyboard.press('Escape');await page.mouse.up();assert.deepEqual(await state('plain'),initial,'Escape restores text size and geometry');
  await drag('plain','e',60);assert.equal((await state('plain')).fontSize,20,'side resize only changes wrapping width');
  await page.keyboard.press(`${mod}+z`);await page.waitForTimeout(80);
  await drag('plain','se',140,0);await page.evaluate(()=>protaCanvas.save());await page.reload();await page.waitForFunction(()=>window.protaCanvas);
  assert.equal((await state('plain')).fontSize,30,'font scaling survives save and reload');
  await node('markdown').dblclick();await page.locator('textarea.node-content').waitFor();assert.equal(await page.locator('.markdown-inline-tools').count(),0,'every text origin uses the same inline editor');await page.locator('textarea.node-content').press('Control+s');
  await fs.writeFile(path.join(dir,'canvas-data.js'),'window.PROTA_CANVAS = '+JSON.stringify(original)+';');
  await page.evaluate(()=>{localStorage.clear();sessionStorage.clear();});
 }
 assert.deepEqual(errors,[]);console.log('PASS: unified text typography, corner scaling, side reflow, undo, cancellation and persistence at 1440/1024/860px.');
 console.log('Screenshots: '+evidence);
}finally{await browser?.close();child?.kill();await fs.rm(temp,{recursive:true,force:true});}
