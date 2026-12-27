"use strict";

/*
  AGROMAGIC MAIN WORKER
  Worker name: gromagic
  D1 binding: db_magic

  Routes:
  /api/health
  /api/cafe/live/*
  /api/cafe/online/*

  All other requests:
  Static assets from pages/
*/

import {
  handleLiveCafe
} from "./modules/cafe-live.js";

import {
  handleOnlineCafe
} from "./modules/cafe-online.js";

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff"
    }
  });
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const path = url.pathname;

    if (path === "/api/health") {
      if (request.method !== "GET") {
        return json({
          success: false,
          message: "Method not allowed"
        }, 405);
      }

      try {
        await env.db_magic.prepare("SELECT 1").first();

        return json({
          success: true,
          service: "Agromagic",
          database: "connected",
          modules: ["live", "online"]
        });
      } catch (error) {
        console.error("Health check failed:", error);

        return json({
          success: false,
          message: "Database unavailable"
        }, 503);
      }
    }

    if (path.startsWith("/api/cafe/live/")) {
      return handleLiveCafe(request, env, ctx);
    }

    if (path.startsWith("/api/cafe/online/")) {
      return handleOnlineCafe(request, env, ctx);
    }

    if (path.startsWith("/api/")) {
      return json({
        success: false,
        message: "API endpoint not found"
      }, 404);
    }

    return env.ASSETS.fetch(request);
  }
};
