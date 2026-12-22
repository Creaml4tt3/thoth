const POLL_MS = 20;

/** Resolves when fonts are ready and every <img> inside `root` decoded, errored (placeholder shown) or passed `timeoutMs`. */
export async function whenReady(root: HTMLElement, timeoutMs = 10_000): Promise<void> {
  let done = false;
  const work = async () => {
    await document.fonts?.ready;
    // Images are resolved through `media` after the first render; wait until none is still pending.
    while (!done && root.querySelector("[data-export-pending]")) await new Promise((r) => setTimeout(r, POLL_MS));
    await Promise.all([...root.querySelectorAll("img")].map((img) => Promise.resolve(img.decode?.()).catch(() => undefined)));
  };
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, timeoutMs);
  });
  try {
    await Promise.race([work().catch(() => undefined), timeout]);
  } finally {
    done = true; // stops the pending-image poll when the timeout won
    clearTimeout(timer);
  }
}
