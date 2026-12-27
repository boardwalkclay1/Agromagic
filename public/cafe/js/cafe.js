"use strict";

/*
  AGROMAJIC FARM CAFE
  Main Customer Controller
  Owner: Pharmboi

  This file connects the modules and HTML.
*/

import {
  loadCatalog
} from "./modules/catalog.js";

import {
  loadCart,
  getCartEntries,
  addCartItem,
  changeCartQuantity,
  clearCart,
  reconcileCart,
  getCartSummary
} from "./modules/cart.js";

const state = {
  products: [],
  previewMode: true,
  orderingEnabled: false,
  acceptingOrders: false
};

const el = id => document.getElementById(id);

const money = cents =>
  new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD"
  }).format(cents / 100);

function canOrder() {
  return (
    !state.previewMode &&
    state.orderingEnabled &&
    state.acceptingOrders
  );
}

function renderMenu() {
  const grid = el("menuGrid");
  if (!grid) return;

  grid.replaceChildren();

  for (const product of state.products) {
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
    price.textContent = money(product.price_cents);

    const add = document.createElement("button");
    add.className = "add-button";
    add.type = "button";
    add.textContent = product.available
      ? "Add to Cart"
      : "Unavailable";

    add.disabled = !product.available;

    add.addEventListener("click", () => {
      if (addCartItem(product.id)) {
        renderCart();
        openCart();
      }
    });

    bottom.append(price, add);
    body.append(title, description, bottom);
    card.append(art, body);
    grid.append(card);
  }
}

function renderCart() {
  const container = el("cartItems");
  if (!container) return;

  container.replaceChildren();

  for (const [id, quantity] of getCartEntries()) {
    const product = state.products.find(p => p.id === id);
    if (!product) continue;

    const line = document.createElement("div");
    line.className = "cart-line";

    const info = document.createElement("span");
    info.textContent = `${product.name} × ${quantity}`;

    const controls = document.createElement("div");

    const minus = document.createElement("button");
    minus.type = "button";
    minus.textContent = "−";
    minus.setAttribute(
      "aria-label",
      `Remove one ${product.name}`
    );
    minus.addEventListener("click", () => {
      changeCartQuantity(id, -1);
      renderCart();
    });

    const amount = document.createElement("span");
    amount.textContent =
      " " + money(product.price_cents * quantity) + " ";

    const plus = document.createElement("button");
    plus.type = "button";
    plus.textContent = "+";
    plus.setAttribute(
      "aria-label",
      `Add one ${product.name}`
    );
    plus.addEventListener("click", () => {
      changeCartQuantity(id, 1);
      renderCart();
    });

    controls.append(minus, amount, plus);
    line.append(info, controls);
    container.append(line);
  }

  const summary = getCartSummary(state.products);

  if (!summary.count) {
    const empty = document.createElement("p");
    empty.textContent = "Your cart is empty.";
    container.append(empty);
  }

  if (el("cartCount")) {
    el("cartCount").textContent = summary.count;
  }

  if (el("cartTotal")) {
    el("cartTotal").textContent =
      money(summary.subtotal_cents);
  }

  const checkout = el("checkoutButton");

  if (checkout) {
    checkout.disabled = !canOrder() || !summary.count;
    checkout.textContent = canOrder()
      ? "Place Café Order"
      : "Checkout Coming Soon";
  }
}

function openCart() {
  const dialog = el("cartDialog");

  if (dialog && !dialog.open) {
    dialog.showModal();
  }
}

function closeCart() {
  const dialog = el("cartDialog");

  if (dialog?.open) {
    dialog.close();
  }
}

function updateStatus() {
  const status = el("orderingStatus");
  if (!status) return;

  status.className = "order-status";

  if (canOrder()) {
    status.classList.add("ready");
    status.textContent = "Café Ordering Open";
  } else {
    status.classList.add("pending");
    status.textContent = state.previewMode
      ? "Preview Menu • Ordering Unavailable"
      : "Café Ordering Closed";
  }
}

async function initCafe() {
  loadCart();

  el("cartButton")?.addEventListener("click", openCart);
  el("closeCart")?.addEventListener("click", closeCart);
  el("continueShopping")?.addEventListener("click", closeCart);

  if (el("year")) {
    el("year").textContent = new Date().getFullYear();
  }

  const catalog = await loadCatalog();

  state.products = catalog.products;
  state.previewMode = catalog.previewMode;
  state.orderingEnabled = catalog.orderingEnabled;
  state.acceptingOrders = catalog.acceptingOrders;

  reconcileCart(state.products);

  renderMenu();
  renderCart();
  updateStatus();
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", initCafe);
} else {
  initCafe();
}
