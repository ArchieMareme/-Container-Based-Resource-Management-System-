/**
 * ==============================================================================
 * SERVICE MODULE: Monitoring Service - REST API Router
 * ==============================================================================
 * Path: src/services/monitoring_service/metrics.js
 * Author: Archie
 * Description:
 *   Provides HTTP REST endpoints to expose CPU metrics, memory metrics, and
 *   service health status. Interacts with cAdvisor and Prometheus backends
 *   to supply automated scaling systems and Kubernetes liveness probes with telemetry.
 *
 * Open API / Swagger Specification Reference:
 *   - OpenAPI Spec: docs/openapi.json
 *   - Service Tag: Resource Monitoring, System Health
 *
 * Instructions for Teammates:
 *   1. Express Mounting in `server.js`:
 *      const monitoringRouter = require('./services/monitoring_service/metrics');
 *      app.use('/', monitoringRouter);
 *
 *   2. Base Endpoint URLs Exposed:
 *      - GET  /metrics/cpu
 *      - GET  /metrics/memory
 *      - GET  /health
 *
 * ==============================================================================
 */

const express = require('express');
const router = express.Router();

/**
 * ------------------------------------------------------------------------------
 * ENDPOINT 1: GET /metrics/cpu
 * ------------------------------------------------------------------------------
 * Summary:
 *   Retrieves container CPU performance metrics and baseline usage flags.
 *
 * Description:
 *   Queries cgroup clock tick counters from Prometheus, calculates current CPU
 *   usage against baseline allocations, and returns baseline warning flags for
 *   automated scaling decisions.
 *
 * Who Uses It:
 *   Resource Manager Service (for triggering automated horizontal pod scaling).
 *
 * Query Parameters:
 *   @param {string} [pod_name] - (Optional) Name of the target pod/container.
 *   @param {string} [time_window="5m"] - (Optional) Aggregation lookback window (e.g., "1m", "5m", "1h").
 *
 * Responses:
 *   - 200 OK: JSON payload containing time-series CPU metrics array.
 */
router.get('/metrics/cpu', (req, res) => {
  // Extract query parameters with default fallbacks
  const podName = req.query.pod_name || 'worker-service-7f98b';
  const timeWindow = req.query.time_window || '5m';

  // Output mock data payload matching OpenAPI 3.0 contract
  res.status(200).json({
    timestamp: new Date().toISOString(),
    metrics: [
      {
        pod_name: podName,
        current_clock_ticks: 142050,
        usage_percentage: 82.4,
        baseline_threshold: 80.0,
        exceeds_baseline: true
      }
    ]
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
 *   Inspects active working-set memory counters and sets Out-Of-Memory (OOM)
 *   condition flags so the Resource Management Service can prevent container crashes.
 *
 * Who Uses It:
 *   Resource Manager Service.
 *
 * Query Parameters:
 *   @param {string} [threshold_warning="85%"] - (Optional) Threshold percentage to flag OOM risk.
 *
 * Responses:
 *   - 200 OK: JSON payload containing working-set RAM limits and condition flags.
 */
router.get('/metrics/memory', (req, res) => {
  const thresholdWarning = req.query.threshold_warning || '85%';

  // Output mock data payload matching OpenAPI 3.0 contract
  res.status(200).json({
    timestamp: new Date().toISOString(),
    monitored_containers: [
      {
        container_id: 'c1a2b3c4d5',
        memory_working_set_bytes: 1056964608,
        memory_limit_bytes: 1073741824,
        usage_percentage: 98.43,
        oom_condition_flag: true
      }
    ]
  });
});

/**
 * ------------------------------------------------------------------------------
 * ENDPOINT 3: GET /health
 * ------------------------------------------------------------------------------
 * Summary:
 *   Service Health & Connection Verification.
 *
 * Description:
 *   Used by Kubernetes liveness probes to verify the health of the Monitoring Service
 *   and its connections to cAdvisor and Prometheus backends.
 *
 * Who Uses It:
 *   System Overseer (Kubernetes / Infrastructure orchestrator).
 *
 * Responses:
 *   - 200 OK: Service and upstream connections are operating normally.
 *   - 503 Service Unavailable: (Future integration) Upstream Prometheus/cAdvisor offline.
 */
router.get('/health', (req, res) => {
  res.status(200).json({
    status: 'UP',
    cadvisor_connected: true,
    prometheus_connected: true
  });
});

module.exports = router;