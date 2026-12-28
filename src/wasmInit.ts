import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { initSdk } from "@anomaorg/anoma-app-sdk";

let initPromise: Promise<void> | undefined;

/**
 * Initializes the official @anomaorg/anoma-app-sdk Rust WASM bindings (`arm-bindings`).
 *
 * In Node.js runtimes, `arm-bindings` fetches its bundled `index_bg.wasm` via a
 * `file://` URL, which Node's built-in undici `fetch` does not serve natively.
 * This helper wraps `globalThis.fetch` strictly for local `.wasm` files during
 * initialization and restores the original `fetch` inside `finally`.
 */
export async function ensureAnomaWasm(): Promise<void> {
  if (initPromise !== undefined) {
    return initPromise;
  }

  initPromise = (async () => {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async (
      input: RequestInfo | URL,
      init?: RequestInit,
    ): Promise<Response> => {
      const urlStr =
        input instanceof URL
          ? input.href
          : typeof input === "string"
            ? input
            : input.url;

      if (urlStr.startsWith("file://") && urlStr.endsWith(".wasm")) {
        const wasmPath = fileURLToPath(urlStr);
        const wasmBytes = fs.readFileSync(wasmPath);
        return new Response(wasmBytes, {
          status: 200,
          headers: { "Content-Type": "application/wasm" },
        });
      }

      return originalFetch(input, init);
    };

    try {
      await initSdk();
    } catch (error: unknown) {
      initPromise = undefined;
      throw error;
    } finally {
      globalThis.fetch = originalFetch;
    }
  })();

  return initPromise;
}
