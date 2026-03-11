import React, { useCallback, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { detectPageContext, shouldShowDealMaker } from "./detection";
import { Badge, OverlayPanel } from "./Overlay";
import type { DealInsights, DetectedContext } from "../types/pricing";
import "../styles/tailwind.css";

function ContentApp() {
  const [insights, setInsights] = useState<DealInsights | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [overlayOpen, setOverlayOpen] = useState(false);
  const [showBadge, setShowBadge] = useState(false);

  const requestInsights = useCallback((payload: DetectedContext) => {
    setLoading(true);
    setError(null);
    chrome.runtime.sendMessage({ type: "PRICE_DETECTED", payload }, (response) => {
      setLoading(false);
      if (chrome.runtime.lastError) {
        setError(chrome.runtime.lastError.message ?? "Extension error");
        return;
      }
      if (response?.type === "INSIGHTS_READY") {
        setInsights(response.payload);
      } else if (response?.type === "INSIGHTS_ERROR") {
        setError(response.error ?? "Unknown error");
      }
    });
  }, []);

  useEffect(() => {
    let fired = false;

    const tryDetect = (attempt: number) => {
      const context = detectPageContext();
      if (!shouldShowDealMaker(context)) return false;

      // If prices haven't been found yet, keep retrying (SPA/lazy-load)
      // But on the last attempt, proceed anyway — AI can still suggest alternatives
      if (context.prices.length === 0 && attempt < 4) {
        return false;
      }

      if (!fired) {
        fired = true;
        setShowBadge(true);
        setOverlayOpen(true);
        requestInsights(context);
      }
      return true;
    };

    if (tryDetect(0)) return;

    // Retry at 800 ms, 1.8 s, 3 s, 5 s — covers SPAs that render content late
    const delays = [800, 1800, 3000, 5000];
    const timers: ReturnType<typeof setTimeout>[] = [];
    delays.forEach((ms, i) => {
      timers.push(
        setTimeout(() => {
          if (!fired) tryDetect(i + 1);
        }, ms)
      );
    });

    return () => timers.forEach(clearTimeout);
  }, [requestInsights]);

  const handleCopyMessage = useCallback((text: string) => {
    navigator.clipboard.writeText(text).then(
      () => {},
      () => {}
    );
  }, []);

  return (
    <>
      <Badge visible={showBadge} onClick={() => setOverlayOpen(true)} />
      {overlayOpen && (
        <OverlayPanel
          insights={insights}
          loading={loading}
          error={error}
          onClose={() => setOverlayOpen(false)}
          onCopyMessage={handleCopyMessage}
        />
      )}
    </>
  );
}

function init() {
  const rootId = "dealmaker-content-root";
  if (document.getElementById(rootId)) return;

  const root = document.createElement("div");
  root.id = rootId;
  document.body.appendChild(root);

  const reactRoot = createRoot(root);
  reactRoot.render(
    <React.StrictMode>
      <ContentApp />
    </React.StrictMode>
  );
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", init);
} else {
  init();
}
