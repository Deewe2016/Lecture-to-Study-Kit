// Page memory only. Never persist student content or reuse results across users.
export function createAIRequest(
  user: () => string,
  wait: (seconds: number, signal?: AbortSignal | null) => Promise<void>,
) {
  const cache = new Map<string, { expires: number; response: Response }>();
  const pending = new Map<string, Promise<Response>>();
  let queue = Promise.resolve();
  return async function request(
    url: string,
    init: RequestInit,
  ): Promise<Response> {
    const owner = user();
    const cacheable =
      owner &&
      !init.signal &&
      init.cache !== "reload" &&
      typeof init.body === "string" &&
      init.body.length < 300000 &&
      /^\/api\/(generate-kit|generate-material|ai-material|ai-assistant)$/.test(
        url,
      );
    const key = cacheable ? JSON.stringify([owner, url, init.body]) : "";
    const hit = key && cache.get(key);
    if (hit && hit.expires > Date.now()) return hit.response.clone();
    const running = key && pending.get(key);
    if (running) return (await running).clone();
    async function run() {
      for (let attempt = 0; ; attempt++) {
        init.signal?.throwIfAborted();
        if (user() !== owner)
          throw new Error("Your account changed. Please try again.");
        const response = await fetch(url, init);
        const seconds = Number(response.headers.get("retry-after"));
        if (
          response.status === 429 &&
          seconds > 0 &&
          seconds <= 60 &&
          attempt === 0
        ) {
          await wait(seconds, init.signal);
          continue;
        }
        if (
          key &&
          response.ok &&
          response.headers.get("content-type")?.includes("application/json")
        ) {
          const body = await response.clone().text();
          if (body.length < 500000 && body && !JSON.parse(body)?.error) {
            if (cache.size >= 12) cache.delete(cache.keys().next().value!);
            cache.set(key, {
              expires: Date.now() + 600000,
              response: new Response(body, {
                headers: response.headers,
                status: response.status,
              }),
            });
          }
        }
        return response;
      }
    }
    const task = queue.then(run);
    queue = task.then(
      () => {},
      () => {},
    );
    if (key) pending.set(key, task);
    try {
      const result = await task;
      return key ? result.clone() : result;
    } finally {
      if (key) pending.delete(key);
    }
  };
}
