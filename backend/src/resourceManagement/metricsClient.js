/**
 * Metrics Client
 * Path: src/resourceManagement/metricsClient.js
 * Calls the Monitoring Service over HTTP with fetch (Node 18+).
 *   GET /metrics/health
 *   GET /metrics/cpu
 *   GET /metrics/memory
 */
const BASE = () => process.env.MONITORING_URL || `http://localhost:${process.env.PORT || 3000}`;

async function get(path) {
  const timeoutMs = Number(process.env.METRICS_TIMEOUT_MS) || 2500;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(`${BASE()}${path}`, { signal: ctrl.signal });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(`${path} returned ${res.status}`);
    return body;
  } finally {
    clearTimeout(timer);
  }
}

// 503 from /metrics/health means DEGRADED, not a crash
async function getHealth() {
  try {
    const body = await get('/metrics/health');
    return body.status === 'UP';
  } catch {
    return false;
  }
}

const getCpu = async () => (await get('/metrics/cpu')).metrics || [];
const getMemory = async () => (await get('/metrics/memory')).monitored_containers || [];

module.exports = { getHealth, getCpu, getMemory };