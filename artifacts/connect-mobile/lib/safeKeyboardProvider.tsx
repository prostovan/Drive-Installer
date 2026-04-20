import React from "react";
import { NativeModules, Platform } from "react-native";

let KeyboardProviderComponent: React.ComponentType<{ children: React.ReactNode }>;

// Check if the native keyboard controller module is actually available at runtime.
// It's not available in Expo Go or web — only in real development/production builds.
if (Platform.OS !== "web" && NativeModules.KeyboardControllerNative) {
  try {
    const { KeyboardProvider } = require("react-native-keyboard-controller");
    KeyboardProviderComponent = KeyboardProvider;
  } catch {
    KeyboardProviderComponent = ({ children }) => <>{children}</>;
  }
} else {
  KeyboardProviderComponent = ({ children }) => <>{children}</>;
}

export const SafeKeyboardProvider = KeyboardProviderComponent;
