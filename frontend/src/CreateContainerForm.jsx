/**
 * ==============================================================================
 * COMPONENT: Create Container & Resource Limit Configurator (`CreateContainerForm.jsx`)
 * ==============================================================================
 * Description:
 *   Modal component implementing Use Case 1 (Configure Limit) and Use Case 2
 *   (Create Container). Validates numerical inputs, verifies non-zero/positive
 *   bounds, calculates Docker resource constraints (Memory bytes & CPU cores),
 *   and submits container provisioning requests to the Orchestration Service.
 * ==============================================================================
 */

// Import the React library and useState hook to manage component state and JSX rendering
import React, { useState } from 'react';

// Define the constant base URL string pointing to the backend Node.js Express API gateway
const API_BASE_URL = 'http://localhost:3000';

// Export the default functional component receiving modal open state, close callback, and refresh callback
export default function CreateContainerForm({ isOpen, onClose, onContainerCreated }) {

  // Initialize form state object using useState hook with default container input values
  const [formData, setFormData] = useState({
    name: '',            // String property for container identifier name
    image: 'alpine',     // String property for default lightweight testing Docker image
    cpuCores: '0.50',    // String property for target CPU core limit allocation
    memoryMiB: '256',    // String property for target RAM memory capacity limit in MiB
    cmd: 'sleep 3600',   // String property for container start command to keep it alive
  });

  // Initialize state boolean to track API submission progress and disable buttons
  const [submitting, setSubmitting] = useState(false);

  // Initialize state string to hold and display validation errors or API failure messages
  const [errorMessage, setErrorMessage] = useState(null);

  // Initialize state string to hold and display successful container provisioning messages
  const [successMessage, setSuccessMessage] = useState(null);

  // Guard clause: if isOpen prop is false, return null to render nothing in the DOM
  if (!isOpen) return null;

  // Define input change handler function triggered when user modifies form fields
  const handleChange = (e) => {
    
    // Destructure name and value properties from the triggering input element event target
    const { name, value } = e.target;
    
    // Update form state by spreading previous values and overriding the specific modified field
    setFormData((prev) => ({ ...prev, [name]: value }));
    
    // Clear any active error message state as soon as the user types new input
    setErrorMessage(null);
  };

  // Define asynchronous form submission handler function triggered on form submit
  const handleSubmit = async (e) => {
    
    // Prevent default browser page refresh behavior on form submission
    e.preventDefault();
    
    // Reset error message state to null prior to running validation checks
    setErrorMessage(null);
    
    // Reset success message state to null prior to running validation checks
    setSuccessMessage(null);

    // Parse CPU cores input string value into a floating-point number
    const cpu = parseFloat(formData.cpuCores);
    
    // Parse memory MiB input string value into an integer base 10
    const mem = parseInt(formData.memoryMiB, 10);

    // Validate that container name and Docker image fields are not empty or whitespace-only
    if (!formData.name.trim() || !formData.image.trim()) {
      
      // Set error message state if required string fields are blank
      setErrorMessage('Container name and Docker image name are required.');
      
      // Exit out of handleSubmit execution early
      return;
    }

    // Validate that parsed CPU value is not NaN and is strictly greater than zero
    if (isNaN(cpu) || cpu <= 0) {
      
      // Set error message state for invalid non-positive CPU core inputs
      setErrorMessage('Requested inputs are non-numerical, zero, or negative values. Please specify positive CPU cores.');
      
      // Exit out of handleSubmit execution early
      return;
    }

    // Validate that parsed memory value is not NaN and is strictly greater than zero
    if (isNaN(mem) || mem <= 0) {
      
      // Set error message state for invalid non-positive RAM capacity inputs
      setErrorMessage('Requested inputs are non-numerical, zero, or negative values. Please specify positive RAM capacity (MiB).');
      
      // Exit out of handleSubmit execution early
      return;
    }

    // Set submitting state boolean to true to lock input fields and display loading state
    setSubmitting(true);

    // Wrap the network request inside a try block to handle fetch exceptions safely
    try {
      
      // Construct the backend-compatible payload object mapping form fields to exact API expectations
      const payload = {
        name: formData.name.trim(),            // Trim whitespace from container name string
        image: formData.image.trim(),          // Trim whitespace from Docker image string
        cpu_limit: cpu,                        // Assign numerical CPU core limit float
        memory_limit_bytes: mem * 1048576,     // Convert RAM from MiB to exact bytes (1 MiB = 1048576 bytes)
        cmd: formData.cmd.trim() || undefined  // Assign command string or undefined if empty
      };

      // Send HTTP POST request to the backend container provisioning API endpoint
      const response = await fetch(`${API_BASE_URL}/containers/container`, {
        method: 'POST',                          // Specify HTTP method as POST
        headers: { 'Content-Type': 'application/json' }, // Set header content type to JSON
        body: JSON.stringify(payload),           // Convert payload object into JSON string format
      });

      // Parse the incoming JSON response data returned from the server gateway
      const result = await response.json();

      // Check if the HTTP response status code indicates success (2xx range)
      if (response.ok) {
        
        // Set success message state string indicating container was successfully deployed
        setSuccessMessage(`Container "${formData.name}" created and deployed successfully!`);
        
        // Initiate a 1200 millisecond timer before closing modal and refreshing dashboard data
        setTimeout(() => {
          
          // Safely execute parent callback function to refresh dashboard metrics data if provided
          onContainerCreated && onContainerCreated();
          
          // Execute parent onClose callback function to close the modal dialog window
          onClose();
          
        }, 1200); // 1200ms delay gives user time to read success banner message
        
      } else {
        
        // Check if server returned 503 Service Unavailable due to critical host system freeze state
        if (response.status === 503 && result.error && result.error.includes('System frozen')) {
          
          // Set specific error message for system freeze resource exhaustion block
          setErrorMessage('System frozen: host memory is critical, new container creation is blocked');
          
        } else {
          
          // Set general error message from backend response object or fallback text
          setErrorMessage(result.error || 'Failed to create container.');
          
        }
      }
      
    } catch (err) {
      
      // Catch and log network connectivity failure errors to the browser developer console
      console.error('Error creating container:', err);
      
      // Set user-friendly error message string for network connection failure
      setErrorMessage('Network failure: Unable to connect to the Orchestration API service.');
      
    } finally {
      
      // Reset submitting state boolean back to false to re-enable form controls and buttons
      setSubmitting(false);
      
    }
  };

  // Return JSX markup rendering the modal dialog overlay, card container, and form
  return (
    <div className="modal-overlay"> {/* Fixed background blur overlay wrapper element */}
      <div className="modal-content card"> {/* Inner modal card container element */}
        
        {/* Modal header section containing title heading and close button */}
        <div className="modal-header">
          <h2>Configure & Provision Container</h2> {/* Modal title text heading */}
          <button className="close-btn" onClick={onClose}>&times;</button> {/* Close 'X' button triggering onClose */}
        </div>

        {/* Conditionally render error banner div if errorMessage state contains a value */}
        {errorMessage && <div className="error-banner">{errorMessage}</div>}
        
        {/* Conditionally render success banner div if successMessage state contains a value */}
        {successMessage && <div className="success-banner">{successMessage}</div>}

        {/* Container resource configuration form element binding onSubmit handler */}
        <form onSubmit={handleSubmit} className="container-form">
          
          {/* Form group wrapper container for container identifier name field */}
          <div className="form-group">
            <label htmlFor="name">Container Identifier / Name</label> {/* Field label element */}
            <input
              type="text"                  // Standard text input type
              id="name"                    // Element ID matching label htmlFor attribute
              name="name"                  // State property name mapping string
              placeholder="e.g., worker-service-1" // Example input placeholder text
              value={formData.name}        // Controlled input bound to state object
              onChange={handleChange}      // Change handler function reference
              disabled={submitting}        // Disable input when submitting is true
              required                     // HTML5 required validation attribute
            />
          </div>

          {/* Form group wrapper container for Docker image string field */}
          <div className="form-group">
            <label htmlFor="image">Docker Image</label> {/* Field label element */}
            <input
              type="text"                  // Standard text input type
              id="image"                   // Element ID matching label htmlFor attribute
              name="image"                 // State property name mapping string
              placeholder="e.g., alpine, nginx:latest" // Example input placeholder text
              value={formData.image}       // Controlled input bound to state object
              onChange={handleChange}      // Change handler function reference
              disabled={submitting}        // Disable input when submitting is true
              required                     // HTML5 required validation attribute
            />
          </div>

          {/* Fieldset wrapper grouping Use Case 1 resource boundary configuration inputs */}
          <fieldset className="resource-fieldset">
            <legend>Resource Boundaries (Use Case 1)</legend> {/* Fieldset legend title */}

            {/* Grid container row element aligning numerical inputs side by side */}
            <div className="form-row">
              
              {/* Form group wrapper container for target CPU limit cores input */}
              <div className="form-group">
                <label htmlFor="cpuCores">Target CPU Limit (Cores)</label> {/* Field label */}
                <input
                  type="number"              // Number input type for numeric limits
                  step="0.05"                // Increment step size for decimal cores
                  min="0.1"                  // Minimum allowed CPU core value
                  max="16"                   // Maximum allowed CPU core value
                  id="cpuCores"              // Element ID attribute
                  name="cpuCores"            // State property name mapping string
                  value={formData.cpuCores}  // Controlled input bound to state object
                  onChange={handleChange}    // Change handler function reference
                  disabled={submitting}      // Disable input when submitting is true
                  required                   // HTML5 required validation attribute
                />
                <small className="input-hint">e.g., 0.50 = 500 millicores</small> {/* Helper hint text */}
              </div>

              {/* Form group wrapper container for RAM memory capacity limit input */}
              <div className="form-group">
                <label htmlFor="memoryMiB">RAM Capacity Limit (MiB)</label> {/* Field label */}
                <input
                  type="number"              // Number input type for numeric memory
                  step="16"                  // Increment step size for MiB blocks
                  min="32"                   // Minimum allowed RAM MiB value
                  max="32768"                // Maximum allowed RAM MiB value
                  id="memoryMiB"             // Element ID attribute
                  name="memoryMiB"           // State property name mapping string
                  value={formData.memoryMiB} // Controlled input bound to state object
                  onChange={handleChange}    // Change handler function reference
                  disabled={submitting}      // Disable input when submitting is true
                  required                   // HTML5 required validation attribute
                />
                <small className="input-hint">e.g., 256 = 256 Megabytes</small> {/* Helper hint text */}
              </div>

            </div>
          </fieldset>

          {/* Form group wrapper container for container entrypoint command input */}
          <div className="form-group">
            <label htmlFor="cmd">Entrypoint Command (Recommended for testing)</label> {/* Field label */}
            <input
              type="text"                // Standard text input type
              id="cmd"                   // Element ID attribute
              name="cmd"                 // State property name mapping string
              placeholder="e.g., sleep 3600" // Example input placeholder text
              value={formData.cmd}       // Controlled input bound to state object
              onChange={handleChange}    // Change handler function reference
              disabled={submitting}      // Disable input when submitting is true
            />
            <small className="input-hint">Keeps lightweight containers running so they appear on the telemetry matrix.</small> {/* Helper hint text */}
          </div>

          {/* Modal action buttons container footer wrapper element */}
          <div className="modal-actions">
            
            {/* Cancel button to close modal without submitting */}
            <button type="button" className="btn-secondary" onClick={onClose} disabled={submitting}>
              Cancel
            </button>
            
            {/* Submit button to provision container with dynamic loading text */}
            <button type="submit" className="btn-primary" disabled={submitting}>
              {submitting ? 'Deploying...' : 'Provision Container'}
            </button>

          </div>

        </form>
      </div>
    </div>
  );
}