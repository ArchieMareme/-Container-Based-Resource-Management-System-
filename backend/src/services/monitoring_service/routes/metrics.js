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
 *   - GET  /health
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
  try {
    // Extract the pod_name query parameter from the incoming HTTP request, falling back to null if omitted
    const podName = req.query.pod_name || null;

    // Await the raw CPU metrics array returned from Prometheus via the client instance
    const rawCpuData = await prometheusClient.getCpuMetrics(podName);

    // Map through each raw Prometheus CPU metric object to format it for the API response
    const metrics = rawCpuData.map((item) => {
      // Define the baseline threshold percentage for CPU utilization warning flags
      const baselineThreshold = 80.0;

      // Return a formatted metric item matching the OpenAPI schema contract
      return {
        // Assign the name of the target pod/container
        pod_name: item.podName,
        // Assign the calculated CPU utilization percentage
        usage_percentage: item.cpuUtilizationPercent,
        // Include the static baseline threshold percentage
        baseline_threshold: baselineThreshold,
        // Set a boolean flag indicating if CPU usage meets or exceeds the 80% baseline
        exceeds_baseline: item.cpuUtilizationPercent >= baselineThreshold,
        // Include the ISO timestamp of the metric reading
        timestamp: item.timestamp,
      };
    });

    // Send a 200 OK response with the current UTC timestamp and mapped CPU metrics array
    return res.status(200).json({
      // Set top-level ISO timestamp for response generation time
      timestamp: new Date().toISOString(),
      // Attach mapped array of container CPU metrics
      metrics: metrics,
    });
  } catch (error) {
    // Log error details to standard error output for debugging purposes
    console.error('[REST Error] GET /metrics/cpu failed:', error.message);

    // Return a 500 Internal Server Error response with error details
    return res.status(500).json({
      // Set failure flag
      success: false,
      // User-friendly error summary message
      error: 'Failed to retrieve live CPU metrics from Prometheus',
      // Attach actual underlying error message string
      details: error.message,
    });
  }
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
  try {
    // Await memory metrics data (usage, limit, OOM flag) retrieved from Prometheus
    const rawMemoryData = await prometheusClient.getMemoryMetrics();

    // Transform raw Prometheus memory data into the expected API contract format
    const monitoredContainers = rawMemoryData.map((item) => ({
      // Assign the target pod/container name
      pod_name: item.podName,
      // Assign working-set memory usage in Mebibytes (MiB)
      memory_usage_mib: item.memoryUsageMiB,
      // Assign configured memory hard limit in MiB or 'Uncapped'
      memory_limit_mib: item.memoryLimitMiB,
      // Assign calculated memory usage percentage against hard limit
      usage_percentage: item.memoryUsagePercent,
      // Set boolean flag indicating if an Out-Of-Memory (OOM) event was detected
      oom_condition_flag: item.oomAlertFlag,
      // Include ISO timestamp of metric reading
      timestamp: item.timestamp,
    }));

    // Send a 200 OK HTTP response with top-level metadata and formatted container metrics
    return res.status(200).json({
      // Include current UTC ISO 8601 timestamp
      timestamp: new Date().toISOString(),
      // Attach mapped array of monitored container memory data
      monitored_containers: monitoredContainers,
    });
  } catch (error) {
    // Log the error message to standard error stream for internal tracking
    console.error('[REST Error] GET /metrics/memory failed:', error.message);

    // Return a 500 Internal Server Error HTTP response
    return res.status(500).json({
      // Set response success status to false
      success: false,
      // Provide generic error explanation for API consumers
      error: 'Failed to retrieve live memory metrics from Prometheus',
      // Supply specific error message from exception
      details: error.message,
    });
  }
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
  try {
    // Extract the optional pod_name query parameter for single-container lookup
    const podName = req.query.pod_name || null;

    // Fetch configured resource limits from Prometheus via the client
    const rawLimits = await prometheusClient.getResourceLimits(podName);

    // Transform raw limit data into the API response contract
    const limits = rawLimits.map((item) => ({
      // Assign the target pod/container name
      pod_name: item.podName,
      // Assigned CPU limit in millicores (null if uncapped)
      cpu_limit_millicores: item.cpu_limit_millicores,
      // Assigned memory limit in MiB or 'Uncapped' string
      memory_limit_mib: item.memory_limit_mib,
      // ISO timestamp of when this data was collected
      timestamp: item.timestamp,
    }));

    // Send a 200 OK response with the limit data
    return res.status(200).json({
      // Top-level timestamp for response generation time
      timestamp: new Date().toISOString(),
      // Total number of containers with limits data
      count: limits.length,
      // Array of per-container resource limits
      limits: limits,
    });
  } catch (error) {
    // Log error details for debugging
    console.error('[REST Error] GET /metrics/limits failed:', error.message);

    // Return a 500 Internal Server Error response
    return res.status(500).json({
      success: false,
      error: 'Failed to retrieve resource limits from Prometheus',
      details: error.message,
    });
  }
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
router.get('/metrics/utilization', async (req, res) => {
  try {
    // Parse optional threshold overrides from query parameters
    const warningThreshold = parseFloat(req.query.warning) || 80;
    const criticalThreshold = parseFloat(req.query.critical) || 95;

    // Fetch the combined utilization view from the Prometheus client
    const utilizationData = await prometheusClient.getUtilizationWithLimits(
      warningThreshold,
      criticalThreshold
    );

    // Classify containers by their severity status for the summary
    const summary = {
      total: utilizationData.length,
      ok: utilizationData.filter((c) => c.status === 'ok').length,
      warning: utilizationData.filter((c) => c.status === 'warning').length,
      critical: utilizationData.filter((c) => c.status === 'critical').length,
    };

    // Send a 200 OK response with the utilization breakdown
    return res.status(200).json({
      // Top-level ISO timestamp for response generation time
      timestamp: new Date().toISOString(),
      // Threshold values used in the evaluation
      thresholds: {
        warning: warningThreshold,
        critical: criticalThreshold,
      },
      // High-level container status summary
      summary: summary,
      // Per-container utilization details
      containers: utilizationData,
    });
  } catch (error) {
    // Log error details for debugging
    console.error('[REST Error] GET /metrics/utilization failed:', error.message);

    // Return a 500 Internal Server Error response
    return res.status(500).json({
      success: false,
      error: 'Failed to retrieve utilization data from Prometheus',
      details: error.message,
    });
  }
});

/**
 * ------------------------------------------------------------------------------
 * ENDPOINT 5: GET /health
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
router.get('/health', async (req, res) => {
  // Execute health probe query against Prometheus instance
  const isConnected = await prometheusClient.checkHealth();

  // If Prometheus responded successfully to health probe
  if (isConnected) {
    // Return HTTP 200 OK declaring system fully operational
    return res.status(200).json({
      // Declare active service status
      status: 'UP',
      // Confirm cAdvisor scrape target pipeline is operational
      cadvisor_connected: true,
      // Confirm direct connection to Prometheus TSDB
      prometheus_connected: true,
      // Stamp current UTC time
      timestamp: new Date().toISOString(),
    });
  }

  // If Prometheus check failed, return HTTP 503 Service Unavailable
  return res.status(503).json({
    // Declare degraded service status
    status: 'DEGRADED',
    // Mark cAdvisor connection as unverified
    cadvisor_connected: false,
    // Mark Prometheus connection as failed
    prometheus_connected: false,
    // Stamp current UTC time
    timestamp: new Date().toISOString(),
  });
});

// Export configured Express router module for mounting in server.js
module.exports = router;