import Constants from "expo-constants";

function resolveDefaultApiUrl() {
  const configured = Constants.expoConfig?.extra?.defaultApiUrl;
  const hostUri =
    Constants.expoConfig?.hostUri ||
    Constants.manifest2?.extra?.expoGo?.debuggerHost;

  if (hostUri) {
    const host = hostUri.split(":")[0];
    if (host && host !== "localhost" && host !== "127.0.0.1") {
      return `http://${host}:8000`;
    }
  }

  return configured || "http://10.0.2.2:8000";
}

const DEFAULT_API_URL = resolveDefaultApiUrl();

const state = {
  baseUrl: DEFAULT_API_URL,
  demoMode: false,
};

// --- Offline / Demo Mode In-Memory Simulation Store ---
function buildInitialDemoHistory() {
  const rows = [];
  const now = Date.now();
  const points = 72; // 12 hours at 10-min intervals
  for (let i = 0; i < points; i += 1) {
    const ts = new Date(now - (points - 1 - i) * 10 * 60 * 1000);
    const hour = ts.getHours() + ts.getMinutes() / 60;
    const temp = Number(
      (23.5 + 4.8 * Math.sin((2 * Math.PI * (hour - 8.5)) / 24)).toFixed(2)
    );
    const humidity = Number((66 - 2.1 * (temp - 23.5)).toFixed(2));
    const soil = Number((58 - i * 0.11).toFixed(2));
    const solar = Math.max(0, Math.sin((Math.PI * (hour - 6)) / 12.5));
    const light = Number((46000 * Math.pow(solar, 1.3)).toFixed(1));
    rows.push({
      id: i + 1,
      timestamp: ts.toISOString(),
      temperature: temp,
      humidity,
      soil_moisture: soil,
      light,
      source: "sensor",
      created_at: ts.toISOString(),
    });
  }
  return rows;
}

const demoStore = {
  history: buildInitialDemoHistory(),
  targets: [
    {
      parameter: "temperature",
      unit: "°C",
      target_min: 18.0,
      target_max: 30.0,
      hard_min: 12.0,
      hard_max: 35.0,
      hysteresis: 0.8,
      updated_at: new Date().toISOString(),
    },
    {
      parameter: "humidity",
      unit: "%",
      target_min: 45.0,
      target_max: 80.0,
      hard_min: 30.0,
      hard_max: 90.0,
      hysteresis: 2.0,
      updated_at: new Date().toISOString(),
    },
    {
      parameter: "soil_moisture",
      unit: "%",
      target_min: 40.0,
      target_max: 75.0,
      hard_min: 25.0,
      hard_max: 85.0,
      hysteresis: 2.0,
      updated_at: new Date().toISOString(),
    },
    {
      parameter: "light",
      unit: "lux",
      target_min: 0.0,
      target_max: 55000.0,
      hard_min: 0.0,
      hard_max: 75000.0,
      hysteresis: 1000.0,
      updated_at: new Date().toISOString(),
    },
  ],
  alerts: [
    {
      id: 1,
      created_at: new Date(Date.now() - 25 * 60 * 1000).toISOString(),
      parameter: "temperature",
      severity: "advisory",
      trigger_type: "predicted",
      direction: "high",
      metric_value: 30.8,
      threshold_value: 30.0,
      title: "Predictive Advisory: Temperature Spike",
      message:
        "Ventilation or shade cloth recommended: predicted temperature 30.8°C exceeds upper target 30.0°C in 60 mins.",
      acknowledged: false,
      acknowledged_at: null,
    },
  ],
  forecast: null,
  nextAlertId: 2,
};

function computeDemoForecast(reading, history) {
  const prev = history[Math.max(0, history.length - 4)] || reading;
  const dtTemp = reading.temperature - prev.temperature;
  const dtHum = reading.humidity - prev.humidity;
  const dtSoil = reading.soil_moisture - prev.soil_moisture;
  const solarBoost = reading.light > 35000 ? 0.9 : reading.light < 1000 ? -0.5 : 0.2;

  const predTemp = Number(
    Math.min(48, Math.max(5, reading.temperature + 0.65 * dtTemp + solarBoost)).toFixed(2)
  );
  const predHum = Number(
    Math.min(98, Math.max(12, reading.humidity + 0.65 * dtHum - solarBoost * 1.6)).toFixed(2)
  );
  const predSoil = Number(
    Math.min(90, Math.max(10, reading.soil_moisture + 0.5 * dtSoil - 0.55)).toFixed(2)
  );

  return {
    id: Date.now(),
    reading_id: reading.id,
    generated_at: new Date().toISOString(),
    horizon_minutes: 60,
    predicted_temperature: predTemp,
    predicted_humidity: predHum,
    predicted_soil_moisture: predSoil,
    model_info: {
      temperature: "DEMO",
      humidity: "DEMO",
      soil_moisture: "DEMO",
    },
  };
}

demoStore.forecast = computeDemoForecast(
  demoStore.history[demoStore.history.length - 1],
  demoStore.history
);

function evaluateDemoAlerts(reading, forecast) {
  const predMap = {
    temperature: forecast.predicted_temperature,
    humidity: forecast.predicted_humidity,
    soil_moisture: forecast.predicted_soil_moisture,
    light: null,
  };
  const labels = {
    temperature: ["Temperature", "°C"],
    humidity: ["Humidity", "%"],
    soil_moisture: ["Soil Moisture", "%"],
    light: ["Light Intensity", "lux"],
  };
  const actions = {
    temperature_high: "Ventilation or shade cloth recommended",
    temperature_low: "Thermal retention and greenhouse sealing recommended",
    humidity_high: "Increase airflow / ventilation to prevent condensation",
    humidity_low: "Misting or humidification recommended",
    soil_moisture_low: "Irrigation recommended",
    soil_moisture_high: "Pause watering and verify drainage",
    light_high: "Deploy shade netting to avoid leaf scorch",
    light_low: "Supplemental grow lighting recommended",
  };

  const triggered = [];
  for (const cfg of demoStore.targets) {
    const param = cfg.parameter;
    const curr = reading[param];
    const pred = predMap[param];
    const [label, unit] = labels[param];

    const checks = [
      {
        cond: curr > cfg.hard_max,
        severity: "critical",
        triggerType: "current",
        dir: "high",
        val: curr,
        thresh: cfg.hard_max,
        kind: "hard safety ceiling",
      },
      {
        cond: curr > cfg.target_max,
        severity: "critical",
        triggerType: "current",
        dir: "high",
        val: curr,
        thresh: cfg.target_max,
        kind: "upper target",
      },
      {
        cond: pred !== null && pred > cfg.hard_max,
        severity: "critical",
        triggerType: "predicted",
        dir: "high",
        val: pred,
        thresh: cfg.hard_max,
        kind: "hard safety ceiling",
      },
      {
        cond: pred !== null && pred > cfg.target_max,
        severity: "advisory",
        triggerType: "predicted",
        dir: "high",
        val: pred,
        thresh: cfg.target_max,
        kind: "upper target",
      },
      {
        cond: curr < cfg.hard_min,
        severity: "critical",
        triggerType: "current",
        dir: "low",
        val: curr,
        thresh: cfg.hard_min,
        kind: "hard safety floor",
      },
      {
        cond: curr < cfg.target_min,
        severity: "critical",
        triggerType: "current",
        dir: "low",
        val: curr,
        thresh: cfg.target_min,
        kind: "lower target",
      },
      {
        cond: pred !== null && pred < cfg.hard_min,
        severity: "critical",
        triggerType: "predicted",
        dir: "low",
        val: pred,
        thresh: cfg.hard_min,
        kind: "hard safety floor",
      },
      {
        cond: pred !== null && pred < cfg.target_min,
        severity: "advisory",
        triggerType: "predicted",
        dir: "low",
        val: pred,
        thresh: cfg.target_min,
        kind: "lower target",
      },
    ];

    const match = checks.find((c) => c.cond);
    if (match) {
      const action = actions[`${param}_${match.dir}`];
      const comp = match.dir === "high" ? "exceeds" : "falls below";
      const alert = {
        id: demoStore.nextAlertId++,
        created_at: new Date().toISOString(),
        parameter: param,
        severity: match.severity,
        trigger_type: match.triggerType,
        direction: match.dir,
        metric_value: Number(match.val.toFixed(2)),
        threshold_value: Number(match.thresh.toFixed(2)),
        title:
          match.triggerType === "current"
            ? `${match.severity === "critical" ? "CRITICAL: " : ""}${label} ${
                match.dir === "high" ? "High" : "Low"
              }`
            : `${match.severity === "critical" ? "CRITICAL " : ""}Predictive Advisory: ${label} ${
                match.dir === "high" ? "Spike" : "Drop"
              }`,
        message:
          match.triggerType === "current"
            ? `${action}: current ${label.toLowerCase()} ${match.val.toFixed(1)}${unit} ${comp} ${match.kind} ${match.thresh.toFixed(1)}${unit}.`
            : `${action}: predicted ${label.toLowerCase()} ${match.val.toFixed(1)}${unit} ${comp} ${match.kind} ${match.thresh.toFixed(1)}${unit} in 60 mins.`,
        acknowledged: false,
        acknowledged_at: null,
      };
      demoStore.alerts.unshift(alert);
      triggered.push(alert);
    }
  }
  return triggered;
}

// --- Public API Client ---
export function getApiConfig() {
  return { ...state };
}

export function setApiConfig({ baseUrl, demoMode }) {
  if (typeof baseUrl === "string" && baseUrl.trim()) {
    state.baseUrl = baseUrl.trim().replace(/\/+$/, "");
  }
  if (typeof demoMode === "boolean") {
    state.demoMode = demoMode;
  }
  return getApiConfig();
}

async function requestJson(path, options = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 7000);
  try {
    const res = await fetch(`${state.baseUrl}${path}`, {
      ...options,
      signal: controller.signal,
      headers: {
        "Content-Type": "application/json",
        ...(options.headers || {}),
      },
    });
    if (!res.ok) {
      const errText = await res.text();
      throw new Error(`HTTP ${res.status}: ${errText}`);
    }
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

export async function checkHealth() {
  if (state.demoMode) {
    return { status: "demo", ml_artifacts_loaded: true };
  }
  return requestJson("/health");
}

export async function fetchDashboard() {
  if (state.demoMode) {
    return {
      latest_reading: demoStore.history[demoStore.history.length - 1],
      history_24h: [...demoStore.history],
      latest_forecast: demoStore.forecast,
      targets: [...demoStore.targets],
      alerts: [...demoStore.alerts],
    };
  }
  return requestJson("/api/dashboard");
}

export async function submitReading(payload) {
  if (state.demoMode) {
    const nowIso = new Date().toISOString();
    const saved = {
      id: demoStore.history.length + 1,
      timestamp: nowIso,
      temperature: Number(payload.temperature),
      humidity: Number(payload.humidity),
      soil_moisture: Number(payload.soil_moisture),
      light: Number(payload.light),
      source: payload.source || "manual",
      created_at: nowIso,
    };
    demoStore.history.push(saved);
    const forecast = computeDemoForecast(saved, demoStore.history);
    demoStore.forecast = forecast;
    const triggered = evaluateDemoAlerts(saved, forecast);
    return {
      reading: saved,
      forecast,
      triggered_alerts: triggered,
    };
  }
  return requestJson("/api/readings", {
    method: "POST",
    body: JSON.stringify({ ...payload, source: payload.source || "manual" }),
  });
}

export async function updateTargets(targetsList) {
  if (state.demoMode) {
    const nowIso = new Date().toISOString();
    demoStore.targets = demoStore.targets.map((existing) => {
      const patch = targetsList.find((t) => t.parameter === existing.parameter);
      if (!patch) return existing;
      return {
        ...existing,
        target_min: Number(patch.target_min),
        target_max: Number(patch.target_max),
        hard_min:
          patch.hard_min !== undefined ? Number(patch.hard_min) : existing.hard_min,
        hard_max:
          patch.hard_max !== undefined ? Number(patch.hard_max) : existing.hard_max,
        updated_at: nowIso,
      };
    });
    return [...demoStore.targets];
  }
  return requestJson("/api/targets", {
    method: "PUT",
    body: JSON.stringify({ targets: targetsList }),
  });
}

export async function acknowledgeAlert(alertId) {
  if (state.demoMode) {
    const found = demoStore.alerts.find((a) => a.id === alertId);
    if (found) {
      found.acknowledged = true;
      found.acknowledged_at = new Date().toISOString();
    }
    return found;
  }
  return requestJson(`/api/alerts/${alertId}/acknowledge`, {
    method: "POST",
  });
}

export async function registerDeviceToken(token, deviceName = "Android Device") {
  if (state.demoMode) {
    return {
      status: "demo-registered",
      token,
      platform: "android",
      registered_at: new Date().toISOString(),
    };
  }
  return requestJson("/api/devices/register", {
    method: "POST",
    body: JSON.stringify({
      token,
      platform: "android",
      device_name: deviceName,
    }),
  });
}
