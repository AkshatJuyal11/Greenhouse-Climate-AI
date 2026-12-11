import React, { useState } from "react";
import {
  ActivityIndicator,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import Slider from "@react-native-community/slider";
import { Ionicons } from "@expo/vector-icons";

import { getApiConfig, submitReading } from "../services/api";
import { scheduleLocalAlertPreview } from "../services/notifications";
import { COLORS, PARAM_META } from "../theme";

const PRESETS = [
  {
    name: "Optimal",
    values: { temperature: 24.5, humidity: 62, soil_moisture: 58, light: 28000 },
  },
  {
    name: "Heatwave",
    values: { temperature: 34.2, humidity: 34, soil_moisture: 36, light: 54000 },
  },
  {
    name: "Dry Spell",
    values: { temperature: 28.5, humidity: 44, soil_moisture: 23, light: 42000 },
  },
  {
    name: "Cold Damp",
    values: { temperature: 13.0, humidity: 89, soil_moisture: 68, light: 1200 },
  },
];

export default function ManualInputScreen({ onSubmitted }) {
  const [values, setValues] = useState({
    temperature: 25.0,
    humidity: 60.0,
    soil_moisture: 55.0,
    light: 26000,
  });
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState(null);
  const [result, setResult] = useState(null);

  const updateParam = (key, rawNum) => {
    const meta = PARAM_META[key];
    const num = Number(rawNum);
    if (Number.isNaN(num)) return;
    const clamped = Math.min(meta.maxRange, Math.max(meta.minRange, num));
    setValues((prev) => ({
      ...prev,
      [key]: key === "light" ? Math.round(clamped) : Number(clamped.toFixed(1)),
    }));
  };

  const handleSubmit = async () => {
    setSubmitting(true);
    setError(null);
    try {
      const response = await submitReading({
        temperature: values.temperature,
        humidity: values.humidity,
        soil_moisture: values.soil_moisture,
        light: values.light,
        source: "manual",
      });
      setResult(response);
      if (getApiConfig().demoMode && response.triggered_alerts?.length) {
        await scheduleLocalAlertPreview(response.triggered_alerts[0]).catch(() => {});
      }
      if (onSubmitted) {
        onSubmitted(response);
      }
    } catch (err) {
      setError(err?.message || "Failed to submit reading.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content}>
      <View style={styles.introCard}>
        <Text style={styles.introTitle}>Manual Sensor Entry</Text>
        <Text style={styles.introSub}>
          Uses the same normalized schema as future ESP32 telemetry. Submit values to run 60-minute ML forecasting and predictive alert checks.
        </Text>
      </View>

      {/* Quick Test Presets */}
      <Text style={styles.sectionLabel}>Quick Test Scenarios</Text>
      <View style={styles.presetRow}>
        {PRESETS.map((preset) => (
          <TouchableOpacity
            key={preset.name}
            style={styles.presetChip}
            onPress={() => setValues({ ...preset.values })}
          >
            <Text style={styles.presetText}>{preset.name}</Text>
          </TouchableOpacity>
        ))}
      </View>

      {/* Parameter Sliders + Numeric Inputs */}
      {["temperature", "humidity", "soil_moisture", "light"].map((key) => {
        const meta = PARAM_META[key];
        const val = values[key];
        return (
          <View key={key} style={styles.inputCard}>
            <View style={styles.inputHeader}>
              <View style={styles.labelRow}>
                <Ionicons name={meta.icon} size={18} color={meta.color} />
                <Text style={styles.paramLabel}>{meta.label}</Text>
              </View>
              <View style={styles.numericWrap}>
                <TextInput
                  style={styles.numericInput}
                  keyboardType="numeric"
                  value={String(val)}
                  onChangeText={(txt) => {
                    if (txt === "" || txt === "-" || txt.endsWith(".")) return;
                    updateParam(key, txt);
                  }}
                />
                <Text style={styles.unitText}>{meta.unit}</Text>
              </View>
            </View>

            <Slider
              style={styles.slider}
              minimumValue={meta.minRange}
              maximumValue={meta.maxRange}
              step={meta.step}
              value={val}
              minimumTrackTintColor={meta.color}
              maximumTrackTintColor={COLORS.border}
              thumbTintColor={meta.color}
              onValueChange={(v) => updateParam(key, v)}
            />
            <View style={styles.rangeLabels}>
              <Text style={styles.rangeText}>
                {meta.minRange} {meta.unit}
              </Text>
              <Text style={styles.rangeText}>
                {meta.maxRange.toLocaleString()} {meta.unit}
              </Text>
            </View>
          </View>
        );
      })}

      {error ? (
        <View style={styles.errorBox}>
          <Ionicons name="alert-circle-outline" size={18} color={COLORS.critical} />
          <Text style={styles.errorText}>{error}</Text>
        </View>
      ) : null}

      <TouchableOpacity
        style={[styles.submitBtn, submitting && styles.submitBtnDisabled]}
        onPress={handleSubmit}
        disabled={submitting}
      >
        {submitting ? (
          <ActivityIndicator color="#FFFFFF" />
        ) : (
          <>
            <Ionicons name="analytics-outline" size={20} color="#FFFFFF" />
            <Text style={styles.submitText}>Submit & Predict</Text>
          </>
        )}
      </TouchableOpacity>

      {/* Immediate Result: Forecast + Triggered Alerts */}
      {result ? (
        <View style={styles.resultWrap}>
          <View style={styles.forecastCard}>
            <View style={styles.forecastHeader}>
              <Ionicons name="sparkles-outline" size={18} color={COLORS.primary} />
              <Text style={styles.forecastTitle}>
                60-Minute ML Forecast ({result.forecast?.horizon_minutes || 60}m ahead)
              </Text>
            </View>

            <View style={styles.forecastGrid}>
              <View style={styles.forecastCol}>
                <Text style={styles.fLabel}>Temp</Text>
                <Text style={styles.fVal}>
                  {result.forecast.predicted_temperature.toFixed(1)} °C
                </Text>
                <Text style={styles.fModel}>
                  {result.forecast.model_info?.temperature || "ML"}
                </Text>
              </View>
              <View style={styles.forecastCol}>
                <Text style={styles.fLabel}>Humidity</Text>
                <Text style={styles.fVal}>
                  {result.forecast.predicted_humidity.toFixed(1)} %
                </Text>
                <Text style={styles.fModel}>
                  {result.forecast.model_info?.humidity || "ML"}
                </Text>
              </View>
              <View style={styles.forecastCol}>
                <Text style={styles.fLabel}>Soil Moisture</Text>
                <Text style={styles.fVal}>
                  {result.forecast.predicted_soil_moisture.toFixed(1)} %
                </Text>
                <Text style={styles.fModel}>
                  {result.forecast.model_info?.soil_moisture || "ML"}
                </Text>
              </View>
            </View>
          </View>

          {result.triggered_alerts && result.triggered_alerts.length > 0 ? (
            result.triggered_alerts.map((alert) => {
              const isCritical = alert.severity === "critical";
              return (
                <View
                  key={alert.id}
                  style={[
                    styles.alertBanner,
                    isCritical ? styles.bannerCritical : styles.bannerAdvisory,
                  ]}
                >
                  <Ionicons
                    name={isCritical ? "warning" : "notifications"}
                    size={20}
                    color={isCritical ? COLORS.critical : COLORS.advisory}
                  />
                  <View style={{ flex: 1 }}>
                    <Text
                      style={[
                        styles.bannerTitle,
                        { color: isCritical ? COLORS.critical : COLORS.advisory },
                      ]}
                    >
                      {alert.title}
                    </Text>
                    <Text style={styles.bannerMsg}>{alert.message}</Text>
                  </View>
                </View>
              );
            })
          ) : (
            <View style={styles.okBanner}>
              <Ionicons name="checkmark-circle" size={20} color={COLORS.primary} />
              <Text style={styles.okText}>
                Reading stored and forecasted within crop target ranges (or in alert cooldown).
              </Text>
            </View>
          )}
        </View>
      ) : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: COLORS.bg },
  content: { padding: 14, paddingBottom: 32 },
  introCard: {
    backgroundColor: COLORS.surface,
    borderRadius: 14,
    padding: 13,
    borderWidth: 1,
    borderColor: COLORS.border,
    marginBottom: 12,
  },
  introTitle: { fontSize: 16, fontWeight: "700", color: COLORS.text },
  introSub: { fontSize: 12, color: COLORS.textMuted, marginTop: 4, lineHeight: 17 },
  sectionLabel: {
    fontSize: 12,
    fontWeight: "700",
    color: COLORS.textMuted,
    marginBottom: 6,
    textTransform: "uppercase",
    letterSpacing: 0.5,
  },
  presetRow: { flexDirection: "row", flexWrap: "wrap", gap: 8, marginBottom: 12 },
  presetChip: {
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.border,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 999,
  },
  presetText: { fontSize: 12, fontWeight: "700", color: COLORS.primary },
  inputCard: {
    backgroundColor: COLORS.surface,
    borderRadius: 14,
    padding: 13,
    borderWidth: 1,
    borderColor: COLORS.border,
    marginBottom: 10,
  },
  inputHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  labelRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  paramLabel: { fontSize: 14, fontWeight: "700", color: COLORS.text },
  numericWrap: { flexDirection: "row", alignItems: "center", gap: 6 },
  numericInput: {
    borderWidth: 1,
    borderColor: COLORS.border,
    backgroundColor: COLORS.bg,
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 4,
    minWidth: 68,
    textAlign: "right",
    fontSize: 14,
    fontWeight: "700",
    color: COLORS.text,
  },
  unitText: { fontSize: 12, fontWeight: "600", color: COLORS.textMuted, width: 26 },
  slider: { width: "100%", height: 36, marginTop: 4 },
  rangeLabels: { flexDirection: "row", justifyContent: "space-between" },
  rangeText: { fontSize: 11, color: COLORS.textMuted },
  errorBox: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    backgroundColor: COLORS.criticalBg,
    padding: 12,
    borderRadius: 12,
    marginBottom: 10,
  },
  errorText: { flex: 1, color: COLORS.critical, fontSize: 12, fontWeight: "600" },
  submitBtn: {
    backgroundColor: COLORS.primary,
    borderRadius: 14,
    paddingVertical: 15,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    marginTop: 4,
  },
  submitBtnDisabled: { opacity: 0.7 },
  submitText: { color: "#FFFFFF", fontSize: 15, fontWeight: "700" },
  resultWrap: { marginTop: 14, gap: 10 },
  forecastCard: {
    backgroundColor: COLORS.surface,
    borderRadius: 14,
    padding: 14,
    borderWidth: 1,
    borderColor: "#A7F3D0",
  },
  forecastHeader: { flexDirection: "row", alignItems: "center", gap: 6, marginBottom: 10 },
  forecastTitle: { fontSize: 14, fontWeight: "700", color: COLORS.primary },
  forecastGrid: { flexDirection: "row", justifyContent: "space-between", gap: 8 },
  forecastCol: {
    flex: 1,
    backgroundColor: COLORS.bg,
    borderRadius: 10,
    padding: 10,
    alignItems: "center",
  },
  fLabel: { fontSize: 11, color: COLORS.textMuted, fontWeight: "600" },
  fVal: { fontSize: 16, fontWeight: "800", color: COLORS.text, marginTop: 3 },
  fModel: { fontSize: 10, color: COLORS.primary, fontWeight: "700", marginTop: 2 },
  alertBanner: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 10,
    padding: 12,
    borderRadius: 12,
    borderWidth: 1,
  },
  bannerCritical: { backgroundColor: COLORS.criticalBg, borderColor: "#FECACA" },
  bannerAdvisory: { backgroundColor: COLORS.advisoryBg, borderColor: "#FDE68A" },
  bannerTitle: { fontSize: 13, fontWeight: "800" },
  bannerMsg: { fontSize: 12, color: COLORS.text, marginTop: 2, lineHeight: 17 },
  okBanner: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    backgroundColor: COLORS.primarySoft,
    padding: 12,
    borderRadius: 12,
  },
  okText: { flex: 1, fontSize: 12, fontWeight: "600", color: COLORS.primary },
});
