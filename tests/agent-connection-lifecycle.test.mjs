import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
const api = readFileSync(new URL('../portal/agent/api.js', import.meta.url), 'utf8');
const source = readFileSync(new URL('../portal/shell.js', import.meta.url), 'utf8');

test('non-stream requests time out even while queued and preserve caller cancellation', async () => {
    const context = { window: {}, AbortSignal, fetch: async (_url, { signal }) => new Promise((resolve, reject) => {
        signal.addEventListener('abort', () => reject(signal.reason), { once: true });
    }) };
    vm.runInNewContext(api, context);
    const client = new context.window.AgentApiClient();
    // Keep Node alive: AbortSignal.timeout itself uses an unref timer.
    const keepAlive = setInterval(() => {}, 1000);
    try {
        await assert.rejects(client.request('/health', { timeoutMs: 10 }), /Agent 请求超时/);
        const controller = new AbortController();
        const pending = client.request('/health', { signal: controller.signal });
        controller.abort();
        await assert.rejects(pending, { name: 'AbortError' });
    } finally { clearInterval(keepAlive); }
});

test('stream requests retain their caller signal without the control request timeout', async () => {
    const controller = new AbortController(); let received;
    const context = { window: {}, AbortSignal, fetch: async (_url, options) => {
        received = options.signal; return { ok: true, body: {} };
    } };
    vm.runInNewContext(api, context);
    await new context.window.AgentApiClient().request('/stream', { stream: true, signal: controller.signal, timeoutMs: 1 });
    assert.equal(received, controller.signal);
});

test('persistent session streams release their connection on a terminal event', async () => {
    const method = source.slice(source.indexOf('    async consumeAgentStream('), source.indexOf('    handleAgentSseChunk('));
    const shell = vm.runInNewContext(`new (class {${method}})()`, { TextDecoder });
    shell.agentSessionId = 'fixture'; shell.agentRunState = { active: true };
    shell.handleAgentSseChunk = () => { shell.agentRunState.active = false; };
    let cancelled = false, reads = 0;
    await shell.consumeAgentStream({ getReader: () => ({
        async read() { reads++; return { value: new TextEncoder().encode('event: run_finished\ndata: {}\n\n'), done: false }; },
        async cancel() { cancelled = true; }
    }) }, { persistent: true });
    assert.equal(cancelled, true); assert.equal(reads, 1);
});
