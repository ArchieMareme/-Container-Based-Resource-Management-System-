/**
 * ==============================================================================
 * APPLICATION COMPONENT: Container Resource Monitoring Dashboard (`App.jsx`)
 * ==============================================================================
 * Description:
 *   Main React frontend interface for the CSI604 microservices ecosystem.
 *   Provides live telemetry polling, summary health metrics, dynamic side-keyed
 *   performance line charts (CPU & RAM utilization), interactive status matrix,
 *   container provisioning modal, and management policy controls.
 * ==============================================================================
 */

// Import core React hooks for managing component state and side-effects
import React, { useState, useEffect } from 'react';

// Import Recharts components for building responsive SVG line charts and tooltips
import { LineChart, Line, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid } from 'recharts';

// Import Custom UI Modal Components & Policy Audit Section
import CreateContainerForm from './CreateContainerForm';
import PolicyAuditSection from './PolicyAuditSection';
import AnalyticsSection from './AnalyticsSection';

// Import custom external styling sheet for dashboard layout and dark theme
import './App.css';

// Base URL endpoint pointing to the Node.js Express backend gateway
const API_BASE_URL = 'http://localhost:3000';

export default function App() {
  // ----------------------------------------------------------------------------
  // STATE MANAGEMENT HOOKS
  // ----------------------------------------------------------------------------
  // Holds upstream infrastructure health status (Prometheus/cAdvisor connectivity)
  const [health, setHealth] = useState(null);

  // Holds unified container utilization metrics, thresholds, and container lists
  const [utilization, setUtilization] = useState(null);

  // Holds rolling historical telemetry snapshots for rendering live line charts over time
  const [history, setHistory] = useState([]);

  // Tracks initial component loading state for placeholder messages
  const [loading, setLoading] = useState(true);

  // Captures network errors or connection failures when communicating with the backend
  const [error, setError] = useState(null);

  // Controls visibility of the Create Container modal
  const [isCreateModalOpen, setIsCreateModalOpen] = useState(false);

  // Holds selected container name for container policy enforcement & inspect actions
  const [selectedContainer, setSelectedContainer] = useState(null);

  /**
   * --------------------------------------------------------------------------
   * DATA FETCHING ROUTINE
   * --------------------------------------------------------------------------
   * Queries backend REST endpoints for health and utilization data, updates
   * state records, and pushes timestamped data points into chart history.
   */
  const fetchDashboardData = async () => {
    try {
      // 1. Fetch system health status from the backend monitoring router
      const healthRes = await fetch(`${API_BASE_URL}/metrics/health`);
      const healthData = await healthRes.json();
      setHealth(healthData);

      // 2. Fetch unified container utilization data and breach thresholds
      const utilRes = await fetch(`${API_BASE_URL}/metrics/utilization`);
      const utilData = await utilRes.json();
      setUtilization(utilData);

      // 3. Format and append container telemetry into chart history buffer
      if (utilData && utilData.containers) {
        const timeLabel = new Date().toLocaleTimeString();
        const newPoint = { time: timeLabel };
        
        // Map each container's CPU and memory percentages into the historical object
        utilData.containers.forEach((c) => {
          newPoint[`${c.pod_name}_cpu`] = c.cpu_usage_percent;
          newPoint[`${c.pod_name}_mem`] = c.memory_usage_percent;
        });

        // Update history state maintaining a rolling window of the last 15 points
        setHistory((prev) => [...prev.slice(-14), newPoint]);
      }

      setError(null);
    } catch (err) {
      console.error('Failed to fetch telemetry from backend:', err);
      setError('Unable to reach the backend monitoring service.');
    } finally {
      setLoading(false);
    }
  };

  /**
   * --------------------------------------------------------------------------
   * POLLING EFFECT HOOK
   * --------------------------------------------------------------------------
   * Triggers an initial data fetch on mount and sets up a 5-second interval timer.
   */
  useEffect(() => {
    fetchDashboardData();
    const interval = setInterval(fetchDashboardData, 5000);
    return () => clearInterval(interval);
  }, []);

  // Extract a clean array of active container names from utilization state
  const containerNames = utilization?.containers ? utilization.containers.map(c => c.pod_name) : [];
  
  // Distinct color palette for container chart lines and legend keys
  const lineColors = ['#38bdf8', '#22c55e', '#eab308', '#ec4899', '#a855f7'];

  return (
    <div className="dashboard-container">
      {/* ---------------------------------------------------------------------- */}
      {/* HEADER SECTION WITH CREATE ACTION BUTTON                               */}
      {/* ---------------------------------------------------------------------- */}
      <header className="dashboard-header">
        <div className="header-title">
          <h1>Container Resource Monitoring Dashboard</h1>
          <p>CSI604 Microservices Ecosystem — Live Telemetry & Visual Analytics</p>
        </div>
        <div className="header-actions" style={{ display: 'flex', alignItems: 'center', gap: '1rem' }}>
          {/* Action button triggering Create Container Modal */}
          <button 
            className="btn-primary" 
            onClick={() => setIsCreateModalOpen(true)}
            style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', fontWeight: 600 }}
          >
            <span>+</span> Create Container
          </button>

          <div className="health-badge-container">
            {health ? (
              <span className={`badge ${health.status === 'UP' ? 'badge-up' : 'badge-degraded'}`}>
                System: {health.status}
              </span>
            ) : (
              <span className="badge badge-loading">Connecting...</span>
            )}
          </div>
        </div>
      </header>

      {/* Render error banner if network connection fails */}
      {error && <div className="error-banner">{error}</div>}

      {/* ---------------------------------------------------------------------- */}
      {/* SUMMARY METRICS GRID SECTION                                           */}
      {/* ---------------------------------------------------------------------- */}
      {utilization && utilization.summary && (
        <div className="summary-grid">
          <div className="card summary-card">
            <h3>Total Workloads</h3>
            <p className="summary-value">{utilization.summary.total}</p>
          </div>
          <div className="card summary-card ok-card">
            <h3>Healthy (OK)</h3>
            <p className="summary-value">{utilization.summary.ok}</p>
          </div>
          <div className="card summary-card warning-card">
            <h3>Warning</h3>
            <p className="summary-value">{utilization.summary.warning}</p>
          </div>
          <div className="card summary-card critical-card">
            <h3>Critical</h3>
            <p className="summary-value">{utilization.summary.critical}</p>
          </div>
        </div>
      )}

      {/* ---------------------------------------------------------------------- */}
      {/* GRAPHS SECTION WITH SIDE LEGEND KEYS                                   */}
      {/* ---------------------------------------------------------------------- */}
      <div className="graphs-grid">
        {/* --- CPU UTILIZATION GRAPH CARD --- */}
        <div className="card graph-card">
          <h2>CPU Utilization Over Time (%)</h2>
          <div className="chart-container-with-legend">
            <div className="chart-wrapper">
              <ResponsiveContainer width="100%" height={240}>
                <LineChart data={history}>
                  <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.05)" />
                  <XAxis dataKey="time" stroke="#94a3b8" fontSize={11} />
                  <YAxis stroke="#94a3b8" domain={[0, 10]} fontSize={11} tickCount={10} />
                  <Tooltip contentStyle={{ background: '#1e293b', border: '1px solid rgba(255,255,255,0.1)', borderRadius: '8px' }} />
                  {containerNames.map((name, idx) => (
                    <Line 
                      key={name} 
                      type="monotone" 
                      dataKey={`${name}_cpu`} 
                      name={name}
                      stroke={lineColors[idx % lineColors.length]} 
                      strokeWidth={2} 
                      dot={false}
                    />
                  ))}
                </LineChart>
              </ResponsiveContainer>
            </div>
            <div className="chart-legend">
              <h4>Containers</h4>
              {containerNames.map((name, idx) => (
                <div key={name} className="legend-item">
                  <span className="legend-color-box" style={{ backgroundColor: lineColors[idx % lineColors.length] }}></span>
                  <span className="legend-text" title={name}>{name}</span>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* --- MEMORY UTILIZATION GRAPH CARD --- */}
        <div className="card graph-card">
          <h2>Memory Utilization Over Time (%)</h2>
          <div className="chart-container-with-legend">
            <div className="chart-wrapper">
              <ResponsiveContainer width="100%" height={240}>
                <LineChart data={history}>
                  <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.05)" />
                  <XAxis dataKey="time" stroke="#94a3b8" fontSize={11} />
                  <YAxis stroke="#94a3b8" domain={[0, 10]} fontSize={11} tickCount={10} />
                  <Tooltip contentStyle={{ background: '#1e293b', border: '1px solid rgba(255,255,255,0.1)', borderRadius: '8px' }} />
                  {containerNames.map((name, idx) => (
                    <Line 
                      key={name} 
                      type="monotone" 
                      dataKey={`${name}_mem`} 
                      name={name}
                      stroke={lineColors[(idx + 2) % lineColors.length]} 
                      strokeWidth={2} 
                      dot={false}
                    />
                  ))}
                </LineChart>
              </ResponsiveContainer>
            </div>
            <div className="chart-legend">
              <h4>Containers</h4>
              {containerNames.map((name, idx) => (
                <div key={name} className="legend-item">
                  <span className="legend-color-box" style={{ backgroundColor: lineColors[(idx + 2) % lineColors.length] }}></span>
                  <span className="legend-text" title={name}>{name}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* ---------------------------------------------------------------------- */}
      {/* LIVE CONTAINER TELEMETRY MATRIX TABLE                                  */}
      {/* ---------------------------------------------------------------------- */}
      <div className="card table-card" style={{ marginTop: '2rem' }}>
        <h2>Live Container Telemetry Matrix</h2>
        {loading && !utilization ? (
          <p className="loading-text">Loading telemetry stream...</p>
        ) : utilization && utilization.containers.length > 0 ? (
          <div className="table-responsive">
            <table className="telemetry-table">
              <thead>
                <tr>
                  <th>Container Name</th>
                  <th>CPU Usage</th>
                  <th>Memory Working Set</th>
                  <th>Memory Limit</th>
                  <th>RAM Usage %</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {utilization.containers.map((container, index) => (
                  <tr 
                    key={index} 
                    onClick={() => setSelectedContainer(container.pod_name)}
                    className={selectedContainer === container.pod_name ? 'selected-row' : ''}
                    style={{ cursor: 'pointer' }}
                    title="Click container to manage enforcement policies"
                  >
                    <td className="font-mono">{container.pod_name}</td>
                    <td>{container.cpu_usage_percent.toFixed(1)}%</td>
                    <td>{container.memory_usage_mib} MiB</td>
                    <td>{container.memory_limit_mib}</td>
                    <td>{container.memory_usage_percent.toFixed(1)}%</td>
                    <td>
                      <span className={`status-pill status-${container.status}`}>
                        {container.status.toUpperCase()}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="no-data">No active containers found.</p>
        )}
      </div>

      {/* ---------------------------------------------------------------------- */}
      {/* CONTAINER MANAGEMENT POLICIES & ENFORCEMENT AUDIT SECTION              */}
      {/* ---------------------------------------------------------------------- */}
      <PolicyAuditSection 
        selectedContainer={selectedContainer}
        onClearSelection={() => setSelectedContainer(null)}
      />

      {/* ---------------------------------------------------------------------- */}
      {/* MODALS                                                                 */}
      {/* ---------------------------------------------------------------------- */}
      <CreateContainerForm 
        isOpen={isCreateModalOpen} 
        onClose={() => setIsCreateModalOpen(false)} 
        onContainerCreated={fetchDashboardData}
      />

      <AnalyticsSection />
    </div>
  );
}