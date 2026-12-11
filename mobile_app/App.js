import React, { useCallback, useEffect, useState } from "react";
import { StyleSheet, Text, TouchableOpacity, View } from "react-native";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";
import { StatusBar } from "expo-status-bar";
import { Ionicons } from "@expo/vector-icons";
import * as Notifications from "expo-notifications";

import DashboardScreen from "./src/screens/DashboardScreen";
import ManualInputScreen from "./src/screens/ManualInputScreen";
import AlertsScreen from "./src/screens/AlertsScreen";
import TargetsScreen from "./src/screens/TargetsScreen";
import { fetchDashboard, getApiConfig, setApiConfig } from "./src/services/api";
import {
  configureForegroundNotifications,
  registerForPushNotificationsAsync,
} from "./src/services/notifications";
import { COLORS } from "./src/theme";

configureForegroundNotifications();

const TABS = [
  { key: "dashboard", label: "Dashboard", icon: "grid-outline", activeIcon: "grid" },
  { key: "manual", label: "Input", icon: "add-circle-outline", activeIcon: "add-circle" },
  { key: "alerts", label: "Alerts", icon: "notifications-outline", activeIcon: "notifications" },
  { key: "targets", label: "Targets", icon: "options-outline", activeIcon: "options" },
];

export default function App() {
  const [activeTab, setActiveTab] = useState("dashboard");
  const [dashboard, setDashboard] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [demoMode, setDemoMode] = useState(getApiConfig().demoMode);

  const loadDashboard = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await fetchDashboard();
      setDashboard(data);
    } catch (err) {
      setError(err?.message || "Unable to connect to backend API.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadDashboard();
    registerForPushNotificationsAsync().catch(() => {});

    const recvSub = Notifications.addNotificationReceivedListener(() => {
      loadDashboard();
    });
    const respSub = Notifications.addNotificationResponseReceivedListener(() => {
      setActiveTab("alerts");
      loadDashboard();
    });

    return () => {
      recvSub.remove();
      respSub.remove();
    };
  }, [loadDashboard]);

  const toggleDemoQuick = () => {
    const next = !demoMode;
    setApiConfig({ demoMode: next });
    setDemoMode(next);
    loadDashboard();
  };

  const unreadCount = (dashboard?.alerts || []).filter((a) => !a.acknowledged).length;

  return (
    <SafeAreaProvider>
      <SafeAreaView style={styles.safeArea} edges={["top", "bottom"]}>
        <StatusBar style="light" backgroundColor="#0F291E" />

        {/* App Header */}
        <View style={styles.header}>
          <View>
            <Text style={styles.headerTitle}>Greenhouse AI</Text>
            <Text style={styles.headerSub}>Predictive Climate Monitor</Text>
          </View>
          <TouchableOpacity
            style={[
              styles.modeBadge,
              demoMode ? styles.modeDemo : styles.modeLive,
            ]}
            onPress={toggleDemoQuick}
          >
            <View
              style={[
                styles.dot,
                { backgroundColor: demoMode ? COLORS.advisory : COLORS.primaryBright },
              ]}
            />
            <Text style={styles.modeText}>{demoMode ? "Demo Mode" : "Live API"}</Text>
          </TouchableOpacity>
        </View>

        {/* Active Screen */}
        <View style={styles.body}>
          {activeTab === "dashboard" && (
            <DashboardScreen
              dashboard={dashboard}
              loading={loading}
              error={error}
              onRefresh={loadDashboard}
              onOpenAlerts={() => setActiveTab("alerts")}
              onOpenManual={() => setActiveTab("manual")}
            />
          )}
          {activeTab === "manual" && (
            <ManualInputScreen onSubmitted={() => loadDashboard()} />
          )}
          {activeTab === "alerts" && (
            <AlertsScreen
              alerts={dashboard?.alerts || []}
              loading={loading}
              onRefresh={loadDashboard}
              onAcknowledged={loadDashboard}
            />
          )}
          {activeTab === "targets" && (
            <TargetsScreen
              targets={dashboard?.targets || []}
              onSaved={loadDashboard}
              onConnectionChanged={() => {
                setDemoMode(getApiConfig().demoMode);
                loadDashboard();
              }}
            />
          )}
        </View>

        {/* Bottom Navigation Bar */}
        <View style={styles.tabBar}>
          {TABS.map((tab) => {
            const focused = activeTab === tab.key;
            return (
              <TouchableOpacity
                key={tab.key}
                style={styles.tabItem}
                onPress={() => setActiveTab(tab.key)}
              >
                <View style={styles.tabIconWrap}>
                  <Ionicons
                    name={focused ? tab.activeIcon : tab.icon}
                    size={22}
                    color={focused ? COLORS.primary : COLORS.textMuted}
                  />
                  {tab.key === "alerts" && unreadCount > 0 ? (
                    <View style={styles.badge}>
                      <Text style={styles.badgeText}>
                        {unreadCount > 9 ? "9+" : unreadCount}
                      </Text>
                    </View>
                  ) : null}
                </View>
                <Text
                  style={[
                    styles.tabLabel,
                    focused && styles.tabLabelActive,
                  ]}
                >
                  {tab.label}
                </Text>
              </TouchableOpacity>
            );
          })}
        </View>
      </SafeAreaView>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: "#0F291E" },
  header: {
    backgroundColor: "#0F291E",
    paddingHorizontal: 16,
    paddingVertical: 12,
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  headerTitle: { fontSize: 19, fontWeight: "800", color: "#FFFFFF" },
  headerSub: { fontSize: 12, color: "#A7F3D0", marginTop: 1 },
  modeBadge: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: 999,
  },
  modeLive: { backgroundColor: "rgba(16, 185, 129, 0.18)" },
  modeDemo: { backgroundColor: "rgba(245, 158, 11, 0.2)" },
  dot: { width: 8, height: 8, borderRadius: 4 },
  modeText: { color: "#FFFFFF", fontSize: 12, fontWeight: "700" },
  body: { flex: 1, backgroundColor: COLORS.bg },
  tabBar: {
    flexDirection: "row",
    backgroundColor: COLORS.surface,
    borderTopWidth: 1,
    borderTopColor: COLORS.border,
    paddingVertical: 8,
  },
  tabItem: { flex: 1, alignItems: "center", justifyContent: "center" },
  tabIconWrap: { position: "relative" },
  badge: {
    position: "absolute",
    top: -4,
    right: -10,
    backgroundColor: COLORS.critical,
    borderRadius: 999,
    minWidth: 17,
    height: 17,
    paddingHorizontal: 4,
    alignItems: "center",
    justifyContent: "center",
  },
  badgeText: { color: "#FFFFFF", fontSize: 10, fontWeight: "800" },
  tabLabel: { fontSize: 11, fontWeight: "600", color: COLORS.textMuted, marginTop: 3 },
  tabLabelActive: { color: COLORS.primary, fontWeight: "800" },
});
