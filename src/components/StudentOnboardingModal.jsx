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
 * Reusable 6-box auto-advancing tactile light-mode numeric PIN input with paste & visibility toggle.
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
        <label style={{ ...labelStyle, marginBottom: 0 }}>
          {label} <span style={{ color: '#E11D48' }}>*</span>
        </label>
        <button
          type="button"
          onClick={onToggleShow}
          className="molqen-light-subtle-btn"
          style={{
            background: '#FFFFFF',
            border: '1px solid #E2E8F0',
            color: '#475569',
            borderRadius: '8px',
            padding: '4px 10px',
            fontSize: '11px',
            fontWeight: '500',
            cursor: 'pointer',
            display: 'inline-flex',
            alignItems: 'center',
            gap: '4px',
            transition: 'all 0.15s ease'
          }}
        >
          <span>{showPin ? '🙈' : '👁️'}</span>
          <span>{showPin ? 'Hide' : 'Show'}</span>
        </button>
      </div>
      <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }} onPaste={handlePaste}>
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
            className="molqen-pin-box-light"
            style={{
              width: '48px',
              height: '52px',
              textAlign: 'center',
              fontSize: '18px',
              fontWeight: '600',
              fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
              color: '#0F172A',
              background: digit ? '#FFFFFF' : '#F8FAFC',
              border: digit ? '1px solid #0D9488' : '1px solid #E2E8F0',
              borderRadius: '12px',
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

      const finalBenchName = benchName.trim() || fullLegalName.trim();
      try {
        await updateProfile(user, { displayName: finalBenchName });
      } catch (profErr) {
        console.warn('Auth displayName sync notice:', profErr);
      }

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

  const completedRequiredCount =
    (fullLegalName.trim() ? 1 : 0) +
    (universityName.trim() ? 1 : 0) +
    (!shouldUpdatePin || (pinValidation.valid && pinsMatch) ? 1 : 0);

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 35000,
        backgroundColor: '#F8FAFC',
        backgroundImage: 'radial-gradient(circle at top, #EFF6FF 0%, #F8FAFC 70%)',
        overflowY: 'auto',
        colorScheme: 'light',
        fontFamily: '-apple-system, BlinkMacSystemFont, "Inter", "Segoe UI", Roboto, sans-serif',
        color: '#0F172A'
      }}
    >
      <div
        style={{
          maxWidth: '768px',
          margin: '0 auto',
          padding: '40px 20px 32px 20px',
          boxSizing: 'border-box'
        }}
      >
        {/* Top Header Card */}
        <div
          style={{
            ...cardStyle,
            padding: '24px 28px',
            marginBottom: '24px',
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '16px'
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '14px' }}>
            <div
              style={{
                width: '46px',
                height: '46px',
                borderRadius: '12px',
                background: '#F0FDFA',
                border: '1px solid rgba(153, 246, 228, 0.85)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                fontSize: '22px',
                flexShrink: 0
              }}
            >
              🧬
            </div>
            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                <h1
                  style={{
                    margin: 0,
                    fontSize: '20px',
                    fontWeight: '600',
                    color: '#0F172A',
                    letterSpacing: '-0.02em'
                  }}
                >
                  {isEditMode ? 'Researcher Profile & Security PIN' : 'Researcher Identity & Bench Setup'}
                </h1>
                <span
                  style={{
                    fontSize: '11px',
                    fontWeight: '600',
                    padding: '2px 9px',
                    borderRadius: '20px',
                    background: '#F0F9FF',
                    color: '#0369A1',
                    border: '1px solid rgba(186, 230, 253, 0.9)'
                  }}
                >
                  {isEditMode ? 'Verified ID Settings' : 'Required Onboarding'}
                </span>
              </div>
              <p style={{ margin: '4px 0 0 0', fontSize: '13px', color: '#64748B', lineHeight: '1.45' }}>
                Signed in as <strong style={{ color: '#334155' }}>{user?.email}</strong> • Required for GLP audit trails and 6-digit bench login
              </p>
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            {isEditMode && onClose && (
              <button
                type="button"
                onClick={onClose}
                className="molqen-light-subtle-btn"
                style={secondaryHeaderBtnStyle}
              >
                ← Back to Bench
              </button>
            )}
            {onSignOut && (
              <button
                type="button"
                onClick={onSignOut}
                className="molqen-light-subtle-btn"
                style={secondaryHeaderBtnStyle}
              >
                Switch Account
              </button>
            )}
          </div>
        </div>

        {/* Form Body */}
        <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: '24px' }}>
          {/* Global Error / Re-Auth Callout */}
          {errorMsg && (
            <div
              style={{
                background: '#FFF1F2',
                border: '1px solid #FECDD3',
                borderRadius: '14px',
                padding: '14px 18px',
                color: '#9F1239',
                fontSize: '13px',
                lineHeight: '1.5'
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', fontWeight: '600' }}>
                <span>⚠️</span>
                <span>{errorMsg}</span>
              </div>

              {needsRecentLogin && (
                <div
                  style={{
                    marginTop: '12px',
                    paddingTop: '12px',
                    borderTop: '1px solid #FECDD3',
                    display: 'flex',
                    flexWrap: 'wrap',
                    gap: '10px',
                    alignItems: 'center'
                  }}
                >
                  {hasGoogleProvider && (
                    <button
                      type="button"
                      onClick={handleGoogleReauthAndSave}
                      disabled={submitting}
                      style={{
                        background: '#FFFFFF',
                        color: '#0F172A',
                        border: '1px solid #CBD5E1',
                        borderRadius: '10px',
                        padding: '8px 14px',
                        fontSize: '12px',
                        fontWeight: '600',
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
                        className="molqen-light-input"
                        style={{ ...inputStyle, flex: 1, height: '38px' }}
                      />
                      <button
                        type="button"
                        onClick={handlePasswordReauthAndSave}
                        disabled={submitting}
                        style={{
                          background: '#0D9488',
                          color: '#FFFFFF',
                          border: 'none',
                          borderRadius: '10px',
                          padding: '9px 14px',
                          fontSize: '12px',
                          fontWeight: '600',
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
              <span style={sectionBadgeStyle}>Section A</span>
              <div>
                <h2 style={sectionTitleStyle}>Personal & Identity Details</h2>
                <p style={sectionSubtitleStyle}>
                  Used on electronic lab notebook signatures, audit logs, and custody handovers.
                </p>
              </div>
            </div>

            <div style={gridTwoCol}>
              <div>
                <label style={labelStyle}>
                  Full Legal Name <span style={{ color: '#E11D48' }}>*</span>
                </label>
                <input
                  type="text"
                  required
                  placeholder="e.g. Piyush Kumar Mandal"
                  value={fullLegalName}
                  onChange={(e) => handleFullLegalNameChange(e.target.value)}
                  className="molqen-light-input"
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
                  className="molqen-light-input"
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
                  className="molqen-light-input"
                  style={inputStyle}
                />
              </div>

              <div>
                <label style={labelStyle}>Gender (Optional)</label>
                <select
                  value={gender}
                  onChange={(e) => setGender(e.target.value)}
                  className="molqen-light-input"
                  style={inputStyle}
                >
                  <option value="">Prefer not to say</option>
                  <option value="Female">Female</option>
                  <option value="Male">Male</option>
                  <option value="Non-binary">Non-binary</option>
                  <option value="Other">Other</option>
                </select>
              </div>

              {/* Unified Country Code + Phone Number Pill Group */}
              <div>
                <label style={labelStyle}>Contact Phone Number</label>
                <div className="molqen-phone-group">
                  <select
                    value={countryCode}
                    onChange={(e) => setCountryCode(e.target.value)}
                    aria-label="Country code"
                    style={{
                      height: '100%',
                      border: 'none',
                      background: 'transparent',
                      color: '#0F172A',
                      fontSize: '13px',
                      fontWeight: '600',
                      padding: '0 10px 0 12px',
                      outline: 'none',
                      cursor: 'pointer',
                      flexShrink: 0
                    }}
                  >
                    {COUNTRY_CODES.map((c) => (
                      <option key={c} value={c}>{c}</option>
                    ))}
                  </select>
                  <div style={{ width: '1px', height: '22px', background: '#E2E8F0', flexShrink: 0 }} />
                  <input
                    type="tel"
                    placeholder="98765 43210"
                    value={phoneNumber}
                    onChange={(e) => setPhoneNumber(e.target.value.replace(/[^\d\s-]/g, ''))}
                    style={{
                      flex: 1,
                      height: '100%',
                      border: 'none',
                      background: 'transparent',
                      color: '#0F172A',
                      fontSize: '13.5px',
                      padding: '0 14px',
                      outline: 'none',
                      minWidth: 0
                    }}
                  />
                </div>
              </div>

              <div>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '6px' }}>
                  <label style={{ ...labelStyle, marginBottom: 0 }}>Institutional / University Email</label>
                  <span style={{ fontSize: '10px', fontWeight: '600', background: '#F0F9FF', color: '#0369A1', padding: '1px 7px', borderRadius: '10px' }}>
                    Verified
                  </span>
                </div>
                <input
                  type="email"
                  readOnly
                  value={user?.email || ''}
                  style={{
                    ...inputStyle,
                    background: '#F1F5F9',
                    color: '#64748B',
                    cursor: 'not-allowed'
                  }}
                />
              </div>

              <div style={{ gridColumn: '1 / -1' }}>
                <label style={labelStyle}>Secondary Backup Email (Optional)</label>
                <input
                  type="email"
                  placeholder="personal.backup@domain.com"
                  value={secondaryEmail}
                  onChange={(e) => setSecondaryEmail(e.target.value)}
                  className="molqen-light-input"
                  style={inputStyle}
                />
              </div>
            </div>
          </section>

          {/* SECTION B: ACADEMIC & INSTITUTIONAL DETAILS */}
          <section style={cardStyle}>
            <div style={sectionHeaderStyle}>
              <span style={sectionBadgeStyle}>Section B</span>
              <div>
                <h2 style={sectionTitleStyle}>Academic & Institutional Details</h2>
                <p style={sectionSubtitleStyle}>
                  Affiliated university, degree track, cohort year, and enrollment credentials.
                </p>
              </div>
            </div>

            <div style={gridTwoCol}>
              <div>
                <label style={labelStyle}>
                  University / Institute Name <span style={{ color: '#E11D48' }}>*</span>
                </label>
                <input
                  type="text"
                  required
                  placeholder="e.g. Amity University / IISER Kolkata"
                  value={universityName}
                  onChange={(e) => setUniversityName(e.target.value)}
                  className="molqen-light-input"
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
                  className="molqen-light-input"
                  style={inputStyle}
                />
              </div>

              <div>
                <label style={labelStyle}>Degree & Course / Program</label>
                <select
                  value={degreeSelection}
                  onChange={(e) => setDegreeSelection(e.target.value)}
                  className="molqen-light-input"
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
                    Specify Custom Degree / Program <span style={{ color: '#E11D48' }}>*</span>
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="e.g. Integrated M.Sc. Life Sciences"
                    value={customDegree}
                    onChange={(e) => setCustomDegree(e.target.value)}
                    className="molqen-light-input"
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
                    className="molqen-light-input"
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
                    className="molqen-light-input"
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
                  className="molqen-light-input"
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
                  className="molqen-light-input"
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
                  className="molqen-light-input"
                  style={inputStyle}
                />
              </div>
            </div>
          </section>

          {/* SECTION C: LABORATORY & RESEARCH CONTEXT */}
          <section style={cardStyle}>
            <div style={sectionHeaderStyle}>
              <span style={sectionBadgeStyle}>Section C</span>
              <div>
                <h2 style={sectionTitleStyle}>Laboratory & Research Context</h2>
                <p style={sectionSubtitleStyle}>
                  Scopes LabMind AI recommendations, biosafety checks, and thesis offboarding metadata.
                </p>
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
                  className="molqen-light-input"
                  style={inputStyle}
                />
              </div>

              <div>
                <label style={labelStyle}>Biosafety Level Clearance</label>
                <select
                  value={biosafetyLevel}
                  onChange={(e) => setBiosafetyLevel(e.target.value)}
                  className="molqen-light-input"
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
                  className="molqen-light-input"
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
                  className="molqen-light-input"
                  style={inputStyle}
                />
              </div>

              {/* Research Focus Tags */}
              <div style={{ gridColumn: '1 / -1' }}>
                <label style={labelStyle}>Primary Research Focus / Keywords</label>
                <div style={{ display: 'flex', gap: '8px', marginBottom: '10px' }}>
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
                    className="molqen-light-input"
                    style={{ ...inputStyle, flex: 1 }}
                  />
                  <button
                    type="button"
                    onClick={() => handleAddKeyword()}
                    style={{
                      background: '#F0FDFA',
                      border: '1px solid rgba(153, 246, 228, 0.9)',
                      color: '#0F766E',
                      borderRadius: '12px',
                      padding: '0 16px',
                      height: '44px',
                      fontSize: '12px',
                      fontWeight: '600',
                      cursor: 'pointer',
                      whiteSpace: 'nowrap'
                    }}
                  >
                    + Add Tag
                  </button>
                </div>

                {keywords.length > 0 && (
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', marginBottom: '10px' }}>
                    {keywords.map((tag) => (
                      <span
                        key={tag}
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '6px',
                          background: '#F0FDFA',
                          border: '1px solid rgba(153, 246, 228, 0.9)',
                          color: '#0F766E',
                          borderRadius: '20px',
                          padding: '4px 10px',
                          fontSize: '11.5px',
                          fontWeight: '600'
                        }}
                      >
                        <span>{tag}</span>
                        <button
                          type="button"
                          onClick={() => handleRemoveKeyword(tag)}
                          style={{
                            background: 'transparent',
                            border: 'none',
                            color: '#0D9488',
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

                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', alignItems: 'center' }}>
                  <span style={{ fontSize: '11px', color: '#64748B' }}>Quick add:</span>
                  {SUGGESTED_KEYWORDS.filter((s) => !keywords.includes(s)).map((sug) => (
                    <button
                      key={sug}
                      type="button"
                      onClick={() => handleAddKeyword(sug)}
                      className="molqen-light-subtle-btn"
                      style={{
                        background: '#F8FAFC',
                        border: '1px dashed #CBD5E1',
                        color: '#475569',
                        borderRadius: '14px',
                        padding: '3px 10px',
                        fontSize: '11px',
                        fontWeight: '500',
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
                  className="molqen-light-input"
                  style={{ ...inputStyle, fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace' }}
                />
              </div>

              <div>
                <label style={labelStyle}>GitHub / Google Scholar URL (Optional)</label>
                <input
                  type="url"
                  placeholder="https://scholar.google.com/citations?user=..."
                  value={profileUrl}
                  onChange={(e) => setProfileUrl(e.target.value)}
                  className="molqen-light-input"
                  style={inputStyle}
                />
              </div>
            </div>
          </section>

          {/* SECTION D: SECURITY & MANDATORY 6-DIGIT NUMERIC PASSWORD (PIN) */}
          <section
            style={{
              ...cardStyle,
              border: '1px solid rgba(13, 148, 136, 0.28)',
              background: 'linear-gradient(180deg, #FFFFFF 0%, #F0FDFA 100%)'
            }}
          >
            <div style={{ ...sectionHeaderStyle, justifyContent: 'space-between', flexWrap: 'wrap' }}>
              <div style={{ display: 'flex', alignItems: 'flex-start', gap: '12px' }}>
                <span style={sectionBadgeStyle}>Security PIN</span>
                <div>
                  <h2 style={sectionTitleStyle}>6-Digit Numeric Bench Password (PIN)</h2>
                  <p style={sectionSubtitleStyle}>
                    Set a numbers-only 6-digit login PIN for fast bench sign-ins via Firebase Auth.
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
                    background: shouldUpdatePin ? '#FFF1F2' : '#F0FDFA',
                    border: `1px solid ${shouldUpdatePin ? '#FECDD3' : 'rgba(153, 246, 228, 0.9)'}`,
                    color: shouldUpdatePin ? '#BE123C' : '#0F766E',
                    borderRadius: '10px',
                    padding: '7px 12px',
                    fontSize: '12px',
                    fontWeight: '600',
                    cursor: 'pointer'
                  }}
                >
                  {shouldUpdatePin ? 'Keep Existing PIN' : '🔐 Reset 6-Digit PIN'}
                </button>
              )}
            </div>

            {shouldUpdatePin ? (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '18px' }}>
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
                    background: '#F8FAFC',
                    border: '1px solid #E2E8F0',
                    borderRadius: '12px',
                    padding: '12px 14px',
                    fontSize: '12px',
                    display: 'flex',
                    flexWrap: 'wrap',
                    gap: '14px',
                    alignItems: 'center'
                  }}
                >
                  <span style={{ color: /^\d{6}$/.test(pinValue) ? '#0D9488' : '#64748B', fontWeight: '500' }}>
                    {/^\d{6}$/.test(pinValue) ? '✓' : '○'} Exactly 6 digits (0–9 only)
                  </span>
                  <span style={{ color: pinValue.length === 6 && pinValidation.valid ? '#0D9488' : '#64748B', fontWeight: '500' }}>
                    {pinValue.length === 6 && pinValidation.valid ? '✓' : '○'} No weak patterns (111111, 123456, 654321)
                  </span>
                  <span style={{ color: pinValue.length === 6 && pinsMatch ? '#0D9488' : '#64748B', fontWeight: '500' }}>
                    {pinValue.length === 6 && pinsMatch ? '✓' : '○'} PINs match
                  </span>
                </div>

                {pinValue.length === 6 && !pinValidation.valid && (
                  <div style={{ color: '#BE123C', fontSize: '12px', fontWeight: '600' }}>
                    ⚠️ {pinValidation.message}
                  </div>
                )}
                {confirmPinValue.length === 6 && !pinsMatch && (
                  <div style={{ color: '#BE123C', fontSize: '12px', fontWeight: '600' }}>
                    ⚠️ Confirmation PIN does not match.
                  </div>
                )}

                <div style={{ fontSize: '11.5px', color: '#64748B', lineHeight: '1.5' }}>
                  🔒 <strong>Zero-Plaintext Guarantee:</strong> Your 6-digit PIN is bound directly to your Firebase Authentication credential and is never stored in plaintext inside Firestore.
                </div>
              </div>
            ) : (
              <div
                style={{
                  background: '#F0F9FF',
                  border: '1px solid rgba(186, 230, 253, 0.9)',
                  borderRadius: '12px',
                  padding: '12px 16px',
                  fontSize: '12.5px',
                  color: '#0369A1',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '10px'
                }}
              >
                <span>✓</span>
                <span>
                  Your 6-digit numeric login PIN is active on Firebase Auth. Click <strong>Reset 6-Digit PIN</strong> above if you wish to change it.
                </span>
              </div>
            )}
          </section>

          {/* STICKY BOTTOM ACTION BAR */}
          <div
            style={{
              position: 'sticky',
              bottom: '16px',
              zIndex: 10,
              background: 'rgba(255, 255, 255, 0.94)',
              backdropFilter: 'blur(12px)',
              WebkitBackdropFilter: 'blur(12px)',
              border: '1px solid rgba(226, 232, 240, 0.9)',
              borderRadius: '16px',
              padding: '14px 20px',
              boxShadow: '0 10px 25px -5px rgba(15, 23, 42, 0.08), 0 4px 6px -2px rgba(15, 23, 42, 0.04)',
              display: 'flex',
              flexWrap: 'wrap',
              justifyContent: 'space-between',
              alignItems: 'center',
              gap: '12px'
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
              <span
                style={{
                  fontSize: '11px',
                  fontWeight: '600',
                  padding: '3px 9px',
                  borderRadius: '20px',
                  background: completedRequiredCount === 3 ? '#F0FDFA' : '#F8FAFC',
                  color: completedRequiredCount === 3 ? '#0F766E' : '#475569',
                  border: `1px solid ${completedRequiredCount === 3 ? 'rgba(153, 246, 228, 0.85)' : '#E2E8F0'}`
                }}
              >
                {completedRequiredCount}/3 Required Ready
              </span>
              <span style={{ fontSize: '12px', color: '#64748B' }}>
                Step 1 of 1 • Required fields marked <span style={{ color: '#E11D48', fontWeight: '600' }}>*</span>
              </span>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
              {isEditMode && onClose && (
                <button
                  type="button"
                  onClick={onClose}
                  className="molqen-light-subtle-btn"
                  style={secondaryHeaderBtnStyle}
                >
                  Cancel
                </button>
              )}
              <button
                type="submit"
                disabled={submitting}
                className="molqen-light-primary-btn"
                style={{
                  background: '#0D9488',
                  color: '#FFFFFF',
                  border: 'none',
                  borderRadius: '12px',
                  padding: '12px 24px',
                  fontSize: '13.5px',
                  fontWeight: '500',
                  cursor: submitting ? 'not-allowed' : 'pointer',
                  boxShadow: '0 1px 2px rgba(13, 148, 136, 0.25)',
                  opacity: submitting ? 0.75 : 1,
                  transition: 'all 0.15s ease'
                }}
              >
                {submitting
                  ? 'Saving Profile...'
                  : isEditMode
                  ? 'Save Profile & PIN Changes →'
                  : 'Complete Setup & Enter Bench →'}
              </button>
            </div>
          </div>
        </form>
      </div>

      <style>{`
        .molqen-light-input:hover:not(:disabled):not(:read-only) {
          background: #FFFFFF !important;
          border-color: #CBD5E1 !important;
        }
        .molqen-light-input:focus {
          background: #FFFFFF !important;
          border-color: #14B8A6 !important;
          box-shadow: 0 0 0 4px rgba(20, 184, 166, 0.12) !important;
        }
        .molqen-light-input::placeholder {
          color: #94A3B8;
        }
        .molqen-phone-group {
          display: flex;
          align-items: center;
          height: 44px;
          border-radius: 12px;
          border: 1px solid #E2E8F0;
          background: rgba(248, 250, 252, 0.7);
          overflow: hidden;
          transition: all 0.15s ease;
        }
        .molqen-phone-group:hover {
          background: #FFFFFF;
          border-color: #CBD5E1;
        }
        .molqen-phone-group:focus-within {
          background: #FFFFFF;
          border-color: #14B8A6;
          box-shadow: 0 0 0 4px rgba(20, 184, 166, 0.12);
        }
        .molqen-pin-box-light:hover {
          background: #FFFFFF !important;
          border-color: #CBD5E1 !important;
        }
        .molqen-pin-box-light:focus {
          background: #FFFFFF !important;
          border-color: #14B8A6 !important;
          box-shadow: 0 0 0 4px rgba(20, 184, 166, 0.12) !important;
        }
        .molqen-light-primary-btn:hover:not(:disabled) {
          background: #0F766E !important;
        }
        .molqen-light-subtle-btn:hover {
          background: #F8FAFC !important;
          border-color: #CBD5E1 !important;
        }
      `}</style>
    </div>
  );
}

const cardStyle = {
  background: '#FFFFFF',
  border: '1px solid rgba(226, 232, 240, 0.85)',
  borderRadius: '16px',
  padding: '28px 32px',
  boxShadow: '0 1px 3px rgba(15, 23, 42, 0.06), 0 1px 2px rgba(15, 23, 42, 0.04)'
};

const sectionHeaderStyle = {
  display: 'flex',
  alignItems: 'flex-start',
  gap: '12px',
  paddingBottom: '16px',
  marginBottom: '20px',
  borderBottom: '1px solid #F1F5F9'
};

const sectionBadgeStyle = {
  fontSize: '11px',
  fontWeight: '600',
  padding: '3px 10px',
  borderRadius: '20px',
  background: '#F0FDFA',
  color: '#0F766E',
  border: '1px solid rgba(153, 246, 228, 0.75)',
  whiteSpace: 'nowrap',
  marginTop: '2px'
};

const sectionTitleStyle = {
  margin: 0,
  fontSize: '16px',
  fontWeight: '600',
  color: '#0F172A',
  letterSpacing: '-0.015em'
};

const sectionSubtitleStyle = {
  margin: '3px 0 0 0',
  fontSize: '13px',
  color: '#64748B',
  lineHeight: '1.45'
};

const gridTwoCol = {
  display: 'grid',
  gridTemplateColumns: 'repeat(auto-fit, minmax(250px, 1fr))',
  gap: '20px'
};

const labelStyle = {
  display: 'block',
  fontSize: '12px',
  fontWeight: '500',
  color: '#334155',
  marginBottom: '6px'
};

const inputStyle = {
  width: '100%',
  height: '44px',
  padding: '0 14px',
  borderRadius: '12px',
  border: '1px solid #E2E8F0',
  background: 'rgba(248, 250, 252, 0.7)',
  color: '#0F172A',
  fontSize: '13.5px',
  outline: 'none',
  boxSizing: 'border-box',
  colorScheme: 'light',
  transition: 'all 0.15s ease'
};

const helperStyle = {
  display: 'block',
  marginTop: '5px',
  fontSize: '11.5px',
  color: '#64748B'
};

const secondaryHeaderBtnStyle = {
  background: '#FFFFFF',
  color: '#475569',
  border: '1px solid #E2E8F0',
  borderRadius: '12px',
  padding: '8px 14px',
  fontSize: '12px',
  fontWeight: '500',
  cursor: 'pointer',
  transition: 'all 0.15s ease'
};
