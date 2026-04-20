#!/bin/sh
# Runs expo start inside a PTY (via `script`) so Expo sees a real terminal.
# We pipe a "down-arrow + Enter" after 5 s to select "Proceed anonymously".

EXPO_CMD="EXPO_PACKAGER_PROXY_URL=https://$REPLIT_EXPO_DEV_DOMAIN \
  EXPO_PUBLIC_DOMAIN=$REPLIT_DOMAINS \
  EXPO_PUBLIC_REPL_ID=$REPL_ID \
  REACT_NATIVE_PACKAGER_HOSTNAME=$REPLIT_DOMAINS \
  pnpm exec expo start --localhost --port $PORT"

# Send: wait 5 s → down-arrow → carriage-return → keep stdin open forever
(sleep 5 && printf '\x1b[B\r' && tail -f /dev/null) | \
  script -q -c "sh -c '$EXPO_CMD'" /dev/null
