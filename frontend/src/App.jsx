/**
 * ==============================================================================
 * APPLICATION COMPONENT: Container Resource Monitoring Dashboard (`App.jsx`)
 * ==============================================================================
 * Description:
 *   Main React frontend root interface for the CSI604 microservices ecosystem.
 *   Periodically polls backend REST endpoints to fetch system health status and
 *   container metrics. Manages historical telemetry state for rendering dynamic
 *   SVG line charts (CPU & Memory utilization) with Recharts. Provides an interactive
 *   telemetry matrix table for workload inspection, controls container creation modals,
 *   and integrates policy audit logs and benchmark analytics sections.
 * ==============================================================================
 */

// Import React base library along with useState and useEffect lifecycle hooks
import React, { useState, useEffect } from 'react';

// Import SVG chart components from Recharts library for visualization
import { LineChart, Line, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid } from 'recharts';

// Import modal component for configuring and provisioning new containers
import CreateContainerForm from './CreateContainerForm';

// Import policy audit section component for displaying enforcement logs
import PolicyAuditSection from './PolicyAuditSection';

// Import analytics section component for benchmark evaluation tracking
import AnalyticsSection from './AnalyticsSection';

// Import external CSS stylesheet for dashboard styling and layout structure
import './App.css';

// Define the API gateway URL base string for backend HTTP communication
const API_BASE_URL = 'http://localhost:3000';

// Define and export the root App functional component
export default function App() {

  // ----------------------------------------------------------------------------
  // STATE MANAGEMENT HOOKS
  // ----------------------------------------------------------------------------
  
  // State hook for holding upstream infrastructure health status object
  const [health, setHealth] = useState(null);

  // State hook for holding telemetry data, thresholds, and container records
  const [utilization, setUtilization] = useState(null);

  // State hook for maintaining an array of historical data snapshots for charts
  const [history, setHistory] = useState([]);

  // State hook for tracking initial network loading state boolean
  const [loading, setLoading] = useState(true);

  // State hook for capturing and storing backend connectivity error messages
  const [error, setError] = useState(null);

  // State hook for controlling the display visibility of the creation modal
  const [isCreateModalOpen, setIsCreateModalOpen] = useState(false);

  // State hook for storing the currently selected container name string
  const [selectedContainer, setSelectedContainer] = useState(null);

  /**
   * --------------------------------------------------------------------------
   * DATA FETCHING ROUTINE
   * --------------------------------------------------------------------------
   * Queries backend REST endpoints for health and utilization data, updates
   * state records, and pushes timestamped data points into chart history.
   */
  const fetchDashboardData = async () => {

    // Initiate try block to wrap network requests and catch connectivity failures
    try {

      // Execute fetch request to retrieve system health endpoint response
      const healthRes = await fetch(`${API_BASE_URL}/metrics/health`);

      // Parse incoming JSON data stream for health status object
      const healthData = await healthRes.json();

      // Update local health state record with parsed response object
      setHealth(healthData);

      // Execute fetch request to retrieve container utilization endpoint response
      const utilRes = await fetch(`${API_BASE_URL}/metrics/utilization`);

      // Parse incoming JSON data stream for container metrics object
      const utilData = await utilRes.json();

      // Update local utilization state record with parsed metrics data
      setUtilization(utilData);

      // Verify that utilization data and container array exist before processing
      if (utilData && utilData.containers) {

        // Generate formatted local time string for chart axis timestamp label
        const timeLabel = new Date().toLocaleTimeString();

        // Initialize new history point object with time property
        const newPoint = { time: timeLabel };
        
        // Loop through each container to attach individual CPU and RAM metrics
        utilData.containers.forEach((c) => {

          // Assign container CPU usage percentage key to current data point
          newPoint[`${c.pod_name}_cpu`] = c.cpu_usage_percent;

          // Assign container memory usage percentage key to current data point
          newPoint[`${c.pod_name}_mem`] = c.memory_usage_percent;

        });

        // Update history array preserving only the 15 most recent telemetry points
        setHistory((prev) => [...prev.slice(-14), newPoint]);

      }

      // Reset error state to null upon successful endpoint query execution
      setError(null);

    } catch (err) {

      // Output error details to developer console upon fetch failure
      console.error('Failed to fetch telemetry from backend:', err);

      // Set user-friendly error message string for network failure
      setError('Unable to reach the backend monitoring service.');

    } finally {

      // Set loading state boolean to false after fetch attempt completes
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

    // Run immediate dashboard data fetch when component mounts
    fetchDashboardData();

    // Establish periodic 5000ms polling interval timer executing fetch routine
    const interval = setInterval(fetchDashboardData, 5000);

    // Return cleanup function clearing the interval timer upon unmount
    return () => clearInterval(interval);

  }, []); // Empty dependency array ensures effect runs only on mount/unmount

  // Extract list of container names or default to empty array if non-existent
  const containerNames = utilization?.containers ? utilization.containers.map(c => c.pod_name) : [];
  
  // Define array of hex color strings assigned to container lines and legends
  const lineColors = ['#38bdf8', '#22c55e', '#eab308', '#ec4899', '#a855f7'];

  // Return JSX structure rendering the full monitoring dashboard layout
  return (
    <div className="dashboard-container"> {/* Parent main wrapper layout container */}

      {/* ---------------------------------------------------------------------- */}
      {/* HEADER SECTION WITH CREATE ACTION BUTTON                               */}
      {/* ---------------------------------------------------------------------- */}
      <header className="dashboard-header"> {/* Header banner layout wrapper */}

        {/* Header title text section container */}
        <div className="header-title">
          <h1>Container Resource Monitoring Dashboard</h1> {/* Main dashboard title */}
          <p>CSI604 Microservices Ecosystem — Live Telemetry & Visual Analytics</p> {/* Subtitle */}
        </div>

        {/* Header action controls wrapper aligning button and health status */}
        <div className="header-actions" style={{ display: 'flex', alignItems: 'center', gap: '1rem' }}>
          
          {/* Action button triggering Create Container Modal view */}
          <button 
            className="btn-primary" 
            onClick={() => setIsCreateModalOpen(true)} // Set create modal visibility to true
            style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', fontWeight: 600 }}
          >
            <span>+</span> Create Container {/* Plus symbol and button label */}
          </button>

          {/* Health indicator badge wrapper element */}
          <div className="health-badge-container">
            {health ? ( // Conditional render checking if health state is available
              <span className={`badge ${health.status === 'UP' ? 'badge-up' : 'badge-degraded'}`}>
                System: {health.status} {/* Render current system status text */}
              </span>
            ) : (
              <span className="badge badge-loading">Connecting...</span> // Placeholder badge
            )}
          </div>

        </div>
      </header>

      {/* Render error banner element if error state contains string text */}
      {error && <div className="error-banner">{error}</div>}

      {/* ---------------------------------------------------------------------- */}
      {/* SUMMARY METRICS GRID SECTION                                           */}
      {/* ---------------------------------------------------------------------- */}
      {utilization && utilization.summary && ( // Conditionally render summary cards if data exists
        <div className="summary-grid"> {/* Grid wrapper for summary metrics cards */}

          {/* Total workloads summary metric card */}
          <div className="card summary-card">
            <h3>Total Workloads</h3> {/* Metric card label */}
            <p className="summary-value">{utilization.summary.total}</p> {/* Total container count */}
          </div>

          {/* Healthy workloads summary metric card */}
          <div className="card summary-card ok-card">
            <h3>Healthy (OK)</h3> {/* Metric card label */}
            <p className="summary-value">{utilization.summary.ok}</p> {/* Healthy count */}
          </div>

          {/* Warning state workloads summary metric card */}
          <div className="card summary-card warning-card">
            <h3>Warning</h3> {/* Metric card label */}
            <p className="summary-value">{utilization.summary.warning}</p> {/* Warning count */}
          </div>

          {/* Critical breach workloads summary metric card */}
          <div className="card summary-card critical-card">
            <h3>Critical</h3> {/* Metric card label */}
            <p className="summary-value">{utilization.summary.critical}</p> {/* Critical count */}
          </div>

        </div>
      )}

      {/* ---------------------------------------------------------------------- */}
      {/* GRAPHS SECTION WITH SIDE LEGEND KEYS                                   */}
      {/* ---------------------------------------------------------------------- */}
      <div className="graphs-grid"> {/* Responsive two-column grid wrapper for line charts */}

        {/* --- CPU UTILIZATION GRAPH CARD --- */}
        <div className="card graph-card"> {/* Card container for CPU line chart */}
          <h2>CPU Utilization Over Time (%)</h2> {/* Chart title heading */}
          
          {/* Flex wrapper holding SVG chart area alongside custom side legend */}
          <div className="chart-container-with-legend">
            
            {/* SVG line chart responsive container wrapper */}
            <div className="chart-wrapper">
              <ResponsiveContainer width="100%" height={240}> {/* Responsive chart dimensions */}
                <LineChart data={history}> {/* Bind historical data array to LineChart */}
                  <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.05)" /> {/* Chart grid lines */}
                  <XAxis dataKey="time" stroke="#94a3b8" fontSize={11} /> {/* Time axis configuration */}
                  <YAxis stroke="#94a3b8" domain={[0, 10]} fontSize={11} tickCount={10} /> {/* Percentage Y axis */}
                  <Tooltip contentStyle={{ background: '#1e293b', border: '1px solid rgba(255,255,255,0.1)', borderRadius: '8px' }} /> {/* Hover tooltip */}
                  {containerNames.map((name, idx) => ( // Render Line component for each active container
                    <Line 
                      key={name} // Unique element key
                      type="monotone" // Curve interpolation type
                      dataKey={`${name}_cpu`} // Dynamic metric property key
                      name={name} // Container display name
                      stroke={lineColors[idx % lineColors.length]} // Dynamic line color assignment
                      strokeWidth={2} // Line thickness
                      dot={false} // Disable data point dots
                    />
                  ))}
                </LineChart>
              </ResponsiveContainer>
            </div>

            {/* Custom Side Legend Key container mapping container names to line colors */}
            <div className="chart-legend">
              <h4>Containers</h4> {/* Legend section header */}
              {containerNames.map((name, idx) => ( // Loop to map container names to key rows
                <div key={name} className="legend-item"> {/* Legend row item */}
                  <span className="legend-color-box" style={{ backgroundColor: lineColors[idx % lineColors.length] }}></span> {/* Color box key */}
                  <span className="legend-text" title={name}>{name}</span> {/* Container name label */}
                </div>
              ))}
            </div>

          </div>
        </div>

        {/* --- MEMORY UTILIZATION GRAPH CARD --- */}
        <div className="card graph-card"> {/* Card container for RAM line chart */}
          <h2>Memory Utilization Over Time (%)</h2> {/* Chart title heading */}
          
          {/* Flex wrapper holding SVG chart area alongside custom side legend */}
          <div className="chart-container-with-legend">
            
            {/* SVG line chart responsive container wrapper */}
            <div className="chart-wrapper">
              <ResponsiveContainer width="100%" height={240}> {/* Responsive chart dimensions */}
                <LineChart data={history}> {/* Bind historical data array to LineChart */}
                  <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.05)" /> {/* Chart grid lines */}
                  <XAxis dataKey="time" stroke="#94a3b8" fontSize={11} /> {/* Time axis configuration */}
                  <YAxis stroke="#94a3b8" domain={[0, 10]} fontSize={11} tickCount={10} /> {/* Percentage Y axis */}
                  <Tooltip contentStyle={{ background: '#1e293b', border: '1px solid rgba(255,255,255,0.1)', borderRadius: '8px' }} /> {/* Hover tooltip */}
                  {containerNames.map((name, idx) => ( // Render Line component for each active container
                    <Line 
                      key={name} // Unique element key
                      type="monotone" // Curve interpolation type
                      dataKey={`${name}_mem`} // Dynamic metric property key
                      name={name} // Container display name
                      stroke={lineColors[(idx + 2) % lineColors.length]} // Offset line color assignment
                      strokeWidth={2} // Line thickness
                      dot={false} // Disable data point dots
                    />
                  ))}
                </LineChart>
              </ResponsiveContainer>
            </div>

            {/* Custom Side Legend Key container mapping container names to line colors */}
            <div className="chart-legend">
              <h4>Containers</h4> {/* Legend section header */}
              {containerNames.map((name, idx) => ( // Loop to map container names to key rows
                <div key={name} className="legend-item"> {/* Legend row item */}
                  <span className="legend-color-box" style={{ backgroundColor: lineColors[(idx + 2) % lineColors.length] }}></span> {/* Color box key */}
                  <span className="legend-text" title={name}>{name}</span> {/* Container name label */}
                </div>
              ))}
            </div>

          </div>
        </div>

      </div>

      {/* ---------------------------------------------------------------------- */}
      {/* LIVE CONTAINER TELEMETRY MATRIX TABLE                                  */}
      {/* ---------------------------------------------------------------------- */}
      <div className="card table-card" style={{ marginTop: '2rem' }}> {/* Table section card */}
        <h2>Live Container Telemetry Matrix</h2> {/* Section header title */}
        
        {loading && !utilization ? ( // Conditionally render loading state text while initial fetch runs
          <p className="loading-text">Loading telemetry stream...</p>
        ) : utilization && utilization.containers.length > 0 ? ( // Render telemetry table if records exist
          <div className="table-responsive"> {/* Horizontal scroll wrapper */}
            <table className="telemetry-table"> {/* Main telemetry table */}
              <thead>
                <tr>
                  <th>Container Name</th> {/* Table column header */}
                  <th>CPU Usage</th> {/* Table column header */}
                  <th>Memory Working Set</th> {/* Table column header */}
                  <th>Memory Limit</th> {/* Table column header */}
                  <th>RAM Usage %</th> {/* Table column header */}
                  <th>Status</th> {/* Table column header */}
                </tr>
              </thead>
              <tbody>
                {/* Map over container metrics array to populate table rows */}
                {utilization.containers.map((container, index) => (
                  <tr 
                    key={index} // Unique loop element key
                    onClick={() => setSelectedContainer(container.pod_name)} // Set selected container on click
                    className={selectedContainer === container.pod_name ? 'selected-row' : ''} // Highlight active row
                    style={{ cursor: 'pointer' }} // Display pointer cursor on row hover
                    title="Click container to manage enforcement policies" // Hover tooltip guidance
                  >
                    <td className="font-mono">{container.pod_name}</td> {/* Monospaced container pod name */}
                    <td>{container.cpu_usage_percent.toFixed(1)}%</td> {/* Formatted CPU percentage */}
                    <td>{container.memory_usage_mib} MiB</td> {/* Current memory usage working set */}
                    <td>{container.memory_limit_mib}</td> {/* Total allocated RAM limit */}
                    <td>{container.memory_usage_percent.toFixed(1)}%</td> {/* Formatted memory percentage */}
                    <td>
                      {/* Status indicator pill with dynamic health CSS class */}
                      <span className={`status-pill status-${container.status}`}>
                        {container.status.toUpperCase()} {/* Uppercase status label */}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="no-data">No active containers found.</p> // Empty data fallback text
        )}
      </div>

      {/* ---------------------------------------------------------------------- */}
      {/* CONTAINER MANAGEMENT POLICIES & ENFORCEMENT AUDIT SECTION              */}
      {/* ---------------------------------------------------------------------- */}
      <PolicyAuditSection 
        selectedContainer={selectedContainer} // Pass currently selected container state prop
        onClearSelection={() => setSelectedContainer(null)} // Callback to reset selected container state
      />

      {/* ---------------------------------------------------------------------- */}
      {/* MODALS & EVALUATION SECTIONS                                           */}
      {/* ---------------------------------------------------------------------- */}
      <CreateContainerForm 
        isOpen={isCreateModalOpen} // Pass modal open visibility state
        onClose={() => setIsCreateModalOpen(false)} // Callback to close creation modal
        onContainerCreated={fetchDashboardData} // Callback to trigger dashboard refresh after creation
      />

      {/* Embedded benchmark evaluation and stress testing analytics section component */}
      <AnalyticsSection />

    </div>
  );
}