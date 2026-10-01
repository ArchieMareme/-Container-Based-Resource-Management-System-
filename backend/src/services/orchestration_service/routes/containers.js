/**
 * ==============================================================================
 * SERVICE MODULE: Orchestration Service - REST API Router
 * ==============================================================================
 * Path: src/services/orchestration_service/routes/containers.js
 * Author: Zilwa
 * Description:
 *   Provides HTTP REST endpoints to provision, manage, and destroy containers.
 *   Uses a mock in-memory store for demonstration purposes.
 * ==============================================================================
 * 
 */


const express = require('express');
const router = express.Router();
const crypto = require('crypto');

// In-memory store for containers
const containers = new Map();

// Helper to format responses consistently
const sendSuccess = (res, status, data) => res.status(status).json(data);
const sendError = (res, status, message) => res.status(status).json({ error: message });

/**
 * GET /health
 * Service and infrastructure health check
 */
router.get('/containers/health', (req, res) => {
  try {
    // In a real scenario, you'd check dependencies here (e.g., DB connection, Docker daemon status)
    if (!containers) {
      throw new Error('In-memory store is unreachable');
    }

    sendSuccess(res, 200, {
      message: 'Health check passed',
      status: 'UP',
      service: 'orchestration_service',
      store: 'in_memory_mock',
      timestamp: new Date().toISOString()
    });
  } catch (error) {
    // Return a 503 Service Unavailable status when the health check fails
    res.status(503).json({
      message: 'Health check failed',
      status: 'DOWN',
      service: 'orchestration_service',
      error: error.message,
      timestamp: new Date().toISOString()
    });
  }
});

/**
 * POST /containers
 * Provision and start a new container instance
 */
router.post('/containers', (req, res) => {
  const { name, image, cpu_limit, memory_limit_bytes, environment } = req.body;
  
  if (!name || !image) {
    return sendError(res, 400, 'Missing required fields: name, image');
  }

  // Generate a random 10-character hex container ID
  const containerId = crypto.randomBytes(5).toString('hex');
  const newContainer = {
    container_id: containerId,
    name,
    image,
    status: 'RUNNING',
    cpu_limit: cpu_limit || 1.0,
    memory_limit_bytes: memory_limit_bytes || 536870912, // 512 MB default
    environment: environment || {},
    created_at: new Date().toISOString()
  };

  containers.set(containerId, newContainer);

  sendSuccess(res, 201, {
    message: 'Container provisioned and started successfully',
    container: newContainer
  });
});

/**
 * DELETE /containers/:containerId
 * Stop and destroy a container, releasing resources
 */
router.delete('/containers/:containerId', (req, res) => {
  const { containerId } = req.params;

  if (!containers.has(containerId)) {
    return sendError(res, 404, `Container not found: ${containerId}`);
  }

  const container = containers.get(containerId);
  containers.delete(containerId);

  sendSuccess(res, 200, {
    message: 'Container stopped and removed successfully',
    container_id: containerId,
    resources_released: {
      cpu_freed: container.cpu_limit,
      memory_freed_bytes: container.memory_limit_bytes
    }
  });
});

/**
 * POST /containers/:containerId/restart
 * Trigger an immediate container restart
 */
router.post('/containers/:containerId/restart', (req, res) => {
  const { containerId } = req.params;

  if (!containers.has(containerId)) {
    return sendError(res, 404, `Container not found: ${containerId}`);
  }

  const container = containers.get(containerId);
  container.status = 'RUNNING'; // Simulated restart
  container.restarted_at = new Date().toISOString();
  
  containers.set(containerId, container);

  sendSuccess(res, 200, {
    message: 'Container restarted successfully',
    container_id: containerId,
    status: container.status,
    restarted_at: container.restarted_at
  });
});

/**
 * PATCH /containers/:containerId/resources
 * Apply runtime CPU/memory adjustments
 */
router.patch('/containers/:containerId/resources', (req, res) => {
  const { containerId } = req.params;
  const { cpu_limit, memory_limit_bytes } = req.body;

  if (!containers.has(containerId)) {
    return sendError(res, 404, `Container not found: ${containerId}`);
  }

  const container = containers.get(containerId);
  const previousResources = {
    cpu_limit: container.cpu_limit,
    memory_limit_bytes: container.memory_limit_bytes
  };

  if (cpu_limit !== undefined) container.cpu_limit = cpu_limit;
  if (memory_limit_bytes !== undefined) container.memory_limit_bytes = memory_limit_bytes;
  container.updated_at = new Date().toISOString();

  containers.set(containerId, container);

  sendSuccess(res, 200, {
    message: 'Container resources updated successfully',
    container_id: containerId,
    previous_resources: previousResources,
    updated_resources: {
      cpu_limit: container.cpu_limit,
      memory_limit_bytes: container.memory_limit_bytes
    },
    updated_at: container.updated_at
  });
});


module.exports = router;
