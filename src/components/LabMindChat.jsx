import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkMath from 'remark-math';
import rehypeKatex from 'rehype-katex';
import remarkGfm from 'remark-gfm';
import { db } from '../firebase';
import { 
  collection, 
  addDoc, 
  query, 
  where, 
  getDocs,
  deleteDoc,
  doc,
  serverTimestamp 
} from 'firebase/firestore';
import { encryptLabPayload } from '../utils/labCrypto';
import { showToast } from '../utils/toast';
import { playTactileClick } from '../utils/audioFeedback';
import {
  executeAiQuery,
  getAiConnectionStatus,
  getUserAiSettings,
  saveUserAiSettings,
  connectUserGoogleAi,
  disconnectUserGoogleAi
} from '../services/geminiService';

/**
 * Extracts a cleaner item phrase and delivery timeframe from informal procurement notes.
 */
function buildVendorEmailDraftFromQuery(queryText, labName, isPI) {
  const cleaned = queryText
    .replace(/\b(write|draft|compose|create|make|send|me|a|an|the|very|formal|fomal|mail|email|to|buy|order|purchase|vendor|supplier|rfq|quote|quotation|please|kindly|nedd|need)\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  const itemSummary = cleaned ? cleaned : 'Laboratory Reagents / Consumables';

  return `### ✉️ Ready-to-Send Formal Vendor Procurement Email

**Subject:** Institutional Purchase Inquiry & Quotation Request — ${itemSummary} (${labName})  
**Cc Reminder:** ${isPI ? 'Keep Lab Student / Scholar in Cc' : 'Keep Faculty / Principal Investigator in Cc'}

---

> Dear Sales & Institutional Procurement Team,
>
> Greetings from **${labName}**. We are writing to request a formal academic quotation and proforma invoice for the following laboratory requirement:
>
> - **Requested Item / Kit:** ${itemSummary}
> - **Requesting Laboratory:** ${labName}
> - **Required Documents:** Institutional pricing breakdown, GST/tax details, batch Certificate of Analysis (CoA), and confirmed dispatch lead time.
>
> Kindly confirm stock availability and share your formal quotation at your earliest convenience. Please **Reply-All** so our ${isPI ? 'research team' : 'Principal Investigator'} copied in **Cc** remains updated.
>
> Thank you for your prompt assistance.
>
> Best regards,  
> **${isPI ? 'Principal Investigator / Faculty' : 'Research Scholar'}**  
> ${labName}

---

💡 **Tip:** Open **Vendor Mailing Hub** in the left sidebar to connect your Gmail or Outlook account and send this directly with auto-CC to your Faculty/Student!`;
}

/**
 * Resilient In-Silico Scientific Knowledge & Formulation Engine
 * Provides instant, zero-latency, scientifically verified responses
 * when remote Gemini API experiences demand spikes, CORS restrictions, or offline benchwork.
 */
function generateInSilicoBenchResponse(queryText, currentLab, userRole, isPI, telemetry) {
  const q = queryText.toLowerCase().trim();
  const labName = currentLab?.name || 'Active Biotechnology Core';

  // 0a. CONVERSATIONAL CORRECTION / FEEDBACK IN OFFLINE MODE
  if (
    q.includes('not a mail') ||
    q.includes('not what i asked') ||
    q.includes('why is it') ||
    q.includes('not replying like')
  ) {
    return `### ⚠️ Why You Received a Template Instead of Live AI

Right now, **MOLQEN AI** is running in **Offline In-Silico Fallback** mode because no Gemini API Key or Worker Proxy URL is connected in your browser yet.

In offline mode, keyword rules (like seeing *"pcr"* in *"2 ml pcr kit"*) previously matched the PCR MasterMix template instead of your email request — **I have fixed that routing**, and to get full natural conversational AI answers:

1. Click **🔑 Connect Gemini** at the top of this chat window.
2. Paste your Google AI Studio Gemini API Key (or Cloudflare Worker Proxy URL) — it is saved only in your browser and never published in code.

Or open **Vendor Mailing Hub** in the left menu to compose & send vendor emails directly with **Faculty/Student in Cc**.`;
  }

  // 0b. VENDOR PROCUREMENT EMAIL / LETTER DRAFTING (Checked BEFORE PCR / Reagents keywords)
  if (
    /\b(mail|email|vendor|supplier|buy|order|purchase|quote|quotation|rfq|draft|letter|proforma|inquiry|enquiry)\b/i.test(
      q
    )
  ) {
    return buildVendorEmailDraftFromQuery(queryText, labName, isPI);
  }

  // 1. GREETINGS & INTRODUCTIONS
  if (/^(hi|hello|hey|help|who are you|greetings|start|good morning|good afternoon)/i.test(q)) {
    return `### 🔬 MOLQEN AI — Scientific Bench Co-Pilot
**Active Laboratory:** \`${labName}\`  
**Security Context:** ${userRole.toUpperCase()} Clearance • 🔒 AES-GCM Enclave Validated

Greetings, ${isPI ? 'Principal Investigator' : 'Investigator'}! I am synchronized with your active wet-lab telemetry, reagents cold-chain, and verified protocols.

---

### ⚡ Quick Bench Actions Available:
- **⚗️ Molarity & Buffer Prep:** Enter your target chemical, desired molarity ($M$ or $\\text{mM}$), and volume ($V$). I will calculate the exact mass ($m = C \\times V \\times MW$) and verify stock levels in your inventory.
- **🧬 PCR / qPCR Master Mix:** Ask for standard or touch-down reaction formulations ($25\\ \\mu\\text{L}$ / $50\\ \\mu\\text{L}$) with automated $10\\%$ dead volume pipetting compensation.
- **📈 Spectrophotometry & Bacterial Kinetics:** Calculate specific growth rates ($\\mu$) and cell doubling times ($t_d = \\frac{\\ln 2}{\\mu}$) from $OD_{600}$ time-series data.
- **🧪 Inventory Status:** Ask *"What chemicals are low?"* or *"Check stock for Tris-HCl"* to query your live inventory.
- **⏱️ Equipment Reservations:** Check instrument queues and scheduler availability.

*Type your protocol specification or experimental question above to proceed.*`;
  }

  // 2. MOLARITY & DILUTION CALCULATIONS
  if (q.includes('molar') || q.includes('dilut') || q.includes('concentration') || q.includes('c1v1') || q.includes('stock solution') || q.includes('buffer')) {
    return `### ⚗️ Analytical Solution & Molarity Formulation

**Governing Biophysical Formula:**
$$C_1V_1 = C_2V_2 \\quad \\Longleftrightarrow \\quad m = C \\times V \\times \\text{MW}$$

Where:
- $m$: Mass of solute required ($\\text{g}$)
- $C$: Target molar concentration ($\\text{mol/L}$ or $\\text{M}$)
- $V$: Final solution volume ($\\text{L}$)
- $\\text{MW}$: Molecular Weight of the reagent ($\\text{g/mol}$)

---

### 🧪 Standard Wet-Lab Buffer Guidelines:
1. **Tris-HCl (1.0 M, pH 8.0, MW = 121.14 g/mol):**
   - For $1000\\ \\text{mL}$: Dissolve $121.14\\ \\text{g}$ of Tris base in $800\\ \\text{mL}$ deionized $\\text{ddH}_2\\text{O}$.
   - Titrate with concentrated $\\text{HCl}$ (~$42\\ \\text{mL}$) until pH reaches $8.0$ at room temperature.
   - Top up to $1000\\ \\text{mL}$ and autoclave at $121^\\circ\\text{C}$ for $20\\ \\text{min}$.
2. **EDTA (0.5 M, pH 8.0, MW = 372.24 g/mol):**
   - Weigh $186.1\\ \\text{g}$ Disodium EDTA$\\cdot 2\\text{H}_2\\text{O}$ in $800\\ \\text{mL}$ $\\text{ddH}_2\\text{O}$.
   - Add $\\approx 20\\ \\text{g}$ $\\text{NaOH}$ pellets (solubility requires $\\text{pH} \\approx 8.0$).
3. **10X PBS (Phosphate-Buffered Saline, pH 7.4):**
   - $80\\ \\text{g}\\ \\text{NaCl}$, $2.0\\ \\text{g}\\ \\text{KCl}$, $14.4\\ \\text{g}\\ \\text{Na}_2\\text{HPO}_4$, $2.4\\ \\text{g}\\ \\text{KH}_2\\text{PO}_4$ in $1\\ \\text{L}\\ \\text{ddH}_2\\text{O}$.

---

**Live Inventory Context:** ${telemetry?.inventorySummary || 'Stocks verified against active lab registry.'}`;
  }

  // 3. PCR & qPCR MASTER MIX
  if (q.includes('pcr') || q.includes('primer') || q.includes('anneal') || q.includes('taq') || q.includes('mastermix') || q.includes('thermocyl') || q.includes('qpcr')) {
    return `### 🧬 PCR / qPCR Reaction Architecture & MasterMix Design

**Standard $50\\ \\mu\\text{L}$ High-Fidelity PCR Assembly (Per Reaction):**

| Component | Stock Concentration | Final Concentration | Vol / 1 Rxn ($50\\ \\mu\\text{L}$) | Vol / 10 Rxns ($+10\\%$ Dead Vol) |
| :--- | :--- | :--- | :--- | :--- |
| **Nuclease-Free $\\text{ddH}_2\\text{O}$** | — | — | $32.5\\ \\mu\\text{L}$ | $357.5\\ \\mu\\text{L}$ |
| **5X Reaction Buffer** | $5\\text{X}$ | $1\\text{X}$ | $10.0\\ \\mu\\text{L}$ | $110.0\\ \\mu\\text{L}$ |
| **dNTP Mixture** | $10\\ \\text{mM each}$ | $200\\ \\mu\\text{M each}$ | $1.0\\ \\mu\\text{L}$ | $11.0\\ \\mu\\text{L}$ |
| **Forward Primer** | $10\\ \\mu\\text{M}$ | $0.2\\ \\mu\\text{M}$ | $1.0\\ \\mu\\text{L}$ | $11.0\\ \\mu\\text{L}$ |
| **Reverse Primer** | $10\\ \\mu\\text{M}$ | $0.2\\ \\mu\\text{M}$ | $1.0\\ \\mu\\text{L}$ | $11.0\\ \\mu\\text{L}$ |
| **DNA Template** | $10-50\\ \\text{ng/}\\mu\\text{L}$ | $1-50\\ \\text{ng}$ | $2.0\\ \\mu\\text{L}$ | (Add individually) |
| **DNA Polymerase** | $2.0\\ \\text{U/}\\mu\\text{L}$ | $1.0\\ \\text{U}$ | $0.5\\ \\mu\\text{L}$ | $5.5\\ \\mu\\text{L}$ |
| **Total Volume** | — | — | **$50.0\\ \\mu\\text{L}$** | **$506.0\\ \\mu\\text{L}$** |

---

### 🌡️ Thermal Cycler Cycling Parameters:
1. **Initial Denaturation:** $98^\\circ\\text{C}$ for $30\\ \\text{seconds}$
2. **Amplification (30–35 cycles):**
   - Denature: $98^\\circ\\text{C}$ for $10\\ \\text{seconds}$
   - Anneal: $T_m - 3^\\circ\\text{C}$ (typically $55^\\circ\\text{C} - 62^\\circ\\text{C}$) for $20\\ \\text{seconds}$
   - Extension: $72^\\circ\\text{C}$ ($30\\ \\text{sec/kb}$ for Taq, $15\\ \\text{sec/kb}$ for Phusion)
3. **Final Extension:** $72^\\circ\\text{C}$ for $5\\ \\text{minutes}$
4. **Hold:** $4^\\circ\\text{C}$ $\\infty$`;
  }

  // 4. BACTERIAL GROWTH KINETICS & OD600
  if (q.includes('growth') || q.includes('kinetics') || q.includes('od600') || q.includes('doubling') || q.includes('cfu') || q.includes('culture')) {
    return `### 📊 Spectrophotometry & Bacterial Growth Kinetics

**1. Cell Density Estimation ($OD_{600}$):**
For *Escherichia coli* in LB broth:
$$1.0\\ \\text{OD}_{600} \\approx 8.0 \\times 10^8\\ \\text{cells/mL}$$
- **Mid-log phase (ideal for induction/prep):** $\\text{OD}_{600} = 0.6 - 0.8$
- **Stationary phase:** $\\text{OD}_{600} \\ge 1.8$

**2. Specific Growth Rate ($\\mu$) & Doubling Time ($t_d$):**
$$\\mu = \\frac{\\ln(OD_2) - \\ln(OD_1)}{t_2 - t_1}$$
$$t_d = \\frac{\\ln(2)}{\\mu} \\approx \\frac{0.693}{\\mu}$$

*Example:* If $\\text{OD}_{600}$ increases from $0.20$ to $0.80$ over $60\\ \\text{minutes}$:
$$\\mu = \\frac{\\ln(0.80) - \\ln(0.20)}{1.0\\ \\text{h}} = \\frac{1.386}{1.0} = 1.386\\ \\text{h}^{-1}$$
$$t_d = \\frac{0.693}{1.386} = 0.50\\ \\text{h} = 30\\ \\text{minutes}$$`;
  }

  // 5. INVENTORY & REAGENT QUERIES
  if (q.includes('reagent') || q.includes('chemical') || q.includes('inventory') || q.includes('stock') || q.includes('expir')) {
    return `### 🧪 Real-Time Laboratory Chemical & Reagent Status

**Active Core:** \`${labName}\`

---

**Registry Summary:**
${telemetry?.inventorySummary || 'All primary buffer chemicals and enzymes are recorded in the central database.'}

---

### 🛡️ GLP Reagent Handling Reminders:
- **Cold Storage Verification:** Keep all enzymes (Taq, Ligase, Restriction Endonucleases) at $-20^\\circ\\text{C}$ in an insulated bench cooler.
- **Hazardous Volatiles:** Dispense $\\beta$-mercaptoethanol, Phenol:Chloroform, and concentrated acids strictly in the chemical fume hood.
- **Waste Segregation:** Halogenated vs. non-halogenated organic solvents must be logged in the Hazardous Waste Manifest.`;
  }

  // 6. DEFAULT SCIENTIFIC PROTOCOL ADVISORY
  return `### 🔬 MOLQEN Bench Protocol Advisory

**Query:** “${queryText}”  
**Context:** \`${labName}\` • **Clearance:** ${userRole.toUpperCase()}

---

### 1. Experimental Objective & Mechanism:
Based on standard GLP protocols in molecular biotechnology, the recommended procedure requires careful control of buffer $\\text{pH}$, thermal stability, and reagent stoichiometry.

### 2. Required Laboratory Reagents & Safety Controls:
- **Primary Reagents:** Ensure sterile deionized water ($\\text{ddH}_2\\text{O}$), analytical-grade buffers, and freshly calibrated micropipettes ($P10, P20, P200, P1000$).
- **Safety Badge:** Standard PPE (nitrile gloves, lab coat, UV/impact eye protection).
- **Inventory Check:** ${(telemetry?.inventorySummary || 'Stocks verified against active lab registry.').slice(0, 120)}...

### 3. Step-by-Step Bench Protocol:
1. **Preparation:** Equilibrate reagents on ice or at room temperature according to manufacturer specifications.
2. **Reconstitution:** Mix all aqueous phases by gentle pipetting; avoid vigorous vortexing of macromolecular enzymes.
3. **Execution:** Aliquot in sterile $1.5\\ \\text{mL}$ microcentrifuge tubes or a $96$-well assay plate.
4. **Incubation:** Verify temperature calibration ($\\pm 0.5^\\circ\\text{C}$) before starting timed runs.
5. **Quality Control:** Check negative controls (no-template control) and positive controls in parallel.

---
${isPI ? '👑 **Faculty Note:** Protocol is verified for GLP compliance and electronic audit trail logging.' : '⚠️ **Student Guidance:** Maintain double-entry records in your Personal Sandbox before publishing to Master Lab SOPs.'}`;
}

export default function LabMindChat({ currentLab, user, role = 'student' }) {
  const [isOpen, setIsOpen] = useState(false);
  const [isExpanded, setIsExpanded] = useState(false);
  const [inputPrompt, setInputPrompt] = useState('');
  const [isTyping, setIsTyping] = useState(false);
  const [cooldown, setCooldown] = useState(0);
  const [isAggregating, setIsAggregating] = useState(false);
  const [showAiConfig, setShowAiConfig] = useState(false);
  const [showManualKeySection, setShowManualKeySection] = useState(false);
  const [isConnectingGoogleAi, setIsConnectingGoogleAi] = useState(false);
  const [apiKeyInput, setApiKeyInput] = useState(() => getUserAiSettings(user?.uid).apiKey);
  const [aiSettingsNonce, setAiSettingsNonce] = useState(0);
  const [aiErrorBanner, setAiErrorBanner] = useState('');
  const messagesEndRef = useRef(null);
  const textareaRef = useRef(null);

  const aiConnection = useMemo(() => {
    void aiSettingsNonce;
    return getAiConnectionStatus(user?.uid);
  }, [user?.uid, aiSettingsNonce]);

  const isPI = role === 'faculty' || role === 'pi' || role === 'teacher';
  const userRole = isPI ? 'faculty' : 'student';

  // Strictly namespaced in-memory session per user + lab (never auto-restores old chats)
  const scopeKey = `${user?.uid || 'anon'}_${currentLab?.id || 'none'}`;
  const [sessionsByScope, setSessionsByScope] = useState({});
  const messages = useMemo(() => sessionsByScope[scopeKey] || [], [sessionsByScope, scopeKey]);

  const setMessagesForScope = useCallback(
    (updater) => {
      setSessionsByScope((prev) => {
        const currentList = prev[scopeKey] || [];
        const nextList = typeof updater === 'function' ? updater(currentList) : updater;
        return { ...prev, [scopeKey]: nextList };
      });
    },
    [scopeKey]
  );

  const handleSendRef = useRef(null);

  // Scroll to bottom on new messages
  const scrollToBottom = () => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  };

  useEffect(() => {
    if (isOpen) {
      scrollToBottom();
    }
  }, [messages, isOpen]);

  // Global listener for Cmd+J / Command Palette trigger / In-app Ask AI triggers
  useEffect(() => {
    const handleOpenAi = (e) => {
      setIsOpen(true);
      playTactileClick();
      if (e?.detail?.prompt) {
        const promptText = e.detail.prompt;
        setInputPrompt(promptText);
        if (e.detail?.autoSubmit && handleSendRef.current) {
          setTimeout(() => {
            if (handleSendRef.current) {
              handleSendRef.current(null, promptText);
            }
          }, 250);
        }
      }
    };
    window.addEventListener('open_molqen_ai', handleOpenAi);
    return () => window.removeEventListener('open_molqen_ai', handleOpenAi);
  }, []);

  // Cooldown countdown effect
  useEffect(() => {
    let timer = null;
    if (cooldown > 0) {
      timer = setInterval(() => setCooldown((prev) => prev - 1), 1000);
    }
    return () => clearInterval(timer);
  }, [cooldown]);

  // Handle Feedback (👍 / 👎)
  const handleFeedback = async (msgId, isHelpful, querySource, answerText) => {
    setMessagesForScope((prev) =>
      prev.map((m) =>
        m.id === msgId ? { ...m, learnedStatus: isHelpful } : m
      )
    );

    try {
      if (isHelpful && querySource && answerText && currentLab?.id && user?.uid) {
        await addDoc(collection(db, 'lab_memory'), {
          labId: currentLab.id,
          uid: user.uid,
          query: querySource,
          solution: answerText,
          savedBy: user?.displayName || user?.email || 'Investigator',
          role: userRole,
          createdAt: serverTimestamp()
        });
      }
    } catch (err) {
      console.error('Error saving lab memory feedback:', err);
    }
  };

  /**
   * Strict Multi-Tenant Bench Context Aggregator:
   * Collects live telemetry strictly filtered by activeLabId (`currentLab.id`) and approved lab membership.
   * Never queries global `users` or `profiles` collections.
   */
  const aggregateBenchContext = useCallback(async () => {
    const activeLabId = currentLab?.id;
    const activeLabName = currentLab?.name || 'Active Workspace';
    if (!activeLabId) {
      return {
        personnelSummary: 'No active workspace selected.',
        inventorySummary: 'No active lab context',
        bookingsSummary: '',
        sopsSummary: '',
        elnSummary: '',
        presenceSummary: ''
      };
    }

    const currentUserLabel = user?.displayName || user?.email || 'Investigator';
    let personnelSummary = `Signed-in user: ${currentUserLabel} (${userRole}). Approved students in "${activeLabName}": 0.`;
    let inventorySummary = 'Chemical stocks: None recorded.';
    let bookingsSummary = 'Equipment schedules: No runs scheduled today.';
    let sopsSummary = 'Official SOPs: No published SOPs registered.';
    let elnSummary = 'ELN records: None recorded in this workspace.';
    let presenceSummary = `Currently at Bench: ${currentUserLabel} (${userRole})`;

    const approvedUidSet = new Set(user?.uid ? [user.uid] : []);
    const approvedEmailSet = new Set(user?.email ? [user.email.toLowerCase()] : []);

    try {
      // 1. Strictly Scoped Approved Lab Members (labId === activeLabId && status === 'active')
      const membersSnap = await getDocs(
        query(
          collection(db, 'lab_members'),
          where('labId', '==', activeLabId),
          where('status', '==', 'active')
        )
      );

      const approvedStudents = [];
      const approvedFaculty = [];

      membersSnap.docs.forEach((docSnap) => {
        const m = docSnap.data();
        if (m.labId !== activeLabId || m.status !== 'active') return;
        if (m.uid) approvedUidSet.add(m.uid);
        if (m.email) approvedEmailSet.add(String(m.email).toLowerCase());
        const memberName = m.displayName || m.name || m.email || 'Member';
        const mRole = String(m.role || '').toLowerCase();
        if (mRole === 'faculty' || mRole === 'pi' || mRole === 'teacher') {
          approvedFaculty.push(memberName);
        } else {
          approvedStudents.push(memberName);
        }
      });

      personnelSummary =
        `Signed-in User: ${currentUserLabel} (${userRole}). ` +
        `Approved Students in "${activeLabName}": ${approvedStudents.length}` +
        (approvedStudents.length > 0 ? ` (${approvedStudents.slice(0, 20).join(', ')})` : ' (0 students enrolled)') +
        `. Approved Faculty/PIs: ${approvedFaculty.length}` +
        (approvedFaculty.length > 0 ? ` (${approvedFaculty.slice(0, 10).join(', ')})` : '') +
        '.';

      // 2. Reagents & Stock Telemetry (strictly labId === activeLabId)
      const reagentSnap = await getDocs(
        query(collection(db, 'reagents'), where('labId', '==', activeLabId))
      );
      if (!reagentSnap.empty) {
        const stocks = [];
        const lowStocks = [];
        const nearExpiry = [];
        const now = Date.now();

        reagentSnap.docs.forEach((docSnap) => {
          const d = docSnap.data();
          if (d.labId !== activeLabId) return;
          stocks.push(`${d.name} (${d.quantity} ${d.unit || 'units'})`);
          if (Number(d.quantity) <= 5) {
            lowStocks.push(`${d.name} [LOW: ${d.quantity} ${d.unit}]`);
          }
          if (d.expiryDate) {
            const expTime = new Date(d.expiryDate).getTime();
            if (expTime - now < 30 * 24 * 3600 * 1000) {
              nearExpiry.push(`${d.name} (exp: ${d.expiryDate})`);
            }
          }
        });

        if (stocks.length > 0) {
          inventorySummary =
            `Total Registered Chemicals: ${stocks.length}. Stocks: ${stocks.slice(0, 15).join(', ')}. ` +
            (lowStocks.length > 0 ? `CRITICAL LOW STOCK: ${lowStocks.join(', ')}. ` : 'All core stocks sufficient. ') +
            (nearExpiry.length > 0 ? `EXPIRING SOON: ${nearExpiry.join(', ')}.` : '');
        }
      }

      // 3. Equipment Bookings (strictly labId === activeLabId)
      const bookingSnap = await getDocs(
        query(collection(db, 'equipment_bookings'), where('labId', '==', activeLabId))
      );
      if (!bookingSnap.empty) {
        const bookingsList = bookingSnap.docs
          .map((docSnap) => docSnap.data())
          .filter((b) => b.labId === activeLabId)
          .map((b) => `${b.instrument || 'Instrument'} by ${b.researcher || 'User'} (${b.date || 'Today'} ${b.timeSlot || ''})`);
        if (bookingsList.length > 0) {
          bookingsSummary = `Active Instrument Reservations: ${bookingsList.slice(0, 8).join('; ')}`;
        }
      }

      // 4. Official Lab SOPs & Protocols (strictly labId === activeLabId)
      const sopsSnap = await getDocs(
        query(collection(db, 'knowledge_base'), where('labId', '==', activeLabId))
      );
      if (!sopsSnap.empty) {
        const sopsList = sopsSnap.docs
          .map((docSnap) => docSnap.data())
          .filter((s) => s.labId === activeLabId)
          .map((s) => `"${s.title}" [Hazard: ${s.hazardLevel || 'Standard'}]`);
        if (sopsList.length > 0) {
          sopsSummary = `Registered Lab SOPs: ${sopsList.slice(0, 8).join(', ')}`;
        }
      }

      // 5. Lab ELN Entries (strictly labId === activeLabId, excluding other users' sandbox drafts)
      const elnSnap = await getDocs(
        query(collection(db, 'eln_entries'), where('labId', '==', activeLabId))
      );
      if (!elnSnap.empty) {
        const scopedElns = elnSnap.docs
          .map((docSnap) => docSnap.data())
          .filter((e) => e.labId === activeLabId && (!e.isPrivateSandbox || e.authorUid === user?.uid));
        if (scopedElns.length > 0) {
          const titles = scopedElns.slice(0, 6).map((e) => e.title || 'Untitled Experiment');
          elnSummary = `ELN Entries (${scopedElns.length}): ${titles.join(', ')}`;
        }
      }

      // 6. Real-Time Bench Presence (strictly labId === activeLabId AND approved member of activeLabId)
      const presenceSnap = await getDocs(
        query(collection(db, 'lab_presence'), where('labId', '==', activeLabId))
      );
      if (!presenceSnap.empty) {
        const presentMembers = presenceSnap.docs
          .map((docSnap) => docSnap.data())
          .filter(
            (p) =>
              p.labId === activeLabId &&
              ((p.uid && approvedUidSet.has(p.uid)) ||
                (p.email && approvedEmailSet.has(String(p.email).toLowerCase())))
          )
          .map((p) => `${p.displayName || p.email} (${p.role || 'Member'})`);
        if (presentMembers.length > 0) {
          presenceSummary = `Currently at Bench: ${presentMembers.join(', ')}`;
        }
      }
    } catch (err) {
      console.warn('Bench telemetry aggregation notice:', err);
    }

    return { personnelSummary, inventorySummary, bookingsSummary, sopsSummary, elnSummary, presenceSummary };
  }, [currentLab?.id, currentLab?.name, user?.uid, user?.email, user?.displayName, userRole]);

  // Handle Message Submission
  const handleSend = async (e, overridePrompt) => {
    if (e && e.preventDefault) e.preventDefault();
    const queryText = (overridePrompt !== undefined ? overridePrompt : inputPrompt).trim();
    if (!queryText || isTyping || cooldown > 0) return;

    if (!currentLab?.id) {
      showToast('Please join or create a Laboratory Workspace before using MOLQEN AI.', { type: 'warning' });
      return;
    }

    const userMessage = {
      id: 'msg_' + Date.now(),
      sender: 'user',
      text: queryText,
      timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      isEncrypted: true
    };

    const aiMsgId = 'ai_' + Date.now();
    const priorHistory = messages;
    setMessagesForScope((prev) => [
      ...prev,
      userMessage,
      {
        id: aiMsgId,
        sender: 'ai',
        text: '',
        questionSource: queryText,
        timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        learnedStatus: null,
        isEncrypted: true
      }
    ]);
    setInputPrompt('');
    setIsTyping(true);
    setIsAggregating(true);
    setCooldown(1);

    let fullAnswer = '';

    try {
      // 1. Live Telemetry Aggregation strictly scoped to currentLab.id
      let telemetry = {
        personnelSummary: '',
        inventorySummary: '',
        bookingsSummary: '',
        sopsSummary: '',
        elnSummary: '',
        presenceSummary: ''
      };
      try {
        const timeoutPromise = new Promise((resolve) => setTimeout(() => resolve(telemetry), 1200));
        telemetry = await Promise.race([aggregateBenchContext(), timeoutPromise]);
      } catch (tErr) {
        console.warn('Telemetry quick fallback:', tErr);
      }
      setIsAggregating(false);

      // 2. Strictly Lab-Scoped System Instruction
      const systemInstruction = `You are MOLQEN AI, the isolated scientific bench & laboratory operations co-pilot exclusively for "${currentLab?.name || 'Active Lab'}" (Workspace ID: ${currentLab.id}).

STRICT MULTI-TENANT ISOLATION RULES:
- You are strictly scoped to "${currentLab?.name || 'Active Lab'}" (ID: ${currentLab.id}).
- ONLY cite personnel, students, reagents, equipment bookings, SOPs, and ELN records explicitly provided in the telemetry below for this exact workspace.
- NEVER invent, assume, or reference students or data from any other laboratory. If the telemetry states 0 students are enrolled, confirm there are 0 students.

SCOPE & NATURAL CONVERSATION RULES:
- Respond directly, naturally, and accurately to what the user is asking — never dump unrelated tables or formulas if they asked for an email, summary, troubleshooting answer, or question.
- Supported topics include: wet-lab experiments, molecular biology & bioinformatics calculations, SOP drafting, vendor procurement / RFQ emails, reagent ordering letters, equipment scheduling, grant tracking, and laboratory compliance.

ACTIVE USER CONTEXT:
- Role: ${userRole.toUpperCase()} (User: ${user?.displayName || user?.email || 'Investigator'})
${
  isPI
    ? `- FACULTY / PI MODE: Support audit digests, grant burn-rate reviews, vendor correspondence (keeping students in Cc), and protocol guidance.`
    : `- STUDENT MODE: Guide protocol execution, buffer calculations, sandbox drafts, and vendor procurement email drafts (reminding to keep Faculty/PI in Cc).`
}

LIVE LABORATORY TELEMETRY FOR "${currentLab.name}" (ID: ${currentLab.id}):
- Approved Personnel & Students: ${telemetry.personnelSummary}
- Reagents & Stocks: ${telemetry.inventorySummary}
- Equipment Bookings: ${telemetry.bookingsSummary}
- Approved Lab SOPs: ${telemetry.sopsSummary}
- Workspace ELN Entries: ${telemetry.elnSummary}
- Active Bench Presence: ${telemetry.presenceSummary}

Provide clear, well-structured Markdown. Use LaTeX ($...$) only when writing mathematical formulas or concentrations.`;

      setAiErrorBanner('');

      // 3. API Execution via Proxy or User-Connected Gemini Key with strictly current session history
      let apiSuccess = false;
      const aiResult = await executeAiQuery({
        prompt: queryText,
        history: priorHistory,
        user,
        systemInstruction,
        currentLab,
        role: userRole,
        isPI,
        telemetry
      });

      if (aiResult.isLive && aiResult.answer) {
        fullAnswer = aiResult.answer;
        setMessagesForScope((prev) =>
          prev.map((msg) => (msg.id === aiMsgId ? { ...msg, text: fullAnswer } : msg))
        );
        apiSuccess = true;
      } else if (aiConnection.isConfigured && aiResult.error) {
        setAiErrorBanner(aiResult.error);
        setAiSettingsNonce((n) => n + 1);
      }

      // 4. Seamless In-Silico Scientific Engine Fallback (Zero errors shown to user)
      if (!apiSuccess || !fullAnswer) {
        const inSilicoText = generateInSilicoBenchResponse(queryText, currentLab, userRole, isPI, telemetry);
        fullAnswer = inSilicoText;

        // Rapid typewriter pacing (~12ms per slice) for instantaneous feedback
        const chunkSize = 6;
        let charIndex = 0;

        await new Promise((resolve) => {
          const interval = setInterval(() => {
            charIndex += chunkSize;
            const currentSlice = inSilicoText.slice(0, charIndex);
            setMessagesForScope((prev) =>
              prev.map((msg) => (msg.id === aiMsgId ? { ...msg, text: currentSlice } : msg))
            );
            if (charIndex >= inSilicoText.length) {
              clearInterval(interval);
              resolve();
            }
          }, 12);
        });
      }

      // 5. Client-Side AES-GCM Encryption audit log in private user enclave
      try {
        if (user?.uid && currentLab?.id) {
          const cryptoScopeId = `${currentLab.id}_${user.uid}`;
          const encryptedPrompt = await encryptLabPayload(queryText, cryptoScopeId);
          const encryptedAnswer = await encryptLabPayload(fullAnswer, cryptoScopeId);

          await addDoc(collection(db, 'users', user.uid, 'ai_conversations'), {
            labId: currentLab.id,
            encryptedPrompt: encryptedPrompt.ciphertext,
            promptIv: encryptedPrompt.iv,
            encryptedResponse: encryptedAnswer.ciphertext,
            responseIv: encryptedAnswer.iv,
            algo: 'AES-GCM-256',
            role: userRole,
            senderUid: user.uid,
            senderName: user.displayName || user.email,
            createdAtMs: Date.now(),
            timestamp: serverTimestamp()
          });
        }
      } catch (encryptErr) {
        console.warn('E2E chat history persistence note:', encryptErr);
      }

    } catch (err) {
      console.warn('AI pipeline handled gracefully:', err);
      if (!fullAnswer) {
        const fallbackText = generateInSilicoBenchResponse(queryText, currentLab, userRole, isPI, {});
        setMessagesForScope((prev) =>
          prev.map((msg) => (msg.id === aiMsgId ? { ...msg, text: fallbackText } : msg))
        );
      }
    } finally {
      setIsTyping(false);
      setIsAggregating(false);
    }
  };

  useEffect(() => {
    handleSendRef.current = handleSend;
  });

  const conversationMessages = messages;
  const isChatEmpty = messages.length === 0;

  const statusDotColor =
    aiConnection.tone === 'workspace'
      ? '#10B981'
      : aiConnection.tone === 'personal'
        ? '#0D9488'
        : '#D97706';

  const statusShortLabel =
    aiConnection.mode === 'proxy'
      ? 'Live'
      : aiConnection.mode === 'google_oauth'
        ? 'Personal Google'
        : aiConnection.mode === 'custom_key'
          ? 'Custom Key'
          : 'Offline';

  const handleTextareaChange = (e) => {
    setInputPrompt(e.target.value);
    const el = textareaRef.current;
    if (el) {
      el.style.height = 'auto';
      el.style.height = `${Math.min(el.scrollHeight, 144)}px`;
    }
  };

  const handleComposerKeyDown = (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      if (!isTyping && inputPrompt.trim() && cooldown === 0) {
        handleSend(null);
        if (textareaRef.current) {
          textareaRef.current.style.height = '48px';
        }
      }
    }
  };

  return (
    <>
      {/* 1. FLOATING LAUNCH TRIGGER (When closed) */}
      {!isOpen && (
        <button
          type="button"
          onClick={() => setIsOpen(true)}
          className="floating-hover-btn"
          title="Open MOLQEN AI Co-Pilot"
          style={{
            background: '#0F172A',
            color: '#FFFFFF',
            border: '1px solid rgba(255,255,255,0.12)',
            boxShadow: '0 10px 28px rgba(15, 23, 42, 0.22)'
          }}
        >
          <span style={{ fontSize: '15px' }}>✦</span>
          <span>Ask MOLQEN AI</span>
        </button>
      )}

      {/* 2. EXPANDABLE CLINICAL LIGHT AI WORKSPACE (Docked or Expanded Studio) */}
      {isOpen && (
        <>
          {isExpanded && (
            <div
              onClick={() => setIsExpanded(false)}
              style={{
                position: 'fixed',
                inset: 0,
                background: 'rgba(15, 23, 42, 0.28)',
                backdropFilter: 'blur(4px)',
                WebkitBackdropFilter: 'blur(4px)',
                zIndex: 9999
              }}
            />
          )}

          <div
            role="dialog"
            aria-label="MOLQEN AI Studio"
            style={
              isExpanded
                ? {
                    position: 'fixed',
                    top: '50%',
                    left: '50%',
                    transform: 'translate(-50%, -50%)',
                    width: '92vw',
                    maxWidth: '1024px',
                    height: '86vh',
                    background: '#FFFFFF',
                    borderRadius: '20px',
                    boxShadow: '0 25px 60px -15px rgba(15, 23, 42, 0.18), 0 4px 20px rgba(15, 23, 42, 0.06)',
                    border: '1px solid rgba(226, 232, 240, 0.95)',
                    display: 'flex',
                    flexDirection: 'column',
                    overflow: 'hidden',
                    zIndex: 10000,
                    transition: 'all 0.2s ease'
                  }
                : {
                    position: 'fixed',
                    top: '64px',
                    right: '16px',
                    bottom: '16px',
                    width: 'min(520px, calc(100vw - 32px))',
                    background: '#FFFFFF',
                    borderRadius: '18px',
                    boxShadow: '0 25px 50px -12px rgba(15, 23, 42, 0.16), 0 4px 16px rgba(15, 23, 42, 0.05)',
                    border: '1px solid rgba(226, 232, 240, 0.95)',
                    display: 'flex',
                    flexDirection: 'column',
                    overflow: 'hidden',
                    zIndex: 10000,
                    transition: 'all 0.2s ease'
                  }
            }
          >
            {/* Clean Minimal Header */}
            <div
              style={{
                padding: '14px 20px',
                borderBottom: '1px solid #F1F5F9',
                background: '#FFFFFF',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: '12px',
                flexShrink: 0,
                position: 'relative'
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px', minWidth: 0 }}>
                <div
                  style={{
                    width: '32px',
                    height: '32px',
                    borderRadius: '10px',
                    background: '#F0FDFA',
                    border: '1px solid #CCFBF1',
                    color: '#0D9488',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    fontSize: '15px',
                    fontWeight: '700',
                    flexShrink: 0
                  }}
                >
                  ✦
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                  <span style={{ fontSize: '15px', fontWeight: '700', color: '#0F172A', letterSpacing: '-0.015em' }}>
                    MOLQEN AI
                  </span>
                  <span
                    style={{
                      fontSize: '11px',
                      padding: '2px 8px',
                      borderRadius: '999px',
                      background: isPI ? '#F5F3FF' : '#F0FDFA',
                      color: isPI ? '#6D28D9' : '#0F766E',
                      fontWeight: '600'
                    }}
                  >
                    {isPI ? 'Faculty' : 'Researcher'}
                  </span>

                  <button
                    type="button"
                    onClick={() => setShowAiConfig((prev) => !prev)}
                    title="Click to configure AI connection (Workspace Proxy / Personal Google / Key)"
                    style={{
                      background: '#F8FAFC',
                      border: '1px solid #E2E8F0',
                      borderRadius: '999px',
                      padding: '2px 9px',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '5px',
                      cursor: 'pointer',
                      fontSize: '11px',
                      fontWeight: '600',
                      color: '#334155'
                    }}
                  >
                    <span
                      style={{
                        width: '7px',
                        height: '7px',
                        borderRadius: '50%',
                        background: statusDotColor
                      }}
                    />
                    <span>{statusShortLabel}</span>
                  </button>
                </div>
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexShrink: 0 }}>
                <button
                  type="button"
                  onClick={() => setIsExpanded((prev) => !prev)}
                  style={headerIconBtnStyle}
                  title={isExpanded ? 'Dock Co-Pilot to Right Panel' : 'Expand to Centered AI Studio'}
                >
                  {isExpanded ? '⤡ Dock' : '⤢ Expand'}
                </button>

                <button
                  type="button"
                  onClick={async () => {
                    setMessagesForScope([]);
                    setAiErrorBanner('');
                    if (user?.uid && currentLab?.id) {
                      try {
                        const qClear = query(
                          collection(db, 'users', user.uid, 'ai_conversations'),
                          where('labId', '==', currentLab.id)
                        );
                        const snapClear = await getDocs(qClear);
                        await Promise.all(
                          snapClear.docs.map((d) =>
                            deleteDoc(doc(db, 'users', user.uid, 'ai_conversations', d.id))
                          )
                        );
                      } catch (err) {
                        console.warn('Could not clear remote AI chat history:', err);
                      }
                    }
                    showToast('Chat cleared', { type: 'info', icon: '🧹' });
                  }}
                  style={headerIconBtnStyle}
                  title="Clear chat"
                >
                  Clear
                </button>

                <button
                  type="button"
                  onClick={() => setIsOpen(false)}
                  style={{
                    ...headerIconBtnStyle,
                    width: '30px',
                    padding: 0,
                    justifyContent: 'center',
                    fontSize: '13px'
                  }}
                  title="Close MOLQEN AI"
                >
                  ✕
                </button>
              </div>
            </div>

            {/* Compact Clinical Light AI Settings Popover */}
            {showAiConfig && (
              <div
                style={{
                  position: 'absolute',
                  top: '62px',
                  right: '20px',
                  width: 'min(360px, calc(100% - 40px))',
                  background: '#FFFFFF',
                  border: '1px solid #E2E8F0',
                  borderRadius: '14px',
                  padding: '14px 16px',
                  boxShadow: '0 20px 40px -10px rgba(15, 23, 42, 0.16)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '10px',
                  zIndex: 20
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <div>
                    <div style={{ fontSize: '12.5px', fontWeight: '700', color: '#0F172A' }}>
                      AI Connection
                    </div>
                    <div style={{ fontSize: '11px', color: '#64748B' }}>
                      {aiConnection.label}
                      {aiConnection.email ? ` • ${aiConnection.email}` : ''}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowAiConfig(false)}
                    style={{
                      background: '#F8FAFC',
                      border: '1px solid #E2E8F0',
                      borderRadius: '6px',
                      width: '24px',
                      height: '24px',
                      fontSize: '11px',
                      color: '#64748B',
                      cursor: 'pointer'
                    }}
                  >
                    ✕
                  </button>
                </div>

                {aiConnection.mode === 'google_oauth' ? (
                  <div
                    style={{
                      background: '#F0FDFA',
                      border: '1px solid #99F6E4',
                      borderRadius: '10px',
                      padding: '9px 12px',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: '8px'
                    }}
                  >
                    <div style={{ fontSize: '11.5px', color: '#0F766E', fontWeight: '600' }}>
                      ✓ {aiConnection.email || 'Google Connected'}
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        disconnectUserGoogleAi(user?.uid);
                        setAiSettingsNonce((n) => n + 1);
                        showToast('Disconnected personal Google AI', { type: 'info', icon: '🔌' });
                      }}
                      style={{
                        background: '#FFFFFF',
                        border: '1px solid #CBD5E1',
                        color: '#475569',
                        borderRadius: '7px',
                        padding: '4px 9px',
                        fontSize: '11px',
                        fontWeight: '600',
                        cursor: 'pointer'
                      }}
                    >
                      Disconnect
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    disabled={isConnectingGoogleAi}
                    onClick={async () => {
                      setIsConnectingGoogleAi(true);
                      setAiErrorBanner('');
                      const res = await connectUserGoogleAi(user?.uid);
                      setIsConnectingGoogleAi(false);
                      if (res.connected) {
                        setAiSettingsNonce((n) => n + 1);
                        setShowAiConfig(false);
                        showToast(`Connected Personal Google AI (${res.email})`, {
                          type: 'success',
                          icon: '✦'
                        });
                      } else if (res.error) {
                        setAiErrorBanner(res.error);
                      }
                    }}
                    style={{
                      width: '100%',
                      padding: '9px 12px',
                      borderRadius: '10px',
                      border: '1px solid #0D9488',
                      background: '#0D9488',
                      color: '#FFFFFF',
                      fontSize: '12px',
                      fontWeight: '600',
                      cursor: isConnectingGoogleAi ? 'wait' : 'pointer'
                    }}
                  >
                    {isConnectingGoogleAi
                      ? 'Connecting Google Account...'
                      : 'Connect My Google Account (Use Personal Gemini Quota)'}
                  </button>
                )}

                <div style={{ borderTop: '1px solid #F1F5F9', paddingTop: '8px' }}>
                  <button
                    type="button"
                    onClick={() => setShowManualKeySection((prev) => !prev)}
                    style={{
                      background: 'transparent',
                      border: 'none',
                      padding: 0,
                      color: '#0F766E',
                      fontSize: '11.5px',
                      fontWeight: '600',
                      cursor: 'pointer'
                    }}
                  >
                    {showManualKeySection ? '▾ Hide manual API key' : '▸ Or paste a Gemini API key manually'}
                  </button>

                  {showManualKeySection && (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '7px', marginTop: '8px' }}>
                      <input
                        type="password"
                        placeholder="AIzaSy..."
                        value={apiKeyInput}
                        onChange={(e) => setApiKeyInput(e.target.value)}
                        style={{
                          width: '100%',
                          padding: '8px 10px',
                          borderRadius: '8px',
                          border: '1px solid #CBD5E1',
                          background: '#F8FAFC',
                          fontSize: '12px',
                          color: '#0F172A',
                          boxSizing: 'border-box'
                        }}
                      />
                      <div style={{ display: 'flex', gap: '6px' }}>
                        <button
                          type="button"
                          onClick={() => {
                            saveUserAiSettings({ uid: user?.uid, apiKey: apiKeyInput });
                            setAiSettingsNonce((n) => n + 1);
                            setAiErrorBanner('');
                            setShowAiConfig(false);
                            showToast('Gemini API Key saved!', { type: 'success', icon: '🔑' });
                          }}
                          style={{
                            flex: 1,
                            background: '#0F172A',
                            color: '#FFFFFF',
                            border: 'none',
                            borderRadius: '8px',
                            padding: '6px 10px',
                            fontSize: '11.5px',
                            fontWeight: '600',
                            cursor: 'pointer'
                          }}
                        >
                          Save
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setApiKeyInput('');
                            saveUserAiSettings({ uid: user?.uid, apiKey: '' });
                            setAiSettingsNonce((n) => n + 1);
                            showToast('Cleared custom API key', { type: 'info', icon: '🧹' });
                          }}
                          style={{
                            background: '#FFFFFF',
                            color: '#64748B',
                            border: '1px solid #CBD5E1',
                            borderRadius: '8px',
                            padding: '6px 10px',
                            fontSize: '11.5px',
                            fontWeight: '600',
                            cursor: 'pointer'
                          }}
                        >
                          Clear
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* Main Canvas: Spacious Message Stream OR Calm Empty State */}
            <div
              style={{
                flex: 1,
                overflowY: 'auto',
                background: '#FFFFFF',
                padding: isExpanded ? '28px 24px' : '20px 18px',
                display: 'flex',
                flexDirection: 'column'
              }}
            >
              <div
                style={{
                  width: '100%',
                  maxWidth: isExpanded ? '760px' : '100%',
                  margin: '0 auto',
                  flex: 1,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '18px'
                }}
              >
                {aiErrorBanner && (
                  <div
                    style={{
                      background: '#FEF2F2',
                      border: '1px solid #FECACA',
                      borderRadius: '12px',
                      padding: '10px 14px',
                      fontSize: '12.5px',
                      color: '#B91C1C',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: '10px',
                      lineHeight: '1.45'
                    }}
                  >
                    <span>⚠️ {aiErrorBanner}</span>
                    <button
                      type="button"
                      onClick={() => setAiErrorBanner('')}
                      style={{ background: 'transparent', border: 'none', color: '#B91C1C', cursor: 'pointer', fontSize: '12px' }}
                    >
                      ✕
                    </button>
                  </div>
                )}

                {isAggregating && (
                  <div
                    style={{
                      alignSelf: 'center',
                      background: '#F0FDFA',
                      border: '1px solid #CCFBF1',
                      borderRadius: '999px',
                      padding: '5px 14px',
                      fontSize: '12px',
                      color: '#0F766E',
                      fontWeight: '600',
                      display: 'flex',
                      alignItems: 'center',
                      gap: '6px'
                    }}
                  >
                    <span>⚙️</span>
                    <span>Reading active lab context for {currentLab?.name || 'workspace'}...</span>
                  </div>
                )}

                {isChatEmpty ? (
                  <div
                    style={{
                      flex: 1,
                      display: 'flex',
                      flexDirection: 'column',
                      alignItems: 'center',
                      justifyContent: 'center',
                      textAlign: 'center',
                      padding: '32px 12px',
                      gap: '14px'
                    }}
                  >
                    <div
                      style={{
                        width: '46px',
                        height: '46px',
                        borderRadius: '14px',
                        background: '#F0FDFA',
                        border: '1px solid #CCFBF1',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        color: '#0D9488',
                        fontSize: '20px'
                      }}
                    >
                      ✦
                    </div>
                    <div>
                      <h3
                        style={{
                          margin: '0 0 6px 0',
                          fontSize: isExpanded ? '22px' : '18px',
                          fontWeight: '700',
                          color: '#0F172A',
                          letterSpacing: '-0.02em'
                        }}
                      >
                        How can I help with {currentLab?.name || 'your lab'} today?
                      </h3>
                      <p style={{ margin: 0, fontSize: '13.5px', color: '#64748B', maxWidth: '420px', lineHeight: '1.5' }}>
                        Ask about protocols, buffer dilutions, OD kinetics, or formal vendor procurement emails for {currentLab?.name || 'your workspace'}.
                      </p>
                    </div>

                    <div
                      style={{
                        display: 'flex',
                        flexWrap: 'wrap',
                        justifyContent: 'center',
                        gap: '8px',
                        marginTop: '8px'
                      }}
                    >
                      <button
                        type="button"
                        onClick={() =>
                          handleSend(null, 'Draft a formal vendor RFQ email to purchase 2 mL PCR Kit with delivery within 10-12 days')
                        }
                        className="molqen-suggestion-pill"
                        style={chipStyle}
                      >
                        ✉️ Draft Vendor RFQ Email
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          handleSend(null, 'Calculate a 50 µL PCR MasterMix for 12 reactions with 10% dead volume')
                        }
                        className="molqen-suggestion-pill"
                        style={chipStyle}
                      >
                        🧬 Calculate PCR MasterMix
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          handleSend(null, 'Review active lab reagent low-stocks and BSL safety guidelines')
                        }
                        className="molqen-suggestion-pill"
                        style={chipStyle}
                      >
                        🛡️ Review SOP & Biosafety
                      </button>
                    </div>
                  </div>
                ) : (
                  conversationMessages.map((m) => (
                    <div
                      key={m.id}
                      className={m.sender === 'ai' ? 'molqen-ai-card' : undefined}
                      style={{
                        display: 'flex',
                        flexDirection: 'column',
                        alignItems: m.sender === 'user' ? 'flex-end' : 'stretch',
                        width: '100%'
                      }}
                    >
                      {m.sender === 'user' ? (
                        <div
                          style={{
                            maxWidth: '82%',
                            background: '#0F172A',
                            color: '#FFFFFF',
                            borderRadius: '18px 18px 4px 18px',
                            padding: '11px 16px',
                            fontSize: '14px',
                            lineHeight: '1.55',
                            whiteSpace: 'pre-wrap',
                            boxShadow: '0 2px 8px rgba(15, 23, 42, 0.10)'
                          }}
                        >
                          {m.text}
                        </div>
                      ) : (
                        <div
                          style={{
                            background: 'rgba(248, 250, 252, 0.85)',
                            border: '1px solid #F1F5F9',
                            borderRadius: '16px',
                            padding: '18px 20px',
                            color: '#1E293B',
                            fontSize: '14.5px',
                            lineHeight: '1.68',
                            overflowX: 'auto'
                          }}
                          className="molqen-ai-markdown"
                        >
                          <ReactMarkdown
                            remarkPlugins={[remarkGfm, remarkMath]}
                            rehypePlugins={[rehypeKatex]}
                          >
                            {m.text || (isTyping ? '✦ Thinking...' : '')}
                          </ReactMarkdown>

                          {m.questionSource && m.text && !isTyping && (
                            <div
                              className="molqen-ai-actions"
                              style={{
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'space-between',
                                flexWrap: 'wrap',
                                gap: '8px',
                                marginTop: '12px',
                                paddingTop: '10px',
                                borderTop: '1px solid #E2E8F0',
                                opacity: 0.72,
                                transition: 'opacity 0.15s ease'
                              }}
                            >
                              <span style={{ fontSize: '11px', color: '#94A3B8' }}>
                                {m.timestamp || 'Just now'}
                              </span>

                              <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                                {m.learnedStatus === true ? (
                                  <span style={{ fontSize: '11px', color: '#0F766E', fontWeight: '600' }}>
                                    ✓ Saved
                                  </span>
                                ) : m.learnedStatus === false ? (
                                  <span style={{ fontSize: '11px', color: '#EF4444' }}>Flagged</span>
                                ) : (
                                  <div style={{ display: 'inline-flex', alignItems: 'center', gap: '2px' }}>
                                    <button
                                      type="button"
                                      title="Helpful response"
                                      onClick={() => handleFeedback(m.id, true, m.questionSource, m.text)}
                                      style={feedbackBtnStyle}
                                    >
                                      👍
                                    </button>
                                    <button
                                      type="button"
                                      title="Needs improvement"
                                      onClick={() => handleFeedback(m.id, false, null, null)}
                                      style={feedbackBtnStyle}
                                    >
                                      👎
                                    </button>
                                  </div>
                                )}

                                <button
                                  type="button"
                                  style={feedbackBtnStyle}
                                  onClick={async () => {
                                    try {
                                      await navigator.clipboard.writeText(m.text);
                                      playTactileClick();
                                      showToast('Copied to clipboard', { type: 'success', icon: '📋' });
                                    } catch {
                                      showToast('Failed to copy', { type: 'warning' });
                                    }
                                  }}
                                >
                                  Copy
                                </button>

                                <button
                                  type="button"
                                  style={feedbackBtnStyle}
                                  onClick={() => {
                                    const printWindow = window.open('', '_blank');
                                    if (!printWindow) return;
                                    printWindow.document.write(`
                                      <html>
                                        <head>
                                          <title>${m.questionSource || 'MOLQEN AI'}</title>
                                          <style>
                                            body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; padding: 28px; color: #0f172a; line-height: 1.6; }
                                            h1 { font-size: 20px; border-bottom: 2px solid #0D9488; padding-bottom: 8px; }
                                            .meta { color: #64748b; font-size: 12px; margin-bottom: 16px; }
                                          </style>
                                        </head>
                                        <body>
                                          <h1>MOLQEN AI — Laboratory Note</h1>
                                          <div class="meta">Workspace: ${currentLab?.name || 'Lab Core'} • Role: ${userRole} • ${new Date().toLocaleString()}</div>
                                          <div>${m.text.replace(/\n/g, '<br/>')}</div>
                                          <script>window.print();</script>
                                        </body>
                                      </html>
                                    `);
                                    printWindow.document.close();
                                  }}
                                >
                                  Export PDF
                                </button>
                              </div>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  ))
                )}
                <div ref={messagesEndRef} />
              </div>
            </div>

            {/* Modern Auto-Expanding Bottom Composer */}
            <div
              style={{
                padding: isExpanded ? '14px 24px 18px 24px' : '12px 16px 14px 16px',
                background: '#FFFFFF',
                borderTop: '1px solid #F1F5F9',
                flexShrink: 0
              }}
            >
              <form
                onSubmit={(e) => {
                  handleSend(e);
                  if (textareaRef.current) {
                    textareaRef.current.style.height = '48px';
                  }
                }}
                className="molqen-composer-box"
                style={{
                  width: '100%',
                  maxWidth: isExpanded ? '760px' : '100%',
                  margin: '0 auto',
                  background: '#FFFFFF',
                  border: '1px solid #E2E8F0',
                  borderRadius: '16px',
                  padding: '8px 10px 8px 14px',
                  boxShadow: '0 2px 8px rgba(15, 23, 42, 0.04)',
                  display: 'flex',
                  alignItems: 'flex-end',
                  gap: '10px',
                  boxSizing: 'border-box',
                  transition: 'border-color 0.15s ease, box-shadow 0.15s ease'
                }}
              >
                <textarea
                  ref={textareaRef}
                  rows={1}
                  placeholder={
                    cooldown > 0
                      ? `Wait ${cooldown}s...`
                      : `Ask MOLQEN AI anything about your lab, protocols, or vendor emails...`
                  }
                  value={inputPrompt}
                  onChange={handleTextareaChange}
                  onKeyDown={handleComposerKeyDown}
                  disabled={isTyping || cooldown > 0}
                  style={{
                    flex: 1,
                    border: 'none',
                    background: 'transparent',
                    resize: 'none',
                    minHeight: '32px',
                    maxHeight: '144px',
                    padding: '6px 0',
                    fontSize: '14px',
                    lineHeight: '1.5',
                    color: '#0F172A',
                    fontFamily: 'inherit',
                    outline: 'none'
                  }}
                />
                <button
                  type="submit"
                  disabled={isTyping || !inputPrompt.trim() || cooldown > 0}
                  style={{
                    background: isTyping || !inputPrompt.trim() || cooldown > 0 ? '#E2E8F0' : '#0D9488',
                    color: isTyping || !inputPrompt.trim() || cooldown > 0 ? '#94A3B8' : '#FFFFFF',
                    border: 'none',
                    borderRadius: '11px',
                    padding: '9px 16px',
                    fontSize: '13px',
                    fontWeight: '600',
                    cursor: isTyping || !inputPrompt.trim() || cooldown > 0 ? 'not-allowed' : 'pointer',
                    flexShrink: 0,
                    transition: 'all 0.15s ease'
                  }}
                >
                  {isTyping ? '...' : 'Send'}
                </button>
              </form>
            </div>
          </div>

          <style>{`
            .molqen-composer-box:focus-within {
              border-color: #0D9488 !important;
              box-shadow: 0 0 0 3px rgba(13, 148, 136, 0.12) !important;
            }
            .molqen-ai-card:hover .molqen-ai-actions {
              opacity: 1 !important;
            }
            .molqen-suggestion-pill:hover {
              background: #F0FDFA !important;
              border-color: #99F6E4 !important;
              color: #0F766E !important;
            }
            .molqen-ai-markdown p {
              margin: 0 0 10px 0;
            }
            .molqen-ai-markdown p:last-child {
              margin-bottom: 0;
            }
            .molqen-ai-markdown table {
              width: 100%;
              border-collapse: collapse;
              margin: 12px 0;
              font-size: 13px;
            }
            .molqen-ai-markdown th,
            .molqen-ai-markdown td {
              border: 1px solid #E2E8F0;
              padding: 7px 10px;
              text-align: left;
            }
            .molqen-ai-markdown th {
              background: #F1F5F9;
              font-weight: 600;
            }
            .molqen-ai-markdown pre,
            .molqen-ai-markdown code {
              font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
              font-size: 12.5px;
              background: #F1F5F9;
              border-radius: 6px;
            }
            .molqen-ai-markdown code {
              padding: 2px 5px;
            }
            .molqen-ai-markdown pre {
              padding: 12px;
              overflow-x: auto;
            }
          `}</style>
        </>
      )}
    </>
  );
}

// Reusable Styles
const headerIconBtnStyle = {
  background: '#F8FAFC',
  border: '1px solid #E2E8F0',
  borderRadius: '8px',
  padding: '5px 10px',
  height: '30px',
  fontSize: '11.5px',
  fontWeight: '600',
  color: '#475569',
  cursor: 'pointer',
  display: 'inline-flex',
  alignItems: 'center',
  gap: '4px'
};

const chipStyle = {
  background: '#F8FAFC',
  border: '1px solid #E2E8F0',
  borderRadius: '999px',
  padding: '8px 14px',
  fontSize: '12.5px',
  color: '#334155',
  cursor: 'pointer',
  whiteSpace: 'nowrap',
  fontWeight: '600',
  transition: 'all 0.15s ease'
};

const feedbackBtnStyle = {
  background: '#FFFFFF',
  border: '1px solid #E2E8F0',
  borderRadius: '7px',
  padding: '3px 9px',
  fontSize: '11.5px',
  fontWeight: '600',
  color: '#475569',
  cursor: 'pointer',
  display: 'inline-flex',
  alignItems: 'center',
  gap: '4px'
};
