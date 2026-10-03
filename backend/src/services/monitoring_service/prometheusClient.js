/**
 * prometheusClient.js
 * Monitoring Service - Prometheus API Client Module
 *
 * Primary Telemetry Source:
 * -------------------------
 * Prometheus is a time-series TSDB monitoring engine that periodically scrapes real-time container
 * metrics (CPU usage, memory working set, cAdvisor memory limits, and OOM events) via HTTP pull mechanisms.
 * 
 * Role of this Client Module:
 * ----------------------------
 * This module acts as the data abstraction layer for the Monitoring Service (Archie). It executes PromQL 
 * queries against the Prometheus REST API (`/api/v1/query`), parses vector matrices, handles byte-to-MiB 
 * unit transformations, calculates rates, and normalizes telemetry data for downstream microservices.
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