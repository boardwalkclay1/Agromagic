"use strict";

/*
  AGROMAGIC LIVE CAFE

  Uses:
    env.db_magic
    env.CAFE_ADMIN_TOKEN

  Tables:
    live_cafes
    live_settings
    live_categories
    live_products
    live_orders
    live_order_items
    live_order_events
    live_tickets
    live_notifications
    live_platform_fees

  Payments are not processed here.
*/

const CAFE_ID = "agromajic-live";

const STATUSES = [
  "pending",
  "accepted",
  "preparing",
  "ready",
  "completed",
  "cancelled"
];

const NEXT_STATUS = {
  pending: ["accepted", "cancelled"],
  accepted: ["preparing", "cancelled"],
  preparing: ["ready", "cancelled"],
  ready: ["completed", "cancelled"],
  completed: [],
  cancelled: []
};

function respond(data, status = 200) {
  return Response.json(data, {
    status,
    headers: { "Cache-Control": "no-store" }
  });
}

function fail(message, status = 400) {
  return respond({ success: false, message }, status);
}

function clean(value, max = 200) {
  return typeof value === "string"
    ? value.trim().slice(0, max)
    : "";
}

function uid() {
  return crypto.randomUUID();
}

function validMoney(value) {
  return Number.isSafeInteger(value) &&
    value >= 0 && value <= 100000000;
}

async function readJSON(request) {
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

  const left = new Uint8Array(a);
  const right = new Uint8Array(b);
  let diff = 0;

  for (let i = 0; i < left.length; i++) {
    diff |= left[i] ^ right[i];
  }

  return diff === 0;
}

async function getSettings(db) {
  return db.prepare(`
    SELECT *
    FROM live_settings
    WHERE cafe_id = ?
  `).bind(CAFE_ID).first();
}

async function catalog(db) {
  const cafe = await db.prepare(`
    SELECT id, name, slug, description,
           address, city, state, zip
    FROM live_cafes
    WHERE id = ? AND active = 1
  `).bind(CAFE_ID).first();

  if (!cafe) return fail("Cafe not configured", 404);

  const settings = await getSettings(db);

  const categories = await db.prepare(`
    SELECT id, name, description, sort_order
    FROM live_categories
    WHERE cafe_id = ? AND active = 1
    ORDER BY sort_order, name
  `).bind(CAFE_ID).all();

  const products = await db.prepare(`
    SELECT id, category_id, name, description,
           price_cents, image_url, available,
           ingredients_json, allergens_json
    FROM live_products
    WHERE cafe_id = ? AND active = 1
    ORDER BY sort_order, name
  `).bind(CAFE_ID).all();

  return respond({
    success: true,
    cafe,
    settings: {
      ordering_enabled: Boolean(settings?.ordering_enabled),
      accepting_orders: Boolean(settings?.accepting_orders),
      wifi_ordering_enabled:
        Boolean(settings?.wifi_ordering_enabled),
      currency: settings?.currency || "USD"
    },
    categories: categories.results,
    products: products.results.map(product => ({
      ...product,
      available: Boolean(product.available)
    }))
  });
}

async function createOrder(request, db) {
  const settings = await getSettings(db);

  if (!settings?.ordering_enabled ||
      !settings?.accepting_orders ||
      !settings?.wifi_ordering_enabled) {
    return fail("Live cafe ordering is closed", 409);
  }

  const data = await readJSON(request);

  if (!Array.isArray(data.items) ||
      data.items.length < 1 ||
      data.items.length > 30) {
    return fail("Invalid order items");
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
    FROM live_orders
    WHERE cafe_id = ? AND idempotency_key = ?
  `).bind(CAFE_ID, key).first();

  if (existing) {
    return respond({ success: true, order: existing });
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
      return fail("Order quantity limit exceeded");
    }

    const product = await db.prepare(`
      SELECT id, name, price_cents, station_id
      FROM live_products
      WHERE id = ?
        AND cafe_id = ?
        AND active = 1
        AND available = 1
    `).bind(productId, CAFE_ID).first();

    if (!product || !validMoney(product.price_cents)) {
      return fail("Product unavailable", 409);
    }

    const amount = product.price_cents * quantity;

    if (!validMoney(amount)) {
      return fail("Invalid order amount");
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

  if (!validMoney(total)) {
    return fail("Order total exceeds limit");
  }

  const orderId = uid();
  const orderNumber = orderId.slice(0, 8).toUpperCase();

  const statements = [
    db.prepare(`
      INSERT INTO live_orders (
        id, cafe_id, order_number,
        idempotency_key, customer_name,
        source, order_type,
        subtotal_cents, tax_cents, total_cents
      ) VALUES (?, ?, ?, ?, ?, 'wifi', 'pickup', ?, ?, ?)
    `).bind(
      orderId,
      CAFE_ID,
      orderNumber,
      key,
      clean(data.customer_name, 100),
      subtotal,
      tax,
      total
    )
  ];

  for (const line of lines) {
    statements.push(db.prepare(`
      INSERT INTO live_order_items (
        id, order_id, product_id, product_name,
        quantity, unit_price_cents, line_total_cents
      ) VALUES (?, ?, ?, ?, ?, ?, ?)
    `).bind(
      uid(),
      orderId,
      line.product.id,
      line.product.name,
      line.quantity,
      line.product.price_cents,
      line.amount
    ));
  }

  const stations = [
    ...new Set(lines.map(line => line.product.station_id))
  ];

  for (const station of stations) {
    statements.push(db.prepare(`
      INSERT INTO live_tickets (
        id, cafe_id, order_id, station_id
      ) VALUES (?, ?, ?, ?)
    `).bind(uid(), CAFE_ID, orderId, station));
  }

  statements.push(db.prepare(`
    INSERT INTO live_order_events (
      id, order_id, event_type, new_status
    ) VALUES (?, ?, 'created', 'pending')
  `).bind(uid(), orderId));

  statements.push(db.prepare(`
    INSERT INTO live_notifications (
      id, cafe_id, order_id,
      type, title, message
    ) VALUES (?, ?, ?, 'new_order', ?, ?)
  `).bind(
    uid(),
    CAFE_ID,
    orderId,
    "New cafe order",
    "Order #" + orderNumber + " received"
  ));

  const feeRate = settings.platform_rate_basis_points;
  const fixedFee = settings.platform_fixed_fee_cents;

  if (!Number.isInteger(feeRate) ||
      feeRate < 0 || feeRate > 10000 ||
      !validMoney(fixedFee)) {
    return fail("Invalid platform fee settings", 500);
  }

  const fee = Math.round(total * feeRate / 10000) +
    fixedFee;

  statements.push(db.prepare(`
    INSERT INTO live_platform_fees (
      id, cafe_id, order_id,
      rate_basis_points,
      fixed_fee_cents, fee_cents
    ) VALUES (?, ?, ?, ?, ?, ?)
  `).bind(
    uid(), CAFE_ID, orderId,
    feeRate, fixedFee, fee
  ));

  try {
    await db.batch(statements);
  } catch (error) {
    const duplicate = await db.prepare(`
      SELECT id, order_number, status, total_cents
      FROM live_orders
      WHERE cafe_id = ? AND idempotency_key = ?
    `).bind(CAFE_ID, key).first();

    if (duplicate) {
      return respond({ success: true, order: duplicate });
    }

    throw error;
  }

  return respond({
    success: true,
    order: {
      id: orderId,
      order_number: orderNumber,
      status: "pending",
      payment_status: "unpaid",
      subtotal_cents: subtotal,
      tax_cents: tax,
      total_cents: total
    }
  }, 201);
}

async function listOrders(db) {
  const result = await db.prepare(`
    SELECT *
    FROM live_orders
    WHERE cafe_id = ?
    ORDER BY created_at DESC
    LIMIT 100
  `).bind(CAFE_ID).all();

  return respond({
    success: true,
    orders: result.results
  });
}

async function updateOrder(request, db, orderId) {
  const data = await readJSON(request);
  const next = clean(data.status, 30);

  if (!STATUSES.includes(next)) {
    return fail("Invalid status");
  }

  const current = await db.prepare(`
    SELECT status, order_number
    FROM live_orders
    WHERE id = ? AND cafe_id = ?
  `).bind(orderId, CAFE_ID).first();

  if (!current) return fail("Order not found", 404);

  if (!NEXT_STATUS[current.status]?.includes(next)) {
    return fail("Invalid status transition", 409);
  }

  const result = await db.prepare(`
    UPDATE live_orders
    SET status = ?,
        updated_at = CURRENT_TIMESTAMP,
        completed_at = CASE
          WHEN ? = 'completed' THEN CURRENT_TIMESTAMP
          ELSE completed_at
        END
    WHERE id = ? AND cafe_id = ? AND status = ?
  `).bind(
    next, next, orderId, CAFE_ID, current.status
  ).run();

  if (result.meta.changes !== 1) {
    return fail("Order changed. Refresh first.", 409);
  }

  await db.batch([
    db.prepare(`
      INSERT INTO live_order_events (
        id, order_id, event_type,
        old_status, new_status
      ) VALUES (?, ?, 'status_changed', ?, ?)
    `).bind(uid(), orderId, current.status, next),

    db.prepare(`
      INSERT INTO live_notifications (
        id, cafe_id, order_id,
        type, title, message
      ) VALUES (?, ?, ?, 'status_update', ?, ?)
    `).bind(
      uid(), CAFE_ID, orderId,
      "Order " + next,
      "Order #" + current.order_number + " is " + next
    )
  ]);

  return respond({ success: true, status: next });
}

async function notifications(db) {
  const result = await db.prepare(`
    SELECT id, order_id, type, title,
           message, status, created_at
    FROM live_notifications
    WHERE cafe_id = ?
      AND status IN ('pending','delivered')
    ORDER BY created_at DESC
    LIMIT 100
  `).bind(CAFE_ID).all();

  return respond({
    success: true,
    notifications: result.results
  });
}

export async function handleLiveCafe(request, env) {
  const db = env.db_magic;

  if (!db) return fail("Database unavailable", 503);

  const url = new URL(request.url);
  const route = url.pathname.replace("/api/cafe/live", "");
  const method = request.method;

  try {
    if (route === "/catalog" && method === "GET") {
      return catalog(db);
    }

    if (route === "/orders" && method === "POST") {
      return createOrder(request, db);
    }

    if (!await authorized(request, env)) {
      return fail("Unauthorized", 401);
    }

    if (route === "/admin/orders" && method === "GET") {
      return listOrders(db);
    }

    if (route === "/admin/notifications" &&
        method === "GET") {
      return notifications(db);
    }

    const match = route.match(
      /^\/admin\/orders\/([^/]+)$/
    );

    if (match && method === "PATCH") {
      return updateOrder(request, db, match[1]);
    }

    return fail("Live cafe route not found", 404);

  } catch (error) {
    console.error("Live cafe error:", error);

    if (error instanceof SyntaxError ||
        error.message === "JSON required" ||
        error.message === "Invalid JSON object" ||
        error.message === "Request too large") {
      return fail("Invalid request body", 400);
    }

    return fail("Live cafe service error", 500);
  }
}
