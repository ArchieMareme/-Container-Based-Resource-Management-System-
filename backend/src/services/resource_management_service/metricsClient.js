// Thin clients for cAdvisor (live usage) and Prometheus (history for right-sizing).
// Requires Node 18+ (global fetch). URLs are read lazily so dotenv can load first.

const TIMEOUT_MS = 5000;

async function getJson(url) {
  const res = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!res.ok) throw new Error(`Upstream responded ${res.status} for ${url}`);
  return res.json();
}

// Latest CPU (millicores) and memory (MB) per Docker container from cAdvisor.
async function getContainerUsage() {
  const base = process.env.CADVISOR_URL || 'http://localhost:8080';
  const data = await getJson(`${base}/api/v1.3/docker/`);

  return Object.values(data).map((c) => {
    const name = (c.aliases && c.aliases[0]) || c.name;
    const stats = c.stats || [];
    const last = stats[stats.length - 1];
    const prev = stats[stats.length - 2];

    let cpu = null;
    if (last && prev) {
      const deltaCpuNs = last.cpu.usage.total - prev.cpu.usage.total;
      const deltaTimeNs = (new Date(last.timestamp) - new Date(prev.timestamp)) * 1e6;
      if (deltaTimeNs > 0) cpu = Math.round((deltaCpuNs / deltaTimeNs) * 1000);
    }

    const memory = last ? Math.round((last.memory.usage / 1048576) * 10) / 10 : null;
    return { name, cpu_millicores: cpu, memory_mb: memory };
  });
}

async function promInstant(query) {
  const base = process.env.PROMETHEUS_URL || 'http://localhost:9090';
  const url = new URL('/api/v1/query', base);
  url.searchParams.set('query', query);
  const data = await getJson(url.toString());
  const result = data?.data?.result || [];
  if (!result.length) return null;
  const value = parseFloat(result[0].value[1]);
  return Number.isFinite(value) ? value : null;
}

// Peak CPU (millicores) and memory (MB) for one container over the last hour.
// `name` must already be validated against the safe-name pattern.
async function getPeakUsage(name) {
  const cpuQuery = `max_over_time(rate(container_cpu_usage_seconds_total{name="${name}"}[1m])[1h:1m])`;
  const memQuery = `max_over_time(container_memory_usage_bytes{name="${name}"}[1h])`;
  const [cpuCores, memBytes] = await Promise.all([promInstant(cpuQuery), promInstant(memQuery)]);
  return {
    peak_cpu_millicores: cpuCores === null ? null : Math.round(cpuCores * 1000),
    peak_memory_mb: memBytes === null ? null : Math.round((memBytes / 1048576) * 10) / 10,
  };
}

module.exports = { getContainerUsage, getPeakUsage };
