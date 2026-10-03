<div align="center">

# Container-Based Resource Management System

**Monitor containers in real time, enforce resource policies automatically, and keep your host stable.**

![Node.js](https://img.shields.io/badge/Node.js-18%2B-339933?logo=node.js&logoColor=white)
![Docker](https://img.shields.io/badge/Docker-ready-2496ED?logo=docker&logoColor=white)
![Kubernetes](https://img.shields.io/badge/Kubernetes-compatible-326CE5?logo=kubernetes&logoColor=white)
![Prometheus](https://img.shields.io/badge/Prometheus-metrics-E6522C?logo=prometheus&logoColor=white)
![Architecture](https://img.shields.io/badge/architecture-microservices-blue)

*CSI604: Advanced Operating Systems, University of Botswana*

</div>

---

## Table of Contents

- [Overview](#overview)
- [Key Features](#key-features)
- [Architecture](#architecture)
- [Services](#services)
- [Resource Policies](#resource-policies)
- [Getting Started](#getting-started)
- [Configuration](#configuration)
- [API Reference](#api-reference)
- [Testing the System](#testing-the-system)
- [Project Structure](#project-structure)
- [Roadmap](#roadmap)
- [Team](#team)
- [Acknowledgements](#acknowledgements)

---

## Overview

Containers share the CPU and memory of one host. When a container runs out of memory it is killed (`OOMKilled`), and when one container consumes too much, every other workload on the host suffers.

This project is a **closed-loop resource manager** for containerised workloads. It continuously measures how much CPU and RAM every container uses, compares the numbers against configurable policies, and decides whether a container should get more resources, fewer resources, or be throttled to protect the host.

```
Measure  ->  Evaluate policies  ->  Decide  ->  Enforce  ->  Measure again
```

The system is built as four independent microservices so each part can be developed, tested and scaled on its own.

## Key Features

- **Real-time telemetry:** CPU, memory and resource-limit data collected by cAdvisor and aggregated by Prometheus, exposed over REST and WebSocket.
- **Per-container threshold policy:** scales a container's memory up before it crashes, and scales it back down when it sits idle.
- **Host-wide guardrail policy:** freezes all scale-up requests and throttles or evicts low-priority containers when the host itself runs low on memory.
- **Safe by design:** consecutive-breach detection, cooldown timers and a wide gap between scale-up and scale-down thresholds prevent flapping on short spikes.
- **Policies as data:** every rule lives in one validated `policies.json` file and can be read or updated at runtime over REST, with no code changes.
- **Separation of concerns:** the Resource Management Service only *decides*. The Orchestration Service *enforces*. Every decision is logged and auditable.
- **Protected workloads:** critical containers (monitoring stack, backend, dashboard) are never throttled or terminated.

## Architecture

The system follows a microservice architecture made up of four services.

```mermaid
flowchart LR
    Admin([Systems Administrator]) --> UI[Dashboard UI Service]

    subgraph Telemetry
        CA[cAdvisor] --> PR[Prometheus]
    end

    PR --> MON[Monitoring Service]
    MON -->|CPU / Memory / Health| RM[Resource Management Service]
    MON -->|Live metrics| UI
    RM -->|Decisions| ORCH[Orchestration Service]
    ORCH -->|Create / update / stop| DOCKER[(Docker / Kubernetes)]
    DOCKER -.->|container stats| CA
    RM -.->|read only| UI
```

### Control loop

Every scrape interval (15 seconds by default), the Resource Management Service runs this cycle:

```mermaid
sequenceDiagram
    participant RM as Resource Management
    participant MON as Monitoring Service
    participant ORCH as Orchestration Service

    loop every scrapeIntervalSeconds
        RM->>MON: GET /metrics/health
        alt Monitoring is DEGRADED
            RM-->>RM: skip this cycle
        else Monitoring is UP
            RM->>MON: GET /metrics/cpu
            RM->>MON: GET /metrics/memory
            RM-->>RM: evaluate Rule B (host), then Rule A (per container)
            RM->>ORCH: decisions (push) or GET /resource/decisions (pull)
            ORCH-->>ORCH: apply limits / throttle / stop
        end
    end
```

## Services

| Service | Responsibility | Status |
|---|---|---|
| **Monitoring Service** | Reads cAdvisor and Prometheus data and serves CPU, memory, limits, utilization and health over REST and WebSocket. | Implemented |
| **Resource Management Service** | Evaluates policies against live metrics and produces scaling, throttling and eviction decisions. | Implemented |
| **Orchestration Service** | Creates containers and pods through Docker and Kubernetes, and enforces the decisions it receives. | In development |
| **Dashboard UI Service** | Read-only system overview for the administrator: metrics, alerts and container configuration. | In development |

## Resource Policies

All policies are stored in [`backend/src/resourceManagement/policies.json`](backend/src/resourceManagement/policies.json).

### Rule A: Per-container threshold policy

Triggers when a container's CPU or memory stays above **90%** of its assigned limit for **N consecutive scrape intervals** (default 3, so about 45 seconds).

| Condition | Automated remediation |
|---|---|
| Memory above 90% | Increase the memory limit by the larger of **256 MiB** or **20%**, up to a maximum quota. Prevents `OOMKilled`. |
| Memory below 35% for 8 intervals | Decrease the limit by the same step, never below the minimum or below current usage plus 25% headroom. |
| CPU above 90% | Increase the CPU quota by a fixed step, up to a maximum number of cores. |

A **cooldown** (60 seconds by default) follows every change so a container cannot bounce between sizes.

### Rule B: Host-wide aggregate policy

Triggers when the **sum of memory used by all running containers exceeds 98%** of total host RAM.

| Stage | Action |
|---|---|
| 1. Freeze | Block every scale-up request from Rule A (`BLOCKED`). |
| 2. Throttle | Reduce the CPU of all non-critical containers to a baseline. |
| 3. Evict | If the host stays above the limit, terminate the lowest-priority container, one at a time. |
| Recovery | Once host memory drops below 90%, the freeze is lifted. |

Containers listed in `protectedContainers` are never throttled or terminated. Rule B always overrides Rule A.

### Policy file

```json
{
  "scrapeIntervalSeconds": 15,
  "ruleA": {
    "enabled": true,
    "consecutiveBreaches": 3,
    "cooldownSeconds": 60,
    "memory": {
      "scaleUpAbovePercent": 90,
      "scaleDownBelowPercent": 35,
      "stepMiB": 256,
      "stepPercent": 20,
      "minMiB": 128,
      "maxMiB": 2048
    },
    "cpu": { "scaleUpAbovePercent": 90, "stepCores": 0.25, "maxCores": 4 }
  },
  "ruleB": {
    "enabled": true,
    "hostMemoryLimitPercent": 98,
    "recoverBelowPercent": 90,
    "baselineCpuCores": 0.25,
    "protectedContainers": ["prometheus", "cadvisor", "backend", "dashboard"],
    "priorities": { "worker-1": 1, "batch-job": 0 }
  }
}
```

The full file contains a few more tuning fields. Policy updates are validated before they are saved (for example, the scale-down threshold must stay below the scale-up threshold).

## Getting Started

### Prerequisites

- [Node.js](https://nodejs.org/) **18 or newer** (the Resource Management Service uses the built-in `fetch`)
- [Docker](https://www.docker.com/) and Docker Compose

### 1. Clone the repository

```bash
git clone <your-repository-url>
cd Container-Based-Resource-Management-System
```

### 2. Start the telemetry stack

This starts cAdvisor and Prometheus.

```bash
docker compose up -d
```

| Component | URL |
|---|---|
| cAdvisor | http://localhost:8080 |
| Prometheus | http://localhost:9090 |

### 3. Configure the backend

```bash
cd backend
npm install
cp .env.example .env      # on Windows PowerShell: copy .env.example .env
```

### 4. Run the backend

```bash
node src/server.js
# or, with auto-reload during development
npx nodemon src/server.js
```

You should see a startup banner followed by:

```
[RM] Resource manager started, interval 15s
```

### 5. Verify it works

Open these in your browser:

| URL | Expected result |
|---|---|
| http://localhost:3000/metrics/health | `"status":"UP"` |
| http://localhost:3000/metrics/memory | Your running containers and their usage |
| http://localhost:3000/resource/status | `"running":true` and a `lastCycle` that updates every 15 seconds |
| http://localhost:3000/resource/policies | The active policies |

## Configuration

Environment variables are read from `backend/.env`.

| Variable | Default | Description |
|---|---|---|
| `PORT` | `3000` | Port for the REST API and WebSocket server |
| `PROMETHEUS_URL` | `http://localhost:9090` | Prometheus server used for PromQL queries |
| `CADVISOR_URL` | `http://localhost:8080` | cAdvisor, used for health checks |
| `MONITORING_URL` | `http://localhost:3000` | Where the Resource Management Service reaches the Monitoring Service. Must match `PORT`. |
| `ORCHESTRATION_URL` | *(unset)* | Optional. If set, each decision is also `POST`ed to this endpoint. |

## API Reference

### Monitoring Service

| Method | Endpoint | Description |
|---|---|---|
| `GET` | `/metrics/cpu?pod_name=` | Per-container CPU usage and baseline flag |
| `GET` | `/metrics/memory` | Working-set memory, limits and OOM flags |
| `GET` | `/metrics/limits?pod_name=` | Configured CPU (millicores) and RAM (MiB) limits |
| `GET` | `/metrics/utilization?warning=&critical=` | Combined CPU and RAM view with warning and critical status |
| `GET` | `/metrics/health` | `200 UP` or `503 DEGRADED` for the Prometheus and cAdvisor stack |
| `WS` | `/ws/metrics/stream` | Live metrics stream |

### Resource Management Service

| Method | Endpoint | Description |
|---|---|---|
| `GET` | `/resource/policies` | Read the active policies |
| `PUT` | `/resource/policies` | Validate and save new policies to `policies.json` |
| `GET` | `/resource/status` | Loop state, host freeze flag and recent decisions |
| `GET` | `/resource/decisions?since=<id>` | Decisions newer than `id`, for the Orchestration Service to poll |

### Decision types

Each decision is a JSON object with an `id`, a timestamp, a `type` and a `reason`.

| `type` | Meaning | Orchestration must |
|---|---|---|
| `SET_MEMORY` | Resize memory | Set the container's memory limit to `mib` |
| `INCREASE_CPU` | Add CPU | Add `addCores` to its CPU limit, capped at `maxCores` |
| `THROTTLE_CPU` | Host guardrail | Set the container's CPU limit to `cores` |
| `TERMINATE` | Host guardrail | Stop the container `name` |
| `FREEZE` / `UNFREEZE` | Host state change | Refuse (or resume) all scale-up while frozen |
| `BLOCKED` / `ALERT` | Informational | Show on the dashboard |

Example:

```json
{
  "id": 7,
  "at": "2026-10-03T09:14:22.101Z",
  "type": "SET_MEMORY",
  "name": "stress-test",
  "mib": 512,
  "reason": "memory 93.8% > 90%",
  "delivery": "queued"
}
```

## Testing the System

Start a container that uses about 94% of its memory limit:

```bash
docker run -d --name stress-test --memory 256m --memory-swap 256m \
  polinux/stress stress --vm 1 --vm-bytes 240M --vm-hang 0
```

After roughly one minute (3 breaches at 15 seconds), the terminal prints a decision and it appears at `/resource/decisions`:

```
[RM] decision: {"type":"SET_MEMORY","name":"stress-test","mib":512,...}
```

Clean up afterwards:

```bash
docker rm -f stress-test
```

To test Rule B safely, send a temporary policy with a very low `hostMemoryLimitPercent` (for example `5`) through `PUT /resource/policies`, watch the `FREEZE`, `THROTTLE_CPU` and `BLOCKED` decisions, then restore the real values.

## Project Structure

```
.
├── docker-compose.yml                 # cAdvisor and Prometheus
├── backend/
│   ├── .env.example                   # environment template
│   └── src/
│       ├── server.js                  # entrypoint: mounts services, starts the loop
│       ├── services/
│       │   └── monitoring_service/
│       │       ├── prometheusClient.js
│       │       ├── routes/metrics.js  # REST endpoints
│       │       └── websocket/stream.js
│       └── resourceManagement/
│           ├── policies.json          # the rules (single source of truth)
│           ├── policyStore.js         # load, validate and save policies
│           ├── policyEngine.js        # Rule A and Rule B evaluation
│           ├── metricsClient.js       # fetch() client for the Monitoring Service
│           ├── resource.js            # control loop and decision log
│           └── resourceRoutes.js      # /resource/* REST endpoints
└── docs/                              # design documentation
```

## Roadmap

- [x] Real-time CPU and memory monitoring over REST and WebSocket
- [x] Per-container threshold policy (Rule A)
- [x] Host-wide aggregate policy (Rule B)
- [x] Runtime-editable, validated policies
- [ ] Orchestration Service enforcement of decisions
- [ ] Dashboard UI with live charts, alerts and policy editor
- [ ] Horizontal scale-out for CPU pressure (`docker compose --scale` / `kubectl scale`)
- [ ] Persistent decision history
- [ ] Authentication on the policy API

## Team

Built by Group 6 for **CSI604: Advanced Operating Systems**, School of Computer, Mathematics & Statistics Science, Faculty of Natural and Applied Sciences, University of Botswana.

| Member | Contribution |
|---|---|
| **Kgosi Philip Zilwa** | Orchestration Service |
| **Phazha Chakalisa** | Resource Management Service |
| **Archibald Mareme** | Monitoring Service |
| **Keletso Joy Ditlhotlhole** | Design and documentation |
| **Kagiso Mpopang** | Design and documentation |
 
**Lecturer:** Dr Diallo Bassoma

## Acknowledgements

Built with [Node.js](https://nodejs.org/), [Express](https://expressjs.com/), [Docker](https://www.docker.com/), [Kubernetes](https://kubernetes.io/), [Prometheus](https://prometheus.io/) and [cAdvisor](https://github.com/google/cadvisor).

---

<div align="center">
This project was developed for academic purposes.
</div>
