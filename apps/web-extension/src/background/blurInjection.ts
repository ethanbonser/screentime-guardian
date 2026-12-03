/**
 * Functions below are serialised by chrome.scripting.executeScript({ func }),
 * so they must be fully self-contained: no imports, no outer-scope references.
 * Keep the ids in sync with LOCK_OVERLAY_ID / LOCK_STYLE_ID in messages.ts.
 */

export function applyLockBlurInPage(): void {
  const OVERLAY_ID = "sg-lock-overlay";
  const STYLE_ID = "sg-lock-style";
  const root = document.documentElement;
  if (!root) return;

  const ensure = (): void => {
    if (!document.getElementById(STYLE_ID)) {
      const style = document.createElement("style");
      style.id = STYLE_ID;
      style.textContent =
        "html{overflow:hidden !important}" +
        `#${OVERLAY_ID}{position:fixed !important;inset:0 !important;z-index:2147483647 !important;` +
        "display:flex !important;align-items:center !important;justify-content:center !important;" +
        "backdrop-filter:blur(22px) saturate(.8) !important;-webkit-backdrop-filter:blur(22px) saturate(.8) !important;" +
        "background:rgba(16,24,32,.55) !important;color:#fff !important;pointer-events:all !important;" +
        "font:600 20px/1.4 system-ui,sans-serif !important;text-align:center !important}";
      (document.head ?? root).appendChild(style);
    }
    if (!document.getElementById(OVERLAY_ID)) {
      const overlay = document.createElement("div");
      overlay.id = OVERLAY_ID;
      overlay.textContent = "Time's up. Open Screentime Guardian to choose a recovery activity.";
      for (const type of ["click", "keydown", "wheel", "touchmove", "contextmenu"]) {
        overlay.addEventListener(type, (e) => e.stopPropagation(), true);
      }
      root.appendChild(overlay);
    }
    // Pause the PAGE's media, but never the recovery UI's own player (family/friend clip).
    document.querySelectorAll("video,audio").forEach((m) => {
      if (!m.closest(`#${OVERLAY_ID}`)) (m as HTMLMediaElement).pause();
    });
  };

  ensure();

  // Load the recovery UI (src/overlay/overlay.js, an ES module) exactly once per
  // page: re-mounting would wipe an in-progress activity.
  const g = window as unknown as { __sgMounted?: boolean };
  const rt = (globalThis as unknown as { chrome?: { runtime?: { getURL?: (p: string) => string } } }).chrome?.runtime;
  if (!g.__sgMounted && rt?.getURL) {
    g.__sgMounted = true;
    import(rt.getURL("src/overlay/overlay.js"))
      .then((mod: { mountLockOverlay?: (root: HTMLElement) => void }) => {
        const el = document.getElementById(OVERLAY_ID);
        if (el && mod.mountLockOverlay) mod.mountLockOverlay(el);
      })
      .catch(() => {
        g.__sgMounted = false; // allow a retry; the plain-text overlay stays meanwhile
      });
  }

  const w = window as unknown as { __sgLockObserver?: MutationObserver };
  if (!w.__sgLockObserver) {
    // Re-add the overlay if the page removes it, and pause media that starts later.
    w.__sgLockObserver = new MutationObserver(ensure);
    w.__sgLockObserver.observe(root, { childList: true, subtree: true });
  }
}

export function removeLockBlurInPage(): void {
  const w = window as unknown as { __sgLockObserver?: MutationObserver };
  w.__sgLockObserver?.disconnect();
  delete w.__sgLockObserver;
  delete (window as unknown as { __sgMounted?: boolean }).__sgMounted;
  document.getElementById("sg-lock-overlay")?.remove();
  document.getElementById("sg-lock-style")?.remove();
}

/** Only http(s) pages can be scripted; chrome://, the Web Store, etc. cannot. */
export function isInjectableUrl(url: string | undefined): boolean {
  if (!url) return false;
  if (!/^https?:\/\//i.test(url)) return false;
  return !/^https:\/\/(chromewebstore\.google\.com|chrome\.google\.com\/webstore)/i.test(url);
}
