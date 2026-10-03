/**
 * ==============================================================================
 * SERVICE MODULE: Monitoring Service - Real-Time Telemetry Stream (WebSocket)
 * ==============================================================================
 * Path: src/services/monitoring_service/websocket/stream.js
 * Author: Archie
 * Description:
 *   Implements a WebSocket server to provide real-time telemetry streaming of
 *   container CPU and memory metrics, as well as alert flags for automated
 *   scaling and health monitoring. Designed for low-latency updates to client
 *   dashboards and monitoring interfaces.
 *
 * Open API / Swagger Specification Reference:
 *   - Route: WS /ws/metrics/stream
 *   - Service Tag: WebSockets
 *
 * Instructions for Teammates:
 *   1. HTTP Upgrade Handling in `server.js`:
 *      const { setupWebSocket } = require('./services/monitoring_service/websocket/stream');
 *      const server = http.createServer(app);
 *      setupWebSocket(server);
 *
 *   2. Client Connection Format:
 *      ws://localhost:3000/ws/metrics/stream?interval_ms=1000
 *
 * ==============================================================================
 */

// Import the WebSocketServer class and WebSocket connection states from the 'ws' package
const { WebSocketServer, WebSocket } = require('ws');

// Import Node.js native URL parser module to inspect query parameters during handshake
const { URL } = require('url');

/**
 * Attaches the WebSocket server engine to an existing HTTP server instance.
 *
 * @param {import('http').Server} server - The global Node.js HTTP server instance initialized in server.js.
 */
function setupWebSocket(server) {
  // ----------------------------------------------------------------------------
  // STEP 1: INITIALIZATION
  // ----------------------------------------------------------------------------
  // Create a WebSocket server instance. Setting `noServer: true` prevents it from 
  // binding to its own TCP port. Instead, it piggybacks on the existing HTTP server.
  const wss = new WebSocketServer({ noServer: true });

  // ----------------------------------------------------------------------------
  // STEP 2: HTTP UPGRADE HANDLING (HANDSHAKE)
  // ----------------------------------------------------------------------------
  // Listen for HTTP 'upgrade' requests (clients switching protocol from http:// to ws://)
  server.on('upgrade', (request, socket, head) => {
    // Parse the requested URL pathname (e.g., extracts '/ws/metrics/stream')
    const { pathname } = new URL(request.url, `http://${request.headers.host}`);

    // Verify if the incoming connection request matches our designated streaming route
    if (pathname === '/ws/metrics/stream') {
      // Complete the WebSocket protocol upgrade handshake and emit the 'connection' event
      wss.handleUpgrade(request, socket, head, (ws) => {
        wss.emit('connection', ws, request);
      });
    } else {
      // Reject and close sockets requesting unrecognized WebSocket routes
      socket.destroy();
    }
  });

  // ----------------------------------------------------------------------------
  // STEP 3: CONNECTION EVENT & TELEMETRY STREAMING
  // ----------------------------------------------------------------------------
  // Triggered whenever a client successfully upgrades and establishes a WebSocket connection
  wss.on('connection', (ws, request) => {
    // Extract query parameters attached to the client's connection URL (e.g., ?interval_ms=1000)
    const urlParams = new URL(request.url, `http://${request.headers.host}`).searchParams;
    
    // Parse desired stream interval speed in milliseconds (defaults to 1000ms / 1 sec)
    const intervalMs = parseInt(urlParams.get('interval_ms') || '1000', 10);

    console.log(`[WS Monitoring] Client connected. Streaming telemetry every ${intervalMs}ms`);

    // Setup a recurring interval loop to push telemetry frames to the connected client
    const timer = setInterval(() => {
      // Ensure the socket connection is active before attempting to push data
      if (ws.readyState === WebSocket.OPEN) {
        // Construct the telemetry JSON payload conforming to our OpenAPI 3.0 stream schema
        const frame = {
          event_type: 'telemetry_update',
          timestamp: new Date().toISOString(),
          data: {
            container_id: 'c1a2b3c4d5',
            // Generate pseudo-random CPU usage percentage between 70.0% and 90.0% for mock testing
            cpu_usage_percent: Number((70 + Math.random() * 20).toFixed(1)),
            ram_usage_bytes: 1048576000,
            ram_limit_bytes: 1073741824,
            oom_warning_flag: true
          }
        };

        // Serialize the JSON object to string and send down the socket pipe
        ws.send(JSON.stringify(frame));
      }
    }, intervalMs);

    // --------------------------------------------------------------------------
    // STEP 4: CLEANUP & ERROR HANDLING
    // --------------------------------------------------------------------------
    // Triggered when client closes connection or network drops
    ws.on('close', () => {
      console.log('[WS Monitoring] Client disconnected.');
      // Stop the periodic timer interval to prevent memory leaks and orphaned background loops
      clearInterval(timer);
    });

    // Handle unexpected network errors or socket crashes gracefully
    ws.on('error', (err) => {
      console.error('[WS Monitoring] Socket error:', err.message);
      // Ensure interval is cleared if an unhandled socket error takes down the connection
      clearInterval(timer);
    });
  });
}

// Export the function so server.js can bind it to the HTTP server
module.exports = { setupWebSocket };