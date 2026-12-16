/**
 * Cloudflare Worker: MOLQEN OS Production AI Proxy
 *
 * Security & Features:
 *  - Strict CORS preflight & origin allowlist (molqenbiotech.github.io, molqen.eu.org, localhost:5173/4173)
 *  - Full Firebase ID Token (RS256) signature & claims verification against Google's public JWK endpoint
 *    for Firebase project `molqen-33dc9` via Web Crypto (`crypto.subtle`)
 *  - Supports multi-turn `history`, `prompt`, `systemInstruction`, `telemetry`, or raw Gemini `contents`
 *  - Forwards securely to Gemini API using `env.GEMINI_API_KEY`
 *
 * Deploy with Wrangler:
 *   npx wrangler secret put GEMINI_API_KEY
 *   npx wrangler deploy cloudflare-worker/gemini-proxy.js --name gemini-proxy
 */

const FIREBASE_PROJECT_ID = 'molqen-33dc9';
const FIREBASE_ISSUER = `https://securetoken.google.com/${FIREBASE_PROJECT_ID}`;
const FIREBASE_JWK_URL =
  'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';

const ALLOWED_ORIGINS = new Set([
  'https://molqenbiotech.github.io',
  'https://molqen.eu.org',
  'http://localhost:5173',
  'http://localhost:4173'
]);

// In-memory JWK cache within the Cloudflare Worker isolate
let cachedJwkKeys = null;
let cachedJwkExpiresAt = 0;

function getCorsHeaders(requestOrigin) {
  const allowedOrigin = ALLOWED_ORIGINS.has(requestOrigin) ? requestOrigin : '';
  return {
    ...(allowedOrigin ? { 'Access-Control-Allow-Origin': allowedOrigin } : {}),
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, x-firebase-token',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin'
  };
}

function jsonResponse(payload, status, corsHeaders) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      ...corsHeaders,
      'Content-Type': 'application/json'
    }
  });
}

function base64UrlToUint8Array(base64Url) {
  const padded = base64Url.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((base64Url.length + 3) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function decodeJwtPart(base64Url) {
  const bytes = base64UrlToUint8Array(base64Url);
  const jsonStr = new TextDecoder().decode(bytes);
  return JSON.parse(jsonStr);
}

async function fetchFirebasePublicJwks(forceRefresh = false) {
  const now = Date.now();
  if (!forceRefresh && cachedJwkKeys && now < cachedJwkExpiresAt) {
    return cachedJwkKeys;
  }

  const res = await fetch(FIREBASE_JWK_URL, {
    cf: { cacheTtl: 3600, cacheEverything: true }
  });

  if (!res.ok) {
    throw new Error(`Unable to fetch Firebase public JWK keys (HTTP ${res.status})`);
  }

  const data = await res.json();
  if (!Array.isArray(data?.keys) || data.keys.length === 0) {
    throw new Error('Firebase public JWK response contained no signing keys');
  }

  const cacheControl = res.headers.get('Cache-Control') || '';
  const maxAgeMatch = cacheControl.match(/max-age=(\d+)/i);
  const maxAgeMs = maxAgeMatch ? Math.min(Number(maxAgeMatch[1]) * 1000, 3600 * 1000) : 1800 * 1000;

  cachedJwkKeys = data.keys;
  cachedJwkExpiresAt = now + maxAgeMs;
  return cachedJwkKeys;
}

async function verifyFirebaseIdToken(idToken) {
  const parts = String(idToken || '').split('.');
  if (parts.length !== 3) {
    throw new Error('Invalid JWT format');
  }

  const [headerB64, payloadB64, signatureB64] = parts;
  const header = decodeJwtPart(headerB64);
  const payload = decodeJwtPart(payloadB64);

  if (header?.alg !== 'RS256' || !header?.kid) {
    throw new Error('Unsupported JWT algorithm or missing key ID');
  }

  const nowSec = Math.floor(Date.now() / 1000);
  if (payload?.iss !== FIREBASE_ISSUER) {
    throw new Error('Invalid token issuer');
  }
  if (payload?.aud !== FIREBASE_PROJECT_ID) {
    throw new Error('Invalid token audience');
  }
  if (typeof payload?.sub !== 'string' || payload.sub.trim() === '') {
    throw new Error('Missing subject (uid) in token');
  }
  if (typeof payload?.exp !== 'number' || payload.exp <= nowSec - 30) {
    throw new Error('Firebase ID token expired');
  }
  if (typeof payload?.iat !== 'number' || payload.iat > nowSec + 60) {
    throw new Error('Token issued-at timestamp is invalid');
  }

  let keys = await fetchFirebasePublicJwks(false);
  let jwk = keys.find((k) => k.kid === header.kid);
  if (!jwk) {
    // Key may have rotated; refresh JWK cache once
    keys = await fetchFirebasePublicJwks(true);
    jwk = keys.find((k) => k.kid === header.kid);
  }
  if (!jwk) {
    throw new Error('Matching Firebase signing key not found');
  }

  const cryptoKey = await crypto.subtle.importKey(
    'jwk',
    jwk,
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['verify']
  );

  const signedBytes = new TextEncoder().encode(`${headerB64}.${payloadB64}`);
  const signatureBytes = base64UrlToUint8Array(signatureB64);
  const isValidSignature = await crypto.subtle.verify(
    'RSASSA-PKCS1-v1_5',
    cryptoKey,
    signatureBytes,
    signedBytes
  );

  if (!isValidSignature) {
    throw new Error('Invalid Firebase ID token signature');
  }

  return payload;
}

function buildGeminiRequestBody(body) {
  const {
    prompt,
    history = [],
    contents: rawContents,
    systemInstruction,
    telemetry,
    labName,
    role
  } = body || {};

  // Allow caller-supplied raw Gemini contents OR build from history + prompt
  let contents = [];
  if (Array.isArray(rawContents) && rawContents.length > 0) {
    contents = rawContents;
  } else {
    const formattedHistory = Array.isArray(history)
      ? history
          .filter((m) => m && m.text && m.id !== 'welcome-init')
          .slice(-10)
          .map((m) => ({
            role: m.sender === 'user' ? 'user' : 'model',
            parts: [{ text: String(m.text) }]
          }))
      : [];

    contents = [
      ...formattedHistory,
      { role: 'user', parts: [{ text: String(prompt || '') }] }
    ];
  }

  const hasTelemetry = telemetry && typeof telemetry === 'object' && Object.keys(telemetry).length > 0;
  const baseSystemText =
    typeof systemInstruction === 'string' && systemInstruction.trim()
      ? systemInstruction.trim()
      : 'You are MOLQEN AI, an in-silico biotechnology laboratory assistant.';
  const enrichedSystemText = hasTelemetry
    ? `${baseSystemText}\n\n[Lab Context: ${labName || 'MOLQEN Lab'} | Role: ${role || 'researcher'} | Telemetry: ${JSON.stringify(telemetry)}]`
    : baseSystemText;

  return {
    systemInstruction: {
      parts: [{ text: enrichedSystemText }]
    },
    contents,
    generationConfig: {
      temperature: 0.4,
      maxOutputTokens: 2048
    }
  };
}

const PREFERRED_MODEL_ORDER = ['gemini-2.5-flash', 'gemini-2.0-flash', 'gemini-2.5-pro'];
const EXCLUDED_MODEL_RE = /(tts|audio|image|imagen|veo|embedding|aqa|bisect|robotics|thinking|exp)/i;
const CORE_EXCLUDED_RE = /(tts|audio|image|imagen|veo|embedding|aqa|bisect|robotics)/i;

// Cached verified text model across requests inside the Worker isolate
let cachedModel = null;

function isExcludedModel(nameOrDisplay, strict = true) {
  const re = strict ? EXCLUDED_MODEL_RE : CORE_EXCLUDED_RE;
  return re.test(String(nameOrDisplay || ''));
}

function normalizeModelId(rawModel) {
  const cleaned = String(rawModel || '').trim().replace(/^models\//i, '');
  if (!/^gemini-[\w.-]+$/i.test(cleaned) || isExcludedModel(cleaned)) {
    return 'gemini-2.5-flash';
  }
  return cleaned;
}

async function resolveVerifiedTextModel(apiKey, requestedModel) {
  if (cachedModel) {
    return cachedModel;
  }

  try {
    const modelsUrl = `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(apiKey)}`;
    const res = await fetch(modelsUrl, {
      method: 'GET',
      signal: AbortSignal.timeout(8000)
    });

    if (res.ok) {
      const data = await res.json();
      const allModels = Array.isArray(data?.models) ? data.models : [];
      const generateCapable = allModels.filter(
        (m) =>
          typeof m?.name === 'string' &&
          Array.isArray(m?.supportedGenerationMethods) &&
          m.supportedGenerationMethods.includes('generateContent') &&
          /^models\/gemini-/i.test(m.name)
      );

      let cleanPool = generateCapable.filter(
        (m) => !isExcludedModel(m.name, true) && !isExcludedModel(m.displayName, true)
      );

      // If strict filtering excludes everything (e.g., preview-only project), fall back to core safety exclusions
      if (cleanPool.length === 0) {
        cleanPool = generateCapable.filter(
          (m) => !isExcludedModel(m.name, false) && !isExcludedModel(m.displayName, false)
        );
      }

      const ids = cleanPool.map((m) => String(m.name).replace(/^models\//i, ''));

      for (const pref of PREFERRED_MODEL_ORDER) {
        const match = ids.find((id) => id === pref) || ids.find((id) => id.startsWith(`${pref}-`));
        if (match) {
          cachedModel = match;
          return cachedModel;
        }
      }

      const firstFlash = ids.find((id) => /flash/i.test(id)) || ids[0];
      if (firstFlash) {
        cachedModel = firstFlash;
        return cachedModel;
      }
    }
  } catch {
    // Fall back to normalized requested/default model below
  }

  const fallback = normalizeModelId(requestedModel);
  return fallback;
}

async function callGeminiWithFallback(apiKey, requestedModel, geminiPayload) {
  const selectedModel = await resolveVerifiedTextModel(apiKey, requestedModel);
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(selectedModel)}:generateContent?key=${encodeURIComponent(apiKey)}`;

  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(20000),
      body: JSON.stringify(geminiPayload)
    });

    if (res.ok) {
      const data = await res.json();
      return { ok: true, data, modelUsed: selectedModel };
    }

    const details = await res.text().catch(() => '');
    if (res.status === 404 || res.status === 400) {
      cachedModel = null;
    }

    return {
      ok: false,
      status: res.status,
      details,
      modelUsed: selectedModel
    };
  } catch (err) {
    const isTimeout = err?.name === 'TimeoutError' || err?.name === 'AbortError';
    return {
      ok: false,
      status: isTimeout ? 504 : 502,
      details: err?.message || 'Upstream Gemini request failed',
      modelUsed: selectedModel
    };
  }
}

export default {
  async fetch(request, env) {
    const requestOrigin = request.headers.get('Origin') || '';
    const corsHeaders = getCorsHeaders(requestOrigin);

    // 1. Handle CORS Preflight
    if (request.method === 'OPTIONS') {
      if (requestOrigin && !ALLOWED_ORIGINS.has(requestOrigin)) {
        return new Response(null, { status: 403 });
      }
      return new Response(null, {
        status: 204,
        headers: corsHeaders
      });
    }

    // Reject unknown browser origins explicitly while still returning clean status
    if (requestOrigin && !ALLOWED_ORIGINS.has(requestOrigin)) {
      return jsonResponse({ error: 'Forbidden: Origin not allowed by CORS policy' }, 403, corsHeaders);
    }

    // Accept POST requests on any route path (`/` or `/api/*`) so subpath mismatches never 404
    if (request.method !== 'POST') {
      return jsonResponse({ error: 'Method not allowed. Use POST.' }, 405, corsHeaders);
    }

    try {
      // 2. Verify Firebase ID Token (molqen-33dc9) from Authorization Bearer or x-firebase-token header
      const authHeader = request.headers.get('Authorization') || '';
      const altToken = (request.headers.get('x-firebase-token') || '').trim();
      const idToken = authHeader.startsWith('Bearer ')
        ? authHeader.slice('Bearer '.length).trim()
        : altToken;

      if (!idToken) {
        return jsonResponse(
          { error: 'Unauthorized: Missing Firebase ID token (Authorization Bearer or x-firebase-token)' },
          401,
          corsHeaders
        );
      }

      try {
        await verifyFirebaseIdToken(idToken);
      } catch (authErr) {
        return jsonResponse(
          { error: `Unauthorized: ${authErr?.message || 'Invalid Firebase ID token'}` },
          401,
          corsHeaders
        );
      }

      // 3. Ensure GEMINI_API_KEY secret is configured
      const apiKey = env?.GEMINI_API_KEY;
      if (!apiKey) {
        return jsonResponse(
          { error: 'Server misconfiguration: GEMINI_API_KEY secret is not configured on this worker.' },
          500,
          corsHeaders
        );
      }

      // 4. Parse incoming client request body
      let body = null;
      try {
        body = await request.json();
      } catch {
        return jsonResponse({ error: 'Bad Request: Invalid JSON body' }, 400, corsHeaders);
      }

      const hasPrompt = typeof body?.prompt === 'string' && body.prompt.trim().length > 0;
      const hasRawContents = Array.isArray(body?.contents) && body.contents.length > 0;
      if (!hasPrompt && !hasRawContents) {
        return jsonResponse(
          { error: 'Bad Request: Either "prompt" string or "contents" array is required' },
          400,
          corsHeaders
        );
      }

      // 5. Forward to Google Gemini REST API with model normalization & 404 fallback chain
      const requestedModel = typeof body?.model === 'string' ? body.model : '';
      const geminiPayload = buildGeminiRequestBody(body);
      const geminiResult = await callGeminiWithFallback(apiKey, requestedModel, geminiPayload);

      if (!geminiResult.ok) {
        // Return 502 if upstream Gemini returns 404 so callers distinguish model errors from worker route 404s
        const mappedStatus = geminiResult.status === 404 ? 502 : geminiResult.status;
        return jsonResponse(
          {
            error: `Gemini upstream error (HTTP ${geminiResult.status}) on model "${geminiResult.modelUsed}"`,
            details: geminiResult.details
          },
          mappedStatus,
          corsHeaders
        );
      }

      const geminiData = geminiResult.data;
      const answer = geminiData?.candidates?.[0]?.content?.parts?.[0]?.text || '';

      return jsonResponse(
        {
          answer,
          text: answer,
          candidates: geminiData?.candidates || [],
          model: geminiResult.modelUsed,
          timestamp: new Date().toISOString()
        },
        200,
        corsHeaders
      );
    } catch (err) {
      return jsonResponse(
        { error: 'Internal Server Error', message: err?.message || 'Unexpected worker failure' },
        500,
        corsHeaders
      );
    }
  }
};
