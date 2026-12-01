import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
const browser = await chromium.launch({headless:true});
const page = await browser.newPage({viewport:{width:1440,height:900}});
const out = '/tmp/prota-template-create-review'; await fs.mkdir(out,{recursive:true});
try {
    await page.goto('http://127.0.0.1:8080/portal/');
    try { await page.waitForFunction(() => window.shell?.templateGridEl, null, { timeout: 8000 }); } catch { await page.reload(); await page.waitForFunction(() => window.shell?.templateGridEl); }
    await page.locator('[data-top-view="templates"]').click();
    await page.waitForFunction(() => window.shell.templatesData !== null);
    await page.screenshot({path:`${out}/templates.png`});
    await page.evaluate(() => { window.shell.agentRunState.active=false; });
    await page.locator('#createTemplateBtn').click();
    const dialog = page.getByRole('dialog',{name:'创建模板'});
    await dialog.waitFor();
    assert.equal(await dialog.locator('[name=name]').evaluate(n => n === document.activeElement),true);
    assert.equal(await dialog.locator('[type=submit]').isDisabled(),true);
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=','base64');
    await dialog.locator('[name=images]').setInputFiles({name:'bad.svg',mimeType:'image/svg+xml',buffer:Buffer.from('<svg/>')});
    assert.match(await dialog.locator('[role=alert]').textContent(),/PNG/);
    await dialog.locator('[name=images]').setInputFiles({name:'产品截图.png',mimeType:'image/png',buffer:png});
    assert.equal(await dialog.locator('.tc-image').count(),1);
    await dialog.locator('[name=name]').fill('我们的产品设计规范与界面模板');
    const dropped = await page.evaluateHandle(() => {
        const dt = new DataTransfer();
        for (let i=1; i<=8; i++) dt.items.add(new File([Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII='), c=>c.charCodeAt(0))], `截图${i}.png`, {type:'image/png'}));
        return dt;
    });
    await dialog.locator('[data-upload]').dispatchEvent('dragenter', {dataTransfer:dropped});
    assert.equal(await dialog.locator('[data-upload]').evaluate(n=>n.classList.contains('is-dragging')), true);
    await page.screenshot({path:`${out}/drag-active.png`,animations:'disabled'});
    await dialog.locator('[data-upload]').dispatchEvent('drop', {dataTransfer:dropped});
    assert.equal(await dialog.locator('.tc-image').count(),9);
    assert.equal(await dialog.locator('[data-count]').textContent(),'9 / 9');
    await dialog.locator('[name=images]').setInputFiles({name:'overflow.png',mimeType:'image/png',buffer:png});
    assert.equal(await dialog.locator('.tc-image').count(),9);
    assert.match(await dialog.locator('[role=alert]').textContent(),/最多添加 9/);
    for (const width of [1440,1024,860,390]) {
        await page.setViewportSize({width,height:width===390?844:768});
        const bounds = await dialog.boundingBox(); assert.ok(bounds.x>=0 && bounds.x+bounds.width<=width);
        await page.screenshot({path:`${out}/dialog-${width}.png`, animations: 'disabled'});
    }
    for (let i=1; i<=8; i++) await dialog.getByRole('button',{name:`移除 截图${i}.png`}).click();
    await dialog.getByRole('button',{name:'移除 产品截图.png'}).click();
    assert.equal(await dialog.locator('[type=submit]').isDisabled(),true);
    await page.keyboard.press('Escape');
    assert.equal(await page.locator('#createTemplateBtn').evaluate(n => n === document.activeElement),true);
    // Isolate model execution: exercise the real entrypoint with a stubbed gateway.
    await page.setViewportSize({width:1440,height:900});
    await page.evaluate(() => {
        const s = window.shell; window.templateCalls=[];
        s.agentAvailableSkills.push({id:'create-product-template',label:'创建产品模板',globalContext:true,enabled:true});
        s.fetchAgentSkills=async()=>s.agentAvailableSkills;
        s.ensureAgentImageUploadNotice=async()=>true;
        s.createAgentSession=async options=>{ window.templateCalls.push(['session',options]); s.agentSessionId='template-test'; };
        s.startAgentRun=async (kind,payload)=>{ window.templateCalls.push(['run',kind,{...payload,attachments:payload.attachments.map(a=>({...a,dataUrl:a.dataUrl.slice(0,22)}))}]); s.agentRunState.status='succeeded'; };
    });
    await page.evaluate(() => { window.shell.agentRunState.active=false; });
    await page.locator('#createTemplateBtn').click();
    await dialog.locator('[name=name]').fill('品牌模板');
    await dialog.locator('[name=device]').selectOption('web');
    await dialog.locator('[name=images]').setInputFiles({name:'产品截图.png',mimeType:'image/png',buffer:png});
    await dialog.locator('[name=images]').setInputFiles(Array.from({length:8}, (_,i)=>({name:`附图${i}.png`,mimeType:'image/png',buffer:png})));
    await dialog.locator('[type=submit]').click();
    await page.waitForFunction(()=>window.templateCalls?.some(c=>c[0]==='run'));
    const calls = await page.evaluate(()=>window.templateCalls);
    assert.equal(calls[0][1].sessionScope,'global');
    assert.equal(calls[1][1],'skill'); assert.equal(calls[1][2].skillId,'create-product-template');
    assert.equal(calls[1][2].attachments.length,9); assert.match(calls[1][2].message,/web/);
    await page.waitForFunction(() => !window.shell._creatingTemplate);
    await page.context().route('**/src/template-library/custom-fixture/**', route => route.fulfill({contentType: route.request().url().endsWith('.html') ? 'text/html; charset=utf-8' : 'text/plain; charset=utf-8', body: route.request().url().endsWith('.html') ? '<meta charset="utf-8"><button onclick="this.textContent=String(Number(this.textContent)+1)">0</button>' : '品牌设计规范'}));
    await page.evaluate(async () => {
        const s=window.shell;
        s.templatesData={templates:[{id:'custom-fixture',name:'测试 Web 模板',targetDevice:'web',custom:true,enabled:true,files:{design:'src/template-library/custom-fixture/DESIGN.md'},filePath:'src/template-library/custom-fixture/DESIGN.md',demoPath:'src/template-library/custom-fixture/demo/index.html',screenshot:'src/template-library/custom-fixture/preview.png',preview:{}}]};
        s.templateDeviceFilter='web'; s.templateStatusFilter='enabled'; s.templateFilter='all'; s.templateSearchQuery='测试 Web 模板';
        s.agentWorkbenchOpen=false; s.renderAgentWorkbench(); await s.renderTemplatesHome();
    });
    const popupPromise = page.waitForEvent('popup');
    await page.locator('[data-template-id="custom-fixture"] [data-template-preview-open]').click();
    const preview = await popupPromise;
    await preview.waitForLoadState();
    assert.match(preview.url(), /custom-fixture\/demo\/index.html$/);
    assert.equal(await page.locator('#templateDetailModal').isVisible(), false);
    await preview.getByRole('button',{name:'0',exact:true}).click();
    await preview.getByRole('button',{name:'1',exact:true}).waitFor();
    await preview.reload();
    await preview.getByRole('button',{name:'0',exact:true}).waitFor();
    await preview.screenshot({path:`${out}/template-preview.png`,animations:'disabled'});
    await preview.close();
    await page.evaluate(async()=>{
        const s=window.shell; s.selectProjectForTemplate=async()=> 'fixture-project'; s.enterProject=()=>{};
        s.openNewPageAgentFlow=async options=>{window.templateUse=options;};
        await s.applyCatalogTemplateForNewPage(s.templatesData.templates[0]);
    });
    const use=await page.evaluate(()=>window.templateUse); assert.equal(use.templateKind,'style'); assert.equal(use.templateId,'custom-fixture');
    console.log(`Template dialog and Agent handoff passed. Screenshots: ${out}`);
} catch(error) { console.log(await page.locator('.tc-demo').count(), page.frames().map(f=>f.url())); await page.screenshot({path:`${out}/failure.png`}); throw error; } finally { await browser.close(); }
