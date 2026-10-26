import React, { useState, useEffect } from 'react';
import './AnalyticsSection.css';

export default function AnalyticsSection() {
  const [analytics, setAnalytics] = useState(null);
  const [snapshotLog, setSnapshotLog] = useState([]);
  const [loading, setLoading] = useState(true);

  const fetchAnalytics = async () => {
    try {
      const res = await fetch('http://localhost:3000/containers/decisions/audit?limit=50');
      const data = await res.json();
      if (res.ok) {
        const auditLog = data.audit_log || [];
        
        // Count allocation change events (SET_MEMORY, INCREASE_CPU, THROTTLE_CPU)
        const allocationChanges = auditLog.filter(e => 
          ['SET_MEMORY', 'INCREASE_CPU', 'THROTTLE_CPU'].includes(e.type) && e.status === 'applied'
        ).length;

        // Count terminations / OOM events
        const evictions = auditLog.filter(e => e.type === 'TERMINATE').length;

        setAnalytics({
          allocationChanges,
          evictions,
          totalActions: auditLog.length,
          frozen: data.frozen
        });
      }
    } catch (err) {
      console.error('Failed to fetch analytics data:', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchAnalytics();
    const interval = setInterval(fetchAnalytics, 4000);
    return () => clearInterval(interval);
  }, []);

  const captureSnapshot = (scenarioName) => {
    const timestamp = new Date().toLocaleTimeString();
    const snapshot = {
      scenario: scenarioName,
      timestamp,
      allocations: analytics?.allocationChanges || 0,
      evictions: analytics?.evictions || 0,
      status: analytics?.frozen ? 'FROZEN' : 'ACTIVE'
    };
    setSnapshotLog(prev => [snapshot, ...prev]);
  };

  return (
    <div className="analytics-wrapper">
      <div className="policy-card">
        <div className="analytics-header">
          <div>
            <h3 className="policy-title">Section 6: Benchmark & Evaluation Analytics</h3>
            <p className="policy-subtitle">Real-time metrics tracking for stress-ng and sysbench evaluation scenarios</p>
          </div>
          <div className="snapshot-actions">
            <button className="policy-btn btn-snapshot" onClick={() => captureSnapshot('Normal Operation')}>
              Snapshot: Normal
            </button>
            <button className="policy-btn btn-snapshot" onClick={() => captureSnapshot('Sustained High Demand')}>
              Snapshot: High Demand
            </button>
            <button className="policy-btn btn-snapshot" onClick={() => captureSnapshot('Host Memory Pressure')}>
              Snapshot: Pressure / Freeze
            </button>
          </div>
        </div>

        {/* Evaluation Metrics Grid (Table 6.1 Mirror) */}
        <div className="analytics-grid">
          <div className="analytic-box">
            <span className="analytic-label">Allocation Change Events</span>
            <span className="analytic-value">{loading ? '...' : analytics?.allocationChanges}</span>
            <span className="analytic-desc">Target metric for fluctuating spikes</span>
          </div>
          <div className="analytic-box">
            <span className="analytic-label">Container Evictions / Terminations</span>
            <span className="analytic-value">{loading ? '...' : analytics?.evictions}</span>
            <span className="analytic-desc">Guardrail enforcement actions</span>
          </div>
          <div className="analytic-box">
            <span className="analytic-label">Total Policy Interventions</span>
            <span className="analytic-value">{loading ? '...' : analytics?.totalActions}</span>
            <span className="analytic-desc">Audited enforcement log entries</span>
          </div>
        </div>

        {/* Captured Test Snapshots Table */}
        <div className="snapshot-section">
          <h4 className="card-section-title" style={{ marginTop: '1.5rem' }}>Captured Benchmark Snapshots</h4>
          {snapshotLog.length === 0 ? (
            <p className="empty-text">No test snapshots captured yet. Click a snapshot button above during stress testing to record evaluation metrics.</p>
          ) : (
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
                  {snapshotLog.map((s, idx) => (
                    <tr key={idx} className="policy-table-row">
                      <td className="policy-type">{s.scenario}</td>
                      <td className="timestamp-cell">{s.timestamp}</td>
                      <td className="policy-target">{s.allocations}</td>
                      <td className="policy-target">{s.evictions}</td>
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