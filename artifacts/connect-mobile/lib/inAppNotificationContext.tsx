import React, { createContext, useContext, useState, useCallback, useRef } from "react";
import { NotificationData } from "@/components/InAppNotification";

type InAppNotificationContextType = {
  notification: NotificationData | null;
  showNotification: (data: NotificationData) => void;
  dismissNotification: () => void;
  currentChatId: number | null;
  setCurrentChatId: (id: number | null) => void;
};

const InAppNotificationContext = createContext<InAppNotificationContextType>({
  notification: null,
  showNotification: () => {},
  dismissNotification: () => {},
  currentChatId: null,
  setCurrentChatId: () => {},
});

export function InAppNotificationProvider({ children }: { children: React.ReactNode }) {
  const [notification, setNotification] = useState<NotificationData | null>(null);
  const currentChatIdRef = useRef<number | null>(null);
  const [currentChatId, _setCurrentChatId] = useState<number | null>(null);

  const setCurrentChatId = useCallback((id: number | null) => {
    currentChatIdRef.current = id;
    _setCurrentChatId(id);
  }, []);

  const showNotification = useCallback((data: NotificationData) => {
    if (currentChatIdRef.current === data.chatId) return;
    setNotification(data);
  }, []);

  const dismissNotification = useCallback(() => {
    setNotification(null);
  }, []);

  return (
    <InAppNotificationContext.Provider value={{ notification, showNotification, dismissNotification, currentChatId, setCurrentChatId }}>
      {children}
    </InAppNotificationContext.Provider>
  );
}

export function useInAppNotification() {
  return useContext(InAppNotificationContext);
}
