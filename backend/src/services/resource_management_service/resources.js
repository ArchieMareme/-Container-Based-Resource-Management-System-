const express = require('express');
const store = require('../store');
const { getContainerUsage, getPeakUsage } = require('../metricsClient');

const router = express.Router();

const WARN_PCT = 80;
const CRITICAL_PCT = 95;
const HEADROOM = 1.2; // recommended limit = peak usage * 1.2

const bad = (res, status, message) => res.status(status).json({ error: message });

function parseAllocationBody(body) {
  const { cpu_limit_millicores, memory_limit_mb } = body || {};
  if (!store.isPositiveInt(cpu_limit_millicores)) {
    return { error: 'cpu_limit_millicores must be a positive integer' };
  }
  if (!store.isPositiveInt(memory_limit_mb)) {
    return { error: 'memory_limit_mb must be a positive integer' };
  }
  return { cpu_limit_millicores, memory_limit_mb };
}

// ---------------------------------------------------------------- Health
router.get('/health', (req, res) => {
  res.json({ service: 'resource_management_service', status: 'ok', timestamp: new Date().toISOString() });
});

// ----------------------------------------------------------- Allocations
router.get('/allocations', (req, res) => {
  res.json({
    count: store.allocations.size,
    allocations: [...store.allocations.values()],
  });
});

router.get('/allocations/:name', (req, res) => {
  const a = store.allocations.get(req.params.name);
  if (!a) return bad(res, 404, `No allocation for '${req.params.name}'`);
  res.json(a);
});

router.post('/allocations', (req, res) => {
  const { pod_name } = req.body || {};
  if (!store.validateName(pod_name)) {
    return bad(res, 400, 'pod_name is required (letters, digits, _ . - only; max 128 chars)');
  }
  if (store.allocations.has(pod_name)) {
    return bad(res, 409, `Allocation for '${pod_name}' already exists`);
  }

  const parsed = parseAllocationBody(req.body);
  if (parsed.error) return bad(res, 400, parsed.error);

  const quotaError = store.checkQuota(parsed.cpu_limit_millicores, parsed.memory_limit_mb);
  if (quotaError) return bad(res, 409, quotaError);

  const now = new Date().toISOString();
  const allocation = { pod_name, ...parsed, created_at: now, updated_at: now };
  store.allocations.set(pod_name, allocation);
  res.status(201).json(allocation);
});

router.put('/allocations/:name', (req, res) => {
  const existing = store.allocations.get(req.params.name);
  if (!existing) return bad(res, 404, `No allocation for '${req.params.name}'`);

  const parsed = parseAllocationBody(req.body);
  if (parsed.error) return bad(res, 400, parsed.error);

  const quotaError = store.checkQuota(parsed.cpu_limit_millicores, parsed.memory_limit_mb, req.params.name);
  if (quotaError) return bad(res, 409, quotaError);

  const updated = { ...existing, ...parsed, updated_at: new Date().toISOString() };
  store.allocations.set(req.params.name, updated);
  res.json(updated);
});

router.delete('/allocations/:name', (req, res) => {
  if (!store.allocations.delete(req.params.name)) {
    return bad(res, 404, `No allocation for '${req.params.name}'`);
  }
  res.status(204).end();
});

// ----------------------------------------------------------------- Quota
router.get('/quota', (req, res) => {
  const quota = store.getQuota();
  const used = store.totals();
  res.json({
    quota,
    allocated: used,
    remaining: {
      cpu_millicores: quota.max_total_cpu_millicores - used.cpu_millicores,
      memory_mb: quota.max_total_memory_mb - used.memory_mb,
    },
  });
});

router.put('/quota', (req, res) => {
  const { max_total_cpu_millicores, max_total_memory_mb } = req.body || {};
  const next = {};
  if (max_total_cpu_millicores !== undefined) {
    if (!store.isPositiveInt(max_total_cpu_millicores)) return bad(res, 400, 'max_total_cpu_millicores must be a positive integer');
    next.max_total_cpu_millicores = max_total_cpu_millicores;
  }
  if (max_total_memory_mb !== undefined) {
    if (!store.isPositiveInt(max_total_memory_mb)) return bad(res, 400, 'max_total_memory_mb must be a positive integer');
    next.max_total_memory_mb = max_total_memory_mb;
  }
  if (!Object.keys(next).length) return bad(res, 400, 'Provide max_total_cpu_millicores and/or max_total_memory_mb');

  const merged = { ...store.getQuota(), ...next };
  const used = store.totals();
  if (merged.max_total_cpu_millicores < used.cpu_millicores || merged.max_total_memory_mb < used.memory_mb) {
    return bad(res, 409, 'New quota is lower than what is already allocated');
  }
  res.json(store.setQuota(next));
});

// ----------------------------------------------- Usage vs allocation (live)
router.get('/usage', async (req, res) => {
  try {
    const containers = await getContainerUsage();
    const byName = new Map(containers.map((c) => [c.name, c]));

    const managed = [...store.allocations.values()].map((a) => {
      const live = byName.get(a.pod_name);
      if (!live) return { ...a, running: false, cpu_millicores: null, memory_mb: null, status: 'not_running' };

      const cpuPct = live.cpu_millicores === null ? null : Math.round((live.cpu_millicores / a.cpu_limit_millicores) * 1000) / 10;
      const memPct = live.memory_mb === null ? null : Math.round((live.memory_mb / a.memory_limit_mb) * 1000) / 10;
      const worst = Math.max(cpuPct ?? 0, memPct ?? 0);
      const status = worst >= CRITICAL_PCT ? 'critical' : worst >= WARN_PCT ? 'warning' : 'ok';

      return {
        pod_name: a.pod_name,
        running: true,
        cpu_millicores: live.cpu_millicores,
        cpu_limit_millicores: a.cpu_limit_millicores,
        cpu_utilization_pct: cpuPct,
        memory_mb: live.memory_mb,
        memory_limit_mb: a.memory_limit_mb,
        memory_utilization_pct: memPct,
        status,
      };
    });

    const unmanaged = containers.filter((c) => !store.allocations.has(c.name));
    res.json({ timestamp: new Date().toISOString(), managed, unmanaged });
  } catch (err) {
    bad(res, 502, `Could not reach cAdvisor: ${err.message}`);
  }
});

// ---------------------------------------- Right-sizing recommendations
router.get('/recommendations', async (req, res) => {
  try {
    const recommendations = await Promise.all(
      [...store.allocations.values()].map(async (a) => {
        const peak = await getPeakUsage(a.pod_name);
        if (peak.peak_cpu_millicores === null && peak.peak_memory_mb === null) {
          return { pod_name: a.pod_name, status: 'no_data' };
        }

        const cpuRec = peak.peak_cpu_millicores === null ? null : Math.max(10, Math.ceil(peak.peak_cpu_millicores * HEADROOM));
        const memRec = peak.peak_memory_mb === null ? null : Math.max(16, Math.ceil(peak.peak_memory_mb * HEADROOM));

        const under =
          (peak.peak_cpu_millicores !== null && peak.peak_cpu_millicores > a.cpu_limit_millicores * 0.9) ||
          (peak.peak_memory_mb !== null && peak.peak_memory_mb > a.memory_limit_mb * 0.9);
        const over =
          (cpuRec !== null && a.cpu_limit_millicores > cpuRec * 2) ||
          (memRec !== null && a.memory_limit_mb > memRec * 2);

        return {
          pod_name: a.pod_name,
          status: under ? 'under_provisioned' : over ? 'over_provisioned' : 'ok',
          current: { cpu_limit_millicores: a.cpu_limit_millicores, memory_limit_mb: a.memory_limit_mb },
          peak_last_hour: peak,
          recommended: { cpu_limit_millicores: cpuRec, memory_limit_mb: memRec },
        };
      })
    );
    res.json({ window: '1h', headroom: HEADROOM, recommendations });
  } catch (err) {
    bad(res, 502, `Could not reach Prometheus: ${err.message}`);
  }
});

module.exports = router;
