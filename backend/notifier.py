"""Expo Push API notification dispatcher with safe fallback logging."""

from __future__ import annotations

import logging
from typing import Any

import httpx

import database

logger = logging.getLogger(__name__)

EXPO_PUSH_URL = "https://exp.host/--/api/v2/push/send"


async def dispatch_push_notifications(alerts: list[dict[str, Any]]) -> dict[str, Any]:
    """Send push notifications to all registered ExpoPushTokens for triggered alerts."""
    if not alerts:
        return {"sent": 0, "skipped": 0, "reason": "no_alerts"}

    tokens = database.get_registered_tokens()
    if not tokens:
        for alert in alerts:
            logger.info(
                "[PUSH FALLBACK - NO REGISTERED DEVICES] (%s) %s: %s",
                alert["severity"].upper(),
                alert["title"],
                alert["message"],
            )
        return {"sent": 0, "skipped": len(alerts), "reason": "no_registered_tokens"}

    messages: list[dict[str, Any]] = []
    for alert in alerts:
        for token in tokens:
            if not (token.startswith("ExponentPushToken[") or token.startswith("ExpoPushToken[")):
                logger.warning("Skipping invalid Expo push token format: %s", token)
                continue
            messages.append(
                {
                    "to": token,
                    "sound": "default",
                    "channelId": "greenhouse-alerts",
                    "priority": "high" if alert["severity"] == "critical" else "default",
                    "title": alert["title"],
                    "body": alert["message"],
                    "data": {
                        "alertId": alert["id"],
                        "parameter": alert["parameter"],
                        "severity": alert["severity"],
                        "triggerType": alert["trigger_type"],
                    },
                }
            )

    if not messages:
        return {"sent": 0, "skipped": len(alerts), "reason": "no_valid_tokens"}

    try:
        async with httpx.AsyncClient(timeout=8.0) as client:
            resp = await client.post(
                EXPO_PUSH_URL,
                json=messages,
                headers={
                    "Accept": "application/json",
                    "Accept-encoding": "gzip, deflate",
                    "Content-Type": "application/json",
                },
            )
            resp.raise_for_status()
            payload = resp.json()
            logger.info("Sent %d Expo push notification(s): %s", len(messages), payload)
            return {"sent": len(messages), "response": payload}
    except Exception as exc:
        logger.warning("Expo push delivery failed (logged locally): %s", exc)
        for alert in alerts:
            logger.info(
                "[PUSH FALLBACK - DELIVERY ERROR] (%s) %s: %s",
                alert["severity"].upper(),
                alert["title"],
                alert["message"],
            )
        return {"sent": 0, "error": str(exc)}
