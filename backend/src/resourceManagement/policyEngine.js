/**
 * Policy Engine
 * Path: src/resourceManagement/policyEngine.js
 * Evaluates Rule A (per-container, 90%) and Rule B (host-wide, 98%).
 * Pure decision logic: returns a list of actions, never touches Docker.
 */
const os = require('os');
const store = require('./policyStore');

const breach = new Map();     // "name:type" -> consecutive count
const lastAction = new Map(); // name -> timestamp (ms)
const throttled = new Set();  // containers already throttled by Rule B
let hostFrozen = false;
let lastHostPct = 0;

const bump = (key, hit) => {
  const n = hit ? (breach.get(key) || 0) + 1 : 0;
  breach.set(key, n);
  return n;
};
const cooledDown = (name, secs) => Date.now() - (lastAction.get(name) || 0) > secs * 1000;

function evaluate(cpuList, memList) {
  const policies = store.get();
  const A = policies.ruleA;
  const B = policies.ruleB;
  const actions = [];

  // ---------------- Rule B: host-wide (first, it overrides Rule A) ----------------
  const hostTotalMiB = os.totalmem() / 1048576;
  const usedMiB = memList.reduce((s, c) => s + Number(c.memory_usage_mib || 0), 0);
  const hostPct = (usedMiB / hostTotalMiB) * 100;
  lastHostPct = hostPct;

  if (B.enabled) {
    const n = bump('host', hostPct > B.hostMemoryLimitPercent);

    if (n >= B.consecutiveBreaches) {
      if (!hostFrozen) {
        actions.push({ type: 'FREEZE', reason: `host RAM ${hostPct.toFixed(1)}% > ${B.hostMemoryLimitPercent}%` });
      }
      hostFrozen = true;

      // lowest priority first, protected containers are never touched
      const victims = memList
        .filter((c) => !B.protectedContainers.includes(c.pod_name))
        .sort((a, b) => (B.priorities[a.pod_name] ?? 0) - (B.priorities[b.pod_name] ?? 0));

      // Step 1: throttle non-critical CPU to baseline (once per container)
      for (const v of victims) {
        if (!throttled.has(v.pod_name)) {
          throttled.add(v.pod_name);
          actions.push({ type: 'THROTTLE_CPU', name: v.pod_name, cores: B.baselineCpuCores });
        }
      }

      // Step 2: still critical after several more intervals -> terminate lowest priority
      if (n >= B.terminateAfterBreaches && victims.length && cooledDown('__evict__', A.cooldownSeconds)) {
        actions.push({ type: 'TERMINATE', name: victims[0].pod_name, reason: 'host guardrail' });
        lastAction.set('__evict__', Date.now());
      }
    } else if (hostFrozen && hostPct < B.recoverBelowPercent) {
      hostFrozen = false;
      throttled.clear();
      actions.push({ type: 'UNFREEZE', reason: `host RAM back to ${hostPct.toFixed(1)}%` });
    }
  }

  // ---------------- Rule A: per container ----------------
  if (A.enabled) {
    const mc = A.memory;

    for (const m of memList) {
      const name = m.pod_name;
      const limit = Number(m.memory_limit_mib);
      if (!Number.isFinite(limit)) continue; // 'Uncapped': no percentage to act on

      const pct = Number(m.usage_percentage);
      const nUp = bump(`${name}:memUp`, pct > mc.scaleUpAbovePercent);
      const nDown = bump(`${name}:memDown`, pct < mc.scaleDownBelowPercent);
      const step = Math.max(mc.stepMiB, Math.ceil((limit * mc.stepPercent) / 100));

      if (nUp >= A.consecutiveBreaches && cooledDown(name, A.cooldownSeconds)) {
        if (hostFrozen) {
          actions.push({ type: 'BLOCKED', name, reason: 'host freeze active, scale-up denied' });
        } else if (limit >= mc.maxMiB) {
          actions.push({ type: 'ALERT', name, reason: 'at maximum memory quota' });
        } else {
          actions.push({ type: 'SET_MEMORY', name, mib: Math.min(limit + step, mc.maxMiB),
                         reason: `memory ${pct.toFixed(1)}% > ${mc.scaleUpAbovePercent}%` });
          lastAction.set(name, Date.now());
        }
      } else if (
        nDown >= mc.scaleDownConsecutiveIntervals &&
        cooledDown(name, A.cooldownSeconds) &&
        limit > mc.minMiB
      ) {
        // never shrink below current usage plus headroom
        const floor = Math.ceil(Number(m.memory_usage_mib) * (1 + mc.scaleDownHeadroomPercent / 100));
        const target = Math.max(limit - step, mc.minMiB, floor);
        if (target < limit) {
          actions.push({ type: 'SET_MEMORY', name, mib: target,
                         reason: `memory ${pct.toFixed(1)}% < ${mc.scaleDownBelowPercent}%` });
          lastAction.set(name, Date.now());
        }
      }
    }

    for (const c of cpuList) {
      const name = c.pod_name;
      const pct = Number(c.usage_percentage);
      const nCpu = bump(`${name}:cpuUp`, pct > A.cpu.scaleUpAbovePercent);

      if (nCpu >= A.consecutiveBreaches && cooledDown(name, A.cooldownSeconds)) {
        if (hostFrozen) {
          actions.push({ type: 'BLOCKED', name, reason: 'host freeze active, scale-up denied' });
        } else {
          actions.push({ type: 'INCREASE_CPU', name, addCores: A.cpu.stepCores,
                         maxCores: A.cpu.maxCores,
                         reason: `cpu ${pct.toFixed(1)}% > ${A.cpu.scaleUpAbovePercent}%` });
          lastAction.set(name, Date.now());
        }
      }
    }
  }

  return actions;
}

const getState = () => ({ hostFrozen, hostMemoryPercent: Number(lastHostPct.toFixed(1)),
                          throttled: [...throttled] });

module.exports = { evaluate, getState };