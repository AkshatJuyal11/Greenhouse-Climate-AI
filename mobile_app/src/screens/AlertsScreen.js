import React, { useMemo, useState } from "react";
import {
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";

import { acknowledgeAlert } from "../services/api";
import { COLORS, PARAM_META } from "../theme";

const FILTERS = [
  { key: "all", label: "All" },
  { key: "unread", label: "Active" },
  { key: "critical", label: "Critical" },
  { key: "advisory", label: "Advisory" },
];

function formatTimestamp(iso) {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString([], {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export default function AlertsScreen({ alerts = [], loading, onRefresh, onAcknowledged }) {
  const [filter, setFilter] = useState("all");
  const [busyId, setBusyId] = useState(null);

  const filteredAlerts = useMemo(() => {
    return alerts.filter((a) => {
      if (filter === "unread") return !a.acknowledged;
      if (filter === "critical") return a.severity === "critical";
      if (filter === "advisory") return a.severity === "advisory";
      return true;
    });
  }, [alerts, filter]);

  const handleAck = async (alertId) => {
    setBusyId(alertId);
    try {
      await acknowledgeAlert(alertId);
      if (onAcknowledged) await onAcknowledged();
    } finally {
      setBusyId(null);
    }
  };

  return (
    <View style={styles.container}>
      <View style={styles.filterBar}>
        {FILTERS.map((f) => {
          const active = filter === f.key;
          return (
            <TouchableOpacity
              key={f.key}
              style={[styles.filterPill, active && styles.filterPillActive]}
              onPress={() => setFilter(f.key)}
            >
              <Text style={[styles.filterText, active && styles.filterTextActive]}>
                {f.label}
              </Text>
            </TouchableOpacity>
          );
        })}
      </View>

      <ScrollView
        contentContainerStyle={styles.listContent}
        refreshControl={
          <RefreshControl refreshing={loading} onRefresh={onRefresh} tintColor={COLORS.primary} />
        }
      >
        {filteredAlerts.length === 0 ? (
          <View style={styles.emptyCard}>
            <Ionicons name="checkmark-done-circle-outline" size={38} color={COLORS.primaryBright} />
            <Text style={styles.emptyTitle}>No Alerts in This View</Text>
            <Text style={styles.emptySub}>
              Predictive advisories and hard-limit alerts appear here automatically.
            </Text>
          </View>
        ) : (
          filteredAlerts.map((alert) => {
            const isCritical = alert.severity === "critical";
            const meta = PARAM_META[alert.parameter] || { unit: "", label: alert.parameter };
            return (
              <View
                key={alert.id}
                style={[
                  styles.alertCard,
                  alert.acknowledged && styles.alertCardAcked,
                ]}
              >
                <View style={styles.cardHeader}>
                  <View
                    style={[
                      styles.severityTag,
                      {
                        backgroundColor: isCritical ? COLORS.criticalBg : COLORS.advisoryBg,
                      },
                    ]}
                  >
                    <Ionicons
                      name={isCritical ? "warning" : "analytics"}
                      size={13}
                      color={isCritical ? COLORS.critical : COLORS.advisory}
                    />
                    <Text
                      style={[
                        styles.severityText,
                        { color: isCritical ? COLORS.critical : COLORS.advisory },
                      ]}
                    >
                      {alert.severity.toUpperCase()} •{" "}
                      {alert.trigger_type === "predicted" ? "60m Forecast" : "Current"}
                    </Text>
                  </View>
                  <Text style={styles.timeText}>{formatTimestamp(alert.created_at)}</Text>
                </View>

                <Text style={styles.alertTitle}>{alert.title}</Text>
                <Text style={styles.alertMsg}>{alert.message}</Text>

                <View style={styles.metaFooter}>
                  <Text style={styles.metricDetail}>
                    Value: {alert.metric_value}
                    {meta.unit} (Limit: {alert.threshold_value}
                    {meta.unit})
                  </Text>

                  {alert.acknowledged ? (
                    <View style={styles.ackDoneBadge}>
                      <Ionicons name="checkmark-circle" size={15} color={COLORS.primary} />
                      <Text style={styles.ackDoneText}>Acknowledged</Text>
                    </View>
                  ) : (
                    <TouchableOpacity
                      style={styles.ackBtn}
                      disabled={busyId === alert.id}
                      onPress={() => handleAck(alert.id)}
                    >
                      <Text style={styles.ackBtnText}>
                        {busyId === alert.id ? "Saving..." : "Acknowledge"}
                      </Text>
                    </TouchableOpacity>
                  )}
                </View>
              </View>
            );
          })
        )}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: COLORS.bg },
  filterBar: {
    flexDirection: "row",
    gap: 8,
    paddingHorizontal: 14,
    paddingVertical: 10,
    backgroundColor: COLORS.surface,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.border,
  },
  filterPill: {
    paddingHorizontal: 13,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: COLORS.surfaceMuted,
  },
  filterPillActive: { backgroundColor: COLORS.primary },
  filterText: { fontSize: 12, fontWeight: "700", color: COLORS.textMuted },
  filterTextActive: { color: "#FFFFFF" },
  listContent: { padding: 14, paddingBottom: 28, gap: 10 },
  emptyCard: {
    backgroundColor: COLORS.surface,
    borderRadius: 16,
    padding: 28,
    alignItems: "center",
    borderWidth: 1,
    borderColor: COLORS.border,
    marginTop: 12,
  },
  emptyTitle: { fontSize: 16, fontWeight: "700", color: COLORS.text, marginTop: 10 },
  emptySub: {
    fontSize: 13,
    color: COLORS.textMuted,
    textAlign: "center",
    marginTop: 4,
    lineHeight: 18,
  },
  alertCard: {
    backgroundColor: COLORS.surface,
    borderRadius: 15,
    padding: 14,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  alertCardAcked: { opacity: 0.72 },
  cardHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 8,
  },
  severityTag: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 999,
  },
  severityText: { fontSize: 11, fontWeight: "800" },
  timeText: { fontSize: 11, color: COLORS.textMuted },
  alertTitle: { fontSize: 15, fontWeight: "700", color: COLORS.text },
  alertMsg: { fontSize: 13, color: COLORS.textMuted, marginTop: 4, lineHeight: 18 },
  metaFooter: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginTop: 12,
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: COLORS.surfaceMuted,
  },
  metricDetail: { fontSize: 11, fontWeight: "600", color: COLORS.textMuted },
  ackBtn: {
    backgroundColor: COLORS.primary,
    paddingHorizontal: 13,
    paddingVertical: 7,
    borderRadius: 8,
  },
  ackBtnText: { color: "#FFFFFF", fontSize: 12, fontWeight: "700" },
  ackDoneBadge: { flexDirection: "row", alignItems: "center", gap: 4 },
  ackDoneText: { fontSize: 12, fontWeight: "700", color: COLORS.primary },
});
