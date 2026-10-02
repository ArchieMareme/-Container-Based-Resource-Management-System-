/**
 * ==============================================================================
 * SERVICE MODULE: Monitoring Service - REST API Router
 * ==============================================================================
 * Path: src/services/monitoring_service/routes/metrics.js
 * Author: Archie
 * Description:
 *   Provides HTTP REST endpoints to expose live container CPU metrics, memory metrics,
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
 * ENDPOINT 3: GET /health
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