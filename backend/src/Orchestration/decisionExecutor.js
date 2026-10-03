/**
 * ==============================================================================
 * SERVICE MODULE: Orchestration Service - Decision Executor
 * ==============================================================================
 * Path: src/Orchestration/decisionExecutor.js
 * Author: Zilwa
 * Description:
 *   Receives scaling/enforcement decisions from the Resource Management Service
 *   and translates them into Docker Engine API calls. This is the enforcement
 *   arm of the system — RM decides, Orchestration executes.
 *
 * Supported Decision Types:
 *   SET_MEMORY     → container.update({ Memory })
 *   INCREASE_CPU   → container.update({ NanoCPUs })
 *   THROTTLE_CPU   → container.update({ NanoCPUs })  (host guardrail)
 *   TERMINATE      → container.stop() + container.remove()
 *   FREEZE         → block new container creation system-wide
 *   UNFREEZE       → lift creation block
 *   ALERT/BLOCKED  → log only (informational)
 * ==============================================================================
 */

const Docker = require('dockerode');

// Shared Docker client instance (same engine as containers.js routes)
const docker = new Docker();

// System-wide freeze flag — when true, new container creation is blocked
let frozen = false;

// Execution audit log (newest first, capped at 200 entries)
const auditLog = [];

/**
 * Execute a single Resource Management decision against the Docker daemon.
 *
 * @param {Object} decision - Decision object from the RM policy engine.
 * @param {string} decision.type - Action type (SET_MEMORY, INCREASE_CPU, etc.).
 * @param {string} [decision.name] - Target container name.
 * @param {number} [decision.mib] - Target memory in MiB (SET_MEMORY).
 * @param {number} [decision.addCores] - CPU cores to add (INCREASE_CPU).
 * @param {number} [decision.maxCores] - Maximum CPU cores cap (INCREASE_CPU).
 * @param {number} [decision.cores] - Absolute CPU cores to set (THROTTLE_CPU).
 * @param {string} [decision.reason] - Human-readable reason from the policy engine.
 * @returns {Promise<Object>} Execution result with status.
 */
async function execute(decision) {
  const { type, name, mib, addCores, maxCores, cores, reason } = decision;
  let result;

  try {
    switch (type) {

      // -----------------------------------------------------------------------
      // SET_MEMORY: Scale container memory up or down to a specific MiB value
      // -----------------------------------------------------------------------
      case 'SET_MEMORY': {
        const container = docker.getContainer(name);
        await container.inspect(); // ensure it exists
        await container.update({ Memory: mib * 1048576 }); // MiB → bytes
        result = { status: 'applied', type, name, memory_mib: mib, reason };
        break;
      }

      // -----------------------------------------------------------------------
      // INCREASE_CPU: Add CPU cores up to a maximum cap
      // -----------------------------------------------------------------------
      case 'INCREASE_CPU': {
        const container = docker.getContainer(name);
        const info = await container.inspect();
        const currentCores = (info.HostConfig.NanoCpus || 0) / 1e9;
        const newCores = Math.min(currentCores + addCores, maxCores);
        await container.update({ NanoCPUs: Math.floor(newCores * 1e9) });
        result = { status: 'applied', type, name, previous_cores: currentCores, new_cores: newCores, reason };
        break;
      }

      // -----------------------------------------------------------------------
      // THROTTLE_CPU: Force container CPU down to a baseline (host guardrail)
      // -----------------------------------------------------------------------
      case 'THROTTLE_CPU': {
        const container = docker.getContainer(name);
        await container.inspect(); // ensure it exists
        await container.update({ NanoCPUs: Math.floor(cores * 1e9) });
        result = { status: 'applied', type, name, throttled_to_cores: cores, reason };
        break;
      }

      // -----------------------------------------------------------------------
      // TERMINATE: Stop and remove a container (eviction by host guardrail)
      // -----------------------------------------------------------------------
      case 'TERMINATE': {
        const container = docker.getContainer(name);
        const info = await container.inspect();
        if (info.State.Running) {
          await container.stop();
        }
        await container.remove();
        result = { status: 'applied', type, name, reason };
        break;
      }

      // -----------------------------------------------------------------------
      // FREEZE: Block new container creation (host memory critical)
      // -----------------------------------------------------------------------
      case 'FREEZE':
        frozen = true;
        result = { status: 'applied', type, reason };
        console.warn(`[Orchestration] ⚠️  FREEZE activated: ${reason}`);
        break;

      // -----------------------------------------------------------------------
      // UNFREEZE: Lift creation block (host memory recovered)
      // -----------------------------------------------------------------------
      case 'UNFREEZE':
        frozen = false;
        result = { status: 'applied', type, reason };
        console.log(`[Orchestration] ✅ UNFREEZE: ${reason}`);
        break;

      // -----------------------------------------------------------------------
      // ALERT / BLOCKED: Informational only — log and acknowledge
      // -----------------------------------------------------------------------
      case 'ALERT':
      case 'BLOCKED':
        result = { status: 'logged', type, name, reason };
        break;

      default:
        result = { status: 'unknown_type', type };
    }
  } catch (err) {
    console.error(`[Orchestration] Decision execution failed (${type} ${name}):`, err.message);
    result = { status: 'error', type, name, error: err.message };
  }

  // Audit trail
  const entry = { ...result, executed_at: new Date().toISOString(), decision_id: decision.id || null };
  auditLog.unshift(entry);
  if (auditLog.length > 200) auditLog.pop();

  return entry;
}

/**
 * Check whether the system is in a FREEZE state.
 * Used by the container creation route to block provisioning.
 * @returns {boolean}
 */
const isFrozen = () => frozen;

/**
 * Retrieve recent execution audit log entries.
 * @param {number} [limit=50] - Maximum number of entries to return.
 * @returns {Array<Object>}
 */
const getAuditLog = (limit = 50) => auditLog.slice(0, limit);

module.exports = { execute, isFrozen, getAuditLog };
