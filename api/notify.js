/**
 * SpendWise Background Push Notification Sender (/api/notify)
 * Zero-dependency FCM HTTP v1 sender using FIREBASE_SERVICE_ACCOUNT_JSON.
 * Works on Vercel Serverless Functions and Render Node Web Service (server.js).
 */
import crypto from 'node:crypto';

const FIREBASE_WEB_API_KEY = process.env.FIREBASE_API_KEY || "AIzaSyD7Hn3802C2S2TWchEJkUcJvCh_QxRWobs";
const FIREBASE_DB_URL = process.env.FIREBASE_DB_URL || "https://myexpenses-6e185-default-rtdb.asia-southeast1.firebasedatabase.app";
const FIREBASE_PROJECT_ID = process.env.FIREBASE_PROJECT_ID || "myexpenses-6e185";

function base64url(input) {
    return Buffer.from(input).toString('base64').replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
}

async function verifyFirebaseUser(idToken) {
    if (!idToken) return null;
    const res = await fetch(
        `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(FIREBASE_WEB_API_KEY)}`,
        {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ idToken })
        }
    );
    if (!res.ok) return null;
    const data = await res.json().catch(() => null);
    return data?.users?.[0] || null;
}

async function getGoogleAccessToken(serviceAccount) {
    const now = Math.floor(Date.now() / 1000);
    const header = base64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
    const payload = base64url(JSON.stringify({
        iss: serviceAccount.client_email,
        scope: 'https://www.googleapis.com/auth/firebase.messaging https://www.googleapis.com/auth/userinfo.email https://www.googleapis.com/auth/firebase.database',
        aud: 'https://oauth2.googleapis.com/token',
        iat: now,
        exp: now + 3600
    }));
    const unsigned = `${header}.${payload}`;
    const signer = crypto.createSign('RSA-SHA256');
    signer.update(unsigned);
    const privateKey = String(serviceAccount.private_key || '').replace(/\\n/g, '\n');
    const signature = signer.sign(privateKey, 'base64')
        .replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');

    const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: `grant_type=urn:ietf:params:oauth:grant-type:jwt-bearer&assertion=${unsigned}.${signature}`
    });
    if (!tokenRes.ok) {
        const err = await tokenRes.text().catch(() => '');
        throw new Error(`OAuth token error: ${tokenRes.status} ${err}`);
    }
    const tokenData = await tokenRes.json();
    return tokenData.access_token;
}

export default async function handler(req, res) {
    if (req.method === 'OPTIONS') return res.status(200).end();
    if (req.method !== 'POST') return res.status(405).json({ error: { message: 'Method not allowed' } });

    const saRaw = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
    if (!saRaw) {
        return res.status(503).json({ error: { message: 'FIREBASE_SERVICE_ACCOUNT_JSON not configured.' } });
    }

    const authHeader = req.headers.authorization || '';
    const idToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    const fbUser = await verifyFirebaseUser(idToken);
    if (!fbUser || !fbUser.localId) {
        return res.status(401).json({ error: { message: 'Sign in required.' } });
    }

    const { targetUids, title, body, url, tag } = req.body || {};
    const uids = Array.isArray(targetUids)
        ? targetUids.filter(u => u && u !== fbUser.localId).slice(0, 10)
        : [];
    if (uids.length === 0 || !title || !body) {
        return res.status(400).json({ error: { message: 'Missing targetUids, title, or body.' } });
    }

    try {
        const sa = JSON.parse(saRaw);
        const projectId = sa.project_id || FIREBASE_PROJECT_ID;
        const accessToken = await getGoogleAccessToken(sa);

        let sentCount = 0;
        for (const targetUid of uids) {
            const tokRes = await fetch(
                `${FIREBASE_DB_URL}/users/${encodeURIComponent(targetUid)}/fcmTokens.json?access_token=${encodeURIComponent(accessToken)}`
            );
            if (!tokRes.ok) continue;
            const tokMap = await tokRes.json().catch(() => null);
            if (!tokMap || typeof tokMap !== 'object') continue;
            const entries = Object.entries(tokMap).filter(([, t]) => Boolean(t?.token || (typeof t === 'string' && t)));
            const seenTokens = new Set();
            for (const [tokKey, tokVal] of entries) {
                const fcmToken = tokVal?.token || tokVal;
                if (!fcmToken || seenTokens.has(fcmToken)) continue;
                seenTokens.add(fcmToken);

                const msgRes = await fetch(
                    `https://fcm.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/messages:send`,
                    {
                        method: 'POST',
                        headers: {
                            'Authorization': `Bearer ${accessToken}`,
                            'Content-Type': 'application/json'
                        },
                        body: JSON.stringify({
                            message: {
                                token: fcmToken,
                                data: {
                                    title: String(title).slice(0, 120),
                                    body: String(body).slice(0, 300),
                                    url: String(url || '/'),
                                    tag: String(tag || 'spendwise-push')
                                },
                                webpush: {
                                    headers: { Urgency: 'high' },
                                    fcm_options: { link: url || '/' }
                                }
                            }
                        })
                    }
                );
                if (msgRes.ok) {
                    sentCount++;
                } else if (msgRes.status === 404 || msgRes.status === 400) {
                    const errTxt = await msgRes.text().catch(() => '');
                    if (/UNREGISTERED|NOT_FOUND|INVALID_ARGUMENT/i.test(errTxt)) {
                        fetch(
                            `${FIREBASE_DB_URL}/users/${encodeURIComponent(targetUid)}/fcmTokens/${encodeURIComponent(tokKey)}.json?access_token=${encodeURIComponent(accessToken)}`,
                            { method: 'DELETE' }
                        ).catch(() => {});
                    }
                }
            }
        }

        return res.status(200).json({ sent: sentCount });
    } catch (err) {
        console.error('FCM notify error:', err);
        return res.status(500).json({ error: { message: err.message } });
    }
}
