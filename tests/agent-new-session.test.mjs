import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import test from 'node:test';
const source = fs.readFileSync(new URL('../portal/shell.js', import.meta.url), 'utf8');
const method = (start, end) => source.slice(source.indexOf(start), source.indexOf(end, source.indexOf(start)));
const proto = vm.runInNewContext(`new (class {${method('    async startNewAgentSessionFlow()', '    // Browser authorization')} ${method('    async createAgentSession({', '    hasMeaningfulAgentHistory(')}})()`, { console: { warn() {} } });
const deferred = () => { let resolve; const promise = new Promise(r => resolve = r); return {promise, resolve}; };
function fixture() {
 const calls = [], button = {setAttribute(){}, removeAttribute(){}};
 const shell = Object.assign(Object.create(proto), {currentTopView:'projects', agentNewSessionBtn:button, agentSessionsList:[],
 openAgentWorkbench(){}, renderAgentWorkbench(){}, renderAgentSessionList(){}, showToast(message){calls.push(['error',message]);},
 agentInput:{focus(){calls.push(['focus']);}}, getAgentContext(){return {pageId:'reader'};}, getAgentGlobalContext(){return {globalContext:true};}, getNewSessionProviderConfig(){return {};},
 agentApi:{async createSession(body){calls.push(['create',body]); return {sessionId:'fresh'};}},
 async loadAgentSessions(){calls.push(['list']);}, async switchAgentSession(id){calls.push(['switch',id]);}});
 return {shell,calls,button};
}
test('explicit new always creates; home/global and page scope; no reuse', async()=>{
 const {shell,calls}=fixture(); shell.findReusableAgentSessionId=()=>{throw Error('must not reuse');};
 await shell.startNewAgentSessionFlow(); shell.currentTopView='page'; await shell.startNewAgentSessionFlow();
 assert.deepEqual(calls.filter(c=>c[0]==='create').map(c=>c[1].sessionScope), ['global','page']);
});
test('a slow list does not block switching or completion',async()=>{
 const {shell,calls}=fixture(); const gate=deferred(); shell.loadAgentSessions=()=>gate.promise;
 await shell.startNewAgentSessionFlow(); assert.ok(calls.some(c=>c[0]==='switch')); assert.equal(shell._agentCreatingSession,false); gate.resolve();
});
test('duplicate clicks are suppressed and failures restore the control',async()=>{
 const {shell,calls,button}=fixture(); const gate=deferred(); shell.agentApi.createSession=async()=>{await gate.promise;throw Error('offline');};
 const pending=shell.startNewAgentSessionFlow(); await shell.startNewAgentSessionFlow(); assert.equal(button.disabled,true);
 gate.resolve(); await pending; assert.equal(button.disabled,false); assert.equal(shell._agentCreatingSession,false); assert.ok(calls.some(c=>c[0]==='error'&&c[1].includes('offline')));
});
