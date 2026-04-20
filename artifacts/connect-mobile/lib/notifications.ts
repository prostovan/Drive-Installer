import * as Notifications from "expo-notifications";
import Constants from "expo-constants";
import { Platform } from "react-native";
import { api } from "./api";

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowAlert: true,
    shouldPlaySound: true,
    shouldSetBadge: true,
    shouldShowBanner: true,
    shouldShowList: true,
  }),
});

function getEasProjectId(): string | undefined {
  return (
    Constants.expoConfig?.extra?.eas?.projectId as string | undefined ||
    process.env.EXPO_PUBLIC_EAS_PROJECT_ID
  );
}

export async function registerForPushNotificationsAsync(): Promise<string | null> {
  if (Platform.OS === "web") return null;

  const { status: existingStatus } = await Notifications.getPermissionsAsync();
  let finalStatus = existingStatus;

  if (existingStatus !== "granted") {
    const { status } = await Notifications.requestPermissionsAsync();
    finalStatus = status;
  }

  if (finalStatus !== "granted") return null;

  const projectId = getEasProjectId();
  if (!projectId) {
    console.warn("[Push] EAS Project ID не настроен — push-уведомления недоступны.");
    return null;
  }

  try {
    const tokenData = await Notifications.getExpoPushTokenAsync({ projectId });
    const token = tokenData.data;
    await api.post("/push-tokens", { token, platform: Platform.OS });
    console.log("[Push] Токен зарегистрирован:", token);
    return token;
  } catch (e) {
    console.warn("[Push] Ошибка получения токена:", e);
    return null;
  }
}

export async function setBadgeCount(count: number) {
  if (Platform.OS === "web") return;
  await Notifications.setBadgeCountAsync(count);
}

export async function clearBadge() {
  await setBadgeCount(0);
}
