#!/usr/bin/env node
// Load-tests POST /api/v1/auth/login.
//
// Registers one throwaway user first (so the account being logged into
// actually exists), then hammers the login endpoint itself with autocannon.
// No LLM call in this path — login only touches Mongo/Redis.
import autocannon from 'autocannon';

const target = process.env.TARGET_URL ?? 'http://localhost:4000';
const email = `loadtest-login-${Date.now()}@example.com`;
const password = 'LoadTest123!';

const registerRes = await fetch(`${target}/api/v1/auth/register`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ name: 'Load Test User', email, password }),
});
if (!registerRes.ok) {
  throw new Error(`setup: register failed with ${registerRes.status}`);
}

const result = await autocannon({
  url: `${target}/api/v1/auth/login`,
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ email, password }),
  connections: 10,
  duration: 10,
});

console.log(autocannon.printResult(result));
