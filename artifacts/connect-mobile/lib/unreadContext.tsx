import React, { createContext, useContext, useState, useCallback } from "react";

type UnreadContextType = {
  totalUnread: number;
  setTotalUnread: (n: number) => void;
  incrementUnread: () => void;
};

const UnreadContext = createContext<UnreadContextType>({
  totalUnread: 0,
  setTotalUnread: () => {},
  incrementUnread: () => {},
});

export function UnreadProvider({ children }: { children: React.ReactNode }) {
  const [totalUnread, setTotalUnread] = useState(0);
  const incrementUnread = useCallback(() => setTotalUnread((n) => n + 1), []);

  return (
    <UnreadContext.Provider value={{ totalUnread, setTotalUnread, incrementUnread }}>
      {children}
    </UnreadContext.Provider>
  );
}

export function useUnread() {
  return useContext(UnreadContext);
}
