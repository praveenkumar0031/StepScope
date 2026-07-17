# 🏗️ StepScope Architecture

> **Visualize, Debug, and Understand Your CI Pipeline Before You Push.**

---

# Overview

StepScope is a local-first CI/CD pipeline simulator that executes workflow definitions (starting with GitHub Actions workflows) in a controlled local environment while providing a real-time visualization dashboard.

Instead of pushing commits simply to verify whether a pipeline succeeds, developers can execute and inspect workflows locally with detailed logs, execution graphs, environment information, and failure diagnostics.

The system follows a modular architecture so that each component can evolve independently and support additional CI providers in the future.

---

# High-Level Architecture

```
                    +----------------------+
                    |      Developer       |
                    +----------+-----------+
                               |
                               |
                     stepscope run
                               |
                               v
                 +---------------------------+
                 |       CLI Interface       |
                 +------------+--------------+
                              |
                Parses command-line arguments
                              |
                              v
                +----------------------------+
                |      Project Scanner       |
                +-------------+--------------+
                              |
                  Detects workflow files
                              |
                              v
                +----------------------------+
                |      Workflow Parser       |
                +-------------+--------------+
                              |
              Converts YAML into internal model
                              |
                              v
              +-------------------------------+
              |    Execution Orchestrator      |
              +------+------------------+------+
                     |                  |
                     |                  |
          +----------+                  +-----------+
          |                                         |
          v                                         v
+---------------------+               +----------------------+
| Local Process Runner|               | Docker Runner        |
+----------+----------+               +----------+-----------+
           |                                     |
           +------------------+------------------+
                              |
                              v
                 +----------------------------+
                 |      Event Bus (WS)        |
                 +-------------+--------------+
                               |
                 Streams live execution events
                               |
                               v
               +------------------------------+
               |     React Web Dashboard       |
               +------------------------------+
```

---

# Design Principles

StepScope is designed around five core principles:

- Local-first development
- Real-time visibility
- Provider-independent architecture
- Modular execution engine
- Extensible plugin ecosystem

Every major subsystem is isolated behind interfaces to allow future expansion without rewriting the core engine.

---

# System Components

---

## 1. CLI Layer

The CLI is the entry point into StepScope.

Responsibilities:

- Parse commands
- Validate project
- Detect workflow files
- Start execution
- Launch dashboard
- Display execution summary

Example:

```bash
stepscope run

stepscope run --event push

stepscope run --workflow build.yml

stepscope dashboard

stepscope doctor
```

---

## 2. Project Scanner

The scanner discovers project configuration.

Initial responsibilities:

- Locate repository root
- Find `.github/workflows`
- Detect Docker availability
- Detect Git repository
- Load configuration file
- Discover plugins

Future support:

- GitLab CI
- Jenkinsfile
- Azure Pipelines
- CircleCI
- Tekton

---

## 3. Workflow Parser

The parser converts workflow YAML into a provider-neutral execution model.

Instead of executing YAML directly, StepScope builds an internal graph representation.

Example:

```
YAML

↓

Internal Pipeline Model

↓

Execution Graph
```

Benefits:

- Easier visualization
- Easier scheduling
- Multi-provider support
- Validation before execution

---

## 4. Pipeline Model

Internally every workflow becomes a directed acyclic graph (DAG).

Example:

```
Build

├── Install

├── Lint

├── Test

└── Docker Build
```

Each node stores:

- ID
- Name
- Status
- Dependencies
- Environment
- Working directory
- Runtime
- Exit code
- Logs

---

## 5. Execution Orchestrator

This is the heart of StepScope.

Responsibilities:

- Resolve dependency graph
- Determine execution order
- Schedule jobs
- Manage retries
- Stream events
- Handle cancellation
- Collect metrics

The orchestrator never executes commands directly.

Instead, it delegates execution to runners.

---

## 6. Execution Runners

StepScope supports multiple execution environments.

### Local Runner

Executes commands directly on the host.

Example:

```
npm install

npm test

npm run build
```

Best suited for:

- Fast execution
- Local debugging
- Small projects

---

### Docker Runner

Executes jobs inside isolated containers.

Advantages:

- Reproducible builds
- Environment isolation
- Runner compatibility
- Reduced host pollution

Example:

```
node:22

ubuntu-latest

python:3.12
```

---

Future runners:

- Podman
- Kubernetes
- Remote Agents
- Cloud Sandbox

---

## 7. Event Bus

Every component communicates through an event-driven architecture.

Example events:

```
PipelineStarted

JobStarted

StepStarted

LogGenerated

EnvironmentLoaded

StepCompleted

PipelineCompleted

PipelineFailed
```

The dashboard subscribes to these events through WebSockets.

This enables real-time updates without polling.

---

## 8. Dashboard

The dashboard is the primary user interface.

Runs locally:

```
http://localhost:3000
```

Features:

- Live execution graph
- Pipeline timeline
- Job status
- Step logs
- Environment viewer
- Runtime metrics
- Failure diagnostics
- Resource monitoring

---

# Execution Flow

```
Developer

↓

CLI

↓

Workflow Scanner

↓

YAML Parser

↓

Pipeline Graph

↓

Execution Orchestrator

↓

Runner

↓

Event Bus

↓

Dashboard

↓

Developer
```

---

# Internal Data Flow

```
Workflow YAML

↓

Parser

↓

Pipeline Object

↓

Scheduler

↓

Runner

↓

Execution Events

↓

Dashboard

↓

Execution Report
```

---

# Dashboard Architecture

```
React

│

├── Pipeline Graph

├── Timeline

├── Step Logs

├── Environment Panel

├── Metrics

├── Resource Monitor

├── Failure Inspector

└── Settings
```

Each component receives live updates through WebSockets.

---

# Execution Lifecycle

```
Idle

↓

Loading Workflow

↓

Parsing

↓

Validating

↓

Scheduling

↓

Executing

↓

Streaming Logs

↓

Collecting Metrics

↓

Completed
```

Failure can occur at any stage.

The pipeline immediately reports:

- Failed step
- Exit code
- Error logs
- Runtime
- Dependency chain

---

# Directory Structure

```
stepscope/

├── cli/
│
├── core/
│   ├── parser/
│   ├── scheduler/
│   ├── runners/
│   ├── graph/
│   └── events/
│
├── dashboard/
│
├── api/
│
├── plugins/
│
├── docs/
│
└── tests/
```

---

# Future Plugin System

Long-term, StepScope will expose a plugin API.

Examples:

```
Docker Plugin

GitHub Actions Plugin

GitLab Plugin

Jenkins Plugin

Kubernetes Plugin

Slack Notifications

AI Diagnostics
```

Plugins communicate through the event system.

---

# Scalability

Although StepScope is primarily a local development tool, its architecture is designed to support future expansion.

Possible future capabilities include:

- Distributed execution
- Remote runners
- Shared dashboards
- Team collaboration
- Pipeline history
- Cloud synchronization

---

# Future Architecture Vision

```
                StepScope CLI

                      │

         ┌────────────┴─────────────┐

         │                          │

   Local Execution          Remote Execution

         │                          │

         └────────────┬─────────────┘

                      │

              Event Streaming

                      │

            React Dashboard

                      │

         AI Failure Diagnostics

                      │

         Performance Analytics

                      │

         Team Collaboration
```

---

# Architectural Goals

StepScope aims to become more than a workflow runner.

Its long-term vision is to serve as a complete local CI/CD debugging platform that helps developers understand **why** pipelines behave the way they do—not just whether they pass or fail.

The architecture emphasizes modularity, extensibility, and real-time observability so that new execution engines, workflow providers, plugins, and intelligent diagnostics can be integrated without redesigning the core system.