import { useState, useEffect, useMemo } from 'react';
import { db, auth } from '../firebase';
import { GoogleAuthProvider, signInWithPopup } from 'firebase/auth';
import {
  collection,
  query,
  where,
  onSnapshot,
  addDoc,
  setDoc,
  doc,
  getDoc,
  serverTimestamp
} from 'firebase/firestore';
import { executeAiQuery, isProxyConfigured } from '../services/geminiService';

const MAIL_PROVIDERS = [
  {
    id: 'gmail_oauth',
    label: 'Gmail (Direct Send)',
    badge: 'API Direct',
    shortDesc: 'Connect Gmail OAuth to send directly from MOLQEN OS'
  },
  {
    id: 'outlook_office365',
    label: 'Outlook (Office 365 / Campus)',
    badge: 'University M365',
    shortDesc: 'Connect Microsoft 365 / Outlook Web with auto To & Cc'
  },
  {
    id: 'outlook_live',
    label: 'Outlook.com / Desktop Client',
    badge: 'Outlook / Mailto',
    shortDesc: 'Outlook Personal Web or local Desktop Outlook / Apple Mail'
  },
  {
    id: 'gmail_web',
    label: 'Gmail (Web Compose)',
    badge: 'Browser Draft',
    shortDesc: 'Opens pre-filled Gmail compose without OAuth popup'
  }
];

function sanitizeHeaderValue(value) {
  return String(value || '').replace(/[\r\n]+/g, ' ').trim();
}

function encodeRfc2047Subject(subject) {
  const clean = sanitizeHeaderValue(subject);
  if (!/^[\x20-\x7E]*$/.test(clean)) {
    const bytes = new TextEncoder().encode(clean);
    let binary = '';
    for (let i = 0; i < bytes.length; i += 1) {
      binary += String.fromCharCode(bytes[i]);
    }
    return `=?UTF-8?B?${btoa(binary)}?=`;
  }
  return clean;
}

function encodeMimeBase64Url(rawMime) {
  const bytes = new TextEncoder().encode(rawMime);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function parseEmailList(raw) {
  return String(raw || '')
    .split(/[,;\s]+/)
    .map((e) => e.trim())
    .filter((e) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e));
}

function buildDeterministicVendorEmail({
  vendorName,
  vendorContact,
  reagentName,
  quantity,
  urgency,
  tone,
  roughNotes,
  labName,
  institution,
  senderName,
  senderRoleLabel,
  ccRoleHint
}) {
  const targetLab = labName || 'Research Laboratory';
  const targetInst = institution ? `, ${institution}` : '';
  const greetingName = vendorContact || vendorName || 'Sales & Procurement Team';
  const notesCleaned = (roughNotes || '')
    .trim()
    .replace(/\bnedd\b/gi, 'need')
    .replace(/\bfomal\b/gi, 'formal')
    .replace(/\bpcr\b/gi, 'PCR')
    .replace(/\bqpcr\b/gi, 'qPCR')
    .replace(/\bml\b/gi, 'mL')
    .replace(/\bul\b/gi, 'µL');

  const inferredItemFromNotes = !reagentName && notesCleaned
    ? notesCleaned
        .replace(/^(we|i)?\s*(need|require|want|request|order|buy)\s+/i, '')
        .replace(/\b(in|within)\s+\d+\s*(-|\s+to\s+|\s+)?\d*\s*days?\b/gi, '')
        .replace(/\s+/g, ' ')
        .trim()
    : '';

  const itemLabel = reagentName || inferredItemFromNotes || 'Laboratory Reagents & Consumables';
  const qtyLabel = quantity || 'As specified below';
  const isUrgent = urgency === 'Urgent / Cold-Chain Priority';

  let subjectPrefix = 'Quotation & Availability Request';
  if (isUrgent) subjectPrefix = 'PRIORITY RFQ / Cold-Chain Procurement';
  else if (tone === 'Formal Academic Purchase Order') subjectPrefix = 'Institutional Purchase Inquiry & RFQ';

  const subject = `${subjectPrefix}: ${itemLabel} (${qtyLabel}) — ${targetLab}`;

  const formattedNotes = notesCleaned
    ? `\nDelivery & Technical Notes:\n${notesCleaned
        .split(/\n+/)
        .map((line) => {
          const cleanLine = line.trim();
          const capitalized = cleanLine.charAt(0).toUpperCase() + cleanLine.slice(1);
          return `• Requested specification: ${capitalized.replace(/^(we\s+)?(need|require)\s+/i, '')}`;
        })
        .join('\n')}\n`
    : '';

  const priorityLine = isUrgent
    ? 'Due to active experimental timelines, we kindly request expedited availability confirmation and cold-chain dispatch lead time.\n'
    : 'Kindly share your institutional academic pricing, proforma quotation, batch Certificate of Analysis (CoA) availability, and estimated dispatch timeline.\n';

  const openingLine =
    tone === 'Concise Lab Restock Inquiry'
      ? `We are writing from ${targetLab}${targetInst} to request an updated quotation and stock confirmation for an upcoming laboratory restock:`
      : `Greetings from ${targetLab}${targetInst}. We would like to request an official academic quotation and proforma invoice for the following laboratory requirement:`;

  const ccNote = ccRoleHint
    ? `Please keep ${ccRoleHint} (copied in Cc) included on all replies and quotation documents.`
    : 'Please Reply-All so our laboratory team copied in Cc stays aligned.';

  const body = `Dear ${greetingName},

${openingLine}

• Item / Reagent: ${itemLabel}
• Required Quantity: ${qtyLabel}
• Dispatch Priority: ${urgency}
• Requesting Workspace: ${targetLab}${targetInst}
${formattedNotes}
${priorityLine}
${ccNote}

Thank you for your assistance.

Best regards,
${senderName || 'Researcher'}
${senderRoleLabel}
${targetLab}${targetInst}`;

  return { subject, body };
}

export default function VendorMailer({
  currentLab,
  user,
  userProfile,
  role,
  prefillVendor = null,
  prefillItem = '',
  prefillQty = ''
}) {
  const isFaculty =
    role === 'faculty' ||
    userProfile?.accountRole === 'pi' ||
    userProfile?.role === 'pi';

  const senderDisplayName =
    userProfile?.benchName ||
    userProfile?.fullLegalName ||
    user?.displayName ||
    user?.email?.split('@')[0] ||
    'Researcher';

  const senderRoleLabel = isFaculty
    ? userProfile?.academicDesignation || 'Principal Investigator / Faculty'
    : userProfile?.degreeProgram || 'Research Scholar / Student';

  const institutionName =
    userProfile?.universityName ||
    userProfile?.institution ||
    currentLab?.institution ||
    '';

  // Mailbox Connection State
  const [provider, setProvider] = useState('outlook_office365');
  const [connectedEmail, setConnectedEmail] = useState(user?.email || '');
  const [gmailAccessToken, setGmailAccessToken] = useState('');
  const [connectionStatus, setConnectionStatus] = useState('');
  const [isConnectingMail, setIsConnectingMail] = useState(false);

  // Live Lab Data
  const [vendors, setVendors] = useState([]);
  const [reagents, setReagents] = useState([]);
  const [labMembers, setLabMembers] = useState([]);
  const [sentLogs, setSentLogs] = useState([]);

  // Composer & Rewriter State
  const [selectedVendorId, setSelectedVendorId] = useState('');
  const [toEmail, setToEmail] = useState('');
  const [vendorContactName, setVendorContactName] = useState('');
  const [vendorCompanyName, setVendorCompanyName] = useState('');
  const [ccInput, setCcInput] = useState('');
  const [ccTouched, setCcTouched] = useState(false);

  const [reagentName, setReagentName] = useState(prefillItem || '');
  const [quantity, setQuantity] = useState(prefillQty || '2 Packs');
  const [urgency, setUrgency] = useState('Standard (5-7 Business Days)');
  const [tone, setTone] = useState('Formal Academic Purchase Order');
  const [roughNotes, setRoughNotes] = useState('');

  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [isRewriting, setIsRewriting] = useState(false);
  const [isSending, setIsSending] = useState(false);
  const [statusBanner, setStatusBanner] = useState(null);

  // Load saved mail connection settings from Firestore + localStorage fallback
  useEffect(() => {
    if (!user?.uid) return;
    const localKey = `molqen_mail_conn_${user.uid}`;
    try {
      const cached = localStorage.getItem(localKey);
      if (cached) {
        const parsed = JSON.parse(cached);
        if (parsed.provider) setProvider(parsed.provider);
        if (parsed.connectedEmail) setConnectedEmail(parsed.connectedEmail);
      }
    } catch {
      // ignore storage errors
    }

    const connRef = doc(db, 'users', user.uid, 'settings', 'mail_connection');
    getDoc(connRef)
      .then((snap) => {
        if (snap.exists()) {
          const data = snap.data();
          if (data.provider) setProvider(data.provider);
          if (data.connectedEmail) setConnectedEmail(data.connectedEmail);
        }
      })
      .catch(() => {
        // Fallback already applied from localStorage
      });
  }, [user?.uid]);

  // Subscribe to vendors, reagents, members, and sent mail logs for currentLab
  useEffect(() => {
    if (!currentLab?.id) return;

    const unsubVendors = onSnapshot(
      query(collection(db, 'suppliers'), where('labId', '==', currentLab.id)),
      (snap) => setVendors(snap.docs.map((d) => ({ id: d.id, ...d.data() }))),
      () => {}
    );

    const unsubReagents = onSnapshot(
      query(collection(db, 'reagents'), where('labId', '==', currentLab.id)),
      (snap) => setReagents(snap.docs.map((d) => ({ id: d.id, ...d.data() }))),
      () => {}
    );

    const unsubMembers = onSnapshot(
      query(collection(db, 'lab_members'), where('labId', '==', currentLab.id)),
      (snap) => setLabMembers(snap.docs.map((d) => ({ id: d.id, ...d.data() }))),
      () => {}
    );

    const unsubLogs = onSnapshot(
      query(collection(db, 'vendor_emails'), where('labId', '==', currentLab.id)),
      (snap) => {
        const rows = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
        rows.sort((a, b) => {
          const ta = a.createdAt?.toMillis ? a.createdAt.toMillis() : a.clientTimestamp || 0;
          const tb = b.createdAt?.toMillis ? b.createdAt.toMillis() : b.clientTimestamp || 0;
          return tb - ta;
        });
        setSentLogs(rows);
      },
      () => {}
    );

    return () => {
      unsubVendors();
      unsubReagents();
      unsubMembers();
      unsubLogs();
    };
  }, [currentLab?.id]);

  // Sync incoming prefill props (from Suppliers.jsx)
  useEffect(() => {
    if (prefillVendor) {
      if (prefillVendor.id) setSelectedVendorId(prefillVendor.id);
      if (prefillVendor.email) setToEmail(prefillVendor.email);
      setVendorContactName(prefillVendor.contactPerson || '');
      setVendorCompanyName(prefillVendor.company || '');
    }
    if (prefillItem) setReagentName(prefillItem);
    if (prefillQty) setQuantity(prefillQty);
  }, [prefillVendor, prefillItem, prefillQty]);

  // Compute Faculty & Student email lists for smart CC routing
  const facultyContacts = useMemo(() => {
    const map = new Map();
    const pushEmail = (emailVal, label) => {
      const clean = (emailVal || '').trim().toLowerCase();
      if (clean && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean) && clean !== (user?.email || '').toLowerCase()) {
        if (!map.has(clean)) map.set(clean, { email: clean, label });
      }
    };
    pushEmail(userProfile?.supervisorEmail, userProfile?.supervisorName || 'Supervisor / PI');
    pushEmail(currentLab?.piEmail, currentLab?.piName || 'Principal Investigator');
    pushEmail(currentLab?.createdBy, 'Lab Director / PI');
    labMembers.forEach((m) => {
      if (m.role === 'faculty' || m.role === 'pi') {
        pushEmail(m.email, m.name || 'Faculty / PI');
      }
    });
    return Array.from(map.values());
  }, [userProfile, currentLab, labMembers, user?.email]);

  const studentContacts = useMemo(() => {
    const map = new Map();
    labMembers.forEach((m) => {
      const clean = (m.email || '').trim().toLowerCase();
      if (
        clean &&
        /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean) &&
        clean !== (user?.email || '').toLowerCase() &&
        m.role !== 'faculty' &&
        m.role !== 'pi'
      ) {
        map.set(clean, { email: clean, label: m.name || 'Lab Scholar' });
      }
    });
    return Array.from(map.values());
  }, [labMembers, user?.email]);

  // Automatically populate CC with Faculty (for Student) or Students (for Faculty) unless manually edited
  useEffect(() => {
    if (ccTouched) return;
    if (!isFaculty && facultyContacts.length > 0) {
      setCcInput(facultyContacts.map((c) => c.email).join(', '));
    } else if (isFaculty && studentContacts.length > 0) {
      setCcInput(studentContacts.map((c) => c.email).join(', '));
    }
  }, [isFaculty, facultyContacts, studentContacts, ccTouched]);

  // Initialize a clean default draft when empty
  useEffect(() => {
    if (!subject && !body) {
      const draft = buildDeterministicVendorEmail({
        vendorName: vendorCompanyName,
        vendorContact: vendorContactName,
        reagentName,
        quantity,
        urgency,
        tone,
        roughNotes,
        labName: currentLab?.name,
        institution: institutionName,
        senderName: senderDisplayName,
        senderRoleLabel,
        ccRoleHint: isFaculty ? 'our lab student / research team' : 'our Principal Investigator / Faculty'
      });
      setSubject(draft.subject);
      setBody(draft.body);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentLab?.name]);

  const saveConnectionPreference = async (nextProvider, nextEmail) => {
    const cleanEmail = (nextEmail || '').trim();
    if (user?.uid) {
      try {
        localStorage.setItem(
          `molqen_mail_conn_${user.uid}`,
          JSON.stringify({ provider: nextProvider, connectedEmail: cleanEmail })
        );
      } catch {
        // ignore storage errors
      }
      try {
        await setDoc(
          doc(db, 'users', user.uid, 'settings', 'mail_connection'),
          {
            provider: nextProvider,
            connectedEmail: cleanEmail,
            updatedAt: serverTimestamp()
          },
          { merge: true }
        );
      } catch {
        // localStorage already preserves preference even if Firestore rules are pending
      }
    }
  };

  const handleConnectGmailOAuth = async () => {
    setStatusBanner(null);
    setIsConnectingMail(true);
    try {
      const gmailProvider = new GoogleAuthProvider();
      gmailProvider.addScope('https://www.googleapis.com/auth/gmail.send');
      gmailProvider.setCustomParameters({ prompt: 'consent select_account' });
      const res = await signInWithPopup(auth, gmailProvider);
      const cred = GoogleAuthProvider.credentialFromResult(res);
      const oauthEmail = res?.user?.email || connectedEmail || user?.email || '';
      if (cred?.accessToken) {
        setGmailAccessToken(cred.accessToken);
        setProvider('gmail_oauth');
        setConnectedEmail(oauthEmail);
        await saveConnectionPreference('gmail_oauth', oauthEmail);
        setConnectionStatus(`Connected Gmail Direct Send (${oauthEmail})`);
        setStatusBanner({
          type: 'success',
          text: `Gmail OAuth connected for ${oauthEmail}. You can now send vendor emails directly with Faculty/Student in Cc.`
        });
      } else {
        setProvider('gmail_web');
        setConnectedEmail(oauthEmail);
        await saveConnectionPreference('gmail_web', oauthEmail);
        setStatusBanner({
          type: 'info',
          text: 'Google authorized, but direct send token was unavailable. Switched to Gmail Web Compose mode.'
        });
      }
    } catch (err) {
      setStatusBanner({
        type: 'warning',
        text: err?.message || 'Google OAuth popup was cancelled or blocked. You can still use Gmail Web Compose or Outlook.'
      });
    } finally {
      setIsConnectingMail(false);
    }
  };

  const handleSelectProvider = async (nextProviderId) => {
    setProvider(nextProviderId);
    setConnectionStatus(`Active mailbox: ${MAIL_PROVIDERS.find((p) => p.id === nextProviderId)?.label || nextProviderId}`);
    await saveConnectionPreference(nextProviderId, connectedEmail);
  };

  const handleVendorSelect = (vendorId) => {
    setSelectedVendorId(vendorId);
    const v = vendors.find((item) => item.id === vendorId);
    if (v) {
      setToEmail(v.email || '');
      setVendorContactName(v.contactPerson || '');
      setVendorCompanyName(v.company || '');
    }
  };

  const appendCcEmail = (emailToAdd) => {
    const existing = parseEmailList(ccInput);
    const clean = emailToAdd.trim().toLowerCase();
    if (!existing.some((e) => e.toLowerCase() === clean)) {
      setCcTouched(true);
      setCcInput([...existing, clean].join(', '));
    }
  };

  const appendAllContactsToCc = (list) => {
    const existing = parseEmailList(ccInput);
    const merged = [...existing];
    list.forEach((item) => {
      if (!merged.some((e) => e.toLowerCase() === item.email.toLowerCase())) {
        merged.push(item.email);
      }
    });
    setCcTouched(true);
    setCcInput(merged.join(', '));
  };

  const handleRewriteEmail = async () => {
    setStatusBanner(null);
    setIsRewriting(true);

    const ccHint = isFaculty
      ? 'student / research scholar copied in Cc'
      : 'Principal Investigator / Faculty supervisor copied in Cc';

    const deterministicDraft = buildDeterministicVendorEmail({
      vendorName: vendorCompanyName,
      vendorContact: vendorContactName,
      reagentName,
      quantity,
      urgency,
      tone,
      roughNotes,
      labName: currentLab?.name,
      institution: institutionName,
      senderName: senderDisplayName,
      senderRoleLabel,
      ccRoleHint: ccHint
    });

    if (!isProxyConfigured(user?.uid)) {
      setSubject(deterministicDraft.subject);
      setBody(deterministicDraft.body);
      setStatusBanner({
        type: 'success',
        text: 'Email rewritten professionally for the vendor with Cc acknowledgement included.'
      });
      setIsRewriting(false);
      return;
    }

    try {
      const prompt = `Rewrite this wet-lab procurement request as a crisp, formal, ready-to-send email to a scientific vendor.
Return ONLY valid JSON with keys "subject" and "body" (no markdown fences).

Context:
- Vendor Company: ${vendorCompanyName || 'Scientific Supplier'}
- Vendor Rep: ${vendorContactName || 'Sales Team'}
- Reagent / Item: ${reagentName || 'Laboratory Reagents'}
- Quantity: ${quantity || 'Standard pack'}
- Priority: ${urgency}
- Tone: ${tone}
- Sender: ${senderDisplayName} (${senderRoleLabel}, ${currentLab?.name || 'Research Lab'}${institutionName ? `, ${institutionName}` : ''})
- CC Instruction: Explicitly ask vendor to Reply-All keeping ${ccHint} in Cc.
- Rough Notes from Researcher: ${roughNotes || 'Request quotation, academic pricing, CoA, and dispatch lead time.'}`;

      const res = await executeAiQuery({
        prompt,
        user,
        currentLab,
        role: isFaculty ? 'faculty' : 'student',
        isPI: isFaculty,
        systemInstruction:
          'You are a scientific laboratory procurement specialist. Output strict JSON {"subject": "...", "body": "..."} with professional, concise, error-free vendor RFQ wording.'
      });

      if (res?.isLive && res?.answer) {
        const cleaned = res.answer.replace(/^```json\s*/i, '').replace(/```$/i, '').trim();
        const parsed = JSON.parse(cleaned);
        if (parsed?.subject && parsed?.body) {
          setSubject(parsed.subject);
          setBody(parsed.body);
          setStatusBanner({
            type: 'success',
            text: 'AI rewrote your vendor email cleanly. Review To, Cc, and send below.'
          });
          setIsRewriting(false);
          return;
        }
      }
      setSubject(deterministicDraft.subject);
      setBody(deterministicDraft.body);
      setStatusBanner({
        type: 'success',
        text: 'Email rewritten using structured academic RFQ template.'
      });
    } catch {
      setSubject(deterministicDraft.subject);
      setBody(deterministicDraft.body);
      setStatusBanner({
        type: 'success',
        text: 'Email rewritten using structured academic RFQ template.'
      });
    } finally {
      setIsRewriting(false);
    }
  };

  const persistSentLog = async (deliveryMode, ccList) => {
    const logPayload = {
      labId: currentLab?.id || '',
      senderUid: user?.uid || '',
      senderName: senderDisplayName,
      senderEmail: connectedEmail || user?.email || '',
      senderRole: isFaculty ? 'faculty' : 'student',
      provider,
      vendorCompany: vendorCompanyName || toEmail,
      vendorEmail: toEmail.trim(),
      ccEmails: ccList,
      reagentName: reagentName || 'Custom Procurement',
      quantity: quantity || '',
      subject: subject.trim(),
      body: body.trim(),
      deliveryMode,
      clientTimestamp: Date.now(),
      createdAt: serverTimestamp()
    };

    try {
      await addDoc(collection(db, 'vendor_emails'), logPayload);
    } catch {
      setSentLogs((prev) => [{ id: `local-${Date.now()}`, ...logPayload }, ...prev]);
    }
  };

  const handleSendMail = async (overrideMode = null) => {
    setStatusBanner(null);
    const cleanTo = parseEmailList(toEmail);
    const cleanCc = parseEmailList(ccInput);

    if (cleanTo.length === 0) {
      setStatusBanner({
        type: 'error',
        text: 'Please enter a valid Vendor Email address in the "To" field.'
      });
      return;
    }
    if (!subject.trim() || !body.trim()) {
      setStatusBanner({
        type: 'error',
        text: 'Subject and Email Body cannot be empty.'
      });
      return;
    }

    const activeMode = overrideMode || provider;
    setIsSending(true);

    try {
      if (activeMode === 'gmail_oauth' && gmailAccessToken) {
        const fromHeader = sanitizeHeaderValue(connectedEmail || user?.email || '');
        const toHeader = sanitizeHeaderValue(cleanTo.join(', '));
        const ccHeader = sanitizeHeaderValue(cleanCc.join(', '));
        const mimeLines = [
          fromHeader ? `From: ${fromHeader}` : null,
          `To: ${toHeader}`,
          ccHeader ? `Cc: ${ccHeader}` : null,
          `Subject: ${encodeRfc2047Subject(subject)}`,
          'MIME-Version: 1.0',
          'Content-Type: text/plain; charset="UTF-8"',
          'Content-Transfer-Encoding: 8bit',
          '',
          body
        ].filter((line) => line !== null);

        const raw = encodeMimeBase64Url(mimeLines.join('\r\n'));
        const resp = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${gmailAccessToken}`,
            'Content-Type': 'application/json'
          },
          body: JSON.stringify({ raw })
        });

        if (resp.status === 401) {
          setGmailAccessToken('');
          throw new Error('Gmail OAuth session expired. Click "Connect Gmail (Direct Send)" to re-authorize, or dispatch via Outlook / Gmail Web.');
        }
        if (!resp.ok) {
          const errJson = await resp.json().catch(() => ({}));
          throw new Error(errJson?.error?.message || `Gmail API returned status ${resp.status}`);
        }

        await persistSentLog('Gmail Direct API', cleanCc);
        setStatusBanner({
          type: 'success',
          text: `Sent directly via Gmail to ${cleanTo.join(', ')}${cleanCc.length ? ` (Cc: ${cleanCc.join(', ')})` : ''}.`
        });
        return;
      }

      const toJoined = cleanTo.join(',');
      const ccJoined = cleanCc.join(',');
      let launchUrl = '';
      let modeLabel = '';

      if (activeMode === 'outlook_office365') {
        launchUrl = `https://outlook.office.com/mail/deeplink/compose?to=${encodeURIComponent(toJoined)}&cc=${encodeURIComponent(ccJoined)}&subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
        modeLabel = 'Outlook Office 365 Compose';
      } else if (activeMode === 'outlook_live') {
        launchUrl = `https://outlook.live.com/mail/0/deeplink/compose?to=${encodeURIComponent(toJoined)}&cc=${encodeURIComponent(ccJoined)}&subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
        modeLabel = 'Outlook.com Compose';
      } else if (activeMode === 'mailto') {
        launchUrl = `mailto:${encodeURIComponent(toJoined)}?cc=${encodeURIComponent(ccJoined)}&subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
        modeLabel = 'Desktop Outlook / Mail App';
      } else {
        launchUrl = `https://mail.google.com/mail/?view=cm&fs=1&to=${encodeURIComponent(toJoined)}&cc=${encodeURIComponent(ccJoined)}&su=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
        modeLabel = 'Gmail Web Compose';
      }

      if (activeMode === 'mailto') {
        window.location.href = launchUrl;
      } else {
        window.open(launchUrl, '_blank', 'noopener,noreferrer');
      }

      await persistSentLog(modeLabel, cleanCc);
      setStatusBanner({
        type: 'success',
        text: `Opened ${modeLabel} with To (${toJoined})${ccJoined ? ` and Cc (${ccJoined})` : ''}.`
      });
    } catch (err) {
      setStatusBanner({
        type: 'error',
        text: err?.message || 'Unable to dispatch email.'
      });
    } finally {
      setIsSending(false);
    }
  };

  return (
    <div style={{ maxWidth: '1240px', margin: '0 auto', padding: '0 24px 36px 24px' }}>
      {/* Header */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '12px', marginBottom: '20px' }}>
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            <h2 style={{ fontSize: '20px', fontWeight: '800', color: '#0F172A', margin: 0 }}>
              Vendor Mailing Hub & Smart Procurement Rewriter
            </h2>
            <span
              style={{
                fontSize: '11px',
                fontWeight: '700',
                padding: '3px 9px',
                borderRadius: '999px',
                background: isFaculty ? '#EEF2FF' : '#F0FDFA',
                color: isFaculty ? '#4338CA' : '#0F766E',
                border: `1px solid ${isFaculty ? '#C7D2FE' : '#99F6E4'}`
              }}
            >
              {isFaculty ? 'Faculty Mode • Auto-CC Students' : 'Student Mode • Auto-CC Faculty / PI'}
            </span>
          </div>
          <p style={{ fontSize: '13px', color: '#64748B', margin: '4px 0 0 0' }}>
            Connect Gmail or Microsoft Outlook, professionally rewrite procurement drafts, and mail vendors directly while keeping your Faculty/PI or Students in Cc.
          </p>
        </div>
      </div>

      {/* Step 1: Mailbox Connection Strip */}
      <div
        style={{
          background: '#FFFFFF',
          border: '1px solid #E2E8F0',
          borderRadius: '14px',
          padding: '16px 20px',
          marginBottom: '20px',
          boxShadow: '0 1px 3px rgba(15, 23, 42, 0.04)'
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '12px', marginBottom: '12px' }}>
          <div>
            <div style={{ fontSize: '13px', fontWeight: '700', color: '#0F172A' }}>
              1. Connected Institutional Mail / Outlook Account
            </div>
            <div style={{ fontSize: '12px', color: '#64748B' }}>
              {connectionStatus || 'Choose how you want to send vendor procurement quotes & purchase orders'}
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
            <input
              type="email"
              value={connectedEmail}
              onChange={(e) => setConnectedEmail(e.target.value)}
              onBlur={() => saveConnectionPreference(provider, connectedEmail)}
              placeholder="Your @university.edu or @outlook.com email"
              style={{
                padding: '7px 12px',
                border: '1px solid #CBD5E1',
                borderRadius: '8px',
                fontSize: '12px',
                minWidth: '240px',
                color: '#0F172A',
                background: '#F8FAFC'
              }}
            />
            <button
              type="button"
              onClick={handleConnectGmailOAuth}
              disabled={isConnectingMail}
              style={{
                padding: '7px 13px',
                borderRadius: '8px',
                border: gmailAccessToken ? '1px solid #16A34A' : '1px solid #CBD5E1',
                background: gmailAccessToken ? '#DCFCE7' : '#FFFFFF',
                color: gmailAccessToken ? '#15803D' : '#0F172A',
                fontSize: '12px',
                fontWeight: '700',
                cursor: 'pointer'
              }}
            >
              {isConnectingMail
                ? 'Connecting...'
                : gmailAccessToken
                  ? '✓ Gmail Direct Connected'
                  : 'Connect Gmail (Direct Send)'}
            </button>
          </div>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '10px' }}>
          {MAIL_PROVIDERS.map((p) => {
            const active = provider === p.id;
            return (
              <button
                key={p.id}
                type="button"
                onClick={() => handleSelectProvider(p.id)}
                style={{
                  textAlign: 'left',
                  padding: '10px 12px',
                  borderRadius: '10px',
                  border: active ? '1.5px solid #0D9488' : '1px solid #E2E8F0',
                  background: active ? '#F0FDFA' : '#F8FAFC',
                  cursor: 'pointer',
                  transition: 'all 0.15s ease'
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '6px' }}>
                  <span style={{ fontSize: '12.5px', fontWeight: '700', color: active ? '#0F766E' : '#0F172A' }}>
                    {p.label}
                  </span>
                  <span
                    style={{
                      fontSize: '10px',
                      fontWeight: '700',
                      padding: '2px 6px',
                      borderRadius: '999px',
                      background: active ? '#0D9488' : '#E2E8F0',
                      color: active ? '#FFFFFF' : '#475569'
                    }}
                  >
                    {p.badge}
                  </span>
                </div>
                <div style={{ fontSize: '11px', color: '#64748B', marginTop: '4px', lineHeight: '1.35' }}>
                  {p.shortDesc}
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Feedback Banner */}
      {statusBanner && (
        <div
          style={{
            marginBottom: '18px',
            padding: '12px 16px',
            borderRadius: '10px',
            fontSize: '12.5px',
            fontWeight: '600',
            display: 'flex',
            alignItems: 'center',
            gap: '8px',
            background:
              statusBanner.type === 'error'
                ? '#FEF2F2'
                : statusBanner.type === 'warning'
                  ? '#FFFBEB'
                  : statusBanner.type === 'info'
                    ? '#EFF6FF'
                    : '#F0FDF4',
            border: `1px solid ${
              statusBanner.type === 'error'
                ? '#FECACA'
                : statusBanner.type === 'warning'
                  ? '#FDE68A'
                  : statusBanner.type === 'info'
                    ? '#BFDBFE'
                    : '#BBF7D0'
            }`,
            color:
              statusBanner.type === 'error'
                ? '#B91C1C'
                : statusBanner.type === 'warning'
                  ? '#B45309'
                  : statusBanner.type === 'info'
                    ? '#1D4ED8'
                    : '#15803D'
          }}
        >
          <span>{statusBanner.type === 'error' ? '⚠️' : statusBanner.type === 'warning' ? '⚡' : '✓'}</span>
          <span>{statusBanner.text}</span>
        </div>
      )}

      {/* Main Two-Column Grid: Left Brief + Rewrite | Right Email Preview + Dispatch */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(380px, 1fr))', gap: '20px', alignItems: 'start' }}>
        {/* LEFT COLUMN: Procurement Context & AI Rewriter */}
        <div
          style={{
            background: '#FFFFFF',
            border: '1px solid #E2E8F0',
            borderRadius: '14px',
            padding: '20px',
            boxShadow: '0 1px 3px rgba(15, 23, 42, 0.04)',
            display: 'flex',
            flexDirection: 'column',
            gap: '14px'
          }}
        >
          <div style={{ fontSize: '14px', fontWeight: '700', color: '#0F172A' }}>
            2. Procurement Details & Rough Notes
          </div>

          <div>
            <label style={labelStyle}>Select Saved Vendor / Distributor</label>
            <select
              value={selectedVendorId}
              onChange={(e) => handleVendorSelect(e.target.value)}
              style={inputStyle}
            >
              <option value="">-- Choose from Lab Vendor CRM (or enter manually) --</option>
              {vendors.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.company} {v.email ? `(${v.email})` : '(No email saved)'}
                </option>
              ))}
            </select>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 130px', gap: '10px' }}>
            <div>
              <label style={labelStyle}>Reagent / Equipment Item</label>
              <input
                type="text"
                list="molqen-reagent-list"
                value={reagentName}
                onChange={(e) => setReagentName(e.target.value)}
                placeholder="e.g. Taq DNA Polymerase (CAS / Cat#)"
                style={inputStyle}
              />
              <datalist id="molqen-reagent-list">
                {reagents.map((r) => (
                  <option key={r.id} value={`${r.name}${r.cas ? ` (CAS: ${r.cas})` : ''}`} />
                ))}
              </datalist>
            </div>
            <div>
              <label style={labelStyle}>Quantity</label>
              <input
                type="text"
                value={quantity}
                onChange={(e) => setQuantity(e.target.value)}
                placeholder="e.g. 2 Packs"
                style={inputStyle}
              />
            </div>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
            <div>
              <label style={labelStyle}>Dispatch Urgency</label>
              <select value={urgency} onChange={(e) => setUrgency(e.target.value)} style={inputStyle}>
                <option value="Standard (5-7 Business Days)">Standard (5-7 Business Days)</option>
                <option value="Urgent / Cold-Chain Priority">Urgent / Cold-Chain Priority</option>
                <option value="Quote Request Only (RFQ)">Quote Request Only (RFQ)</option>
              </select>
            </div>
            <div>
              <label style={labelStyle}>Email Tone</label>
              <select value={tone} onChange={(e) => setTone(e.target.value)} style={inputStyle}>
                <option value="Formal Academic Purchase Order">Formal Academic RFQ</option>
                <option value="Concise Lab Restock Inquiry">Concise Restock Inquiry</option>
                <option value="Urgent Follow-Up">Priority Follow-Up</option>
              </select>
            </div>
          </div>

          <div>
            <label style={labelStyle}>Your Rough Notes / Instructions to Rewrite</label>
            <textarea
              rows={4}
              value={roughNotes}
              onChange={(e) => setRoughNotes(e.target.value)}
              placeholder="e.g. Need 2 vials urgently on dry ice before Friday, ask for university academic discount, CoA, and proforma invoice..."
              style={{ ...inputStyle, resize: 'vertical', lineHeight: '1.45' }}
            />
          </div>

          <button
            type="button"
            onClick={handleRewriteEmail}
            disabled={isRewriting}
            style={{
              background: 'linear-gradient(135deg, #0D9488 0%, #0F766E 100%)',
              color: '#FFFFFF',
              border: 'none',
              borderRadius: '10px',
              padding: '11px 16px',
              fontSize: '13px',
              fontWeight: '700',
              cursor: 'pointer',
              boxShadow: '0 2px 6px rgba(13, 148, 136, 0.25)'
            }}
          >
            {isRewriting ? 'Rewriting for Vendor...' : '✨ Rewrite Email Professionally for Vendor'}
          </button>
        </div>

        {/* RIGHT COLUMN: To / Auto-CC / Rewritten Draft / Direct Send */}
        <div
          style={{
            background: '#FFFFFF',
            border: '1px solid #E2E8F0',
            borderRadius: '14px',
            padding: '20px',
            boxShadow: '0 1px 3px rgba(15, 23, 42, 0.04)',
            display: 'flex',
            flexDirection: 'column',
            gap: '12px'
          }}
        >
          <div style={{ fontSize: '14px', fontWeight: '700', color: '#0F172A' }}>
            3. Recipient, Auto-CC & Final Vendor Dispatch
          </div>

          <div>
            <label style={labelStyle}>To (Vendor Email) *</label>
            <input
              type="text"
              value={toEmail}
              onChange={(e) => setToEmail(e.target.value)}
              placeholder="quotes@vendor.com"
              style={inputStyle}
            />
          </div>

          <div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '4px' }}>
              <label style={{ ...labelStyle, marginBottom: 0 }}>
                Cc ({isFaculty ? 'Student / Lab Team' : 'Faculty / Principal Investigator'})
              </label>
              <span style={{ fontSize: '10.5px', color: '#0D9488', fontWeight: '700' }}>
                {isFaculty ? 'Keeping Student(s) in Cc' : 'Keeping Faculty/PI in Cc'}
              </span>
            </div>
            <input
              type="text"
              value={ccInput}
              onChange={(e) => {
                setCcTouched(true);
                setCcInput(e.target.value);
              }}
              placeholder={isFaculty ? 'student@university.edu' : 'pi.faculty@university.edu'}
              style={inputStyle}
            />

            {/* Quick-Add CC Chips */}
            {(facultyContacts.length > 0 || studentContacts.length > 0) && (
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', marginTop: '7px' }}>
                {facultyContacts.map((fc) => (
                  <button
                    key={fc.email}
                    type="button"
                    onClick={() => appendCcEmail(fc.email)}
                    style={chipBtnStyle}
                  >
                    + PI: {fc.label} ({fc.email})
                  </button>
                ))}
                {studentContacts.length > 0 && (
                  <button
                    type="button"
                    onClick={() => appendAllContactsToCc(studentContacts)}
                    style={{ ...chipBtnStyle, background: '#EEF2FF', borderColor: '#C7D2FE', color: '#3730A3' }}
                  >
                    + CC All Lab Students ({studentContacts.length})
                  </button>
                )}
              </div>
            )}
          </div>

          <div>
            <label style={labelStyle}>Subject</label>
            <input
              type="text"
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              placeholder="Official Quotation Request..."
              style={{ ...inputStyle, fontWeight: '600' }}
            />
          </div>

          <div>
            <label style={labelStyle}>Rewritten Email Body (Editable)</label>
            <textarea
              rows={9}
              value={body}
              onChange={(e) => setBody(e.target.value)}
              style={{ ...inputStyle, resize: 'vertical', lineHeight: '1.5', fontFamily: 'inherit' }}
            />
          </div>

          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', marginTop: '4px' }}>
            <button
              type="button"
              onClick={() => handleSendMail()}
              disabled={isSending}
              style={{
                flex: 1,
                minWidth: '200px',
                background: '#0F172A',
                color: '#FFFFFF',
                border: 'none',
                borderRadius: '10px',
                padding: '11px 16px',
                fontSize: '13px',
                fontWeight: '700',
                cursor: 'pointer'
              }}
            >
              {isSending
                ? 'Dispatching...'
                : provider === 'gmail_oauth' && gmailAccessToken
                  ? '✉️ Send Directly via Gmail (with Cc)'
                  : provider === 'outlook_office365'
                    ? '✉️ Send via Outlook Office 365 (with Cc)'
                    : provider === 'outlook_live'
                      ? '✉️ Send via Outlook.com (with Cc)'
                      : '✉️ Open in Gmail Compose (with Cc)'}
            </button>

            <button
              type="button"
              onClick={() => handleSendMail('mailto')}
              disabled={isSending}
              style={{
                background: '#F8FAFC',
                color: '#334155',
                border: '1px solid #CBD5E1',
                borderRadius: '10px',
                padding: '11px 14px',
                fontSize: '12px',
                fontWeight: '600',
                cursor: 'pointer'
              }}
            >
              Desktop Mail App
            </button>
          </div>
        </div>
      </div>

      {/* Sent Procurement Mail Audit Log */}
      <div
        style={{
          marginTop: '22px',
          background: '#FFFFFF',
          border: '1px solid #E2E8F0',
          borderRadius: '14px',
          overflow: 'hidden'
        }}
      >
        <div style={{ padding: '14px 18px', borderBottom: '1px solid #E2E8F0', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <div style={{ fontSize: '13.5px', fontWeight: '700', color: '#0F172A' }}>
            Vendor Dispatch & CC History ({sentLogs.length})
          </div>
          <span style={{ fontSize: '11px', color: '#64748B' }}>
            Logged for {currentLab?.name || 'Active Workspace'}
          </span>
        </div>

        {sentLogs.length === 0 ? (
          <div style={{ padding: '26px', textAlign: 'center', fontSize: '12.5px', color: '#94A3B8' }}>
            No vendor emails dispatched yet from this workspace.
          </div>
        ) : (
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '12.5px', textAlign: 'left' }}>
              <thead>
                <tr style={{ background: '#F8FAFC', borderBottom: '1px solid #E2E8F0', color: '#64748B' }}>
                  <th style={{ padding: '10px 14px' }}>Vendor (To)</th>
                  <th style={{ padding: '10px 14px' }}>Cc (Faculty / Student)</th>
                  <th style={{ padding: '10px 14px' }}>Subject & Item</th>
                  <th style={{ padding: '10px 14px' }}>Channel</th>
                  <th style={{ padding: '10px 14px' }}>Sender</th>
                </tr>
              </thead>
              <tbody>
                {sentLogs.slice(0, 10).map((log) => (
                  <tr key={log.id} style={{ borderBottom: '1px solid #F1F5F9' }}>
                    <td style={{ padding: '10px 14px', fontWeight: '600', color: '#0F172A' }}>
                      <div>{log.vendorCompany || log.vendorEmail}</div>
                      <div style={{ fontSize: '11px', color: '#64748B' }}>{log.vendorEmail}</div>
                    </td>
                    <td style={{ padding: '10px 14px', color: '#0F766E', fontSize: '11.5px' }}>
                      {Array.isArray(log.ccEmails) && log.ccEmails.length > 0 ? log.ccEmails.join(', ') : '—'}
                    </td>
                    <td style={{ padding: '10px 14px', color: '#334155' }}>
                      <div style={{ fontWeight: '600' }}>{log.subject}</div>
                      <div style={{ fontSize: '11px', color: '#64748B' }}>
                        {log.reagentName} {log.quantity ? `• ${log.quantity}` : ''}
                      </div>
                    </td>
                    <td style={{ padding: '10px 14px' }}>
                      <span style={{ fontSize: '11px', padding: '2px 8px', borderRadius: '999px', background: '#F1F5F9', color: '#334155', fontWeight: '600' }}>
                        {log.deliveryMode || log.provider}
                      </span>
                    </td>
                    <td style={{ padding: '10px 14px', fontSize: '11.5px', color: '#475569' }}>
                      <div>{log.senderName}</div>
                      <div style={{ fontSize: '10.5px', color: '#94A3B8' }}>{log.senderRole}</div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}

const labelStyle = {
  display: 'block',
  fontSize: '11.5px',
  fontWeight: '600',
  color: '#334155',
  marginBottom: '5px'
};

const inputStyle = {
  width: '100%',
  padding: '9px 12px',
  border: '1px solid #CBD5E1',
  borderRadius: '9px',
  fontSize: '12.5px',
  color: '#0F172A',
  background: '#F8FAFC',
  boxSizing: 'border-box',
  outline: 'none'
};

const chipBtnStyle = {
  background: '#F0FDFA',
  border: '1px solid #99F6E4',
  color: '#0F766E',
  borderRadius: '999px',
  padding: '3px 10px',
  fontSize: '11px',
  fontWeight: '600',
  cursor: 'pointer'
};
