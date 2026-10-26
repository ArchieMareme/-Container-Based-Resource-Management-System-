/**
 * ==============================================================================
 * SERVICE MODULE: Orchestration Service - REST API Router
 * ==============================================================================
 * Path: src/Orchestration/containers.js
 * Author: Zilwa
 * Description:
 *   Provides HTTP REST endpoints to provision, manage, and destroy containers.
 *   Uses Docker Engine API for container orchestration. Also receives enforcement
 *   decisions from the Resource Management Service and executes them via the
 *   Decision Executor module.
 *
 * Base Endpoint URLs Exposed:
 *   - GET    /containers/health              - Docker daemon health check
 *   - GET    /containers                     - List all containers
 *   - POST   /containers/container           - Provision a new container
 *   - DELETE /containers/:containerId        - Stop and destroy a container
 *   - POST   /containers/:containerId/restart - Restart a container
 *   - PATCH  /containers/:containerId/resources - Update CPU/memory limits
 *   - POST   /containers/decisions           - Receive RM enforcement decisions
 *   - GET    /containers/decisions/audit      - View decision execution audit log
 * ==============================================================================
 */

const express = require('express');
const router = express.Router();
const Docker = require('dockerode');
const { execute, isFrozen, getAuditLog } = require('./decisionExecutor');

// Initialize Docker Client (Defaults to Unix socket or Windows named pipe)
//const docker = new Docker();
const docker = new Docker({ socketPath: '/var/run/docker.sock' });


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
      frozen: isFrozen(),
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
 * GET /containers
 * List all containers (running and stopped) on the Docker host
 */
router.get('/containers', async (req, res) => {
  try {
    const containers = await docker.listContainers({ all: true });

    const result = containers.map((c) => ({
      container_id: c.Id,
      name: c.Names[0]?.replace(/^\//, ''),
      image: c.Image,
      status: c.Status,
      state: c.State,
      created: new Date(c.Created * 1000).toISOString()
    }));

    sendSuccess(res, 200, {
      count: result.length,
      frozen: isFrozen(),
      containers: result,
      timestamp: new Date().toISOString()
    });
  } catch (error) {
    sendError(res, 500, 'Failed to list containers: ' + error.message);
  }
});

/**
 * POST /containers/container
 * Provision and start a new container instance.
 * Blocked when system is in FREEZE state (host memory critical).
 */
/**
 * POST /containers/container
 * Provision and start a new container instance.
 * Checks local cache first; pulls only if missing.
 */
router.post('/containers/container', async (req, res) => {
  if (isFrozen()) {
    return sendError(res, 503, 'System frozen: host memory is critical, new container creation is blocked');
  }

  const { name, image, cpu_limit, memory_limit_bytes, environment } = req.body;

  if (!name || !image) {
    return sendError(res, 400, 'Missing required fields: name, image');
  }

  try {
    // 1. Check if the image already exists in the local Docker cache
    const localImages = await docker.listImages();
    const targetTag = image.includes(':') ? image : `${image}:latest`;
    const imageExists = localImages.some(img => 
      img.RepoTags && img.RepoTags.some(tag => tag === targetTag || tag === image)
    );

    // 2. Pull only if it's missing locally
    if (!imageExists) {
      console.log(`[Orchestration] Image "${image}" not found locally. Pulling from registry...`);
      await new Promise((resolve, reject) => {
        docker.pull(image, (err, stream) => {
          if (err) return reject(err);
          docker.modem.followProgress(stream, (pullErr, output) => {
            if (pullErr) return reject(pullErr);
            resolve(output);
          });
        });
      });
    } else {
      console.log(`[Orchestration] Image "${image}" found locally. Skipping pull.`);
    }

    // 3. Prepare Environment & HostConfig
    const Env = environment 
      ? Object.entries(environment).map(([k, v]) => `${k}=${v}`) 
      : [];

    const HostConfig = {};
    if (memory_limit_bytes) {
      HostConfig.Memory = memory_limit_bytes;
    }
    if (cpu_limit) {
      HostConfig.NanoCPUs = Math.floor(cpu_limit * 1e9);
    }

    // 4. Create and start container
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
    console.error('[Orchestration Error]', error.message);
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
 * PATCH /containers/:containerId/resources/cpu
 * Apply runtime CPU adjustments
 */
router.patch('/containers/:containerId/resources/cpu', async (req, res) => {
  const { containerId } = req.params;
  const { cpu_limit } = req.body;

  if (cpu_limit === undefined) {
    return sendError(res, 400, 'cpu_limit is required in the request body');
  }

  try {
    const container = docker.getContainer(containerId);
    await container.inspect(); // ensure it exists

    await container.update({
      NanoCPUs: Math.floor(cpu_limit * 1e9)
    });

    sendSuccess(res, 200, {
      message: 'Container CPU limit updated successfully',
      container_id: containerId,
      updated_at: new Date().toISOString()
    });
  } catch (error) {
    if (error.statusCode === 404) {
      return sendError(res, 404, `Container not found: ${containerId}`);
    }
    sendError(res, 500, 'Failed to update CPU limit: ' + error.message);
  }
});

/**
 * PATCH /containers/:containerId/resources/memory
 * Apply runtime memory adjustments
 */
router.patch('/containers/:containerId/resources/memory', async (req, res) => {
  const { containerId } = req.params;
  const { memory_limit_bytes } = req.body;

  if (memory_limit_bytes === undefined) {
    return sendError(res, 400, 'memory_limit_bytes is required in the request body');
  }

  try {
    const container = docker.getContainer(containerId);
    await container.inspect(); // ensure it exists

    await container.update({
      Memory: memory_limit_bytes
    });

    sendSuccess(res, 200, {
      message: 'Container memory limit updated successfully',
      container_id: containerId,
      updated_at: new Date().toISOString()
    });
  } catch (error) {
    if (error.statusCode === 404) {
      return sendError(res, 404, `Container not found: ${containerId}`);
    }
    sendError(res, 500, 'Failed to update memory limit: ' + error.message);
  }
});

/**
 * POST /containers/decisions
 * Receive and execute enforcement decisions from the Resource Management Service.
 * This is the endpoint that RM pushes decisions to via ORCHESTRATION_URL.
 */
router.post('/containers/decisions', async (req, res) => {
  const decision = req.body;

  if (!decision || !decision.type) {
    return sendError(res, 400, 'Missing decision type');
  }

  const result = await execute(decision);
  console.log(`[Orchestration] Decision executed:`, JSON.stringify(result));

  const statusCode = result.status === 'error' ? 500 : 200;
  res.status(statusCode).json(result);
});

/**
 * GET /containers/decisions/audit
 * Retrieve the recent decision execution audit log.
 * Query Parameters:
 *   @param {number} [limit=50] - Max entries to return
 */
router.get('/containers/decisions/audit', (req, res) => {
  const limit = parseInt(req.query.limit) || 50;

  sendSuccess(res, 200, {
    count: getAuditLog(limit).length,
    audit_log: getAuditLog(limit),
    frozen: isFrozen(),
    timestamp: new Date().toISOString()
  });
});

module.exports = router;
