
"use strict";

/*
  THE FARM CAFE
  Customer storefront controller

  Current features:
  - Sample product catalog
  - Add to cart
  - Quantity adjustments
  - Subtotal calculations
  - Persistent cart using localStorage
  - Cart dialog
  - Checkout placeholder

  Future integration:
  - Go Time order API
  - Pocket Store device notifications
  - Farmer CRM
  - Payment and platform fees

  No live orders or payments are submitted yet.
*/

const CAFE_CONFIG = {
  name: "The Farm Café",
  currency: "USD",
  cartStorageKey: "go-time-farm-cafe-cart-v1",
  orderingEnabled: false
};

const cafeMenu = [
  {
    id: "herbal-tea",
    name: "Garden Herbal Tea",
    description: "A comforting botanical tea blend.",
    price: 4.50,
    icon: "🌿",
    available: true
  },
  {
    id: "lavender-lemonade",
    name: "Lavender Lemonade",
    description: "Bright lemonade with floral lavender notes.",
    price: 5.50,
    icon: "🍋",
    available: true
  },
  {
    id: "honey-latte",
    name: "Honey Farm Latte",
    description: "Espresso, steamed milk, and honey.",
    price: 6.00,
    icon: "☕",
    available: true
  },
  {
    id: "hibiscus-cooler",
    name: "Hibiscus Cooler",
    description: "A refreshing hibiscus-based iced drink.",
    price: 5.00,
    icon: "🌺",
    available: true
  },
  {
    id: "ginger-spark",
    name: "Ginger Spark",
    description: "Ginger, citrus, and sparkling water.",
    price: 5.50,
    icon: "🫚",
    available: true
  },
  {
    id: "seasonal-special",
    name: "Farmer's Seasonal Special",
    description: "A rotating drink inspired by the season.",
    price: 6.50,
    icon: "🍓",
    available: true
  }
];

const cafeCart = new Map();

const cafeMoney = value =>
  new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: CAFE_CONFIG.currency
  }).format(value);

function getCafeProduct(id) {
  return cafeMenu.find(product => product.id === id);
}

function saveCafeCart() {
  try {
    const entries = Array.from(cafeCart.entries());
    localStorage.setItem(
      CAFE_CONFIG.cartStorageKey,
      JSON.stringify(entries)
    );
  } catch (error) {
    console.warn("Cart storage unavailable:", error);
  }
}

function loadCafeCart() {
  try {
    const saved = localStorage.getItem(
      CAFE_CONFIG.cartStorageKey
    );

    if (!saved) return;

    const entries = JSON.parse(saved);

    if (!Array.isArray(entries)) return;

    for (const entry of entries) {
      if (!Array.isArray(entry) || entry.length !== 2) {
        continue;
      }

      const [id, quantity] = entry;
      const product = getCafeProduct(id);

      if (
        product &&
        product.available &&
        Number.isInteger(quantity) &&
        quantity > 0 &&
        quantity <= 99
      ) {
        cafeCart.set(id, quantity);
      }
    }
  } catch (error) {
    console.warn("Unable to restore cart:", error);
  }
}

function getCafeCartSummary() {
  let count = 0;
  let subtotal = 0;

  for (const [id, quantity] of cafeCart.entries()) {
    const product = getCafeProduct(id);

    if (!product || !product.available) continue;

    count += quantity;
    subtotal += product.price * quantity;
  }

  return {
    count,
    subtotal: Math.round(subtotal * 100) / 100
  };
}

function renderCafeMenu() {
  const grid = document.getElementById("menuGrid");
  if (!grid) return;

  grid.replaceChildren();

  for (const product of cafeMenu) {
    const card = document.createElement("article");
    card.className = "product";

    const art = document.createElement("div");
    art.className = "product-art";
    art.textContent = product.icon;

    const body = document.createElement("div");
    body.className = "product-body";

    const title = document.createElement("h3");
    title.textContent = product.name;

    const description = document.createElement("p");
    description.textContent = product.description;

    const bottom = document.createElement("div");
    bottom.className = "product-bottom";

    const price = document.createElement("span");
    price.className = "price";
    price.textContent = cafeMoney(product.price);

    const addButton = document.createElement("button");
    addButton.className = "add-button";
    addButton.type = "button";
    addButton.textContent = product.available
      ? "Add to Cart"
      : "Unavailable";

    addButton.disabled = !product.available;

    addButton.addEventListener("click", () => {
      addCafeItem(product.id);
    });

    bottom.append(price, addButton);
    body.append(title, description, bottom);
    card.append(art, body);
    grid.append(card);
  }
}

function addCafeItem(id) {
  const product = getCafeProduct(id);

  if (!product || !product.available) return;

  const current = cafeCart.get(id) || 0;

  if (current >= 99) return;

  cafeCart.set(id, current + 1);

  saveCafeCart();
  renderCafeCart();
  openCafeCart();
}

function changeCafeQuantity(id, difference) {
  const product = getCafeProduct(id);
  if (!product) return;

  const current = cafeCart.get(id) || 0;
  const next = current + difference;

  if (next <= 0) {
    cafeCart.delete(id);
  } else if (next <= 99) {
    cafeCart.set(id, next);
  }

  saveCafeCart();
  renderCafeCart();
}

function renderCafeCart() {
  const itemsContainer = document.getElementById("cartItems");
  const countElement = document.getElementById("cartCount");
  const totalElement = document.getElementById("cartTotal");

  if (!itemsContainer) return;

  itemsContainer.replaceChildren();

  for (const [id, quantity] of cafeCart.entries()) {
    const product = getCafeProduct(id);

    if (!product || !product.available) continue;

    const line = document.createElement("div");
    line.className = "cart-line";

    const info = document.createElement("span");
    info.textContent = `${product.name} × ${quantity}`;

    const controls = document.createElement("div");

    const minusButton = document.createElement("button");
    minusButton.type = "button";
    minusButton.textContent = "−";
    minusButton.setAttribute(
      "aria-label",
      `Remove one ${product.name}`
    );

    minusButton.addEventListener("click", () => {
      changeCafeQuantity(id, -1);
    });

    const amount = document.createElement("span");
    amount.textContent =
      " " + cafeMoney(product.price * quantity) + " ";

    const plusButton = document.createElement("button");
    plusButton.type = "button";
    plusButton.textContent = "+";
    plusButton.setAttribute(
      "aria-label",
      `Add one ${product.name}`
    );

    plusButton.addEventListener("click", () => {
      changeCafeQuantity(id, 1);
    });

    controls.append(minusButton, amount, plusButton);
    line.append(info, controls);
    itemsContainer.append(line);
  }

  const summary = getCafeCartSummary();

  if (summary.count === 0) {
    const empty = document.createElement("p");
    empty.textContent = "Your cart is empty.";
    itemsContainer.append(empty);
  }

  if (countElement) {
    countElement.textContent = summary.count;
  }

  if (totalElement) {
    totalElement.textContent = cafeMoney(summary.subtotal);
  }
}

function openCafeCart() {
  const dialog = document.getElementById("cartDialog");

  if (dialog && !dialog.open) {
    dialog.showModal();
  }
}

function closeCafeCart() {
  const dialog = document.getElementById("cartDialog");

  if (dialog && dialog.open) {
    dialog.close();
  }
}

/*
  Reserved integration point.

  When the backend is built, this function will:
  1. Send cart items to the Go Time API.
  2. Have the server validate prices and availability.
  3. Create an order with a unique order number.
  4. Trigger the Pocket Store notification workflow.
  5. Display the customer's order status.

  Do not collect or submit payment data here.
*/
async function submitCafeOrder() {
  if (!CAFE_CONFIG.orderingEnabled) {
    return {
      success: false,
      message: "Online ordering is not available yet."
    };
  }

  return {
    success: false,
    message: "Order API integration has not been configured."
  };
}

function initCafe() {
  loadCafeCart();
  renderCafeMenu();
  renderCafeCart();

  const cartButton = document.getElementById("cartButton");
  const closeButton = document.getElementById("closeCart");
  const yearElement = document.getElementById("year");

  if (cartButton) {
    cartButton.addEventListener("click", openCafeCart);
  }

  if (closeButton) {
    closeButton.addEventListener("click", closeCafeCart);
  }

  if (yearElement) {
    yearElement.textContent = new Date().getFullYear();
  }
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", initCafe);
} else {
  initCafe();
}
