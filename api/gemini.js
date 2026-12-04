/**
 * SpendWise Serverless AI Proxy (/api/gemini)
 * Keeps GEMINI_API_KEY 100% hidden in server Environment Variables.
 * Verifies Firebase Auth ID Token so only signed-in users (and optionally Pro users) can call it.
 */

const FIREBASE_WEB_API_KEY = process.env.FIREBASE_API_KEY || "AIzaSyD7Hn3802C2S2TWchEJkUcJvCh_QxRWobs";
const FIREBASE_DB_URL = process.env.FIREBASE_DB_URL || "https://myexpenses-6e185-default-rtdb.asia-southeast1.firebasedatabase.app";

const GEMINI_MODELS = [
    "gemini-3.5-flash-lite",
    "gemini-flash-lite-latest",
    "gemini-3.1-flash-lite",
    "gemini-3-flash-preview"
];

async function verifyFirebaseUser(idToken) {
    if (!idToken) return null;
    const res = await fetch(
        `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(FIREBASE_WEB_API_KEY)}`,
        {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ idToken })
        }
    );
    if (!res.ok) return null;
    const data = await res.json().catch(() => null);
    return data?.users?.[0] || null;
}

async function checkIsProUser(uid, idToken) {
    // Simple future Pro-tier switch: set REQUIRE_PRO=true in Environment Variables when launching paid plans
    if (process.env.REQUIRE_PRO !== "true") return true;
    try {
        const res = await fetch(`${FIREBASE_DB_URL}/users/${encodeURIComponent(uid)}/profile/plan.json?auth=${encodeURIComponent(idToken)}`);
        if (!res.ok) return false;
        const plan = await res.json();
        return plan === "pro" || plan === "paid";
    } catch {
        return false;
    }
}

export default async function handler(req, res) {
    if (req.method !== "POST") {
        return res.status(405).json({ error: { message: "Method not allowed" } });
    }

    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) {
        return res.status(503).json({ error: { message: "Server AI key not configured." } });
    }

    // 1. Require signed-in Firebase user
    const authHeader = req.headers.authorization || "";
    const idToken = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
    const fbUser = await verifyFirebaseUser(idToken);
    if (!fbUser || !fbUser.localId) {
        return res.status(401).json({ error: { message: "Please sign in to use Live AI." } });
    }

    // 2. Optional Pro-plan gate (controlled by REQUIRE_PRO=true env var)
    const allowed = await checkIsProUser(fbUser.localId, idToken);
    if (!allowed) {
        return res.status(403).json({ error: { message: "Pro plan required for Live AI." } });
    }

    const { prompt, parts } = req.body || {};
    const requestParts = Array.isArray(parts) && parts.length > 0
        ? parts
        : [{ text: String(prompt || "") }];

    const payload = {
        contents: [{ role: "user", parts: requestParts }],
        generationConfig: { temperature: 0.3, maxOutputTokens: 2048 }
    };

    // 3. Call Gemini securely from the server
    let lastErr = "No Gemini model responded.";
    for (const model of GEMINI_MODELS) {
        try {
            const gRes = await fetch(
                `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`,
                {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify(payload)
                }
            );
            if (!gRes.ok) {
                const errData = await gRes.json().catch(() => ({}));
                lastErr = errData?.error?.message || `API error ${gRes.status}`;
                continue;
            }
            const gData = await gRes.json();
            const text = (gData?.candidates?.[0]?.content?.parts || []).map(p => p.text || "").join("").trim();
            if (text) {
                return res.status(200).json({ text, model });
            }
        } catch (err) {
            lastErr = err.message;
        }
    }

    return res.status(502).json({ error: { message: lastErr } });
}
