import { useSyncExternalStore } from "react";

const narrow = window.matchMedia("(max-width: 860px)");
function subscribe(notify: () => void) {
  narrow.addEventListener("change", notify);
  return () => narrow.removeEventListener("change", notify);
}

export function useCompactWorkspace() {
  return useSyncExternalStore(subscribe, () => narrow.matches);
}
