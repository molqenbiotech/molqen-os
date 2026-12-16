import { useState, useEffect, useRef } from 'react';
import { verifyBenchPin } from '../utils/benchLock';

export default function BenchLockScreen({
  user,
  userProfile,
  currentLab,
  expectedHash,
  lockReason = 'idle',
  onUnlock,
  onSignOut
}) {
  const [pin, setPin] = useState('');
  const [showDigits, setShowDigits] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [verifying, setVerifying] = useState(false);
  const [failedAttempts, setFailedAttempts] = useState(0);
  const [cooldownUntil, setCooldownUntil] = useState(0);
  const [now, setNow] = useState(() => new Date());
  const boxRefs = useRef([]);

  // Live screensaver clock
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(timer);
  }, []);

  // Auto-focus first box on mount
  useEffect(() => {
    const t = setTimeout(() => boxRefs.current[0]?.focus(), 60);
    return () => clearTimeout(t);
  }, []);

  // Countdown refresh when in cooldown
  const remainingCooldownSec = Math.max(0, Math.ceil((cooldownUntil - now.getTime()) / 1000));

  const attemptUnlock = async (candidatePin) => {
    if (verifying) return;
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
          setErrorMsg('5 incorrect attempts. Bench unlock paused for 15 seconds.');
        } else {
          setErrorMsg(`Incorrect 6-digit Bench Key (${nextFails}/5 attempts).`);
        }
      }
    } finally {
      setVerifying(false);
    }
  };

  const handleDigitInput = (idx, raw) => {
    const clean = raw.replace(/\D/g, '');
    setErrorMsg('');
    const digits = Array.from({ length: 6 }, (_, i) => pin[i] || '');

    if (!clean) {
      digits[idx] = '';
      setPin(digits.join(''));
      return;
    }

    if (clean.length > 1) {
      const pasted = clean.slice(0, 6);
      setPin(pasted);
      if (pasted.length === 6) {
        attemptUnlock(pasted);
      } else {
        boxRefs.current[Math.min(pasted.length, 5)]?.focus();
      }
      return;
    }

    digits[idx] = clean;
    const nextPin = digits.join('');
    setPin(nextPin);
    if (idx < 5) {
      boxRefs.current[idx + 1]?.focus();
    } else if (nextPin.length === 6) {
      attemptUnlock(nextPin);
    }
  };

  const handleKeyDown = (idx, e) => {
    if (e.key === 'Backspace') {
      const digits = Array.from({ length: 6 }, (_, i) => pin[i] || '');
      if (digits[idx]) {
        digits[idx] = '';
        setPin(digits.join(''));
      } else if (idx > 0) {
        digits[idx - 1] = '';
        setPin(digits.join(''));
        boxRefs.current[idx - 1]?.focus();
      }
      e.preventDefault();
    } else if (e.key === 'Enter' && pin.length === 6) {
      e.preventDefault();
      attemptUnlock(pin);
    }
  };

  const handleKeypadPress = (digit) => {
    setErrorMsg('');
    if (pin.length >= 6) return;
    const nextPin = `${pin}${digit}`;
    setPin(nextPin);
    if (nextPin.length === 6) {
      attemptUnlock(nextPin);
    }
  };

  const handleKeypadBackspace = () => {
    setErrorMsg('');
    setPin((prev) => prev.slice(0, -1));
  };

  const formattedTime = now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  const formattedDate = now.toLocaleDateString([], { weekday: 'long', month: 'short', day: 'numeric' });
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
      aria-label="MOLQEN OS Bench Lock Screensaver"
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 45000,
        background:
          'radial-gradient(circle at 20% 20%, rgba(16, 185, 129, 0.16) 0%, transparent 45%), radial-gradient(circle at 80% 80%, rgba(14, 165, 233, 0.14) 0%, transparent 50%), linear-gradient(155deg, #041311 0%, #07221d 50%, #081521 100%)',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '24px',
        overflowY: 'auto',
        fontFamily: '-apple-system, BlinkMacSystemFont, "Inter", "Segoe UI", Roboto, sans-serif'
      }}
    >
      {/* Floating Ambient Screensaver Rings */}
      <div
        style={{
          position: 'fixed',
          width: '520px',
          height: '520px',
          borderRadius: '50%',
          border: '1px solid rgba(52, 211, 153, 0.12)',
          animation: 'molqenScreensaverFloat 14s ease-in-out infinite',
          pointerEvents: 'none'
        }}
      />
      <div
        style={{
          position: 'fixed',
          width: '360px',
          height: '360px',
          borderRadius: '50%',
          border: '1px dashed rgba(45, 212, 191, 0.15)',
          animation: 'molqenScreensaverSpin 42s linear infinite',
          pointerEvents: 'none'
        }}
      />

      {/* Top Screensaver Clock & Workspace Banner */}
      <div style={{ textAlign: 'center', marginBottom: '26px', position: 'relative', zIndex: 2 }}>
        <div
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: '8px',
            padding: '5px 14px',
            borderRadius: '999px',
            background: 'rgba(16, 185, 129, 0.12)',
            border: '1px solid rgba(52, 211, 153, 0.3)',
            color: '#6EE7B7',
            fontSize: '11px',
            fontWeight: '700',
            letterSpacing: '0.06em',
            textTransform: 'uppercase',
            marginBottom: '14px'
          }}
        >
          <span
            style={{
              width: '7px',
              height: '7px',
              borderRadius: '50%',
              background: '#34D399',
              boxShadow: '0 0 10px #34D399'
            }}
          />
          <span>
            {lockReason === 'manual'
              ? 'Bench Locked Manually • Session Protected'
              : '5-Min Idle Screensaver Active • Session Preserved'}
          </span>
        </div>

        <div
          style={{
            fontSize: '54px',
            fontWeight: '700',
            color: '#F8FAFC',
            letterSpacing: '-0.03em',
            lineHeight: 1.05,
            fontVariantNumeric: 'tabular-nums'
          }}
        >
          {formattedTime}
        </div>
        <div style={{ fontSize: '13.5px', color: '#94A3B8', marginTop: '6px', fontWeight: '500' }}>
          {formattedDate} • {currentLab?.name || 'MOLQEN OS Workbench'}
        </div>
      </div>

      {/* Central Bench Key Unlock Card */}
      <div
        style={{
          position: 'relative',
          zIndex: 2,
          width: '100%',
          maxWidth: '410px',
          background: 'rgba(255, 255, 255, 0.06)',
          backdropFilter: 'blur(20px)',
          WebkitBackdropFilter: 'blur(20px)',
          border: '1px solid rgba(255, 255, 255, 0.14)',
          borderRadius: '22px',
          padding: '26px 26px 22px 26px',
          boxShadow: '0 24px 60px rgba(0, 0, 0, 0.45)',
          color: '#F8FAFC'
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '18px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
            <div
              style={{
                width: '40px',
                height: '40px',
                borderRadius: '12px',
                background: 'linear-gradient(135deg, #0D9488 0%, #059669 100%)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                fontSize: '18px',
                boxShadow: '0 6px 16px rgba(16, 185, 129, 0.35)'
              }}
            >
              🔒
            </div>
            <div>
              <div style={{ fontSize: '14.5px', fontWeight: '700', color: '#FFFFFF' }}>{researcherName}</div>
              <div style={{ fontSize: '11.5px', color: '#94A3B8' }}>{user?.email}</div>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setShowDigits((prev) => !prev)}
            style={{
              background: 'rgba(255, 255, 255, 0.08)',
              border: '1px solid rgba(255, 255, 255, 0.16)',
              color: '#CBD5E1',
              borderRadius: '8px',
              padding: '4px 10px',
              fontSize: '11px',
              fontWeight: '600',
              cursor: 'pointer'
            }}
          >
            {showDigits ? 'Hide' : 'Show'}
          </button>
        </div>

        <div style={{ fontSize: '12px', color: '#CBD5E1', fontWeight: '600', marginBottom: '10px', textAlign: 'center' }}>
          Enter 6-Digit Bench Key to Resume Workbench
        </div>

        {/* 6 Digit Boxes */}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(6, 1fr)', gap: '8px', marginBottom: '14px' }}>
          {Array.from({ length: 6 }, (_, idx) => (
            <input
              key={idx}
              ref={(el) => {
                boxRefs.current[idx] = el;
              }}
              type={showDigits ? 'text' : 'password'}
              inputMode="numeric"
              maxLength={1}
              value={pin[idx] || ''}
              onChange={(e) => handleDigitInput(idx, e.target.value)}
              onKeyDown={(e) => handleKeyDown(idx, e)}
              aria-label={`Bench Key digit ${idx + 1}`}
              style={{
                height: '48px',
                textAlign: 'center',
                fontSize: '20px',
                fontWeight: '700',
                fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
                borderRadius: '11px',
                border: pin[idx] ? '1.5px solid #34D399' : '1px solid rgba(255, 255, 255, 0.2)',
                background: 'rgba(15, 23, 42, 0.55)',
                color: '#FFFFFF',
                outline: 'none'
              }}
            />
          ))}
        </div>

        {errorMsg && (
          <div
            style={{
              background: 'rgba(225, 29, 72, 0.16)',
              border: '1px solid rgba(251, 113, 133, 0.35)',
              color: '#FECDD3',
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

        {/* Touch-friendly 0-9 Keypad for Lab Gloves / Tablets */}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '8px', marginBottom: '14px' }}>
          {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((d) => (
            <button
              key={d}
              type="button"
              onClick={() => handleKeypadPress(d)}
              style={keypadBtnStyle}
            >
              {d}
            </button>
          ))}
          <button
            type="button"
            onClick={() => {
              setPin('');
              setErrorMsg('');
            }}
            style={{ ...keypadBtnStyle, fontSize: '11.5px', color: '#94A3B8' }}
          >
            Clear
          </button>
          <button type="button" onClick={() => handleKeypadPress('0')} style={keypadBtnStyle}>
            0
          </button>
          <button
            type="button"
            onClick={handleKeypadBackspace}
            style={{ ...keypadBtnStyle, fontSize: '13px', color: '#94A3B8' }}
          >
            ⌫
          </button>
        </div>

        <button
          type="button"
          onClick={() => attemptUnlock(pin)}
          disabled={verifying || pin.length < 6 || remainingCooldownSec > 0}
          style={{
            width: '100%',
            padding: '11px',
            borderRadius: '11px',
            border: 'none',
            background:
              pin.length === 6 && remainingCooldownSec === 0
                ? 'linear-gradient(135deg, #10B981 0%, #059669 100%)'
                : 'rgba(255, 255, 255, 0.1)',
            color: pin.length === 6 ? '#FFFFFF' : '#94A3B8',
            fontSize: '13px',
            fontWeight: '700',
            cursor: pin.length === 6 ? 'pointer' : 'not-allowed',
            marginBottom: '12px'
          }}
        >
          {verifying
            ? 'Verifying Bench Key...'
            : remainingCooldownSec > 0
              ? `Locked (${remainingCooldownSec}s)`
              : 'Unlock Workbench →'}
        </button>

        <div style={{ textAlign: 'center', fontSize: '11.5px', color: '#94A3B8' }}>
          Forgot your Bench Key or switching user?{' '}
          <button
            type="button"
            onClick={onSignOut}
            style={{
              background: 'transparent',
              border: 'none',
              color: '#6EE7B7',
              fontWeight: '600',
              cursor: 'pointer',
              textDecoration: 'underline',
              padding: 0,
              fontSize: '11.5px'
            }}
          >
            Sign out & re-authenticate
          </button>
        </div>
      </div>

      <style>{`
        @keyframes molqenScreensaverFloat {
          0%, 100% { transform: scale(1) translateY(0px); opacity: 0.7; }
          50% { transform: scale(1.06) translateY(-10px); opacity: 1; }
        }
        @keyframes molqenScreensaverSpin {
          from { transform: rotate(0deg); }
          to { transform: rotate(360deg); }
        }
      `}</style>
    </div>
  );
}

const keypadBtnStyle = {
  height: '40px',
  borderRadius: '10px',
  border: '1px solid rgba(255, 255, 255, 0.1)',
  background: 'rgba(255, 255, 255, 0.06)',
  color: '#F8FAFC',
  fontSize: '15px',
  fontWeight: '700',
  cursor: 'pointer',
  fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace'
};
