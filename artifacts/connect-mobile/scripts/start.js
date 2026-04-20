#!/usr/bin/env node
/**
 * Wrapper for `expo start` that automatically chooses "Proceed anonymously"
 * when Expo asks to log in.
 */
import { spawn } from "child_process";

const env = { ...process.env };

const args = [
  "exec", "expo", "start",
  "--localhost",
  "--port", env.PORT || "22454",
];

// Spawn expo with piped stdin so we can answer prompts
const child = spawn("pnpm", args, {
  env,
  stdio: ["pipe", "pipe", "pipe"],
});

let answered = false;
const TRIGGER = "recommended to log in";

function tryAnswer(data) {
  if (answered) return;
  const text = data.toString();
  if (text.includes(TRIGGER) || text.includes("Log in")) {
    answered = true;
    // Wait briefly then send: down-arrow to select "Proceed anonymously", then Enter
    setTimeout(() => {
      child.stdin.write("\x1b[B"); // down arrow
      setTimeout(() => {
        child.stdin.write("\r"); // Enter / carriage return
      }, 150);
    }, 300);
  }
}

// Also auto-answer after 4 seconds as fallback (in case prompt has no trigger text)
setTimeout(() => {
  if (!answered) {
    answered = true;
    child.stdin.write("\x1b[B");
    setTimeout(() => child.stdin.write("\r"), 150);
  }
}, 4000);

child.stdout.on("data", (data) => {
  process.stdout.write(data);
  tryAnswer(data);
});

child.stderr.on("data", (data) => {
  process.stderr.write(data);
  tryAnswer(data);
});

child.on("exit", (code) => {
  process.exit(code ?? 0);
});

// Forward signals
for (const sig of ["SIGINT", "SIGTERM"]) {
  process.on(sig, () => child.kill(sig));
}
