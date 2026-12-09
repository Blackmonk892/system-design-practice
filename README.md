# System Design Lab

A hands-on laboratory for learning and implementing system design through practical engineering.

## Purpose

Turn system design theory into practical engineering skills by designing, building, running, measuring, breaking, debugging, and improving small systems.

## Learning Philosophy

**Understand -> Design -> Build -> Run -> Measure -> Break -> Debug -> Improve**

We introduce technologies, dependencies, infrastructure, and abstractions only when an actual experiment requires them.

We are not designing the final architecture today. When an experiment needs a database, we introduce one then. When it needs Redis, we introduce Redis then. When it needs multiple processes or machines, we build that setup then.

Every new component must have a reason grounded in the current experiment.

Keep the foundation small. Make the engineering real.

## Topics Covered

The lab covers distributed systems, backend engineering, databases, networking, scalability, and reliability - from fundamentals such as rate limiting, caching, and hashing to advanced topics such as consensus, tracing, and capacity estimation.

See [docs/learning-roadmap.md](docs/learning-roadmap.md) for the full list of 26 planned experiments.

## Development Environment

- Windows
- PowerShell
- Node.js 22
- npm
- Git
- VS Code
- OpenCode CLI
- Docker Desktop with WSL2 backend

## Repository Organization

- `README.md` - project overview.
- `docs/learning-roadmap.md` - progress tracker for all planned experiments.
- `experiments/README.md` - conventions for running experiments.

## Getting Started

No implementation exists yet. Start from the top of the learning roadmap, pick the first experiment, and follow the experiment conventions.

## How Experiments Are Added Over Time

Experiments are added one at a time. When an experiment begins, it gets its own folder under `experiments/` named after the topic. No experiment scaffolding is created in advance.
