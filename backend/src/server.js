/**
 * ==============================================================================
 * APPLICATION ENTRYPOINT: Backend System Server
 * ==============================================================================
 * Path: src/server.js
 * Description:
 *   Main server entrypoint that initializes Express middleware, mounts service
 *   routes across team domain folders, binds HTTP servers, attaches the
 *   WebSocket engine for Prometheus/cAdvisor telemetry streaming, and starts
 *   the Resource Management control loop.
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
const resourceRoutes = require('./resourceManagement/resourceRoutes');
const resourceManager = require('./resourceManagement/resources');

// ------------------------------------------------------------------------------
// 2. Application & Telemetry Client Setup
// ------------------------------------------------------------------------------
const app = express();
const port = process.env.PORT || 3000;

// Initialize Prometheus Client pointing to local Prometheus server (scraping cAdvisor on port 8080)
const prometheusUrl = process.env.PROMETHEUS_URL || 'http://localhost:9090';
const prometheusClient = new PrometheusClient(prometheusUrl);

// Initialise cAdvisor URL for health checks
const cadvisorUrl = process.env.CADVISOR_URL || 'http://localhost:8080';

// Body parsing middleware
app.use(express.json());

// Request logger for debugging incoming REST calls
app.use((req, res, next) => {
  console.log(`[REST] ${req.method} ${req.url}`);
  next();
});

// ------------------------------------------------------------------------------
// 3. Service Router Mounts
// ------------------------------------------------------------------------------

// ==============================================================================
//  MONITORING SERVICE ROUTES (ARCHIE)
// ==============================================================================
// Mounted at root because metrics.js already declares full paths:
// /metrics/cpu, /metrics/memory, /metrics/limits, /metrics/utilization, /metrics/health
app.use('/', monitoringRoutes);

// ==============================================================================
// ORCHESTRATION SERVICE ROUTES (ZILWA)
// ==============================================================================
// (add orchestration routes here)

// ==============================================================================
// RESOURCE MANAGEMENT SERVICE ROUTES (CHUCKS)
// ==============================================================================
// /resource/policies (GET, PUT) and /resource/status (GET)
app.use('/', resourceRoutes);

// ------------------------------------------------------------------------------
// 4. Server Initialization & Engine Bindings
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
  console.log(`📡 REST API Health Check: http://localhost:${port}/metrics/health`);
  console.log(`📊 REST CPU Metrics:     http://localhost:${port}/metrics/cpu`);
  console.log(`🧠 REST Memory Metrics:  http://localhost:${port}/metrics/memory`);
  console.log(`⚙️  Resource Policies:    http://localhost:${port}/resource/policies`);
  console.log(`📋 Resource Status:      http://localhost:${port}/resource/status`);
  console.log(`⚡ WebSocket Stream:      ws://localhost:${port}/ws/metrics/stream`);
  console.log('===================================================');

  // Start the Resource Management control loop once the server can answer its own fetch calls
  resourceManager.start();
});