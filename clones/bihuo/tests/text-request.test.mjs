import assert from 'node:assert/strict';
import test from 'node:test';
import { buildTextRequest } from '../src/lib/server/text-request.ts';
test('M3 text tasks disable optional thinking so reasoning cannot exhaust the answer budget',()=>{const messages=[{role:'user',content:'生成正文'}];const payload=buildTextRequest('MiniMax-M3',messages,'test system');assert.equal(payload.model,'MiniMax-M3');assert.deepEqual(payload.thinking,{type:'disabled'});assert.equal(payload.max_completion_tokens,4096);assert.equal(payload.stream,false);assert.equal(payload.reasoning_split,true);assert.deepEqual(payload.messages.slice(1),messages);assert.equal('temperature' in payload,false);assert.equal('max_tokens' in payload,false);});
