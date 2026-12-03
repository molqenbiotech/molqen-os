import { useState, useRef } from 'react';
import { db, googleProvider } from '../firebase';
import {
  EmailAuthProvider,
  linkWithCredential,
  updatePassword,
  updateProfile,
  reauthenticateWithPopup,
  reauthenticateWithCredential
} from 'firebase/auth';
import { doc, setDoc, serverTimestamp } from 'firebase/firestore';

const DEGREE_OPTIONS = [
  'B.Tech Biotechnology',
  'B.Sc. / M.Sc. Biotechnology',
  'M.Sc. Bioinformatics',
  'Ph.D. Scholar',
  'Postdoctoral Fellow',
  'Principal Investigator / Faculty',
  'Industry Researcher',
  'Other (Custom)'
];

const COUNTRY_CODES = ['+91', '+1', '+44', '+65', '+49', '+61', '+81', '+33', '+971'];

const SUGGESTED_KEYWORDS = [
  'CRISPR',
  'Molecular Docking',
  'ELISA',
  'Metabolic Modeling',
  'PCR / qPCR',
  'Western Blot',
  'Protein Purification',
  'NGS / RNA-Seq'
];

const WEAK_PINS = new Set([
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
 * Validates that a PIN is strictly 6 digits (0-9) and not a weak sequential/repeating pattern.
 */
function validateSixDigitPin(pin) {
  if (!/^\d{6}$/.test(pin)) {
    return { valid: false, message: 'Password must contain exactly 6 numeric digits (0–9 only).' };
  }
  if (/^(\d)\1{5}$/.test(pin) || WEAK_PINS.has(pin)) {
    return {
      valid: false,
      message: 'Weak PIN rejected: avoid repeating (e.g. 111111) or sequential digits (e.g. 123456, 654321).'
    };
  }
  return { valid: true, message: '' };
}

/**
 * Reusable 6-box auto-advancing numeric PIN input component with paste & visibility toggle.
 */
function SixDigitPinBoxes({ label, value, onChange, showPin, onToggleShow, idPrefix, autoFocus = false }) {
  const inputRefs = useRef([]);
  const digits = Array.from({ length: 6 }, (_, idx) => value[idx] || '');

  const handleDigitChange = (idx, raw) => {
    const clean = raw.replace(/\D/g, '');
    if (!clean) {
      const next = digits.map((d, i) => (i === idx ? '' : d)).join('');
      onChange(next);
      return;
    }

    // Handle multi-digit paste/autofill
    if (clean.length > 1) {
      const pasted = clean.slice(0, 6);
      onChange(pasted);
      const focusTarget = Math.min(pasted.length, 5);
      inputRefs.current[focusTarget]?.focus();
      return;
    }

    const updated = [...digits];
    updated[idx] = clean[0];
    onChange(updated.join(''));
    if (idx < 5) {
      inputRefs.current[idx + 1]?.focus();
    }
  };

  const handleKeyDown = (idx, e) => {
    if (e.key === 'Backspace') {
      if (!digits[idx] && idx > 0) {
        const updated = [...digits];
        updated[idx - 1] = '';
        onChange(updated.join(''));
        inputRefs.current[idx - 1]?.focus();
      } else {
        const updated = [...digits];
        updated[idx] = '';
        onChange(updated.join(''));
      }
    } else if (e.key === 'ArrowLeft' && idx > 0) {
      inputRefs.current[idx - 1]?.focus();
    } else if (e.key === 'ArrowRight' && idx < 5) {
      inputRefs.current[idx + 1]?.focus();
    }
  };

  const handlePaste = (e) => {
    e.preventDefault();
    const text = (e.clipboardData?.getData('text') || '').replace(/\D/g, '').slice(0, 6);
    if (text) {
      onChange(text);
      inputRefs.current[Math.min(text.length, 5)]?.focus();
    }
  };

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
        <label style={labelStyle}>
          {label} <span style={{ color: '#f87171' }}>*</span>
        </label>
        <button
          type="button"
          onClick={onToggleShow}
          style={{
            background: 'rgba(148, 163, 184, 0.14)',
            border: '1px solid rgba(148, 163, 184, 0.25)',
            color: '#cbd5e1',
            borderRadius: '6px',
            padding: '3px 9px',
            fontSize: '11px',
            fontWeight: '600',
            cursor: 'pointer'
          }}
        >
          {showPin ? '🙈 Hide PIN' : '👁️ Show PIN'}
        </button>
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(6, 1fr)', gap: '8px' }} onPaste={handlePaste}>
        {digits.map((digit, idx) => (
          <input
            key={`${idPrefix}-${idx}`}
            ref={(el) => { inputRefs.current[idx] = el; }}
            type={showPin ? 'text' : 'password'}
            inputMode="numeric"
            pattern="\d*"
            maxLength={6}
            autoFocus={autoFocus && idx === 0}
            aria-label={`${label} digit ${idx + 1}`}
            value={digit}
            onChange={(e) => handleDigitChange(idx, e.target.value)}
            onKeyDown={(e) => handleKeyDown(idx, e)}
            className="molqen-pin-box"
            style={{
              width: '100%',
              height: '48px',
              textAlign: 'center',
              fontSize: '20px',
              fontWeight: '800',
              fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
              color: '#f8fafc',
              background: digit ? 'rgba(16, 185, 129, 0.14)' : 'rgba(15, 23, 42, 0.72)',
              border: digit ? '1.5px solid #10b981' : '1px solid rgba(148, 163, 184, 0.28)',
              borderRadius: '10px',
              outline: 'none',
              boxSizing: 'border-box',
              transition: 'all 0.15s ease'
            }}
          />
        ))}
      </div>
    </div>
  );
}

export default function StudentOnboardingModal({
  user,
  existingProfile = null,
  isEditMode = false,
  onComplete,
  onClose,
  onSignOut
}) {
  const initialFullName = existingProfile?.fullLegalName || existingProfile?.displayName || user?.displayName || '';
  const initialBenchName = existingProfile?.benchName || existingProfile?.displayName || initialFullName;

  const existingDegree = existingProfile?.degreeProgram || 'B.Tech Biotechnology';
  const isPresetDegree = DEGREE_OPTIONS.slice(0, -1).includes(existingDegree);

  // Section A: Personal & Identity Details
  const [fullLegalName, setFullLegalName] = useState(initialFullName);
  const [benchName, setBenchName] = useState(initialBenchName);
  const [benchEditedManually, setBenchEditedManually] = useState(Boolean(existingProfile?.benchName));
  const [dateOfBirth, setDateOfBirth] = useState(existingProfile?.dateOfBirth || '');
  const [gender, setGender] = useState(existingProfile?.gender || '');
  const [countryCode, setCountryCode] = useState(existingProfile?.countryCode || '+91');
  const [phoneNumber, setPhoneNumber] = useState(existingProfile?.phoneNumber || '');
  const [secondaryEmail, setSecondaryEmail] = useState(existingProfile?.secondaryEmail || '');

  // Section B: Academic & Institutional Details
  const [universityName, setUniversityName] = useState(existingProfile?.universityName || existingProfile?.institution || '');
  const [department, setDepartment] = useState(existingProfile?.department || '');
  const [degreeSelection, setDegreeSelection] = useState(isPresetDegree ? existingDegree : 'Other (Custom)');
  const [customDegree, setCustomDegree] = useState(isPresetDegree ? '' : existingDegree);
  const [specialization, setSpecialization] = useState(existingProfile?.specialization || existingProfile?.researchField || '');
  const [semesterYear, setSemesterYear] = useState(existingProfile?.semesterYear || '');
  const [graduationYear, setGraduationYear] = useState(existingProfile?.graduationYear || '');
  const [enrollmentId, setEnrollmentId] = useState(existingProfile?.enrollmentId || '');

  // Section C: Laboratory & Research Context
  const [assignedLabName, setAssignedLabName] = useState(existingProfile?.assignedLabName || '');
  const [supervisorName, setSupervisorName] = useState(existingProfile?.supervisorName || '');
  const [supervisorEmail, setSupervisorEmail] = useState(existingProfile?.supervisorEmail || '');
  const [biosafetyLevel, setBiosafetyLevel] = useState(existingProfile?.biosafetyLevel || 'BSL-1');
  const [keywords, setKeywords] = useState(
    Array.isArray(existingProfile?.researchKeywords) ? existingProfile.researchKeywords : []
  );
  const [keywordInput, setKeywordInput] = useState('');
  const [orcidId, setOrcidId] = useState(existingProfile?.orcidId || '');
  const [profileUrl, setProfileUrl] = useState(existingProfile?.profileUrl || '');

  // Section D: Mandatory 6-Digit Numeric Password (PIN)
  const hasExistingPin = Boolean(existingProfile?.hasNumericPin);
  const [shouldUpdatePin, setShouldUpdatePin] = useState(!isEditMode || !hasExistingPin);
  const [pinValue, setPinValue] = useState('');
  const [confirmPinValue, setConfirmPinValue] = useState('');
  const [showPin, setShowPin] = useState(false);

  // Submission & Recent-Login Re-auth state
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [needsRecentLogin, setNeedsRecentLogin] = useState(false);
  const [reauthPassword, setReauthPassword] = useState('');

  const handleFullLegalNameChange = (val) => {
    setFullLegalName(val);
    if (!benchEditedManually) {
      setBenchName(val);
    }
  };

  const handleAddKeyword = (rawTag) => {
    const clean = (rawTag || keywordInput).trim();
    if (!clean) return;
    if (!keywords.some((k) => k.toLowerCase() === clean.toLowerCase())) {
      setKeywords((prev) => [...prev, clean]);
    }
    if (!rawTag) setKeywordInput('');
  };

  const handleRemoveKeyword = (tag) => {
    setKeywords((prev) => prev.filter((k) => k !== tag));
  };

  const formatOrcidInput = (raw) => {
    const clean = raw.replace(/[^0-9Xx]/g, '').toUpperCase().slice(0, 16);
    const parts = clean.match(/.{1,4}/g) || [];
    return parts.join('-');
  };

  const resolvedDegreeProgram =
    degreeSelection === 'Other (Custom)' ? customDegree.trim() : degreeSelection;

  const pinValidation = shouldUpdatePin ? validateSixDigitPin(pinValue) : { valid: true, message: '' };
  const pinsMatch = !shouldUpdatePin || (pinValue.length === 6 && pinValue === confirmPinValue);

  const hasPasswordProvider = Boolean(
    user?.providerData?.some((p) => p?.providerId === 'password')
  );
  const hasGoogleProvider = Boolean(
    user?.providerData?.some((p) => p?.providerId === 'google.com')
  );

  const applyPinCredentialToAuth = async () => {
    if (!shouldUpdatePin) return;
    if (!user?.email) {
      throw new Error('Authenticated user email is required to set a numeric login PIN.');
    }

    if (!hasPasswordProvider) {
      try {
        const cred = EmailAuthProvider.credential(user.email, pinValue);
        await linkWithCredential(user, cred);
      } catch (linkErr) {
        if (linkErr?.code === 'auth/provider-already-linked' || linkErr?.code === 'auth/credential-already-in-use') {
          await updatePassword(user, pinValue);
        } else {
          throw linkErr;
        }
      }
    } else {
      await updatePassword(user, pinValue);
    }
  };

  const handleGoogleReauthAndSave = async () => {
    setErrorMsg('');
    setSubmitting(true);
    try {
      await reauthenticateWithPopup(user, googleProvider);
      setNeedsRecentLogin(false);
      await executeSave();
    } catch (err) {
      setErrorMsg(err?.message || 'Re-authentication with Google failed.');
      setSubmitting(false);
    }
  };

  const handlePasswordReauthAndSave = async () => {
    if (!reauthPassword) {
      setErrorMsg('Please enter your previous password to verify your identity.');
      return;
    }
    setErrorMsg('');
    setSubmitting(true);
    try {
      const cred = EmailAuthProvider.credential(user.email, reauthPassword);
      await reauthenticateWithCredential(user, cred);
      setNeedsRecentLogin(false);
      setReauthPassword('');
      await executeSave();
    } catch (err) {
      setErrorMsg('Verification failed: ' + (err?.message || 'Check your previous password.'));
      setSubmitting(false);
    }
  };

  const executeSave = async () => {
    setErrorMsg('');

    // Validate required academic fields
    if (!fullLegalName.trim()) {
      setErrorMsg('Full Legal Name is required.');
      return;
    }
    if (!universityName.trim()) {
      setErrorMsg('University / Institute Name is required.');
      return;
    }
    if (degreeSelection === 'Other (Custom)' && !customDegree.trim()) {
      setErrorMsg('Please specify your custom Degree / Program.');
      return;
    }
    if (orcidId && !/^\d{4}-\d{4}-\d{4}-\d{3}[\dX]$/.test(orcidId)) {
      setErrorMsg('ORCID iD must follow 0000-0000-0000-0000 format (or leave blank).');
      return;
    }

    // Validate 6-digit PIN if required / enabled
    if (shouldUpdatePin) {
      const check = validateSixDigitPin(pinValue);
      if (!check.valid) {
        setErrorMsg(check.message);
        return;
      }
      if (pinValue !== confirmPinValue) {
        setErrorMsg('PIN confirmation does not match. Both 6-digit fields must be identical.');
        return;
      }
    }

    setSubmitting(true);

    try {
      // 1. Apply 6-digit numeric password to Firebase Auth (never saved in plaintext to Firestore)
      if (shouldUpdatePin) {
        try {
          await applyPinCredentialToAuth();
        } catch (authErr) {
          if (authErr?.code === 'auth/requires-recent-login') {
            setNeedsRecentLogin(true);
            setErrorMsg(
              'Security verification required: please re-verify your current session below to apply your new 6-digit login PIN.'
            );
            setSubmitting(false);
            return;
          }
          throw authErr;
        }
      }

      // 2. Sync display name on Firebase Auth user
      const finalBenchName = benchName.trim() || fullLegalName.trim();
      try {
        await updateProfile(user, { displayName: finalBenchName });
      } catch (profErr) {
        console.warn('Auth displayName sync notice:', profErr);
      }

      // 3. Persist academic profile + PIN metadata (ZERO plaintext PIN) to Firestore users/{uid}
      const profilePayload = {
        uid: user.uid,
        email: user.email || '',
        fullLegalName: fullLegalName.trim(),
        benchName: finalBenchName,
        displayName: finalBenchName,
        dateOfBirth: dateOfBirth || '',
        gender: gender || '',
        countryCode,
        phoneNumber: phoneNumber.replace(/[^\d\s-]/g, '').trim(),
        secondaryEmail: secondaryEmail.trim(),
        universityName: universityName.trim(),
        institution: universityName.trim(),
        department: department.trim(),
        degreeProgram: resolvedDegreeProgram || 'Research Scholar',
        role: resolvedDegreeProgram || 'Research Scholar',
        specialization: specialization.trim(),
        researchField: specialization.trim(),
        semesterYear: semesterYear.trim(),
        graduationYear: graduationYear.trim(),
        enrollmentId: enrollmentId.trim(),
        assignedLabName: assignedLabName.trim(),
        supervisorName: supervisorName.trim(),
        supervisorEmail: supervisorEmail.trim(),
        biosafetyLevel,
        researchKeywords: keywords,
        orcidId: orcidId.trim(),
        profileUrl: profileUrl.trim(),
        profileCompleted: true,
        hasNumericPin: shouldUpdatePin ? true : hasExistingPin,
        ...(shouldUpdatePin ? { pinUpdatedAt: serverTimestamp() } : {}),
        updatedAt: serverTimestamp()
      };

      await setDoc(doc(db, 'users', user.uid), profilePayload, { merge: true });

      if (onComplete) {
        onComplete(profilePayload);
      }
    } catch (err) {
      console.error('Onboarding save error:', err);
      setErrorMsg(err?.message || 'Unable to save researcher profile. Please try again.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    await executeSave();
  };

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 35000,
        background: 'radial-gradient(circle at 20% 20%, rgba(16, 185, 129, 0.18) 0%, #071917 55%, #040d0c 100%)',
        backdropFilter: 'blur(18px)',
        WebkitBackdropFilter: 'blur(18px)',
        overflowY: 'auto',
        padding: '28px 16px 48px 16px',
        fontFamily: '-apple-system, BlinkMacSystemFont, "Inter", "Segoe UI", Roboto, sans-serif',
        color: '#f8fafc'
      }}
    >
      <div style={{ maxWidth: '880px', margin: '0 auto' }}>
        {/* Header Bar */}
        <div
          style={{
            background: 'rgba(15, 23, 42, 0.72)',
            border: '1px solid rgba(52, 211, 153, 0.24)',
            borderRadius: '20px',
            padding: '22px 26px',
            marginBottom: '20px',
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '14px',
            boxShadow: '0 20px 45px -15px rgba(0, 0, 0, 0.5)'
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '14px' }}>
            <div
              style={{
                width: '48px',
                height: '48px',
                borderRadius: '14px',
                background: 'linear-gradient(135deg, #10b981 0%, #0d9488 100%)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                fontSize: '24px',
                boxShadow: '0 8px 20px rgba(16, 185, 129, 0.35)'
              }}
            >
              🧬
            </div>
            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                <h1 style={{ margin: 0, fontSize: '20px', fontWeight: '800', color: '#ffffff', letterSpacing: '-0.02em' }}>
                  {isEditMode ? 'Researcher Profile & Security PIN' : 'Complete Your MOLQEN Researcher Identity'}
                </h1>
                <span
                  style={{
                    fontSize: '10px',
                    fontWeight: '800',
                    padding: '3px 9px',
                    borderRadius: '20px',
                    background: 'rgba(16, 185, 129, 0.16)',
                    color: '#34d399',
                    border: '1px solid rgba(52, 211, 153, 0.35)'
                  }}
                >
                  {isEditMode ? 'PROFILE SETTINGS' : 'MANDATORY ONBOARDING'}
                </span>
              </div>
              <p style={{ margin: '4px 0 0 0', fontSize: '12.5px', color: '#94a3b8' }}>
                Authenticated as <strong style={{ color: '#e2e8f0' }}>{user?.email}</strong> • Required for GLP sign-offs & fast 6-digit bench login
              </p>
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            {isEditMode && onClose && (
              <button
                type="button"
                onClick={onClose}
                style={{
                  background: 'rgba(148, 163, 184, 0.14)',
                  border: '1px solid rgba(148, 163, 184, 0.28)',
                  color: '#e2e8f0',
                  borderRadius: '10px',
                  padding: '8px 14px',
                  fontSize: '12px',
                  fontWeight: '700',
                  cursor: 'pointer'
                }}
              >
                ← Back to Bench
              </button>
            )}
            {onSignOut && (
              <button
                type="button"
                onClick={onSignOut}
                style={{
                  background: 'rgba(239, 68, 68, 0.14)',
                  border: '1px solid rgba(248, 113, 113, 0.35)',
                  color: '#fca5a5',
                  borderRadius: '10px',
                  padding: '8px 14px',
                  fontSize: '12px',
                  fontWeight: '700',
                  cursor: 'pointer'
                }}
              >
                Switch Account
              </button>
            )}
          </div>
        </div>

        {/* Form Body */}
        <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: '18px' }}>
          {/* Global Error / Re-Auth Callout */}
          {errorMsg && (
            <div
              style={{
                background: 'rgba(127, 29, 29, 0.72)',
                border: '1px solid rgba(248, 113, 113, 0.5)',
                borderRadius: '14px',
                padding: '14px 18px',
                color: '#fecaca',
                fontSize: '13px',
                lineHeight: '1.5'
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', fontWeight: '700' }}>
                <span>⚠️</span>
                <span>{errorMsg}</span>
              </div>

              {needsRecentLogin && (
                <div style={{ marginTop: '12px', paddingTop: '12px', borderTop: '1px solid rgba(248, 113, 113, 0.25)', display: 'flex', flexWrap: 'wrap', gap: '10px', alignItems: 'center' }}>
                  {hasGoogleProvider && (
                    <button
                      type="button"
                      onClick={handleGoogleReauthAndSave}
                      disabled={submitting}
                      style={{
                        background: '#ffffff',
                        color: '#0f172a',
                        border: 'none',
                        borderRadius: '8px',
                        padding: '8px 14px',
                        fontSize: '12px',
                        fontWeight: '700',
                        cursor: 'pointer'
                      }}
                    >
                      Re-verify with Google & Save PIN
                    </button>
                  )}
                  {hasPasswordProvider && (
                    <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flex: 1, minWidth: '240px' }}>
                      <input
                        type="password"
                        placeholder="Enter current password to verify"
                        value={reauthPassword}
                        onChange={(e) => setReauthPassword(e.target.value)}
                        style={{ ...inputStyle, flex: 1, padding: '8px 12px', height: '36px' }}
                      />
                      <button
                        type="button"
                        onClick={handlePasswordReauthAndSave}
                        disabled={submitting}
                        style={{
                          background: '#10b981',
                          color: '#042f2e',
                          border: 'none',
                          borderRadius: '8px',
                          padding: '8px 14px',
                          fontSize: '12px',
                          fontWeight: '700',
                          cursor: 'pointer',
                          whiteSpace: 'nowrap'
                        }}
                      >
                        Verify & Save
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* SECTION A: PERSONAL & IDENTITY DETAILS */}
          <section style={cardStyle}>
            <div style={sectionHeaderStyle}>
              <span style={sectionBadgeStyle}>SECTION A</span>
              <div>
                <h2 style={sectionTitleStyle}>Personal & Identity Details</h2>
                <p style={sectionSubtitleStyle}>Used on electronic lab notebook signatures, audit logs, and custody handovers.</p>
              </div>
            </div>

            <div style={gridTwoCol}>
              <div>
                <label style={labelStyle}>
                  Full Legal Name <span style={{ color: '#f87171' }}>*</span>
                </label>
                <input
                  type="text"
                  required
                  placeholder="e.g. Piyush Kumar Mandal"
                  value={fullLegalName}
                  onChange={(e) => handleFullLegalNameChange(e.target.value)}
                  className="molqen-onboard-input"
                  style={inputStyle}
                />
              </div>

              <div>
                <label style={labelStyle}>Display / Bench Name</label>
                <input
                  type="text"
                  placeholder="Shown in active lab presence & chat"
                  value={benchName}
                  onChange={(e) => {
                    setBenchEditedManually(true);
                    setBenchName(e.target.value);
                  }}
                  className="molqen-onboard-input"
                  style={inputStyle}
                />
                <span style={helperStyle}>Auto-filled from legal name; editable anytime.</span>
              </div>

              <div>
                <label style={labelStyle}>Date of Birth (Optional)</label>
                <input
                  type="date"
                  value={dateOfBirth}
                  onChange={(e) => setDateOfBirth(e.target.value)}
                  className="molqen-onboard-input"
                  style={inputStyle}
                />
              </div>

              <div>
                <label style={labelStyle}>Gender (Optional)</label>
                <select
                  value={gender}
                  onChange={(e) => setGender(e.target.value)}
                  className="molqen-onboard-input"
                  style={inputStyle}
                >
                  <option value="">Prefer not to say</option>
                  <option value="Female">Female</option>
                  <option value="Male">Male</option>
                  <option value="Non-binary">Non-binary</option>
                  <option value="Other">Other</option>
                </select>
              </div>

              <div>
                <label style={labelStyle}>Contact Phone Number</label>
                <div style={{ display: 'flex', gap: '8px' }}>
                  <select
                    value={countryCode}
                    onChange={(e) => setCountryCode(e.target.value)}
                    style={{ ...inputStyle, width: '92px', flexShrink: 0 }}
                  >
                    {COUNTRY_CODES.map((c) => (
                      <option key={c} value={c}>{c}</option>
                    ))}
                  </select>
                  <input
                    type="tel"
                    placeholder="98765 43210"
                    value={phoneNumber}
                    onChange={(e) => setPhoneNumber(e.target.value.replace(/[^\d\s-]/g, ''))}
                    className="molqen-onboard-input"
                    style={{ ...inputStyle, flex: 1 }}
                  />
                </div>
              </div>

              <div>
                <label style={labelStyle}>Institutional / University Email (Verified)</label>
                <input
                  type="email"
                  readOnly
                  value={user?.email || ''}
                  style={{ ...inputStyle, background: 'rgba(15, 23, 42, 0.45)', color: '#94a3b8', cursor: 'not-allowed' }}
                />
              </div>

              <div style={{ gridColumn: '1 / -1' }}>
                <label style={labelStyle}>Secondary Backup Email (Optional)</label>
                <input
                  type="email"
                  placeholder="personal.backup@domain.com"
                  value={secondaryEmail}
                  onChange={(e) => setSecondaryEmail(e.target.value)}
                  className="molqen-onboard-input"
                  style={inputStyle}
                />
              </div>
            </div>
          </section>

          {/* SECTION B: ACADEMIC & INSTITUTIONAL DETAILS */}
          <section style={cardStyle}>
            <div style={sectionHeaderStyle}>
              <span style={sectionBadgeStyle}>SECTION B</span>
              <div>
                <h2 style={sectionTitleStyle}>Academic & Institutional Details</h2>
                <p style={sectionSubtitleStyle}>Affiliated university, degree track, cohort year, and enrollment credentials.</p>
              </div>
            </div>

            <div style={gridTwoCol}>
              <div>
                <label style={labelStyle}>
                  University / Institute Name <span style={{ color: '#f87171' }}>*</span>
                </label>
                <input
                  type="text"
                  required
                  placeholder="e.g. Amity University / IISER Kolkata"
                  value={universityName}
                  onChange={(e) => setUniversityName(e.target.value)}
                  className="molqen-onboard-input"
                  style={inputStyle}
                />
              </div>

              <div>
                <label style={labelStyle}>Department / School</label>
                <input
                  type="text"
                  placeholder="e.g. Amity Institute of Biotechnology"
                  value={department}
                  onChange={(e) => setDepartment(e.target.value)}
                  className="molqen-onboard-input"
                  style={inputStyle}
                />
              </div>

              <div>
                <label style={labelStyle}>Degree & Course / Program</label>
                <select
                  value={degreeSelection}
                  onChange={(e) => setDegreeSelection(e.target.value)}
                  className="molqen-onboard-input"
                  style={inputStyle}
                >
                  {DEGREE_OPTIONS.map((opt) => (
                    <option key={opt} value={opt}>{opt}</option>
                  ))}
                </select>
              </div>

              {degreeSelection === 'Other (Custom)' ? (
                <div>
                  <label style={labelStyle}>
                    Specify Custom Degree / Program <span style={{ color: '#f87171' }}>*</span>
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="e.g. Integrated M.Sc. Life Sciences"
                    value={customDegree}
                    onChange={(e) => setCustomDegree(e.target.value)}
                    className="molqen-onboard-input"
                    style={inputStyle}
                  />
                </div>
              ) : (
                <div>
                  <label style={labelStyle}>Specialization / Major</label>
                  <input
                    type="text"
                    placeholder="e.g. Molecular Biology, Computational Biology"
                    value={specialization}
                    onChange={(e) => setSpecialization(e.target.value)}
                    className="molqen-onboard-input"
                    style={inputStyle}
                  />
                </div>
              )}

              {degreeSelection === 'Other (Custom)' && (
                <div style={{ gridColumn: '1 / -1' }}>
                  <label style={labelStyle}>Specialization / Major</label>
                  <input
                    type="text"
                    placeholder="e.g. Molecular Biology, Computational Biology, Bioprocess Engineering, Microbiology"
                    value={specialization}
                    onChange={(e) => setSpecialization(e.target.value)}
                    className="molqen-onboard-input"
                    style={inputStyle}
                  />
                </div>
              )}

              <div>
                <label style={labelStyle}>Current Semester / Academic Year</label>
                <input
                  type="text"
                  placeholder="e.g. Semester 6 / Year 3"
                  value={semesterYear}
                  onChange={(e) => setSemesterYear(e.target.value)}
                  className="molqen-onboard-input"
                  style={inputStyle}
                />
              </div>

              <div>
                <label style={labelStyle}>Expected Graduation Year</label>
                <input
                  type="text"
                  inputMode="numeric"
                  maxLength={4}
                  placeholder="e.g. 2027"
                  value={graduationYear}
                  onChange={(e) => setGraduationYear(e.target.value.replace(/\D/g, '').slice(0, 4))}
                  className="molqen-onboard-input"
                  style={inputStyle}
                />
              </div>

              <div style={{ gridColumn: '1 / -1' }}>
                <label style={labelStyle}>Student Enrollment / Roll Number / Employee ID</label>
                <input
                  type="text"
                  placeholder="e.g. A123456789 or EMP-BIO-042"
                  value={enrollmentId}
                  onChange={(e) => setEnrollmentId(e.target.value)}
                  className="molqen-onboard-input"
                  style={inputStyle}
                />
              </div>
            </div>
          </section>

          {/* SECTION C: LABORATORY & RESEARCH CONTEXT */}
          <section style={cardStyle}>
            <div style={sectionHeaderStyle}>
              <span style={sectionBadgeStyle}>SECTION C</span>
              <div>
                <h2 style={sectionTitleStyle}>Laboratory & Research Context</h2>
                <p style={sectionSubtitleStyle}>Scopes LabMind AI recommendations, biosafety checks, and thesis offboarding metadata.</p>
              </div>
            </div>

            <div style={gridTwoCol}>
              <div>
                <label style={labelStyle}>Assigned Lab / Research Group Name</label>
                <input
                  type="text"
                  placeholder="e.g. Structural Proteomics & Bioprocess Lab"
                  value={assignedLabName}
                  onChange={(e) => setAssignedLabName(e.target.value)}
                  className="molqen-onboard-input"
                  style={inputStyle}
                />
              </div>

              <div>
                <label style={labelStyle}>Biosafety Level Clearance</label>
                <select
                  value={biosafetyLevel}
                  onChange={(e) => setBiosafetyLevel(e.target.value)}
                  className="molqen-onboard-input"
                  style={inputStyle}
                >
                  <option value="BSL-1">BSL-1 (Standard Microbiological Bench)</option>
                  <option value="BSL-2">BSL-2 (Moderate Risk Biohazard & Containment)</option>
                  <option value="In-Silico Only">In-Silico Only (Dry Lab / Computational)</option>
                </select>
              </div>

              <div>
                <label style={labelStyle}>Principal Investigator (PI) / Supervisor Name</label>
                <input
                  type="text"
                  placeholder="e.g. Prof. R. Venkatesh"
                  value={supervisorName}
                  onChange={(e) => setSupervisorName(e.target.value)}
                  className="molqen-onboard-input"
                  style={inputStyle}
                />
              </div>

              <div>
                <label style={labelStyle}>Supervisor Institutional Email</label>
                <input
                  type="email"
                  placeholder="pi@university.edu"
                  value={supervisorEmail}
                  onChange={(e) => setSupervisorEmail(e.target.value)}
                  className="molqen-onboard-input"
                  style={inputStyle}
                />
              </div>

              {/* Research Focus Tags */}
              <div style={{ gridColumn: '1 / -1' }}>
                <label style={labelStyle}>Primary Research Focus / Keywords</label>
                <div style={{ display: 'flex', gap: '8px', marginBottom: '8px' }}>
                  <input
                    type="text"
                    placeholder="Type a keyword (e.g. CRISPR) and press Enter..."
                    value={keywordInput}
                    onChange={(e) => setKeywordInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        handleAddKeyword();
                      }
                    }}
                    className="molqen-onboard-input"
                    style={{ ...inputStyle, flex: 1 }}
                  />
                  <button
                    type="button"
                    onClick={() => handleAddKeyword()}
                    style={{
                      background: 'rgba(16, 185, 129, 0.2)',
                      border: '1px solid rgba(52, 211, 153, 0.45)',
                      color: '#6ee7b7',
                      borderRadius: '10px',
                      padding: '0 16px',
                      fontSize: '12px',
                      fontWeight: '700',
                      cursor: 'pointer',
                      whiteSpace: 'nowrap'
                    }}
                  >
                    + Add Tag
                  </button>
                </div>

                {/* Active Keyword Chips */}
                {keywords.length > 0 && (
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', marginBottom: '8px' }}>
                    {keywords.map((tag) => (
                      <span
                        key={tag}
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '6px',
                          background: 'rgba(16, 185, 129, 0.2)',
                          border: '1px solid rgba(52, 211, 153, 0.45)',
                          color: '#a7f3d0',
                          borderRadius: '20px',
                          padding: '4px 10px',
                          fontSize: '11px',
                          fontWeight: '700'
                        }}
                      >
                        <span>{tag}</span>
                        <button
                          type="button"
                          onClick={() => handleRemoveKeyword(tag)}
                          style={{
                            background: 'transparent',
                            border: 'none',
                            color: '#6ee7b7',
                            cursor: 'pointer',
                            fontSize: '12px',
                            padding: 0,
                            lineHeight: 1
                          }}
                        >
                          ✕
                        </button>
                      </span>
                    ))}
                  </div>
                )}

                {/* Quick Suggest Chips */}
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', alignItems: 'center' }}>
                  <span style={{ fontSize: '11px', color: '#64748b' }}>Quick add:</span>
                  {SUGGESTED_KEYWORDS.filter((s) => !keywords.includes(s)).map((sug) => (
                    <button
                      key={sug}
                      type="button"
                      onClick={() => handleAddKeyword(sug)}
                      style={{
                        background: 'rgba(30, 41, 59, 0.8)',
                        border: '1px dashed rgba(148, 163, 184, 0.3)',
                        color: '#94a3b8',
                        borderRadius: '14px',
                        padding: '3px 9px',
                        fontSize: '10.5px',
                        cursor: 'pointer'
                      }}
                    >
                      + {sug}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label style={labelStyle}>ORCID iD (Optional)</label>
                <input
                  type="text"
                  maxLength={19}
                  placeholder="0000-0000-0000-0000"
                  value={orcidId}
                  onChange={(e) => setOrcidId(formatOrcidInput(e.target.value))}
                  className="molqen-onboard-input"
                  style={{ ...inputStyle, fontFamily: 'monospace' }}
                />
              </div>

              <div>
                <label style={labelStyle}>GitHub / Google Scholar URL (Optional)</label>
                <input
                  type="url"
                  placeholder="https://scholar.google.com/citations?user=..."
                  value={profileUrl}
                  onChange={(e) => setProfileUrl(e.target.value)}
                  className="molqen-onboard-input"
                  style={inputStyle}
                />
              </div>
            </div>
          </section>

          {/* SECTION D: SECURITY & MANDATORY 6-DIGIT NUMERIC PASSWORD (PIN) */}
          <section
            style={{
              ...cardStyle,
              border: '1px solid rgba(16, 185, 129, 0.4)',
              background: 'linear-gradient(145deg, rgba(6, 78, 59, 0.35) 0%, rgba(15, 23, 42, 0.85) 100%)'
            }}
          >
            <div style={{ ...sectionHeaderStyle, justifyContent: 'space-between', flexWrap: 'wrap' }}>
              <div style={{ display: 'flex', alignItems: 'flex-start', gap: '12px' }}>
                <span style={{ ...sectionBadgeStyle, background: 'rgba(16, 185, 129, 0.25)', color: '#6ee7b7' }}>
                  SECURITY CREDENTIALS
                </span>
                <div>
                  <h2 style={sectionTitleStyle}>6-Digit Numeric Bench Password (PIN)</h2>
                  <p style={sectionSubtitleStyle}>
                    Set your numbers-only 6-digit login password for fast, friction-free bench sign-ins via Firebase Auth.
                  </p>
                </div>
              </div>

              {isEditMode && hasExistingPin && (
                <button
                  type="button"
                  onClick={() => {
                    setShouldUpdatePin((prev) => !prev);
                    setPinValue('');
                    setConfirmPinValue('');
                  }}
                  style={{
                    background: shouldUpdatePin ? 'rgba(248, 113, 113, 0.16)' : 'rgba(16, 185, 129, 0.18)',
                    border: `1px solid ${shouldUpdatePin ? 'rgba(248, 113, 113, 0.4)' : 'rgba(52, 211, 153, 0.4)'}`,
                    color: shouldUpdatePin ? '#fca5a5' : '#6ee7b7',
                    borderRadius: '8px',
                    padding: '6px 12px',
                    fontSize: '11.5px',
                    fontWeight: '700',
                    cursor: 'pointer'
                  }}
                >
                  {shouldUpdatePin ? 'Keep Existing PIN' : '🔐 Reset 6-Digit PIN'}
                </button>
              )}
            </div>

            {shouldUpdatePin ? (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '18px' }}>
                <div style={gridTwoCol}>
                  <SixDigitPinBoxes
                    label="Create 6-Digit Numeric Password"
                    value={pinValue}
                    onChange={setPinValue}
                    showPin={showPin}
                    onToggleShow={() => setShowPin((p) => !p)}
                    idPrefix="create-pin"
                  />

                  <SixDigitPinBoxes
                    label="Confirm 6-Digit Numeric Password"
                    value={confirmPinValue}
                    onChange={setConfirmPinValue}
                    showPin={showPin}
                    onToggleShow={() => setShowPin((p) => !p)}
                    idPrefix="confirm-pin"
                  />
                </div>

                {/* Live Validation Rules Feedback */}
                <div
                  style={{
                    background: 'rgba(15, 23, 42, 0.65)',
                    border: '1px solid rgba(148, 163, 184, 0.2)',
                    borderRadius: '10px',
                    padding: '12px 14px',
                    fontSize: '11.5px',
                    display: 'flex',
                    flexWrap: 'wrap',
                    gap: '14px',
                    alignItems: 'center'
                  }}
                >
                  <span style={{ color: /^\d{6}$/.test(pinValue) ? '#34d399' : '#94a3b8', fontWeight: '600' }}>
                    {/^\d{6}$/.test(pinValue) ? '✓' : '○'} Exactly 6 digits (0–9 only)
                  </span>
                  <span style={{ color: pinValue.length === 6 && pinValidation.valid ? '#34d399' : '#94a3b8', fontWeight: '600' }}>
                    {pinValue.length === 6 && pinValidation.valid ? '✓' : '○'} No weak patterns (111111, 123456, 654321)
                  </span>
                  <span style={{ color: pinValue.length === 6 && pinsMatch ? '#34d399' : '#94a3b8', fontWeight: '600' }}>
                    {pinValue.length === 6 && pinsMatch ? '✓' : '○'} PINs match
                  </span>
                </div>

                {pinValue.length === 6 && !pinValidation.valid && (
                  <div style={{ color: '#fca5a5', fontSize: '12px', fontWeight: '600' }}>
                    ⚠️ {pinValidation.message}
                  </div>
                )}
                {confirmPinValue.length === 6 && !pinsMatch && (
                  <div style={{ color: '#fca5a5', fontSize: '12px', fontWeight: '600' }}>
                    ⚠️ Confirmation PIN does not match.
                  </div>
                )}

                <div style={{ fontSize: '11px', color: '#94a3b8', lineHeight: '1.5' }}>
                  🔒 <strong>Zero-Plaintext Guarantee:</strong> Your 6-digit PIN is bound directly to your encrypted Firebase Authentication credential and is never stored in plaintext inside Firestore.
                </div>
              </div>
            ) : (
              <div
                style={{
                  background: 'rgba(16, 185, 129, 0.12)',
                  border: '1px solid rgba(52, 211, 153, 0.3)',
                  borderRadius: '10px',
                  padding: '12px 16px',
                  fontSize: '12px',
                  color: '#a7f3d0',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '10px'
                }}
              >
                <span>✓</span>
                <span>Your 6-digit numeric login PIN is active on Firebase Auth. Click <strong>Reset 6-Digit PIN</strong> above if you wish to change it.</span>
              </div>
            )}
          </section>

          {/* Sticky Submit Footer */}
          <div
            style={{
              display: 'flex',
              justifyContent: 'flex-end',
              alignItems: 'center',
              gap: '12px',
              paddingTop: '6px'
            }}
          >
            {isEditMode && onClose && (
              <button
                type="button"
                onClick={onClose}
                style={{
                  background: 'rgba(148, 163, 184, 0.14)',
                  border: '1px solid rgba(148, 163, 184, 0.3)',
                  color: '#e2e8f0',
                  borderRadius: '12px',
                  padding: '13px 20px',
                  fontSize: '13px',
                  fontWeight: '700',
                  cursor: 'pointer'
                }}
              >
                Cancel
              </button>
            )}
            <button
              type="submit"
              disabled={submitting}
              style={{
                background: 'linear-gradient(135deg, #10b981 0%, #059669 100%)',
                color: '#ffffff',
                border: 'none',
                borderRadius: '12px',
                padding: '14px 28px',
                fontSize: '14px',
                fontWeight: '800',
                cursor: submitting ? 'not-allowed' : 'pointer',
                boxShadow: '0 8px 24px -4px rgba(16, 185, 129, 0.45)',
                opacity: submitting ? 0.75 : 1
              }}
            >
              {submitting
                ? 'Encrypting & Saving Profile...'
                : isEditMode
                ? 'Save Profile & Security Changes →'
                : 'Complete Onboarding & Enter MOLQEN Bench →'}
            </button>
          </div>
        </form>
      </div>

      <style>{`
        .molqen-onboard-input:focus {
          border-color: #10b981 !important;
          box-shadow: 0 0 0 3px rgba(16, 185, 129, 0.22) !important;
        }
        .molqen-pin-box:focus {
          border-color: #34d399 !important;
          box-shadow: 0 0 0 3px rgba(52, 211, 153, 0.28) !important;
          background: rgba(16, 185, 129, 0.2) !important;
        }
      `}</style>
    </div>
  );
}

const cardStyle = {
  background: 'rgba(15, 23, 42, 0.72)',
  border: '1px solid rgba(148, 163, 184, 0.2)',
  borderRadius: '18px',
  padding: '22px 24px',
  boxShadow: '0 12px 30px -10px rgba(0, 0, 0, 0.4)'
};

const sectionHeaderStyle = {
  display: 'flex',
  alignItems: 'flex-start',
  gap: '12px',
  paddingBottom: '14px',
  marginBottom: '18px',
  borderBottom: '1px solid rgba(148, 163, 184, 0.15)'
};

const sectionBadgeStyle = {
  fontSize: '10px',
  fontWeight: '800',
  letterSpacing: '0.06em',
  padding: '4px 9px',
  borderRadius: '6px',
  background: 'rgba(52, 211, 153, 0.14)',
  color: '#34d399',
  border: '1px solid rgba(52, 211, 153, 0.3)',
  whiteSpace: 'nowrap',
  marginTop: '2px'
};

const sectionTitleStyle = {
  margin: 0,
  fontSize: '15px',
  fontWeight: '800',
  color: '#f8fafc'
};

const sectionSubtitleStyle = {
  margin: '3px 0 0 0',
  fontSize: '12px',
  color: '#94a3b8'
};

const gridTwoCol = {
  display: 'grid',
  gridTemplateColumns: 'repeat(auto-fit, minmax(250px, 1fr))',
  gap: '14px'
};

const labelStyle = {
  display: 'block',
  fontSize: '11.5px',
  fontWeight: '700',
  color: '#cbd5e1',
  marginBottom: '6px'
};

const inputStyle = {
  width: '100%',
  padding: '10px 12px',
  borderRadius: '10px',
  border: '1px solid rgba(148, 163, 184, 0.26)',
  background: 'rgba(15, 23, 42, 0.78)',
  color: '#f8fafc',
  fontSize: '13px',
  outline: 'none',
  boxSizing: 'border-box',
  transition: 'border-color 0.2s, box-shadow 0.2s'
};

const helperStyle = {
  display: 'block',
  marginTop: '4px',
  fontSize: '10.5px',
  color: '#64748b'
};
