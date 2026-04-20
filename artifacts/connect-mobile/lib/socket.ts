import { io, type Socket } from "socket.io-client";
import { Platform } from "react-native";

let socket: Socket | null = null;
let currentToken: string | null = null;

function getSocketBase(): string {
  // Must point at the API server (same host:port as REST), not the bare proxy
  // domain — /socket.io is not routed by the workspace proxy.
  const apiDomain = process.env.EXPO_PUBLIC_API_DOMAIN;
  if (apiDomain) return `https://${apiDomain}`;
  const domain = process.env.EXPO_PUBLIC_DOMAIN;
  if (domain) return `https://${domain}`;
  if (Platform.OS === "web") return window.location.origin;
  return "http://localhost:8080";
}

export function getSocket(token: string): Socket {
  if (socket && currentToken === token) return socket;

  if (socket) {
    socket.removeAllListeners();
    socket.disconnect();
    socket = null;
  }

  currentToken = token;

  socket = io(getSocketBase(), {
    auth: { token },
    transports: ["websocket", "polling"],
    path: "/socket.io",
    autoConnect: true,
    reconnection: true,
    reconnectionAttempts: Infinity,
    reconnectionDelay: 1000,
    reconnectionDelayMax: 5000,
  });

  return socket;
}

export function disconnectSocket() {
  socket?.disconnect();
  socket = null;
  currentToken = null;
}

export function getExistingSocket(): Socket | null {
  return socket;
}
