# Predictive Maintenance SCADA Platform

[![CI](https://github.com/MahmudGURPINAR/predictive-maintenance-platform/actions/workflows/ci.yml/badge.svg)](https://github.com/MahmudGURPINAR/predictive-maintenance-platform/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Python 3.12+](https://img.shields.io/badge/Python-3.12%2B-3776AB.svg)](requirements.txt)
[![React 18 / TypeScript](https://img.shields.io/badge/React-18%20%7C%20TypeScript-61DAFB.svg)](frontend/package.json)

> **[Türkçe Dokümantasyon](README.tr.md)**

An end-to-end industrial predictive maintenance and SCADA monitoring platform combining dual machine learning engines—**NASA C-MAPSS FD001** Remaining Useful Life (RUL) forecasting and **AI4I 2020** cost-sensitive multi-class fault diagnosis—with real-time SHAP explainability, actionable maintenance recipes, and live WebSocket telemetry. Designed around strict train/validation/test isolation, non-persistent What-If simulation, and hardware-agnostic `iot_esp32` ingestion.

---

## Live Interface Preview

### 1. Live Fleet Monitor & Alarm Feed
Real-time 6-machine SCADA fleet monitoring (`MCH-001`..`MCH-006`), health KPI cards, live simulator controls (`1x`/`5x`/`10x`), persistent SQLite alarm stream with inline clear, and CSV export.

![Live Fleet Monitor and Alarm Feed](docs/images/fleet-monitor.png)

### 2. Machine Detail, Sensor Trends, SHAP XAI & Maintenance Recipe
Per-machine multi-sensor trend charts, live `TreeExplainer` SHAP root-cause breakdown, and rule-based maintenance action cards tailored to the detected failure mode or dominant sensor family.

![Machine Detail, Sensor Trends, SHAP XAI and Maintenance Recipe](docs/images/machine-xai.png)

### 3. Non-Persistent What-If Simulator & Dynamic Cost/ROI Curve
Interactive sensor perturbation sliders that run live dual-engine inference and SHAP attribution without mutating the database or live fleet state, paired with a 91-point dynamic FN/FP cost-threshold optimizer.

![Non-Persistent What-If Simulator and Dynamic Cost/ROI Curve](docs/images/whatif-roi.png)

### 4. Model Lab
Offline benchmark comparison across NASA RUL regressors, AI4I imbalanced binary classifiers (weighting vs. SMOTE), 5-class fault diagnosis metrics, and confusion matrices.

![Model Lab Benchmarks and Confusion Matrices](docs/images/model-lab.png)

---

## System Architecture

```mermaid
flowchart LR
    SIM["Unseen Test Replay Fleet (MCH-001..MCH-006)"] --> API["FastAPI REST & WebSocket (/ws/live)"]
    ESP["Hardware-Agnostic IoT / ESP32 (iot_esp32)"] --> API

    API --> ROUTE["Auto-Routing Decision Engine"]
    ROUTE --> MOTORA["Motor A: NASA C-MAPSS RUL (PyTorch LSTM + XGBoost TreeExplainer)"]
    ROUTE --> MOTORB["Motor B: AI4I 2020 Faults (Weighted Binary + 5-Class XGBoost + TreeExplainer)"]

    MOTORA --> API
    MOTORB --> API

    API --> DB["SQLite WAL Persistence (Telemetry & Alarms)"]
    API --> UI["React SCADA Frontend (Vite + Tailwind + Recharts)"]
```

---

## Core Capabilities & Verified Benchmarks

### Motor A — NASA C-MAPSS FD001 RUL Forecasting
- **Leakage-free protocol:** Strict 80/20 `unit_id` split (80 train units / 20 validation units), clipped target `RUL <= 125`, train-only constant-column pruning and `StandardScaler`, 107 rolling/trend features, `seq_len = 20`, evaluated on 100 unseen test engines.
- **Live serving:** PyTorch LSTM delivers RUL predictions while XGBoost `TreeExplainer` (initialized in memory on startup) computes top-5 SHAP root causes in `<5 ms/call`.

| Model | Role | Val RMSE | Val R² | Test RMSE | Test R² | Test MAE | NASA Score |
| :--- | :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| **PyTorch LSTM** | Live RUL predictor | **12.20** | **0.9144** | **15.48** | **0.8507** | **10.77** | **560.1** |
| **XGBoost** | Live `TreeExplainer` SHAP | 14.83 | 0.8736 | 17.06 | 0.8187 | 12.39 | 789.0 |
| LightGBM | Benchmark | 14.84 | 0.8735 | 17.36 | 0.8123 | 12.42 | 909.2 |
| Random Forest | Benchmark | 15.29 | 0.8657 | 17.50 | 0.8092 | 12.23 | 925.7 |

### Motor B — AI4I 2020 Fault Diagnosis & Cost Optimization
- **Leakage-free protocol:** Stratified 70/15/15 split (`7,000` train / `1,500` validation / `1,500` unseen test), 9 physics-informed features (including `temp_diff`, `mech_power`, `wear_torque`), with live `TreeExplainer` SHAP latency around `1–2 ms/call`.
- **Binary imbalance benchmark (6 candidates — RF, XGBoost, LightGBM × class weighting vs. SMOTE):**
  - Winner: **`XGBoost (scale_pos_weight)`** — Val F1 `0.8713`, Val ROC-AUC `0.9913` | Unseen Test ROC-AUC `0.9791`, PR-AUC `0.8175`, `@0.50` F1 `0.7843` / Recall `78.4%` (`FN = 11`, `FP = 11`).
- **Cost-sensitive threshold optimization (`FN = 50,000`, `FP = 1,500`, 91 thresholds `0.05..0.95`):**
  - Optimal threshold **`0.09`** cuts validation cost from `359,000` to `208,500` (**`41.9%` savings**).
  - On unseen test data, raises Recall from **`78.4%` -> `82.4%`** (`FN: 11 -> 9`) and reduces total cost from `566,500` to `525,000` (**`7.3%` savings**).
- **5-class fault diagnosis (`Normal`, `TWF`, `HDF`, `PWF`, `OSF`):**
  - Winner: **`XGBoost (5-Class)`** — Val Macro-F1 `0.7886` | Unseen Test Accuracy `98.13%`, Macro-F1 `0.7587`, Weighted-F1 `0.9840` (`OSF` F1 `1.00`, `HDF` `0.91`, `PWF` `0.89`; `TWF` has 7 rare test instances).

### Product & Platform Highlights
- **6-Machine Unseen Test Fleet + `iot_esp32` Auto-Routing:** Replays unseen NASA (`MCH-001`..`MCH-003`) and AI4I (`MCH-004`..`MCH-006`) profiles while automatically routing external `iot_esp32` payloads to Motor A or Motor B based on incoming sensor keys.
- **Non-Persistent What-If & Dynamic ROI:** Perturb sensor values in isolation with zero DB/fleet side effects, and recalculate FN/FP cost curves dynamically across 91 thresholds.
- **Operational SCADA UX:** SQLite WAL alarm persistence with state-transition anti-spam, inline alarm clearing synced over WebSocket, CSV export (UTF-8 BOM with formula-injection hardening), and dark/light theme support.

---

## Quick Start

### Option 1: Docker Compose (Recommended)

```bash
docker compose up --build
```

- **SCADA Frontend:** `http://localhost:5173`
- **Backend API & Swagger Docs:** `http://localhost:8000/docs`

### Option 2: Manual Local Setup (Linux / macOS / Windows)

1. **Create a Python virtual environment and install dependencies (CPU PyTorch):**

   ```bash
   python -m venv .venv
   # Linux / macOS:
   source .venv/bin/activate
   # Windows (PowerShell):
   # .venv\Scripts\Activate.ps1

   pip install --index-url https://download.pytorch.org/whl/cpu "torch>=2.14.1"
   pip install --extra-index-url https://download.pytorch.org/whl/cpu -r requirements.txt
   ```

2. **Start the FastAPI backend:**

   ```bash
   uvicorn backend.main:app --host 127.0.0.1 --port 8000
   ```

3. **Start the React frontend (in a second terminal):**

   ```bash
   cd frontend
   npm ci
   npm run dev
   ```

4. **Optional — Stream telemetry from the external CLI / ESP32 client:**

   ```bash
   python -m simulator.replay_stream --speed 5 --source-mode iot_esp32
   ```

*Windows shortcut:* `Baslat.bat` is also provided as an optional one-click launcher for local Windows sessions.

---

## Datasets & Reproducing Training (`data/raw/`)

Trained model artifacts (`ml/models/`), evaluation reports (`ml/reports/`), and unseen test replay profiles (`data/processed/`) are bundled in the repository so the application runs immediately out of the box. Raw datasets are excluded via `.gitignore` and are only needed if you want to re-run training from scratch.

1. **NASA C-MAPSS FD001**
   - Sources: [NASA Data Repository](https://data.nasa.gov/dataset/cmapss-jet-engine-simulated-data) | [Kaggle Mirror](https://www.kaggle.com/datasets/behrad3d/nasa-cmaps)
   - Place in `data/raw/`: `train_FD001.txt`, `test_FD001.txt`, `RUL_FD001.txt`

2. **UCI AI4I 2020 Predictive Maintenance Dataset**
   - Source: [UCI Machine Learning Repository](https://archive.ics.uci.edu/dataset/601/ai4i+2020+predictive+maintenance+dataset)
   - Place in `data/raw/`: `ai4i2020.csv`

3. **Re-run training pipelines:**

   ```bash
   python -m ml.01_nasa_rul_train
   python -m ml.02_ai4i_fault_train
   ```

---

## REST API & WebSocket Reference

| Method | Endpoint | Description |
| :--- | :--- | :--- |
| `GET` | `/api/v1/health` | Service status, loaded models, DB readiness, and active WebSocket count (also exposed at `/health`) |
| `POST` | `/api/v1/telemetry` | Ingest telemetry (`nasa_rul`, `ai4i_fault`, or `iot_esp32`), run inference + SHAP + recipe, persist, and broadcast |
| `GET` | `/api/v1/fleet` | Latest in-memory prediction snapshot for all active machines |
| `GET` | `/api/v1/telemetry/recent` | Query recent persisted telemetry logs (`machine_id`, `limit`) |
| `GET` | `/api/v1/alarms` | Query persisted state-transition alarms (`machine_id`, `severity`, `limit`, `offset`) |
| `DELETE` | `/api/v1/alarms` | Clear all persisted alarms and broadcast `alarms_cleared` to connected clients |
| `POST` | `/api/v1/what-if` | Run non-persistent single-point What-If prediction, SHAP attribution, and recipe |
| `POST` | `/api/v1/cost-simulation` | Recompute the 91-point FN/FP cost curve and optimal threshold dynamically |
| `GET` | `/api/v1/model-metrics` | Return offline benchmark metrics, feature importances, cost curve, and confusion matrices |
| `POST` | `/api/v1/simulator/control` | Control integrated fleet replay (`start`, `pause`, `reset`, speed `1`/`5`/`10`) |
| `GET` | `/api/v1/simulator/status` | Return current simulator state, speed, and attached controller status |
| `WS` | `/ws/live` | Live SCADA stream: initial `snapshot`, `ping`/`pong`, `telemetry_update`, `alarm`, `simulator_status`, `alarms_cleared` |

---

## Testing & Development

Run the full Python test suite (ML artifacts, leakage guards, FastAPI/WebSocket/SQLite WAL contracts, and simulator verification):

```bash
pip install -r requirements-dev.txt
pytest -v
```

Run frontend typecheck and production bundle build:

```bash
cd frontend
npm run typecheck
npm run build
```

---

## License

This project is licensed under the **MIT License** — see the [LICENSE](LICENSE) file for details.
