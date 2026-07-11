/** Create a UUID without introducing a Node-only dependency into the runtime bundle. */
export function createRuntimeId(): string {
  const uuid = globalThis.crypto?.randomUUID?.();
  if (uuid) return uuid;

  // Older runtimes may not expose Web Crypto. Preserve UUID shape while using
  // the best random source available in that environment.
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (character) => {
    const random = Math.floor(Math.random() * 16);
    const value = character === "x" ? random : (random & 0x3) | 0x8;
    return value.toString(16);
  });
}
