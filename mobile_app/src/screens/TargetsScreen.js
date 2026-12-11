import React, { useEffect, useState } from "react";
import {
  ActivityIndicator,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";

import {
  checkHealth,
  getApiConfig,
  setApiConfig,
  updateTargets,
} from "../services/api";
import { registerForPushNotificationsAsync } from "../services/notifications";
import { COLORS, PARAM_META } from "../theme";

export default function TargetsScreen({ targets = [], onSaved, onConnectionChanged }) {
  const [drafts, setDrafts] = useState({});
  const [saving, setSaving] = useState(false);
  const [statusMsg, setStatusMsg] = useState(null);
  const [errorMsg, setErrorMsg] = useState(null);

  const initialCfg = getApiConfig();
  const [apiUrl, setApiUrl] = useState(initialCfg.baseUrl);
  const [demoMode, setDemoMode] = useState(initialCfg.demoMode);
  const [pushStatus, setPushStatus] = useState(null);

  useEffect(() => {
    const map = {};
    for (const t of targets) {
      map[t.parameter] = {
        target_min: String(t.target_min),
        target_max: String(t.target_max),
        hard_min: String(t.hard_min),
        hard_max: String(t.hard_max),
      };
    }
    setDrafts(map);
  }, [targets]);

  const setField = (param, field, val) => {
    setDrafts((prev) => ({
      ...prev,
      [param]: {
        ...(prev[param] || {}),
        [field]: val,
      },
    }));
  };

  const handleSaveTargets = async () => {
    setSaving(true);
    setStatusMsg(null);
    setErrorMsg(null);
    try {
      const payload = Object.entries(drafts).map(([parameter, vals]) => {
        const tMin = Number(vals.target_min);
        const tMax = Number(vals.target_max);
        const hMin = Number(vals.hard_min);
        const hMax = Number(vals.hard_max);
        if ([tMin, tMax, hMin, hMax].some(Number.isNaN)) {
          throw new Error(`Invalid numeric value for ${parameter}`);
        }
        if (tMin >= tMax) {
          throw new Error(`${parameter}: target min must be less than target max`);
        }
        if (hMin > tMin || hMax < tMax) {
          throw new Error(`${parameter}: hard bounds must enclose target range`);
        }
        return {
          parameter,
          target_min: tMin,
          target_max: tMax,
          hard_min: hMin,
          hard_max: hMax,
        };
      });

      await updateTargets(payload);
      setStatusMsg("Crop target thresholds saved successfully.");
      if (onSaved) await onSaved();
    } catch (err) {
      setErrorMsg(err?.message || "Failed to update targets.");
    } finally {
      setSaving(false);
    }
  };

  const handleApplyConnection = async (nextDemo) => {
    setStatusMsg(null);
    setErrorMsg(null);
    setApiConfig({ baseUrl: apiUrl, demoMode: nextDemo });
    setDemoMode(nextDemo);
    if (!nextDemo) {
      try {
        const health = await checkHealth();
        setStatusMsg(
          `Connected to FastAPI (${health.ml_artifacts_loaded ? "ML models ready" : "fallback predictor"}).`
        );
      } catch (err) {
        setErrorMsg(`Cannot reach ${apiUrl}: ${err?.message || "Network error"}`);
      }
    } else {
      setStatusMsg("Offline Demo Mode enabled (local simulation active).");
    }
    if (onConnectionChanged) await onConnectionChanged();
  };

  const handleRegisterPush = async () => {
    const res = await registerForPushNotificationsAsync();
    setPushStatus(res.ok ? `Token registered: ${res.token}` : res.reason);
  };

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content}>
      {/* Backend & Demo Toggle Card */}
      <View style={styles.card}>
        <Text style={styles.cardTitle}>Backend & Push Settings</Text>
        <View style={styles.switchRow}>
          <View style={{ flex: 1 }}>
            <Text style={styles.switchLabel}>Offline / Demo Fallback Mode</Text>
            <Text style={styles.switchSub}>
              Simulate readings, 60m forecasts, and alerts without a live server
            </Text>
          </View>
          <Switch
            value={demoMode}
            onValueChange={(v) => handleApplyConnection(v)}
            trackColor={{ false: COLORS.border, true: COLORS.primaryBright }}
            thumbColor="#FFFFFF"
          />
        </View>

        <Text style={styles.inputLabel}>FastAPI Server URL (e.g. http://10.0.2.2:8000)</Text>
        <View style={styles.urlRow}>
          <TextInput
            style={styles.urlInput}
            value={apiUrl}
            onChangeText={setApiUrl}
            autoCapitalize="none"
            autoCorrect={false}
          />
          <TouchableOpacity
            style={styles.testBtn}
            onPress={() => handleApplyConnection(demoMode)}
          >
            <Text style={styles.testBtnText}>Apply</Text>
          </TouchableOpacity>
        </View>

        <TouchableOpacity style={styles.pushBtn} onPress={handleRegisterPush}>
          <Ionicons name="notifications-outline" size={16} color={COLORS.primary} />
          <Text style={styles.pushBtnText}>Register Android Push Token</Text>
        </TouchableOpacity>
        {pushStatus ? <Text style={styles.pushStatusText}>{pushStatus}</Text> : null}
      </View>

      {/* Crop Target Thresholds */}
      <Text style={styles.sectionHeader}>Crop Target Ranges & Safety Bounds</Text>
      {targets.map((t) => {
        const meta = PARAM_META[t.parameter] || { label: t.parameter, unit: t.unit, icon: "options-outline", color: COLORS.primary };
        const d = drafts[t.parameter] || {};
        return (
          <View key={t.parameter} style={styles.card}>
            <View style={styles.paramHeader}>
              <Ionicons name={meta.icon} size={18} color={meta.color} />
              <Text style={styles.paramTitle}>
                {meta.label} ({t.unit})
              </Text>
            </View>

            <View style={styles.row2}>
              <View style={styles.fieldCol}>
                <Text style={styles.fieldLabel}>Target Min</Text>
                <TextInput
                  style={styles.numInput}
                  keyboardType="numeric"
                  value={d.target_min ?? ""}
                  onChangeText={(v) => setField(t.parameter, "target_min", v)}
                />
              </View>
              <View style={styles.fieldCol}>
                <Text style={styles.fieldLabel}>Target Max</Text>
                <TextInput
                  style={styles.numInput}
                  keyboardType="numeric"
                  value={d.target_max ?? ""}
                  onChangeText={(v) => setField(t.parameter, "target_max", v)}
                />
              </View>
            </View>

            <View style={styles.row2}>
              <View style={styles.fieldCol}>
                <Text style={styles.fieldLabel}>Hard Safety Min</Text>
                <TextInput
                  style={styles.numInput}
                  keyboardType="numeric"
                  value={d.hard_min ?? ""}
                  onChangeText={(v) => setField(t.parameter, "hard_min", v)}
                />
              </View>
              <View style={styles.fieldCol}>
                <Text style={styles.fieldLabel}>Hard Safety Max</Text>
                <TextInput
                  style={styles.numInput}
                  keyboardType="numeric"
                  value={d.hard_max ?? ""}
                  onChangeText={(v) => setField(t.parameter, "hard_max", v)}
                />
              </View>
            </View>
          </View>
        );
      })}

      {statusMsg ? (
        <View style={styles.okBox}>
          <Text style={styles.okText}>{statusMsg}</Text>
        </View>
      ) : null}
      {errorMsg ? (
        <View style={styles.errBox}>
          <Text style={styles.errText}>{errorMsg}</Text>
        </View>
      ) : null}

      <TouchableOpacity
        style={styles.saveBtn}
        onPress={handleSaveTargets}
        disabled={saving}
      >
        {saving ? (
          <ActivityIndicator color="#FFFFFF" />
        ) : (
          <>
            <Ionicons name="save-outline" size={18} color="#FFFFFF" />
            <Text style={styles.saveBtnText}>Save Crop Targets</Text>
          </>
        )}
      </TouchableOpacity>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: COLORS.bg },
  content: { padding: 14, paddingBottom: 32 },
  card: {
    backgroundColor: COLORS.surface,
    borderRadius: 14,
    padding: 14,
    borderWidth: 1,
    borderColor: COLORS.border,
    marginBottom: 12,
  },
  cardTitle: { fontSize: 15, fontWeight: "700", color: COLORS.text, marginBottom: 10 },
  switchRow: { flexDirection: "row", alignItems: "center", gap: 10, marginBottom: 12 },
  switchLabel: { fontSize: 13, fontWeight: "700", color: COLORS.text },
  switchSub: { fontSize: 11, color: COLORS.textMuted, marginTop: 2 },
  inputLabel: { fontSize: 12, fontWeight: "600", color: COLORS.textMuted, marginBottom: 6 },
  urlRow: { flexDirection: "row", gap: 8, marginBottom: 10 },
  urlInput: {
    flex: 1,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 8,
    fontSize: 13,
    backgroundColor: COLORS.bg,
    color: COLORS.text,
  },
  testBtn: {
    backgroundColor: COLORS.primary,
    borderRadius: 10,
    paddingHorizontal: 16,
    justifyContent: "center",
  },
  testBtnText: { color: "#FFFFFF", fontWeight: "700", fontSize: 13 },
  pushBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    paddingVertical: 10,
    borderRadius: 10,
    backgroundColor: COLORS.primarySoft,
  },
  pushBtnText: { fontSize: 13, fontWeight: "700", color: COLORS.primary },
  pushStatusText: { fontSize: 11, color: COLORS.textMuted, marginTop: 6 },
  sectionHeader: {
    fontSize: 12,
    fontWeight: "700",
    color: COLORS.textMuted,
    textTransform: "uppercase",
    letterSpacing: 0.5,
    marginBottom: 8,
    marginTop: 4,
  },
  paramHeader: { flexDirection: "row", alignItems: "center", gap: 8, marginBottom: 10 },
  paramTitle: { fontSize: 15, fontWeight: "700", color: COLORS.text },
  row2: { flexDirection: "row", gap: 10, marginBottom: 8 },
  fieldCol: { flex: 1 },
  fieldLabel: { fontSize: 11, fontWeight: "600", color: COLORS.textMuted, marginBottom: 4 },
  numInput: {
    borderWidth: 1,
    borderColor: COLORS.border,
    backgroundColor: COLORS.bg,
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 8,
    fontSize: 14,
    fontWeight: "700",
    color: COLORS.text,
  },
  okBox: {
    backgroundColor: COLORS.primarySoft,
    padding: 11,
    borderRadius: 10,
    marginBottom: 10,
  },
  okText: { color: COLORS.primary, fontSize: 12, fontWeight: "700" },
  errBox: {
    backgroundColor: COLORS.criticalBg,
    padding: 11,
    borderRadius: 10,
    marginBottom: 10,
  },
  errText: { color: COLORS.critical, fontSize: 12, fontWeight: "700" },
  saveBtn: {
    backgroundColor: COLORS.primary,
    borderRadius: 14,
    paddingVertical: 15,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
  },
  saveBtnText: { color: "#FFFFFF", fontSize: 15, fontWeight: "700" },
});
