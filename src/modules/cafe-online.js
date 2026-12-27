"use strict";

/*
  AGROMAGIC ONLINE SHOP

  Uses:
    env.db_magic
    env.CAFE_ADMIN_TOKEN

  Tables:
    online_stores
    online_settings
    online_categories
    online_products
    online_orders
    online_order_items
    online_inventory_movements
    online_notifications
    online_platform_fees
*/

const STORE_ID = "agromajic-online";

function reply(data, status = 200) {
  return Response.json(data, {
    status,
    headers: { "Cache-Control": "no-store" }
  });
}

function fail(message, status = 400) {
  return reply({ success: false, message }, status);
}

function clean(value, max = 200) {
  return typeof value === "string"
    ? value.trim().slice(0, max)
    : "";
}

function uid() {
  return crypto.randomUUID();
}

async function body(request) {
  if (!(request.headers.get("content-type") || "")
      .includes("application/json")) {
    throw new Error("JSON required");
  }

  const raw = await request.text();

  if (raw.length > 32000) {
    throw new Error("Request too large");
  }

  const data = JSON.parse(raw);

  if (!data || typeof data !== "object" ||
      Array.isArray(data)) {
    throw new Error("Invalid JSON object");
  }

  return data;
}

async function authorized(request, env) {
  const header = request.headers.get("Authorization") || "";
  const token = header.startsWith("Bearer ")
    ? header.slice(7)
    : "";

  if (!token || !env.CAFE_ADMIN_TOKEN) return false;

  const encoder = new TextEncoder();

  const [a, b] = await Promise.all([
    crypto.subtle.digest("SHA-256", encoder.encode(token)),
    crypto.subtle.digest(
      "SHA-256",
      encoder.encode(env.CAFE_ADMIN_TOKEN)
    )
  ]);

  const aa = new Uint8Array(a);
  const bb = new Uint8Array(b);
  let diff = 0;

  for (let i = 0; i < aa.length; i++) {
    diff |= aa[i] ^ bb[i];
  }

  return diff === 0;
}

async function catalog(db) {
  const store = await db.prepare(`
    SELECT id, name, slug, description, logo_url
    FROM online_stores
    WHERE id = ? AND active = 1
  `).bind(STORE_ID).first();

  if (!store) return fail("Shop not configured", 404);

  const settings = await db.prepare(`
    SELECT ordering_enabled, shipping_enabled,
           pickup_enabled, currency
    FROM online_settings
    WHERE store_id = ?
  `).bind(STORE_ID).first();

  const categories = await db.prepare(`
    SELECT id, name, description, sort_order
    FROM online_categories
    WHERE store_id = ? AND active = 1
    ORDER BY sort_order, name
  `).bind(STORE_ID).all();

  const products = await db.prepare(`
    SELECT id, category_id, name, description,
           sku, price_cents, stock,
           weight_grams, shippable,
           pickup_available, image_url
    FROM online_products
    WHERE store_id = ? AND active = 1
    ORDER BY name
  `).bind(STORE_ID).all();

  return reply({
    success: true,
    store,
    settings: {
      ordering_enabled: Boolean(settings?.ordering_enabled),
      shipping_enabled: Boolean(settings?.shipping_enabled),
      pickup_enabled: Boolean(settings?.pickup_enabled),
      currency: settings?.currency || "USD"
    },
    categories: categories.results,
    products: products.results.map(product => ({
      ...product,
      available: product.stock > 0,
      shippable: Boolean(product.shippable),
      pickup_available: Boolean(product.pickup_available)
    }))
  });
}

async function createOrder(request, db) {
  const settings = await db.prepare(`
    SELECT *
    FROM online_settings
    WHERE store_id = ?
  `).bind(STORE_ID).first();

  if (!settings?.ordering_enabled) {
    return fail("Online ordering is closed", 409);
  }

  const data = await body(request);

  if (!Array.isArray(data.items) ||
      data.items.length < 1 ||
      data.items.length > 30) {
    return fail("Invalid items");
  }

  const key = clean(
    request.headers.get("Idempotency-Key") ||
    data.idempotency_key,
    100
  );

  if (key.length < 8) {
    return fail("Idempotency key required");
  }

  const existing = await db.prepare(`
    SELECT id, order_number, status, total_cents
    FROM online_orders
    WHERE store_id = ? AND idempotency_key = ?
  `).bind(STORE_ID, key).first();

  if (existing) {
    return reply({ success: true, order: existing });
  }

  const fulfillment = clean(data.fulfillment_type, 20);

  if (fulfillment !== "pickup" &&
      fulfillment !== "shipping") {
    return fail("Invalid fulfillment type");
  }

  if (fulfillment === "pickup" &&
      !settings.pickup_enabled) {
    return fail("Pickup unavailable", 409);
  }

  if (fulfillment === "shipping" &&
      !settings.shipping_enabled) {
    return fail("Shipping unavailable", 409);
  }

  // Shipping rates and address validation are not
  // integrated yet. Do not accept shipping orders.
  if (fulfillment === "shipping") {
    return fail(
      "Shipping checkout is not configured yet",
      503
    );
  }

  const name = clean(data.customer_name, 100);

  if (!name) {
    return fail("Customer name required");
  }

  const lines = [];
  const seen = new Set();
  let subtotal = 0;
  let totalQuantity = 0;

  for (const item of data.items) {
    const productId = clean(item.product_id, 100);
    const quantity = item.quantity;

    if (!productId ||
        !Number.isInteger(quantity) ||
        quantity < 1 ||
        quantity > 99 ||
        seen.has(productId)) {
      return fail("Invalid or duplicate product");
    }

    seen.add(productId);
    totalQuantity += quantity;

    if (totalQuantity > 99) {
      return fail("Order too large");
    }

    const product = await db.prepare(`
      SELECT id, name, sku, price_cents,
             stock, pickup_available
      FROM online_products
      WHERE id = ? AND store_id = ? AND active = 1
    `).bind(productId, STORE_ID).first();

    if (!product ||
        !product.pickup_available ||
        product.stock < quantity) {
      return fail("Product unavailable", 409);
    }

    if (!Number.isSafeInteger(product.price_cents) ||
        product.price_cents < 0) {
      return fail("Invalid product price", 500);
    }

    const amount = product.price_cents * quantity;

    if (!Number.isSafeInteger(amount)) {
      return fail("Invalid amount");
    }

    subtotal += amount;

    lines.push({ product, quantity, amount });
  }

  const taxRate = settings.tax_rate_basis_points;

  if (!Number.isInteger(taxRate) ||
      taxRate < 0 || taxRate > 10000) {
    return fail("Invalid tax configuration", 500);
  }

  const tax = Math.round(subtotal * taxRate / 10000);
  const total = subtotal + tax;

  if (!Number.isSafeInteger(total) ||
      total > 100000000) {
    return fail("Order total exceeds limit");
  }

  const orderId = uid();
  const orderNumber = orderId.slice(0, 8).toUpperCase();

  const statements = [
    db.prepare(`
      INSERT INTO online_orders (
        id, store_id, order_number,
        idempotency_key, customer_name,
        customer_email, fulfillment_type,
        subtotal_cents, tax_cents, total_cents
      ) VALUES (?, ?, ?, ?, ?, ?, 'pickup', ?, ?, ?)
    `).bind(
      orderId,
      STORE_ID,
      orderNumber,
      key,
      name,
      clean(data.customer_email, 200),
      subtotal,
      tax,
      total
    )
  ];

  for (const line of lines) {
    // Conditional stock update. The following check
    // forces the D1 batch to roll back if insufficient.
    statements.push(db.prepare(`
      UPDATE online_products
      SET stock = stock - ?,
          updated_at = CURRENT_TIMESTAMP
      WHERE id = ? AND store_id = ?
        AND active = 1
        AND stock >= ?
    `).bind(
      line.quantity,
      line.product.id,
      STORE_ID,
      line.quantity
    ));

    statements.push(db.prepare(`
      INSERT INTO online_order_items (
        id, order_id, product_id,
        product_name, sku, quantity,
        unit_price_cents, line_total_cents
      )
      SELECT ?, ?, id, name, sku, ?, price_cents, ?
      FROM online_products
      WHERE id = ? AND store_id = ?
        AND stock >= 0
    `).bind(
      uid(),
      orderId,
      line.quantity,
      line.amount,
      line.product.id,
      STORE_ID
    ));

    statements.push(db.prepare(`
      INSERT INTO online_inventory_movements (
        id, product_id, quantity_change,
        reason, order_id
      ) VALUES (?, ?, ?, 'order_reserved', ?)
    `).bind(
      uid(),
      line.product.id,
      -line.quantity,
      orderId
    ));
  }

  statements.push(db.prepare(`
    INSERT INTO online_notifications (
      id, store_id, order_id,
      type, title, message
    ) VALUES (?, ?, ?, 'new_order', ?, ?)
  `).bind(
    uid(),
    STORE_ID,
    orderId,
    "New online pickup order",
    "Order #" + orderNumber
  ));

  const rate = settings.platform_rate_basis_points;
  const fixed = settings.platform_fixed_fee_cents;

  if (!Number.isInteger(rate) ||
      rate < 0 || rate > 10000 ||
      !Number.isSafeInteger(fixed) ||
      fixed < 0) {
    return fail("Invalid platform fee configuration", 500);
  }

  const fee = Math.round(total * rate / 10000) + fixed;

  statements.push(db.prepare(`
    INSERT INTO online_platform_fees (
      id, store_id, order_id,
      rate_basis_points, fixed_fee_cents, fee_cents
    ) VALUES (?, ?, ?, ?, ?, ?)
  `).bind(
    uid(), STORE_ID, orderId, rate, fixed, fee
  ));

  try {
    await db.batch(statements);
  } catch (error) {
    const duplicate = await db.prepare(`
      SELECT id, order_number, status, total_cents
      FROM online_orders
      WHERE store_id = ? AND idempotency_key = ?
    `).bind(STORE_ID, key).first();

    if (duplicate) {
      return reply({ success: true, order: duplicate });
    }

    throw error;
  }

  return reply({
    success: true,
    order: {
      id: orderId,
      order_number: orderNumber,
      status: "pending",
      payment_status: "unpaid",
      total_cents: total
    }
  }, 201);
}

async function listOrders(db) {
  const result = await db.prepare(`
    SELECT *
    FROM online_orders
    WHERE store_id = ?
    ORDER BY created_at DESC
    LIMIT 100
  `).bind(STORE_ID).all();

  return reply({
    success: true,
    orders: result.results
  });
}

export async function handleOnlineCafe(request, env) {
  const db = env.db_magic;

  if (!db) return fail("Database unavailable", 503);

  const path = new URL(request.url).pathname;
  const route = path.replace("/api/cafe/online", "");

  try {
    if (route === "/catalog" &&
        request.method === "GET") {
      return catalog(db);
    }

    if (route === "/orders" &&
        request.method === "POST") {
      return createOrder(request, db);
    }

    if (!await authorized(request, env)) {
      return fail("Unauthorized", 401);
    }

    if (route === "/admin/orders" &&
        request.method === "GET") {
      return listOrders(db);
    }

    return fail("Online route not found", 404);

  } catch (error) {
    console.error("Online cafe error:", error);

    if (error instanceof SyntaxError ||
        error.message === "JSON required" ||
        error.message === "Invalid JSON object" ||
        error.message === "Request too large") {
      return fail("Invalid request body", 400);
    }

    return fail("Online shop service error", 500);
  }
}
