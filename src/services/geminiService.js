/**
 * MOLQEN OS — Hybrid AI Engine
 * Priority Routing Chain:
 *   1. User's Connected Google OAuth Token (`molqen_google_ai_token`)
 *   2. User's Custom Local Gemini API Key (`molqen_user_gemini_key`)
 *   3. Central MOLQEN Proxy (`VITE_GEMINI_PROXY_URL` / `VITE_AI_PROXY_URL`)
 *   4. Offline In-Silico Fallback (handled cleanly by caller when isLive === false)
 */

import { initializeApp, getApps } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  reauthenticateWithPopup
} from 'firebase/auth';
import { auth } from '../firebase';

const GOOGLE_AI_TOKEN_KEY = 'molqen_google_ai_token';
const USER_KEY_PREFIX = 'molqen_user_gemini_key';
const USER_PROXY_PREFIX = 'molqen_user_proxy_url';
const OAUTH_TTL_MS = 50 * 60 * 1000; // 50 minutes

function safeRead(storage, key) {
  try {
    return storage.getItem(key) || '';
  } catch {
    return '';
  }
}

function safeWrite(storage, key, val) {
  try {
    if (val) storage.setItem(key, val);
    else storage.removeItem(key);
  } catch {
    // ignore storage errors
  }
}

function readGoogleTokenPayload(uid) {
  const keys = uid ? [`${GOOGLE_AI_TOKEN_KEY}_${uid}`, GOOGLE_AI_TOKEN_KEY] : [GOOGLE_AI_TOKEN_KEY];
  for (const k of keys) {
    const raw =
      (typeof sessionStorage !== 'undefined' && safeRead(sessionStorage, k)) ||
      (typeof localStorage !== 'undefined' && safeRead(localStorage, k));
    if (!raw) continue;
    try {
      const parsed = JSON.parse(raw);
      if (parsed?.accessToken && (!parsed.expiresAt || Date.now() < parsed.expiresAt)) {
        return parsed;
      }
      // Expired: purge cleanly
      if (typeof sessionStorage !== 'undefined') safeWrite(sessionStorage, k, '');
      if (typeof localStorage !== 'undefined') safeWrite(localStorage, k, '');
    } catch {
      // ignore malformed JSON
    }
  }
  return null;
}

export function clearUserGoogleAiToken(uid) {
  const keys = uid ? [`${GOOGLE_AI_TOKEN_KEY}_${uid}`, GOOGLE_AI_TOKEN_KEY] : [GOOGLE_AI_TOKEN_KEY];
  keys.forEach((k) => {
    if (typeof sessionStorage !== 'undefined') safeWrite(sessionStorage, k, '');
    if (typeof localStorage !== 'undefined') safeWrite(localStorage, k, '');
  });
}

export function getUserGoogleAiSession(uid) {
  const payload = readGoogleTokenPayload(uid);
  if (!payload?.accessToken) {
    return { connected: false, email: '', accessToken: '', expiresAt: 0 };
  }
  return {
    connected: true,
    email: payload.email || '',
    accessToken: payload.accessToken,
    expiresAt: payload.expiresAt || 0
  };
}

function normalizeProxyUrl(rawUrl) {
  return String(rawUrl || '').trim().replace(/\/+$/, '');
}

export function getUserAiSettings(uid) {
  const apiKey =
    (uid ? safeRead(localStorage, `${USER_KEY_PREFIX}_${uid}`) : '') ||
    safeRead(localStorage, USER_KEY_PREFIX);
  const proxyUrl = normalizeProxyUrl(
    (uid ? safeRead(localStorage, `${USER_PROXY_PREFIX}_${uid}`) : '') ||
      safeRead(localStorage, USER_PROXY_PREFIX)
  );
  return {
    apiKey: apiKey.trim(),
    proxyUrl
  };
}

export function saveUserAiSettings({ uid, apiKey = '', proxyUrl = '' }) {
  const cleanKey = String(apiKey || '').trim();
  const cleanProxy = normalizeProxyUrl(proxyUrl);
  if (uid) {
    safeWrite(localStorage, `${USER_KEY_PREFIX}_${uid}`, cleanKey);
    safeWrite(localStorage, `${USER_PROXY_PREFIX}_${uid}`, cleanProxy);
  }
  safeWrite(localStorage, USER_KEY_PREFIX, cleanKey);
  safeWrite(localStorage, USER_PROXY_PREFIX, cleanProxy);
}

/**
 * Resolves current AI connection status for UI badges and banners.
 */
export function getAiConnectionStatus(uid) {
  const googleSession = getUserGoogleAiSession(uid);
  if (googleSession.connected) {
    return {
      isConfigured: true,
      hasCentralProxy: Boolean((import.meta.env.VITE_GEMINI_PROXY_URL || import.meta.env.VITE_AI_PROXY_URL || '').trim()),
      mode: 'google_oauth',
      tone: 'personal',
      email: googleSession.email,
      label: 'Live Gemini • Personal Google'
    };
  }

  const { apiKey, proxyUrl: userProxy } = getUserAiSettings(uid);
  if (apiKey) {
    return {
      isConfigured: true,
      hasCentralProxy: Boolean((import.meta.env.VITE_GEMINI_PROXY_URL || import.meta.env.VITE_AI_PROXY_URL || '').trim()),
      mode: 'custom_key',
      tone: 'personal',
      email: '',
      label: 'Live Gemini • Custom Key'
    };
  }

  const envProxy = (import.meta.env.VITE_GEMINI_PROXY_URL || import.meta.env.VITE_AI_PROXY_URL || '').trim();
  if (envProxy || userProxy) {
    return {
      isConfigured: true,
      hasCentralProxy: Boolean(envProxy || userProxy),
      mode: 'proxy',
      tone: 'workspace',
      email: '',
      label: 'Live Gemini • Workspace'
    };
  }

  return {
    isConfigured: false,
    hasCentralProxy: false,
    mode: 'offline',
    tone: 'fallback',
    email: '',
    label: 'In-Silico Fallback'
  };
}

export function isProxyConfigured(uid) {
  return getAiConnectionStatus(uid).isConfigured;
}

/**
 * 1-Click OAuth flow allowing a user to connect their personal Google account
 * to use their own Gemini API quota without overwriting their active university session.
 */
export async function connectUserGoogleAi(uid) {
  const provider = new GoogleAuthProvider();
  provider.addScope('https://www.googleapis.com/auth/generative-language.retriever');
  provider.addScope('https://www.googleapis.com/auth/cloud-platform');
  provider.setCustomParameters({ prompt: 'consent select_account' });

  try {
    let result = null;
    const secondaryName = 'molqen-google-ai-oauth';
    const existingSecondary = getApps().find((a) => a.name === secondaryName);

    if (auth?.app?.options?.apiKey) {
      const oauthApp = existingSecondary || initializeApp(auth.app.options, secondaryName);
      const oauthAuth = getAuth(oauthApp);
      result = await signInWithPopup(oauthAuth, provider);
    } else if (auth?.currentUser) {
      result = await reauthenticateWithPopup(auth.currentUser, provider);
    } else {
      result = await signInWithPopup(auth, provider);
    }

    const cred = GoogleAuthProvider.credentialFromResult(result);
    const accessToken = cred?.accessToken || '';
    const connectedEmail = result?.user?.email || auth?.currentUser?.email || '';

    if (!accessToken) {
      throw new Error('Google did not return an OAuth access token for Gemini.');
    }

    if (/@([^.]+\.)*(edu|ac\.in)$/i.test(connectedEmail)) {
      // Allow storing only if Google actually granted the token, but surface clear notice if blocked downstream
    }

    const payload = JSON.stringify({
      accessToken,
      email: connectedEmail,
      expiresAt: Date.now() + OAUTH_TTL_MS
    });

    const targetUid = uid || auth?.currentUser?.uid || '';
    if (targetUid) {
      if (typeof sessionStorage !== 'undefined') safeWrite(sessionStorage, `${GOOGLE_AI_TOKEN_KEY}_${targetUid}`, payload);
      if (typeof localStorage !== 'undefined') safeWrite(localStorage, `${GOOGLE_AI_TOKEN_KEY}_${targetUid}`, payload);
    }
    if (typeof sessionStorage !== 'undefined') safeWrite(sessionStorage, GOOGLE_AI_TOKEN_KEY, payload);
    if (typeof localStorage !== 'undefined') safeWrite(localStorage, GOOGLE_AI_TOKEN_KEY, payload);

    return { connected: true, email: connectedEmail };
  } catch (err) {
    const code = err?.code || '';
    const msg = String(err?.message || '');
    const isWorkspaceRestriction =
      code === 'auth/admin-restricted-operation' ||
      /admin_policy_enforced|access_denied|org_internal|workspace/i.test(msg);

    if (isWorkspaceRestriction) {
      return {
        connected: false,
        error:
          "Your university Google Workspace admin restricts direct Gemini OAuth—using MOLQEN's built-in AI or a personal @gmail.com / API key instead."
      };
    }

    if (code === 'auth/popup-closed-by-user') {
      return {
        connected: false,
        error: 'Google sign-in popup was closed before completing authorization.'
      };
    }

    return {
      connected: false,
      error: msg || 'Unable to authorize Google account for Gemini AI.'
    };
  }
}

export function disconnectUserGoogleAi(uid) {
  clearUserGoogleAiToken(uid);
}

function buildGeminiContents(prompt, history) {
  const formattedHistory = Array.isArray(history)
    ? history
        .filter((m) => m && m.text && m.id !== 'welcome-init')
        .slice(-8)
        .map((m) => ({
          role: m.sender === 'user' ? 'user' : 'model',
          parts: [{ text: String(m.text) }]
        }))
    : [];

  return [
    ...formattedHistory,
    { role: 'user', parts: [{ text: String(prompt || '') }] }
  ];
}

const FALLBACK_GEMINI_MODELS = ['gemini-2.5-flash', 'gemini-2.5-pro', 'gemini-2.0-flash', 'gemini-1.5-flash'];
const EXCLUDED_MODEL_RE = /(tts|audio|image|imagen|veo|embedding|aqa|bisect|robotics)/i;

function isExcludedModel(nameOrDisplay) {
  return EXCLUDED_MODEL_RE.test(String(nameOrDisplay || ''));
}

function normalizeModelId(rawModel) {
  const cleaned = String(rawModel || '').trim().replace(/^models\//i, '');
  if (!/^gemini-[\w.-]+$/i.test(cleaned) || isExcludedModel(cleaned)) {
    return 'gemini-2.5-flash';
  }
  return cleaned;
}

function buildModelCandidates(requestedModel) {
  const primary = normalizeModelId(requestedModel);
  const seen = new Set([primary]);
  const list = [primary];
  for (const candidate of FALLBACK_GEMINI_MODELS) {
    if (!seen.has(candidate) && !isExcludedModel(candidate)) {
      seen.add(candidate);
      list.push(candidate);
    }
  }
  return list;
}

function isRetryableModelError(status, errorMsg) {
  if (status === 404) return true;
  if (status === 400) {
    return /modalit|response|not supported|unsupported|text|generateContent|model|tts|audio/i.test(
      String(errorMsg || '')
    );
  }
  return false;
}

async function discoverGeneralTextModels({ apiKey = '', bearerToken = '' }) {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 8000);
  try {
    const url = `https://generativelanguage.googleapis.com/v1beta/models${apiKey ? `?key=${encodeURIComponent(apiKey)}` : ''}`;
    const res = await fetch(url, {
      method: 'GET',
      headers: {
        ...(bearerToken ? { Authorization: `Bearer ${bearerToken}` } : {})
      },
      signal: controller.signal
    });
    clearTimeout(timeoutId);
    if (!res.ok) return [];
    const data = await res.json();
    const capable = (Array.isArray(data?.models) ? data.models : []).filter(
      (m) =>
        typeof m?.name === 'string' &&
        Array.isArray(m?.supportedGenerationMethods) &&
        m.supportedGenerationMethods.includes('generateContent') &&
        /^models\/gemini-/i.test(m.name) &&
        !isExcludedModel(m.name) &&
        !isExcludedModel(m.displayName)
    );

    const ids = capable.map((m) => String(m.name).replace(/^models\//i, ''));
    const prioritized = [];
    for (const pref of FALLBACK_GEMINI_MODELS) {
      const exactOrPrefix = ids.filter((id) => id === pref || id.startsWith(`${pref}-`));
      for (const match of exactOrPrefix) {
        if (!prioritized.includes(match)) prioritized.push(match);
      }
    }
    for (const id of ids) {
      if (!prioritized.includes(id)) prioritized.push(id);
    }
    return prioritized.slice(0, 6);
  } catch {
    clearTimeout(timeoutId);
    return [];
  }
}

async function callGeminiDirectWithFallback({
  requestedModel,
  payload,
  apiKey = '',
  bearerToken = ''
}) {
  const candidates = buildModelCandidates(requestedModel);
  let lastStatus = 0;
  let lastErrorMsg = '';
  let lastModel = candidates[0];

  const postCandidate = async (candidateModel) => {
    const cleanModel = normalizeModelId(candidateModel);
    lastModel = cleanModel;
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 16000);
    const querySuffix = apiKey ? `?key=${encodeURIComponent(apiKey)}` : '';
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(cleanModel)}:generateContent${querySuffix}`;

    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(bearerToken ? { Authorization: `Bearer ${bearerToken}` } : {})
        },
        signal: controller.signal,
        body: JSON.stringify(payload)
      });
      clearTimeout(timeoutId);
      if (res.ok) {
        const data = await res.json();
        const answerText = data?.candidates?.[0]?.content?.parts?.[0]?.text;
        if (answerText) {
          return { ok: true, answerText, modelUsed: cleanModel };
        }
      }
      const errData = await res.json().catch(() => ({}));
      lastStatus = res.status;
      lastErrorMsg = errData?.error?.message || `HTTP_${res.status}`;
      return { ok: false, status: res.status, errorMsg: lastErrorMsg };
    } catch (err) {
      clearTimeout(timeoutId);
      lastStatus = 0;
      lastErrorMsg = err.name === 'AbortError' ? 'TIMEOUT' : 'NETWORK_ERROR';
      return { ok: false, status: 0, errorMsg: lastErrorMsg, networkError: true };
    }
  };

  for (const candidate of candidates) {
    const attempt = await postCandidate(candidate);
    if (attempt.ok) return attempt;
    if (!isRetryableModelError(attempt.status, attempt.errorMsg)) {
      return { ok: false, status: lastStatus, errorMsg: lastErrorMsg, modelUsed: lastModel };
    }
  }

  // Discover live general-purpose text models (excluding TTS/audio/image/embedding/robotics)
  const discoveredModels = await discoverGeneralTextModels({ apiKey, bearerToken });
  for (const discovered of discoveredModels) {
    if (candidates.includes(discovered)) continue;
    const attempt = await postCandidate(discovered);
    if (attempt.ok) return attempt;
    if (!isRetryableModelError(attempt.status, attempt.errorMsg)) {
      return { ok: false, status: lastStatus, errorMsg: lastErrorMsg, modelUsed: lastModel };
    }
  }

  return { ok: false, status: lastStatus, errorMsg: lastErrorMsg, modelUsed: lastModel };
}

/**
 * Execute AI prompt across the 4-step Hybrid AI Routing Chain:
 * 1. User's Google OAuth Bearer Token (`molqen_google_ai_token`)
 * 2. User's Custom Local API Key (`molqen_user_gemini_key`)
 * 3. Central MOLQEN Proxy (`VITE_GEMINI_PROXY_URL`)
 * 4. Offline Fallback (returns isLive: false so caller renders in-silico fallback)
 */
export async function executeAiQuery({
  prompt,
  history = [],
  user,
  systemInstruction,
  currentLab,
  role = 'student',
  isPI = false,
  telemetry = {}
}) {
  const uid = user?.uid || auth?.currentUser?.uid || '';
  const model = normalizeModelId(import.meta.env.VITE_GEMINI_MODEL || 'gemini-2.5-flash');
  const contents = buildGeminiContents(prompt, history);
  const directPayload = {
    ...(systemInstruction
      ? { systemInstruction: { parts: [{ text: systemInstruction }] } }
      : {}),
    contents,
    generationConfig: {
      temperature: 0.4,
      maxOutputTokens: 2048
    }
  };
  const errors = [];

  // --------------------------------------------------------------------------
  // PRIORITY 1: User's Connected Google OAuth Token
  // --------------------------------------------------------------------------
  const googleSession = getUserGoogleAiSession(uid);
  if (googleSession.connected && googleSession.accessToken) {
    const result = await callGeminiDirectWithFallback({
      requestedModel: model,
      payload: directPayload,
      bearerToken: googleSession.accessToken
    });
    if (result.ok) {
      return { answer: result.answerText, isLive: true, mode: 'google_oauth', model: result.modelUsed };
    }
    if (result.status === 401 || result.status === 403) {
      clearUserGoogleAiToken(uid);
      errors.push(
        result.status === 403
          ? "Google OAuth token rejected (403)—your Google Workspace admin may restrict direct Gemini API access."
          : 'Google OAuth session expired (401); cleared stored token.'
      );
    } else {
      errors.push(`GOOGLE_OAUTH_${result.errorMsg || result.status || 'ERROR'}`);
    }
  }

  // --------------------------------------------------------------------------
  // PRIORITY 2: User's Custom Local API Key (`molqen_user_gemini_key`)
  // --------------------------------------------------------------------------
  const { apiKey: userApiKey, proxyUrl: userProxyUrl } = getUserAiSettings(uid);
  if (userApiKey) {
    const result = await callGeminiDirectWithFallback({
      requestedModel: model,
      payload: directPayload,
      apiKey: userApiKey
    });
    if (result.ok) {
      return { answer: result.answerText, isLive: true, mode: 'custom_key', model: result.modelUsed };
    }
    errors.push(result.errorMsg || `GEMINI_KEY_HTTP_${result.status}`);
  }

  // --------------------------------------------------------------------------
  // PRIORITY 3: Central MOLQEN Proxy (`VITE_GEMINI_PROXY_URL`)
  // --------------------------------------------------------------------------
  const envProxy = normalizeProxyUrl(import.meta.env.VITE_GEMINI_PROXY_URL || import.meta.env.VITE_AI_PROXY_URL || '');
  const activeProxyUrl = envProxy || normalizeProxyUrl(userProxyUrl);

  if (activeProxyUrl) {
    try {
      let idToken = null;
      const activeAuthUser = user || auth?.currentUser;
      if (activeAuthUser && typeof activeAuthUser.getIdToken === 'function') {
        try {
          idToken = await activeAuthUser.getIdToken();
        } catch (authErr) {
          console.warn('Could not acquire user ID token for AI proxy:', authErr.message);
        }
      }

      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 18000);

      const res = await fetch(activeProxyUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(idToken
            ? {
                Authorization: `Bearer ${idToken}`,
                'x-firebase-token': idToken
              }
            : {})
        },
        signal: controller.signal,
        body: JSON.stringify({
          prompt,
          history,
          systemInstruction,
          labId: currentLab?.id || 'unassigned',
          labName: currentLab?.name || 'MOLQEN Core',
          role,
          isPI,
          telemetry,
          model
        })
      });

      clearTimeout(timeoutId);

      if (res.ok) {
        const data = await res.json();
        const answerText = data?.answer || data?.text || data?.candidates?.[0]?.content?.parts?.[0]?.text;
        if (answerText) {
          return { answer: answerText, isLive: true, mode: 'proxy' };
        }
      }

      const errData = await res.json().catch(() => ({}));
      const serverMsg = errData?.error || errData?.message || '';
      if (res.status === 404) {
        errors.push(
          serverMsg ||
            `AI proxy URL returned 404 Not Found (${activeProxyUrl}). Verify VITE_GEMINI_PROXY_URL points to your live Cloudflare Worker.`
        );
      } else if (res.status === 401) {
        errors.push(serverMsg || 'AI proxy rejected authentication (401). Please sign out and sign back in.');
      } else if (res.status === 403) {
        errors.push(serverMsg || 'AI proxy blocked this origin or request (403).');
      } else {
        errors.push(serverMsg || `AI proxy returned HTTP ${res.status}.`);
      }
    } catch (err) {
      errors.push(
        err.name === 'AbortError'
          ? 'AI proxy timed out while generating a response.'
          : 'Unable to reach AI proxy network endpoint.'
      );
    }
  }

  // --------------------------------------------------------------------------
  // PRIORITY 4: Offline In-Silico Fallback signal
  // --------------------------------------------------------------------------
  return {
    answer: null,
    isLive: false,
    mode: 'offline',
    error: errors.length > 0 ? errors.join(' | ') : 'AI_NOT_CONFIGURED'
  };
}
