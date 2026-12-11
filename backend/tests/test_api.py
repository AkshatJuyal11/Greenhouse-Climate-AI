"""End-to-end tests for the Greenhouse FastAPI backend, ML predictor, and alert engine."""

from __future__ import annotations

import os
import sys
import tempfile
import unittest
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(BACKEND_DIR))

from fastapi.testclient import TestClient  # noqa: E402

import database  # noqa: E402
from main import app  # noqa: E402


class GreenhouseBackendTests(unittest.TestCase):
    def setUp(self) -> None:
        self._tmpdir = tempfile.TemporaryDirectory()
        self._db_path = Path(self._tmpdir.name) / "test_greenhouse.db"
        os.environ["GREENHOUSE_DB_PATH"] = str(self._db_path)
        self.client_cm = TestClient(app)
        self.client = self.client_cm.__enter__()

    def tearDown(self) -> None:
        self.client_cm.__exit__(None, None, None)
        os.environ.pop("GREENHOUSE_DB_PATH", None)
        self._tmpdir.cleanup()

    def test_health_and_dashboard_seeded(self) -> None:
        res = self.client.get("/health")
        self.assertEqual(res.status_code, 200)
        body = res.json()
        self.assertEqual(body["status"], "ok")
        self.assertTrue(body["ml_artifacts_loaded"])

        dash = self.client.get("/api/dashboard")
        self.assertEqual(dash.status_code, 200)
        d = dash.json()
        self.assertIsNotNone(d["latest_reading"])
        self.assertIsNotNone(d["latest_forecast"])
        self.assertGreaterEqual(len(d["history_24h"]), 100)
        self.assertEqual(len(d["targets"]), 4)

    def test_ingest_reading_triggers_alert_with_cooldown(self) -> None:
        # Submit an extreme heatwave + dry soil reading -> should trigger critical alerts
        payload = {
            "temperature": 36.5,
            "humidity": 28.0,
            "soil_moisture": 22.0,
            "light": 48000.0,
            "source": "manual",
        }
        res1 = self.client.post("/api/readings", json=payload)
        self.assertEqual(res1.status_code, 200)
        data1 = res1.json()
        self.assertIn("forecast", data1)
        self.assertGreaterEqual(len(data1["triggered_alerts"]), 3)
        severities = {a["parameter"]: a["severity"] for a in data1["triggered_alerts"]}
        self.assertEqual(severities["temperature"], "critical")
        self.assertEqual(severities["soil_moisture"], "critical")

        # Repeat near-identical reading immediately -> cooldown prevents alert spam
        res2 = self.client.post("/api/readings", json=payload)
        self.assertEqual(res2.status_code, 200)
        self.assertEqual(len(res2.json()["triggered_alerts"]), 0)

        # Acknowledge first alert
        alert_id = data1["triggered_alerts"][0]["id"]
        ack = self.client.post(f"/api/alerts/{alert_id}/acknowledge")
        self.assertEqual(ack.status_code, 200)
        self.assertTrue(ack.json()["acknowledged"])

    def test_targets_update_and_device_register(self) -> None:
        update_payload = {
            "targets": [
                {
                    "parameter": "temperature",
                    "target_min": 19.0,
                    "target_max": 29.0,
                    "hard_min": 12.0,
                    "hard_max": 35.0,
                }
            ]
        }
        res = self.client.put("/api/targets", json=update_payload)
        self.assertEqual(res.status_code, 200)
        temp_cfg = next(t for t in res.json() if t["parameter"] == "temperature")
        self.assertEqual(temp_cfg["target_min"], 19.0)
        self.assertEqual(temp_cfg["target_max"], 29.0)

        reg = self.client.post(
            "/api/devices/register",
            json={
                "token": "ExponentPushToken[test-device-12345]",
                "platform": "android",
                "device_name": "Pixel Test",
            },
        )
        self.assertEqual(reg.status_code, 200)
        self.assertEqual(reg.json()["status"], "registered")
        self.assertIn("ExponentPushToken[test-device-12345]", database.get_registered_tokens())

    def test_predictive_advisory_and_hysteresis(self) -> None:
        import alert_engine

        targets = database.get_targets()
        reading = {
            "temperature": 29.4,  # Within [18, 30]
            "humidity": 55.0,
            "soil_moisture": 50.0,
            "light": 25000.0,
        }
        forecast = {
            "horizon_minutes": 60,
            "predicted_temperature": 31.6,  # Exceeds 30.0 target -> advisory
            "predicted_humidity": 52.0,
            "predicted_soil_moisture": 48.0,
        }
        alerts = alert_engine.evaluate_alerts(reading, forecast, targets)
        self.assertEqual(len(alerts), 1)
        self.assertEqual(alerts[0]["severity"], "advisory")
        self.assertEqual(alerts[0]["trigger_type"], "predicted")
        self.assertEqual(alerts[0]["parameter"], "temperature")

        # Value hovers inside hysteresis band (29.5 > 30.0 - 0.8 = 29.2), state stays active
        forecast_hover = dict(forecast, predicted_temperature=29.5)
        self.assertEqual(alert_engine.evaluate_alerts(reading, forecast_hover, targets), [])
        self.assertEqual(database.get_alert_state("temperature")["active_high"], 1)

        # Value drops cleanly below hysteresis floor (28.5 <= 29.2) -> state resets
        reading_cool = dict(reading, temperature=28.0)
        forecast_cool = dict(forecast, predicted_temperature=28.5)
        self.assertEqual(alert_engine.evaluate_alerts(reading_cool, forecast_cool, targets), [])
        self.assertEqual(database.get_alert_state("temperature")["active_high"], 0)


if __name__ == "__main__":
    unittest.main()
