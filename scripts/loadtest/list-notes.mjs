#!/usr/bin/env node
// Load-tests GET /api/v1/notes.
//
// Registers + logs in a throwaway user, creates a workspace and one note so
// the list isn't trivially empty, then hammers the list endpoint with
// autocannon using the obtained access token. No LLM call in this path.
import autocannon from 'autocannon';

const target = process.env.TARGET_URL ?? 'http://localhost:4000';
const email = `loadtest-notes-${Date.now()}@example.com`;
const password = 'LoadTest123!';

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
    body: JSON.stringify({ workspaceId, title: 'Load test note' }),
  }),
  'create note',
);

const result = await autocannon({
  url: `${target}/api/v1/notes?workspaceId=${workspaceId}`,
  method: 'GET',
  headers: { authorization: `Bearer ${accessToken}` },
  connections: 10,
  duration: 10,
});

console.log(autocannon.printResult(result));
