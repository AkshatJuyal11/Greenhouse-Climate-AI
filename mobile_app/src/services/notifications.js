import { Platform } from "react-native";
import * as Device from "expo-device";
import * as Notifications from "expo-notifications";
import Constants from "expo-constants";

import { registerDeviceToken } from "./api";

export const ANDROID_CHANNEL_ID = "greenhouse-alerts";

export function configureForegroundNotifications() {
  Notifications.setNotificationHandler({
    handleNotification: async () => ({
      shouldShowAlert: true,
      shouldPlaySound: true,
      shouldSetBadge: true,
    }),
  });
}

export async function ensureAndroidChannelAsync() {
  if (Platform.OS !== "android") return;
  await Notifications.setNotificationChannelAsync(ANDROID_CHANNEL_ID, {
    name: "Greenhouse Climate Alerts",
    description: "Predictive advisories and critical climate safety notifications",
    importance: Notifications.AndroidImportance.MAX,
    vibrationPattern: [0, 250, 250, 250],
    lightColor: "#10B981",
    sound: "default",
    enableVibrate: true,
    showBadge: true,
  });
}

export async function registerForPushNotificationsAsync() {
  await ensureAndroidChannelAsync();

  const { status: existingStatus } = await Notifications.getPermissionsAsync();
  let finalStatus = existingStatus;

  if (existingStatus !== "granted") {
    const { status } = await Notifications.requestPermissionsAsync();
    finalStatus = status;
  }

  if (finalStatus !== "granted") {
    return {
      ok: false,
      token: null,
      reason: "Notification permission not granted.",
    };
  }

  if (!Device.isDevice) {
    return {
      ok: false,
      token: null,
      reason: "Physical Android device required for ExpoPushToken; local notifications enabled.",
    };
  }

  try {
    const projectId =
      Constants.expoConfig?.extra?.eas?.projectId ||
      Constants.easConfig?.projectId;
    const tokenResp = projectId
      ? await Notifications.getExpoPushTokenAsync({ projectId })
      : await Notifications.getExpoPushTokenAsync();

    const expoPushToken = tokenResp.data;
    await registerDeviceToken(
      expoPushToken,
      Device.modelName || "Android Device"
    );

    return {
      ok: true,
      token: expoPushToken,
      reason: "Registered with backend.",
    };
  } catch (err) {
    return {
      ok: false,
      token: null,
      reason: err?.message || "Failed to obtain ExpoPushToken.",
    };
  }
}

export async function scheduleLocalAlertPreview(alert) {
  await ensureAndroidChannelAsync();
  await Notifications.scheduleNotificationAsync({
    content: {
      title: alert.title,
      body: alert.message,
      sound: "default",
      data: {
        alertId: alert.id,
        parameter: alert.parameter,
        severity: alert.severity,
      },
    },
    trigger: null,
  });
}
