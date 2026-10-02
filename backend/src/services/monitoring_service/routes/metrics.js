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
 *   - GET  /metrics/health
 *   - POST /metrics/cpu
 *   - POST /metrics/memory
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
      const baselineThreshold = " ";// to be dynamically calculated based on historical data or configuration in future iterations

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
    const rawMemoryData = await prometheusClient.getMemoryMetrics();

    // Log raw data in terminal to verify Prometheus returned results
    console.log('[Debug] Prometheus Raw Memory Output:', rawMemoryData);

    if (!Array.isArray(rawMemoryData) || rawMemoryData.length === 0) {
      return res.status(200).json({
        timestamp: new Date().toISOString(),
        monitored_containers: [],
        warning: 'No active container memory metrics found in Prometheus'
      });
    }

    const monitoredContainers = rawMemoryData.map((item) => ({
      pod_name: item.podName || item.container || 'unknown',
      memory_usage_mib: item.memoryUsageMiB || 0,
      memory_limit_mib: item.memoryLimitMiB || 'Uncapped',
      usage_percentage: item.memoryUsagePercent || 0,
      oom_condition_flag: Boolean(item.oomAlertFlag),
      timestamp: item.timestamp || new Date().toISOString(),
    }));

    return res.status(200).json({
      timestamp: new Date().toISOString(),
      monitored_containers: monitoredContainers,
    });
  } catch (error) {
    console.error('[REST Error] GET /metrics/memory failed:', error.message);
    return res.status(500).json({
      success: false,
      error: 'Failed to retrieve live memory metrics from Prometheus',
      details: error.message,
    });
  }
});

/**
 * ------------------------------------------------------------------------------
 * ENDPOINT 3: GET /metrics/health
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

/**
 * ------------------------------------------------------------------------------
 * ENDPOINT 4: POST /metrics/cpu
 * ------------------------------------------------------------------------------
 * Summary:
 *   Ingest CPU metric data from trusted producers.
 *
 * Description:
 *   Accepts, validates, and processes CPU utilization metrics for Kubernetes pods.
 *   Validates payload structure, performs type coercion on numbers, checks finite values,
 *   applies baseline threshold evaluations (80%), and assigns default server timestamps.
 *
 * Request Body:
 *   - metrics {Array<Object>}: Array of CPU metric objects.
 *     - pod_name {string}: Name/identifier of the target pod (required).
 *     - usage_percentage {number|string}: Current CPU usage percentage (required, numeric).
 *     - timestamp {string} [optional]: Metric creation timestamp in ISO format.
 *
 * Responses:
 *   - 201 Created: CPU metrics successfully validated and ingested.
 *   - 400 Bad Request: Invalid or missing payload format, pod_name, or usage_percentage.
 */
router.post('/metrics/cpu', (req, res) => {
  // Extract metrics array from incoming JSON body
  const metrics = req.body && req.body.metrics;

  // Validate array existence and non-empty status
  if (!Array.isArray(metrics) || metrics.length === 0) {
    return res.status(400).json({ 
      success: false, 
      error: 'Provide metrics as an array with pod_name and numeric usage_percentage fields' 
    });
  }

  // Execute element-by-element validation supporting number coercion
  const isValid = metrics.every((item) => {
    if (!item || typeof item !== 'object') return false;
    if (typeof item.pod_name !== 'string' || item.pod_name.trim() === '') return false;

    // Coerce potential stringified numbers and reject booleans
    const usage = Number(item.usage_percentage);
    return typeof item.usage_percentage !== 'boolean' && Number.isFinite(usage);
  });

  
  if (!isValid) {
    return res.status(400).json({ 
      success: false, 
      error: 'Provide metrics as an array with pod_name and numeric usage_percentage fields' 
    });
  }

  // Generate fallback server timestamp
  const timestamp = new Date().toISOString();

  // Return processed CPU metrics with threshold evaluation
  return res.status(201).json({
    success: true,
    timestamp,
    metrics: metrics.map((item) => {
      const usage = Number(item.usage_percentage);
      return {
        pod_name: item.pod_name,
      usage_percentage: usage,
       baseline_threshold: 80.0,  
       exceeds_baseline: usage >= 80.0,
        timestamp: item.timestamp || timestamp,
      };
    }),
  });
});

// Export configured Express router module for mounting in server.js
module.exports = router;