#!/usr/bin/env node
// Load-tests POST /api/v1/search.
//
// Registers + logs in a throwaway user, creates a workspace and one note
// containing the fixed query term, then hammers the search endpoint with
// autocannon. Search's own code degrades to keyword-only results if the AI
// service is unreachable (see search.service.ts's fetchSemanticHits) — the
// AI service is deliberately left out of the stack for this load test so
// the query-embedding step never calls the real OpenAI API.
import autocannon from 'autocannon';

const target = process.env.TARGET_URL ?? 'http://localhost:4000';
const email = `loadtest-search-${Date.now()}@example.com`;
const password = 'LoadTest123!';
const queryTerm = 'autocannon-marker';

async function json(res, label) {
  if (!res.ok) throw new Error(`setup: ${label} failed with ${res.status}`);
  return res.json();
}

await json(
  await fetch(`${target}/api/v1/auth/register`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name: 'Load Test User', email, password }),
  }),
  'register',
);

const loginBody = await json(
  await fetch(`${target}/api/v1/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password }),
  }),
  'login',
);
const accessToken = loginBody.data.accessToken;
const authHeaders = { 'content-type': 'application/json', authorization: `Bearer ${accessToken}` };

const workspaceBody = await json(
  await fetch(`${target}/api/v1/workspaces`, {
    method: 'POST',
    headers: authHeaders,
    body: JSON.stringify({ name: 'Load Test Workspace' }),
  }),
  'create workspace',
);
const workspaceId = workspaceBody.data.id;

await json(
  await fetch(`${target}/api/v1/notes`, {
    method: 'POST',
    headers: authHeaders,
    body: JSON.stringify({ workspaceId, title: `Note with ${queryTerm} in it` }),
  }),
  'create note',
);

const result = await autocannon({
  url: `${target}/api/v1/search`,
  method: 'POST',
  headers: authHeaders,
  body: JSON.stringify({ workspaceId, query: queryTerm }),
  connections: 10,
  duration: 10,
});

console.log(autocannon.printResult(result));
