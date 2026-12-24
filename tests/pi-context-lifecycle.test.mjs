import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import vm from 'node:vm';
import { PiRuntimeManager } from '../server/pi/runtime-manager.mjs';

const source = readFileSync(new URL('../server/agent-server.mjs', import.meta.url), 'utf8');
const handler = source.slice(source.indexOf('async function handleSdkSetContext('), source.indexOf('async function handleSdkSetProvider('));
const cli = fileURLToPath(new URL('./fixtures/pi-rpc-child.mjs', import.meta.url));
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

test('updating page context preserves an active Pi process and its run', async t => {
    const manager = new PiRuntimeManager({ cli, configure: async () => ({ cwd: path.dirname(cli), env: { PATH: process.env.PATH } }) });
    t.after(() => manager.disposeAll());
    const session = { id: 'context-run', context: { pageId: '__global__' }, sessionScope: 'global',
        runState: { active: true, status: 'running' } };
    const events = [], responses = [];
    const handle = vm.runInNewContext(`(${handler})`, {
        readJsonBody: async body => body, normalizeContext: body => body,
        piGateway: { dispose: id => manager.dispose(id) },
        persistSession: async () => {}, emitEvent: (_session, type, payload) => events.push({ type, payload }),
        inferSessionScope: value => value.sessionScope, sanitizeProviderConfig: value => value,
        bindingView: () => ({}), sendJson: (_res, status, body) => responses.push({ status, body })
    });
    let ended = false;
    const run = manager.prompt(session.id, { message: 'hang', timeoutMs: 5000 })
        .then(value => ({ value }), error => ({ error })).finally(() => { ended = true; });
    while (!manager.get(session.id)?.busy) await delay(5);
    const runtime = manager.get(session.id);
    // Covers automatic binding after page creation and repeated metadata sync.
    for (const pageId of ['reader', 'reader', 'library']) {
        await handle({ pageId, version: 'v1', sessionScope: 'page' }, {}, session);
        assert.ok(manager.get(session.id) === runtime, 'Context synchronization must not dispose Pi');
        assert.equal(runtime.rpc.closed, false);
        assert.equal(runtime.busy, true);
        assert.equal(ended, false);
        assert.equal(session.runState.active, true);
    }
    assert.equal(session.context.pageId, 'library');
    assert.equal(session.sessionScope, 'page');
    assert.equal(events.length, 3);
    assert.ok(responses.every(response => response.status === 200));
    await manager.abort(session.id);
    assert.equal((await run).error.code, 'PI_ABORTED');
});
