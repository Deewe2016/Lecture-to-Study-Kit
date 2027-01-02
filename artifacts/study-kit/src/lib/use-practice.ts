import { useSyncExternalStore, useMemo } from "react";
import { empty, type Practice } from "./practice";
import { getStoredUser } from "./auth";
function subscribe(fn: () => void) {
  window.addEventListener("storage", fn);
  window.addEventListener("practice-change", fn);
  return () => {
    window.removeEventListener("storage", fn);
    window.removeEventListener("practice-change", fn);
  };
}
function parse(raw: string | null): Practice {
  try {
    return raw ? { ...empty(), ...JSON.parse(raw) } : empty();
  } catch {
    return empty();
  }
}
export function usePractice() {
  const id = getStoredUser()?.id;
  const key = "flexus-practice-v1:" + id;
  const read = () => {
    try {
      return id ? localStorage.getItem(key) : null;
    } catch {
      return null;
    }
  };
  const raw = useSyncExternalStore(subscribe, read);
  const data = useMemo(() => parse(raw), [raw]);
  function save(update: (current: Practice) => Practice) {
    if (!id || getStoredUser()?.id !== id) return false;
    try {
      localStorage.setItem(key, JSON.stringify(update(parse(read()))));
      window.dispatchEvent(new Event("practice-change"));
      return true;
    } catch {
      window.alert("Could not save in this browser. Check available storage.");
      return false;
    }
  }
  return { data, save };
}
