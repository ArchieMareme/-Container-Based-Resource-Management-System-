/**
 * ==============================================================================
 * COMPONENT: Create Container & Resource Limit Configurator
 * ==============================================================================
 * Path: src/CreateContainerForm.jsx
 * Author: Archie, Phazha, Zilwa, Keletso, Kagiso
 * Description:
 *   Modal component implementing Use Case 1 (Configure Limit) and Use Case 2
 *   (Create Container). Validates numerical inputs, verifies non-zero/positive
 *   bounds, calculates Docker resource constraints (Memory bytes & NanoCPUs),
 *   and submits container provisioning requests to the Orchestration Service.
 * ==============================================================================
 */

import React, { useState } from 'react';

const API_BASE_URL = 'http://localhost:3000';

export default function CreateContainerForm({ isOpen, onClose, onContainerCreated }) {
  // ----------------------------------------------------------------------------
  // FORM STATE MANAGEMENT
  // ----------------------------------------------------------------------------
  const [formData, setFormData] = useState({
    name: '',
    image: 'alpine', // Default lightweight testing image
    cpuCores: '0.50',
    memoryMiB: '256',
    cmd: 'sleep 3600', // Default command to keep lightweight containers alive
  });

  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState(null);
  const [successMessage, setSuccessMessage] = useState(null);

  if (!isOpen) return null;

  // Handle generic input changes
  const handleChange = (e) => {
    const { name, value } = e.target;
    setFormData((prev) => ({ ...prev, [name]: value }));
    setErrorMessage(null); // Clear errors on user input
  };

  /**
   * --------------------------------------------------------------------------
   * FORM SUBMISSION HANDLER
   * --------------------------------------------------------------------------
   * Validates input values against Use Case 1 exceptions, converts units,
   * and sends payload to POST /containers/container (Orchestration Service).
   */
  const handleSubmit = async (e) => {
    e.preventDefault();
    setErrorMessage(null);
    setSuccessMessage(null);

    // --------------------------------------------------------------------------
    // EXCEPTION CHECK: Validate numerical bounds (Use Case 1 Exception 2)
    // --------------------------------------------------------------------------
    const cpu = parseFloat(formData.cpuCores);
    const mem = parseInt(formData.memoryMiB, 10);

    if (!formData.name.trim() || !formData.image.trim()) {
      setErrorMessage('Container name and Docker image name are required.');
      return;
    }

    if (isNaN(cpu) || cpu <= 0) {
      setErrorMessage('Requested inputs are non-numerical, zero, or negative values. Please specify positive CPU cores.');
      return;
    }

    if (isNaN(mem) || mem <= 0) {
      setErrorMessage('Requested inputs are non-numerical, zero, or negative values. Please specify positive RAM capacity (MiB).');
      return;
    }

    setSubmitting(true);

    try {
      // Map form fields to Zilwa's exact backend expectations in containers.js, including cmd
      const payload = {
        name: formData.name.trim(),
        image: formData.image.trim(),
        cpu_limit: cpu,                   // backend expects cpu_limit (cores)
        memory_limit_bytes: mem * 1048576, // convert MiB to bytes
        cmd: formData.cmd.trim() || undefined // forward command to keep container running
      };

      // Send container provisioning request to POST /containers/container
      const response = await fetch(`${API_BASE_URL}/containers/container`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });

      const result = await response.json();

      if (response.ok) {
        setSuccessMessage(`Container "${formData.name}" created and deployed successfully!`);
        setTimeout(() => {
          onContainerCreated && onContainerCreated();
          onClose();
        }, 1200);
      } else {
        if (response.status === 503 && result.error && result.error.includes('System frozen')) {
          setErrorMessage('System frozen: host memory is critical, new container creation is blocked');
        } else {
          setErrorMessage(result.error || 'Failed to create container.');
        }
      }
    } catch (err) {
      console.error('Error creating container:', err);
      setErrorMessage('Network failure: Unable to connect to the Orchestration API service.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="modal-overlay">
      <div className="modal-content card">
        {/* Modal Header */}
        <div className="modal-header">
          <h2>Configure & Provision Container</h2>
          <button className="close-btn" onClick={onClose}>&times;</button>
        </div>

        {/* Feedback Banners */}
        {errorMessage && <div className="error-banner">{errorMessage}</div>}
        {successMessage && <div className="success-banner">{successMessage}</div>}

        {/* Provisioning Form */}
        <form onSubmit={handleSubmit} className="container-form">
          <div className="form-group">
            <label htmlFor="name">Container Identifier / Name</label>
            <input
              type="text"
              id="name"
              name="name"
              placeholder="e.g., worker-service-1"
              value={formData.name}
              onChange={handleChange}
              disabled={submitting}
              required
            />
          </div>

          <div className="form-group">
            <label htmlFor="image">Docker Image</label>
            <input
              type="text"
              id="image"
              name="image"
              placeholder="e.g., alpine, nginx:latest"
              value={formData.image}
              onChange={handleChange}
              disabled={submitting}
              required
            />
          </div>

          {/* Resource Boundary Configuration Fieldset */}
          <fieldset className="resource-fieldset">
            <legend>Resource Boundaries (Use Case 1)</legend>

            <div className="form-row">
              <div className="form-group">
                <label htmlFor="cpuCores">Target CPU Limit (Cores)</label>
                <input
                  type="number"
                  step="0.05"
                  min="0.1"
                  max="16"
                  id="cpuCores"
                  name="cpuCores"
                  value={formData.cpuCores}
                  onChange={handleChange}
                  disabled={submitting}
                  required
                />
                <small className="input-hint">e.g., 0.50 = 500 millicores</small>
              </div>

              <div className="form-group">
                <label htmlFor="memoryMiB">RAM Capacity Limit (MiB)</label>
                <input
                  type="number"
                  step="16"
                  min="32"
                  max="32768"
                  id="memoryMiB"
                  name="memoryMiB"
                  value={formData.memoryMiB}
                  onChange={handleChange}
                  disabled={submitting}
                  required
                />
                <small className="input-hint">e.g., 256 = 256 Megabytes</small>
              </div>
            </div>
          </fieldset>

          <div className="form-group">
            <label htmlFor="cmd">Entrypoint Command (Recommended for testing)</label>
            <input
              type="text"
              id="cmd"
              name="cmd"
              placeholder="e.g., sleep 3600"
              value={formData.cmd}
              onChange={handleChange}
              disabled={submitting}
            />
            <small className="input-hint">Keeps lightweight containers running so they appear on the telemetry matrix.</small>
          </div>

          {/* Modal Actions */}
          <div className="modal-actions">
            <button type="button" className="btn-secondary" onClick={onClose} disabled={submitting}>
              Cancel
            </button>
            <button type="submit" className="btn-primary" disabled={submitting}>
              {submitting ? 'Deploying...' : 'Provision Container'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}