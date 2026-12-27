"use strict";

/*
  AGROMAJIC CAFE
  Cart Module

  Handles:
  - Cart persistence
  - Quantity limits
  - Product reconciliation
  - Cart totals
*/

const STORAGE_KEY = "agromajic-live-cafe-cart-v1";
const MAX_QUANTITY = 99;

const cart = new Map();

export function loadCart() {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (!saved) return;

    const entries = JSON.parse(saved);
    if (!Array.isArray(entries)) return;

    cart.clear();

    for (const entry of entries) {
      if (!Array.isArray(entry) || entry.length !== 2) {
        continue;
      }

      const [id, quantity] = entry;

      if (
        typeof id === "string" &&
        Number.isInteger(quantity) &&
        quantity > 0 &&
        quantity <= MAX_QUANTITY
      ) {
        cart.set(id, quantity);
      }
    }

  } catch (error) {
    console.warn("Cart storage unavailable:", error);
  }
}

export function saveCart() {
  try {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify(Array.from(cart.entries()))
    );
  } catch (error) {
    console.warn("Could not save cart:", error);
  }
}

export function getCartEntries() {
  return Array.from(cart.entries());
}

export function addCartItem(id) {
  const current = cart.get(id) || 0;

  if (current >= MAX_QUANTITY) return false;

  cart.set(id, current + 1);
  saveCart();
  return true;
}

export function changeCartQuantity(id, difference) {
  const current = cart.get(id) || 0;
  const next = current + difference;

  if (next <= 0) {
    cart.delete(id);
  } else if (next <= MAX_QUANTITY) {
    cart.set(id, next);
  }

  saveCart();
}

export function clearCart() {
  cart.clear();
  saveCart();
}

export function reconcileCart(products) {
  const validIds = new Set(
    products.filter(p => p.available).map(p => p.id)
  );

  for (const [id] of cart.entries()) {
    if (!validIds.has(id)) {
      cart.delete(id);
    }
  }

  saveCart();
}

export function getCartSummary(products) {
  let count = 0;
  let subtotal_cents = 0;

  for (const [id, quantity] of cart.entries()) {
    const product = products.find(p => p.id === id);

    if (!product || !product.available) continue;

    count += quantity;
    subtotal_cents += product.price_cents * quantity;
  }

  return {
    count,
    subtotal_cents
  };
}
