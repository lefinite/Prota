import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { listProductTemplates, TEMPLATE_LIBRARY } from '../server/product-templates.mjs';
test('only complete ready workspace templates are discoverable; escaping symlinks are rejected', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'template-test-'));
    try {
        assert.deepEqual(await listProductTemplates(root), []);
        const dir = path.join(root, TEMPLATE_LIBRARY, 'custom-test-1');
        await fs.mkdir(path.join(dir, 'demo'), {recursive:true});
        const manifest = { id:'custom-test-1', name:'测试模板', targetDevice:'web', status:'ready' };
        await fs.writeFile(path.join(dir,'manifest.json'), JSON.stringify(manifest));
        assert.deepEqual(await listProductTemplates(root), []);
        for (const file of ['DESIGN.md','USAGE.md','tokens.css','demo/index.html','demo/styles.css','demo/app.js','preview.png']) await fs.writeFile(path.join(dir,file),'content');
        await fs.writeFile(path.join(dir,'design-tokens.json'),'{}');
        let items = await listProductTemplates(root);
        assert.equal(items.length,1); assert.equal(items[0].targetDevice,'web'); assert.equal(items[0].custom,true);
        assert.equal(items[0].demoPath, 'src/template-library/custom-test-1/demo/index.html');
        await fs.writeFile(path.join(dir,'manifest.json'),JSON.stringify({...manifest,status:'draft'}));
        assert.deepEqual(await listProductTemplates(root), []);
        await fs.writeFile(path.join(dir,'manifest.json'),JSON.stringify(manifest));
        await fs.rm(path.join(dir,'DESIGN.md'));
        await fs.writeFile(path.join(root,'private.md'),'private');
        await fs.symlink(path.join(root,'private.md'),path.join(dir,'DESIGN.md'));
        assert.deepEqual(await listProductTemplates(root), []);
    } finally { await fs.rm(root,{recursive:true,force:true}); }
});
