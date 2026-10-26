/**
 * ==============================================================================
 * SERVICE MODULE: Monitoring Service - Prometheus Client
 * ==============================================================================
 * Path: src/services/monitoring_service/prometheusClient.js
 * Author: Archie
 * Description:
 *   HTTP client for querying Prometheus PromQL APIs and cAdvisor metrics.
 *   Provides structured data fetching for CPU utilization, memory metrics,
 *   container resource limits, combined utilization views, and health checks.
 * ==============================================================================
 */

const axios = require('axios');

class PrometheusClient {
  /**
   * Initializes the Prometheus API client.
   * @param {string} baseUrl - Base HTTP URL for the Prometheus instance.
   */
  constructor(baseUrl = 'http://localhost:9090') {
    this.baseUrl = baseUrl.replace(/\/$/, '');
    this.client = axios.create({
      baseURL: this.baseUrl,
      timeout: 5000, // 5-second HTTP timeout
    });
  }

  /**
   * Executes a raw PromQL query against Prometheus `/api/v1/query`.
   * @param {string} query - PromQL query string.
   * @returns {Promise} Array of result metric objects or empty array on error.
   */
  async queryPromQL(query) {
    try {
      const response = await this.client.get('/api/v1/query', { params: { query } });
      if (response.data && response.data.status === 'success') {
        return response.data.data.result || [];
      }
      return [];
    } catch (error) {
      console.error(`[PrometheusClient Error] PromQL query failed ("${query}"):`, error.message);
      return [];
    }
  }

  /**
   * ------------------------------------------------------------------------------
   * 1. GET CPU METRICS
   * ------------------------------------------------------------------------------
   * Calculates CPU usage percentage per container over a 1-minute window.
   * PromQL: sum(rate(container_cpu_usage_seconds_total{name!=""}[1m])) by (name) * 100
   * 
   * @param {string|null} podName - Optional filter for container/pod name.
   * @returns {Promise} Formatted CPU metrics.
   */

async getCpuMetrics(podName = null) {
    // Fallback query selector to handle cAdvisor label variations (name vs container_label_name)
    let query = 'sum(rate(container_cpu_usage_seconds_total{image!=""}[1m])) by (name, container_label_name, id) * 100';
    if (podName) {
      query = `sum(rate(container_cpu_usage_seconds_total{image!="",name=~".*${podName}.*"}[1m])) by (name, container_label_name, id) * 100`;
    }

    const results = await this.queryPromQL(query);
    const timestamp = new Date().toISOString();

    return results.map((res) => {
      const containerName = res.metric.name || res.metric.container_label_name || res.metric.id?.split('/').pop() || 'unknown';
      const usagePercent = parseFloat(res.value[1]) || 0.0;

      return {
        podName: containerName,
        pod_name: containerName,
        cpuUtilizationPercent: Math.round(usagePercent * 100) / 100,
        usage_percentage: Math.round(usagePercent * 100) / 100,
        timestamp,
      };
    });
  }



  /*
  async getCpuMetrics(podName = null) {
    let query = 'sum(rate(container_cpu_usage_seconds_total{name!=""}[1m])) by (name) * 100';
    if (podName) {
      query = `sum(rate(container_cpu_usage_seconds_total{name=~".*${podName}.*"}[1m])) by (name) * 100`;
    }

    const results = await this.queryPromQL(query);
    const timestamp = new Date().toISOString();

    return results.map((res) => {
      const containerName = res.metric.name || res.metric.pod || 'unknown';
      const usagePercent = parseFloat(res.value[1]) || 0.0;

      return {
        podName: containerName,
        pod_name: containerName,
        cpuUtilizationPercent: Math.round(usagePercent * 100) / 100,
        usage_percentage: Math.round(usagePercent * 100) / 100,
        timestamp,
      };
    });
  }

  /**
   * ------------------------------------------------------------------------------
   * 2. GET MEMORY METRICS
   * ------------------------------------------------------------------------------
   * Retrieves working-set memory bytes, total hard limits, and percentage usage.
   * 
   * @returns {Promise} Formatted memory metrics with OOM alert flags.
   */


  async getMemoryMetrics() {
    const usageQuery = 'container_memory_working_set_bytes{image!=""}';
    const limitQuery = 'container_spec_memory_limit_bytes{image!=""}';
    const oomQuery = 'changes(container_oom_events_total{image!=""}[5m]) > 0';

    const [usageRes, limitRes, oomRes] = await Promise.all([
      this.queryPromQL(usageQuery),
      this.queryPromQL(limitQuery),
      this.queryPromQL(oomQuery),
    ]);

    const timestamp = new Date().toISOString();
    const limitMap = new Map();
    const oomSet = new Set();

    limitRes.forEach((item) => {
      const name = item.metric.name || item.metric.container_label_name || item.metric.id?.split('/').pop();
      const limitBytes = parseFloat(item.value[1]) || 0;
      if (name && limitBytes < 1e15) {
        limitMap.set(name, limitBytes);
      }
    });

    oomRes.forEach((item) => {
      const name = item.metric.name || item.metric.container_label_name;
      if (name) oomSet.add(name);
    });

    const fallbackHostMemoryBytes = 8 * 1024 * 1024 * 1024; 

    return usageRes.map((item) => {
      const name = item.metric.name || item.metric.container_label_name || item.metric.id?.split('/').pop() || 'unknown';
      const usageBytes = parseFloat(item.value[1]) || 0;
      const limitBytes = limitMap.get(name) || 0;

      const usageMiB = Math.round((usageBytes / (1024 * 1024)) * 100) / 100;
      let limitMiB;
      let usagePercent;

      if (limitBytes > 0) {
        limitMiB = Math.round((limitBytes / (1024 * 1024)) * 100) / 100;
        usagePercent = Math.round((usageMiB / limitMiB) * 10000) / 100;
      } else {
        limitMiB = 'Uncapped';
        usagePercent = Math.round((usageBytes / fallbackHostMemoryBytes) * 10000) / 100;
      }

      return {
        podName: name,
        pod_name: name,
        memoryUsageMiB: usageMiB,
        memory_usage_mib: usageMiB,
        memoryLimitMiB: limitMiB,
        memory_limit_mib: limitMiB,
        memoryUsagePercent: Math.min(usagePercent, 100),
        usage_percentage: Math.min(usagePercent, 100),
        oomAlertFlag: oomSet.has(name),
        oom_condition_flag: oomSet.has(name),
        timestamp,
      };
    });
  }
  /*Old
async getMemoryMetrics() {
    const usageQuery = 'container_memory_working_set_bytes{name!=""}';
    const limitQuery = 'container_spec_memory_limit_bytes{name!=""}';
    const oomQuery = 'changes(container_oom_events_total{name!=""}[5m]) > 0';

    const [usageRes, limitRes, oomRes] = await Promise.all([
      this.queryPromQL(usageQuery),
      this.queryPromQL(limitQuery),
      this.queryPromQL(oomQuery),
    ]);

    const timestamp = new Date().toISOString();
    const limitMap = new Map();
    const oomSet = new Set();

    limitRes.forEach((item) => {
      const name = item.metric.name;
      const limitBytes = parseFloat(item.value[1]) || 0;
      // Filter out absurdly high cgroup v2 / uncapped default values (> 1000 TiB)
      if (name && limitBytes < 1e15) {
        limitMap.set(name, limitBytes);
      }
    });

    oomRes.forEach((item) => {
      if (item.metric.name) oomSet.add(item.metric.name);
    });

    // Estimate host total memory fallback (e.g., 8GiB standard or machine total)
    const fallbackHostMemoryBytes = 8 * 1024 * 1024 * 1024; 

    return usageRes.map((item) => {
      const name = item.metric.name || 'unknown';
      const usageBytes = parseFloat(item.value[1]) || 0;
      const limitBytes = limitMap.get(name) || 0;

      const usageMiB = Math.round((usageBytes / (1024 * 1024)) * 100) / 100;
      
      let limitMiB;
      let usagePercent;

      if (limitBytes > 0) {
        limitMiB = Math.round((limitBytes / (1024 * 1024)) * 100) / 100;
        usagePercent = Math.round((usageMiB / limitMiB) * 10000) / 100;
      } else {
        limitMiB = 'Uncapped';
        // Fallback calculation against an 8GB baseline so the graph renders active percentages for uncapped containers
        usagePercent = Math.round((usageBytes / fallbackHostMemoryBytes) * 10000) / 100;
      }

      return {
        podName: name,
        pod_name: name,
        memoryUsageMiB: usageMiB,
        memory_usage_mib: usageMiB,
        memoryLimitMiB: limitMiB,
        memory_limit_mib: limitMiB,
        memoryUsagePercent: Math.min(usagePercent, 100), // Cap at 100% max for UI graphing
        usage_percentage: Math.min(usagePercent, 100),
        oomAlertFlag: oomSet.has(name),
        oom_condition_flag: oomSet.has(name),
        timestamp,
      };
    });
  }

  /**
   * ------------------------------------------------------------------------------
   * 3. GET RESOURCE LIMITS
   * ------------------------------------------------------------------------------
   * Retrieves CPU millicore caps and RAM hard limits.
   * 
   * @param {string|null} podName - Optional filter for container/pod name.
   * @returns {Promise} Resource limit specifications.
   */
  async getResourceLimits(podName = null) {
    const quotaQuery = 'container_spec_cpu_quota{name!=""}';
    const periodQuery = 'container_spec_cpu_period{name!=""}';
    const memLimitQuery = 'container_spec_memory_limit_bytes{name!=""}';

    const [quotaRes, periodRes, memLimitRes] = await Promise.all([
      this.queryPromQL(quotaQuery),
      this.queryPromQL(periodQuery),
      this.queryPromQL(memLimitQuery),
    ]);

    const timestamp = new Date().toISOString();
    const periodMap = new Map();
    const memMap = new Map();

    periodRes.forEach((i) => i.metric.name && periodMap.set(i.metric.name, parseFloat(i.value[1])));
    memLimitRes.forEach((i) => i.metric.name && memMap.set(i.metric.name, parseFloat(i.value[1])));

    let results = quotaRes;
    if (podName) {
      results = results.filter((i) => i.metric.name && i.metric.name.includes(podName));
    }

    return results.map((item) => {
      const name = item.metric.name || 'unknown';
      const quota = parseFloat(item.value[1]) || 0;
      const period = periodMap.get(name) || 100000;
      const memBytes = memMap.get(name) || 0;

      const cpuMillicores = quota > 0 ? Math.round((quota / period) * 1000) : null;
      const memMiB = memBytes > 0 ? Math.round((memBytes / (1024 * 1024)) * 100) / 100 : 'Uncapped';

      return {
        podName: name,
        pod_name: name,
        cpu_limit_millicores: cpuMillicores,
        memory_limit_mib: memMiB,
        timestamp,
      };
    });
  }

  /**
   * ------------------------------------------------------------------------------
   * 4. GET COMBINED UTILIZATION WITH LIMITS
   * ------------------------------------------------------------------------------
   * Merges live CPU rate, RAM usage, and limits into unified severity statuses.
   * 
   * @param {number} warningThreshold - Warning utilization threshold percentage.
   * @param {number} criticalThreshold - Critical utilization threshold percentage.
   * @returns {Promise} Combined container health and usage status list.
   */
  async getUtilizationWithLimits(warningThreshold = 80, criticalThreshold = 95) {
    const [cpuData, memoryData] = await Promise.all([
      this.getCpuMetrics(),
      this.getMemoryMetrics(),
    ]);

    const memMap = new Map();
    memoryData.forEach((m) => memMap.set(m.podName, m));

    return cpuData.map((cpu) => {
      const mem = memMap.get(cpu.podName) || {};
      const cpuUsage = cpu.cpuUtilizationPercent || 0;
      const memUsage = mem.memoryUsagePercent || 0;

      const maxUsage = Math.max(cpuUsage, memUsage);
      let status = 'ok';
      if (maxUsage >= criticalThreshold) {
        status = 'critical';
      } else if (maxUsage >= warningThreshold) {
        status = 'warning';
      }

      return {
        pod_name: cpu.podName,
        cpu_usage_percent: cpuUsage,
        memory_usage_mib: mem.memoryUsageMiB || 0,
        memory_limit_mib: mem.memoryLimitMiB || 'Uncapped',
        memory_usage_percent: memUsage,
        status: status,
        exceeds_warning: maxUsage >= warningThreshold,
        exceeds_critical: maxUsage >= criticalThreshold,
        timestamp: cpu.timestamp,
      };
    });
  }

  /**
   * ------------------------------------------------------------------------------
   * 5. CHECK HEALTH
   * ------------------------------------------------------------------------------
   * Verifies upstream connectivity to Prometheus `//-/healthy` or `/api/v1/query`.
   * 
   * @returns {Promise} True if Prometheus is reachable and healthy.
   */
  async checkHealth() {
    try {
      const res = await this.client.get('/-/healthy');
      return res.status === 200;
    } catch {
      // Fallback query probe if /-/healthy route is blocked or unexposed
      try {
        const res = await this.client.get('/api/v1/query', { params: { query: 'up' } });
        return res.status === 200;
      } catch {
        return false;
      }
    }
  }
}

module.exports = PrometheusClient;