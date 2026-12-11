import React from "react";
import {
  ActivityIndicator,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";

import TrendChart from "../components/TrendChart";
import { COLORS, PARAM_META } from "../theme";

function getStatus(val, pred, cfg) {
  if (!cfg || val === undefined || val === null) {
    return { label: "No Target", bg: COLORS.surfaceMuted, color: COLORS.textMuted };
  }
  if (val < cfg.hard_min || val > cfg.hard_max || val < cfg.target_min || val > cfg.target_max) {
    return { label: "Critical", bg: COLORS.criticalBg, color: COLORS.critical };
  }
  if (
    pred !== null &&
    pred !== undefined &&
    (pred < cfg.target_min || pred > cfg.target_max)
  ) {
    return { label: "Advisory", bg: COLORS.advisoryBg, color: COLORS.advisory };
  }
  return { label: "Optimal", bg: COLORS.primarySoft, color: COLORS.primary };
}

function formatDelta(curr, pred, unit) {
  if (pred === null || pred === undefined || curr === null || curr === undefined) {
    return null;
  }
  const diff = pred - curr;
  const sign = diff >= 0 ? "+" : "";
  return `${sign}${diff.toFixed(1)}${unit}`;
}

export default function DashboardScreen({
  dashboard,
  loading,
  error,
  onRefresh,
  onOpenAlerts,
  onOpenManual,
}) {
  const latest = dashboard?.latest_reading;
  const forecast = dashboard?.latest_forecast;
  const targets = dashboard?.targets || [];
  const alerts = dashboard?.alerts || [];
  const unreadAlerts = alerts.filter((a) => !a.acknowledged);

  const forecastByParam = {
    temperature: forecast?.predicted_temperature ?? null,
    humidity: forecast?.predicted_humidity ?? null,
    soil_moisture: forecast?.predicted_soil_moisture ?? null,
    light: null,
  };

  return (
    <ScrollView
      style={styles.container}
      contentContainerStyle={styles.content}
      refreshControl={
        <RefreshControl refreshing={loading} onRefresh={onRefresh} tintColor={COLORS.primary} />
      }
    >
      {error ? (
        <View style={styles.errorBanner}>
          <Ionicons name="cloud-offline-outline" size={18} color={COLORS.critical} />
          <Text style={styles.errorText}>
            {error} — Pull to refresh or switch to Demo Mode in Targets tab.
          </Text>
        </View>
      ) : null}

      {/* Active Alerts Summary Banner */}
      <TouchableOpacity
        style={[
          styles.alertSummary,
          unreadAlerts.some((a) => a.severity === "critical")
            ? styles.alertCritical
            : unreadAlerts.length > 0
            ? styles.alertAdvisory
            : styles.alertCalm,
        ]}
        onPress={onOpenAlerts}
      >
        <View style={styles.alertLeft}>
          <Ionicons
            name={unreadAlerts.length > 0 ? "notifications-outline" : "shield-checkmark-outline"}
            size={22}
            color={
              unreadAlerts.some((a) => a.severity === "critical")
                ? COLORS.critical
                : unreadAlerts.length > 0
                ? COLORS.advisory
                : COLORS.primary
            }
          />
          <View style={{ flex: 1 }}>
            <Text style={styles.alertSummaryTitle}>
              {unreadAlerts.length > 0
                ? `${unreadAlerts.length} Active Climate Alert${unreadAlerts.length > 1 ? "s" : ""}`
                : "Greenhouse Microclimate Stable"}
            </Text>
            <Text style={styles.alertSummarySub} numberOfLines={1}>
              {unreadAlerts.length > 0
                ? unreadAlerts[0].message
                : "All monitored parameters within crop targets"}
            </Text>
          </View>
        </View>
        <Ionicons name="chevron-forward" size={18} color={COLORS.textMuted} />
      </TouchableOpacity>

      {loading && !latest ? (
        <View style={styles.loaderBox}>
          <ActivityIndicator size="large" color={COLORS.primary} />
          <Text style={styles.loaderText}>Loading greenhouse telemetry...</Text>
        </View>
      ) : null}

      {/* Sensor Cards Grid */}
      <View style={styles.grid}>
        {["temperature", "humidity", "soil_moisture", "light"].map((param) => {
          const meta = PARAM_META[param];
          const currVal = latest ? latest[param] : null;
          const predVal = forecastByParam[param];
          const cfg = targets.find((t) => t.parameter === param);
          const status = getStatus(currVal, predVal, cfg);
          const delta = formatDelta(currVal, predVal, meta.unit);

          return (
            <View key={param} style={styles.sensorCard}>
              <View style={styles.cardTop}>
                <View style={[styles.iconWrap, { backgroundColor: `${meta.color}18` }]}>
                  <Ionicons name={meta.icon} size={18} color={meta.color} />
                </View>
                <View style={[styles.statusBadge, { backgroundColor: status.bg }]}>
                  <Text style={[styles.statusText, { color: status.color }]}>
                    {status.label}
                  </Text>
                </View>
              </View>

              <Text style={styles.cardLabel}>{meta.label}</Text>
              <Text style={styles.cardValue}>
                {currVal !== null
                  ? param === "light"
                    ? `${Math.round(currVal).toLocaleString()} ${meta.unit}`
                    : `${currVal.toFixed(1)} ${meta.unit}`
                  : "--"}
              </Text>

              {cfg ? (
                <Text style={styles.targetText}>
                  Target: {cfg.target_min}–{cfg.target_max} {meta.unit}
                </Text>
              ) : null}

              {predVal !== null ? (
                <View style={styles.forecastBadge}>
                  <Ionicons name="trending-up-outline" size={13} color={COLORS.primary} />
                  <Text style={styles.forecastBadgeText}>
                    60m: {predVal.toFixed(1)}
                    {meta.unit} ({delta})
                  </Text>
                </View>
              ) : (
                <View style={styles.forecastBadgeMuted}>
                  <Text style={styles.forecastBadgeMutedText}>
                    Source: {latest?.source || "sensor"}
                  </Text>
                </View>
              )}
            </View>
          );
        })}
      </View>

      {/* Trend Chart */}
      <TrendChart
        history={dashboard?.history_24h || []}
        forecast={forecast}
        targets={targets}
      />

      {/* Quick Action */}
      <TouchableOpacity style={styles.ctaBtn} onPress={onOpenManual}>
        <Ionicons name="add-circle-outline" size={20} color="#FFFFFF" />
        <Text style={styles.ctaText}>Log Manual Reading & Forecast</Text>
      </TouchableOpacity>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: COLORS.bg },
  content: { padding: 14, paddingBottom: 28 },
  errorBanner: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    backgroundColor: COLORS.criticalBg,
    padding: 12,
    borderRadius: 12,
    marginBottom: 12,
  },
  errorText: { flex: 1, color: COLORS.critical, fontSize: 12, fontWeight: "600" },
  alertSummary: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    padding: 13,
    borderRadius: 14,
    borderWidth: 1,
    marginBottom: 14,
  },
  alertCalm: { backgroundColor: COLORS.primarySoft, borderColor: "#A7F3D0" },
  alertAdvisory: { backgroundColor: COLORS.advisoryBg, borderColor: "#FDE68A" },
  alertCritical: { backgroundColor: COLORS.criticalBg, borderColor: "#FECACA" },
  alertLeft: { flexDirection: "row", alignItems: "center", gap: 10, flex: 1 },
  alertSummaryTitle: { fontSize: 14, fontWeight: "700", color: COLORS.text },
  alertSummarySub: { fontSize: 12, color: COLORS.textMuted, marginTop: 2 },
  loaderBox: { paddingVertical: 32, alignItems: "center", gap: 8 },
  loaderText: { color: COLORS.textMuted, fontSize: 13 },
  grid: {
    flexDirection: "row",
    flexWrap: "wrap",
    justifyContent: "space-between",
    gap: 10,
    marginBottom: 14,
  },
  sensorCard: {
    width: "48.3%",
    backgroundColor: COLORS.surface,
    borderRadius: 16,
    padding: 13,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  cardTop: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 8,
  },
  iconWrap: {
    width: 32,
    height: 32,
    borderRadius: 10,
    alignItems: "center",
    justifyContent: "center",
  },
  statusBadge: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
  },
  statusText: { fontSize: 11, fontWeight: "700" },
  cardLabel: { fontSize: 12, color: COLORS.textMuted, fontWeight: "600" },
  cardValue: { fontSize: 20, fontWeight: "800", color: COLORS.text, marginTop: 2 },
  targetText: { fontSize: 11, color: COLORS.textMuted, marginTop: 3 },
  forecastBadge: {
    marginTop: 8,
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    backgroundColor: COLORS.primarySoft,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 8,
  },
  forecastBadgeText: { fontSize: 11, fontWeight: "700", color: COLORS.primary },
  forecastBadgeMuted: {
    marginTop: 8,
    backgroundColor: COLORS.surfaceMuted,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 8,
  },
  forecastBadgeMutedText: { fontSize: 11, color: COLORS.textMuted, fontWeight: "600" },
  ctaBtn: {
    backgroundColor: COLORS.primary,
    borderRadius: 14,
    paddingVertical: 14,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
  },
  ctaText: { color: "#FFFFFF", fontSize: 15, fontWeight: "700" },
});
