import fs from 'node:fs/promises';
import path from 'node:path';

export const TEMPLATE_LIBRARY = 'src/template-library';
const required = { design: 'DESIGN.md', designTokens: 'design-tokens.json', tokens: 'tokens.css', usage: 'USAGE.md', components: 'demo/index.html' };
export async function listProductTemplates(workspace) {
    const root = path.join(workspace, TEMPLATE_LIBRARY);
    let entries;
    try { entries = await fs.readdir(root, { withFileTypes: true }); }
    catch (error) { if (error.code === 'ENOENT') return []; throw error; }
    const templates = [];
    for (const entry of entries) {
        if (!entry.isDirectory() || !/^custom-[a-z0-9-]+$/.test(entry.name)) continue;
        const directory = path.join(root, entry.name);
        try {
            const realDirectory = await fs.realpath(directory);
            const manifest = JSON.parse(await fs.readFile(path.join(directory, 'manifest.json'), 'utf8'));
            if (manifest.id !== entry.name || manifest.status !== 'ready' || !manifest.name || !['mobile','web'].includes(manifest.targetDevice)) continue;
            const files = {};
            for (const [key, relative] of Object.entries({ ...required, demoStyles: 'demo/styles.css', demoScript: 'demo/app.js', screenshot: 'preview.png' })) {
                const file = path.join(directory, relative);
                const real = await fs.realpath(file);
                if (!real.startsWith(realDirectory + path.sep) || !(await fs.stat(real)).isFile() || !(await fs.stat(real)).size) throw new Error('Incomplete template');
                files[key] = path.posix.join(TEMPLATE_LIBRARY, entry.name, relative);
            }
            const tokenData = JSON.parse(await fs.readFile(path.join(directory, required.designTokens), 'utf8'));
            const tokens = Array.isArray(tokenData.tokens) ? tokenData.tokens : [];
            const value = name => tokens.find(t => t.name === name)?.value;
            const preview = { background: value('--bg'), surface: value('--surface'), accent: value('--accent'), text: value('--text'), muted: value('--muted'), border: value('--border'), fontHeading: value('--font-heading'), fontBody: value('--font-body') };
            templates.push({ id: manifest.id, name: String(manifest.name), description: String(manifest.description || ''),
                category: String(manifest.category || '自定义'), targetDevice: manifest.targetDevice, custom: true,
                tags: ['自定义'], files, filePath: files.design, manifestPath: `${TEMPLATE_LIBRARY}/${entry.name}/manifest.json`,
                demoPath: files.components, screenshot: files.screenshot, preview });
        } catch { /* Incomplete drafts are kept on disk and never offered for use. */ }
    }
    return templates;
}
