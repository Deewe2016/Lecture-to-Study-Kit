const emailWindowByOwner = new Map();
const recentlySent = new Map();
const inFlight = new Set();
const WINDOW_MS = 60 * 60 * 1000;
const DUPLICATE_MS = 5 * 60 * 1000;
const OWNER_LIMIT = 20;

function clean(value) {
  return String(value ?? "").trim();
}

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (character) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  })[character]);
}

function json(res, status, payload) {
  res.setHeader("Cache-Control", "no-store");
  return res.status(status).json(payload);
}

async function supabaseRequest(url, anonKey, token, path, options = {}) {
  const response = await fetch(url + path, {
    ...options,
    headers: {
      apikey: anonKey,
      Authorization: "Bearer " + token,
      ...(options.body ? { "Content-Type": "application/json" } : {}),
      ...(options.headers || {}),
    },
  });
  const body = await response.text();
  let data = null;
  try { data = body ? JSON.parse(body) : null; } catch { data = null; }
  if (!response.ok) {
    const error = new Error("Supabase request failed.");
    error.status = response.status;
    error.details = data;
    throw error;
  }
  return data;
}

function reserveRateLimit(ownerId, documentId, recipientId) {
  const now = Date.now();
  const key = ownerId + ":" + documentId + ":" + recipientId;
  const lastSent = recentlySent.get(key);
  if (lastSent && now - lastSent < DUPLICATE_MS) return { duplicate: true, key };

  const prior = (emailWindowByOwner.get(ownerId) || []).filter((timestamp) => now - timestamp < WINDOW_MS);
  if (prior.length >= OWNER_LIMIT) return { limited: true, key };

  if (inFlight.has(key)) return { duplicate: true, key };
  inFlight.add(key);
  emailWindowByOwner.set(ownerId, prior.concat(now));
  return { key, timestamp: now };
}

function releaseReservation(ownerId, reservation, successful) {
  inFlight.delete(reservation.key);
  if (successful) {
    recentlySent.set(reservation.key, Date.now());
    return;
  }
  const timestamps = (emailWindowByOwner.get(ownerId) || []).filter((timestamp) => timestamp !== reservation.timestamp);
  emailWindowByOwner.set(ownerId, timestamps);
}

export default async function handler(req, res) {
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return json(res, 405, { error: "Method not allowed." });
  }

  const apiKey = process.env.RESEND_API_KEY;
  const fromEmail = process.env.RESEND_FROM_EMAIL;
  const supabaseUrl = clean(process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL).replace(/\/$/, "");
  const anonKey = clean(process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY);
  if (!apiKey || !fromEmail || !supabaseUrl || !anonKey) {
    console.error("[Flexus] Share email configuration is incomplete.", {
      hasResendApiKey: Boolean(apiKey),
      hasResendFromEmail: Boolean(fromEmail),
      hasSupabaseUrl: Boolean(supabaseUrl),
      hasSupabaseAnonKey: Boolean(anonKey),
    });
    return json(res, 200, { sent: false });
  }

  const authorization = clean(req.headers.authorization);
  const tokenMatch = authorization.match(/^Bearer\s+(.+)$/i);
  const token = tokenMatch ? tokenMatch[1].trim() : "";
  const documentId = clean(req.body?.documentId);
  const recipientId = clean(req.body?.recipientUserId);
  const role = clean(req.body?.role).toLowerCase();
  const event = clean(req.body?.event);
  const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

  if (!token || !uuidPattern.test(documentId) || !uuidPattern.test(recipientId)
      || !["viewer", "commenter", "editor"].includes(role)
      || !["shared", "role_changed"].includes(event)) {
    return json(res, 400, { error: "Invalid share email request." });
  }

  let reservation = null;
  let ownerId = "";
  try {
    const authResponse = await fetch(supabaseUrl + "/auth/v1/user", {
      headers: { apikey: anonKey, Authorization: "Bearer " + token },
    });
    if (!authResponse.ok) return json(res, 401, { error: "Authentication required." });
    const caller = await authResponse.json();
    ownerId = clean(caller?.id);
    if (!ownerId) return json(res, 401, { error: "Authentication required." });

    const documents = await supabaseRequest(
      supabaseUrl, anonKey, token,
      "/rest/v1/documents?id=eq." + encodeURIComponent(documentId) + "&select=id,title,owner_id&limit=1"
    );
    const document = Array.isArray(documents) ? documents[0] : null;
    if (!document || document.owner_id !== ownerId) return json(res, 403, { error: "Not authorized to email this share." });

    const shares = await supabaseRequest(
      supabaseUrl, anonKey, token,
      "/rest/v1/document_shares?document_id=eq." + encodeURIComponent(documentId)
        + "&shared_with_user_id=eq." + encodeURIComponent(recipientId)
        + "&select=document_id,shared_with_user_id,role&limit=1"
    );
    const share = Array.isArray(shares) ? shares[0] : null;
    if (!share || share.role !== role) return json(res, 403, { error: "The requested share could not be verified." });

    const details = await supabaseRequest(
      supabaseUrl, anonKey, token,
      "/rest/v1/rpc/get_document_share_details",
      { method: "POST", body: JSON.stringify({ p_document_id: documentId }) }
    );
    const people = Array.isArray(details) ? details : [];
    const recipient = people.find((person) => person.user_id === recipientId);
    const owner = people.find((person) => person.user_id === ownerId);
    const recipientEmail = clean(recipient?.email);
    const ownerName = clean(owner?.display_name) || "Someone";
    const documentName = clean(document.title) || "Untitled Document";
    if (!recipientEmail) {
      console.error("[Flexus] Share email skipped because the database did not return a recipient email.", {
        documentId, recipientId,
      });
      return json(res, 200, { sent: false });
    }

    reservation = reserveRateLimit(ownerId, documentId, recipientId);
    if (reservation.duplicate) return json(res, 200, { sent: true, skipped: "duplicate" });
    if (reservation.limited) {
      console.error("[Flexus] Share email rate limit reached.", { ownerId });
      return json(res, 200, { sent: false });
    }

    const safeOwner = escapeHtml(ownerName);
    const safeDocument = escapeHtml(documentName);
    const safeRole = role.charAt(0).toUpperCase() + role.slice(1);
    const subject = event === "role_changed"
      ? "Your access to \"" + documentName + "\" changed to " + safeRole
      : ownerName + " shared \"" + documentName + "\" with you on Flexus";
    const documentUrl = "https://flexus-workspace.vercel.app/document/" + encodeURIComponent(documentId);
    const html = [
      '<div style="font-family:Arial,sans-serif;color:#242424;line-height:1.5;max-width:560px;margin:0 auto;padding:24px">',
      '<h2 style="font-size:20px;margin:0 0 16px">Flexus document sharing</h2>',
      '<p style="margin:0 0 12px">' + (event === "role_changed" ? safeOwner + ' changed your access to <strong>' + safeDocument + '</strong>.' : safeOwner + ' shared <strong>' + safeDocument + '</strong> with you.') + '</p>',
      '<p style="margin:0 0 24px">Your role: <strong>' + safeRole + '</strong></p>',
      '<a href="' + documentUrl + '" style="display:inline-block;background:#4a90e2;color:#ffffff;text-decoration:none;padding:11px 18px;border-radius:6px;font-weight:600">Open document</a>',
      '<p style="font-size:12px;color:#666;margin:24px 0 0">This email was sent by Flexus.</p>',
      '</div>',
    ].join("");
    const textBody = event === "role_changed"
      ? ownerName + " changed your access to \"" + documentName + "\" to " + safeRole + ".\n\nOpen document: " + documentUrl
      : ownerName + " shared \"" + documentName + "\" with you on Flexus.\n\nYour role: " + safeRole + "\n\nOpen document: " + documentUrl;

    let resendResponse;
    try {
      resendResponse = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          Authorization: "Bearer " + apiKey,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          from: fromEmail,
          to: [recipientEmail],
          subject,
          html,
          text: textBody,
        }),
      });
    } catch (error) {
      console.error("[Flexus] Share email network request failed.", {
        documentId, recipientId, message: error instanceof Error ? error.message : String(error),
      });
      releaseReservation(ownerId, reservation, false);
      return json(res, 200, { sent: false });
    }

    if (!resendResponse.ok) {
      const errorBody = await resendResponse.text().catch(() => "");
      console.error("[Flexus] Resend rejected a share email.", {
        status: resendResponse.status,
        response: errorBody.slice(0, 2000),
        documentId,
        recipientId,
      });
      releaseReservation(ownerId, reservation, false);
      return json(res, 200, { sent: false });
    }

    releaseReservation(ownerId, reservation, true);
    return json(res, 200, { sent: true });
  } catch (error) {
    if (reservation && ownerId) releaseReservation(ownerId, reservation, false);
    console.error("[Flexus] Share email route failed.", {
      message: error instanceof Error ? error.message : String(error),
      status: error?.status || null,
      details: error?.details || null,
    });
    return json(res, 200, { sent: false });
  }
}
