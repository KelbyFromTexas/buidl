import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import test from 'node:test';
import { modelClient, useCompute } from '../genie/compute.ts';
import { genieMode } from '../genie/index.ts';
import { meter } from '../genie/metrics.ts';
import { routerModel } from '../genie/openrouter.ts';

test('with an OpenRouter key answers come from there, streamed, and the wallet is left alone', async (t) => {
  const seen: { url: string; auth: unknown; key: unknown; body: any }[] = [];
  let status = [200];
  const server = createServer(async (req, res) => {
    let s = ''; for await (const c of req) s += c;
    seen.push({ url: req.url!, auth: req.headers.authorization, key: req.headers['x-api-key'], body: JSON.parse(s) });
    const now = status.length > 1 ? status.shift()! : status[0]!;
    if (now !== 200) { res.writeHead(now, { 'content-type': 'application/json' }); return res.end('{"error":{"message":"Insufficient credits"}}'); }
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    for (const e of [
      { type: 'message_start', message: { id: 'm', type: 'message', role: 'assistant', model: 'anthropic/claude-sonnet-5.6', content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 5, output_tokens: 1 } } },
      { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } }, { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'hello' } }, { type: 'content_block_stop', index: 0 },
      { type: 'message_delta', delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 3 } }, { type: 'message_stop' },
    ]) res.write(`event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`);
    res.end();
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const before = { ...process.env };
  t.after(() => { process.env = before; useCompute(null); server.close(); });
  process.env.GENIE_OPENROUTER_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  process.env.GENIE_OPENROUTER_KEY = 'secret-1';
  process.env.ANTHROPIC_API_KEY = 'another';
  useCompute({ client: () => { throw new Error('the wallet was used'); } } as never);
  assert.equal(genieMode(), 'api');
  const ask = () => { const run = meter(); return run.time('model', () => modelClient(run).messages.stream({ model: 'claude-sonnet-5-6', max_tokens: 9, messages: [{ role: 'user', content: 'hi' }] }).finalMessage()); };
  assert.equal(((await ask()).content[0] as { text: string }).text, 'hello');
  assert.deepEqual([seen[0]!.url, seen[0]!.auth, seen[0]!.key, seen[0]!.body.model, seen[0]!.body.stream], ['/v1/messages', 'Bearer secret-1', undefined, 'anthropic/claude-sonnet-5.6', true]);
  status = [503, 200]; await ask(); // busy: asked again
  seen.length = 0; status = [402];
  await assert.rejects(ask(), /no money left/);
  assert.equal(seen.length, 1); // asking again would not help
  assert.deepEqual(['claude-haiku-5-5', 'claude-opus-5-6', 'x/y'].map(routerModel), ['anthropic/claude-haiku-5.5', 'anthropic/claude-opus-5.6', 'x/y']);
});
