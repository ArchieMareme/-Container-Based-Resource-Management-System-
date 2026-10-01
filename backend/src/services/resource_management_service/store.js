// In-memory store for resource allocations and the global quota.
// Swap this module for a database-backed version later without touching the routes.

const NAME_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/;

const allocations = new Map();

let quota = {
  max_total_cpu_millicores: 4000,
  max_total_memory_mb: 8192,
};

function validateName(name) {
  return typeof name === 'string' && name.length <= 128 && NAME_PATTERN.test(name);
}

function isPositiveInt(value) {
  return Number.isInteger(value) && value > 0;
}

function totals(excludeName = null) {
  let cpu = 0;
  let mem = 0;
  for (const [name, a] of allocations) {
    if (name === excludeName) continue;
    cpu += a.cpu_limit_millicores;
    mem += a.memory_limit_mb;
  }
  return { cpu_millicores: cpu, memory_mb: mem };
}

// Returns an error string if the proposed allocation would break the quota, else null.
function checkQuota(cpu, mem, excludeName = null) {
  const used = totals(excludeName);
  if (used.cpu_millicores + cpu > quota.max_total_cpu_millicores) {
    return `CPU quota exceeded: ${used.cpu_millicores + cpu} > ${quota.max_total_cpu_millicores} millicores`;
  }
  if (used.memory_mb + mem > quota.max_total_memory_mb) {
    return `Memory quota exceeded: ${used.memory_mb + mem} > ${quota.max_total_memory_mb} MB`;
  }
  return null;
}

module.exports = {
  allocations,
  validateName,
  isPositiveInt,
  totals,
  checkQuota,
  getQuota: () => ({ ...quota }),
  setQuota: (q) => {
    quota = { ...quota, ...q };
    return { ...quota };
  },
};
