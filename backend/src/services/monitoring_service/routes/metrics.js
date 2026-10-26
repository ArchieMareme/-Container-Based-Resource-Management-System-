/**
 * ==============================================================================
 * SERVICE MODULE: Monitoring Service - REST API Router
 * ==============================================================================
 * Path: src/services/monitoring_service/routes/metrics.js
 * Author: Archie
 * Description:
 *   Provides HTTP REST endpoints to expose live container CPU metrics, memory metrics,
 *   resource limits (CPU & RAM caps), combined utilization views,
 *   and service health status. Queries cAdvisor metrics scraped by Prometheus to supply
 *   automated scaling systems and Kubernetes probes with real-time telemetry.
 *
 * Open API / Swagger Specification Reference:
 *   - OpenAPI Spec: docs/openapi.json
 *   - Service Tag: Resource Monitoring, System Health
 *
 * Base Endpoint URLs Exposed:
 *   - GET  /metrics/cpu
 *   - GET  /metrics/memory
 *   - GET  /metrics/limits
 *   - GET  /metrics/utilization
 *   - GET  /metrics/health
 *
 * ==============================================================================
 */

// Import the Express framework module to create route handlers
const express = require('express');

// Create a new Express router instance to register metric routes
const router = express.Router();

// Import the custom PrometheusClient class to execute PromQL queries
const PrometheusClient = require('../prometheusClient');

// Instantiate the Prometheus client, reading the server URL from environment variables or defaulting to localhost:9090
const prometheusClient = new PrometheusClient(process.env.PROMETHEUS_URL || 'http://localhost:9090');

/**
 * ------------------------------------------------------------------------------
 * ENDPOINT 1: GET /metrics/cpu
 * ------------------------------------------------------------------------------
 * Summary:
 *   Retrieves container CPU performance metrics and baseline usage flags.
 *
 * Description:
 *   Queries live container CPU usage rate from Prometheus, calculates current CPU
 *   utilization percentage against an 80% baseline allocation, and returns warning
 *   flags for automated horizontal scaling decisions.
 *
 * Query Parameters:
 *   @param {string} [pod_name] - (Optional) Target pod/container name filter.
 *
 * Responses:
 *   - 200 OK: JSON payload containing real-time container CPU telemetry array.
 *   - 500 Internal Server Error: Failed execution of PromQL or network issue.
 */
router.get('/metrics/cpu', async (req, res) => {
  const podName = req.query.pod_name || null;

  // Await CPU metrics from Prometheus client with flat error guard
  const rawCpuData = await prometheusClient.getCpuMetrics(podName).catch((err) => {
    console.error('[REST Error] GET /metrics/cpu query failed:', err.message);
    return null;
  });

  if (!rawCpuData) {
    return res.status(500).json({
      success: false,
      error: 'Failed to retrieve live CPU metrics from Prometheus',
    });
  }

  // Map raw data into output schema
  const metrics = rawCpuData.map((item) => {
    const baselineThreshold = 80.0; //to be later made dynam
    const usage = Number(item.cpuUtilizationPercent || item.usage_percentage || 0);

    return {
      pod_name: item.podName || item.pod_name || 'unknown',
      usage_percentage: usage,
      baseline_threshold: baselineThreshold,
      exceeds_baseline: usage >= baselineThreshold,
      timestamp: item.timestamp || new Date().toISOString(),
    };
  });

  return res.status(200).json({
    timestamp: new Date().toISOString(),
    metrics: metrics,
  });
});

/**
 * ------------------------------------------------------------------------------
 * ENDPOINT 2: GET /metrics/memory
 * ------------------------------------------------------------------------------
 * Summary:
 *   Retrieves container memory utilization and Out-Of-Memory (OOM) flags.
 *
 * Description:
 *   Inspects working-set memory bytes, memory hard limits, percentage usage,
 *   and cAdvisor OOM counters so the Resource Management Service can prevent container crashes.
 *
 * Responses:
 *   - 200 OK: JSON payload containing working-set RAM limits and OOM condition flags.
 *   - 500 Internal Server Error: Failed execution of PromQL or network issue.
 */
router.get('/metrics/memory', async (req, res) => {
  // Await memory metrics from Prometheus client with flat error guard
  const rawMemoryData = await prometheusClient.getMemoryMetrics().catch((err) => {
    console.error('[REST Error] GET /metrics/memory query failed:', err.message);
    return null;
  });

  if (!rawMemoryData) {
    return res.status(500).json({
      success: false,
      error: 'Failed to retrieve live memory metrics from Prometheus',
    });
  }

  // Transform raw memory data into output contract
  const monitoredContainers = rawMemoryData.map((item) => ({
    pod_name: item.podName || item.pod_name || 'unknown',
    memory_usage_mib: item.memoryUsageMiB ?? item.memory_usage_mib ?? 0,
    memory_limit_mib: item.memoryLimitMiB ?? item.memory_limit_mib ?? 'Uncapped',
    usage_percentage: item.memoryUsagePercent ?? item.usage_percentage ?? 0,
    oom_condition_flag: Boolean(item.oomAlertFlag || item.oom_condition_flag),
    timestamp: item.timestamp || new Date().toISOString(),
  }));

  return res.status(200).json({
    timestamp: new Date().toISOString(),
    monitored_containers: monitoredContainers,
  });
});

/**
 * ------------------------------------------------------------------------------
 * ENDPOINT 3: GET /metrics/limits
 * ------------------------------------------------------------------------------
 * Summary:
 *   Retrieves configured CPU and RAM resource limits (caps) for each container.
 *
 * Description:
 *   Queries Prometheus for container_spec_cpu_quota, container_spec_cpu_period,
 *   and container_spec_memory_limit_bytes. Computes CPU limits in millicores
 *   (quota / period * 1000) and memory limits in MiB. Containers without an
 *   explicit limit are reported as 'Uncapped'.
 *
 * Query Parameters:
 *   @param {string} [pod_name] - (Optional) Target pod/container name filter.
 *
 * Responses:
 *   - 200 OK: JSON payload containing per-container resource limit information.
 *   - 500 Internal Server Error: Failed execution of PromQL or network issue.
 */
router.get('/metrics/limits', async (req, res) => {
  const podName = req.query.pod_name || null;

  // Await resource limits with flat error guard
  const rawLimits = await prometheusClient.getResourceLimits(podName).catch((err) => {
    console.error('[REST Error] GET /metrics/limits query failed:', err.message);
    return null;
  });

  if (!rawLimits) {
    return res.status(500).json({
      success: false,
      error: 'Failed to retrieve resource limits from Prometheus',
    });
  }

  // Transform limit records
  const limits = rawLimits.map((item) => ({
    pod_name: item.podName || item.pod_name || 'unknown',
    cpu_limit_millicores: item.cpu_limit_millicores ?? null,
    memory_limit_mib: item.memory_limit_mib ?? 'Uncapped',
    timestamp: item.timestamp || new Date().toISOString(),
  }));

  return res.status(200).json({
    timestamp: new Date().toISOString(),
    count: limits.length,
    limits: limits,
  });
});

/**
 * ------------------------------------------------------------------------------
 * ENDPOINT 4: GET /metrics/utilization
 * ------------------------------------------------------------------------------
 * Summary:
 *   Returns a unified view of CPU and RAM usage against configured limits,
 *   including utilization percentages, warning/critical breach flags, and OOM status.
 *
 * Description:
 *   Combines live CPU rate, memory working-set bytes, and spec limits into a single
 *   response per pod. Calculates utilization percentages and flags containers that
 *   exceed configurable warning (default 80%) and critical (default 95%) thresholds.
 *   Designed to feed automated scaling decisions and dashboard alerting.
 *
 * Query Parameters:
 *   @param {number} [warning=80]  - (Optional) Warning threshold percentage.
 *   @param {number} [critical=95] - (Optional) Critical threshold percentage.
 *
 * Responses:
 *   - 200 OK: JSON payload containing per-container utilization breakdown.
 *   - 500 Internal Server Error: Failed execution of PromQL or network issue.
 */

const Docker = require('dockerode');
const docker = new Docker();

/* old version of utilization endpoint that only relied on Prometheus data, now replaced with a more robust Docker + Prometheus merge approach. */
router.get('/metrics/utilization', async (req, res) => {
  const warningThreshold = parseFloat(req.query.warning) || 80;
  const criticalThreshold = parseFloat(req.query.critical) || 95;

  try {
    // 1. Fetch Prometheus metrics (source of truth for telemetry & names)
    const utilizationData = await prometheusClient.getUtilizationWithLimits(
      warningThreshold,
      criticalThreshold
    ).catch(() => []);

    const metricsMap = new Map(utilizationData.map((c) => [c.pod_name, c]));

    // 2. Fetch running containers directly from Docker to inspect restart/OOM state
    const activeContainers = await docker.listContainers({ all: true });
    const dockerMap = new Map();

    await Promise.all(
      activeContainers.map(async (c) => {
        const rawName = (c.Names && c.Names[0]) || c.Id.substring(0, 12);
        const containerName = rawName.replace(/^\//, '');

        let restartCount = 0;
        let oomKilled = false;

        try {
          const containerRef = docker.getContainer(c.Id);
          const containerInfo = await containerRef.inspect();
          restartCount = containerInfo.RestartCount || 0;
          oomKilled = containerInfo.State.OOMKilled || false;
        } catch (inspectErr) {
          // ignore inspect errors for dead/missing refs
        }

        dockerMap.set(containerName, { restart_count: restartCount, oom_killed: oomKilled });
      })
    );

    // 3. Union all unique container names from both Prometheus and Docker
    const allContainerNames = new Set([...metricsMap.keys(), ...dockerMap.keys()]);

    const combinedContainers = Array.from(allContainerNames).map((containerName) => {
      const baseMetrics = metricsMap.get(containerName) || {
        pod_name: containerName,
        cpu_usage_percent: 0.0,
        memory_usage_mib: 0,
        memory_limit_mib: 'Uncapped',
        memory_usage_percent: 0.0,
        status: 'ok',
        exceeds_warning: false,
        exceeds_critical: false,
        timestamp: new Date().toISOString()
      };

      const dockerState = dockerMap.get(containerName) || { restart_count: 0, oom_killed: false };

      return {
        ...baseMetrics,
        ...dockerState
      };
    });

    const summary = {
      total: combinedContainers.length,
      ok: combinedContainers.filter((c) => c.status === 'ok').length,
      warning: combinedContainers.filter((c) => c.status === 'warning').length,
      critical: combinedContainers.filter((c) => c.status === 'critical').length,
    };

    return res.status(200).json({
      timestamp: new Date().toISOString(),
      thresholds: { warning: warningThreshold, critical: criticalThreshold },
      summary: summary,
      containers: combinedContainers,
    });

  } catch (err) {
    console.error('[REST Error] GET /metrics/utilization failed:', err.message);
    return res.status(500).json({ success: false, error: err.message });
  }
});

/**
 * ------------------------------------------------------------------------------
 * ENDPOINT 5: GET /metrics/health
 * ------------------------------------------------------------------------------
 * Summary:
 *   Service Health & Connection Verification.
 *
 * Description:
 *   Verifies the operational status of the Monitoring Service and connectivity
 *   to the upstream Prometheus/cAdvisor stack.
 *
 * Responses:
 *   - 200 OK: Upstream Prometheus/cAdvisor stack is connected and operational.
 *   - 503 Service Unavailable: Prometheus backend is offline or unreachable.
 */
router.get('/metrics/health', async (req, res) => {
  // Execute health probe query against Prometheus instance
  const isConnected = await prometheusClient.checkHealth().catch(() => false);

  if (isConnected) {
    return res.status(200).json({
      status: 'UP',
      cadvisor_connected: true,
      prometheus_connected: true,
      timestamp: new Date().toISOString(),
    });
  }

  return res.status(503).json({
    status: 'DEGRADED',
    cadvisor_connected: false,
    prometheus_connected: false,
    timestamp: new Date().toISOString(),
  });
});

module.exports = router;