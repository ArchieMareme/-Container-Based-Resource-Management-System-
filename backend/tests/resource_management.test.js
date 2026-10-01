// Zero-dependency tests using Node's built-in test runner (Node 18+).
// Run with: npm test   (or: node --test)
const { test, before, after, beforeEach, mock } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');

const metrics = require('../src/services/resource_management_service/metricsClient');
const store = require('../src/services/resource_management_service/store');
const resources = require('../../src/services/resource_management_service/routes/resources.js');

let server;
let base;

before(async () => {
  const app = express();
  app.use(express.json());
  app.use('/resources', router);
  await new Promise((resolve) => {
    server = app.listen(0, resolve);
  });
  base = `http://127.0.0.1:${server.address().port}/resources`;
});

after(() => server.close());

beforeEach(() => {
  mock.restoreAll();
  store.allocations.clear();
  store.setQuota({ max_total_cpu_millicores: 4000, max_total_memory_mb: 8192 });
});

const call = (path, method = 'GET', body) =>
  fetch(base + path, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });

const create = (pod_name = 'worker', cpu = 500, mem = 512) =>
  call('/allocations', 'POST', { pod_name, cpu_limit_millicores: cpu, memory_limit_mb: mem });

test('health returns ok', async () => {
  const res = await call('/health');
  assert.equal(res.status, 200);
  assert.equal((await res.json()).status, 'ok');
});

test('create, read, update and delete an allocation', async () => {
  assert.equal((await create()).status, 201);
  assert.equal((await call('/allocations/worker')).status, 200);

  const put = await call('/allocations/worker', 'PUT', { cpu_limit_millicores: 750, memory_limit_mb: 1024 });
  assert.equal((await put.json()).cpu_limit_millicores, 750);

  assert.equal((await call('/allocations/worker', 'DELETE')).status, 204);
  assert.equal((await call('/allocations/worker')).status, 404);
});

test('rejects duplicates and invalid input', async () => {
  await create();
  assert.equal((await create()).status, 409);
  assert.equal((await call('/allocations', 'POST', { pod_name: 'bad name', cpu_limit_millicores: 1, memory_limit_mb: 1 })).status, 400);
  assert.equal((await call('/allocations', 'POST', { pod_name: 'x', cpu_limit_millicores: -5, memory_limit_mb: 1 })).status, 400);
});

test('enforces the global quota', async () => {
  assert.equal((await create('a', 3000, 1000)).status, 201);
  const res = await create('b', 2000, 1000);
  assert.equal(res.status, 409);
  assert.match((await res.json()).error, /CPU quota exceeded/);
});

test('quota cannot drop below what is allocated', async () => {
  await create('a', 3000, 1000);
  const res = await call('/quota', 'PUT', { max_total_cpu_millicores: 1000 });
  assert.equal(res.status, 409);
});

test('usage flags utilization using mocked cAdvisor data', async () => {
  await create('worker', 1000, 1000);
  mock.method(metrics, 'getContainerUsage', async () => [
    { name: 'worker', cpu_millicores: 960, memory_mb: 100 },
    { name: 'other', cpu_millicores: 10, memory_mb: 10 },
  ]);
  const body = await (await call('/usage')).json();
  assert.equal(body.managed[0].status, 'critical');
  assert.equal(body.unmanaged[0].name, 'other');
});

test('usage returns 502 when cAdvisor is unreachable', async () => {
  mock.method(metrics, 'getContainerUsage', async () => {
    throw new Error('connection refused');
  });
  assert.equal((await call('/usage')).status, 502);
});

test('recommendations detect over-provisioned containers', async () => {
  await create('worker', 2000, 2048);
  mock.method(metrics, 'getPeakUsage', async () => ({ peak_cpu_millicores: 100, peak_memory_mb: 200 }));
  const body = await (await call('/recommendations')).json();
  assert.equal(body.recommendations[0].status, 'over_provisioned');
  assert.equal(body.recommendations[0].recommended.cpu_limit_millicores, 120);
});
