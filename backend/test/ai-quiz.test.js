const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const jwt = require('jsonwebtoken');

process.env.JWT_SECRET = 'ai-quiz-test-secret';
const questions = [{ id: 'q1', text: 'Which option?' }];
const answers = [
  { id: 'a1', question_id: 'q1', text: 'Option A', description: null },
  { id: 'a2', question_id: 'q1', text: 'Option B', description: null },
];
const supabase = {
  from(table) {
    let rows = table === 'qa_questions' ? questions : answers;
    const builder = {
      select: () => builder,
      eq: (field, value) => { rows = rows.filter(row => row[field] === value); return builder; },
      maybeSingle: async () => ({ data: rows[0] || null, error: null }),
      then: resolve => resolve({ data: rows, error: null }),
    };
    return builder;
  },
};
const path = require.resolve('../config/supabase');
require.cache[path] = { id: path, filename: path, loaded: true, exports: supabase };
const app = express();
app.use(express.json());
app.use('/api', require('../routes/aiQuiz'));
const originalFetch = global.fetch;
const adminToken = jwt.sign({ role: 'admin' }, process.env.JWT_SECRET);
const userToken = jwt.sign({ userId: 'user' }, process.env.JWT_SECRET);
let outbound;
let reply = { reply: 'Option A seems appropriate.', answer_id: 'a1' };
global.fetch = async (url, options) => {
  assert.equal(url, 'https://api.openai.com/v1/responses');
  outbound = JSON.parse(options.body);
  return {
    ok: true,
    json: async () => ({ status: 'completed', output: [{ content: [{ type: 'output_text', text: JSON.stringify(reply) }] }] }),
  };
};

test('AI quiz preview is admin-only and validates suggestions against configured choices', async () => {
  const server = app.listen(0);
  const endpoint = `http://127.0.0.1:${server.address().port}/api/admin/ai-quiz/guide`;
  const call = async (body, token) => {
    const response = await originalFetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify(body),
    });
    return { status: response.status, body: await response.json() };
  };
  const body = { question_id: 'q1', conversation: [{ role: 'user', content: 'Fictional answer A' }] };
  try {
    assert.equal((await call(body)).status, 401);
    assert.equal((await call(body, userToken)).status, 403);
    delete process.env.OPENAI_API_KEY;
    assert.equal((await call(body, adminToken)).status, 503);
    process.env.OPENAI_API_KEY = 'synthetic-test-key';
    assert.equal((await call({ ...body, conversation: [{ role: 'assistant', content: 'bad' }] }, adminToken)).status, 400);
    assert.equal((await call({ ...body, question_id: 'missing' }, adminToken)).status, 404);
    const response = await call(body, adminToken);
    assert.equal(response.status, 200);
    assert.equal(response.body.answer_id, 'a1');
    assert.equal(outbound.store, false);
    assert.equal(outbound.input.length, 2);
    assert.equal(outbound.text.format.type, 'json_schema');
    reply = { reply: 'Could you clarify?', answer_id: null };
    assert.equal((await call(body, adminToken)).body.answer_id, null);
    reply = { reply: 'Invented option', answer_id: 'not-an-answer' };
    assert.equal((await call(body, adminToken)).status, 502);
  } finally {
    global.fetch = originalFetch;
    server.close();
    delete process.env.OPENAI_API_KEY;
  }
});
