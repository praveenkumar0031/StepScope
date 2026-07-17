<div align="center">

# 🚀 StepScope

### **Visualize, Debug, and Understand Your CI Pipeline Before You Push**

*A local-first CI/CD pipeline simulator with a real-time visual dashboard.*

[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](LICENSE)
![Node.js](https://img.shields.io/badge/Node.js-22+-339933?logo=node.js&logoColor=white)
![React](https://img.shields.io/badge/React-Frontend-61DAFB?logo=react&logoColor=black)
![TypeScript](https://img.shields.io/badge/TypeScript-Ready-3178C6?logo=typescript&logoColor=white)
![Docker](https://img.shields.io/badge/Docker-Supported-2496ED?logo=docker&logoColor=white)
![NPM](https://img.shields.io/badge/NPM-Published-CB3837?logo=npm&logoColor=white)

---

**Run your CI locally. Watch every step. Debug before you push.**

</div>

---

## 📖 Table of Contents

- [Overview](#-overview)
- [Why StepScope?](#-why-stepscope)
- [Features](#-features)
- [Installation](#-installation)
- [How To Use StepScope](#-how-to-use-stepscope)
- [CLI Commands & Functions](#-cli-commands--functions)
- [Supported Workflow Features](#-supported-workflow-features)
- [Contributing](#-contributing)
- [License](#-license)

---

## 📌 Overview

StepScope is a **local-first CI/CD pipeline simulator** that lets developers execute and inspect their CI workflows **before pushing code to GitHub**. 

Instead of repeatedly committing changes just to verify whether a workflow succeeds, StepScope parses workflow files, executes them locally using isolated Docker containers, and provides a **real-time visual dashboard** for debugging. 

Think of it as **DevTools for your CI/CD pipeline**.

---

## ❓ Why StepScope?

Modern CI workflows often require developers to:

`Commit` ➔ `Push` ➔ `Wait` ➔ `Pipeline Fails` ➔ `Fix` ➔ `Commit Again` ➔ `Repeat...`

This feedback loop wastes time, pollutes Git history, and burns cloud compute resources. StepScope changes the workflow into:

`Write Code` ➔ `Run StepScope` ➔ `Debug Locally` ➔ `Fix Issues` ➔ `Push Once`

---

## ✨ Features

- **🖥️ Local Pipeline Execution:** Parse and run GitHub Actions YAML workflows locally.
- **🐳 Docker Isolation:** Automatically pulls images, mounts your workspace, and runs steps sequentially within temporary, clean Docker containers.
- **📊 Live Visual Dashboard:** A beautiful, responsive real-time React dashboard driven by WebSockets to visualize your Directed Acyclic Graph (DAG).
- **📜 Live Logs:** Stream stdout and stderr logs securely with secret masking (`***`) as your pipeline executes.
- **🔍 Step Inspector:** Click any node in the dashboard to see environment variables, execution runtime, exit codes, and generated artifacts/outputs.
- **🔧 Action Registry Mocking:** Native support for actions like `actions/upload-artifact` directly within the simulator.

---

## 🚀 Installation

StepScope is now available as a global NPM package! You can install it directly from your terminal:

```bash
npm install -g stepscope
```

*(Note: Docker must be installed and running on your system if you intend to use the isolated Docker runner.)*

---

## 💻 How to Use StepScope

Once installed globally, you can run StepScope in any directory containing a `.github/workflows` folder.

```bash
# CD into your project repository
cd my-project

# Run the default workflow in StepScope
stepscope run
```

StepScope automatically parses the workflow, begins execution in the terminal, and hosts a local web server for the dashboard. 

You can view the real-time visual dashboard by opening your browser to:
**`http://localhost:4242`**

---

## 🛠️ CLI Commands & Functions

Here is the complete list of available CLI commands, what they do, and how to use them:

| Command | Description | Example Usage |
|---|---|---|
| `stepscope run [options]` | **Execute Pipeline:** Parses a workflow YAML file and executes the jobs, streaming logs to the console and booting up the real-time React dashboard. | `stepscope run -w .github/workflows/ci.yml` |
| `stepscope preview [options]` | **Dry-Run DAG Resolution:** Parses the YAML, resolves all job dependencies (`needs`), evaluates conditionals (`if`), expands `matrix` builds, and prints the exact execution plan without actually running any containers. | `stepscope preview` |
| `stepscope validate <file>` | **Syntax Checker:** Validates a YAML workflow file for syntax errors, structural problems, and cyclical dependencies in the job graph. Exits with a success or error code. | `stepscope validate .github/workflows/ci.yml` |
| `stepscope dashboard` | **Standalone UI:** Starts the StepScope WebSocket server and Dashboard locally without triggering a pipeline run. Useful if you just want to browse the empty UI or connect an external runner. | `stepscope dashboard` |

### `stepscope run` Options:
- `-w, --workflow <file>`: Specify an exact path to a workflow YAML file. If omitted, StepScope looks in `.github/workflows/`.
- `--local`: Force execution using the Local Runner (direct host shell execution) instead of spinning up Docker containers. Useful for lightning-fast testing on trusted scripts.

---

## 📄 Supported Workflow Features

StepScope currently supports a wide array of GitHub Actions syntax and capabilities:

- **Workflow parsing:** Properly structures Jobs, Steps, and Dependencies (`needs`).
- **DAG Resolution:** Guarantees parallel or sequential execution based on the job dependency graph.
- **Expressions & Context:** Evaluates `${{ success() }}`, `${{ failure() }}`, `${{ matrix.os }}`, `${{ secrets.MY_KEY }}`.
- **Environment Variables:** Cascades `env` from the workflow to the job to the step.
- **Matrix Builds:** Expands `strategy.matrix` into multiple job variants automatically.
- **Conditionals:** Respects `if:` statements at both the Job and Step levels.
- **Outputs & Artifacts:** Handles `GITHUB_OUTPUT` extraction (including the multiline heredoc `key<<DELIM` format) and `actions/upload-artifact` to pass data between jobs.
- **Secret Masking:** Automatically redacts values found in a local `.secrets` file from standard output, even when a secret value is split across stream-buffer boundaries.

### 🐳 Docker Runner — `runs-on` image mapping

When using the Docker runner, StepScope maps GitHub Actions `runs-on` labels to Docker images:

| `runs-on` label | Docker image used |
|---|---|
| `ubuntu-latest`, `ubuntu-24.04` | `ubuntu:24.04` |
| `ubuntu-22.04` | `ubuntu:22.04` |
| `ubuntu-20.04` | `ubuntu:20.04` |
| `node:20`, `my-registry/img:tag`, etc. | passed through as-is |
| any other label | `ubuntu:24.04` + warning |

> **`self-hosted` is not supported by the Docker runner.** If your workflow uses `runs-on: self-hosted`, StepScope will fail with a clear error. Remove the label or use `--local` (LocalRunner) instead.

#### Per-job image override via `stepscope.config.json`

Create a `stepscope.config.json` file at your project root to pin specific jobs to a custom Docker image:

```json
{
  "imageMap": {
    "my-job-id": "node:20-alpine",
    "build": "gradle:8-jdk21"
  }
}
```

---

## 🤝 Contributing

Contributions are always welcome.

1. Fork the Project
2. Create your Feature Branch (`git checkout -b feature/AmazingFeature`)
3. Commit your Changes (`git commit -m 'Add some AmazingFeature'`)
4. Push to the Branch (`git push origin feature/AmazingFeature`)
5. Open a Pull Request

---

## 📜 License

Distributed under the **MIT License**. See `LICENSE` for more information.

<div align="center">

## ⭐ If you find StepScope useful, consider giving it a star!

**Built with ❤️ for developers who are tired of debugging CI pipelines through endless commits.**

</div>
