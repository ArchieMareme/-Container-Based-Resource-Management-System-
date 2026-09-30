/**
 * ==============================================================================
 * APPLICATION ENTRYPOINT: Backend System Server
 * ==============================================================================
 * Path: src/server.js
 * Description:
 *   Main server entrypoint that initializes Express middleware, mounts service
 *   routes across team domain folders, binds HTTP servers, and attaches
 *   WebSocket engines for Prometheus/cAdvisor telemetry streaming.
 *
 * ==============================================================================
 */

const http = require('http');
const express = require('express');

// Load environment variables from .env file
require('dotenv').config();

// Import Prometheus Client Module
const PrometheusClient = require('./services/monitoring_service/prometheusClient');

// ------------------------------------------------------------------------------
// 1. Service Route & Module Imports
// ------------------------------------------------------------------------------
const monitoringRoutes = require('./services/monitoring_service/routes/metrics');
const { setupWebSocket } = require('./services/monitoring_service/websocket/stream');
const orchestrationRoutes = require('./services/orchestration_service/routes/containers');

// ------------------------------------------------------------------------------
// 2. Application & Telemetry Client Setup
// ------------------------------------------------------------------------------
const app = express();
const port = process.env.PORT || 3000;

// Initialize Prometheus Client pointing to local Prometheus server (scraping cAdvisor on port 8080)
const prometheusUrl = process.env.PROMETHEUS_URL || 'http://localhost:9090';
const prometheusClient = new PrometheusClient(prometheusUrl);

//initialise cAdvisor URL for health checks
const cadvisorUrl = process.env.CADVISOR_URL || 'http://localhost:8080';


// Body parsing middleware
app.use(express.json());

// Request logger for debugging incoming REST calls
app.use((req, res, next) => {
  console.log(`[REST] (${req.method}) ${req.url}`);
  next();
});

// ------------------------------------------------------------------------------
// 3. Infrastructure & Telemetry Health Endpoint
// ------------------------------------------------------------------------------
/**
 * GET /health
 * Evaluates connectivity to Prometheus TSDB and cAdvisor target pipeline
 */
app.get('/health', async (req, res) => {
  try {
    const isPrometheusUp = await prometheusClient.checkHealth();
    if (isPrometheusUp) {
      return res.status(200).json({
        status: 'UP',
        timestamp: new Date().toISOString(),
        services: {
          server: 'HEALTHY',
          prometheus: 'CONNECTED',
          cadvisor: 'SCRAPING'
        }
      });
    }

    return res.status(503).json({
      status: 'DEGRADED',
      timestamp: new Date().toISOString(),
      services: {
        server: 'HEALTHY',
        prometheus: 'UNREACHABLE',
        cadvisor: 'UNREACHABLE'
      }
    });
  } catch (error) {
    return res.status(500).json({
      status: 'DOWN',
      error: error.message
    });
  }
});

// ------------------------------------------------------------------------------
// 4. Service Router Mounts
// ------------------------------------------------------------------------------

// ==============================================================================
//  MONITORING SERVICE ROUTES (ARCHIE)!!!!!!!!!!!!!
// ==============================================================================
// Mount Monitoring Service REST API endpoints (/metrics/cpu, /metrics/memory, etc.)
app.use('/', monitoringRoutes);

// ==============================================================================
// ORCHESTRATION SERVICE ROUTES (ZILWA)!!!!!!!!!!!!
// ==============================================================================
app.use('/', orchestrationRoutes);

// ==============================================================================
// RESOURCE MANAGEMENT SERVICE ROUTES (CHUCKS)!!!!!!!!!!
// ==============================================================================









// ------------------------------------------------------------------------------
// 5. Server Initialization & Engine Bindings
// ------------------------------------------------------------------------------
const server = http.createServer(app);


// Attach the Monitoring Service WebSocket streaming engine
setupWebSocket(server);

// Start listening for incoming network traffic
server.listen(port, () => {
  console.log('===================================================');
  console.log(`🚀 System Server running on port ${port}`);
  console.log(`📡 Prometheus Target URL: ${prometheusUrl}`);
  console.log(`📡 cAdvisor Target URL: ${cadvisorUrl}`);
  console.log(`📡 REST API Health Check: http://localhost:${port}/health`);
  console.log(`📊 REST CPU Metrics:     http://localhost:${port}/metrics/cpu`);
  console.log(`🧠 REST Memory Metrics:  http://localhost:${port}/metrics/memory`);
  console.log(`⚡ WebSocket Stream:      ws://localhost:${port}/ws/metrics/stream`);
  console.log('===================================================');
});