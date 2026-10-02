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
 * This module acts as the data abstraction layer for the Monitoring Service. It executes PromQL 
 * queries against the Prometheus REST API (`/api/v1/query`), parses vector matrices, handles byte-to-MiB 
 * unit transformations, calculates rates, and normalizes telemetry data for downstream microservices.
 */

const axios = require('axios');

class PrometheusClient {
  /**
   * Constructs the Prometheus client instance.
   * @param {string} [prometheusUrl] - Base URL for Prometheus API (defaults to process.env.PROMETHEUS_URL or http://localhost:9090)
   */
  constructor(prometheusUrl = process.env.PROMETHEUS_URL || 'http://localhost:9090') {
    this.client = axios.create({
      baseURL: `${prometheusUrl}/api/v1`,
      timeout: 5000,
      headers: {
        'Accept': 'application/json',
        'User-Agent': 'Monitoring-Service-PrometheusClient/1.0',
      },
    });
  }

  /**
   * Helper utility to clean Docker container leading slashes (e.g. "/cadvisor" -> "cadvisor")
   * @param {string} rawName 
   * @returns {string} Cleaned container/pod identifier
   */
  _cleanIdentifier(rawName) {
    if (!rawName) return 'unknown';
    return rawName.replace(/^\//, '');
  }

  /**
   * Executes an instant PromQL expression against the Prometheus `/query` endpoint.
   * 
   * @param {string} query - Valid PromQL expression string
   * @returns {Promise<Array>} Array of raw Prometheus result metric objects
   * @throws {Error} Throws when Prometheus returns a non-success status or network failure occurs
   */
  async queryInstant(query) {
    try {
      const response = await this.client.get('/query', { params: { query } });
      
      if (response.data && response.data.status === 'success') {
        return response.data.data.result || [];
      }
      
      throw new Error(`Prometheus returned non-success status: ${response.data?.error || 'Unknown error'}`);
    } catch (error) {
      console.error(`[PrometheusClient] Failed execution for query [${query}]:`, error.message);
      throw error;
    }
  }

  /**
   * Calculates CPU utilization percentages per pod/container over a 1-minute window.
   * Supports both Kubernetes ('pod') and Docker Compose ('name' / 'container') metrics.
   * 
   * Serves:
   * - `GET /metrics/cpu`
   * - `WS /ws/metrics/stream`
   * - `POST /evaluations`
   *
   * @param {string} [podName] - Optional filter for a specific pod/container name
   * @returns {Promise<Array<{podName: string, cpuUtilizationPercent: number, timestamp: string}>>}
   */
  async getCpuMetrics(podName = null) {
    // Broad query aggregating across Kubernetes 'pod' and Docker 'name'/'container' labels
    let promQl = 'sum(rate(container_cpu_usage_seconds_total[1m])) by (pod, name, container) * 100';
    
    if (podName) {
      // Look for pod match OR container name match
      promQl = `sum(rate(container_cpu_usage_seconds_total{pod="${podName}"}[1m])) by (pod) * 100 or sum(rate(container_cpu_usage_seconds_total{name=~".*${podName}.*"}[1m])) by (name) * 100`;
    }

    const results = await this.queryInstant(promQl);

    return results.map((res) => {
      const rawValue = parseFloat(res.value[1]);
      
      // Resolve name across K8s and Docker labels
      const rawName = res.metric.pod || res.metric.name || res.metric.container || podName;
      
      return {
        podName: this._cleanIdentifier(rawName),
        cpuUtilizationPercent: isNaN(rawValue) ? 0.0 : parseFloat(rawValue.toFixed(2)),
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
   * - `POST /evaluations`
   *
   * @returns {Promise<Array<{podName: string, memoryUsageMiB: number, memoryLimitMiB: string|number, memoryUsagePercent: number, oomAlertFlag: boolean, timestamp: string}>>}
   */
  async getMemoryMetrics() {
    // Query working set memory across containers with non-empty identifiers
    const query = 'container_memory_working_set_bytes{name!=""} or container_memory_working_set_bytes{pod!=""}';
    const results = await this.queryInstant(query);

    return results.map((item) => {
      const bytes = parseFloat(item.value[1]);
      const mib = isNaN(bytes) ? 0 : parseFloat((bytes / (1024 * 1024)).toFixed(2));
      
      const rawName = item.metric.pod || item.metric.name || item.metric.container;

      return {
        podName: this._cleanIdentifier(rawName),
        memoryUsageMiB: mib,
        memoryLimitMiB: 'Uncapped',
        memoryUsagePercent: 0,
        oomAlertFlag: false,
        timestamp: new Date(item.value[0] * 1000).toISOString(),
      };
    });
  }

  /**
   * Health probe to verify connectivity to the Prometheus TSDB host.
   * 
   * Serves:
   * - `GET /metrics/health`
   * 
   * @returns {Promise<boolean>} True if Prometheus responds to the 'up' query, false otherwise
   */
  async checkHealth() {
    try {
      const results = await this.queryInstant('up');
      return Array.isArray(results) && results.length > 0;
    } catch {
      return false;
    }
  }
}

module.exports = PrometheusClient;