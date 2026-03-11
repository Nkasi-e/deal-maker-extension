import React, { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import type { DealInsights } from "../types/pricing";

const ROOT_ID = "dealmaker-root";
const BADGE_ID = "dealmaker-badge";

function ensureRoot() {
  let root = document.getElementById(ROOT_ID);
  if (!root) {
    root = document.createElement("div");
    root.id = ROOT_ID;
    document.body.appendChild(root);
  }
  return root;
}

function ensureBadgeRoot() {
  let root = document.getElementById(BADGE_ID);
  if (!root) {
    root = document.createElement("div");
    root.id = BADGE_ID;
    document.body.appendChild(root);
  }
  return root;
}

// ---------------------------------------------------------------------------
// Skeleton shimmer building blocks
// ---------------------------------------------------------------------------
function Shimmer({ className = "" }: { className?: string }) {
  return (
    <span
      className={`block rounded-md ${className}`}
      style={{
        background: "linear-gradient(90deg, #1e293b 25%, #273449 50%, #1e293b 75%)",
        backgroundSize: "800px 100%",
        animation: "shimmer 1.6s infinite linear"
      }}
    />
  );
}

function SkeletonCard({ delay = 0 }: { delay?: number }) {
  return (
    <div
      className="rounded-xl border border-slate-800/80 p-4 space-y-3"
      style={{ animationDelay: `${delay}ms`, animation: "fadeUp 0.35s ease-out both" }}
    >
      <Shimmer className="h-3 w-24" />
      <Shimmer className="h-6 w-40" />
      <Shimmer className="h-3 w-full" />
      <Shimmer className="h-3 w-3/4" />
    </div>
  );
}

// ---------------------------------------------------------------------------
// Animated card wrapper — fades + slides up on mount
// ---------------------------------------------------------------------------
function Card({
  children,
  delay = 0,
  className = ""
}: {
  children: React.ReactNode;
  delay?: number;
  className?: string;
}) {
  return (
    <div
      className={`dm-card p-4 ${className}`}
      style={{ animationDelay: `${delay}ms`, animation: "fadeUp 0.35s ease-out both", opacity: 0 }}
    >
      {children}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Copy-button with micro-feedback
// ---------------------------------------------------------------------------
function CopyButton({ text, label }: { text: string; label: string }) {
  const [copied, setCopied] = useState(false);
  const handleCopy = () => {
    navigator.clipboard.writeText(text).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    });
  };
  return (
    <button
      type="button"
      onClick={handleCopy}
      className="dm-pill-button w-full transition-all active:scale-95"
      style={{ transition: "background 0.15s, transform 0.1s" }}
    >
      {copied ? (
        <span className="flex items-center gap-1.5">
          <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M5 13l4 4L19 7" />
          </svg>
          Copied!
        </span>
      ) : (
        label
      )}
    </button>
  );
}

// ---------------------------------------------------------------------------
// Section label
// ---------------------------------------------------------------------------
function SectionLabel({ children }: { children: React.ReactNode }) {
  return (
    <p className="text-xs font-semibold text-slate-400 uppercase tracking-widest mb-1">
      {children}
    </p>
  );
}

// ---------------------------------------------------------------------------
// Main panel
// ---------------------------------------------------------------------------
interface OverlayProps {
  insights: DealInsights | null;
  loading: boolean;
  error: string | null;
  onClose: () => void;
  onCopyMessage: (text: string) => void;
}

function OverlayPanel({ insights, loading, error, onClose }: OverlayProps) {
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  if (!mounted) return null;

  const root = ensureRoot();

  const hasBetterPrice =
    (insights?.bestPrice != null && (insights.potentialSavings ?? 0) > 0) ||
    (insights?.alternatives != null && insights.alternatives.length > 0);

  const noBetterPrice =
    insights != null &&
    !insights.alreadyGoodDeal &&
    !hasBetterPrice;

  const panel = (
    <div
      className="dealmaker-overlay fixed top-0 right-0 z-[2147483646] h-full w-[min(100vw,380px)] max-w-full bg-[#0f172a] border-l border-slate-700/50 shadow-[−8px_0_32px_rgba(0,0,0,0.5)] flex flex-col animate-slide-in-right"
      role="dialog"
      aria-label="DealMaker insights"
    >
      {/* Header */}
      <div className="flex items-center justify-between px-5 py-4 border-b border-slate-700/50">
        <div className="flex items-center gap-2.5">
          <span className="w-2 h-2 rounded-full bg-dm-accent animate-pulse-slow" />
          <h2 className="text-base font-bold text-white tracking-tight">DealMaker</h2>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-700/60 hover:text-white transition-all active:scale-90"
          aria-label="Close panel"
        >
          <svg className="w-4.5 h-4.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
          </svg>
        </button>
      </div>

      {/* Body */}
      <div className="flex-1 overflow-y-auto px-4 py-4 space-y-3">

        {/* ── Loading state: shimmer skeletons ── */}
        {loading && (
          <>
            <SkeletonCard delay={0} />
            <SkeletonCard delay={80} />
            <SkeletonCard delay={160} />
            <p
              className="text-xs text-slate-500 text-center pt-1"
              style={{ animation: "fadeUp 0.4s ease-out 0.3s both", opacity: 0 }}
            >
              Analysing prices &amp; market data…
            </p>
          </>
        )}

        {/* ── Error ── */}
        {!loading && error && (
          <div
            className="rounded-xl bg-red-900/20 border border-red-800/40 text-red-300 p-4 text-sm"
            style={{ animation: "scaleIn 0.22s ease-out both" }}
          >
            <p className="font-semibold mb-1">Something went wrong</p>
            <p className="text-red-400/80 text-xs">{error}</p>
          </div>
        )}

        {/* ── Insights ── */}
        {!loading && !error && insights && (
          <>
            {/* Product / page info */}
            <Card delay={0}>
              <SectionLabel>
                {insights.detected.pageType === "saas"
                  ? "SaaS Pricing"
                  : insights.detected.pageType === "marketplace"
                  ? "Marketplace"
                  : "Product"}
              </SectionLabel>
              <p className="text-slate-100 font-semibold leading-snug line-clamp-2 mt-0.5">
                {insights.detected.title}
              </p>
              {insights.detected.vendor && (
                <p className="text-xs text-slate-500 mt-1">{insights.detected.vendor}</p>
              )}
            </Card>

            {/* Vendor price(s) */}
            {insights.detected.prices.length > 0 && (
              <Card delay={60}>
                <SectionLabel>
                  {insights.detected.prices.length > 1
                    ? `Vendor prices${insights.detected.priceContext ? ` · ${insights.detected.priceContext}` : ""}`
                    : "Vendor price"}
                </SectionLabel>
                {insights.detected.prices.length > 1 ? (
                  <div className="flex flex-wrap gap-2 mt-1">
                    {insights.detected.prices
                      .filter((p) => p.amount > 0)
                      .slice(0, 6)
                      .map((p, i) => (
                        <span
                          key={`${p.amount}-${i}`}
                          className="inline-flex rounded-lg bg-slate-800 px-2.5 py-1.5 text-sm font-semibold text-white"
                          style={{
                            animation: "scaleIn 0.2s ease-out both",
                            animationDelay: `${i * 40}ms`,
                            opacity: 0
                          }}
                        >
                          {p.currency} {p.amount.toLocaleString(undefined, { minimumFractionDigits: 2 })}
                        </span>
                      ))}
                  </div>
                ) : (
                  <p className="text-3xl font-bold text-white mt-0.5">
                    {insights.detected.prices[0].currency}{" "}
                    {insights.detected.prices[0].amount.toLocaleString(undefined, {
                      minimumFractionDigits: 2
                    })}
                  </p>
                )}
              </Card>
            )}

            {/* Market benchmark */}
            {insights.negotiation?.marketBenchmark != null && (
              <Card delay={110}>
                <SectionLabel>Market benchmark</SectionLabel>
                <p className="text-2xl font-bold text-slate-100 mt-0.5">
                  {insights.negotiation.currency}{" "}
                  {insights.negotiation.marketBenchmark.toLocaleString(undefined, {
                    minimumFractionDigits: 2
                  })}
                </p>
                <p className="text-xs text-slate-500 mt-1">
                  Estimated fair market price for this product
                </p>
              </Card>
            )}

            {/* Already a good deal */}
            {insights.alreadyGoodDeal && (
              <Card delay={160} className="bg-dm-success/10 border-dm-success/30">
                <div className="flex items-start gap-3">
                  <span
                    className="flex-shrink-0 mt-0.5 w-6 h-6 rounded-full bg-dm-success/20 flex items-center justify-center"
                    style={{ animation: "scaleIn 0.25s ease-out 0.2s both", opacity: 0 }}
                  >
                    <svg className="w-3.5 h-3.5 text-dm-success" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M5 13l4 4L19 7" />
                    </svg>
                  </span>
                  <div>
                    <p className="text-sm font-semibold text-dm-success">Already a good deal</p>
                    <p className="text-xs text-slate-400 mt-0.5">
                      Vendor price is at or below market benchmark — no negotiation needed.
                    </p>
                  </div>
                </div>
              </Card>
            )}

            {/* No better price found */}
            {noBetterPrice && (
              <Card delay={160} className="border-slate-700/40">
                <div className="flex items-start gap-3">
                  <span className="flex-shrink-0 mt-0.5 w-6 h-6 rounded-full bg-slate-700/60 flex items-center justify-center">
                    <svg className="w-3.5 h-3.5 text-slate-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                    </svg>
                  </span>
                  <div>
                    <p className="text-sm font-semibold text-slate-300">No better pricing found</p>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Couldn't find cheaper direct alternatives — see similar products below.
                    </p>
                  </div>
                </div>
              </Card>
            )}

            {/* Best price & savings */}
            {insights.bestPrice && !insights.alreadyGoodDeal && (
              <Card delay={180}>
                <SectionLabel>Best price found</SectionLabel>
                <p className="text-2xl font-bold text-dm-success mt-0.5">
                  {insights.bestPrice.currency}{" "}
                  {insights.bestPrice.amount.toLocaleString(undefined, { minimumFractionDigits: 2 })}
                </p>
                <p className="text-xs text-slate-400 mt-1">{insights.bestPrice.source}</p>
              </Card>
            )}

            {insights.potentialSavings != null &&
              insights.potentialSavings > 0 &&
              !insights.alreadyGoodDeal && (
                <Card delay={220} className="bg-dm-success/10 border-dm-success/30">
                  <SectionLabel>Potential savings</SectionLabel>
                  <p className="text-2xl font-bold text-dm-success mt-0.5">
                    {insights.detected.prices[0]?.currency ?? "USD"}{" "}
                    {insights.potentialSavings.toLocaleString(undefined, {
                      minimumFractionDigits: 2
                    })}
                  </p>
                </Card>
              )}

            {/* Alternatives */}
            {insights.alternatives && insights.alternatives.length > 0 && (
              <Card delay={240}>
                <SectionLabel>Similar products to consider</SectionLabel>
                <ul className="space-y-4 mt-2">
                  {insights.alternatives.map((alt, i) => (
                    <li
                      key={i}
                      className="border-t border-slate-800/50 pt-4 first:border-0 first:pt-0"
                      style={{
                        animation: "fadeUp 0.3s ease-out both",
                        animationDelay: `${260 + i * 60}ms`,
                        opacity: 0
                      }}
                    >
                      {/* Name + price row */}
                      <div className="flex items-start justify-between gap-2">
                        <span className="text-sm font-bold text-white leading-snug">{alt.name}</span>
                        <span className="flex-shrink-0 text-xs font-semibold text-dm-accent bg-dm-accent/10 border border-dm-accent/20 rounded-md px-2 py-0.5">
                          {alt.priceInfo}
                        </span>
                      </div>

                      {/* Headline reason */}
                      <p className="text-xs text-slate-400 mt-1 italic">{alt.whyConsider}</p>

                      {/* Pros bullets */}
                      {alt.pros && alt.pros.length > 0 && (
                        <ul className="mt-2 space-y-1">
                          {alt.pros.map((pro, j) => (
                            <li
                              key={j}
                              className="flex items-start gap-1.5 text-xs text-slate-300"
                              style={{
                                animation: "fadeUp 0.25s ease-out both",
                                animationDelay: `${300 + i * 60 + j * 35}ms`,
                                opacity: 0
                              }}
                            >
                              <span className="flex-shrink-0 mt-1 w-1.5 h-1.5 rounded-full bg-dm-success/60" />
                              {pro}
                            </li>
                          ))}
                        </ul>
                      )}

                      {alt.url && (
                        <a
                          href={alt.url}
                          rel="noopener noreferrer"
                          className="inline-block text-xs text-slate-500 hover:text-dm-accent mt-2 hover:underline transition-colors"
                        >
                          View pricing →
                        </a>
                      )}
                    </li>
                  ))}
                </ul>
              </Card>
            )}

            {/* Negotiation & tips */}
            {insights.negotiation && (
              <Card delay={300} className="space-y-3">
                <SectionLabel>
                  {insights.alreadyGoodDeal ? "Buying tips" : "Negotiation & tips"}
                </SectionLabel>

                {!insights.alreadyGoodDeal && insights.negotiation.recommendedOffer != null && (
                  <div
                    className="flex items-baseline gap-2 rounded-lg bg-dm-accent/10 border border-dm-accent/20 px-3 py-2"
                    style={{ animation: "scaleIn 0.22s ease-out 0.35s both", opacity: 0 }}
                  >
                    <span className="text-xs text-slate-400">Suggested offer</span>
                    <span className="text-lg font-bold text-dm-accent">
                      {insights.negotiation.currency}{" "}
                      {insights.negotiation.recommendedOffer.toLocaleString(undefined, {
                        minimumFractionDigits: 2
                      })}
                    </span>
                  </div>
                )}

                <p className="text-sm text-slate-300 leading-relaxed">
                  {insights.negotiation.summary}
                </p>

                {insights.negotiation.tips && insights.negotiation.tips.length > 0 && (
                  <ul className="space-y-1.5">
                    {insights.negotiation.tips.map((tip, i) => (
                      <li
                        key={i}
                        className="flex items-start gap-2 text-sm text-slate-300"
                        style={{
                          animation: "fadeUp 0.28s ease-out both",
                          animationDelay: `${320 + i * 45}ms`,
                          opacity: 0
                        }}
                      >
                        <span className="flex-shrink-0 mt-1 w-1.5 h-1.5 rounded-full bg-dm-accent/60" />
                        {tip}
                      </li>
                    ))}
                  </ul>
                )}

                {insights.negotiation.messageTemplate && (
                  <CopyButton
                    text={insights.negotiation.messageTemplate}
                    label={insights.alreadyGoodDeal ? "Copy message to sales" : "Copy negotiation message"}
                  />
                )}
              </Card>
            )}
          </>
        )}

        {/* ── Nothing detected ── */}
        {!loading && !error && !insights && (
          <div
            className="text-center py-10 space-y-2"
            style={{ animation: "fadeUp 0.35s ease-out both" }}
          >
            <p className="text-slate-400 text-sm">No pricing detected on this page.</p>
            <p className="text-slate-600 text-xs">Navigate to a product or pricing page.</p>
          </div>
        )}
      </div>
    </div>
  );

  return createPortal(panel, root);
}

// ---------------------------------------------------------------------------
// Badge
// ---------------------------------------------------------------------------
interface BadgeProps {
  visible: boolean;
  onClick: () => void;
}

function Badge({ visible, onClick }: BadgeProps) {
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  if (!mounted || !visible) return null;

  const root = ensureBadgeRoot();
  const badge = (
    <button
      type="button"
      onClick={onClick}
      className="fixed bottom-6 right-6 z-[2147483645] flex items-center gap-2 rounded-full bg-[#0f172a] border border-slate-600/60 px-4 py-2 shadow-lg text-white text-sm font-semibold hover:border-dm-accent/60 transition-all hover:scale-105 active:scale-95 focus:outline-none focus:ring-2 focus:ring-dm-accent animate-scale-in"
      aria-label="Open DealMaker"
      title="DealMaker detected a deal"
    >
      <span className="w-2 h-2 rounded-full bg-dm-accent animate-pulse" />
      DealMaker
    </button>
  );

  return createPortal(badge, root);
}

export { OverlayPanel, Badge, ensureRoot, ensureBadgeRoot };
