/**
 * MOLQEN OS — AI Execution Client
 * Supports:
 * 1. Backend Proxy Endpoint (VITE_GEMINI_PROXY_URL / VITE_AI_PROXY_URL or user-saved proxy URL)
 * 2. User-Connected Gemini API Key stored only in the user's browser localStorage
 *    (Zero raw Gemini API keys are compiled into static GitHub Pages bundles)
 */

const USER_KEY_PREFIX = 'molqen_user_gemini_key';
const USER_PROXY_PREFIX = 'molqen_user_proxy_url';

function safeGetStorage(key) {
  try {
    return localStorage.getItem(key) || '';
  } catch {
    return '';
  }
}

function safeSetStorage(key, val) {
  try {
    if (val) localStorage.setItem(key, val);
    else localStorage.removeItem(key);
  } catch {
    // ignore storage errors
  }
}

export function getUserAiSettings(uid) {
  const apiKey =
    (uid ? safeGetStorage(`${USER_KEY_PREFIX}_${uid}`) : '') ||
    safeGetStorage(USER_KEY_PREFIX);
  const proxyUrl =
    (uid ? safeGetStorage(`${USER_PROXY_PREFIX}_${uid}`) : '') ||
    safeGetStorage(USER_PROXY_PREFIX);
  return {
    apiKey: apiKey.trim(),
    proxyUrl: proxyUrl.trim()
  };
}

export function saveUserAiSettings({ uid, apiKey = '', proxyUrl = '' }) {
  const cleanKey = String(apiKey || '').trim();
  const cleanProxy = String(proxyUrl || '').trim();
  if (uid) {
    safeSetStorage(`${USER_KEY_PREFIX}_${uid}`, cleanKey);
    safeSetStorage(`${USER_PROXY_PREFIX}_${uid}`, cleanProxy);
  }
  safeSetStorage(USER_KEY_PREFIX, cleanKey);
  safeSetStorage(USER_PROXY_PREFIX, cleanProxy);
}

export function getAiConnectionStatus(uid) {
  const envProxy = (import.meta.env.VITE_GEMINI_PROXY_URL || import.meta.env.VITE_AI_PROXY_URL || '').trim();
  const { apiKey, proxyUrl } = getUserAiSettings(uid);
  if (envProxy || proxyUrl) {
    return { isConfigured: true, mode: 'proxy', label: '🌐 Live AI Proxy Connected' };
  }
  if (apiKey) {
    return { isConfigured: true, mode: 'direct', label: '✨ Live Gemini API Connected' };
  }
  return { isConfigured: false, mode: 'offline', label: '🛡️ In-Silico Fallback' };
}

export function isProxyConfigured(uid) {
  return getAiConnectionStatus(uid).isConfigured;
}

/**
 * Execute AI prompt via authenticated proxy or user-connected Gemini key.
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
  const envProxy = (import.meta.env.VITE_GEMINI_PROXY_URL || import.meta.env.VITE_AI_PROXY_URL || '').trim();
  const { apiKey: userApiKey, proxyUrl: userProxyUrl } = getUserAiSettings(user?.uid);
  const activeProxyUrl = envProxy || userProxyUrl;
  const model = import.meta.env.VITE_GEMINI_MODEL || 'gemini-2.5-flash';

  // 1. Route via backend Worker Proxy if configured
  if (activeProxyUrl) {
    try {
      let idToken = null;
      if (user && typeof user.getIdToken === 'function') {
        try {
          idToken = await user.getIdToken();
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
          ...(idToken ? { Authorization: `Bearer ${idToken}` } : {})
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

      return {
        answer: null,
        isLive: false,
        error: `PROXY_HTTP_${res.status}`
      };
    } catch (err) {
      return {
        answer: null,
        isLive: false,
        error: err.name === 'AbortError' ? 'PROXY_TIMEOUT' : 'PROXY_NETWORK_ERROR'
      };
    }
  }

  // 2. Route via user-connected Gemini API key stored locally in browser
  if (userApiKey) {
    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 18000);

      const formattedHistory = Array.isArray(history)
        ? history
            .filter((m) => m && m.text && m.id !== 'welcome-init')
            .slice(-8)
            .map((m) => ({
              role: m.sender === 'user' ? 'user' : 'model',
              parts: [{ text: String(m.text) }]
            }))
        : [];

      const contents = [
        ...formattedHistory,
        { role: 'user', parts: [{ text: String(prompt || '') }] }
      ];

      const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(userApiKey)}`;
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          ...(systemInstruction
            ? { systemInstruction: { parts: [{ text: systemInstruction }] } }
            : {}),
          contents,
          generationConfig: {
            temperature: 0.4,
            maxOutputTokens: 2048
          }
        })
      });

      clearTimeout(timeoutId);

      if (res.ok) {
        const data = await res.json();
        const answerText = data?.candidates?.[0]?.content?.parts?.[0]?.text;
        if (answerText) {
          return { answer: answerText, isLive: true, mode: 'direct' };
        }
      }

      const errData = await res.json().catch(() => ({}));
      return {
        answer: null,
        isLive: false,
        error: errData?.error?.message || `GEMINI_HTTP_${res.status}`
      };
    } catch (err) {
      return {
        answer: null,
        isLive: false,
        error: err.name === 'AbortError' ? 'GEMINI_TIMEOUT' : 'GEMINI_NETWORK_ERROR'
      };
    }
  }

  return {
    answer: null,
    isLive: false,
    error: 'AI_NOT_CONFIGURED'
  };
}
