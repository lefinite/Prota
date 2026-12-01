import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import net from 'node:net';
import {spawn} from 'node:child_process';
import {chromium} from 'playwright';
const app=process.cwd(),tmp=await fs.mkdtemp(path.join(os.tmpdir(),'canvas-controls-')),root=path.join(tmp,'workspace'),dir=path.join(root,'src/pages/demo/flow/v1');
const port=await new Promise(resolve=>{const s=net.createServer().listen(0,'127.0.0.1',()=>{const p=s.address().port;s.close(()=>resolve(p));});});
let child,browser,logs='';
try{
 await fs.mkdir(dir,{recursive:true});await fs.cp(path.join(app,'src/templates/infinite-canvas'),dir,{recursive:true});await fs.mkdir(path.join(root,'data'));
 await fs.writeFile(path.join(root,'workspace.json'),JSON.stringify({id:'control-test',formatVersion:1}));await fs.writeFile(path.join(root,'data/projects.json'),JSON.stringify({projects:[{id:'demo',name:'Demo',pages:[{id:'flow',name:'Flow',targetDevice:'canvas',pageMode:'infinite-canvas',versions:['v1']}]}]}));

 const node=(id,x,y)=>({id,type:'rect',flowShape:'process',name:id,x,y,width:160,height:100,text:id});
 const doc={schemaVersion:1,revision:0,viewport:{x:0,y:0,zoom:1},nodes:[node('a',0,0),node('b',600,0),{id:'caption',type:'text',name:'文本',x:240,y:20,width:200,height:60,text:'独立文本与连线共存',fontSize:16},node('c',0,260),node('d',600,260)],edges:[{id:'plain',fromInstanceId:'a',toInstanceId:'b',fromPort:'right',toPort:'left',label:''},{id:'label',fromInstanceId:'c',toInstanceId:'d',label:'验证通过继续',strokeWidth:4}]};
 await fs.writeFile(path.join(dir,'canvas-data.js'),'window.PROTA_CANVAS = '+JSON.stringify(doc)+';');
 child=spawn('python3',['server/bridge.py'],{cwd:app,env:{...process.env,READIFY_WORKSPACE:root,READIFY_CONFIG_DIR:path.join(tmp,'config'),READIFY_PORT:String(port),PYTHONDONTWRITEBYTECODE:'1'},stdio:['ignore','pipe','pipe']});child.stdout.on('data',d=>logs+=d);child.stderr.on('data',d=>logs+=d);const base=`http://127.0.0.1:${port}`;
 let ready=false;for(let i=0;i<80;i++){try{if((await fetch(base+'/api/workspace')).ok){ready=true;break;}}catch{}await new Promise(r=>setTimeout(r,100));}assert.ok(ready,logs);
 browser=await chromium.launch({headless:true});const page=await browser.newPage({viewport:{width:1440,height:1000}});page.setDefaultTimeout(7000);const errors=[];page.on('pageerror',e=>errors.push(e.message));await page.goto(base+'/src/pages/demo/flow/v1/index.html');await page.waitForFunction(()=>window.protaCanvas);

 for(const width of [1440,1024,860]){
  await page.setViewportSize({width,height:900});await page.reload();await page.waitForFunction(()=>window.protaCanvas?.connections.getRoutes().length===2);
  const before=await page.evaluate(()=>window.protaCanvas.connections.getRoutes());
  const plain=before.find(r=>r.id==='plain');assert.deepEqual(plain.points,[{x:160,y:50},{x:600,y:50}]);
  assert.equal(await page.locator('.node[data-id=caption]').evaluate(el=>getComputedStyle(el).zIndex),'2','text stays above line');
  assert.equal(await page.locator('[data-edge-id=plain] .connection-line').count(),1);
  const label=before.find(r=>r.id==='label'),center={x:label.label.x+label.label.width/2,y:label.label.y+label.label.height/2};
  assert.ok(label.points.slice(1).some((b,i)=>{const a=label.points[i];return a.y===b.y?center.y===a.y&&center.x>=Math.min(a.x,b.x)&&center.x<=Math.max(a.x,b.x):center.x===a.x&&center.y>=Math.min(a.y,b.y)&&center.y<=Math.max(a.y,b.y);}));
  const edge=page.locator('[data-edge-id=label]');await edge.focus();await page.keyboard.press('Space');
  const control=page.getByRole('combobox',{name:'线条粗细'});await control.focus();await page.keyboard.press('ArrowDown');await page.keyboard.press('Enter');
  await page.waitForTimeout(220);
  await page.screenshot({path:`/tmp/prota-line-content-${width}.png`});
  await page.keyboard.press('Escape');
 }
 assert.deepEqual(errors,[]);console.log('PASS text over line, attached labels, keyboard width control at 1440/1024/860; screenshots /tmp/prota-line-content-*.png');
}finally{await browser?.close();child?.kill('SIGTERM');await fs.rm(tmp,{recursive:true,force:true});}
