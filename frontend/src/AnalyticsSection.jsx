/**
 * ==============================================================================
 * COMPONENT: Benchmark & Evaluation Analytics (`AnalyticsSection.jsx`)
 * ==============================================================================
 * Description:
 *   Evaluates microservices orchestration performance by polling live audit logs
 *   from the backend policy engine. Tracks dynamic allocation adjustments, container
 *   terminations/evictions, and allows researchers to capture timestamped test
 *   snapshots during stress testing scenarios (e.g., stress-ng, sysbench).
 * ==============================================================================
 */

// Import core React hooks for local component state management and side-effects
import React, { useState, useEffect } from 'react';

// Import component-specific styling rules
import './AnalyticsSection.css';

export default function AnalyticsSection() {
  // ----------------------------------------------------------------------------
  // STATE MANAGEMENT HOOKS
  // ----------------------------------------------------------------------------
  
  // Holds calculated summary metrics derived from the backend audit log endpoint
  const [analytics, setAnalytics] = useState(null);

  // Maintains a chronological array of captured point-in-time performance snapshots
  const [snapshotLog, setSnapshotLog] = useState([]);

  // Tracks initial component mounting and data-fetching progress
  const [loading, setLoading] = useState(true);

  /**
   * --------------------------------------------------------------------------
   * DATA FETCHING & AUDIT LOG PROCESSING ROUTINE
   * --------------------------------------------------------------------------
   * Asynchronously polls the backend audit log endpoint, filters events by type
   * and status, and aggregates performance counters for the evaluation grid.
   */
  const fetchAnalytics = async () => {
    try {
      // Send HTTP GET request to fetch the latest 50 policy decision audit logs
      const res = await fetch('http://localhost:3000/containers/decisions/audit?limit=50');
      
      // Parse the incoming JSON response payload
      const data = await res.json();
      
      // Check if the network request completed successfully
      if (res.ok) {
        // Extract the audit log array, defaulting to an empty list if undefined
        const auditLog = data.audit_log || [];
        
        // Count resource allocation change events where type matches scaling interventions and status is 'applied'
        const allocationChanges = auditLog.filter(e => 
          ['SET_MEMORY', 'INCREASE_CPU', 'THROTTLE_CPU'].includes(e.type) && e.status === 'applied'
        ).length;

        // Count severe guardrail actions where containers were terminated (e.g., OOM or hard limits)
        const evictions = auditLog.filter(e => e.type === 'TERMINATE').length;

        // Update local analytics state with calculated aggregations and host frozen status
        setAnalytics({
          allocationChanges,
          evictions,
          totalActions: auditLog.length,
          frozen: data.frozen
        });
      }
    } catch (err) {
      // Log any network connection failures or JSON parsing errors to the console
      console.error('Failed to fetch analytics data:', err);
    } finally {
      // Ensure loading flag is disabled after the fetch attempt resolves or fails
      setLoading(false);
    }
  };

  /**
   * --------------------------------------------------------------------------
   * POLLING EFFECT HOOK
   * --------------------------------------------------------------------------
   * Triggers an immediate audit log fetch on component mount and sets up a 
   * 4-second interval timer to keep benchmark metrics continuously updated.
   */
  useEffect(() => {
    // Execute initial fetch immediately when the component renders
    fetchAnalytics();

    // Set up a background interval timer to poll metrics every 4,000 milliseconds
    const interval = setInterval(fetchAnalytics, 4000);

    // Clean up and clear the polling interval when the component unmounts
    return () => clearInterval(interval);
  }, []); // Empty dependency array ensures this effect runs strictly on mount/unmount

  /**
   * --------------------------------------------------------------------------
   * SNAPSHOT CAPTURE HANDLER
   * --------------------------------------------------------------------------
   * Captures a point-in-time record of current metrics under a specific test
   * scenario name and prepends it to the snapshot history table.
   * 
   * @param {string} scenarioName - The label describing the current test workload
   */
  const captureSnapshot = (scenarioName) => {
    // Capture the current local time string for the snapshot timestamp
    const timestamp = new Date().toLocaleTimeString();

    // Construct the snapshot data object using current analytics state
    const snapshot = {
      scenario: scenarioName,
      timestamp,
      allocations: analytics?.allocationChanges || 0,
      evictions: analytics?.evictions || 0,
      status: analytics?.frozen ? 'FROZEN' : 'ACTIVE'
    };

    // Prepend the new snapshot to the existing log array so newest records appear on top
    setSnapshotLog(prev => [snapshot, ...prev]);
  };

  // Render the comprehensive analytics and evaluation interface
  return (
    <div className="analytics-wrapper">
      <div className="policy-card">
        
        {/* Header section containing title description and interactive benchmark action buttons */}
        <div className="analytics-header">
          <div>
            <h3 className="policy-title">Benchmark & Evaluation Analytics</h3>
            <p className="policy-subtitle">Real-time metrics tracking for stress-ng and sysbench evaluation scenarios</p>
          </div>
          
          {/* Action container holding buttons to trigger scenario snapshots */}
          <div className="snapshot-actions">
            {/* Snapshot button for standard baseline performance */}
            <button className="policy-btn btn-snapshot" onClick={() => captureSnapshot('Normal Operation')}>
              Snapshot: Normal
            </button>
            {/* Snapshot button for high-load or stress test phases */}
            <button className="policy-btn btn-snapshot" onClick={() => captureSnapshot('Sustained High Demand')}>
              Snapshot: High Demand
            </button>
            {/* Snapshot button for critical host pressure and freeze states */}
            <button className="policy-btn btn-snapshot" onClick={() => captureSnapshot('Host Memory Pressure')}>
              Snapshot: Pressure / Freeze
            </button>
          </div>
        </div>

        {/* Evaluation Metrics Grid (Mirrors research paper Table 6.1 metrics layout) */}
        <div className="analytics-grid">
          {/* Box 1: Total dynamic resource allocation modifications */}
          <div className="analytic-box">
            <span className="analytic-label">Allocation Change Events</span>
            <span className="analytic-value">{loading ? '...' : analytics?.allocationChanges}</span>
            <span className="analytic-desc">Target metric for fluctuating spikes</span>
          </div>
          
          {/* Box 2: Total container termination and safety eviction actions */}
          <div className="analytic-box">
            <span className="analytic-label">Container Evictions / Terminations</span>
            <span className="analytic-value">{loading ? '...' : analytics?.evictions}</span>
            <span className="analytic-desc">Guardrail enforcement actions</span>
          </div>
          
          {/* Box 3: Total audited policy interventions across all decision types */}
          <div className="analytic-box">
            <span className="analytic-label">Total Policy Interventions</span>
            <span className="analytic-value">{loading ? '...' : analytics?.totalActions}</span>
            <span className="analytic-desc">Audited enforcement log entries</span>
          </div>
        </div>

        {/* Captured Test Snapshots Table Section */}
        <div className="snapshot-section">
          <h4 className="card-section-title" style={{ marginTop: '1.5rem' }}>Captured Benchmark Snapshots</h4>
          
          {/* Conditional render: Show helper text if no snapshots have been saved yet */}
          {snapshotLog.length === 0 ? (
            <p className="empty-text">No test snapshots captured yet. Click a snapshot button above during stress testing to record evaluation metrics.</p>
          ) : (
            // Responsive table wrapper to display saved evaluation snapshots
            <div className="table-responsive">
              <table className="policy-table">
                <thead>
                  <tr>
                    <th>Workload Scenario</th>
                    <th>Timestamp</th>
                    <th>Allocation Changes</th>
                    <th>Evictions</th>
                    <th className="text-right">System State</th>
                  </tr>
                </thead>
                <tbody>
                  {/* Map over each recorded snapshot item in the state array */}
                  {snapshotLog.map((s, idx) => (
                    <tr key={idx} className="policy-table-row">
                      {/* Display scenario name */}
                      <td className="policy-type">{s.scenario}</td>
                      {/* Display exact time snapshot was captured */}
                      <td className="timestamp-cell">{s.timestamp}</td>
                      {/* Display recorded allocation change count */}
                      <td className="policy-target">{s.allocations}</td>
                      {/* Display recorded eviction count */}
                      <td className="policy-target">{s.evictions}</td>
                      {/* Display system state badge with color-coding based on host status */}
                      <td className="text-right">
                        <span className={`status-badge ${s.status === 'FROZEN' ? 'status-warn' : 'status-ok'}`}>
                          {s.status}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

      </div>
    </div>
  );
}