// image-agent.test.mjs: makeImageAgent with a stubbed fetch (no network).
// The pure helpers are covered in poster.test.mjs.
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { makeImageAgent } from './image-agent.mjs';
import { NO_KEY_MESSAGE } from './models.mjs';
import { MODELS } from './config.mjs';

const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; });

// Replace fetch with one that records each call and answers with `reply`.
function stubFetch(reply) {
  const calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push({ url, init, body: JSON.parse(init.body) });
    return reply;
  };
  return calls;
}
const ok = (json) => ({ ok: true, status: 200, json: async () => json, text: async () => JSON.stringify(json) });
const fail = (status, text) => ({ ok: false, status, json: async () => ({}), text: async () => text });

const geminiImage = { candidates: [{ content: { parts: [{ text: 'done' }, { inlineData: { data: 'QUJD', mimeType: 'image/png' } }] } }] };
const openRouterImage = { choices: [{ message: { content: 'done', images: [{ image_url: { url: 'data:image/png;base64,QUJD' } }] } }] };
const ref = { data: 'UkVG', mimeType: 'image/jpeg' };

test('with a Gemini key it calls Google with the key header, parts and aspect', async () => {
  const calls = stubFetch(ok(geminiImage));
  const draw = makeImageAgent({ GEMINI_API_KEY: 'g-key', OPENROUTER_API_KEY: 'o-key' }, 'gemini-3.1-flash-image');
  const out = await draw({ prompt: 'a poster', images: [ref] });
  assert.equal(calls.length, 1);
  const { url, init, body } = calls[0];
  assert.equal(url, 'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.1-flash-image:generateContent');
  assert.equal(init.method, 'POST');
  assert.equal(init.headers['x-goog-api-key'], 'g-key');
  assert.deepEqual(body.contents, [{ parts: [{ text: 'a poster' }, { inlineData: { mimeType: 'image/jpeg', data: 'UkVG' } }] }]);
  assert.deepEqual(body.generationConfig, { responseModalities: ['IMAGE', 'TEXT'], imageConfig: { aspectRatio: '3:4' } });
  assert.deepEqual(out, { data: 'QUJD', mimeType: 'image/png', note: 'done', model: 'gemini-3.1-flash-image' });
});

test('with only an OpenRouter key it calls OpenRouter with google/<model> and a bearer key', async () => {
  const calls = stubFetch(ok(openRouterImage));
  const draw = makeImageAgent({ OPENROUTER_API_KEY: 'o-key' }, 'gemini-3.1-flash-image');
  const out = await draw({ prompt: 'a poster', aspect: '16:9', images: [ref] });
  assert.equal(calls.length, 1);
  const { url, init, body } = calls[0];
  assert.equal(url, 'https://openrouter.ai/api/v1/chat/completions');
  assert.equal(init.headers.Authorization, 'Bearer o-key');
  assert.equal(body.model, 'google/gemini-3.1-flash-image');
  assert.deepEqual(body.modalities, ['image', 'text']);
  assert.deepEqual(body.image_config, { aspect_ratio: '16:9' });
  assert.deepEqual(body.messages, [{ role: 'user', content: [
    { type: 'text', text: 'a poster' },
    { type: 'image_url', image_url: { url: 'data:image/jpeg;base64,UkVG' } },
  ] }]);
  assert.deepEqual(out, { data: 'QUJD', mimeType: 'image/png', note: 'done', model: 'google/gemini-3.1-flash-image' });
});

test('a prompt with no references sends text only', async () => {
  const g = stubFetch(ok(geminiImage));
  await makeImageAgent({ GEMINI_API_KEY: 'k' }, 'gemini-3.1-flash-image')({ prompt: 'p' });
  assert.deepEqual(g[0].body.contents, [{ parts: [{ text: 'p' }] }]);
  const o = stubFetch(ok(openRouterImage));
  await makeImageAgent({ OPENROUTER_API_KEY: 'k' }, 'gemini-3.1-flash-image')({ prompt: 'p' });
  assert.equal(o[0].body.messages[0].content, 'p');
});

test('a failed response throws with the provider and status', async () => {
  stubFetch(fail(429, 'quota'));
  await assert.rejects(makeImageAgent({ GEMINI_API_KEY: 'k' }, 'gemini-3.1-flash-image')({ prompt: 'p' }), /image agent \(gemini\) 429: quota/);
  stubFetch(fail(500, 'x'.repeat(1000)));
  await assert.rejects(makeImageAgent({ OPENROUTER_API_KEY: 'k' }, 'gemini-3.1-flash-image')({ prompt: 'p' }), (e) => {
    assert.match(e.message, /^image agent \(openrouter\) 500: x+$/);
    assert.equal(e.message.length, 'image agent (openrouter) 500: '.length + 400);
    return true;
  });
});

test('a response with no image throws', async () => {
  stubFetch(ok({ candidates: [{ content: { parts: [{ text: 'refused' }] } }] }));
  await assert.rejects(makeImageAgent({ GEMINI_API_KEY: 'k' }, 'gemini-3.1-flash-image')({ prompt: 'p' }), /returned no image/);
  stubFetch(ok({ choices: [{ message: { content: 'refused' } }] }));
  await assert.rejects(makeImageAgent({ OPENROUTER_API_KEY: 'k' }, 'gemini-3.1-flash-image')({ prompt: 'p' }), /returned no image/);
});

test('with no key, creating the agent throws the setup message', () => {
  assert.throws(() => makeImageAgent({}, 'gemini-3.1-flash-image'), { message: NO_KEY_MESSAGE });
});

test('the default model is the configured image model', async () => {
  const calls = stubFetch(ok(geminiImage));
  const out = await makeImageAgent({ GEMINI_API_KEY: 'k' })({ prompt: 'p' });
  assert.ok(calls[0].url.endsWith(`/${MODELS.image}:generateContent`));
  assert.equal(out.model, MODELS.image);
});
