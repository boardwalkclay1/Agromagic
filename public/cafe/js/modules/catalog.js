"use strict";

/*
  AGROMAJIC CAFE
  Catalog Module

  Handles:
  - Live menu retrieval
  - Preview menu fallback
  - Product normalization
  - Ordering availability
*/

export const CAFE_API_BASE = "/api/cafe/live";

export const PREVIEW_MENU = [
  {
    id: "herbal-tea",
    name: "Garden Herbal Tea",
    description: "A comforting botanical tea blend.",
    price_cents: 450,
    icon: "🌿",
    available: true
  },
  {
    id: "lavender-lemonade",
    name: "Lavender Lemonade",
    description: "Bright lemonade with floral lavender notes.",
    price_cents: 550,
    icon: "🍋",
    available: true
  },
  {
    id: "honey-latte",
    name: "Honey Farm Latte",
    description: "Espresso, steamed milk, and honey.",
    price_cents: 600,
    icon: "☕",
    available: true
  },
  {
    id: "hibiscus-cooler",
    name: "Hibiscus Cooler",
    description: "A refreshing hibiscus-based iced drink.",
    price_cents: 500,
    icon: "🌺",
    available: true
  },
  {
    id: "ginger-spark",
    name: "Ginger Spark",
    description: "Ginger, citrus, and sparkling water.",
    price_cents: 550,
    icon: "🫚",
    available: true
  },
  {
    id: "seasonal-special",
    name: "Farmer's Seasonal Special",
    description: "A rotating drink inspired by the season.",
    price_cents: 650,
    icon: "🍓",
    available: true
  }
];

export function normalizeProduct(product) {
  if (!product || typeof product !== "object") {
    return null;
  }

  const id = String(product.id || "").trim();
  const name = String(product.name || "").trim();
  const price = Number(product.price_cents);

  if (
    !id ||
    !name ||
    !Number.isSafeInteger(price) ||
    price < 0
  ) {
    return null;
  }

  return {
    id,
    name,
    description: String(product.description || ""),
    price_cents: price,
    icon: String(product.icon || "🌿"),
    image_url: product.image_url || null,
    available:
      product.available !== false &&
      product.available !== 0
  };
}

export async function loadCatalog() {
  try {
    const response = await fetch(
      `${CAFE_API_BASE}/catalog`,
      {
        headers: {
          Accept: "application/json"
        },
        cache: "no-store"
      }
    );

    if (!response.ok) {
      throw new Error(`Catalog HTTP ${response.status}`);
    }

    const data = await response.json();

    if (!Array.isArray(data.products)) {
      throw new Error("Invalid catalog");
    }

    return {
      products: data.products
        .map(normalizeProduct)
        .filter(Boolean),

      previewMode: false,

      orderingEnabled:
        data.settings?.ordering_enabled === true ||
        data.settings?.ordering_enabled === 1,

      acceptingOrders:
        data.settings?.accepting_orders === true ||
        data.settings?.accepting_orders === 1
    };

  } catch (error) {
    console.warn("Using preview catalog:", error.message);

    return {
      products: PREVIEW_MENU
        .map(normalizeProduct)
        .filter(Boolean),

      previewMode: true,
      orderingEnabled: false,
      acceptingOrders: false
    };
  }
}
