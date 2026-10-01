/**
 * ==============================================================================
 * SERVICE MODULE: Orchestration Service - REST API Router
 * ==============================================================================
 * Path: src/services/orchestration_service/routes/containers.js
 * Author: Zilwa
 * Description:
 *   Provides HTTP REST endpoints to provision, manage, and destroy containers.
 *   Uses Docker Engine API for container orchestration.
 * ==============================================================================
 */

const express = require('express');
const router = express.Router();
const crypto = require('crypto');
const Docker = require('dockerode');

// Initialize Docker Client (Defaults to Unix socket or Windows named pipe)
const docker = new Docker();

// Helper to format responses consistently
const sendSuccess = (res, status, data) => res.status(status).json(data);
const sendError = (res, status, message) => res.status(status).json({ error: message });

/**
 * GET /containers/health
 * Service and infrastructure health check
 */
router.get('/containers/health', async (req, res) => {
  try {
    // Check if the Docker daemon is accessible
    await docker.ping();

    sendSuccess(res, 200, {
      message: 'Health check passed',
      status: 'UP',
      service: 'orchestration_service',
      store: 'docker_engine',
      timestamp: new Date().toISOString()
    });
  } catch (error) {
    // Return a 503 Service Unavailable status when the health check fails
    res.status(503).json({
      message: 'Health check failed',
      status: 'DOWN',
      service: 'orchestration_service',
      error: 'Docker engine is unreachable: ' + error.message,
      timestamp: new Date().toISOString()
    });
  }
});

/**
 * POST /containers
 * Provision and start a new container instance
 */
router.post('/containers/container', async (req, res) => {
  const { name, image, cpu_limit, memory_limit_bytes, environment } = req.body;

  if (!name || !image) {
    return sendError(res, 400, 'Missing required fields: name, image');
  }

  try {
    // Convert environment object to array of "KEY=VALUE" strings
    const Env = environment 
      ? Object.entries(environment).map(([k, v]) => `${k}=${v}`) 
      : [];

    const HostConfig = {};
    if (memory_limit_bytes) {
      HostConfig.Memory = memory_limit_bytes;
    }
    if (cpu_limit) {
      // Docker expects NanoCPUs (1 CPU = 10^9 NanoCPUs)
      HostConfig.NanoCPUs = Math.floor(cpu_limit * 1e9);
    }

    // Pull the image first if it doesn't exist locally
    // Note: if it's already pulled, docker.pull still tries to update. 
    // We'll skip manual pulling for speed, so images must be pulled locally or standard docker behavior applies.

    const container = await docker.createContainer({
      Image: image,
      name: name,
      Env,
      HostConfig
    });

    await container.start();
    const containerInfo = await container.inspect();

    sendSuccess(res, 201, {
      message: 'Container provisioned and started successfully',
      container: {
        container_id: containerInfo.Id,
        name: name,
        image: image,
        status: containerInfo.State.Status,
        created_at: containerInfo.Created
      }
    });
  } catch (error) {
    sendError(res, 500, 'Failed to provision container: ' + error.message);
  }
});

/**
 * DELETE /containers/:containerId
 * Stop and destroy a container, releasing resources
 */
router.delete('/containers/:containerId', async (req, res) => {
  const { containerId } = req.params;

  try {
    const container = docker.getContainer(containerId);
    
    // Check if it exists before trying to stop
    const info = await container.inspect();
    
    // Stop the container if it's running
    if (info.State.Running) {
      await container.stop();
    }
    
    // Remove the container
    await container.remove();

    sendSuccess(res, 200, {
      message: 'Container stopped and removed successfully',
      container_id: containerId
    });
  } catch (error) {
    if (error.statusCode === 404) {
      return sendError(res, 404, `Container not found: ${containerId}`);
    }
    sendError(res, 500, 'Failed to destroy container: ' + error.message);
  }
});

/**
 * POST /containers/:containerId/restart
 * Trigger an immediate container restart
 */
router.post('/containers/:containerId/restart', async (req, res) => {
  const { containerId } = req.params;

  try {
    const container = docker.getContainer(containerId);
    
    // Will throw 404 if not found
    await container.inspect();

    await container.restart();
    
    // Get updated info
    const updatedInfo = await container.inspect();

    sendSuccess(res, 200, {
      message: 'Container restarted successfully',
      container_id: containerId,
      status: updatedInfo.State.Status,
      restarted_at: updatedInfo.State.StartedAt
    });
  } catch (error) {
    if (error.statusCode === 404) {
      return sendError(res, 404, `Container not found: ${containerId}`);
    }
    sendError(res, 500, 'Failed to restart container: ' + error.message);
  }
});

/**
 * PATCH /containers/:containerId/resources
 * Apply runtime CPU/memory adjustments
 */
router.patch('/containers/:containerId/resources', async (req, res) => {
  const { containerId } = req.params;
  const { cpu_limit, memory_limit_bytes } = req.body;

  try {
    const container = docker.getContainer(containerId);
    await container.inspect(); // ensure it exists

    const updateConfig = {};
    if (memory_limit_bytes !== undefined) {
      updateConfig.Memory = memory_limit_bytes;
    }
    if (cpu_limit !== undefined) {
      updateConfig.NanoCPUs = Math.floor(cpu_limit * 1e9);
    }

    if (Object.keys(updateConfig).length > 0) {
      await container.update(updateConfig);
    }

    sendSuccess(res, 200, {
      message: 'Container resources updated successfully',
      container_id: containerId,
      updated_at: new Date().toISOString()
    });
  } catch (error) {
    if (error.statusCode === 404) {
      return sendError(res, 404, `Container not found: ${containerId}`);
    }
    sendError(res, 500, 'Failed to update resources: ' + error.message);
  }
});

module.exports = router;
