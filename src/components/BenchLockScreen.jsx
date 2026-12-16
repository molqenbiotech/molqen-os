import { useState, useEffect, useRef } from 'react';
import {
  BENCH_LOCK_TIMEOUT_MINUTES,
  hashBenchPin,
  saveLocalBenchPinHash,
  validateBenchPin,
  verifyBenchPin
} from '../utils/benchLock';

export default function BenchLockScreen({
  user,
  userProfile,
  currentLab,
  expectedHash,
  lockReason = 'idle',
  onBenchKeyConfigured,
  onUnlock,
  onCancelSetup,
  onSignOut
}) {
  const isSetupMode = !expectedHash;

  const [pin, setPin] = useState('');
  const [confirmPin, setConfirmPin] = useState('');
  const [showDigits, setShowDigits] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [verifying, setVerifying] = useState(false);
  const [failedAttempts, setFailedAttempts] = useState(0);
  const [cooldownUntil, setCooldownUntil] = useState(0);
  const [lockedStartedAt] = useState(() => Date.now());
  const [now, setNow] = useState(() => new Date());

  const boxRefs = useRef([]);
  const confirmRefs = useRef([]);

  // Live screensaver clock
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(timer);
  }, []);

  // Auto-focus first box on mount / mode change
  useEffect(() => {
    const t = setTimeout(() => boxRefs.current[0]?.focus(), 60);
    return () => clearTimeout(t);
  }, [isSetupMode]);

  const remainingCooldownSec = Math.max(0, Math.ceil((cooldownUntil - now.getTime()) / 1000));

  const handleSaveNewBenchKey = async () => {
    setErrorMsg('');
    const check = validateBenchPin(pin);
    if (!check.valid) {
      setErrorMsg(check.message);
      return;
    }
    if (pin !== confirmPin) {
      setErrorMsg('Bench Keys do not match. Please enter the same 6 digits in both rows.');
      return;
    }
    setVerifying(true);
    try {
      const nextHash = await hashBenchPin(pin, user?.uid);
      saveLocalBenchPinHash(user?.uid, nextHash);
      setPin('');
      setConfirmPin('');
      if (onBenchKeyConfigured) {
        await onBenchKeyConfigured(nextHash);
      }
    } finally {
      setVerifying(false);
    }
  };

  const attemptUnlock = async (candidatePin) => {
    if (verifying || isSetupMode) return;
    if (remainingCooldownSec > 0) {
      setErrorMsg(`Too many failed attempts. Wait ${remainingCooldownSec}s before retrying.`);
      return;
    }
    if (!/^\d{6}$/.test(candidatePin)) {
      setErrorMsg('Enter all 6 numeric digits of your Bench Key.');
      return;
    }

    setVerifying(true);
    setErrorMsg('');
    try {
      const ok = await verifyBenchPin(candidatePin, user?.uid, expectedHash);
      if (ok) {
        setPin('');
        setFailedAttempts(0);
        if (onUnlock) onUnlock();
      } else {
        const nextFails = failedAttempts + 1;
        setFailedAttempts(nextFails);
        setPin('');
        setTimeout(() => boxRefs.current[0]?.focus(), 40);
        if (nextFails >= 5) {
          setCooldownUntil(Date.now() + 15000);
          setErrorMsg('5 incorrect attempts. Unlock paused for 15 seconds.');
        } else {
          setErrorMsg(`Incorrect 6-digit Bench Key (${nextFails}/5 attempts).`);
        }
      }
    } finally {
      setVerifying(false);
    }
  };

  const handleBoxInput = (idx, raw, currentVal, setter, refs, nextRefs = null, autoSubmit = false) => {
    const clean = raw.replace(/\D/g, '');
    setErrorMsg('');
    const digits = Array.from({ length: 6 }, (_, i) => currentVal[i] || '');

    if (!clean) {
      digits[idx] = '';
      setter(digits.join(''));
      return;
    }

    if (clean.length > 1) {
      const pasted = clean.slice(0, 6);
      setter(pasted);
      if (autoSubmit && pasted.length === 6) {
        attemptUnlock(pasted);
      } else if (pasted.length === 6 && nextRefs) {
        nextRefs.current[0]?.focus();
      } else {
        refs.current[Math.min(pasted.length, 5)]?.focus();
      }
      return;
    }

    digits[idx] = clean;
    const nextPin = digits.join('');
    setter(nextPin);
    if (idx < 5) {
      refs.current[idx + 1]?.focus();
    } else if (nextPin.length === 6) {
      if (autoSubmit) {
        attemptUnlock(nextPin);
      } else if (nextRefs) {
        nextRefs.current[0]?.focus();
      }
    }
  };

  const handleBoxKeyDown = (idx, e, currentVal, setter, refs) => {
    if (e.key === 'Backspace') {
      const digits = Array.from({ length: 6 }, (_, i) => currentVal[i] || '');
      if (digits[idx]) {
        digits[idx] = '';
        setter(digits.join(''));
      } else if (idx > 0) {
        digits[idx - 1] = '';
        setter(digits.join(''));
        refs.current[idx - 1]?.focus();
      }
      e.preventDefault();
    } else if (e.key === 'Enter') {
      if (isSetupMode && pin.length === 6 && confirmPin.length === 6) {
        e.preventDefault();
        handleSaveNewBenchKey();
      } else if (!isSetupMode && pin.length === 6) {
        e.preventDefault();
        attemptUnlock(pin);
      }
    }
  };

  const handleKeypadPress = (digit) => {
    setErrorMsg('');
    if (isSetupMode) {
      if (pin.length < 6) {
        setPin((prev) => `${prev}${digit}`);
      } else if (confirmPin.length < 6) {
        setConfirmPin((prev) => `${prev}${digit}`);
      }
      return;
    }
    if (pin.length >= 6) return;
    const nextPin = `${pin}${digit}`;
    setPin(nextPin);
    if (nextPin.length === 6) {
      attemptUnlock(nextPin);
    }
  };

  const handleKeypadBackspace = () => {
    setErrorMsg('');
    if (isSetupMode && confirmPin.length > 0) {
      setConfirmPin((prev) => prev.slice(0, -1));
      return;
    }
    setPin((prev) => prev.slice(0, -1));
  };

  const formattedTime = now.toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit'
  });
  const formattedDate = now.toLocaleDateString([], { weekday: 'long', month: 'short', day: 'numeric' });
  const elapsedSec = Math.max(0, Math.floor((now.getTime() - lockedStartedAt) / 1000));
  const elapsedMM = String(Math.floor(elapsedSec / 60)).padStart(2, '0');
  const elapsedSS = String(elapsedSec % 60).padStart(2, '0');
  const researcherName =
    userProfile?.benchName ||
    userProfile?.fullLegalName ||
    user?.displayName ||
    user?.email?.split('@')[0] ||
    'Researcher';

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="MOLQEN OS Clinical Screensaver Lock"
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 45000,
        backgroundColor: '#F8FAFC',
        backgroundImage:
          'radial-gradient(circle at 18% 12%, rgba(13, 148, 136, 0.09) 0%, transparent 45%), radial-gradient(circle at 82% 85%, rgba(14, 165, 233, 0.08) 0%, transparent 48%), radial-gradient(circle at top, #EFF6FF 0%, #F8FAFC 72%)',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '24px',
        overflowY: 'auto',
        colorScheme: 'light',
        fontFamily: '-apple-system, BlinkMacSystemFont, "Inter", "Segoe UI", Roboto, sans-serif'
      }}
    >
      {/* Subtle Clinical Screensaver Ambient Rings */}
      <div
        style={{
          position: 'fixed',
          width: '580px',
          height: '580px',
          borderRadius: '50%',
          border: '1px solid rgba(13, 148, 136, 0.12)',
          animation: 'molqenLightFloat 14s ease-in-out infinite',
          pointerEvents: 'none'
        }}
      />
      <div
        style={{
          position: 'fixed',
          width: '410px',
          height: '410px',
          borderRadius: '50%',
          border: '1px dashed rgba(13, 148, 136, 0.15)',
          animation: 'molqenLightSpin 48s linear infinite',
          pointerEvents: 'none'
        }}
      />

      {/* Top Screensaver Clock & Active Lab Identity */}
      <div style={{ textAlign: 'center', marginBottom: '22px', position: 'relative', zIndex: 2 }}>
        <div
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: '8px',
            padding: '5px 14px',
            borderRadius: '999px',
            background: '#F0FDFA',
            border: '1px solid #99F6E4',
            color: '#0F766E',
            fontSize: '11px',
            fontWeight: '700',
            letterSpacing: '0.05em',
            textTransform: 'uppercase',
            marginBottom: '12px'
          }}
        >
          <span
            style={{
              width: '7px',
              height: '7px',
              borderRadius: '50%',
              background: '#0D9488'
            }}
          />
          <span>
            {isSetupMode
              ? 'Configure 6-Digit Bench Key to Lock Screen'
              : lockReason === 'manual'
                ? 'MOLQEN Screensaver Lock • Manual Lock Active'
                : `MOLQEN Screensaver Lock • ${BENCH_LOCK_TIMEOUT_MINUTES}-Min Idle Timeout`}
          </span>
        </div>

        <div
          style={{
            fontSize: '52px',
            fontWeight: '700',
            color: '#0F172A',
            letterSpacing: '-0.03em',
            lineHeight: 1.05,
            fontVariantNumeric: 'tabular-nums'
          }}
        >
          {formattedTime}
        </div>
        <div style={{ fontSize: '13.5px', color: '#64748B', marginTop: '6px', fontWeight: '500' }}>
          {formattedDate} • {currentLab?.name || 'MOLQEN OS Workbench'}
        </div>
        {!isSetupMode && (
          <div
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '6px',
              marginTop: '8px',
              padding: '3px 10px',
              borderRadius: '999px',
              background: '#FFFFFF',
              border: '1px solid #E2E8F0',
              fontSize: '11.5px',
              color: '#0F766E',
              fontWeight: '600',
              fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
              fontVariantNumeric: 'tabular-nums'
            }}
          >
            <span>⏱</span>
            <span>Locked {elapsedMM}:{elapsedSS}</span>
          </div>
        )}
      </div>

      {/* Central Clinical Light Card */}
      <div
        style={{
          position: 'relative',
          zIndex: 2,
          width: '100%',
          maxWidth: '420px',
          boxSizing: 'border-box',
          background: '#FFFFFF',
          border: '1px solid #E2E8F0',
          borderRadius: '22px',
          padding: '26px',
          boxShadow: '0 20px 45px -12px rgba(15, 23, 42, 0.10), 0 4px 12px rgba(15, 23, 42, 0.04)',
          color: '#0F172A'
        }}
      >
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            paddingBottom: '16px',
            marginBottom: '16px',
            borderBottom: '1px solid #F1F5F9'
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
            <div
              style={{
                width: '42px',
                height: '42px',
                borderRadius: '12px',
                background: '#F0FDFA',
                border: '1px solid #99F6E4',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                fontSize: '18px'
              }}
            >
              🔒
            </div>
            <div>
              <div style={{ fontSize: '14.5px', fontWeight: '700', color: '#0F172A' }}>{researcherName}</div>
              <div style={{ fontSize: '11.5px', color: '#64748B' }}>{user?.email}</div>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setShowDigits((prev) => !prev)}
            style={{
              background: '#F8FAFC',
              border: '1px solid #E2E8F0',
              color: '#475569',
              borderRadius: '8px',
              padding: '5px 10px',
              fontSize: '11px',
              fontWeight: '600',
              cursor: 'pointer'
            }}
          >
            {showDigits ? 'Hide' : 'Show'}
          </button>
        </div>

        <div style={{ fontSize: '12.5px', color: '#334155', fontWeight: '600', marginBottom: '10px', textAlign: 'center' }}>
          {isSetupMode
            ? 'Create a 6-Digit Numeric Bench Key (numbers 0–9)'
            : 'Enter 6-Digit Bench Key to Resume Workbench'}
        </div>

        {/* Primary 6 Digit Boxes */}
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(6, minmax(0, 1fr))',
            gap: '8px',
            width: '100%',
            boxSizing: 'border-box',
            marginBottom: isSetupMode ? '12px' : '14px'
          }}
        >
          {Array.from({ length: 6 }, (_, idx) => (
            <input
              key={idx}
              ref={(el) => {
                boxRefs.current[idx] = el;
              }}
              size={1}
              type={showDigits ? 'text' : 'password'}
              inputMode="numeric"
              maxLength={1}
              value={pin[idx] || ''}
              onChange={(e) =>
                handleBoxInput(
                  idx,
                  e.target.value,
                  pin,
                  setPin,
                  boxRefs,
                  isSetupMode ? confirmRefs : null,
                  !isSetupMode
                )
              }
              onKeyDown={(e) => handleBoxKeyDown(idx, e, pin, setPin, boxRefs)}
              aria-label={`Bench Key digit ${idx + 1}`}
              style={{
                width: '100%',
                minWidth: 0,
                maxWidth: '100%',
                height: '48px',
                padding: 0,
                boxSizing: 'border-box',
                textAlign: 'center',
                fontSize: '19px',
                fontWeight: '700',
                fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
                borderRadius: '11px',
                border: pin[idx] ? '1.5px solid #0D9488' : '1px solid #CBD5E1',
                background: pin[idx] ? '#F0FDFA' : '#F8FAFC',
                color: '#0F172A',
                outline: 'none'
              }}
            />
          ))}
        </div>

        {/* Confirm 6 Digit Boxes when setting up for the first time */}
        {isSetupMode && (
          <>
            <div style={{ fontSize: '12px', color: '#64748B', fontWeight: '600', marginBottom: '8px', textAlign: 'center' }}>
              Confirm 6-Digit Bench Key
            </div>
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(6, minmax(0, 1fr))',
                gap: '8px',
                width: '100%',
                boxSizing: 'border-box',
                marginBottom: '14px'
              }}
            >
              {Array.from({ length: 6 }, (_, idx) => (
                <input
                  key={idx}
                  ref={(el) => {
                    confirmRefs.current[idx] = el;
                  }}
                  size={1}
                  type={showDigits ? 'text' : 'password'}
                  inputMode="numeric"
                  maxLength={1}
                  value={confirmPin[idx] || ''}
                  onChange={(e) =>
                    handleBoxInput(idx, e.target.value, confirmPin, setConfirmPin, confirmRefs)
                  }
                  onKeyDown={(e) => handleBoxKeyDown(idx, e, confirmPin, setConfirmPin, confirmRefs)}
                  aria-label={`Confirm Bench Key digit ${idx + 1}`}
                  style={{
                    width: '100%',
                    minWidth: 0,
                    maxWidth: '100%',
                    height: '48px',
                    padding: 0,
                    boxSizing: 'border-box',
                    textAlign: 'center',
                    fontSize: '19px',
                    fontWeight: '700',
                    fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
                    borderRadius: '11px',
                    border: confirmPin[idx] ? '1.5px solid #0D9488' : '1px solid #CBD5E1',
                    background: confirmPin[idx] ? '#F0FDFA' : '#F8FAFC',
                    color: '#0F172A',
                    outline: 'none'
                  }}
                />
              ))}
            </div>
          </>
        )}

        {errorMsg && (
          <div
            style={{
              background: '#FFF1F2',
              border: '1px solid #FECDD3',
              color: '#9F1239',
              borderRadius: '10px',
              padding: '8px 12px',
              fontSize: '12px',
              fontWeight: '600',
              textAlign: 'center',
              marginBottom: '12px'
            }}
          >
            ⚠️ {errorMsg}
          </div>
        )}

        {/* Tactile Clinical Light 0-9 Keypad */}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: '8px', marginBottom: '14px' }}>
          {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((d) => (
            <button
              key={d}
              type="button"
              onClick={() => handleKeypadPress(d)}
              style={lightKeypadBtnStyle}
            >
              {d}
            </button>
          ))}
          <button
            type="button"
            onClick={() => {
              setPin('');
              setConfirmPin('');
              setErrorMsg('');
            }}
            style={{ ...lightKeypadBtnStyle, fontSize: '11.5px', color: '#64748B', fontFamily: 'inherit' }}
          >
            Clear
          </button>
          <button type="button" onClick={() => handleKeypadPress('0')} style={lightKeypadBtnStyle}>
            0
          </button>
          <button
            type="button"
            onClick={handleKeypadBackspace}
            style={{ ...lightKeypadBtnStyle, fontSize: '13px', color: '#64748B' }}
          >
            ⌫
          </button>
        </div>

        <button
          type="button"
          onClick={() => (isSetupMode ? handleSaveNewBenchKey() : attemptUnlock(pin))}
          disabled={
            verifying ||
            (isSetupMode ? pin.length < 6 || confirmPin.length < 6 : pin.length < 6 || remainingCooldownSec > 0)
          }
          style={{
            width: '100%',
            padding: '11px',
            borderRadius: '11px',
            border: 'none',
            background:
              (isSetupMode ? pin.length === 6 && confirmPin.length === 6 : pin.length === 6 && remainingCooldownSec === 0)
                ? '#0D9488'
                : '#E2E8F0',
            color:
              (isSetupMode ? pin.length === 6 && confirmPin.length === 6 : pin.length === 6 && remainingCooldownSec === 0)
                ? '#FFFFFF'
                : '#64748B',
            fontSize: '13px',
            fontWeight: '700',
            cursor:
              (isSetupMode ? pin.length === 6 && confirmPin.length === 6 : pin.length === 6)
                ? 'pointer'
                : 'not-allowed',
            marginBottom: '12px',
            boxShadow:
              (isSetupMode ? pin.length === 6 && confirmPin.length === 6 : pin.length === 6)
                ? '0 2px 6px rgba(13, 148, 136, 0.25)'
                : 'none'
          }}
        >
          {verifying
            ? isSetupMode
              ? 'Activating Lock Screen...'
              : 'Verifying Bench Key...'
            : isSetupMode
              ? 'Save Bench Key & Lock Screen 🔒'
              : remainingCooldownSec > 0
                ? `Locked (${remainingCooldownSec}s)`
                : 'Unlock Workbench →'}
        </button>

        <div style={{ textAlign: 'center', fontSize: '11.5px', color: '#64748B' }}>
          {isSetupMode ? (
            <button
              type="button"
              onClick={onCancelSetup}
              style={{
                background: 'transparent',
                border: 'none',
                color: '#0D9488',
                fontWeight: '600',
                cursor: 'pointer',
                textDecoration: 'underline',
                padding: 0,
                fontSize: '11.5px'
              }}
            >
              Cancel & return to workbench
            </button>
          ) : (
            <>
              Forgot your Bench Key or switching user?{' '}
              <button
                type="button"
                onClick={onSignOut}
                style={{
                  background: 'transparent',
                  border: 'none',
                  color: '#0D9488',
                  fontWeight: '600',
                  cursor: 'pointer',
                  textDecoration: 'underline',
                  padding: 0,
                  fontSize: '11.5px'
                }}
              >
                Sign out & re-authenticate
              </button>
            </>
          )}
        </div>
      </div>

      <style>{`
        @keyframes molqenLightFloat {
          0%, 100% { transform: scale(1) translateY(0px); opacity: 0.7; }
          50% { transform: scale(1.05) translateY(-8px); opacity: 1; }
        }
        @keyframes molqenLightSpin {
          from { transform: rotate(0deg); }
          to { transform: rotate(360deg); }
        }
      `}</style>
    </div>
  );
}

const lightKeypadBtnStyle = {
  width: '100%',
  boxSizing: 'border-box',
  height: '40px',
  borderRadius: '10px',
  border: '1px solid #E2E8F0',
  background: '#F8FAFC',
  color: '#0F172A',
  fontSize: '15px',
  fontWeight: '700',
  cursor: 'pointer',
  fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
  transition: 'background 0.15s ease'
};
