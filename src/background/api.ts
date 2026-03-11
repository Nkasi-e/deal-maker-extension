import type {
  AlternativeProduct,
  BestPriceInsight,
  DetectedContext,
  DealInsights,
  NegotiationSuggestion
} from "../types/pricing";
import {
  BUILD_OPENAI_API_KEY,
  BUILD_OPENROUTER_API_KEY,
  BUILD_OPENROUTER_MODEL,
  BUILD_PRICE_API_KEY
} from "../config/keys";

const OPENAI_MODEL = "gpt-4o-mini";

async function getStoredKeys() {
  return new Promise<{
    openaiApiKey?: string;
    openrouterApiKey?: string;
    openrouterModel?: string;
    priceApiKey?: string;
  }>((resolve) => {
    chrome.storage.sync.get(
      ["openaiApiKey", "openrouterApiKey", "openrouterModel", "priceApiKey"],
      (result: { [key: string]: string }) => {
        resolve({
          openaiApiKey: result.openaiApiKey,
          openrouterApiKey: result.openrouterApiKey,
          openrouterModel: result.openrouterModel,
          priceApiKey: result.priceApiKey
        });
      }
    );
  });
}

/** Keys used at runtime: build-time keys with optional storage override. */
async function getEffectiveKeys(): Promise<{
  openaiApiKey: string;
  openrouterApiKey: string;
  openrouterModel: string;
  priceApiKey: string;
}> {
  const stored = await getStoredKeys();
  return {
    openaiApiKey: (stored.openaiApiKey?.trim() || BUILD_OPENAI_API_KEY) || "",
    openrouterApiKey:
      (stored.openrouterApiKey?.trim() || BUILD_OPENROUTER_API_KEY) || "",
    openrouterModel:
      (stored.openrouterModel?.trim() || BUILD_OPENROUTER_MODEL) ||
      "openai/gpt-4o-mini",
    priceApiKey: (stored.priceApiKey?.trim() || BUILD_PRICE_API_KEY) || ""
  };
}

async function fetchBestPrice(
  detected: DetectedContext
): Promise<BestPriceInsight | null> {
  const { priceApiKey } = await getEffectiveKeys();

  if (!detected.prices.length) return null;
  const primary = detected.prices[0];

  if (!priceApiKey) {
    return {
      source: "Sample price comparison",
      amount: Math.max(primary.amount * 0.9, primary.amount - 5),
      currency: primary.currency,
      url: detected.url
    };
  }

  const response = await fetch("https://example-price-api.com/compare", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-api-key": priceApiKey
    },
    body: JSON.stringify({
      query: detected.title,
      currentPrice: primary.amount,
      currency: primary.currency
    })
  });

  if (!response.ok) {
    return null;
  }

  const data = (await response.json()) as {
    bestPrice?: { source: string; amount: number; currency: string; url?: string };
  };

  if (!data.bestPrice) return null;

  return {
    source: data.bestPrice.source,
    amount: data.bestPrice.amount,
    currency: data.bestPrice.currency,
    url: data.bestPrice.url
  };
}

async function callChatApiForJson<T>(
  url: string,
  apiKey: string,
  model: string,
  systemPrompt: string,
  userPrompt: string
): Promise<T | null> {
  const body: Record<string, unknown> = {
    model,
    messages: [
      { role: "system", content: systemPrompt },
      { role: "user", content: userPrompt }
    ],
    response_format: { type: "json_object" }
  };

  const response = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`
    },
    body: JSON.stringify(body)
  });

  if (!response.ok) return null;

  const data = (await response.json()) as {
    choices?: { message?: { content?: string } }[];
  };
  const content = data.choices?.[0]?.message?.content;
  if (!content) return null;

  try {
    return JSON.parse(content) as T;
  } catch {
    return null;
  }
}

/**
 * Marketplace "Make offer" negotiation: returns suggested offer + market benchmark.
 * recommendedOffer is ALWAYS <= currentPrice.
 */
async function fetchNegotiationSuggestion(
  detected: DetectedContext
): Promise<NegotiationSuggestion | null> {
  const { openaiApiKey, openrouterApiKey, openrouterModel } = await getEffectiveKeys();

  const hasNegotiationSignal = detected.negotiationSignals.length > 0;
  if (!hasNegotiationSignal) return null;
  if (!detected.prices.length) return null;

  const primary = detected.prices[0];
  const currentPrice = primary.amount;
  const fallbackOffer = Math.round(currentPrice * 0.85);

  const fallbackSuggestion: NegotiationSuggestion = {
    recommendedOffer: fallbackOffer,
    marketBenchmark: Math.round(currentPrice * 0.88),
    currency: primary.currency,
    confidence: "medium",
    summary: "Opening 10–20% below list price is typical for this type of listing.",
    messageTemplate: `Hi – I'm interested in "${detected.title}" but my budget is ${fallbackOffer.toLocaleString(undefined, { style: "currency", currency: primary.currency })}. Would you consider that?`
  };

  if (!openrouterApiKey && !openaiApiKey) return fallbackSuggestion;

  const prompt = `You are a negotiation assistant helping a buyer get the best price.

Page type: ${detected.pageType}
Product/Listing: ${detected.title}
Vendor: ${detected.vendor ?? "Unknown"}
Listed price(s): ${detected.prices.map((p) => `${p.amount} ${p.currency}`).join(", ")}
Negotiation signals on page: ${detected.negotiationSignals.join(", ") || "none"}

Tasks:
1. Estimate the fair **market benchmark price** for this item (what it typically sells for elsewhere).
2. Suggest a realistic **opening offer** — MUST be LESS than the listed price (${currentPrice} ${primary.currency}). Never suggest an offer equal to or higher than the listed price.
3. Write a short copy-ready buyer message.

Return JSON:
{
  "recommendedOffer": number (must be < ${currentPrice}),
  "marketBenchmark": number (estimated fair market price),
  "currency": "${primary.currency}",
  "confidence": "low" | "medium" | "high",
  "summary": "2–3 sentences explaining the logic",
  "messageTemplate": "Short copy-paste buyer message"
}`;

  const systemPrompt = "You are DealMaker. Respond only with valid JSON. The recommendedOffer must always be strictly less than the current listed price.";

  if (openrouterApiKey) {
    const result = await callChatApiForJson<NegotiationSuggestion>(
      "https://openrouter.ai/api/v1/chat/completions",
      openrouterApiKey, openrouterModel, systemPrompt, prompt
    );
    if (result) return result;
  }
  if (openaiApiKey) {
    const result = await callChatApiForJson<NegotiationSuggestion>(
      "https://api.openai.com/v1/chat/completions",
      openaiApiKey, OPENAI_MODEL, systemPrompt, prompt
    );
    if (result) return result;
  }

  return fallbackSuggestion;
}

/**
 * SaaS/product tips + market benchmark.
 * Also returns marketBenchmark so we can detect "already a good deal".
 */
async function fetchNegotiationTipsForProduct(
  detected: DetectedContext
): Promise<NegotiationSuggestion | null> {
  const { openaiApiKey, openrouterApiKey, openrouterModel } = await getEffectiveKeys();
  if (!openrouterApiKey && !openaiApiKey) return null;
  if (!detected.prices.length) return null;

  const primary = detected.prices[0];
  let tipHostname = "";
  try { tipHostname = new URL(detected.url).hostname.replace(/^www\./, ""); } catch { /* ignore */ }
  const pricesStr = detected.prices
    .filter((p) => p.amount > 0)
    .slice(0, 6)
    .map((p) => `${p.currency} ${p.amount}${detected.priceContext ? " " + detected.priceContext : ""}`)
    .join(", ");

  const prompt = `This is a ${detected.pageType} page. The user wants to know if they can get a better deal and what tactics to use.

Product/Service: ${detected.title}
Website: ${tipHostname}
Vendor: ${detected.vendor ?? "Unknown"}
Plan prices on page: ${pricesStr || "unknown"}

Tasks:
1. Estimate the **fair market benchmark price** for the entry plan / this product (what comparable tools/products cost).
2. Suggest 2–4 practical tips to get a better price (e.g. "Ask for annual billing", "Mention competitor X", "Request startup/student discount").
3. Write a short copy-paste outreach message to sales/support.

Return JSON:
{
  "recommendedOffer": null,
  "marketBenchmark": number (fair market entry price, same unit as listed prices),
  "currency": "${primary.currency}",
  "confidence": "medium",
  "summary": "One sentence on the pricing landscape for this product.",
  "messageTemplate": "Short copy-paste message the user can send.",
  "tips": ["tip1", "tip2", "tip3"]
}`;

  const systemPrompt = "You are DealMaker. Respond only with valid JSON.";

  if (openrouterApiKey) {
    const result = await callChatApiForJson<NegotiationSuggestion>(
      "https://openrouter.ai/api/v1/chat/completions",
      openrouterApiKey, openrouterModel, systemPrompt, prompt
    );
    if (result) return result;
  }
  if (openaiApiKey) {
    const result = await callChatApiForJson<NegotiationSuggestion>(
      "https://api.openai.com/v1/chat/completions",
      openaiApiKey, OPENAI_MODEL, systemPrompt, prompt
    );
    if (result) return result;
  }
  return null;
}

/** Similar products with better or comparable pricing (AI-suggested) */
async function fetchAlternatives(detected: DetectedContext): Promise<AlternativeProduct[] | null> {
  const { openaiApiKey, openrouterApiKey, openrouterModel } = await getEffectiveKeys();
  if (!openrouterApiKey && !openaiApiKey) return null;

  const isPhysicalProduct = detected.pageType === "product" || detected.pageType === "marketplace";

  // For SaaS: pass ALL plan prices so the AI understands the tier structure
  const priceStr = detected.prices.length
    ? detected.prices
        .filter((p) => p.amount > 0)
        .slice(0, 5)
        .map((p) => `${p.currency} ${p.amount}${detected.priceContext ? " " + detected.priceContext : ""}`)
        .join(", ") || "various"
    : "various";

  // The URL domain is the single most useful signal for SaaS category identification
  // e.g. anthropic.com → AI LLM, notion.so → productivity, figma.com → design tools
  let hostname = "";
  try { hostname = new URL(detected.url).hostname.replace(/^www\./, ""); } catch { /* ignore */ }

  const prompt = isPhysicalProduct
    ? `A user is viewing a product listing:
Title: ${detected.title}
Retailer/Vendor: ${detected.vendor ?? hostname}
URL: ${detected.url}
Listed price: ${priceStr}

Give 2–4 alternatives in TWO types:
TYPE A — Same or very similar product on a DIFFERENT retailer (e.g. Newegg, Best Buy, B&H, Walmart, manufacturer's site) — mention the likely price difference.
TYPE B — A genuinely competing product from a different brand that offers comparable or better value.

Mix both types (2–4 total). Always return alternatives even if the current price looks good.

Return JSON:
{
  "alternatives": [
    {
      "name": "Exact retailer or product name",
      "priceInfo": "Estimated price (e.g. '~$319 on Newegg') or 'Check site'",
      "url": "Direct URL if known",
      "whyConsider": "One punchy reason (e.g. 'Often $25 cheaper after coupon')",
      "pros": ["Pro 1 (≤8 words)", "Pro 2 (≤8 words)", "Pro 3 (≤8 words)"]
    }
  ]
}`
    : `A user is on a SaaS / service pricing page.

Product/service: ${detected.title}
Website: ${hostname}
Full URL: ${detected.url}
Detected plan prices: ${priceStr}

STEP 1 — Identify the product category from the website and title.
Examples: "AI language model API", "project management tool", "design software",
"code editor / IDE", "email marketing", "CRM", "video conferencing", etc.

STEP 2 — Suggest 2–4 REAL, well-known competitors in EXACTLY that same category.
If this is an AI assistant/LLM (e.g. Claude, ChatGPT, Gemini, Mistral, Cohere, Perplexity),
suggest only other AI assistants / LLM products — NOT generic SaaS tools.
If this is a project management tool (Notion, Asana, Linear), suggest only project management tools.
Match the category precisely.

Always include alternatives even if the current pricing looks competitive.

Return JSON:
{
  "category": "The identified product category",
  "alternatives": [
    {
      "name": "Exact product/brand name (e.g. GPT-4o, Gemini Advanced, Mistral Large)",
      "priceInfo": "Real pricing if known (e.g. 'Free + $20/mo Pro'), else 'Check site'",
      "url": "Official pricing page URL if known",
      "whyConsider": "One punchy differentiator headline",
      "pros": ["Pro 1 (≤8 words)", "Pro 2 (≤8 words)", "Pro 3 (≤8 words)"]
    }
  ]
}`;

  const systemPrompt =
    "You are DealMaker. You MUST identify the exact product category and suggest alternatives ONLY within that same category. " +
    "If the product is an AI tool, suggest AI tools. If it is a design tool, suggest design tools. Never suggest unrelated categories. " +
    "Only real, existing products and brands — no hallucinations. Respond only with valid JSON.";

  type Res = { alternatives?: AlternativeProduct[]; category?: string };
  let result: Res | null = null;

  if (openrouterApiKey) {
    result = await callChatApiForJson<Res>(
      "https://openrouter.ai/api/v1/chat/completions",
      openrouterApiKey,
      openrouterModel,
      systemPrompt,
      prompt
    );
  }
  if (!result && openaiApiKey) {
    result = await callChatApiForJson<Res>(
      "https://api.openai.com/v1/chat/completions",
      openaiApiKey,
      OPENAI_MODEL,
      systemPrompt,
      prompt
    );
  }

  if (result?.alternatives && Array.isArray(result.alternatives) && result.alternatives.length > 0) {
    return result.alternatives.slice(0, 4);
  }
  return null;
}

export async function buildDealInsights(
  detected: DetectedContext
): Promise<DealInsights> {
  const [bestPrice, negotiationMakeOffer, alternatives] = await Promise.all([
    fetchBestPrice(detected),
    fetchNegotiationSuggestion(detected),
    fetchAlternatives(detected)
  ]);

  let negotiation = negotiationMakeOffer;
  if (!negotiation && (detected.pageType === "saas" || detected.pageType === "product") && detected.prices.length > 0) {
    negotiation = await fetchNegotiationTipsForProduct(detected);
  }

  const currentPrice = detected.prices[0]?.amount ?? null;
  const currency = detected.prices[0]?.currency ?? "USD";

  // Hard cap: recommendedOffer must NEVER exceed current price
  if (negotiation && negotiation.recommendedOffer != null && currentPrice != null) {
    if (negotiation.recommendedOffer >= currentPrice) {
      negotiation = { ...negotiation, recommendedOffer: null };
    }
  }

  // If the market benchmark >= current price, the vendor already offers a good deal
  const benchmark = negotiation?.marketBenchmark ?? null;
  const alreadyGoodDeal =
    benchmark != null && currentPrice != null && benchmark >= currentPrice;

  // If already a good deal, suppress the negotiation offer (but keep tips)
  if (alreadyGoodDeal && negotiation) {
    negotiation = { ...negotiation, recommendedOffer: null };
  }

  let potentialSavings: number | null = null;
  if (bestPrice && detected.prices[0]) {
    const current = detected.prices[0];
    if (bestPrice.currency === current.currency) {
      potentialSavings = Math.max(0, current.amount - bestPrice.amount);
    }
  }

  // Remove dummy "best price" if it's only marginally different and product is already a good deal
  const effectiveBestPrice = alreadyGoodDeal ? null : bestPrice;
  const effectiveSavings = alreadyGoodDeal ? null : potentialSavings;

  void currency; // used only for cap logic above

  return {
    detected,
    bestPrice: effectiveBestPrice,
    potentialSavings: effectiveSavings,
    negotiation,
    alternatives: alternatives ?? null,
    alreadyGoodDeal
  };
}
