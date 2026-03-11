import type { DetectedContext, DetectedPrice, PageType } from "../types/pricing";

// ---------------------------------------------------------------------------
// Signals
// ---------------------------------------------------------------------------

const PRODUCT_SIGNALS = [
  "add to cart", "add to bag", "buy now", "purchase",
  "checkout", "add to basket", "buy it now", "add to wishlist",
  "add to trolley", "proceed to checkout"
];

const SAAS_SIGNALS = [
  "pricing", "plans", "per user", "per seat", "monthly", "annual", "yearly",
  "subscribe", "start free trial", "get started", "/month", "/year",
  "per month", "per year", "seats", "workspace"
];

// Strong signals = this specific listing explicitly supports negotiation
const NEGOTIATION_SIGNALS = [
  "make offer", "make an offer", "best offer", "or best offer",
  "obo", "send offer", "submit offer",
  "request quote", "rfq", "request for quote",
  "get a quote", "request pricing", "custom quote", "negotiate"
];

// Weak — present on most standard e-commerce pages; never alone sufficient
const WEAK_NEGOTIATION_SIGNALS = [
  "contact seller", "contact for price", "call for price"
];

// ---------------------------------------------------------------------------
// Currency
// ---------------------------------------------------------------------------

const CURRENCY_SYMBOLS: Record<string, string> = {
  "$": "USD", "€": "EUR", "£": "GBP", "¥": "JPY",
  "₹": "INR", "₩": "KRW", "R$": "BRL", "A$": "AUD", "C$": "CAD",
  "CHF": "CHF", "SEK": "SEK", "NOK": "NOK", "DKK": "DKK",
  "zł": "PLN", "₺": "TRY", "د.إ": "AED"
};

// Matches prices that have an explicit currency prefix — avoids bare numbers
const EXPLICIT_PRICE_REGEX =
  /(?:[$€£¥₹₩]|R\$|A\$|C\$|CHF|SEK|NOK|DKK|zł|₺|USD|EUR|GBP|JPY|INR|KRW)\s*([\d,]+(?:\.\d{1,2})?)/gi;

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function getPageText(): string {
  return `${document.title ?? ""}\n${document.body?.innerText ?? ""}`.toLowerCase();
}

function findSignals(text: string, signals: string[]): string[] {
  return signals.filter((s) => text.includes(s));
}

function inferCurrency(raw: string, before: string): string {
  for (const [sym, code] of Object.entries(CURRENCY_SYMBOLS)) {
    if (raw.startsWith(sym) || before.endsWith(sym) || raw.includes(code)) return code;
  }
  return "USD";
}

function extractPriceMatches(text: string, seen: Set<string>, out: DetectedPrice[]) {
  const regex = new RegExp(EXPLICIT_PRICE_REGEX.source, "gi");
  let m: RegExpExecArray | null;
  while ((m = regex.exec(text)) !== null) {
    const raw = m[0].trim();
    const amount = parseFloat(m[1].replace(/,/g, ""));
    if (Number.isNaN(amount) || amount < 0 || amount > 1e7) continue;
    const before = text.slice(Math.max(0, m.index - 3), m.index);
    const currency = inferCurrency(raw, before);
    const key = `${amount}-${currency}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ amount, currency, rawText: raw });
  }
}

// ---------------------------------------------------------------------------
// Primary price — platform-agnostic priority chain
// ---------------------------------------------------------------------------

/**
 * Returns the single most-trustworthy product price using a priority chain
 * that works across every major e-commerce platform:
 *
 *  1. Schema.org JSON-LD  Product.offers  — URL-matched first, then first found
 *  2. HTML Microdata      itemprop="price"
 *  3. OpenGraph / meta    og:price:amount
 *  4. data-price / data-product-price attributes
 *  5. DOM proximity to Add-to-Cart button
 */
function extractPrimaryPrice(): DetectedPrice | null {
  // 1. Schema.org JSON-LD ─────────────────────────────────────────────────────
  // When a page has multiple Product blocks (related items, accessories), we must
  // pick the one that belongs to THIS page — match by URL or page-title similarity.
  const currentPath = window.location.pathname;
  const currentTitle = (document.querySelector("h1")?.textContent ?? document.title ?? "")
    .toLowerCase().slice(0, 60);

  const scripts = document.querySelectorAll('script[type="application/ld+json"]');
  let bestSchemaPrice: DetectedPrice | null = null;
  let bestSchemaScore = -1;

  for (const s of Array.from(scripts)) {
    try {
      const data = JSON.parse(s.textContent ?? "");
      const nodes: Record<string, unknown>[] = Array.isArray(data["@graph"])
        ? (data["@graph"] as Record<string, unknown>[])
        : [data];
      for (const node of nodes) {
        if (node["@type"] !== "Product") continue;
        const raw = node["offers"] as Record<string, unknown> | Record<string, unknown>[] | undefined;
        if (!raw) continue;
        const offer = Array.isArray(raw) ? raw[0] : raw;
        const price = parseFloat(String(offer["price"] ?? "").replace(/,/g, ""));
        const currency = String(offer["priceCurrency"] ?? "USD");
        if (Number.isNaN(price) || price <= 0 || price >= 1e7) continue;

        // Score this block: higher = better match for this page
        let score = 0;
        const nodeUrl = String(node["url"] ?? node["@id"] ?? "");
        if (nodeUrl && nodeUrl.includes(currentPath)) score += 10;
        const nodeName = String(node["name"] ?? "").toLowerCase();
        if (currentTitle && nodeName && currentTitle.split(" ").some(w => w.length > 3 && nodeName.includes(w))) score += 5;
        // Prefer InStock offers
        const avail = String(offer["availability"] ?? "");
        if (avail.toLowerCase().includes("instock")) score += 3;

        if (score > bestSchemaScore) {
          bestSchemaScore = score;
          bestSchemaPrice = { amount: price, currency, rawText: `${currency} ${price}` };
        }
      }
    } catch { /* ignore */ }
  }
  if (bestSchemaPrice) return bestSchemaPrice;

  // 2. HTML Microdata — itemprop="price" ──────────────────────────────────────
  const microdataEl = document.querySelector('[itemprop="price"]');
  if (microdataEl) {
    const raw =
      microdataEl.getAttribute("content") ??
      microdataEl.getAttribute("data-price") ??
      (microdataEl as HTMLElement).innerText;
    const price = parseFloat(raw.replace(/[^0-9.]/g, ""));
    const curEl = document.querySelector('[itemprop="priceCurrency"]');
    const currency = curEl?.getAttribute("content") ?? "USD";
    if (!Number.isNaN(price) && price > 0) {
      return { amount: price, currency, rawText: `${currency} ${price}` };
    }
  }

  // 3. OpenGraph / meta product tags ──────────────────────────────────────────
  const ogPrice = document.querySelector(
    'meta[property="og:price:amount"], meta[property="product:price:amount"]'
  );
  if (ogPrice) {
    const price = parseFloat((ogPrice as HTMLMetaElement).content?.replace(/,/g, "") ?? "");
    const curMeta = document.querySelector(
      'meta[property="og:price:currency"], meta[property="product:price:currency"]'
    );
    const currency = (curMeta as HTMLMetaElement)?.content ?? "USD";
    if (!Number.isNaN(price) && price > 0) {
      return { amount: price, currency, rawText: `${currency} ${price}` };
    }
  }

  // 4. Common data-* price attributes ─────────────────────────────────────────
  const dataAttrSelectors = [
    "[data-price]", "[data-product-price]", "[data-sale-price]",
    "[data-regular-price]", "[data-current-price]"
  ];
  for (const sel of dataAttrSelectors) {
    const el = document.querySelector(sel);
    if (!el) continue;
    const attrName = sel.replace(/[\[\]]/g, "");
    const raw = el.getAttribute(attrName) ?? "";
    // Some stores store price in cents (Shopify uses cents on data-* attributes)
    let price = parseFloat(raw.replace(/[^0-9.]/g, ""));
    if (price > 10000 && !raw.includes(".")) price = price / 100; // convert cents
    if (!Number.isNaN(price) && price > 0 && price < 1e7) {
      return { amount: price, currency: "USD", rawText: `$${price}` };
    }
  }

  // 5. DOM proximity: first currency-prefixed price near an Add-to-Cart button ─
  const addToCartEl = document.querySelector(
    'button[id*="cart" i], button[class*="cart" i], button[class*="buy" i], ' +
    '[id*="add-to-cart" i], [id*="addtocart" i], [id*="buy-now" i]'
  );
  if (addToCartEl) {
    // Walk up to the nearest product section, then search for a price element
    let container: Element | null = addToCartEl;
    for (let i = 0; i < 8 && container; i++) {
      container = container.parentElement;
      const priceEl = container?.querySelector(
        '[class*="price" i], [id*="price" i], [itemprop="price"]'
      );
      if (priceEl) {
        const t = (priceEl as HTMLElement).innerText?.trim() ?? "";
        const m = new RegExp(EXPLICIT_PRICE_REGEX.source, "gi").exec(t);
        if (m) {
          const price = parseFloat(m[1].replace(/,/g, ""));
          const currency = inferCurrency(m[0], "");
          if (!Number.isNaN(price) && price > 0) {
            return { amount: price, currency, rawText: m[0].trim() };
          }
        }
        break;
      }
    }
  }

  return null;
}

// ---------------------------------------------------------------------------
// Full price scan (collects ALL currency-prefixed prices)
// ---------------------------------------------------------------------------

function extractAllPrices(): DetectedPrice[] {
  const prices: DetectedPrice[] = [];
  const seen = new Set<string>();

  // Line-by-line innerText scan — reassembles split-DOM prices (all platforms)
  const lines = (document.body?.innerText ?? "").split(/\n+/);
  for (const line of lines) {
    const t = line.trim();
    if (t.length < 2 || t.length > 300) continue;
    extractPriceMatches(t, seen, prices);
  }

  // Targeted universal selector scan (good for SPAs, React/Vue/Angular stores)
  const selectors = [
    "[data-price]", "[data-product-price]", "[data-sale-price]",
    "[itemprop='price']",
    "[class*='price']", "[class*='Price']",
    "[class*='amount']", "[class*='Amount']",
    "[id*='price' i]", "[id*='sale-price' i]",
    "ins .amount", ".woocommerce-Price-amount"  // WooCommerce
  ];
  for (const sel of selectors) {
    try {
      document.querySelectorAll(sel).forEach((el) => {
        // content attribute (microdata, data-*) often has clean numeric value
        const content = el.getAttribute("content") ?? el.getAttribute("data-price") ?? "";
        if (content) extractPriceMatches(content.includes("$") || /[€£¥₹₩]/.test(content) ? content : `$${content}`, seen, prices);

        const t = (el as HTMLElement).innerText?.trim() ?? "";
        if (!t || t.length > 200) return;
        extractPriceMatches(t, seen, prices);
      });
    } catch { /* ignore */ }
  }

  return prices.sort((a, b) => a.amount - b.amount);
}

// ---------------------------------------------------------------------------
// Noise filtering — keep only plausible product prices
// ---------------------------------------------------------------------------

/**
 * Given all prices on the page and an anchor (primary price), return only
 * prices that make sense as the actual product price range
 * (e.g. sale price, list price, instalment, tax-inc variant).
 * Discards accessories, protection plans, and other peripheral prices.
 */
function selectProductPrices(all: DetectedPrice[], primary: DetectedPrice | null): DetectedPrice[] {
  if (all.length === 0) return primary ? [primary] : [];

  // Anchor: schema/meta price or median of prices >= $5
  const anchor = primary ?? (() => {
    const candidates = all.filter((p) => p.amount >= 5).sort((a, b) => a.amount - b.amount);
    return candidates[Math.floor(candidates.length / 2)] ?? all[all.length - 1];
  })();

  // Accept prices within 40%–200% of the anchor
  const min = anchor.amount * 0.4;
  const max = anchor.amount * 2.0;
  const inRange = all.filter((p) => p.amount >= min && p.amount <= max);

  // Always put primary first; then sort remaining ascending (sale → list)
  const rest = inRange
    .filter((p) => p.amount !== anchor.amount)
    .sort((a, b) => a.amount - b.amount);

  return [anchor, ...rest].slice(0, 4);
}

// ---------------------------------------------------------------------------
// Product detail page detection
// ---------------------------------------------------------------------------

/**
 * Returns true when the current page is a single product detail page (not a
 * listing, search, or category page).  Covers 20+ major e-commerce platforms.
 */
function isProductDetailPage(): boolean {
  const pathname = window.location.pathname;          // original case (ASINs are uppercase)
  const pathLower = pathname.toLowerCase();
  const search = window.location.search.toLowerCase();
  const host = window.location.hostname.toLowerCase();

  // ── Listing / search / category patterns — early exit ───────────────────────
  const listingPatterns = [
    /\/categor/i, /\/categories/i, /\/collection/i, /\/catalog/i,
    /\/search/i, /\/shop\/?$/i, /\/store\/?$/i, /\/browse/i,
    /\/list\b/i, /\/tag\//i, /\/brand\//i, /\/department/i,
    /\/bestseller/i, /\/new-arrivals/i, /\/sale\/?$/i, /\/deals\/?$/i,
    /\?q=/i, /\?s=/i, /\?search/i, /\?query/i, /\?keyword/i,
    /\?cat=/i, /\?category=/i
  ];
  if (listingPatterns.some((p) => p.test(pathLower) || p.test(search))) return false;

  // ── Strong URL patterns — platform-specific ──────────────────────────────────
  const detailPatterns: RegExp[] = [
    // Amazon (ASIN always uppercase — use original pathname)
    /\/dp\/[A-Z0-9]{5,}/,
    /\/gp\/product\/[A-Z0-9]{5,}/,

    // eBay
    /\/itm\/\d+/i,
    /\/i\.\w+\.\d+/i,

    // Etsy
    /\/listing\/\d+/i,

    // Walmart
    /\/ip\/[^/]+\/\d+/i,

    // Best Buy
    /\/\d+\.p\b/i,

    // Newegg
    /\/p\/[A-Z0-9]{2}-\d+-/i,

    // Target
    /\/p\/[^/]+-\/-\/A-\d+/i,

    // AliExpress / Alibaba
    /\/item\/\d+/i,

    // ASOS
    /\/prd\/\d+/i,

    // Shopify (works for 1000s of stores)
    /\/products\/[^/\s?#]+$/i,

    // WooCommerce / WordPress
    /\/product\/[^/\s?#]+\/?$/i,

    // Generic single-product patterns
    /\/p\/[a-z0-9][a-z0-9-]{1,}/i,
    /\/product-detail\//i,
    /\/product_detail\//i,
    /\/item-detail\//i,
    /\/buy\//i,
    /\/detail\//i,
    /\/goods\/\d+/i,          // many Asian e-commerce
    /\/sku\/[^/]+/i,
    /\/pd\/[^/]+/i,           // some fashion sites
  ];

  // Test against original pathname (preserves uppercase for Amazon ASINs)
  if (detailPatterns.some((p) => p.test(pathname))) return true;

  // ── Schema.org Product markup (universal, works on all platforms) ────────────
  const schemas = document.querySelectorAll('script[type="application/ld+json"]');
  for (const s of Array.from(schemas)) {
    try {
      const data = JSON.parse(s.textContent ?? "");
      const nodes = Array.isArray(data["@graph"]) ? data["@graph"] : [data];
      if (nodes.some((n: Record<string, unknown>) => n["@type"] === "Product")) return true;
    } catch { /* ignore */ }
  }

  // ── HTML Microdata Product markup ────────────────────────────────────────────
  if (document.querySelector('[itemtype*="schema.org/Product"]')) return true;

  // ── OpenGraph type = product ─────────────────────────────────────────────────
  const ogType = document.querySelector('meta[property="og:type"]');
  if (ogType && (ogType as HTMLMetaElement).content?.toLowerCase().includes("product")) return true;

  // ── DOM heuristics ────────────────────────────────────────────────────────────
  // Single H1 + at least one cart/buy button + price element = almost certainly a detail page
  const h1Count = document.querySelectorAll("h1").length;
  const hasCartBtn = !!document.querySelector(
    'button[id*="cart" i], button[class*="cart" i], button[class*="buy" i], ' +
    '[id*="add-to-cart" i], [id*="addtocart" i], [id*="buy-now" i]'
  );
  const hasPriceEl = !!document.querySelector(
    '[itemprop="price"], [class*="price" i], [id*="price" i]'
  );

  if (h1Count === 1 && hasCartBtn && hasPriceEl) return true;

  // Hostname-specific fallback: known single-product URL structures
  const hostHints: Record<string, RegExp> = {
    "walmart.com": /\/ip\//i,
    "target.com": /\/p\//i,
    "bestbuy.com": /\.p\b/i,
    "newegg.com": /\/p\//i,
    "costco.com": /\/p\//i,
  };
  for (const [h, re] of Object.entries(hostHints)) {
    if (host.includes(h) && re.test(pathLower)) return true;
  }

  return false;
}

// ---------------------------------------------------------------------------
// Vendor inference
// ---------------------------------------------------------------------------

function inferVendor(): string | undefined {
  // Prefer og:site_name (set by most e-commerce platforms)
  const og = document.querySelector('meta[property="og:site_name"]');
  if (og) return (og as HTMLMetaElement).content?.trim() || undefined;

  // Fallback: readable domain
  const domain = window.location.hostname.replace(/^www\./, "");
  return domain.split(".").slice(-2).join(".");
}

// ---------------------------------------------------------------------------
// Exports
// ---------------------------------------------------------------------------

/**
 * Known fixed-price retailers where "or best offer" style text may appear in
 * secondary sections (used listings, marketplace widgets) but the main page
 * is still a standard fixed-price product — NOT a negotiation listing.
 */
const FIXED_PRICE_RETAILER_HOSTS = [
  "amazon.", "walmart.", "target.", "bestbuy.", "costco.", "homedepot.", "lowes.",
  "apple.", "dell.", "hp.", "lenovo.", "samsung.", "lg.", "sony.", "microsoft.",
  "officedepot.", "staples.", "macys.", "nordstrom.", "gap.", "hm.", "zara.",
  "ikea.", "wayfair.", "overstock.", "newegg.", "bhphotovideo.",
];

/** Returns true when the URL looks like a marketplace/used/auction listing even on a normally fixed-price site */
function isMarketplaceListing(pathname: string): boolean {
  return /\/(used|offer-listing|offers|merchant|marketplace|listing)\//i.test(pathname);
}

export function detectPageContext(): DetectedContext {
  const host = window.location.hostname.toLowerCase();
  const pathname = window.location.pathname;
  const text = getPageText();

  const productSignals = findSignals(text, PRODUCT_SIGNALS);
  const saasSignals = findSignals(text, SAAS_SIGNALS);
  let strongNeg = findSignals(text, NEGOTIATION_SIGNALS);
  const weakNeg = findSignals(text, WEAK_NEGOTIATION_SIGNALS);

  // On known fixed-price retail sites, suppress negotiation signals unless the URL
  // explicitly points at a marketplace/used/auction listing
  const isFixedPriceRetailer = FIXED_PRICE_RETAILER_HOSTS.some((h) => host.includes(h));
  if (isFixedPriceRetailer && !isMarketplaceListing(pathname)) {
    strongNeg = [];
  }

  const negotiationSignals = strongNeg.length > 0 ? [...strongNeg, ...weakNeg] : strongNeg;

  let pageType: PageType = "unknown";
  if (strongNeg.length > 0)          pageType = "marketplace";
  else if (productSignals.length > 0) pageType = "product";
  else if (saasSignals.length > 0)    pageType = "saas";

  const onDetailPage =
    pageType === "product" || pageType === "marketplace"
      ? isProductDetailPage()
      : true; // SaaS pricing page = always the "right" page

  // ── Price selection ────────────────────────────────────────────────────────
  let prices: DetectedPrice[];

  if (pageType === "saas") {
    const all = extractAllPrices();
    const paid = all.filter((p) => p.amount >= 3);
    const free = all.filter((p) => p.amount < 3);
    prices = [...paid, ...free].slice(0, 8);
  } else if (pageType === "product" || pageType === "marketplace") {
    const primary = extractPrimaryPrice();     // most trustworthy single price
    const all = extractAllPrices();            // everything on the page
    prices = selectProductPrices(all, primary); // filtered to plausible range
  } else {
    prices = extractAllPrices().slice(0, 6);
  }

  // ── Metadata ───────────────────────────────────────────────────────────────
  // Priority: Schema.org Product.name → H1 → document.title (cleaned) → og:title
  // We intentionally avoid og:title as primary — on Amazon and others it can be
  // set to unrelated things ("Chat history", navigation labels, etc.)
  let title = "";

  // 1. Schema.org Product.name (most accurate for product pages)
  if (!title) {
    const schemas2 = document.querySelectorAll('script[type="application/ld+json"]');
    for (const s of Array.from(schemas2)) {
      try {
        const d = JSON.parse(s.textContent ?? "");
        const nodes2 = Array.isArray(d["@graph"]) ? d["@graph"] : [d];
        for (const n of nodes2 as Record<string, unknown>[]) {
          if (n["@type"] === "Product" && typeof n["name"] === "string" && n["name"].length > 3) {
            title = (n["name"] as string).trim();
            break;
          }
        }
      } catch { /* ignore */ }
      if (title) break;
    }
  }

  // 2. The page's single H1 (almost always the product name on detail pages)
  if (!title) {
    title = document.querySelector("h1")?.textContent?.trim() ?? "";
  }

  // 3. document.title — strip common site-name suffixes/prefixes
  if (!title) {
    title = document.title
      .replace(/\s*[\|:–—-]\s*(Amazon|eBay|Etsy|Walmart|Target|Best Buy|Newegg)[\s\S]*$/i, "")
      .trim();
  }

  // 4. og:title as last resort only
  if (!title) {
    const ogTitle = document.querySelector('meta[property="og:title"]');
    title = (ogTitle as HTMLMetaElement)?.content?.trim() ?? "Untitled";
  }

  if (!title) title = "Untitled";

  const vendor = inferVendor();

  let priceContext: string | undefined;
  if (pageType === "saas") {
    if (text.includes("per seat") && (text.includes("month") || text.includes("/mo")))
      priceContext = "per seat/month";
    else if (text.includes("per user"))
      priceContext = "per user";
    else if (text.includes("per month") || text.includes("/month"))
      priceContext = "per month";
    else if (text.includes("per year") || text.includes("/year"))
      priceContext = "per year";
  }

  return {
    pageType,
    title: title.slice(0, 200),
    vendor,
    url: window.location.href,
    prices,
    negotiationSignals,
    priceContext,
    isProductDetailPage: onDetailPage
  };
}

export function shouldShowDealMaker(context: DetectedContext): boolean {
  if (context.pageType === "saas") return true;
  if (context.pageType === "product" || context.pageType === "marketplace") {
    if (!context.isProductDetailPage) return false;
    return true; // retry loop fills in prices; AI can still run without them
  }
  return false;
}
