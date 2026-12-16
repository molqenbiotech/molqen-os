import { useState, useEffect } from 'react';
import { auth, db } from './firebase';
import { onAuthStateChanged, signOut } from 'firebase/auth';
import 'katex/dist/katex.min.css';
import { 
  collection, 
  query, 
  where,
  onSnapshot, 
  addDoc, 
  getDocs,
  doc, 
  setDoc, 
  serverTimestamp 
} from 'firebase/firestore';

// Component Modules
import SterileMode from './components/SterileMode';
import GrantTracker from './components/GrantTracker';
import GraduationHandover from './components/GraduationHandover';
import WhatsAppBot from './components/WhatsAppBot';
import AuthAndWorkspace from './components/AuthAndWorkspace';
import TrustMarquee from './components/TrustMarquee';
import DashboardHome from './components/DashboardHome';
import Inventory from './components/Inventory';
import Instruments from './components/Instruments';
import PlateDesigner from './components/PlateDesigner';
import LabNotebook from './components/LabNotebook';
import LabAI from './components/LabAI';
import GraphStudio from './components/GraphStudio';
import KnowledgeBase from './components/KnowledgeBase';
import Suppliers from './components/Suppliers';
import VendorMailer from './components/VendorMailer';
import Publications from './components/Publications';
import TeamManager from './components/TeamManager';
import LabMindChat from './components/LabMindChat';
import LabCalendar from './components/LabCalendar';
import NotificationCenter, { ToastContainer } from './components/NotificationCenter';
import LegalCenter from './components/LegalCenter';
import BiologicsStudio from './components/BiologicsStudio';
import CookieConsent from './components/CookieConsent';
import CommandPalette from './components/CommandPalette';
import ShortcutsModal from './components/ShortcutsModal';
import StudentOnboardingModal from './components/StudentOnboardingModal';
import BenchLockScreen from './components/BenchLockScreen';
import Toast from './components/Toast';
import {
  BENCH_LOCK_TIMEOUT_MINUTES,
  BENCH_LOCK_TIMEOUT_MS,
  getLocalBenchPinHash,
  saveLocalBenchPinHash,
  getSessionBenchLockState,
  setSessionBenchLocked
} from './utils/benchLock';
import { showToast } from './utils/toast';
import {
  isAudioFeedbackEnabled,
  setAudioFeedbackEnabled,
  playTactileClick,
  playSwitchThud
} from './utils/audioFeedback';
import { useLabNotifications } from './hooks/useLabNotifications';
import { startAutonomousLabWorker } from './services/aiLabWorker';

const NAV_CATEGORIES = [
  {
    title: 'BENCH OPERATIONS',
    items: [
      { id: 'inventory', label: 'Inventory & Reagents', icon: '🧪' },
      { id: 'calendar', label: 'Lab Calendar & Schedules', icon: '📅' },
      { id: 'instruments', label: 'Equipment Scheduler', icon: '⏱️' },
      { id: 'plate', label: '96-Well Plate Designer', icon: '🧫' },
      { id: 'notebook', label: 'Electronic Lab Notebook', icon: '📓' },
      { id: 'sterile', label: 'Voice Protocol Reader', icon: '🎙️' },
    ]
  },
  {
    title: 'IN-SILICO & ANALYTICS',
    items: [
      { id: 'biologics', label: 'Biologics & Sequence Studio', icon: '🧬' },
      { id: 'labai', label: 'Molarity & Dilution Suite', icon: '⚗️' },
      { id: 'graphs', label: 'Curve Fitting & Regression', icon: '📈' },
    ]
  },
  {
    title: 'ADMINISTRATION & COMPLIANCE',
    items: [
      { id: 'team', label: 'Personnel & Permissions', icon: '👥' },
      { id: 'knowledge', label: 'Standard Operating Procedures', icon: '📋' },
      { id: 'suppliers', label: 'Procurement & Vendors', icon: '📦' },
      { id: 'mailer', label: 'Vendor Mailing Hub', icon: '✉️' },
      { id: 'publications', label: 'Manuscripts & DOIs', icon: '📄' },
      { id: 'grants', label: 'Grant Ledger & Burn-Rate', icon: '💳' },
      { id: 'whatsapp', label: 'Automated Dispatch Log', icon: '💬' },
      { id: 'handover', label: 'Archival & Offboarding', icon: '🎓' },
      { id: 'compliance', label: 'Legal, Privacy & Compliance', icon: '⚖️' },
    ]
  }
];

export default function App() {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);
  const [currentLab, setCurrentLab] = useState(null);
  const [availableLabs, setAvailableLabs] = useState([]);
  const [activeTab, setActiveTab] = useState('dashboard');
  const [mailerPrefill, setMailerPrefill] = useState(null);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [workspaceMode, setWorkspaceMode] = useState('lab'); // 'lab' | 'sandbox'
  const isPrivateSandbox = workspaceMode === 'sandbox';

  const isPI = Boolean(
    currentLab &&
      user &&
      (currentLab.createdBy === user.email ||
        currentLab.creatorEmail === user.email ||
        currentLab.ownerUid === user.uid ||
        currentLab.ownerId === user.uid)
  );
  const role = isPI ? 'faculty' : 'student';

  const handleNavigate = (targetTab) => {
    setActiveTab(targetTab);
    playTactileClick();
  };

  const [pendingRequests, setPendingRequests] = useState([]);
  const [onboardingTab, setOnboardingTab] = useState('create'); // 'create' | 'join'

  const [showNotifications, setShowNotifications] = useState(false);
  const [legalModalTab, setLegalModalTab] = useState(null);
  const [showCommandPalette, setShowCommandPalette] = useState(false);
  const [showShortcutsModal, setShowShortcutsModal] = useState(false);
  const [soundEnabled, setSoundEnabled] = useState(() => isAudioFeedbackEnabled());

  // Real-time Notification & Alert Dispatcher
  const {
    notifications,
    unreadCount,
    hasCriticalUnread,
    toasts,
    activeTimers,
    permissionStatus,
    requestNotificationPermission,
    markAsRead,
    markAllAsRead,
    clearNotification,
    clearAllNotifications,
    dismissToast,
    addCountdownTimer
  } = useLabNotifications({ currentLab, user, role });

  // Autonomous In-Silico Bench Intelligence & Telemetry Agent
  useEffect(() => {
    if (!currentLab?.id) return;
    const teardownWorker = startAutonomousLabWorker({
      labId: currentLab.id,
      labName: currentLab.name,
      user,
      role
    });
    return () => teardownWorker();
  }, [currentLab?.id, currentLab?.name, user, role]);

  // Global Keyboard Shortcuts Listener (Cmd+K, Cmd+B, Cmd+J, Cmd+Shift+S, Alt+1..6, ?)
  useEffect(() => {
    const handleKeyDown = (e) => {
      const isInput = ['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target?.tagName);

      // Cmd+K or Ctrl+K -> Command Palette
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setShowCommandPalette((prev) => !prev);
        playTactileClick();
        return;
      }

      // Cmd+B or Ctrl+B -> Toggle Sidebar
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'b') {
        e.preventDefault();
        setSidebarCollapsed((prev) => !prev);
        playTactileClick();
        return;
      }

      // Cmd+J or Ctrl+J -> Open MOLQEN AI
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'j') {
        e.preventDefault();
        window.dispatchEvent(new CustomEvent('open_molqen_ai'));
        playTactileClick();
        return;
      }

      // Cmd+Shift+S -> Toggle Sandbox Mode
      if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === 's') {
        e.preventDefault();
        setWorkspaceMode((prev) => {
          const next = prev === 'lab' ? 'sandbox' : 'lab';
          playSwitchThud();
          showToast(
            next === 'sandbox'
              ? 'Entered Isolated Personal Sandbox'
              : `Switched to Official Lab Core: ${currentLab?.name || 'Lab Core'}`,
            { type: 'info', icon: next === 'sandbox' ? '🔒' : '🏛️' }
          );
          return next;
        });
        return;
      }

      // Alt+1 to Alt+6 -> Fast Jump to key modules
      if (e.altKey && !e.metaKey && !e.ctrlKey) {
        const keyMap = {
          '1': 'dashboard',
          '2': 'inventory',
          '3': 'calendar',
          '4': 'instruments',
          '5': 'plate',
          '6': 'notebook'
        };
        if (keyMap[e.key]) {
          e.preventDefault();
          setActiveTab(keyMap[e.key]);
          playTactileClick();
          return;
        }
      }

      // ? -> Shortcuts Modal (only when not typing in an input)
      if (e.key === '?' && !isInput && !e.metaKey && !e.ctrlKey) {
        e.preventDefault();
        setShowShortcutsModal((prev) => !prev);
        playTactileClick();
        return;
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [currentLab?.name]);

  // Accordion drawer grouping state
  const [collapsedSections, setCollapsedSections] = useState({
    'IN-SILICO & ANALYTICS': false,
    'ADMINISTRATION & COMPLIANCE': false
  });

  const toggleSection = (sectionName) => {
    setCollapsedSections((prev) => ({
      ...prev,
      [sectionName]: !prev[sectionName]
    }));
  };

  // Modal State for Lab Switching & Joining
  const [showCreateLabModal, setShowCreateLabModal] = useState(false);
  const [newLabName, setNewLabName] = useState('');
  const [isCreatingLab, setIsCreatingLab] = useState(false);
  const [joinCodeInput, setJoinCodeInput] = useState('');
  const [isJoining, setIsJoining] = useState(false);
  const [joinStatusMsg, setJoinStatusMsg] = useState('');

  // Modal & Profile State for Researcher Identity + Mandatory Onboarding
  const [showProfileModal, setShowProfileModal] = useState(false);
  const [showOnboardingEdit, setShowOnboardingEdit] = useState(false);
  const [showAvatarMenu, setShowAvatarMenu] = useState(false);
  const [userProfile, setUserProfile] = useState(null);
  const [profileSyncReady, setProfileSyncReady] = useState(false);
  const [copiedInviteCode, setCopiedInviteCode] = useState(false);
  const [isBenchLocked, setIsBenchLocked] = useState(false);
  const [benchLockReason, setBenchLockReason] = useState('idle');
  const [idleSecondsLeft, setIdleSecondsLeft] = useState(BENCH_LOCK_TIMEOUT_MINUTES * 60);

  const activeBenchPinHash =
    userProfile?.benchPinHash || (user?.uid ? getLocalBenchPinHash(user.uid) : '');

  const lockBenchWithReason = (reason = 'idle') => {
    if (!user?.uid) return;
    setBenchLockReason(reason);
    setIsBenchLocked(true);
    if (activeBenchPinHash) {
      setSessionBenchLocked(user.uid, true, reason);
    }
  };

  const handleBenchKeyConfigured = async (nextHash) => {
    if (!user?.uid || !nextHash) return;
    saveLocalBenchPinHash(user.uid, nextHash);
    setUserProfile((prev) => ({
      ...(prev || {}),
      hasBenchPin: true,
      hasNumericPin: true,
      benchPinHash: nextHash,
      benchLockTimeoutMinutes: BENCH_LOCK_TIMEOUT_MINUTES
    }));
    setSessionBenchLocked(user.uid, true, benchLockReason || 'manual');
    try {
      await setDoc(
        doc(db, 'users', user.uid),
        {
          hasBenchPin: true,
          hasNumericPin: true,
          benchPinHash: nextHash,
          benchLockTimeoutMinutes: BENCH_LOCK_TIMEOUT_MINUTES,
          pinUpdatedAt: serverTimestamp(),
          updatedAt: serverTimestamp()
        },
        { merge: true }
      );
    } catch {
      // Local hash still activates lockscreen immediately even if Firestore rules are pending
    }
    showToast('6-digit Bench Key saved! Screen locked.', { type: 'success', icon: '🔒' });
  };

  const unlockBenchSession = () => {
    if (user?.uid) {
      setSessionBenchLocked(user.uid, false);
    }
    setIsBenchLocked(false);
    playTactileClick();
    showToast('Workbench unlocked with Bench Key', { type: 'success', icon: '🔓' });
  };

  const handleCopyInviteCode = async (code) => {
    if (!code) return;
    try {
      await navigator.clipboard.writeText(code);
      setCopiedInviteCode(true);
      playTactileClick();
      showToast(`Copied Lab Invite Code: ${code}`, { type: 'success', icon: '📋' });
      setTimeout(() => setCopiedInviteCode(false), 2200);
    } catch {
      showToast(`Invite Code: ${code}`, { type: 'info', icon: '🔑' });
    }
  };

  const resetSessionUiState = () => {
    setCurrentLab(null);
    setAvailableLabs([]);
    setPendingRequests([]);
    setUserProfile(null);
    setProfileSyncReady(false);
    setShowOnboardingEdit(false);
    setShowAvatarMenu(false);
    setActiveTab('dashboard');
    setWorkspaceMode('lab');
    setShowCreateLabModal(false);
    setShowProfileModal(false);
    setShowNotifications(false);
    setShowCommandPalette(false);
    setJoinStatusMsg('');
    setNewLabName('');
    setJoinCodeInput('');
  };

  const handleSignOut = async () => {
    if (user?.uid) {
      setSessionBenchLocked(user.uid, false);
    }
    setIsBenchLocked(false);
    resetSessionUiState();
    try {
      await signOut(auth);
    } catch (err) {
      console.error('Sign out error:', err);
    }
  };

  const handleCreateLabSubmit = async (e, explicitName) => {
    if (e && e.preventDefault) e.preventDefault();
    const targetName = (explicitName !== undefined ? explicitName : newLabName).trim();
    if (!targetName || !user) return;
    setIsCreatingLab(true);

    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    let suffix = '';
    for (let i = 0; i < 4; i++) {
      suffix += chars.charAt(Math.floor(Math.random() * chars.length));
    }
    const randomCode = `MOL-${suffix}`;

    try {
      const labPayload = {
        name: targetName,
        labName: targetName,
        inviteCode: randomCode,
        joinCode: randomCode,
        piName: userProfile?.fullLegalName || user.displayName || (user.email ? user.email.split('@')[0] : 'PI'),
        institution: userProfile?.universityName || '',
        createdBy: user.email || 'researcher',
        ownerUid: user.uid,
        ownerId: user.uid,
        memberIds: [user.uid],
        createdAt: serverTimestamp()
      };

      const docRef = await addDoc(collection(db, 'labs'), labPayload);

      await addDoc(collection(db, 'lab_members'), {
        labId: docRef.id,
        labName: targetName,
        uid: user.uid,
        email: user.email || '',
        displayName: user.displayName || (user.email ? user.email.split('@')[0] : 'Researcher'),
        role: 'teacher',
        status: 'active',
        createdAt: serverTimestamp()
      });

      const createdLabObj = { id: docRef.id, ...labPayload };
      setCurrentLab(createdLabObj);
      setAvailableLabs((prev) => (prev.some((l) => l.id === docRef.id) ? prev : [...prev, createdLabObj]));
      setNewLabName('');
      setShowCreateLabModal(false);
      showToast(`Initialized workspace "${targetName}" (${randomCode})`, { type: 'success', icon: '🔬' });
    } catch (err) {
      console.error('Error creating lab:', err);
      showToast('Could not create workspace: ' + err.message, { type: 'error', icon: '⚠️' });
    } finally {
      setIsCreatingLab(false);
    }
  };

  const handleJoinWithCodeSubmit = async (e) => {
    if (e && e.preventDefault) e.preventDefault();
    const code = joinCodeInput.trim().toUpperCase();
    if (!code || !user) return;
    setIsJoining(true);
    setJoinStatusMsg('');

    try {
      let snap = await getDocs(query(collection(db, 'labs'), where('inviteCode', '==', code)));
      if (snap.empty) {
        snap = await getDocs(query(collection(db, 'labs'), where('joinCode', '==', code)));
      }
      const found = snap.docs[0];

      if (!found) {
        setJoinStatusMsg('❌ Invalid Lab Invite Code. Please verify with your lab PI.');
        return;
      }

      const existingMemberSnap = await getDocs(
        query(collection(db, 'lab_members'), where('uid', '==', user.uid), where('labId', '==', found.id))
      );

      if (!existingMemberSnap.empty) {
        const existingStatus = existingMemberSnap.docs[0].data()?.status;
        if (existingStatus === 'active') {
          setJoinStatusMsg('✓ You are already an active member of this lab.');
        } else {
          setJoinStatusMsg('⏳ Your admission request is already pending instructor approval.');
        }
        return;
      }

      await addDoc(collection(db, 'lab_members'), {
        labId: found.id,
        labName: found.data().name || found.data().labName,
        uid: user.uid,
        email: user.email || '',
        displayName: user.displayName || (user.email ? user.email.split('@')[0] : 'Researcher'),
        role: 'student',
        status: 'pending',
        createdAt: serverTimestamp()
      });

      setJoinStatusMsg(`✓ Request sent to "${found.data().name || found.data().labName}"! Awaiting instructor approval.`);
      setJoinCodeInput('');
    } catch (err) {
      setJoinStatusMsg('Error joining: ' + err.message);
    } finally {
      setIsJoining(false);
    }
  };

  // 1. Authentication State Listener
  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (currentUser) => {
      if (currentUser) {
        setLoading(true);
        if (getLocalBenchPinHash(currentUser.uid)) {
          const savedLock = getSessionBenchLockState(currentUser.uid);
          if (savedLock.locked) {
            setBenchLockReason(savedLock.reason || 'idle');
            setIsBenchLocked(true);
          }
        }
        setUser((prev) => {
          if (prev && prev.uid !== currentUser.uid) {
            resetSessionUiState();
          }
          return currentUser;
        });
      } else {
        setIsBenchLocked(false);
        resetSessionUiState();
        setUser(null);
        setLoading(false);
      }
    });

    return () => unsubscribe();
  }, []);

  // 1b. Real-Time Researcher Profile & Mandatory Onboarding Status (users/{uid})
  useEffect(() => {
    if (!user?.uid) return;

    const userDocRef = doc(db, 'users', user.uid);
    const unsubProfile = onSnapshot(
      userDocRef,
      (snap) => {
        const data = snap.exists() ? snap.data() : null;
        if (data?.benchPinHash) {
          saveLocalBenchPinHash(user.uid, data.benchPinHash);
          const savedLock = getSessionBenchLockState(user.uid);
          if (savedLock.locked) {
            setBenchLockReason(savedLock.reason || 'idle');
            setIsBenchLocked(true);
          }
        }
        setUserProfile(data);
        setProfileSyncReady(true);
      },
      (err) => {
        console.warn('User profile sync notice:', err);
        setProfileSyncReady(true);
      }
    );

    return () => unsubProfile();
  }, [user?.uid]);

  // 1c. Enforce 5-minute inactivity screensaver timeout with live wall-clock countdown
  useEffect(() => {
    if (
      !user?.uid ||
      userProfile?.profileCompleted !== true ||
      !activeBenchPinHash ||
      isBenchLocked ||
      showOnboardingEdit
    ) {
      return;
    }

    let lastActivityAt = Date.now();
    let lockDeadlineAt = lastActivityAt + BENCH_LOCK_TIMEOUT_MS;

    const triggerIdleLock = () => {
      setBenchLockReason('idle');
      setIsBenchLocked(true);
      setSessionBenchLocked(user.uid, true, 'idle');
    };

    const tickIdleCountdown = () => {
      const remainingMs = lockDeadlineAt - Date.now();
      if (remainingMs <= 0) {
        setIdleSecondsLeft(0);
        triggerIdleLock();
        return;
      }
      setIdleSecondsLeft(Math.ceil(remainingMs / 1000));
    };

    const countdownInterval = setInterval(tickIdleCountdown, 1000);
    const initialTimer = setTimeout(tickIdleCountdown, 0);

    const handleUserActivity = () => {
      const nowMs = Date.now();
      if (nowMs - lastActivityAt < 1000) return;
      lastActivityAt = nowMs;
      lockDeadlineAt = nowMs + BENCH_LOCK_TIMEOUT_MS;
      setIdleSecondsLeft(BENCH_LOCK_TIMEOUT_MINUTES * 60);
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        if (Date.now() >= lockDeadlineAt) {
          triggerIdleLock();
        } else {
          tickIdleCountdown();
        }
      }
    };

    const events = ['mousemove', 'mousedown', 'keydown', 'touchstart', 'scroll', 'click'];
    events.forEach((evt) => window.addEventListener(evt, handleUserActivity, { passive: true }));
    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      clearInterval(countdownInterval);
      clearTimeout(initialTimer);
      events.forEach((evt) => window.removeEventListener(evt, handleUserActivity));
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [user?.uid, userProfile?.profileCompleted, activeBenchPinHash, isBenchLocked, showOnboardingEdit]);

  // 2. Real-time Active User Presence Heartbeat
  useEffect(() => {
    if (!user || !currentLab?.id) return;

    const presenceRef = doc(db, 'lab_presence', `${currentLab.id}_${user.uid}`);

    const updatePresence = async () => {
      try {
        await setDoc(presenceRef, {
          labId: currentLab.id,
          uid: user.uid,
          displayName: user.displayName || (user.email ? user.email.split('@')[0] : 'Researcher'),
          email: user.email || '',
          role: isPI ? 'teacher' : 'student',
          lastSeen: serverTimestamp()
        }, { merge: true });
      } catch (err) {
        console.error("Presence update error:", err);
      }
    };

    updatePresence();
    const interval = setInterval(updatePresence, 60000); // 1-minute heartbeat pulse

    return () => clearInterval(interval);
  }, [user, currentLab?.id, isPI]);

  // 3. Multi-tenant User-Scoped Workspace Synchronization ('labs', 'lab_members', & 'organizations')
  useEffect(() => {
    if (!user?.uid) {
      return;
    }

    let rawLabs = [];
    let rawOrgs = [];
    let memberDocs = [];
    let labsReady = false;
    let membersReady = false;

    const recomputeWorkspaces = () => {
      const approvedLabIds = new Set();
      const pending = [];

      memberDocs.forEach((m) => {
        if (m.status === 'pending') {
          pending.push(m);
        } else if (m.labId) {
          approvedLabIds.add(m.labId);
        }
      });

      setPendingRequests(pending);

      const isAuthorizedLab = (lab) => {
        if (!lab) return false;
        return (
          lab.ownerUid === user.uid ||
          lab.ownerId === user.uid ||
          (user.email && lab.createdBy === user.email) ||
          (user.email && lab.creatorEmail === user.email) ||
          (Array.isArray(lab.memberIds) && lab.memberIds.includes(user.uid)) ||
          (user.email && Array.isArray(lab.members) && lab.members.includes(user.email)) ||
          approvedLabIds.has(lab.id)
        );
      };

      const seenIds = new Set();
      const authorized = [];

      for (const l of rawLabs) {
        if (isAuthorizedLab(l) && !seenIds.has(l.id)) {
          seenIds.add(l.id);
          authorized.push(l);
        }
      }

      for (const o of rawOrgs) {
        if (isAuthorizedLab(o) && !seenIds.has(o.id)) {
          seenIds.add(o.id);
          authorized.push(o);
        }
      }

      setAvailableLabs(authorized);
      setCurrentLab((prev) => {
        if (authorized.length === 0) return null;
        if (!prev) return authorized[0];
        const match = authorized.find((l) => l.id === prev.id);
        return match || authorized[0];
      });

      if (labsReady && membersReady) {
        setLoading(false);
      }
    };

    const qMembers = query(collection(db, 'lab_members'), where('uid', '==', user.uid));
    const unsubMembers = onSnapshot(
      qMembers,
      (snap) => {
        memberDocs = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
        membersReady = true;
        recomputeWorkspaces();
      },
      (err) => {
        console.warn('Lab membership sync notice:', err);
        membersReady = true;
        recomputeWorkspaces();
      }
    );

    const unsubLabs = onSnapshot(
      collection(db, 'labs'),
      (snapshot) => {
        rawLabs = snapshot.docs.map((d) => ({ id: d.id, ...d.data() }));
        labsReady = true;
        recomputeWorkspaces();
      },
      (err) => {
        console.warn('Labs sync notice:', err);
        labsReady = true;
        recomputeWorkspaces();
      }
    );

    const unsubOrgs = onSnapshot(
      collection(db, 'organizations'),
      (orgSnap) => {
        rawOrgs = orgSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
        recomputeWorkspaces();
      },
      (err) => {
        console.warn('Organizations sync notice:', err);
      }
    );

    return () => {
      unsubMembers();
      unsubLabs();
      unsubOrgs();
    };
  }, [user?.uid, user?.email]);

  if (loading || (user && !profileSyncReady)) {
    return (
      <div style={{
        position: 'fixed',
        inset: 0,
        background: 'radial-gradient(ellipse at 50% 35%, #ecfdf5 0%, #f8fafc 55%, #e2e8f0 100%)',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        zIndex: 99999,
        fontFamily: '-apple-system, BlinkMacSystemFont, "Inter", "Segoe UI", Roboto, sans-serif'
      }}>
        {/* Scientific Enclave Loading Card */}
        <div style={{
          background: 'rgba(255, 255, 255, 0.92)',
          backdropFilter: 'blur(16px)',
          WebkitBackdropFilter: 'blur(16px)',
          border: '1px solid rgba(226, 232, 240, 0.9)',
          borderRadius: '24px',
          padding: '44px 48px',
          maxWidth: '460px',
          width: '90%',
          boxShadow: '0 25px 60px -15px rgba(15, 23, 42, 0.12), 0 0 0 1px rgba(255, 255, 255, 0.6) inset',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          textAlign: 'center',
          position: 'relative'
        }}>
          {/* Animated Biopharma Helix / Orbit Icon */}
          <div style={{
            position: 'relative',
            width: '76px',
            height: '76px',
            marginBottom: '20px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center'
          }}>
            <div style={{
              position: 'absolute',
              inset: '-6px',
              borderRadius: '24px',
              background: 'linear-gradient(135deg, rgba(16, 185, 129, 0.25) 0%, rgba(37, 99, 235, 0.2) 100%)',
              animation: 'sciOrbitPulse 2.8s ease-in-out infinite'
            }} />
            <div style={{
              width: '68px',
              height: '68px',
              borderRadius: '20px',
              background: '#ffffff',
              border: '1px solid #d1fae5',
              boxShadow: '0 8px 20px -4px rgba(5, 150, 105, 0.15)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              fontSize: '32px',
              position: 'relative',
              zIndex: 2
            }}>
              🧬
            </div>
          </div>

          {/* Platform Identity */}
          <div style={{
            display: 'flex',
            alignItems: 'center',
            gap: '8px',
            color: '#0f172a',
            fontSize: '22px',
            fontWeight: '800',
            letterSpacing: '-0.03em',
            marginBottom: '6px'
          }}>
            MOLQEN
            <span style={{
              fontSize: '11px',
              fontWeight: '700',
              padding: '2px 8px',
              borderRadius: '6px',
              background: '#eff6ff',
              color: '#2563eb',
              border: '1px solid #bfdbfe',
              letterSpacing: '0.04em'
            }}>
              OS v2026.4
            </span>
          </div>

          <div style={{
            fontSize: '11px',
            fontWeight: '600',
            color: '#059669',
            textTransform: 'uppercase',
            letterSpacing: '0.6px',
            marginBottom: '18px'
          }}>
            Biotechnology & Lab Management Suite
          </div>

          {/* Shimmer Telemetry Progress Track */}
          <div style={{
            width: '100%',
            height: '5px',
            background: '#e2e8f0',
            borderRadius: '999px',
            overflow: 'hidden',
            marginBottom: '16px',
            position: 'relative'
          }}>
            <div style={{
              position: 'absolute',
              top: 0,
              left: 0,
              height: '100%',
              width: '45%',
              background: 'linear-gradient(90deg, #10b981 0%, #2563eb 50%, #10b981 100%)',
              borderRadius: '999px',
              animation: 'sciShimmerBar 1.8s ease-in-out infinite'
            }} />
          </div>

          {/* Dynamic Telemetry Status */}
          <div style={{
            display: 'flex',
            alignItems: 'center',
            gap: '8px',
            fontSize: '13px',
            color: '#475569',
            fontWeight: '500'
          }}>
            <span style={{
              width: '8px',
              height: '8px',
              borderRadius: '50%',
              backgroundColor: '#10b981',
              boxShadow: '0 0 0 3px rgba(16, 185, 129, 0.2)',
              display: 'inline-block',
              animation: 'presencePulse 2s infinite'
            }} />
            <span>Restoring cryptographically verified bench session...</span>
          </div>

          {/* Compliance & Security Credentials */}
          <div style={{
            marginTop: '24px',
            paddingTop: '16px',
            borderTop: '1px solid #f1f5f9',
            width: '100%',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: '12px',
            fontSize: '11px',
            color: '#94a3b8'
          }}>
            <span>🔒 AES-GCM-256 Session</span>
            <span>•</span>
            <span>SHA-256 Verified Audit Logs</span>
            <span>•</span>
            <span>ISO 17025 Architecture</span>
          </div>
        </div>

        <style>{`
          @keyframes sciOrbitPulse {
            0%, 100% { transform: scale(1); opacity: 0.7; }
            50% { transform: scale(1.15); opacity: 1; }
          }
          @keyframes sciShimmerBar {
            0% { transform: translateX(-100%); }
            100% { transform: translateX(350%); }
          }
        `}</style>
      </div>
    );
  }

  if (!user) {
    return (
      <div style={{ minHeight: '100vh', display: 'flex', flexDirection: 'column', background: '#091e1b' }}>
        <AuthAndWorkspace onAuthSuccess={setUser} />
        <TrustMarquee />
      </div>
    );
  }

  // Mandatory Researcher Onboarding & 6-Digit PIN Gate
  if (userProfile?.profileCompleted !== true) {
    return (
      <StudentOnboardingModal
        user={user}
        existingProfile={userProfile}
        isEditMode={false}
        onComplete={(savedProfile) => {
          setUserProfile(savedProfile);
          if (savedProfile?.accountRole === 'pi' && savedProfile?.labInviteCode) {
            showToast(
              `Lab initialized! Invite Code: ${savedProfile.labInviteCode}`,
              { type: 'success', icon: '🔑' }
            );
          } else {
            showToast('Researcher profile activated!', { type: 'success', icon: '🧬' });
          }
        }}
        onSignOut={handleSignOut}
      />
    );
  }

  const isProfilePI = userProfile?.accountRole === 'pi' || isPI;
  const activeInviteCode = currentLab?.inviteCode || currentLab?.joinCode || userProfile?.labInviteCode || '';

  const userInitials = (userProfile?.benchName || userProfile?.fullLegalName || user.displayName || user.email || 'U')
    .split(' ')
    .map((w) => w[0])
    .join('')
    .slice(0, 2)
    .toUpperCase();

  return (
    <div style={{ display: 'flex', height: '100vh', width: '100vw', overflow: 'hidden', background: '#f8faf9', fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif' }}>
      
      {/* WCAG 2.2 AA Skip Link for Keyboard Navigation */}
      <a href="#main-viewport" className="skip-to-content">
        Skip to Main Laboratory View
      </a>
      
      {/* ========================================================================= */}
      {/* FIRST-RUN LAB BOOTSTRAP OVERLAY: Displays automatically if 0 labs enrolled */}
      {/* ========================================================================= */}
      {availableLabs.length === 0 && (
        <div style={{
          position: 'fixed',
          top: 0,
          left: 0,
          width: '100vw',
          height: '100vh',
          background: 'rgba(15, 23, 42, 0.78)',
          backdropFilter: 'blur(6px)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          zIndex: 20000,
          padding: '20px',
          boxSizing: 'border-box'
        }}>
          <div style={{ background: '#ffffff', borderRadius: '20px', padding: '28px 30px', maxWidth: '500px', width: '100%', boxShadow: '0 25px 50px -12px rgba(0,0,0,0.3)', position: 'relative' }}>
            {/* Top Bar: Signed-in Researcher + Sign Out */}
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '18px', paddingBottom: '12px', borderBottom: '1px solid #f1f5f9' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', overflow: 'hidden' }}>
                <span style={{ width: '8px', height: '8px', borderRadius: '50%', background: '#10b981', flexShrink: 0 }} />
                <span style={{ fontSize: '11px', color: '#475569', fontWeight: '600', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                  {user.displayName || user.email}
                </span>
              </div>
              <button
                type="button"
                onClick={handleSignOut}
                style={{
                  background: '#fef2f2',
                  border: '1px solid #fecaca',
                  color: '#dc2626',
                  borderRadius: '6px',
                  padding: '4px 10px',
                  fontSize: '11px',
                  fontWeight: '700',
                  cursor: 'pointer'
                }}
              >
                Sign Out
              </button>
            </div>

            <div style={{ textAlign: 'center', marginBottom: '20px' }}>
              <div style={{ width: '54px', height: '54px', borderRadius: '14px', background: '#e8f5e9', color: '#2d6a4f', fontSize: '26px', display: 'flex', alignItems: 'center', justifyContent: 'center', margin: '0 auto 12px auto' }}>
                🧬
              </div>
              <h2 style={{ fontSize: '20px', fontWeight: '800', color: '#1b4332', margin: '0 0 6px 0' }}>
                Welcome to MOLQEN OS
              </h2>
              <p style={{ fontSize: '13px', color: '#64748b', margin: 0, lineHeight: '1.5' }}>
                Your account is clean and isolated. Initialize your own laboratory workspace or request access to an existing team lab.
              </p>
            </div>

            {/* Mode Switch Tabs */}
            <div style={{ display: 'flex', background: '#f1f5f9', borderRadius: '10px', padding: '4px', marginBottom: '18px', gap: '4px' }}>
              <button
                type="button"
                onClick={() => { setOnboardingTab('create'); setJoinStatusMsg(''); }}
                style={{
                  flex: 1,
                  padding: '8px',
                  border: 'none',
                  borderRadius: '8px',
                  fontSize: '12px',
                  fontWeight: '700',
                  cursor: 'pointer',
                  background: onboardingTab === 'create' ? '#ffffff' : 'transparent',
                  color: onboardingTab === 'create' ? '#1b4332' : '#64748b',
                  boxShadow: onboardingTab === 'create' ? '0 1px 3px rgba(0,0,0,0.08)' : 'none'
                }}
              >
                🎓 Create New Lab
              </button>
              <button
                type="button"
                onClick={() => { setOnboardingTab('join'); setJoinStatusMsg(''); }}
                style={{
                  flex: 1,
                  padding: '8px',
                  border: 'none',
                  borderRadius: '8px',
                  fontSize: '12px',
                  fontWeight: '700',
                  cursor: 'pointer',
                  background: onboardingTab === 'join' ? '#ffffff' : 'transparent',
                  color: onboardingTab === 'join' ? '#1d3557' : '#64748b',
                  boxShadow: onboardingTab === 'join' ? '0 1px 3px rgba(0,0,0,0.08)' : 'none'
                }}
              >
                🔬 Join with Code
              </button>
            </div>

            {onboardingTab === 'create' ? (
              <form onSubmit={(e) => handleCreateLabSubmit(e)} style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                <div style={{ textAlign: 'left' }}>
                  <label style={{ display: 'block', fontSize: '11px', fontWeight: '700', color: '#334155', marginBottom: '6px' }}>
                    LABORATORY / RESEARCH BENCH NAME
                  </label>
                  <input
                    type="text"
                    required
                    placeholder={`e.g. ${(user.displayName || user.email?.split('@')[0] || 'My')}'s Research Lab`}
                    value={newLabName}
                    onChange={(e) => setNewLabName(e.target.value)}
                    style={{ width: '100%', padding: '10px 12px', border: '1px solid #cbd5e1', borderRadius: '10px', fontSize: '13px', outline: 'none', boxSizing: 'border-box' }}
                  />
                </div>
                <button
                  type="submit"
                  disabled={isCreatingLab || !newLabName.trim()}
                  className="tactile-action-btn"
                  style={{
                    background: 'linear-gradient(135deg, #2d6a4f 0%, #1b4332 100%)',
                    color: '#ffffff',
                    border: 'none',
                    borderRadius: '10px',
                    padding: '12px',
                    fontSize: '13px',
                    fontWeight: '700',
                    cursor: isCreatingLab ? 'not-allowed' : 'pointer',
                    boxShadow: '0 4px 10px rgba(45, 106, 79, 0.25)'
                  }}
                >
                  {isCreatingLab ? 'Initializing Workspace...' : 'Initialize My Workspace →'}
                </button>
              </form>
            ) : (
              <form onSubmit={handleJoinWithCodeSubmit} style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                <div style={{ textAlign: 'left' }}>
                  <label style={{ display: 'block', fontSize: '11px', fontWeight: '700', color: '#1d3557', marginBottom: '6px' }}>
                    ENTER 6-CHARACTER LAB JOIN CODE
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="e.g. LAB-492"
                    value={joinCodeInput}
                    onChange={(e) => setJoinCodeInput(e.target.value.toUpperCase())}
                    style={{ width: '100%', padding: '10px 12px', border: '1px solid #cbd5e1', borderRadius: '10px', fontSize: '13px', fontFamily: 'monospace', outline: 'none', boxSizing: 'border-box' }}
                  />
                </div>
                <button
                  type="submit"
                  disabled={isJoining || !joinCodeInput.trim()}
                  className="tactile-action-btn"
                  style={{
                    background: '#1d3557',
                    color: '#ffffff',
                    border: 'none',
                    borderRadius: '10px',
                    padding: '12px',
                    fontSize: '13px',
                    fontWeight: '700',
                    cursor: isJoining ? 'not-allowed' : 'pointer'
                  }}
                >
                  {isJoining ? 'Requesting Access...' : 'Request Lab Admission →'}
                </button>
                {joinStatusMsg && (
                  <div style={{ fontSize: '12px', color: joinStatusMsg.startsWith('✓') ? '#15803d' : joinStatusMsg.startsWith('⏳') ? '#b45309' : '#dc2626', fontWeight: '600', textAlign: 'left' }}>
                    {joinStatusMsg}
                  </div>
                )}
              </form>
            )}

            {pendingRequests.length > 0 && (
              <div style={{ marginTop: '16px', padding: '10px 12px', background: '#fffbeb', border: '1px solid #fde68a', borderRadius: '10px', textAlign: 'left', fontSize: '11px', color: '#92400e' }}>
                <strong>⏳ Pending Approval:</strong>{' '}
                {pendingRequests.map((r) => r.labName || r.labId).join(', ')} (awaiting PI approval in Personnel & Permissions).
              </div>
            )}
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* 1. DOCKED LIGHT-MODE LABORATORY DRAWER PANEL                              */}
      {/* ========================================================================= */}
      <aside
        style={{
          width: sidebarCollapsed ? '64px' : '240px',
          height: '100vh',
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
          background: '#ffffff',
          borderRight: '1px solid #e2e8f0',
          flexShrink: 0,
          position: 'sticky',
          top: 0,
          transition: 'width 0.2s cubic-bezier(0.4, 0, 0.2, 1)',
          zIndex: 50
        }}
      >
        {/* Logo Brand Header */}
        <div style={{
          padding: sidebarCollapsed ? '16px 0' : '16px 18px',
          borderBottom: '1px solid #f1f5f9',
          display: 'flex',
          alignItems: 'center',
          justifyContent: sidebarCollapsed ? 'center' : 'space-between'
        }}>
          {!sidebarCollapsed && (
            <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
              <div style={{ width: '32px', height: '32px', borderRadius: '8px', background: '#eff6ff', color: '#2563eb', border: '1px solid #bfdbfe', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '18px' }}>
                🧬
              </div>
              <div>
                <div style={{ fontSize: '15px', fontWeight: '800', color: '#0f172a', letterSpacing: '-0.2px' }}>
                  MOLQEN <span style={{ color: '#2563eb', fontSize: '10px', background: '#eff6ff', border: '1px solid #bfdbfe', padding: '1px 5px', borderRadius: '4px' }}>OS</span>
                </div>
                <span style={{ fontSize: '10px', color: '#64748b', fontWeight: '500' }}>Academic Biotech Suite</span>
              </div>
            </div>
          )}
          {sidebarCollapsed && <span style={{ fontSize: '20px' }}>🧬</span>}
          <button
            type="button"
            onClick={() => setSidebarCollapsed(!sidebarCollapsed)}
            className="tactile-pill-btn"
            style={{
              background: '#f8fafc',
              border: '1px solid #e2e8f0',
              borderRadius: '6px',
              color: '#64748b',
              cursor: 'pointer',
              fontSize: '12px',
              padding: '4px 8px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center'
            }}
            title={sidebarCollapsed ? "Expand Sidebar" : "Collapse Sidebar"}
          >
            {sidebarCollapsed ? '→' : '←'}
          </button>
        </div>

        {/* Workspace Mode Switcher: Official Core vs Personal Sandbox */}
        {!sidebarCollapsed ? (
          <div style={{
            margin: '10px 14px 4px 14px',
            background: '#f1f5f9',
            borderRadius: '8px',
            padding: '3px',
            display: 'flex',
            gap: '3px',
            border: '1px solid #e2e8f0'
          }}>
            <button
              type="button"
              onClick={() => setWorkspaceMode('lab')}
              className="tactile-pill-btn"
              title="Shared Laboratory Core (Inventory, Official SOPs, Team Bookings)"
              style={{
                flex: 1,
                padding: '5px 6px',
                border: 'none',
                borderRadius: '6px',
                fontSize: '11px',
                fontWeight: workspaceMode === 'lab' ? '700' : '600',
                background: workspaceMode === 'lab' ? '#ffffff' : 'transparent',
                color: workspaceMode === 'lab' ? '#0f172a' : '#64748b',
                boxShadow: workspaceMode === 'lab' ? '0 1px 3px rgba(0,0,0,0.08)' : 'none',
                cursor: 'pointer',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: '4px'
              }}
            >
              <span>🏛️</span>
              <span>Lab Core</span>
            </button>

            <button
              type="button"
              onClick={() => setWorkspaceMode('sandbox')}
              className="tactile-pill-btn"
              title="Private Sandbox (Isolated drafts, unshared SOPs and protocols)"
              style={{
                flex: 1,
                padding: '5px 6px',
                border: 'none',
                borderRadius: '6px',
                fontSize: '11px',
                fontWeight: workspaceMode === 'sandbox' ? '700' : '600',
                background: workspaceMode === 'sandbox' ? '#2563eb' : 'transparent',
                color: workspaceMode === 'sandbox' ? '#ffffff' : '#64748b',
                boxShadow: workspaceMode === 'sandbox' ? '0 2px 6px rgba(37,99,235,0.3)' : 'none',
                cursor: 'pointer',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: '4px'
              }}
            >
              <span>🔒</span>
              <span>My Bench</span>
            </button>
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', padding: '8px 10px', alignItems: 'center' }}>
            <button
              type="button"
              onClick={() => setWorkspaceMode('lab')}
              className="tactile-pill-btn"
              title="Official Lab Core"
              style={{
                width: '32px',
                height: '32px',
                borderRadius: '6px',
                border: workspaceMode === 'lab' ? '2px solid #2563eb' : '1px solid #e2e8f0',
                background: workspaceMode === 'lab' ? '#eff6ff' : 'transparent',
                cursor: 'pointer',
                fontSize: '14px'
              }}
            >
              🏛️
            </button>
            <button
              type="button"
              onClick={() => setWorkspaceMode('sandbox')}
              className="tactile-pill-btn"
              title="My Personal Bench (Private Sandbox)"
              style={{
                width: '32px',
                height: '32px',
                borderRadius: '6px',
                border: workspaceMode === 'sandbox' ? '2px solid #2563eb' : '1px solid #e2e8f0',
                background: workspaceMode === 'sandbox' ? '#eff6ff' : 'transparent',
                cursor: 'pointer',
                fontSize: '14px'
              }}
            >
              🔒
            </button>
          </div>
        )}

        {/* Active Lab Core Selector Pill */}
        {!sidebarCollapsed && (
          <div style={{ padding: '10px 14px', margin: '8px 14px 6px 14px', background: '#f8fafc', borderRadius: '8px', border: '1px solid #e2e8f0' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '6px' }}>
              <span style={{ fontSize: '10px', textTransform: 'uppercase', letterSpacing: '0.05em', color: '#64748b', fontWeight: '700' }}>
                Active Workspace
              </span>
              <span className="benchling-badge benchling-badge-emerald" style={{ fontSize: '9px' }}>
                ACTIVE
              </span>
            </div>

            <select
              value={currentLab?.id || ''}
              onChange={(e) => {
                const selected = availableLabs.find((l) => l.id === e.target.value);
                if (selected) setCurrentLab(selected);
              }}
              style={{
                width: '100%',
                padding: '5px 8px',
                borderRadius: '6px',
                border: '1px solid #cbd5e1',
                background: '#ffffff',
                fontSize: '12px',
                fontWeight: '600',
                color: '#0f172a',
                outline: 'none',
                cursor: 'pointer',
                marginBottom: '6px'
              }}
            >
              {availableLabs.length === 0 ? (
                <option value="">No labs enrolled</option>
              ) : (
                availableLabs.map((l) => (
                  <option key={l.id} value={l.id}>
                    🏢 {l.name}
                  </option>
                ))
              )}
            </select>

            <button
              type="button"
              onClick={() => setShowCreateLabModal(true)}
              className="tactile-action-btn"
              style={{
                width: '100%',
                background: '#ffffff',
                border: '1px dashed #2563eb',
                borderRadius: '6px',
                padding: '5px 0',
                fontSize: '11px',
                fontWeight: '600',
                color: '#2563eb',
                cursor: 'pointer'
              }}
            >
              + Switch / Add Lab
            </button>
          </div>
        )}

        {/* Dedicated Dashboard Button */}
        <div style={{ padding: sidebarCollapsed ? '8px 8px 0 8px' : '8px 14px 0 14px' }}>
          <button
            type="button"
            onClick={() => handleNavigate('dashboard')}
            title={sidebarCollapsed ? "Lab Dashboard" : ""}
            className={`sidebar-nav-btn ${activeTab === 'dashboard' ? 'active' : ''}`}
            style={{
              padding: sidebarCollapsed ? '8px 0' : '7px 12px',
              justifyContent: sidebarCollapsed ? 'center' : 'flex-start'
            }}
          >
            <span style={{ fontSize: '15px' }}>📊</span>
            {!sidebarCollapsed && <span>Lab Dashboard</span>}
          </button>
        </div>

        {/* Grouped Collapsible Accordion Navigation */}
        <div style={{
          padding: sidebarCollapsed ? '8px' : '8px 14px',
          display: 'flex',
          flexDirection: 'column',
          gap: '6px',
          flex: 1,
          overflowY: 'auto',
          minHeight: 0
        }}>
          {NAV_CATEGORIES.map((cat, idx) => {
            const isCollapsed = collapsedSections[cat.title];
            const hasActiveChild = cat.items.some((i) => i.id === activeTab);

            return (
              <div key={idx} style={{ borderBottom: '1px solid #f1f5f9', paddingBottom: '4px' }}>
                {!sidebarCollapsed && (
                  <button
                    type="button"
                    onClick={() => toggleSection(cat.title)}
                    className="sidebar-section-toggle"
                  >
                    <span style={{
                      fontSize: '10px',
                      fontWeight: '800',
                      textTransform: 'uppercase',
                      letterSpacing: '0.06em',
                      color: hasActiveChild ? '#2563eb' : '#94a3b8',
                      textAlign: 'left',
                      flex: 1
                    }}>
                      {cat.title}
                    </span>
                    <span style={{ fontSize: '10px', color: '#94a3b8', transition: 'transform 0.2s', transform: isCollapsed ? 'rotate(-90deg)' : 'rotate(0deg)' }}>
                      ▼
                    </span>
                  </button>
                )}

                {/* Accordion Drawer Content */}
                {(!isCollapsed || sidebarCollapsed) && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '2px', paddingLeft: sidebarCollapsed ? '0' : '2px' }}>
                    {cat.items.map((item) => {
                      const isActive = activeTab === item.id;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => handleNavigate(item.id)}
                          title={sidebarCollapsed ? item.label : ""}
                          className={`sidebar-nav-btn ${isActive ? 'active' : ''}`}
                          style={{
                            padding: sidebarCollapsed ? '8px 0' : '6px 12px',
                            justifyContent: sidebarCollapsed ? 'center' : 'flex-start'
                          }}
                        >
                          <span style={{ fontSize: '14px', flexShrink: 0 }}>
                            {item.icon}
                          </span>
                          {!sidebarCollapsed && (
                            <span style={{
                              overflow: 'hidden',
                              textOverflow: 'ellipsis',
                              whiteSpace: 'nowrap'
                            }}>
                              {item.label}
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </div>

        {/* User Account Bar with Institutional Profile Trigger */}
        <div style={{ padding: sidebarCollapsed ? '10px 6px' : '10px 14px', borderTop: '1px solid #f1f5f9', background: '#f8fafc', flexShrink: 0 }}>
          {!sidebarCollapsed ? (
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <div 
                onClick={() => setShowProfileModal(true)}
                title="View your verified institutional profile"
                className="tactile-pill-btn"
                style={{ display: 'flex', flexDirection: 'column', overflow: 'hidden', cursor: 'pointer', padding: '2px 4px', borderRadius: '6px' }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '5px' }}>
                  <span style={{ fontSize: '12px', fontWeight: '700', color: '#0f172a', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                    {user.displayName || user.email?.split('@')[0]}
                  </span>
                  <span className="benchling-badge benchling-badge-slate" style={{ fontSize: '9px' }}>
                    PROFILE
                  </span>
                </div>
                <span style={{ fontSize: '10px', color: '#64748b', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                  {user.email}
                </span>
              </div>
              <button
                type="button"
                onClick={handleSignOut}
                title="Sign Out"
                className="tactile-action-btn"
                style={{ background: '#fef2f2', border: '1px solid #fecaca', color: '#dc2626', borderRadius: '6px', padding: '4px 8px', fontSize: '11px', fontWeight: '600', cursor: 'pointer' }}
              >
                Exit
              </button>
            </div>
          ) : (
            <div
              onClick={() => setShowProfileModal(true)}
              title={`Profile: ${user.displayName || user.email}`}
              className="tactile-action-btn"
              style={{
                width: '32px',
                height: '32px',
                borderRadius: '50%',
                background: '#eff6ff',
                border: '1.5px solid #bfdbfe',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                color: '#2563eb',
                fontWeight: '700',
                fontSize: '11px',
                cursor: 'pointer',
                margin: '0 auto'
              }}
            >
              {userInitials}
            </div>
          )}
        </div>

        {/* Subtle Legal & Compliance Footer */}
        {!sidebarCollapsed && (
          <div style={{
            padding: '8px 14px',
            borderTop: '1px solid #f1f5f9',
            fontSize: '10px',
            color: '#94a3b8',
            display: 'flex',
            flexDirection: 'column',
            gap: '3px'
          }}>
            <div style={{ display: 'flex', gap: '4px', flexWrap: 'wrap', alignItems: 'center' }}>
              <button
                type="button"
                onClick={() => setLegalModalTab('privacy')}
                style={{ background: 'transparent', border: 'none', color: '#64748b', fontSize: '10px', cursor: 'pointer', padding: 0 }}
              >
                Privacy
              </button>
              <span>•</span>
              <button
                type="button"
                onClick={() => setLegalModalTab('terms')}
                style={{ background: 'transparent', border: 'none', color: '#64748b', fontSize: '10px', cursor: 'pointer', padding: 0 }}
              >
                Terms
              </button>
              <span>•</span>
              <button
                type="button"
                onClick={() => window.dispatchEvent(new CustomEvent('open_cookie_preferences'))}
                style={{ background: 'transparent', border: 'none', color: '#64748b', fontSize: '10px', cursor: 'pointer', padding: 0 }}
              >
                Cookies
              </button>
              <span>•</span>
              <button
                type="button"
                onClick={() => setLegalModalTab('impressum')}
                style={{ background: 'transparent', border: 'none', color: '#64748b', fontSize: '10px', cursor: 'pointer', padding: 0 }}
              >
                Legal
              </button>
            </div>
            <span style={{ fontSize: '9px', color: '#94a3b8' }}>
              MOLQEN OS v2026.1 • WCAG 2.2 AA
            </span>
          </div>
        )}
      </aside>

      {/* ========================================================================= */}
      {/* 3. MAIN VIEWPORT                                                          */}
      {/* ========================================================================= */}
      <main id="main-viewport" tabIndex={-1} style={{ flex: 1, display: 'flex', flexDirection: 'column', overflow: 'hidden', outline: 'none' }}>

        {/* ===================================================================== */}
        {/* COMPACT HEADER BAR — 44px                                             */}
        {/* ===================================================================== */}
        <header className="sci-header">
          {/* Left: workspace segmented pill + breadcrumb */}
          <div className="sci-header-left">
            <div className="workspace-segmented-pill">
              <button
                type="button"
                onClick={() => {
                  if (workspaceMode !== 'lab') {
                    setWorkspaceMode('lab');
                    playSwitchThud();
                    showToast(`Active: ${currentLab?.name || 'Lab Core'} (Official Core)`, { type: 'info', icon: '🏛️' });
                  }
                }}
                className={`workspace-segmented-btn ${workspaceMode === 'lab' ? 'active-core' : ''}`}
                title="Official Shared Laboratory Core"
              >
                <span>🏛️</span>
                <span>Core</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  if (workspaceMode !== 'sandbox') {
                    setWorkspaceMode('sandbox');
                    playSwitchThud();
                    showToast('Entered Isolated Personal Sandbox', { type: 'info', icon: '🔒' });
                  }
                }}
                className={`workspace-segmented-btn ${workspaceMode === 'sandbox' ? 'active-sandbox' : ''}`}
                title="My Personal Bench (Isolated Sandbox)"
              >
                <span>🔒</span>
                <span>Sandbox</span>
              </button>
            </div>

            <span style={{ color: '#cbd5e1', flexShrink: 0 }}>/</span>
            <strong style={{
              color: '#0f172a',
              textTransform: 'capitalize',
              whiteSpace: 'nowrap',
              fontSize: '13px',
              maxWidth: '220px',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              flexShrink: 0
            }}>
              {activeTab.replace('-', ' ')}
            </strong>
          </div>

          {/* Center: Omni Quick Search Trigger */}
          <div className="sci-header-center">
            <button
              type="button"
              onClick={() => {
                setShowCommandPalette(true);
                playTactileClick();
              }}
              className="quick-search-trigger"
              title="Search commands, modules, and protocols (⌘K)"
            >
              <span style={{ flexShrink: 0 }}>🔍</span>
              <span style={{ color: '#64748b', fontSize: '12px', flex: 1, textAlign: 'left', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>Search or jump to...</span>
              <kbd style={{
                background: '#ffffff',
                border: '1px solid #cbd5e1',
                borderRadius: '4px',
                padding: '1px 5px',
                fontSize: '10px',
                fontWeight: '700',
                color: '#64748b',
                flexShrink: 0
              }}>⌘K</kbd>
            </button>
          </div>

          {/* Right: + Create, Sound, Shortcuts, Mindful, Alerts, Profile */}
          <div className="sci-header-right">
            {/* Quick Create Action */}
            <button
              type="button"
              onClick={() => {
                setShowCommandPalette(true);
                playTactileClick();
              }}
              className="tactile-pill-btn"
              style={{
                background: '#0B4FD9',
                color: '#FFFFFF',
                border: 'none',
                borderRadius: '6px',
                padding: '5px 12px',
                fontSize: '12px',
                fontWeight: '700',
                cursor: 'pointer',
                display: 'flex',
                alignItems: 'center',
                gap: '5px',
                height: '28px',
                whiteSpace: 'nowrap'
              }}
              title="Create new experiment, plate assay, or sequence (⌘K)"
            >
              <span>+ Create</span>
            </button>

            {/* Ask MOLQEN AI Quick Trigger */}
            <button
              type="button"
              onClick={() => {
                window.dispatchEvent(new CustomEvent('open_molqen_ai'));
                playTactileClick();
              }}
              className="tactile-pill-btn"
              style={{
                background: 'linear-gradient(135deg, #2563EB 0%, #1D4ED8 100%)',
                color: '#FFFFFF',
                border: 'none',
                borderRadius: '6px',
                padding: '5px 11px',
                fontSize: '11px',
                fontWeight: '700',
                cursor: 'pointer',
                display: 'flex',
                alignItems: 'center',
                gap: '4px',
                height: '28px',
                whiteSpace: 'nowrap',
                boxShadow: '0 2px 6px rgba(37, 99, 235, 0.2)'
              }}
              title="Ask MOLQEN AI Co-Scientist (⌘J)"
            >
              <span>⚡ Ask AI</span>
            </button>
            {/* Sound FX Toggle */}
            <button
              type="button"
              onClick={() => {
                const next = !soundEnabled;
                setSoundEnabled(next);
                setAudioFeedbackEnabled(next);
                if (next) playTactileClick();
                showToast(next ? 'Tactile Sound Effects Enabled' : 'Tactile Sound Effects Muted', {
                  type: 'info',
                  icon: next ? '🔊' : '🔇'
                });
              }}
              className="tactile-pill-btn"
              title={soundEnabled ? 'Mute tactile UI sound effects' : 'Enable tactile UI sound effects'}
              style={{
                background: '#f8faf9',
                border: '1px solid #ced4da',
                borderRadius: '6px',
                padding: '5px 8px',
                fontSize: '12px',
                cursor: 'pointer',
                display: 'flex',
                alignItems: 'center'
              }}
            >
              <span>{soundEnabled ? '🔊' : '🔇'}</span>
            </button>

            {/* Keyboard Shortcuts Trigger */}
            <button
              type="button"
              onClick={() => {
                setShowShortcutsModal(true);
                playTactileClick();
              }}
              className="tactile-pill-btn"
              title="Keyboard Shortcuts Cheat Sheet (?)"
              style={{
                background: '#f8faf9',
                border: '1px solid #ced4da',
                borderRadius: '6px',
                padding: '5px 8px',
                fontSize: '11px',
                fontWeight: '700',
                color: '#475569',
                cursor: 'pointer'
              }}
            >
              ⌨️
            </button>

            {/* Calming Mindful Zen Bench Indicator */}
            <div 
              title="Serene Mindset: Inhale 4s, Exhale 4s for calm, precision benchwork"
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '6px',
                background: '#f0fdf4',
                border: '1px solid #dcfce7',
                padding: '4px 9px',
                borderRadius: '20px',
                fontSize: '11px',
                color: '#15803d',
                fontWeight: '600',
                cursor: 'default'
              }}
            >
              <span style={{
                width: '7px',
                height: '7px',
                borderRadius: '50%',
                background: '#10b981',
                display: 'inline-block',
                animation: 'relaxPulse 3.5s ease-in-out infinite'
              }} />
              <span>Mindful</span>
            </div>

            {/* Real-Time Laboratory Alert & Notification Center Trigger */}
            <button
              type="button"
              onClick={() => {
                setShowNotifications(true);
                playTactileClick();
              }}
              className="tactile-pill-btn"
              style={{
                background: hasCriticalUnread ? '#fef2f2' : unreadCount > 0 ? '#f0fdf4' : '#f8faf9',
                border: `1px solid ${hasCriticalUnread ? '#fecaca' : unreadCount > 0 ? '#bbf7d0' : '#ced4da'}`,
                borderRadius: '6px',
                padding: '5px 10px',
                fontSize: '11px',
                fontWeight: '700',
                color: hasCriticalUnread ? '#dc2626' : unreadCount > 0 ? '#15803d' : '#343a40',
                display: 'flex',
                alignItems: 'center',
                gap: '5px',
                cursor: 'pointer'
              }}
              title={unreadCount > 0 ? `${unreadCount} unread laboratory alert(s)` : 'No unread notifications'}
            >
              <span style={{ fontSize: '13px', animation: hasCriticalUnread ? 'presencePulse 2s infinite' : 'none' }}>🔔</span>
              <span>Alerts</span>
              {unreadCount > 0 && (
                <span
                  style={{
                    background: hasCriticalUnread ? '#dc2626' : '#10b981',
                    color: '#ffffff',
                    fontSize: '10px',
                    fontWeight: '800',
                    borderRadius: '10px',
                    padding: '1px 5px',
                    lineHeight: '1.2'
                  }}
                >
                  {unreadCount}
                </span>
              )}
            </button>

            {isProfilePI && activeInviteCode && (
              <button
                type="button"
                onClick={() => handleCopyInviteCode(activeInviteCode)}
                className="tactile-pill-btn"
                title="Copy Lab Invite Code to share with students"
                style={{
                  background: copiedInviteCode ? '#F0FDFA' : '#FFFFFF',
                  border: `1px solid ${copiedInviteCode ? '#0D9488' : '#CBD5E1'}`,
                  borderRadius: '8px',
                  padding: '4px 10px',
                  fontSize: '11px',
                  fontWeight: '700',
                  color: copiedInviteCode ? '#0F766E' : '#0F172A',
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '5px',
                  whiteSpace: 'nowrap'
                }}
              >
                <span>🔑</span>
                <span style={{ fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace', letterSpacing: '0.04em' }}>
                  {activeInviteCode}
                </span>
                <span style={{ fontSize: '10px', color: '#0D9488', fontWeight: '600' }}>
                  {copiedInviteCode ? '✓ Copied' : 'Copy'}
                </span>
              </button>
            )}

            <button
              type="button"
              onClick={() => {
                playTactileClick();
                lockBenchWithReason('manual');
              }}
              className="tactile-pill-btn"
              title={
                activeBenchPinHash
                  ? `Lock Screen immediately (auto-locks in ${Math.floor(idleSecondsLeft / 60)}:${String(idleSecondsLeft % 60).padStart(2, '0')})`
                  : 'Open Lock Screen & set your 6-digit Bench Key'
              }
              style={{
                background: '#F0FDFA',
                border: '1px solid #99F6E4',
                color: '#0F766E',
                borderRadius: '20px',
                padding: '4px 11px',
                fontSize: '11px',
                fontWeight: '700',
                cursor: 'pointer',
                display: 'flex',
                alignItems: 'center',
                gap: '5px',
                whiteSpace: 'nowrap'
              }}
            >
              <span>🔒 Lock Screen</span>
              {activeBenchPinHash && (
                <span
                  style={{
                    fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
                    fontSize: '10px',
                    padding: '1px 6px',
                    borderRadius: '999px',
                    background: '#CCFBF1',
                    color: '#0F766E'
                  }}
                >
                  {Math.floor(idleSecondsLeft / 60)}:{String(idleSecondsLeft % 60).padStart(2, '0')}
                </span>
              )}
            </button>

            <div style={{ position: 'relative' }}>
              <button
                type="button"
                onClick={() => {
                  setShowAvatarMenu((prev) => !prev);
                  playTactileClick();
                }}
                className="tactile-pill-btn"
                title="Researcher Profile & PIN Settings"
                style={{
                  background: '#f8faf9',
                  border: '1px solid #ced4da',
                  borderRadius: '20px',
                  padding: '3px 10px 3px 4px',
                  fontSize: '11px',
                  fontWeight: '700',
                  color: '#0f172a',
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '6px'
                }}
              >
                <span
                  style={{
                    width: '22px',
                    height: '22px',
                    borderRadius: '50%',
                    background: 'linear-gradient(135deg, #10b981 0%, #059669 100%)',
                    color: '#ffffff',
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    fontSize: '10px',
                    fontWeight: '800'
                  }}
                >
                  {userInitials}
                </span>
                <span>Profile</span>
                <span style={{ fontSize: '9px', color: '#64748b' }}>▾</span>
              </button>

              {showAvatarMenu && (
                <div
                  style={{
                    position: 'absolute',
                    top: 'calc(100% + 8px)',
                    right: 0,
                    width: '240px',
                    background: '#ffffff',
                    border: '1px solid #e2e8f0',
                    borderRadius: '12px',
                    boxShadow: '0 18px 36px -8px rgba(15, 23, 42, 0.22)',
                    padding: '6px',
                    zIndex: 30005,
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '2px'
                  }}
                >
                  <div style={{ padding: '8px 10px', borderBottom: '1px solid #f1f5f9', marginBottom: '4px' }}>
                    <div style={{ fontSize: '12px', fontWeight: '800', color: '#0f172a', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {userProfile?.benchName || userProfile?.fullLegalName || user.displayName || 'Researcher'}
                    </div>
                    <div style={{ fontSize: '10px', color: '#64748b', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {userProfile?.degreeProgram || 'MOLQEN Scholar'}
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => {
                      setShowAvatarMenu(false);
                      setShowProfileModal(true);
                      playTactileClick();
                    }}
                    style={avatarMenuItemStyle}
                  >
                    <span>🪪</span>
                    <span>Researcher Profile & Bench Key</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setShowAvatarMenu(false);
                      setShowOnboardingEdit(true);
                      playTactileClick();
                    }}
                    style={avatarMenuItemStyle}
                  >
                    <span>🔐</span>
                    <span>Edit Profile & Bench Key</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setShowAvatarMenu(false);
                      playTactileClick();
                      lockBenchWithReason('manual');
                    }}
                    style={avatarMenuItemStyle}
                  >
                    <span>🔒</span>
                    <span>Lock Screen (5m Auto)</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setShowAvatarMenu(false);
                      setLegalModalTab('dsar');
                    }}
                    style={avatarMenuItemStyle}
                  >
                    <span>🛡️</span>
                    <span>Data Privacy & Rights</span>
                  </button>

                  <div style={{ borderTop: '1px solid #f1f5f9', marginTop: '4px', paddingTop: '4px' }}>
                    <button
                      type="button"
                      onClick={() => {
                        setShowAvatarMenu(false);
                        handleSignOut();
                      }}
                      style={{ ...avatarMenuItemStyle, color: '#dc2626' }}
                    >
                      <span>🚪</span>
                      <span>Sign Out</span>
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </header>

        {/* Viewport Content with Clean Full-Height Laboratory Canvas */}
        <div style={{ flex: 1, overflowY: 'auto', padding: activeTab === 'biologics' ? '0' : '20px 0' }}>
          <div key={activeTab} className="view-transition-container" style={{ height: activeTab === 'biologics' ? '100%' : 'auto' }}>
            {activeTab === 'dashboard' && (
              <DashboardHome
                currentOrg={currentLab}
                user={user}
                onNavigate={(targetTab) => handleNavigate(targetTab)}
              />
            )}
            {activeTab === 'biologics' && (
              <BiologicsStudio 
                currentOrg={currentLab} 
                currentLab={currentLab}
                user={user} 
                onAskAI={(promptText) => {
                  window.dispatchEvent(new CustomEvent('open_molqen_ai', {
                    detail: { prompt: promptText, autoSubmit: true }
                  }));
                }}
              />
            )}
            {activeTab === 'inventory' && <Inventory currentOrg={currentLab} user={user} />}
            {activeTab === 'calendar' && <LabCalendar currentLab={currentLab} user={user} role={role} />}
            {activeTab === 'instruments' && <Instruments currentOrg={currentLab} user={user} />}
            {activeTab === 'plate' && <PlateDesigner currentOrg={currentLab} />}
            {activeTab === 'notebook' && (
              <LabNotebook 
                currentOrg={currentLab} 
                user={user} 
                isPrivateSandbox={isPrivateSandbox} 
                addCountdownTimer={addCountdownTimer}
              />
            )}
            {activeTab === 'labai' && <LabAI currentOrg={currentLab} />}
            {activeTab === 'graphs' && <GraphStudio />}
            {activeTab === 'knowledge' && (
              <KnowledgeBase 
                currentOrg={currentLab} 
                user={user} 
                isPrivateSandbox={isPrivateSandbox} 
              />
            )}
            {activeTab === 'suppliers' && (
              <Suppliers
                currentOrg={currentLab}
                onOpenMailer={(payload) => {
                  setMailerPrefill(payload);
                  setActiveTab('mailer');
                }}
              />
            )}
            {activeTab === 'mailer' && (
              <VendorMailer
                currentLab={currentLab}
                user={user}
                userProfile={userProfile}
                role={role}
                prefillVendor={mailerPrefill?.vendor || null}
                prefillItem={mailerPrefill?.item || ''}
                prefillQty={mailerPrefill?.qty || ''}
              />
            )}
            {activeTab === 'publications' && <Publications currentOrg={currentLab} user={user} />}
            {activeTab === 'team' && <TeamManager currentLab={currentLab} user={user} />}
            {activeTab === 'sterile' && (<SterileMode currentLab={currentLab} onExit={() => setActiveTab('dashboard')} />)}
            {activeTab === 'grants' && <GrantTracker currentOrg={currentLab} user={user} />}
            {activeTab === 'whatsapp' && <WhatsAppBot currentOrg={currentLab} user={user} />}
            {activeTab === 'handover' && (
              <GraduationHandover 
                currentOrg={currentLab} 
                currentLab={currentLab} 
                user={user} 
                role={role} 
                isPI={isPI} 
              />
            )}
            {activeTab === 'compliance' && (
              <LegalCenter
                embedded={true}
                initialTab="privacy"
                user={user}
                currentLab={currentLab}
              />
            )}
          </div>
        </div>
      </main>

      {/* 3. PERSISTENT USER-ISOLATED LABMIND ASSISTANT */}
      <LabMindChat key={`${user.uid}-${currentLab?.id || 'none'}`} currentLab={currentLab} user={user} role={role} />

      {/* 4. SWITCH / JOIN / CREATE LAB MODAL */}
      {showCreateLabModal && (
        <div style={{
          position: 'fixed',
          top: 0,
          left: 0,
          width: '100vw',
          height: '100vh',
          background: 'rgba(33, 37, 41, 0.4)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          zIndex: 30000,
          padding: '20px'
        }}>
          <div style={{ background: '#ffffff', borderRadius: '14px', padding: '24px', maxWidth: '420px', width: '100%', boxShadow: '0 15px 30px rgba(0,0,0,0.08)' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px' }}>
              <h3 style={{ margin: 0, fontSize: '15px', fontWeight: '700', color: '#1b4332' }}>
                Lab Workspaces
              </h3>
              <button
                type="button"
                onClick={() => setShowCreateLabModal(false)}
                className="tactile-close-btn"
                title="Close"
              >
                ✕
              </button>
            </div>

            {availableLabs.length > 0 && (
              <div style={{ marginBottom: '16px' }}>
                <label style={{ display: 'block', fontSize: '11px', fontWeight: '700', color: '#495057', marginBottom: '6px' }}>
                  SWITCH ACTIVE WORKSPACE:
                </label>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', maxHeight: '130px', overflowY: 'auto' }}>
                  {availableLabs.map((l) => (
                    <button
                      key={l.id}
                      type="button"
                      onClick={() => {
                        setCurrentLab(l);
                        setShowCreateLabModal(false);
                      }}
                      className="tactile-pill-btn"
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        padding: '8px 12px',
                        borderRadius: '8px',
                        border: currentLab?.id === l.id ? '2px solid #2d6a4f' : '1px solid #e9ecef',
                        background: currentLab?.id === l.id ? '#e8f5e9' : '#ffffff',
                        cursor: 'pointer',
                        textAlign: 'left'
                      }}
                    >
                      <span style={{ fontSize: '12px', fontWeight: currentLab?.id === l.id ? '700' : '500', color: '#212529' }}>
                        🏢 {l.name}
                      </span>
                      {currentLab?.id === l.id && (
                        <span style={{ fontSize: '10px', color: '#2d6a4f', fontWeight: '700' }}>Active</span>
                      )}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Student Code Form */}
            <form
              onSubmit={handleJoinWithCodeSubmit}
              style={{ borderTop: availableLabs.length > 0 ? '1px solid #f1f3f5' : 'none', paddingTop: availableLabs.length > 0 ? '12px' : '0', marginBottom: '12px' }}
            >
              <label style={{ display: 'block', fontSize: '11px', fontWeight: '700', color: '#1d3557', marginBottom: '4px' }}>
                STUDENT: JOIN WITH 6-CHAR CODE
              </label>
              <div style={{ display: 'flex', gap: '6px' }}>
                <input
                  type="text"
                  placeholder="e.g. LAB-492"
                  value={joinCodeInput}
                  onChange={(e) => setJoinCodeInput(e.target.value.toUpperCase())}
                  style={{ flex: 1, padding: '7px 10px', border: '1px solid #ced4da', borderRadius: '6px', fontSize: '12px', outline: 'none', fontFamily: 'monospace' }}
                />
                <button
                  type="submit"
                  disabled={isJoining}
                  className="tactile-action-btn"
                  style={{ background: '#1d3557', color: '#ffffff', border: 'none', borderRadius: '6px', padding: '7px 14px', fontSize: '11px', fontWeight: '700', cursor: isJoining ? 'not-allowed' : 'pointer' }}
                >
                  {isJoining ? '...' : 'Join Lab'}
                </button>
              </div>
              {joinStatusMsg && (
                <div style={{ fontSize: '11px', marginTop: '6px', color: joinStatusMsg.startsWith('✓') ? '#2d6a4f' : joinStatusMsg.startsWith('⏳') ? '#b45309' : '#e03131', fontWeight: '600' }}>
                  {joinStatusMsg}
                </div>
              )}
            </form>

            {/* Teacher Register Form */}
            <form
              onSubmit={(e) => handleCreateLabSubmit(e)}
              style={{ borderTop: '1px solid #f1f3f5', paddingTop: '12px' }}
            >
              <label style={{ display: 'block', fontSize: '11px', fontWeight: '700', color: '#2d6a4f', marginBottom: '4px' }}>
                TEACHER / PI: REGISTER NEW LAB
              </label>
              <div style={{ display: 'flex', gap: '6px' }}>
                <input
                  type="text"
                  placeholder="e.g. Molecular Genetics Lab"
                  value={newLabName}
                  onChange={(e) => setNewLabName(e.target.value)}
                  style={{ flex: 1, padding: '7px 10px', border: '1px solid #ced4da', borderRadius: '6px', fontSize: '12px', outline: 'none' }}
                />
                <button
                  type="submit"
                  disabled={isCreatingLab}
                  className="tactile-action-btn"
                  style={{ background: '#2d6a4f', color: '#ffffff', border: 'none', borderRadius: '6px', padding: '7px 14px', fontSize: '11px', fontWeight: '700', cursor: isCreatingLab ? 'not-allowed' : 'pointer' }}
                >
                  {isCreatingLab ? '...' : 'Create'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* 5. RESEARCHER ID CARD & PROFILE MODAL (CLINICAL LIGHT MODE) */}
      {showProfileModal && (
        <div
          onClick={() => setShowProfileModal(false)}
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(15, 23, 42, 0.35)',
            backdropFilter: 'blur(6px)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 30001,
            padding: '20px'
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{
              background: '#FFFFFF',
              borderRadius: '20px',
              padding: '26px',
              maxWidth: '540px',
              width: '100%',
              maxHeight: '90vh',
              overflowY: 'auto',
              border: '1px solid rgba(226, 232, 240, 0.9)',
              boxShadow: '0 20px 40px -15px rgba(15, 23, 42, 0.14), 0 1px 3px rgba(15, 23, 42, 0.06)'
            }}
          >
            {/* Clinical Light Researcher ID Card Header */}
            <div
              style={{
                background: 'linear-gradient(135deg, #F0FDFA 0%, #FFFFFF 55%, #EFF6FF 100%)',
                borderRadius: '16px',
                padding: '20px',
                color: '#0F172A',
                marginBottom: '18px',
                position: 'relative',
                border: '1px solid rgba(204, 251, 241, 0.95)',
                boxShadow: '0 1px 2px rgba(15, 23, 42, 0.04)'
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '12px' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '14px' }}>
                  <div
                    style={{
                      width: '50px',
                      height: '50px',
                      borderRadius: '14px',
                      background: '#0D9488',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      fontSize: '18px',
                      fontWeight: '700',
                      color: '#FFFFFF',
                      boxShadow: '0 4px 10px rgba(13, 148, 136, 0.22)'
                    }}
                  >
                    {userInitials}
                  </div>
                  <div>
                    <div style={{ fontSize: '10px', letterSpacing: '0.07em', color: '#0F766E', fontWeight: '700', textTransform: 'uppercase' }}>
                      MOLQEN RESEARCHER ID CARD
                    </div>
                    <h3 style={{ margin: '2px 0 0 0', fontSize: '18px', fontWeight: '600', color: '#0F172A', letterSpacing: '-0.02em' }}>
                      {userProfile?.fullLegalName || user.displayName || 'Authorized Investigator'}
                    </h3>
                    <div style={{ fontSize: '12.5px', color: '#64748B', marginTop: '2px' }}>
                      {isProfilePI
                        ? `${userProfile?.academicDesignation || 'Principal Investigator / Faculty'}${userProfile?.department ? ` • ${userProfile.department}` : ''}`
                        : `${userProfile?.degreeProgram || 'Research Scholar'}${userProfile?.specialization ? ` • ${userProfile.specialization}` : ''}`}
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setShowProfileModal(false)}
                  style={{
                    background: '#FFFFFF',
                    border: '1px solid #E2E8F0',
                    color: '#64748B',
                    borderRadius: '10px',
                    width: '30px',
                    height: '30px',
                    cursor: 'pointer',
                    fontSize: '13px',
                    fontWeight: '600'
                  }}
                  title="Close"
                >
                  ✕
                </button>
              </div>

              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', marginTop: '14px' }}>
                <span style={{ fontSize: '11px', fontWeight: '600', padding: '3px 10px', borderRadius: '20px', background: '#F0FDFA', color: '#0F766E', border: '1px solid rgba(153, 246, 228, 0.8)' }}>
                  {userProfile?.biosafetyLevel || 'BSL-1'} Clearance
                </span>
                <span style={{ fontSize: '11px', fontWeight: '600', padding: '3px 10px', borderRadius: '20px', background: '#F8FAFC', color: '#334155', border: '1px solid #E2E8F0' }}>
                  {isProfilePI ? '🎓 Professor / Principal Investigator' : '🔬 Student / Research Scholar'}
                </span>
                <span style={{ fontSize: '11px', fontWeight: '600', padding: '3px 10px', borderRadius: '20px', background: activeBenchPinHash ? '#F0F9FF' : '#FFFBEB', color: activeBenchPinHash ? '#0369A1' : '#B45309', border: `1px solid ${activeBenchPinHash ? 'rgba(186, 230, 253, 0.9)' : '#FDE68A'}` }}>
                  {activeBenchPinHash ? '🔒 Bench Key Active (5m Auto-Lock)' : '⚠️ Bench Key Not Set'}
                </span>
              </div>
            </div>

            {/* PI Shareable Lab Invite Code Strip */}
            {isProfilePI && activeInviteCode && (
              <div
                style={{
                  background: '#F0FDFA',
                  border: '1px solid rgba(153, 246, 228, 0.9)',
                  borderRadius: '14px',
                  padding: '12px 16px',
                  marginBottom: '16px',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: '12px',
                  flexWrap: 'wrap'
                }}
              >
                <div>
                  <div style={{ fontSize: '10px', fontWeight: '700', color: '#0F766E', textTransform: 'uppercase', letterSpacing: '0.06em' }}>
                    🔑 LAB INVITE CODE (FOR STUDENTS & SCHOLARS)
                  </div>
                  <div style={{ fontSize: '17px', fontWeight: '700', fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace', color: '#0F172A', letterSpacing: '0.06em', marginTop: '2px' }}>
                    {activeInviteCode}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => handleCopyInviteCode(activeInviteCode)}
                  style={{
                    background: '#0D9488',
                    color: '#FFFFFF',
                    border: 'none',
                    borderRadius: '10px',
                    padding: '8px 14px',
                    fontSize: '12px',
                    fontWeight: '600',
                    cursor: 'pointer',
                    whiteSpace: 'nowrap'
                  }}
                >
                  {copiedInviteCode ? '✓ Copied Code' : '📋 Copy Invite Code'}
                </button>
              </div>
            )}

            {/* Detailed Academic & Lab Metadata */}
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: '14px', background: '#F8FAFC', padding: '18px', borderRadius: '14px', border: '1px solid #E2E8F0', marginBottom: '18px' }}>
              <div>
                <span style={profileFieldLabel}>INSTITUTIONAL EMAIL</span>
                <div style={{ fontSize: '12px', fontWeight: '500', color: '#334155', fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace', wordBreak: 'break-all' }}>
                  {user.email}
                </div>
              </div>
              <div>
                <span style={profileFieldLabel}>UNIVERSITY / INSTITUTE</span>
                <div style={{ fontSize: '12.5px', fontWeight: '600', color: '#0F172A' }}>
                  {userProfile?.universityName || 'Not specified'}
                </div>
              </div>
              <div>
                <span style={profileFieldLabel}>
                  {isProfilePI ? 'DEPARTMENT & FACULTY ID' : 'DEPARTMENT & ENROLLMENT ID'}
                </span>
                <div style={{ fontSize: '12px', color: '#334155', fontWeight: '500' }}>
                  {userProfile?.department || '—'}
                  {isProfilePI
                    ? userProfile?.employeeId ? ` • ${userProfile.employeeId}` : ''
                    : userProfile?.enrollmentId ? ` • ${userProfile.enrollmentId}` : ''}
                </div>
              </div>

              {isProfilePI ? (
                <div>
                  <span style={profileFieldLabel}>PRIMARY GRANT / FUNDING AGENCY</span>
                  <div style={{ fontSize: '12px', color: '#334155', fontWeight: '500' }}>
                    {userProfile?.fundingAgency || 'Institutional Core'}
                  </div>
                </div>
              ) : (
                <div>
                  <span style={profileFieldLabel}>SEMESTER / GRADUATION</span>
                  <div style={{ fontSize: '12px', color: '#334155', fontWeight: '500' }}>
                    {userProfile?.semesterYear || '—'}{userProfile?.graduationYear ? ` (Class of ${userProfile.graduationYear})` : ''}
                  </div>
                </div>
              )}

              <div>
                <span style={profileFieldLabel}>{isProfilePI ? 'OFFICIAL LABORATORY' : 'ACTIVE WORKSPACE / LAB'}</span>
                <div style={{ fontSize: '12.5px', fontWeight: '600', color: '#0D9488' }}>
                  {currentLab?.name || userProfile?.officialLabName || userProfile?.assignedLabName || 'Academic Core'}
                </div>
              </div>

              {!isProfilePI && (
                <div>
                  <span style={profileFieldLabel}>PI / SUPERVISOR</span>
                  <div style={{ fontSize: '12px', color: '#334155', fontWeight: '500' }}>
                    {userProfile?.supervisorName || 'Not assigned'}
                  </div>
                </div>
              )}

              {userProfile?.orcidId && (
                <div>
                  <span style={profileFieldLabel}>ORCID ID</span>
                  <div style={{ fontSize: '12px', fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace', color: '#0D9488', fontWeight: '600' }}>
                    {userProfile.orcidId}
                  </div>
                </div>
              )}
              <div>
                <span style={profileFieldLabel}>ACCOUNT UID</span>
                <div style={{ fontSize: '10.5px', color: '#64748B', fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                  {user.uid}
                </div>
              </div>
            </div>

            {Array.isArray(userProfile?.researchKeywords) && userProfile.researchKeywords.length > 0 && (
              <div style={{ marginBottom: '18px', display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
                {userProfile.researchKeywords.map((kw) => (
                  <span
                    key={kw}
                    style={{
                      fontSize: '11px',
                      fontWeight: '600',
                      background: '#F0FDFA',
                      color: '#0F766E',
                      border: '1px solid rgba(153, 246, 228, 0.85)',
                      padding: '3px 10px',
                      borderRadius: '14px'
                    }}
                  >
                    #{kw}
                  </span>
                ))}
              </div>
            )}

            <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: '10px', paddingTop: '14px', borderTop: '1px solid #F1F5F9' }}>
              <button
                type="button"
                onClick={() => {
                  setShowProfileModal(false);
                  setShowOnboardingEdit(true);
                }}
                className="tactile-action-btn"
                style={{
                  background: '#0D9488',
                  color: '#FFFFFF',
                  border: 'none',
                  borderRadius: '10px',
                  padding: '9px 16px',
                  fontSize: '12px',
                  fontWeight: '500',
                  cursor: 'pointer'
                }}
              >
                🔐 Edit Profile & Bench Key
              </button>

              <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                <button
                  type="button"
                  onClick={() => {
                    setShowProfileModal(false);
                    setLegalModalTab('dsar');
                  }}
                  style={{
                    background: 'transparent',
                    border: 'none',
                    color: '#0F766E',
                    fontSize: '11.5px',
                    fontWeight: '600',
                    cursor: 'pointer',
                    textDecoration: 'underline',
                    padding: '4px'
                  }}
                >
                  DSAR Privacy
                </button>
                <button
                  type="button"
                  onClick={handleSignOut}
                  className="tactile-action-btn"
                  style={{ background: '#FFFFFF', border: '1px solid #E2E8F0', color: '#475569', borderRadius: '10px', padding: '8px 12px', fontSize: '12px', fontWeight: '500', cursor: 'pointer' }}
                >
                  Sign Out
                </button>
                <button
                  type="button"
                  onClick={() => setShowProfileModal(false)}
                  className="tactile-action-btn"
                  style={{ background: '#F8FAFC', color: '#334155', border: '1px solid #E2E8F0', borderRadius: '10px', padding: '8px 14px', fontSize: '12px', fontWeight: '500', cursor: 'pointer' }}
                >
                  Close
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* 5b. EDIT RESEARCHER PROFILE & RESET 6-DIGIT PIN MODAL */}
      {showOnboardingEdit && (
        <StudentOnboardingModal
          user={user}
          existingProfile={userProfile}
          isEditMode={true}
          onComplete={(savedProfile) => {
            setUserProfile(savedProfile);
            setShowOnboardingEdit(false);
            showToast('Researcher profile & security credentials updated!', { type: 'success', icon: '🔐' });
          }}
          onClose={() => setShowOnboardingEdit(false)}
        />
      )}

      {/* 5. SLIDE-OUT NOTIFICATION CENTER DRAWER */}
      <NotificationCenter
        isOpen={showNotifications}
        onClose={() => setShowNotifications(false)}
        notifications={notifications}
        unreadCount={unreadCount}
        hasCriticalUnread={hasCriticalUnread}
        permissionStatus={permissionStatus}
        onRequestPermission={requestNotificationPermission}
        onMarkAsRead={markAsRead}
        onMarkAllAsRead={markAllAsRead}
        onClearNotification={clearNotification}
        onClearAll={clearAllNotifications}
        onNavigate={(targetTab) => setActiveTab(targetTab)}
        activeTimers={activeTimers}
      />

      {/* 6. TRANSIENT IN-APP TOAST BANNER CONTAINER */}
      <ToastContainer
        toasts={toasts}
        onDismiss={dismissToast}
        onNavigate={(targetTab) => setActiveTab(targetTab)}
      />

      {/* 7. GRANULAR COOKIE & TRACKING CONSENT BANNER (Prior Consent Enforced) */}
      <CookieConsent onOpenLegalCenter={(tab) => setLegalModalTab(tab)} />

      {/* 8. MODULAR LEGAL & COMPLIANCE MODAL CENTER */}
      <LegalCenter
        isOpen={Boolean(legalModalTab)}
        initialTab={legalModalTab || 'privacy'}
        onClose={() => setLegalModalTab(null)}
        user={user}
        currentLab={currentLab}
      />

      {/* 9. OMNI COMMAND PALETTE (Cmd+K) */}
      <CommandPalette
        isOpen={showCommandPalette}
        onClose={() => setShowCommandPalette(false)}
        activeTab={activeTab}
        onNavigate={(tab) => {
          setActiveTab(tab);
          playTactileClick();
        }}
        isPrivateSandbox={isPrivateSandbox}
        onToggleSandbox={() => setWorkspaceMode((prev) => (prev === 'lab' ? 'sandbox' : 'lab'))}
        currentLab={currentLab}
        onOpenLegal={(tab) => setLegalModalTab(tab)}
      />

      {/* 10. KEYBOARD SHORTCUTS CHEAT SHEET (?) */}
      <ShortcutsModal
        isOpen={showShortcutsModal}
        onClose={() => setShowShortcutsModal(false)}
      />

      {/* 11. GLOBAL TACTILE TOAST NOTIFICATIONS */}
      <Toast />

      {/* 12. 5-MINUTE INACTIVITY SCREENSAVER & BENCH KEY LOCK OVERLAY */}
      {isBenchLocked && (
        <BenchLockScreen
          user={user}
          userProfile={userProfile}
          currentLab={currentLab}
          expectedHash={activeBenchPinHash}
          lockReason={benchLockReason}
          onBenchKeyConfigured={handleBenchKeyConfigured}
          onUnlock={unlockBenchSession}
          onCancelSetup={() => setIsBenchLocked(false)}
          onSignOut={handleSignOut}
        />
      )}

    </div>
  );
}

const avatarMenuItemStyle = {
  background: 'transparent',
  border: 'none',
  borderRadius: '8px',
  padding: '8px 10px',
  fontSize: '12px',
  fontWeight: '600',
  color: '#1e293b',
  cursor: 'pointer',
  display: 'flex',
  alignItems: 'center',
  gap: '8px',
  textAlign: 'left',
  width: '100%'
};

const profileFieldLabel = {
  display: 'block',
  fontSize: '10px',
  textTransform: 'uppercase',
  letterSpacing: '0.5px',
  color: '#64748b',
  fontWeight: '700',
  marginBottom: '2px'
};

