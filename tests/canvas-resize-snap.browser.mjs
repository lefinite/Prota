import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import {spawn} from 'node:child_process';
import {chromium} from 'playwright';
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

 const original={schemaVersion:1,revision:0,viewport:{x:0,y:0,zoom:1},nodes:[
  {id:'a',type:'text',name:'文本',x:220,y:240,width:160,height:40,text:'调整文本宽度，对齐右侧元素。'.repeat(4),fontSize:20},
  {id:'b',type:'rect',name:'参考元素',x:500,y:450,width:100,height:100,text:''}
 ]};
 await fs.writeFile(path.join(dir,'canvas-data.js'),'window.PROTA_CANVAS = '+JSON.stringify(original)+';');
 const url=base+'/src/pages/demo/design/v1/index.html';
 const geometry=()=>page.evaluate(()=>window.protaCanvas.getState().nodes.find(n=>n.id==='a'));
 const select=async()=>{await page.locator('.node[data-id="a"]').click({position:{x:20,y:12}});};
 const start=async(handle,dx,dy=0)=>{
  const zoom=await page.evaluate(()=>window.protaCanvas.getState().viewport.zoom);
  const h=await page.locator(`#selection-frame i[data-handle="${handle}"]`).boundingBox();
  assert.ok(h,'resize handle exists');
  await page.mouse.move(h.x+h.width/2,h.y+h.height/2);await page.mouse.down();
  await page.mouse.move(h.x+h.width/2+dx*zoom,h.y+h.height/2+dy*zoom,{steps:8});
  await page.waitForTimeout(100);
 };
 for(const width of [1440,1024,860]){
  await page.setViewportSize({width,height:900});await page.goto(url);await page.waitForFunction(()=>window.protaCanvas);
  await select();const before=await geometry();
  await page.screenshot({path:path.join(evidence,`resize-before-${width}.png`)});
  await start('e',117);
  const snapped=await geometry();assert.equal(snapped.x+snapped.width,500,'text east edge snaps to reference left');
  assert.equal(snapped.x,before.x,'opposite edge stays fixed');
  assert.equal(await page.locator('#guides .guide.x').count(),1,'resize guide visible');
  assert.equal(await page.locator('#guides .guide.y').count(),0,'auto text height has no false guide');
  const frameHeight=await page.locator('#selection-frame').evaluate(el=>parseFloat(el.style.height));
  assert.equal(frameHeight,snapped.height,'resize handles follow reflowed text height');
  await page.screenshot({path:path.join(evidence,`resize-snapped-${width}.png`)});
  await page.keyboard.down('Alt');
  const h=await page.locator('#selection-frame i[data-handle="e"]').boundingBox();
  // Same pointer coordinate: toggling Alt then moving one pixel releases the snap.
  await page.mouse.move(h.x+h.width/2-2,h.y+h.height/2);
  await page.waitForTimeout(80);
  assert.equal(await page.locator('#guides .guide').count(),0,'Alt clears guides during resize');
  assert.notEqual((await geometry()).width,snapped.width,'Alt releases resize snap');
  await page.keyboard.up('Alt');await page.keyboard.press('Escape');await page.mouse.up();
  assert.deepEqual(await geometry(),before,'Escape restores dimensions and content');
  await start('e',117);await page.mouse.up();
  assert.equal(await page.locator('#guides .guide').count(),0,'release clears guide');
  await page.keyboard.press('Meta+z');await page.waitForTimeout(100);
  assert.deepEqual(await geometry(),before,'one undo restores resize');
  await select();
  await start('e',117);await page.mouse.up();
  const content=page.locator('.node[data-id="a"] .node-content');
  assert.ok(await content.evaluate(el=>el.scrollHeight-el.clientHeight<=1),'text reflows without clipping');
  await page.keyboard.press('Control+s');await page.waitForTimeout(600);
  await page.reload();await page.waitForFunction(()=>window.protaCanvas);
  assert.equal((await geometry()).x+(await geometry()).width,500,'snapped width survives reload');
  // Restore the isolated fixture before the next viewport.
  await fs.writeFile(path.join(dir,'canvas-data.js'),'window.PROTA_CANVAS = '+JSON.stringify(original)+';');
  await page.evaluate(()=>{localStorage.clear();sessionStorage.clear();});
 }
 assert.deepEqual(errors,[]);
 console.log('PASS: text resize snapping, visible guides, Alt, Escape, undo, auto height and persistence at 1440/1024/860px');
 console.log('Screenshots: '+evidence);
}finally{await browser?.close();child?.kill();await fs.rm(temp,{recursive:true,force:true});}
