import { getStoredUser } from "./auth";
import { createAIRequest } from "./ai-request";

export const aiFetch = createAIRequest(
  () => getStoredUser()?.id || "",
  (seconds, signal) =>
    new Promise<void>((resolve, reject) => {
      signal?.throwIfAborted();
      const notice = document.createElement("div");
      notice.className =
        "fixed bottom-6 left-1/2 -translate-x-1/2 z-[9999] rounded-2xl bg-primary text-primary-foreground px-5 py-3 shadow-lg text-sm";
      notice.setAttribute("role", "status");
      const end = Date.now() + seconds * 1000;
      function tick() {
        notice.textContent =
          "AI is busy. Retrying in " +
          Math.max(1, Math.ceil((end - Date.now()) / 1000)) +
          "s…";
      }
      tick();
      document.body.appendChild(notice);
      const interval = setInterval(tick, 1000);
      const timer = setTimeout(() => {
        cleanup();
        resolve();
      }, seconds * 1000);
      function abort() {
        cleanup();
        reject(signal?.reason);
      }
      function cleanup() {
        clearTimeout(timer);
        clearInterval(interval);
        notice.remove();
        signal?.removeEventListener("abort", abort);
      }
      signal?.addEventListener("abort", abort, { once: true });
    }),
);
