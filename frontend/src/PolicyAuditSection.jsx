import React, { useEffect, useState } from 'react';

import './PolicyAuditSection.css';

export default function PolicyAuditSection() {
  const [policies, setPolicies] = useState([]);
  const [containers, setContainers] = useState([]);
  const [frozen, setFrozen] = useState(false);
  const [loading, setLoading] = useState(true);
  const [actionLoading, setActionLoading] = useState(false);

  const fetchData = async () => {
    try {
      const auditRes = await fetch('http://localhost:3000/containers/decisions/audit?limit=15');
      const auditData = await auditRes.json();
      if (auditRes.ok) {
        setPolicies(auditData.audit_log || []);
        setFrozen(auditData.frozen);
      }

      const metricsRes = await fetch('http://localhost:3000/metrics/utilization');
      const metricsData = await metricsRes.json();
      if (metricsRes.ok) {
        setContainers(metricsData.containers || []);
      }
    } catch (err) {
      console.error('Failed to fetch policy and container data:', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchData();
    const interval = setInterval(fetchData, 3000);
    return () => clearInterval(interval);
  }, []);

  const sendDecision = async (type, name = null, reason = 'Operator manual action') => {
    setActionLoading(true);
    try {
      const res = await fetch('http://localhost:3000/containers/decisions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ type, name, reason })
      });
      const data = await res.json();
      if (res.ok) {
        await fetchData();
      } else {
        alert(`Action failed: ${data.error || 'Unknown error'}`);
      }
    } catch (err) {
      console.error('Failed to execute decision:', err);
    } finally {
      setActionLoading(false);
    }
  };

  return (
    <div className="policy-audit-wrapper">
      {/* Control Panel Header & Manual Overrides */}
      <div className="policy-card control-header-card">
        <div className="policy-titles">
          <h3 className="policy-title">Container Management Policies & Controls</h3>
          <p className="policy-subtitle">Enforce system guardrails, freeze provisioning, or terminate target workloads.</p>
        </div>
        
        <div className="policy-actions">
          <button
            disabled={actionLoading}
            onClick={() => sendDecision(frozen ? 'UNFREEZE' : 'FREEZE', null, 'Operator manual override')}
            className={`policy-btn ${frozen ? 'btn-unfreeze' : 'btn-freeze'}`}
          >
            {frozen ? '🟢 Lift System Freeze (Unfreeze)' : '⚠️ Trigger System Freeze'}
          </button>
        </div>
      </div>

      {/* Quick Container Termination Panel */}
      <div className="policy-card container-list-card">
        <h4 className="card-section-title">Active Containers & Quick Termination</h4>
        {containers.length === 0 ? (
          <p className="empty-text">No active containers detected.</p>
        ) : (
          <div className="container-grid">
            {containers.map((c, idx) => (
              <div key={idx} className="container-item">
                <div>
                  <div className="container-name">{c.pod_name}</div>
                  <div className="container-stats">CPU: {c.cpu_usage_percent}% | Mem: {c.memory_usage_mib} MiB</div>
                </div>
                <button
                  disabled={actionLoading || c.pod_name === 'cadvisor' || c.pod_name === 'prometheus'}
                  onClick={() => sendDecision('TERMINATE', c.pod_name, 'Operator manual termination')}
                  title={['cadvisor', 'prometheus'].includes(c.pod_name) ? 'Core infrastructure protected' : 'Terminate container'}
                  className="btn-terminate"
                >
                  Terminate
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Audit Log Table */}
      <div className="policy-card audit-log-card">
        <div className="audit-header-row">
          <h4 className="card-section-title">Enforcement Audit Trail</h4>
          <span className="audit-counter">Showing last {policies.length} actions</span>
        </div>

        {loading ? (
          <div className="loading-text">Loading audit history...</div>
        ) : policies.length === 0 ? (
          <div className="empty-box">No policy enforcement actions logged yet.</div>
        ) : (
          <div className="table-responsive">
            <table className="policy-table">
              <thead>
                <tr>
                  <th>Policy / Action</th>
                  <th>Target</th>
                  <th>Reason</th>
                  <th>Status</th>
                  <th className="text-right">Timestamp</th>
                </tr>
              </thead>
              <tbody>
                {policies.map((policy, idx) => (
                  <tr key={idx} className="policy-table-row">
                    <td className="policy-type">{policy.type}</td>
                    <td className="policy-target">{policy.name || 'System-wide'}</td>
                    <td className="policy-reason">{policy.reason || policy.error || 'N/A'}</td>
                    <td>
                      <span className={`status-badge ${policy.status === 'error' ? 'status-error' : policy.type === 'FREEZE' || policy.type === 'TERMINATE' ? 'status-warn' : 'status-ok'}`}>
                        {policy.status}
                      </span>
                    </td>
                    <td className="text-right timestamp-cell">
                      {new Date(policy.executed_at).toLocaleTimeString()}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}