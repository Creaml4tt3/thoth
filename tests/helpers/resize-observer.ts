/// <reference lib="dom" />
/**
 * jsdom has no layout, so no ResizeObserver. This one reports one width for every element it watches, now and on each
 * `setWidth`, which is enough to put a page header (PageFrame's breadcrumb bar) at a wide or a narrow window.
 * `install()` returns the setter; `uninstall()` puts back what was there.
 */
type Callback = (entries: ResizeObserverEntry[], observer: ResizeObserver) => void;

let width = 1000;
const live = new Set<{ callback: Callback; targets: Set<Element>; observer: ResizeObserver }>();
const original = globalThis.ResizeObserver;

const entry = (target: Element): ResizeObserverEntry => ({ target, contentRect: { width, height: 40 } as DOMRectReadOnly }) as ResizeObserverEntry;

class FakeResizeObserver {
  private readonly item: { callback: Callback; targets: Set<Element>; observer: ResizeObserver };
  constructor(callback: Callback) {
    this.item = { callback, targets: new Set(), observer: this as unknown as ResizeObserver };
    live.add(this.item);
  }
  observe(target: Element) {
    this.item.targets.add(target);
    this.item.callback([entry(target)], this.item.observer);
  }
  unobserve(target: Element) {
    this.item.targets.delete(target);
  }
  disconnect() {
    live.delete(this.item);
  }
}

/** Starts reporting `initial` px; returns the function that changes it. */
export function installResizeObserver(initial: number): (px: number) => void {
  width = initial;
  globalThis.ResizeObserver = FakeResizeObserver as unknown as typeof ResizeObserver;
  return (px) => {
    width = px;
    for (const { callback, targets, observer } of [...live]) if (targets.size) callback([...targets].map(entry), observer);
  };
}

export function uninstallResizeObserver(): void {
  live.clear();
  if (original) globalThis.ResizeObserver = original;
  else delete (globalThis as { ResizeObserver?: unknown }).ResizeObserver;
}
