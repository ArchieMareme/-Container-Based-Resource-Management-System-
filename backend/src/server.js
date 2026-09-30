/**
 * ==============================================================================
 * APPLICATION ENTRYPOINT: Backend System Server
 * ==============================================================================
 * Path: src/server.js
 * Description:
 *   Main server entrypoint that initializes Express middleware, mounts service
 *   routes across team domain folders, binds HTTP servers, and attaches
 *   WebSocket engines.
 *
 * ==============================================================================
 */

const http = require('http');
const express = require('express');

// Fix 1: Require the 'dotenv' npm package, not a relative path './dotenv'
require('dotenv').config();

// ------------------------------------------------------------------------------
// 1. Service Route & Module Imports
// ------------------------------------------------------------------------------
const monitoringRoutes = require('./services/monitoring_service/routes/metrics');
const { setupWebSocket } = require('./services/monitoring_service/websocket/stream');
// ------------------------------------------------------------------------------
// 2. Application Setup
// ------------------------------------------------------------------------------
const app = express();
const port = process.env.PORT || 3000;

// Body parsing middleware
app.use(express.json());

// Request logger for debugging incoming REST calls
// Fix 2: Standard template string syntax for logger variables
app.use((req, res, next) => {
  console.log(`[REST] (${req.method}) ${req.url}`);
  next();
});

// ------------------------------------------------------------------------------
// 3. Service Router Mounts
// ------------------------------------------------------------------------------
// Mount Monitoring Service REST API endpoints
app.use('/', monitoringRoutes);

// TODO (Teammates): Mount Orchestration and Resource Management routes here as they are developed
// app.use('/orchestration', orchestrationRoutes);
// app.use('/resource-management', resourceManagementRoutes);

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
  console.log(`📡 REST API Health Check: http://localhost:${port}/health`);
  console.log(`📊 REST CPU Metrics:     http://localhost:${port}/metrics/cpu`);
  console.log(`🧠 REST Memory Metrics:  http://localhost:${port}/metrics/memory`);
  console.log(`⚡ WebSocket Stream:     ws://localhost:${port}/ws/metrics/stream`);
  console.log('===================================================');
});