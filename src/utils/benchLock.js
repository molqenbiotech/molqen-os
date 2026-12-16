export const BENCH_LOCK_TIMEOUT_MINUTES = 5;
export const BENCH_LOCK_TIMEOUT_MS = BENCH_LOCK_TIMEOUT_MINUTES * 60 * 1000;

const WEAK_BENCH_PINS = new Set([
  '000000',
  '111111',
  '222222',
  '333333',
  '444444',
  '555555',
  '666666',
  '777777',
  '888888',
  '999999',
  '123456',
  '654321',
  '012345',
  '543210',
  '234567',
  '765432',
  '345678',
  '876543',
  '456789',
  '987654'
]);

/**
 * Validates that a Bench Key is strictly 6 numeric digits (0-9) and not trivial.
 */
export function validateBenchPin(pin) {
  if (!/^\d{6}$/.test(pin)) {
    return { valid: false, message: 'Bench Key must contain exactly 6 numeric digits (0–9 only).' };
  }
  if (/^(\d)\1{5}$/.test(pin) || WEAK_BENCH_PINS.has(pin)) {
    return {
      valid: false,
      message: 'Weak Bench Key rejected: avoid repeating (111111) or sequential digits (123456, 654321).'
    };
  }
  return { valid: true, message: '' };
}

/**
 * Computes a salted SHA-256 digest of the 6-digit Bench Key using Web Crypto.
 * Never stores or compares plaintext PINs in Firestore.
 */
export async function hashBenchPin(pin, uid) {
  const material = `molqen_bench_v1:${uid || 'anon'}:${String(pin || '')}`;
  if (typeof window !== 'undefined' && window.crypto?.subtle) {
    const encoded = new TextEncoder().encode(material);
    const digest = await window.crypto.subtle.digest('SHA-256', encoded);
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }
  // Fallback FNV-1a mix only if Web Crypto is unavailable in restricted contexts
  let h1 = 0x811c9dc5;
  for (let i = 0; i < material.length; i += 1) {
    h1 ^= material.charCodeAt(i);
    h1 = Math.imul(h1, 0x01000193);
  }
  return `fallback_${(h1 >>> 0).toString(16)}`;
}

export async function verifyBenchPin(pin, uid, expectedHash) {
  if (!expectedHash || !/^\d{6}$/.test(pin)) return false;
  const candidate = await hashBenchPin(pin, uid);
  return candidate === expectedHash;
}

export function saveLocalBenchPinHash(uid, hash) {
  if (!uid || !hash) return;
  try {
    localStorage.setItem(`molqen_bench_pin_hash_${uid}`, hash);
  } catch {
    // ignore storage quota errors
  }
}

export function getLocalBenchPinHash(uid) {
  if (!uid) return '';
  try {
    return localStorage.getItem(`molqen_bench_pin_hash_${uid}`) || '';
  } catch {
    return '';
  }
}

export function setSessionBenchLocked(uid, locked, reason = 'idle') {
  if (!uid) return;
  try {
    const key = `molqen_bench_lock_${uid}`;
    if (locked) {
      sessionStorage.setItem(key, JSON.stringify({ locked: true, reason, lockedAt: Date.now() }));
    } else {
      sessionStorage.removeItem(key);
    }
  } catch {
    // ignore storage errors
  }
}

export function getSessionBenchLockState(uid) {
  if (!uid) return { locked: false, reason: 'idle' };
  try {
    const raw = sessionStorage.getItem(`molqen_bench_lock_${uid}`);
    if (!raw) return { locked: false, reason: 'idle' };
    const parsed = JSON.parse(raw);
    return {
      locked: Boolean(parsed?.locked),
      reason: parsed?.reason || 'idle'
    };
  } catch {
    return { locked: false, reason: 'idle' };
  }
}
