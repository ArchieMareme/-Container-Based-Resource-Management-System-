/**
 * prometheusClient.js
 * Monitoring Service - Prometheus API Client Module
 *
 * Primary Telemetry Sources:
 * --------------------------
 * 1. Prometheus — time-series TSDB that scrapes live container CPU usage, memory working set,
 *    and OOM events via cAdvisor HTTP pull.
 * 2. Docker Engine — queried directly via dockerode for authoritative container resource limits
 *    (CPU and RAM caps), eliminating reliance on cAdvisor spec metrics in Prometheus.
 * 
 * Role of this Client Module:
 * ----------------------------
 * This module acts as the data abstraction layer for the Monitoring Service (Archie). It executes PromQL 
 * queries against the Prometheus REST API (`/api/v1/query`) for live usage data, queries the Docker Engine
 * directly for resource limits, and normalizes all telemetry for downstream microservices.
 *
 * API Consumers & Serviced Endpoints:
 * -----------------------------------
 * 1. GET /metrics/cpu (Monitoring Service - Archie)
 *    - Uses `getCpuMetrics(podName)` to fetch live CPU utilization percentages.
 * 2. GET /metrics/memory (Monitoring Service - Archie)
 *    - Uses `getMemoryMetrics()` to fetch memory usage, spec limits, and OOM event flags.
 * 3. WS /ws/metrics/stream (Monitoring Service - Archie)
 *    - Periodically calls `getCpuMetrics()` & `getMemoryMetrics()` to push live WebSocket telemetry frames.
 * 4. POST /evaluations (Resource Management Service - Zilwa)
 *    - Ingests memory/CPU breach flags computed from `getMemoryMetrics()` and `getCpuMetrics()` to evaluate dynamic auto-scaling rules.
 */

// Import Axios HTTP client library to execute HTTP requests against Prometheus REST endpoints
const axios = require('axios');

// Import Dockerode to query the Docker Engine API directly for container resource limits
const Docker = require('dockerode');

// Define the PrometheusClient class to handle all telemetric interactions
class PrometheusClient {
  /**
   * Constructs the Prometheus client instance.
   * @param {string} [prometheusUrl] - Base URL for Prometheus API (defaults to process.env.PROMETHEUS_URL or http://localhost:9090)
   */
  constructor(prometheusUrl = process.env.PROMETHEUS_URL || 'http://localhost:9090') {
    // Instantiate an HTTP client instance configured specifically for the Prometheus API base path
    this.client = axios.create({
      // Set the base URL pointing directly to version 1 of Prometheus API
      baseURL: `${prometheusUrl}/api/v1`,
      // Set a strict 5-second timeout to prevent blocking when Prometheus is slow or unreachable
      timeout: 5000,
      // Define standard request headers to accept JSON responses and identify the client
      headers: {
        'Accept': 'application/json',
        'User-Agent': 'Monitoring-Service-PrometheusClient/1.0',
      },
    });
    
    // Instantiate a Docker client to query container resource limits directly from the Docker Engine
    this.docker = new Docker();
  }

  /**
   * Executes an instant PromQL expression against the Prometheus `/query` endpoint.
   * 
   * @param {string} query - Valid PromQL expression string
   * @returns {Promise} Array of raw Prometheus result metric objects
   * @throws {Error} Throws when Prometheus returns a non-success status or network failure occurs
   */
  async queryInstant(query) {
    try {
      // Send an HTTP GET request to Prometheus /query with the PromQL string passed as a URL parameter
      const response = await this.client.get('/query', { params: { query } });
      
      // Verify that response payload exists and Prometheus explicitly returned a 'success' status
      if (response.data && response.data.status === 'success') {
        // Return the raw metric result array from the Prometheus data payload
        return response.data.data.result;
      }
      
      // Throw error if Prometheus responded with an internal query parsing failure or non-success status
      throw new Error(`Prometheus returned non-success status: ${response.data?.error || 'Unknown error'}`);
    } catch (error) {
      // Log the error message along with the failing PromQL query string for debugging purposes
      console.error(`[PrometheusClient] Failed execution for query [${query}]:`, error.message);
      // Re-throw error to be handled by higher-level route controllers
      throw error;
    }
  }

  /**
   * Calculates CPU utilization percentages per pod/container over a 1-minute window.
   * 
   * Serves:
   * - `GET /metrics/cpu`
   * - `WS /ws/metrics/stream`
   * - `POST /evaluations` (Resource Management Service threshold check)
   * 
   * PromQL Query:
   * `sum(rate(container_cpu_usage_seconds_total{container!=""}[1m])) by (pod) * 100`
   *
   * @param {string} [podName] - Optional filter for a specific pod name
   * @returns {Promise>}
   */
  async getCpuMetrics(podName = null) {
    // Define PromQL query to sum per-pod CPU rate over 1-min window across all non-system containers
    let promQl = 'sum(rate(container_cpu_usage_seconds_total{container!=""}[1m])) by (pod) * 100';
    
    // If a specific pod name filter was supplied, restrict the PromQL selector to that pod
    if (podName) {
      promQl = `sum(rate(container_cpu_usage_seconds_total{pod="${podName}", container!=""}[1m])) * 100`;
    }

    // Execute the constructed instant query against Prometheus
    const results = await this.queryInstant(promQl);

    // Map raw Prometheus result array into clean, normalized JSON objects
    return results.map((res) => {
      // Extract the float metric value string from index 1 of the value tuple [timestamp, value]
      const rawValue = parseFloat(res.value[1]);
      
      // Return normalized payload structure for CPU metrics
      return {
        // Extract pod name from result metric label, fall back to filter argument or 'unknown'
        podName: res.metric.pod || podName || 'unknown',
        // Sanitize NaN values to 0.0 and round valid percentages to 2 decimal places
        cpuUtilizationPercent: isNaN(rawValue) ? 0.0 : parseFloat(rawValue.toFixed(2)),
        // Convert Prometheus Unix timestamp (seconds) into ISO 8601 UTC date string
        timestamp: new Date(res.value[0] * 1000).toISOString(),
      };
    });
  }

  /**
   * Fetches container memory utilization (working set bytes), memory limit specifications, 
   * percentage utilization, and Out-Of-Memory (OOM) breach flags.
   * 
   * Serves:
   * - `GET /metrics/memory`
   * - `WS /ws/metrics/stream`
   * - `POST /evaluations` (Resource Management Service threshold evaluation)
   *
   * @returns {Promise>}
   */
  async getMemoryMetrics() {
    // PromQL statement to calculate total active working set memory in bytes grouped by pod
    const memoryUsageQuery = 'sum(container_memory_working_set_bytes{container!=""}) by (pod)';
    
    // PromQL statement to query configured memory limit in bytes grouped by pod
    const memoryLimitQuery = 'sum(container_spec_memory_limit_bytes{container!=""}) by (pod)';
    
    // PromQL statement to fetch cumulative OOM event counts grouped by pod
    const oomQuery = 'sum(container_oom_events_total) by (pod)';

    // Execute all three PromQL queries concurrently in parallel with fault tolerance for missing metrics
    const [usageRes, limitRes, oomRes] = await Promise.all([
      // Execute required memory usage query
      this.queryInstant(memoryUsageQuery),
      // Execute optional memory limit query; catch errors and return empty array on failure
      this.queryInstant(memoryLimitQuery).catch(() => []),
      // Execute optional OOM events query; catch errors and return empty array on failure
      this.queryInstant(oomQuery).catch(() => []),
    ]);

    // Create a HashMap to quickly lookup memory limit values by pod name
    const limitsMap = new Map();
    // Populate limitsMap from limit query response
    limitRes.forEach((item) => {
      // Validate that metric metadata exists and contains a valid pod name label
      if (item.metric && item.metric.pod) {
        // Store parsed memory limit bytes float indexed by pod name
        limitsMap.set(item.metric.pod, parseFloat(item.value[1]));
      }
    });

    // Create a HashMap to quickly lookup OOM flag status by pod name
    const oomMap = new Map();
    // Populate oomMap from OOM query response
    oomRes.forEach((item) => {
      // Validate that metric metadata exists and contains a valid pod name label
      if (item.metric && item.metric.pod) {
        // Set Boolean flag to true if OOM event count is greater than zero
        oomMap.set(item.metric.pod, parseInt(item.value[1], 10) > 0);
      }
    });

    // Transform raw usage metrics into finalized JSON array with converted units
    return usageRes.map((item) => {
      // Extract pod name from metric metadata or assign fallback 'unknown'
      const pod = item.metric.pod || 'unknown';
      // Parse raw memory usage bytes string to float
      const usageBytes = parseFloat(item.value[1]);
      // Retrieve configured limit bytes for this pod from HashMap or default to 0
      const limitBytes = limitsMap.get(pod) || 0;

      // Convert memory usage from Bytes to Mebibytes (MiB) and round to 2 decimal places
      const usageMiB = parseFloat((usageBytes / (1024 * 1024)).toFixed(2));
      // Convert memory limit from Bytes to Mebibytes (MiB) if greater than 0, otherwise set 0
      const limitMiB = limitBytes > 0 ? parseFloat((limitBytes / (1024 * 1024)).toFixed(2)) : 0;

      // Calculate percentage of memory limit used if limit is defined, otherwise return null
      const calcPercent = limitMiB > 0 ? parseFloat(((usageMiB / limitMiB) * 100).toFixed(2)) : null;

      // Return fully parsed and normalized memory object
      return {
        // Pod identifier name
        podName: pod,
        // Active working set memory in MiB
        memoryUsageMiB: usageMiB,
        // Hard memory limit in MiB or string label 'Uncapped' if no limit set
        memoryLimitMiB: limitMiB > 0 ? limitMiB : 'Uncapped',
        // Utilization percentage against configured hard limit
        memoryUsagePercent: calcPercent,
        // Boolean flag indicating if an OOM event occurred for this pod
        oomAlertFlag: oomMap.get(pod) || false,
        // ISO 8601 formatted UTC timestamp from Prometheus reading
        timestamp: new Date(item.value[0] * 1000).toISOString(),
      };
    });
  }

  /**
   * Retrieves configured CPU and memory resource limits per container directly
   * from the Docker Engine via `docker inspect`.
   *
   * Serves:
   * - `GET /metrics/limits`
   *
   * Source of Truth:
   * - `HostConfig.NanoCPUs`  — CPU limit in nanocores  → divided by 1e6 for millicores
   * - `HostConfig.CpuQuota` / `HostConfig.CpuPeriod` — fallback CPU limit calculation
   * - `HostConfig.Memory`   — RAM limit in bytes      → divided by 1024² for MiB
   *
   * @param {string} [podName] - Optional container name filter
   * @returns {Promise<Array<{podName: string, cpu_limit_millicores: number|null, memory_limit_mib: number|string, timestamp: string}>>}
   */
  async getResourceLimits(podName = null) {
    // List all running containers from Docker Engine
    const containers = await this.docker.listContainers({ all: false });

    // Inspect each container in parallel to retrieve HostConfig resource limits
    const inspections = await Promise.all(
      containers.map((c) => this.docker.getContainer(c.Id).inspect())
    );

    // Build the normalized limits array from Docker inspect data
    return inspections
      .map((info) => {
        // Extract the container name (Docker prefixes names with '/')
        const containerName = (info.Name || '').replace(/^\//, '') || info.Id.substring(0, 12);

        // If a specific container name filter was provided, skip non-matching containers
        if (podName && containerName !== podName) {
          return null;
        }

        const hostConfig = info.HostConfig || {};

        // --- CPU Limit ---
        // Priority 1: NanoCPUs (set when using --cpus flag, e.g. 1.5 CPUs = 1.5e9 NanoCPUs)
        // Priority 2: CpuQuota / CpuPeriod (set when using --cpu-quota/--cpu-period flags)
        let cpuLimitMillicores = null;
        if (hostConfig.NanoCpus && hostConfig.NanoCpus > 0) {
          // Convert nanocores to millicores: NanoCPUs / 1e6
          cpuLimitMillicores = parseFloat((hostConfig.NanoCpus / 1e6).toFixed(2));
        } else if (hostConfig.CpuQuota && hostConfig.CpuPeriod && hostConfig.CpuQuota > 0 && hostConfig.CpuPeriod > 0) {
          // Fallback: millicores = (quota / period) * 1000
          cpuLimitMillicores = parseFloat(((hostConfig.CpuQuota / hostConfig.CpuPeriod) * 1000).toFixed(2));
        }

        // --- Memory Limit ---
        // HostConfig.Memory is the hard memory limit in bytes; 0 means unlimited
        const memBytes = hostConfig.Memory || 0;
        const memLimitMiB = memBytes > 0
          ? parseFloat((memBytes / (1024 * 1024)).toFixed(2))
          : 0;

        return {
          podName: containerName,
          cpu_limit_millicores: cpuLimitMillicores,
          memory_limit_mib: memLimitMiB > 0 ? memLimitMiB : 'Uncapped',
          timestamp: new Date().toISOString(),
        };
      })
      // Remove null entries from the filtered results
      .filter(Boolean);
  }

  /**
   * Combines live CPU and memory usage with configured resource limits to produce
   * a unified utilization view with breach/warning flags per pod.
   *
   * Serves:
   * - `GET /metrics/utilization`
   *
   * @param {number} [warningThreshold=80]   - Utilization % to trigger a warning flag
   * @param {number} [criticalThreshold=95]  - Utilization % to trigger a critical flag
   * @returns {Promise<Array>} Array of per-pod utilization objects
   */
  async getUtilizationWithLimits(warningThreshold = 80, criticalThreshold = 95) {
    // Fetch live usage and limits concurrently
    const [cpuMetrics, memMetrics, limits] = await Promise.all([
      this.getCpuMetrics(),
      this.getMemoryMetrics(),
      this.getResourceLimits(),
    ]);

    // Index data by pod name for efficient merging
    const cpuMap = new Map(cpuMetrics.map((m) => [m.podName, m]));
    const memMap = new Map(memMetrics.map((m) => [m.podName, m]));
    const limMap = new Map(limits.map((l) => [l.podName, l]));

    // Merge all unique pod names
    const allPods = new Set([...cpuMap.keys(), ...memMap.keys(), ...limMap.keys()]);

    return Array.from(allPods).map((pod) => {
      const cpu = cpuMap.get(pod) || {};
      const mem = memMap.get(pod) || {};
      const lim = limMap.get(pod) || {};

      // CPU utilization against the configured limit
      const cpuUsagePercent = cpu.cpuUtilizationPercent ?? null;
      const cpuLimitMc = lim.cpu_limit_millicores ?? null;

      // Memory utilization against the configured limit
      const memUsageMiB = mem.memoryUsageMiB ?? null;
      const memLimitMiB = (typeof lim.memory_limit_mib === 'number') ? lim.memory_limit_mib : null;
      const memUsagePercent = (memUsageMiB !== null && memLimitMiB !== null && memLimitMiB > 0)
        ? parseFloat(((memUsageMiB / memLimitMiB) * 100).toFixed(2))
        : null;

      // Determine severity based on the worst utilization
      const worstPct = Math.max(cpuUsagePercent ?? 0, memUsagePercent ?? 0);
      let status = 'ok';
      if (worstPct >= criticalThreshold) status = 'critical';
      else if (worstPct >= warningThreshold) status = 'warning';

      return {
        pod_name: pod,
        cpu: {
          usage_percentage: cpuUsagePercent,
          limit_millicores: cpuLimitMc,
          exceeds_warning: cpuUsagePercent !== null && cpuUsagePercent >= warningThreshold,
          exceeds_critical: cpuUsagePercent !== null && cpuUsagePercent >= criticalThreshold,
        },
        memory: {
          usage_mib: memUsageMiB,
          limit_mib: lim.memory_limit_mib ?? 'Uncapped',
          usage_percentage: memUsagePercent,
          oom_flag: mem.oomAlertFlag ?? false,
          exceeds_warning: memUsagePercent !== null && memUsagePercent >= warningThreshold,
          exceeds_critical: memUsagePercent !== null && memUsagePercent >= criticalThreshold,
        },
        status,
        timestamp: cpu.timestamp || mem.timestamp || new Date().toISOString(),
      };
    });
  }

  /**
   * Health probe to verify connectivity to the Prometheus TSDB host.
   * 
   * Serves:
   * - `GET /health` (Monitoring Service health endpoint)
   * 
   * @returns {Promise} True if Prometheus responds to the 'up' query, false otherwise
   */
  async checkHealth() {
    try {
      // Run simple instant query checking 'up' state of scrape targets
      const results = await this.queryInstant('up');
      // Return true if Prometheus responded with a valid non-empty result array
      return Array.isArray(results) && results.length > 0;
    } catch {
      // Return false if network connection to Prometheus server failed
      return false;
    }
  }
}

// Export PrometheusClient class for importing across Monitoring Service modules
module.exports = PrometheusClient;