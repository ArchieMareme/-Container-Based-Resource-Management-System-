/**
 * ==============================================================================
 * SERVICE MODULE: Resource Management Service - Decision Loop
 * ==============================================================================
 * Path: src/resourceManagement/resource.js
 * Decides only. The Orchestration Service enforces the decisions.
 * Every scrape interval: check health -> fetch CPU + memory -> evaluate
 * policies -> queue decisions (and push them if ORCHESTRATION_URL is set).
 * ==============================================================================
 */
const store = require('./policyStore');
const { getHealth, getCpu, getMemory } = require('./metricsClient');
const { evaluate, getState } = require('./policyEngine');

const decisions = []; // newest first, last 100
let seq = 0;
let timer = null;
let lastCycle = null;
let monitoringUp = null;

// Optional push, only used if ORCHESTRATION_URL is set in .env
async function push(decision) {
  const url = process.env.ORCHESTRATION_URL;
  if (!url) return 'queued';
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(decision),
    });
    return res.ok ? 'sent' : `orchestration returned ${res.status}`;
  } catch (e) {
    return `push failed: ${e.message}`;
  }
}

let isTicking = false;

async function tick() {
  if (isTicking) return; // Prevent concurrent/overlapping cycles on low intervals
  isTicking = true;
  lastCycle = new Date().toISOString();
  try {
    monitoringUp = await getHealth();
    if (!monitoringUp) {
      console.warn('[RM] Monitoring service degraded, skipping cycle');
      return;
    }
    const [cpu, mem] = await Promise.all([getCpu(), getMemory()]);
    for (const action of evaluate(cpu, mem)) {
      const decision = { id: ++seq, at: new Date().toISOString(), ...action };
      decision.delivery = await push(decision);
      decisions.unshift(decision);
      if (decisions.length > 100) decisions.pop();
      console.log('[RM] decision:', JSON.stringify(decision));
    }
  } catch (e) {
    console.error('[RM] cycle error:', e.message);
  } finally {
    isTicking = false;
  }
}

function getIntervalSeconds() {
  const envVal = Number(process.env.SCRAPE_INTERVAL_SECONDS || process.env.RM_SCRAPE_INTERVAL_SECONDS);
  if (Number.isFinite(envVal) && envVal > 0) return envVal;
  const storeVal = Number(store.get().scrapeIntervalSeconds);
  return Number.isFinite(storeVal) && storeVal > 0 ? storeVal : 1;
}

function start() {
  if (timer) return;
  const secs = getIntervalSeconds();
  timer = setInterval(tick, secs * 1000);
  console.log(`[RM] Resource manager started, interval ${secs}s`);
  tick();
}

function stop() {
  if (timer) clearInterval(timer);
  timer = null;
}

function restart() {
  stop();
  start();
}

// Decisions newer than a given id, oldest first, so the orchestrator can poll
const getDecisions = (since = 0) => decisions.filter((d) => d.id > since).reverse();

const getStatus = () => ({
  running: Boolean(timer),
  intervalSeconds: getIntervalSeconds(),
  lastCycle,
  monitoringUp,
  ...getState(),
  recentDecisions: decisions.slice(0, 20),
});

module.exports = { start, stop, restart, getStatus, getDecisions };

// Allow standalone run: node src/resourceManagement/resource.js
if (require.main === module) {
  require('dotenv').config();
  start();
}