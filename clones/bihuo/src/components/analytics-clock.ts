"use client";

import { useSyncExternalStore } from "react";

let snapshot = 0;

function subscribe(listener: () => void) {
  function update() {
    snapshot = Date.now();
    listener();
  }
  update();
  const interval = window.setInterval(update, 60_000);
  window.addEventListener("focus", update);
  return () => {
    window.clearInterval(interval);
    window.removeEventListener("focus", update);
  };
}

function getSnapshot() { return snapshot; }
function getServerSnapshot() { return 0; }

// Date-dependent UI is populated after hydration, using the browser's local calendar.
export function useAnalyticsClock() {
  const timestamp = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
  return timestamp ? new Date(timestamp) : null;
}
