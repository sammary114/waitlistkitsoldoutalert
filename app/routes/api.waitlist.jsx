import db from "../db.server";
import { authenticate } from "../shopify.server";

function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
    },
  });
}

function isValidEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

function normalizePhone(phone) {
  return String(phone || "").replace(/[^\d+]/g, "").trim();
}

export const loader = async ({ request }) => {
  await authenticate.public.appProxy(request);
  return jsonResponse({ ok: true, service: "waitlistkit" });
};

export const action = async ({ request }) => {
  if (request.method !== "POST") {
    return jsonResponse({ ok: false, error: "Method not allowed" }, 405);
  }

  const { session } = await authenticate.public.appProxy(request);
  const url = new URL(request.url);
  const shop = session?.shop || url.searchParams.get("shop") || "";

  if (!shop) {
    return jsonResponse({ ok: false, error: "Missing shop context" }, 400);
  }

  let body = {};
  const contentType = request.headers.get("content-type") || "";
  try {
    if (contentType.includes("application/json")) {
      body = await request.json();
    } else {
      const formData = await request.formData();
      body = Object.fromEntries(formData.entries());
    }
  } catch {
    return jsonResponse({ ok: false, error: "Invalid request payload" }, 400);
  }

  const productId = String(body.productId || "").trim();
  const productTitle = String(body.productTitle || "Product").trim().slice(0, 255);
  const variantId = String(body.variantId || "").trim();
  const variantTitle = String(body.variantTitle || "Default Title").trim().slice(0, 255);
  const sku = body.sku ? String(body.sku).trim().slice(0, 128) : null;
  const rawEmail = body.email ? String(body.email).trim().toLowerCase().slice(0, 255) : "";
  const rawPhone = body.phone ? normalizePhone(body.phone).slice(0, 40) : "";

  if (!productId || !variantId) {
    return jsonResponse(
      { ok: false, error: "Missing product or variant information." },
      400
    );
  }

  if (!rawEmail && !rawPhone) {
    return jsonResponse(
      { ok: false, error: "Please enter an email address or phone number." },
      400
    );
  }

  if (rawEmail && !isValidEmail(rawEmail)) {
    return jsonResponse(
      { ok: false, error: "Please enter a valid email address." },
      400
    );
  }

  if (rawPhone && rawPhone.replace(/\D/g, "").length < 7) {
    return jsonResponse(
      { ok: false, error: "Please enter a valid phone number." },
      400
    );
  }

  const duplicateFilters = [];
  if (rawEmail) duplicateFilters.push({ email: rawEmail });
  if (rawPhone) duplicateFilters.push({ phone: rawPhone });

  try {
    const existing = await db.waitlistEntry.findFirst({
      where: {
        shop,
        variantId,
        status: "WAITING",
        OR: duplicateFilters,
      },
    });

    if (existing) {
      return jsonResponse({
        ok: true,
        duplicate: true,
        message: "You're already on the waitlist for this variant!",
      });
    }

    const entry = await db.waitlistEntry.create({
      data: {
        shop,
        productId,
        productTitle,
        variantId,
        variantTitle,
        sku,
        email: rawEmail || null,
        phone: rawPhone || null,
        status: "WAITING",
      },
    });

    return jsonResponse({
      ok: true,
      id: entry.id,
      message: "Got it! We'll notify you as soon as it's back in stock.",
    });
  } catch (error) {
    console.error("Waitlist registration failed:", error);
    return jsonResponse(
      { ok: false, error: "Could not save your request. Please try again." },
      500
    );
  }
};
