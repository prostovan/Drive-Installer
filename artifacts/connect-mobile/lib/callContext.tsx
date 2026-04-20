import React, { createContext, useContext, useState, useRef } from "react";

export type IncomingCallData = {
  chatId: number;
  callerId: number;
  callerName: string;
  callerAvatar: string | null;
  callType: "audio" | "video";
};

type CallContextType = {
  incomingCall: IncomingCallData | null;
  setIncomingCall: (call: IncomingCallData | null) => void;
  dismissIncomingCall: () => void;
};

const CallContext = createContext<CallContextType>({
  incomingCall: null,
  setIncomingCall: () => {},
  dismissIncomingCall: () => {},
});

export function CallProvider({ children }: { children: React.ReactNode }) {
  const [incomingCall, setIncomingCallState] = useState<IncomingCallData | null>(null);

  const setIncomingCall = (call: IncomingCallData | null) => {
    setIncomingCallState(call);
  };

  const dismissIncomingCall = () => {
    setIncomingCallState(null);
  };

  return (
    <CallContext.Provider value={{ incomingCall, setIncomingCall, dismissIncomingCall }}>
      {children}
    </CallContext.Provider>
  );
}

export const useCall = () => useContext(CallContext);
