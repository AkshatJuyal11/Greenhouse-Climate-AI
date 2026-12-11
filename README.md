# AI-Based Greenhouse Climate Optimization & Predictive Alert System

A complete, runnable end-to-end prototype for monitoring greenhouse microclimate conditions (**temperature**, **humidity**, **soil moisture**, and **light**), forecasting conditions **60 minutes ahead** using machine learning, and delivering actionable **push and in-app advisories/critical alerts**—with a **notification-only architecture** (no physical actuators or relay control).

---

## Project Structure

```text
LearnX/
├── dataset/
│   ├── generate_dataset.py        # Synthetic 30-day (4,320 rows, 10-min) microclimate generator
│   └── greenhouse_data.csv        # Generated time-series dataset
├── ml_pipeline/
│   ├── features.py                # Outlier cleaning + cyclical, lag, rolling & delta features
│   ├── train.py                   # Chronological 70/15/15 training & RF vs LSTM comparison
│   └── requirements.txt
├── backend/
│   ├── main.py                    # FastAPI app + CORS + lifespan seeding
│   ├── database.py                # SQLite schema, target seeding, alert state persistence
│   ├── models.py                  # Pydantic request/response contracts
│   ├── predictor.py               # Loads backend/artifacts/ models & StandardScaler
│   ├── alert_engine.py            # Current/predicted rule engine + 30m cooldown & hysteresis
│   ├── notifier.py                # Expo Push API client + safe fallback logging
│   ├── artifacts/                 # Saved best models, scaler.joblib & model_manifest.json
│   ├── tests/test_api.py          # Integration & alert-logic tests
│   └── requirements.txt
└── mobile_app/                    # Plain JavaScript React Native Expo app (Android)
    ├── App.js
    ├── index.js
    ├── app.json                   # Configured with expo-notifications & Android channel
    ├── babel.config.js
    ├── google-services.example.json
    ├── package.json
    ├── assets/                    # App & notification PNG icons
    └── src/
        ├── theme.js
        ├── components/TrendChart.js
        ├── services/
        │   ├── api.js             # REST client + Offline/Demo fallback simulator
        │   └── notifications.js   # Android channel, permissions & ExpoPushToken registration
        └── screens/
            ├── DashboardScreen.js
            ├── ManualInputScreen.js
            ├── AlertsScreen.js
            └── TargetsScreen.js
```

---

## 1. Synthetic Dataset Generation (`dataset/`)

Generates **4,320** 10-minute interval readings (30 days) with:
- ISO-8601 UTC timestamps (`timestamp`)
- Diurnal `temperature` (°C) and `light` (lux) curves
- Inverse `temperature`–`humidity` (%) correlation
- Evapotranspiration-driven `soil_moisture` (%) decay with periodic irrigation spikes
- Heatwave, cold-snap, and dry-spell anomalies so predictive & threshold alerts trigger naturally

```powershell
python dataset/generate_dataset.py
```

---

## 2. ML Pipeline (`ml_pipeline/`)

Engineers cyclical time (`hour_sin`, `hour_cos`), lag (`t-1, t-2, t-3, t-6`), rolling mean (`window=6`), and rate-of-change delta (`t - t-3`) features across all 4 variables, splits chronologically (`70% train / 15% val / 15% test`) with `StandardScaler` fit strictly on `train`, and compares **RandomForestRegressor** vs a **PyTorch LSTM (window=12)** for `6-step` (60-minute) forecasting.

```powershell
pip install -r ml_pipeline/requirements.txt
python ml_pipeline/train.py
```

Best models and `scaler.joblib` are saved into `backend/artifacts/` alongside `model_manifest.json`.

---

## 3. FastAPI Backend & Alert Engine (`backend/`)

### Run the Server

```powershell
pip install -r backend/requirements.txt
cd backend
uvicorn main:app --host 0.0.0.0 --port 8000 --reload
```

Interactive API docs are available at `http://localhost:8000/docs`.

### Run Backend Tests

```powershell
python -m unittest discover -s backend/tests -v
```

### API Endpoints

- `GET /health` — Health status and ML artifact readiness check.
- `POST /api/readings` — Ingests manual UI entry or future ESP32 JSON telemetry (`temperature`, `humidity`, `soil_moisture`, `light`, optional `timestamp`, `source`: `"manual" | "sensor"`), runs 60-minute ML inference, evaluates current + predictive alert rules (with 30-minute cooldown and hysteresis), dispatches Expo push notifications, and returns `{ reading, forecast, triggered_alerts }`.
- `GET /api/dashboard` — Returns latest reading, 24h history, latest 60-min forecast, crop target thresholds, and alerts.
- `GET /api/targets` & `PUT /api/targets` — View and update crop min/max targets and hard safety bounds.
- `POST /api/alerts/{id}/acknowledge` — Marks an alert as acknowledged.
- `POST /api/devices/register` — Registers an Android `ExpoPushToken`.

#### Future ESP32 Telemetry Example

ESP32 firmware can post directly to `POST /api/readings` using the same normalized schema:

```json
{
  "temperature": 31.2,
  "humidity": 46.5,
  "soil_moisture": 39.0,
  "light": 44200.0,
  "source": "sensor"
}
```

---

## 4. Expo Android Mobile App (`mobile_app/`)

Built in **plain JavaScript** (`.js`), configured in `mobile_app/app.json` with `expo-notifications`, Android notification channel `greenhouse-alerts`, and a `googleServicesFile` placeholder (`google-services.example.json` provided as a template—copy/replace with your Firebase `google-services.json` before native FCM builds).

### Run the Mobile App

```powershell
cd mobile_app
npm install
npx expo start --android
```

- **Android Emulator:** Defaults to `http://10.0.2.2:8000` (localhost on host machine).
- **Physical Android Device (Expo Go):** Open the **Targets** tab in the app, update **FastAPI Server URL** to `http://<YOUR_PC_LAN_IP>:8000`, and tap **Apply**.
- **Offline / Demo Fallback Mode:** Toggle **Demo Mode** in the top header or **Targets** tab to test all 4 screens, 60-min forecasts, alerts, and local Android notifications even when the backend is offline.
