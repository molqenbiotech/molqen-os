import { useState, useEffect, useRef } from 'react';
import { db } from '../firebase';
import { collection, addDoc, onSnapshot, query, where, deleteDoc, doc, serverTimestamp } from 'firebase/firestore';

const ROWS = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];
const COLS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
const ALL_WELL_IDS = ROWS.flatMap((r) => COLS.map((c) => `${r}${c}`));

const WELL_TYPES = {
  empty: { label: 'Empty', color: '#ffffff', border: '#ced4da', text: '#adb5bd' },
  sample: { label: 'Sample', color: '#d8f3dc', border: '#52b788', text: '#1b4332' },
  standard: { label: 'Standard', color: '#e7f5ff', border: '#339af0', text: '#1864ab' },
  pos_ctrl: { label: '+ Control', color: '#fff3bf', border: '#fcc419', text: '#e67700' },
  neg_ctrl: { label: '- Control', color: '#ffe3e3', border: '#ff6b6b', text: '#c92a2a' },
  blank: { label: 'Blank', color: '#f1f3f5', border: '#adb5bd', text: '#495057' }
};

export default function PlateDesigner({ currentOrg }) {
  const [plateName, setPlateName] = useState('');
  const [assayType, setAssayType] = useState('ELISA (OD 450nm)');
  const [selectedBrush, setSelectedBrush] = useState('sample');
  const [sampleLabelInput, setSampleLabelInput] = useState('S1');
  const [viewMode, setViewMode] = useState('layout'); // 'layout' | 'heatmap'
  const [wells, setWells] = useState({});
  const [savedPlates, setSavedPlates] = useState([]);
  const [rawPasteText, setRawPasteText] = useState('');
  const [showPasteModal, setShowPasteModal] = useState(false);

  // Refined Inline Well & OD Inspector State (zero native window.prompt/alert popups)
  const [selectedWellId, setSelectedWellId] = useState('A1');
  const [odInputDraft, setOdInputDraft] = useState('');
  const [wellLabelDraft, setWellLabelDraft] = useState('');
  const [wellTypeDraft, setWellTypeDraft] = useState('sample');
  const [autoAdvanceOnEnter, setAutoAdvanceOnEnter] = useState(true);
  const [statusNotice, setStatusNotice] = useState(null);
  const odInputRef = useRef(null);

  // Sync saved plates from Firestore
  useEffect(() => {
    if (!currentOrg?.id) return;
    const q = query(collection(db, 'plates'), where('labId', '==', currentOrg.id));
    const unsubscribe = onSnapshot(q, (snapshot) => {
      const list = snapshot.docs.map((d) => ({ id: d.id, ...d.data() }));
      setSavedPlates(list);
    });
    return () => unsubscribe();
  }, [currentOrg?.id]);

  const loadWellIntoInspector = (wellId, sourceWells = wells) => {
    const existing = sourceWells[wellId] || { type: 'empty', label: '', od: null };
    setSelectedWellId(wellId);
    setOdInputDraft(existing.od !== null && existing.od !== undefined ? String(existing.od) : '');
    setWellLabelDraft(existing.label || '');
    setWellTypeDraft(existing.type || 'sample');
  };

  // Click any well: paints well role in layout mode AND opens it in the inline OD Inspector
  const handleWellClick = (wellId) => {
    setStatusNotice(null);
    if (viewMode === 'heatmap') {
      loadWellIntoInspector(wellId);
      setTimeout(() => {
        odInputRef.current?.focus();
        odInputRef.current?.select();
      }, 20);
      return;
    }

    const updatedWell = {
      type: selectedBrush,
      label: selectedBrush === 'empty' ? '' : sampleLabelInput,
      od: wells[wellId]?.od ?? null
    };
    const nextWells = {
      ...wells,
      [wellId]: updatedWell
    };
    setWells(nextWells);
    loadWellIntoInspector(wellId, nextWells);
  };

  const stepSelectedWell = (delta) => {
    const idx = ALL_WELL_IDS.indexOf(selectedWellId);
    const nextIdx = (idx + delta + ALL_WELL_IDS.length) % ALL_WELL_IDS.length;
    const nextId = ALL_WELL_IDS[nextIdx];
    loadWellIntoInspector(nextId);
    setTimeout(() => {
      odInputRef.current?.focus();
      odInputRef.current?.select();
    }, 20);
  };

  const handleApplyInlineWell = (advanceNext = false) => {
    setStatusNotice(null);
    const trimmedOd = odInputDraft.trim();
    let parsedOd = null;
    if (trimmedOd !== '') {
      const numeric = Number(trimmedOd);
      if (Number.isNaN(numeric) || numeric < 0 || numeric > 10) {
        setStatusNotice({
          type: 'error',
          text: `Enter a valid OD reading between 0.000 and 10.000 for well ${selectedWellId}.`
        });
        return;
      }
      parsedOd = +numeric.toFixed(4);
    }

    const resolvedType = wellTypeDraft || 'sample';
    const nextWells = {
      ...wells,
      [selectedWellId]: {
        type: resolvedType,
        label: resolvedType === 'empty' ? '' : wellLabelDraft.trim(),
        od: parsedOd
      }
    };
    setWells(nextWells);

    if (parsedOd !== null && viewMode === 'layout') {
      // Keep current viewMode or let user inspect immediately
    }

    if (advanceNext) {
      const idx = ALL_WELL_IDS.indexOf(selectedWellId);
      const nextId = ALL_WELL_IDS[(idx + 1) % ALL_WELL_IDS.length];
      loadWellIntoInspector(nextId, nextWells);
      setTimeout(() => {
        odInputRef.current?.focus();
        odInputRef.current?.select();
      }, 20);
    } else {
      setStatusNotice({
        type: 'success',
        text: `Updated well ${selectedWellId}${parsedOd !== null ? ` (OD ${parsedOd.toFixed(3)})` : ''}.`
      });
    }
  };

  // Simulate realistic OD 450/600nm readings based on assigned well types
  const handleSimulateReadings = () => {
    setStatusNotice(null);
    const nextWells = { ...wells };
    ROWS.forEach((r, rIdx) => {
      COLS.forEach((c) => {
        const id = `${r}${c}`;
        const existing = nextWells[id] || { type: 'sample', label: id };
        let simulatedOd = 0.05;
        if (existing.type === 'blank') simulatedOd = +(0.042 + Math.random() * 0.015).toFixed(3);
        else if (existing.type === 'neg_ctrl') simulatedOd = +(0.08 + Math.random() * 0.03).toFixed(3);
        else if (existing.type === 'pos_ctrl') simulatedOd = +(1.85 + Math.random() * 0.35).toFixed(3);
        else if (existing.type === 'standard') simulatedOd = +(2.4 / Math.pow(1.6, rIdx) + Math.random() * 0.04).toFixed(3);
        else if (existing.type === 'sample') simulatedOd = +(0.25 + Math.random() * 1.65).toFixed(3);
        else simulatedOd = +(0.045 + Math.random() * 0.01).toFixed(3);

        nextWells[id] = { ...existing, od: simulatedOd };
      });
    });
    setWells(nextWells);
    setViewMode('heatmap');
    loadWellIntoInspector(selectedWellId, nextWells);
  };

  // Parse 8x12 tab- or comma-separated matrix from Spectrophotometer / Excel
  const handleApplyPastedMatrix = () => {
    setStatusNotice(null);
    const lines = rawPasteText.trim().split(/\r?\n/);
    const nextWells = { ...wells };
    lines.slice(0, 8).forEach((line, rIdx) => {
      const values = line.split(/[\t,]+/);
      values.slice(0, 12).forEach((val, cIdx) => {
        const num = parseFloat(val.trim());
        if (!isNaN(num)) {
          const wellId = `${ROWS[rIdx]}${COLS[cIdx]}`;
          nextWells[wellId] = {
            ...(nextWells[wellId] || { type: 'sample', label: wellId }),
            od: num
          };
        }
      });
    });
    setWells(nextWells);
    setShowPasteModal(false);
    setRawPasteText('');
    setViewMode('heatmap');
    loadWellIntoInspector(selectedWellId, nextWells);
  };

  // Export plate map & OD values to CSV for Graph Studio
  const handleExportCSV = () => {
    let csv = 'Well,Row,Column,Type,Label,OD_Reading\n';
    ROWS.forEach((r) => {
      COLS.forEach((c) => {
        const id = `${r}${c}`;
        const w = wells[id] || { type: 'empty', label: '', od: '' };
        csv += `${id},${r},${c},${w.type},${w.label || ''},${w.od ?? ''}\n`;
      });
    });
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${(plateName || '96_Well_Assay').replace(/\s+/g, '_')}.csv`;
    a.click();
  };

  // Save Plate to Cloud
  const handleSavePlate = async () => {
    setStatusNotice(null);
    if (!plateName.trim() || !currentOrg?.id) {
      setStatusNotice({
        type: 'error',
        text: 'Please enter a Plate Name before saving to your lab cloud.'
      });
      return;
    }
    try {
      await addDoc(collection(db, 'plates'), {
        name: plateName.trim(),
        assayType,
        wells,
        labId: currentOrg.id,
        createdAt: serverTimestamp()
      });
      setStatusNotice({
        type: 'success',
        text: `Saved plate "${plateName.trim()}" to ${currentOrg.name || 'lab workspace'}.`
      });
      setPlateName('');
    } catch (err) {
      console.error('Error saving plate:', err);
      setStatusNotice({
        type: 'error',
        text: err?.message || 'Could not save plate right now.'
      });
    }
  };

  // Calculate Heatmap Color based on OD (0.0 to 2.5 range)
  const getHeatmapColor = (od) => {
    if (od === null || od === undefined || isNaN(od)) return '#ffffff';
    const clamped = Math.min(2.5, Math.max(0, od));
    const intensity = clamped / 2.5;
    const r = Math.round(240 - intensity * 213);
    const g = Math.round(253 - intensity * 186);
    const b = Math.round(244 - intensity * 194);
    return `rgb(${r}, ${g}, ${b})`;
  };

  // Blank average & summary metrics
  const allOds = Object.values(wells).map((w) => w.od).filter((v) => typeof v === 'number');
  const blankOds = Object.values(wells).filter((w) => w.type === 'blank' && typeof w.od === 'number').map((w) => w.od);
  const meanBlank = blankOds.length > 0 ? (blankOds.reduce((a, b) => a + b, 0) / blankOds.length).toFixed(3) : '0.000';
  const maxOd = allOds.length > 0 ? Math.max(...allOds).toFixed(3) : '—';

  return (
    <div style={{ maxWidth: '1240px', margin: '0 auto', padding: '0 24px 32px 24px' }}>
      {/* Header */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '12px', marginBottom: '18px' }}>
        <div>
          <h2 style={{ fontSize: '20px', fontWeight: '700', color: '#1b4332', margin: 0 }}>
            96-Well Microplate Designer & OD Heatmap
          </h2>
          <p style={{ fontSize: '13px', color: '#6c757d', margin: '4px 0 0 0' }}>
            Map ELISA, qPCR, and Bradford assays or enter spectrophotometer OD readings inline without popups
          </p>
        </div>

        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
          <div style={{ display: 'flex', background: '#e9ecef', borderRadius: '8px', padding: '3px' }}>
            <button
              type="button"
              onClick={() => setViewMode('layout')}
              style={{
                background: viewMode === 'layout' ? '#ffffff' : 'transparent',
                color: viewMode === 'layout' ? '#1b4332' : '#495057',
                border: 'none',
                borderRadius: '6px',
                padding: '6px 12px',
                fontSize: '12px',
                fontWeight: '700',
                cursor: 'pointer'
              }}
            >
              🧫 Well Layout Map
            </button>
            <button
              type="button"
              onClick={() => setViewMode('heatmap')}
              style={{
                background: viewMode === 'heatmap' ? '#ffffff' : 'transparent',
                color: viewMode === 'heatmap' ? '#1b4332' : '#495057',
                border: 'none',
                borderRadius: '6px',
                padding: '6px 12px',
                fontSize: '12px',
                fontWeight: '700',
                cursor: 'pointer'
              }}
            >
              🔥 OD Heatmap Overlay
            </button>
          </div>

          <button
            type="button"
            onClick={() => setShowPasteModal(true)}
            style={secondaryBtnStyle}
          >
            📋 Paste Reader Matrix
          </button>
          <button
            type="button"
            onClick={handleSimulateReadings}
            style={secondaryBtnStyle}
          >
            ⚡ Simulate OD Run
          </button>
          <button
            type="button"
            onClick={handleExportCSV}
            style={{ ...secondaryBtnStyle, background: '#2d6a4f', color: '#ffffff', border: 'none' }}
          >
            📊 Export CSV
          </button>
        </div>
      </div>

      {/* Inline Status Notice */}
      {statusNotice && (
        <div
          style={{
            marginBottom: '14px',
            padding: '10px 14px',
            borderRadius: '10px',
            fontSize: '12.5px',
            fontWeight: '600',
            background: statusNotice.type === 'error' ? '#FEF2F2' : '#F0FDF4',
            border: `1px solid ${statusNotice.type === 'error' ? '#FECACA' : '#BBF7D0'}`,
            color: statusNotice.type === 'error' ? '#B91C1C' : '#15803D',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center'
          }}
        >
          <span>{statusNotice.type === 'error' ? '⚠️' : '✓'} {statusNotice.text}</span>
          <button
            type="button"
            onClick={() => setStatusNotice(null)}
            style={{ background: 'transparent', border: 'none', color: 'inherit', cursor: 'pointer', fontSize: '13px' }}
          >
            ✕
          </button>
        </div>
      )}

      {/* Control Bar: Brushes & Assay Metadata */}
      <div style={{ background: '#ffffff', border: '1px solid #ced4da', borderRadius: '12px', padding: '14px 18px', marginBottom: '16px', display: 'flex', flexWrap: 'wrap', gap: '14px', alignItems: 'center', justifyContent: 'space-between' }}>
        {/* Well Type Brushes */}
        <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
          <span style={{ fontSize: '11px', fontWeight: '700', color: '#495057', textTransform: 'uppercase' }}>
            Well Brush:
          </span>
          {Object.entries(WELL_TYPES).map(([key, cfg]) => (
            <button
              key={key}
              type="button"
              onClick={() => {
                setSelectedBrush(key);
                setViewMode('layout');
              }}
              style={{
                background: cfg.color,
                border: selectedBrush === key ? '2px solid #1b4332' : `1px solid ${cfg.border}`,
                color: cfg.text,
                borderRadius: '6px',
                padding: '5px 10px',
                fontSize: '11px',
                fontWeight: '700',
                cursor: 'pointer'
              }}
            >
              {cfg.label}
            </button>
          ))}
          <input
            type="text"
            placeholder="Tag (e.g. S1)"
            value={sampleLabelInput}
            onChange={(e) => setSampleLabelInput(e.target.value)}
            style={{ width: '92px', padding: '5px 8px', border: '1px solid #ced4da', borderRadius: '6px', fontSize: '12px' }}
          />
        </div>

        {/* Save Plate Controls */}
        <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
          <input
            type="text"
            placeholder="Plate Name (e.g. H. pylori IgG ELISA)"
            value={plateName}
            onChange={(e) => setPlateName(e.target.value)}
            style={{ width: '210px', padding: '6px 10px', border: '1px solid #ced4da', borderRadius: '6px', fontSize: '12px' }}
          />
          <select
            value={assayType}
            onChange={(e) => setAssayType(e.target.value)}
            style={{ padding: '6px 8px', border: '1px solid #ced4da', borderRadius: '6px', fontSize: '12px' }}
          >
            <option value="ELISA (OD 450nm)">ELISA (OD 450nm)</option>
            <option value="Bacterial Growth (OD 600nm)">Growth (OD 600nm)</option>
            <option value="Bradford Protein (OD 595nm)">Bradford (OD 595nm)</option>
            <option value="MTT Viability (OD 570nm)">MTT Assay (OD 570nm)</option>
            <option value="qPCR Ct Map">qPCR Ct Map</option>
          </select>
          <button
            type="button"
            onClick={handleSavePlate}
            style={{ background: '#2d6a4f', color: '#ffffff', border: 'none', borderRadius: '6px', padding: '7px 14px', fontSize: '12px', fontWeight: '700', cursor: 'pointer' }}
          >
            💾 Save Plate
          </button>
          <button
            type="button"
            onClick={() => {
              setWells({});
              loadWellIntoInspector('A1', {});
            }}
            style={{ background: '#fff5f5', color: '#e03131', border: '1px solid #ffc9c9', borderRadius: '6px', padding: '7px 10px', fontSize: '12px', fontWeight: '600', cursor: 'pointer' }}
          >
            Clear
          </button>
        </div>
      </div>

      {/* Main Grid & Saved Plates Sidebar */}
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 290px', gap: '20px', alignItems: 'start' }}>
        {/* 8x12 Microplate Matrix + Inline Well & OD Inspector */}
        <div style={{ background: '#ffffff', border: '1px solid #ced4da', borderRadius: '14px', padding: '18px 20px', overflowX: 'auto' }}>
          {/* Refined Inline Spectrophotometer OD & Well Inspector */}
          <div
            style={{
              background: '#F0FDFA',
              border: '1px solid #99F6E4',
              borderRadius: '12px',
              padding: '12px 14px',
              marginBottom: '16px',
              display: 'flex',
              flexWrap: 'wrap',
              gap: '10px',
              alignItems: 'end',
              justifyContent: 'space-between'
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', alignSelf: 'center' }}>
              <span
                style={{
                  background: '#0D9488',
                  color: '#FFFFFF',
                  borderRadius: '8px',
                  padding: '5px 10px',
                  fontSize: '12px',
                  fontWeight: '800',
                  fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace'
                }}
              >
                Well {selectedWellId}
              </span>
              <div style={{ display: 'flex', gap: '4px' }}>
                <button
                  type="button"
                  onClick={() => stepSelectedWell(-1)}
                  style={stepBtnStyle}
                  title="Previous Well"
                >
                  ←
                </button>
                <button
                  type="button"
                  onClick={() => stepSelectedWell(1)}
                  style={stepBtnStyle}
                  title="Next Well"
                >
                  →
                </button>
              </div>
            </div>

            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', alignItems: 'end', flex: 1 }}>
              <div>
                <label style={inspectorLabelStyle}>Optical Density (OD)</label>
                <input
                  ref={odInputRef}
                  type="number"
                  step="0.001"
                  min="0"
                  max="10"
                  placeholder="e.g. 0.642"
                  value={odInputDraft}
                  onChange={(e) => setOdInputDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleApplyInlineWell(autoAdvanceOnEnter);
                    }
                  }}
                  style={{
                    width: '120px',
                    padding: '6px 10px',
                    borderRadius: '8px',
                    border: '1.5px solid #0D9488',
                    background: '#FFFFFF',
                    fontSize: '12.5px',
                    fontWeight: '700',
                    fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
                    color: '#0F172A',
                    outline: 'none'
                  }}
                />
              </div>

              <div>
                <label style={inspectorLabelStyle}>Well Role</label>
                <select
                  value={wellTypeDraft}
                  onChange={(e) => setWellTypeDraft(e.target.value)}
                  style={inspectorInputStyle}
                >
                  {Object.entries(WELL_TYPES).map(([k, v]) => (
                    <option key={k} value={k}>{v.label}</option>
                  ))}
                </select>
              </div>

              <div>
                <label style={inspectorLabelStyle}>Sample Tag</label>
                <input
                  type="text"
                  placeholder="e.g. S1"
                  value={wellLabelDraft}
                  onChange={(e) => setWellLabelDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleApplyInlineWell(autoAdvanceOnEnter);
                    }
                  }}
                  style={{ ...inspectorInputStyle, width: '100px' }}
                />
              </div>

              <button
                type="button"
                onClick={() => handleApplyInlineWell(autoAdvanceOnEnter)}
                style={{
                  background: '#0D9488',
                  color: '#FFFFFF',
                  border: 'none',
                  borderRadius: '8px',
                  padding: '7px 12px',
                  fontSize: '12px',
                  fontWeight: '700',
                  cursor: 'pointer'
                }}
              >
                {autoAdvanceOnEnter ? 'Apply & Next →' : 'Apply OD'}
              </button>

              <button
                type="button"
                onClick={() => {
                  setOdInputDraft('');
                  setWells((prev) => ({
                    ...prev,
                    [selectedWellId]: {
                      ...(prev[selectedWellId] || { type: 'empty', label: '' }),
                      od: null
                    }
                  }));
                }}
                style={{
                  background: '#FFFFFF',
                  color: '#64748B',
                  border: '1px solid #CBD5E1',
                  borderRadius: '8px',
                  padding: '7px 10px',
                  fontSize: '11.5px',
                  fontWeight: '600',
                  cursor: 'pointer'
                }}
              >
                Clear OD
              </button>
            </div>

            <label style={{ display: 'flex', alignItems: 'center', gap: '5px', fontSize: '11px', color: '#0F766E', fontWeight: '600', cursor: 'pointer', alignSelf: 'center' }}>
              <input
                type="checkbox"
                checked={autoAdvanceOnEnter}
                onChange={(e) => setAutoAdvanceOnEnter(e.target.checked)}
                style={{ accentColor: '#0D9488' }}
              />
              Auto-next on Enter
            </label>
          </div>

          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px' }}>
            <span style={{ fontSize: '12px', fontWeight: '700', color: '#1b4332' }}>
              {viewMode === 'heatmap'
                ? '🔥 Spectrophotometer Absorbance Heatmap (Click a well to edit OD above)'
                : '🧫 96-Well Layout Canvas (Click a well to paint role or edit OD above)'}
            </span>
            <div style={{ fontSize: '11px', color: '#6c757d', display: 'flex', gap: '14px' }}>
              <span>Recorded Wells: <strong>{allOds.length}/96</strong></span>
              <span>Mean Blank OD: <strong>{meanBlank}</strong></span>
              <span>Peak OD: <strong>{maxOd}</strong></span>
            </div>
          </div>

          <table style={{ width: '100%', borderCollapse: 'separate', borderSpacing: '4px' }}>
            <thead>
              <tr>
                <th style={{ width: '28px' }}></th>
                {COLS.map((c) => (
                  <th key={c} style={{ textAlign: 'center', fontSize: '11px', color: '#6c757d', fontWeight: '700', paddingBottom: '4px' }}>
                    {c}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {ROWS.map((r) => (
                <tr key={r}>
                  <td style={{ fontSize: '12px', fontWeight: '800', color: '#495057', textAlign: 'center' }}>
                    {r}
                  </td>
                  {COLS.map((c) => {
                    const wellId = `${r}${c}`;
                    const data = wells[wellId] || { type: 'empty', label: '', od: null };
                    const cfg = WELL_TYPES[data.type] || WELL_TYPES.empty;
                    const isDarkHeat = viewMode === 'heatmap' && data.od >= 1.25;
                    const isSelected = selectedWellId === wellId;

                    return (
                      <td
                        key={wellId}
                        onClick={() => handleWellClick(wellId)}
                        title={`Well ${wellId} | Type: ${cfg.label} | OD: ${data.od ?? 'N/A'}`}
                        style={{
                          height: '44px',
                          minWidth: '48px',
                          borderRadius: '8px',
                          background: viewMode === 'heatmap' ? getHeatmapColor(data.od) : cfg.color,
                          border: isSelected
                            ? '2px solid #0D9488'
                            : `1.5px solid ${viewMode === 'heatmap' ? '#ced4da' : cfg.border}`,
                          boxShadow: isSelected ? '0 0 0 2px rgba(13, 148, 136, 0.22)' : 'none',
                          cursor: 'pointer',
                          textAlign: 'center',
                          verticalAlign: 'middle',
                          padding: '2px',
                          transition: 'all 0.12s'
                        }}
                      >
                        <div style={{ fontSize: '9px', fontWeight: '700', color: isDarkHeat ? '#ffffff' : cfg.text }}>
                          {data.label || wellId}
                        </div>
                        {data.od !== null && data.od !== undefined && (
                          <div style={{ fontSize: '10px', fontFamily: 'monospace', fontWeight: '800', color: isDarkHeat ? '#d8f3dc' : '#212529' }}>
                            {Number(data.od).toFixed(3)}
                          </div>
                        )}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* Saved Plate Library */}
        <div style={{ background: '#ffffff', border: '1px solid #ced4da', borderRadius: '14px', padding: '18px' }}>
          <h4 style={{ margin: '0 0 12px 0', fontSize: '14px', fontWeight: '700', color: '#1b4332' }}>
            Saved Assay Plates ({savedPlates.length})
          </h4>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', maxHeight: '420px', overflowY: 'auto' }}>
            {savedPlates.length === 0 ? (
              <div style={{ fontSize: '11px', color: '#adb5bd', textAlign: 'center', padding: '24px 0' }}>
                No saved plates yet. Map your 96-well layout and click Save Plate.
              </div>
            ) : (
              savedPlates.map((p) => (
                <div key={p.id} style={{ background: '#f8faf9', border: '1px solid #e9ecef', borderRadius: '8px', padding: '10px 12px', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <div
                    onClick={() => {
                      const loaded = p.wells || {};
                      setPlateName(p.name);
                      setAssayType(p.assayType || 'ELISA (OD 450nm)');
                      setWells(loaded);
                      loadWellIntoInspector('A1', loaded);
                    }}
                    style={{ cursor: 'pointer', flex: 1 }}
                  >
                    <div style={{ fontSize: '12px', fontWeight: '700', color: '#1b4332' }}>{p.name}</div>
                    <span style={{ fontSize: '10px', color: '#6c757d' }}>{p.assayType}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => deleteDoc(doc(db, 'plates', p.id))}
                    style={{ background: 'transparent', border: 'none', color: '#adb5bd', cursor: 'pointer', fontSize: '13px' }}
                  >
                    ✕
                  </button>
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      {/* Modal for Pasting 8x12 Raw Plate Reader Matrix */}
      {showPasteModal && (
        <div style={{ position: 'fixed', top: 0, left: 0, width: '100vw', height: '100vh', background: 'rgba(33,37,41,0.45)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 10000, padding: '20px' }}>
          <div style={{ background: '#ffffff', borderRadius: '14px', padding: '24px', maxWidth: '500px', width: '100%' }}>
            <h3 style={{ margin: '0 0 8px 0', fontSize: '16px', color: '#1b4332' }}>Paste 8×12 Spectrophotometer Matrix</h3>
            <p style={{ fontSize: '12px', color: '#6c757d', margin: '0 0 12px 0' }}>
              Copy an 8-row by 12-column block of OD readings directly from Excel or your microplate reader software and paste below:
            </p>
            <textarea
              rows={8}
              value={rawPasteText}
              onChange={(e) => setRawPasteText(e.target.value)}
              placeholder="0.045	0.120	0.340	...&#10;0.048	0.115	0.355	..."
              style={{ width: '100%', padding: '10px', fontFamily: 'monospace', fontSize: '11px', border: '1px solid #ced4da', borderRadius: '8px', boxSizing: 'border-box', marginBottom: '12px' }}
            />
            <div style={{ display: 'flex', gap: '8px' }}>
              <button
                type="button"
                onClick={handleApplyPastedMatrix}
                style={{ flex: 1, background: '#2d6a4f', color: '#ffffff', border: 'none', borderRadius: '6px', padding: '9px', fontSize: '12px', fontWeight: '700', cursor: 'pointer' }}
              >
                Apply Matrix & Generate Heatmap
              </button>
              <button
                type="button"
                onClick={() => setShowPasteModal(false)}
                style={{ flex: 1, background: '#f8faf9', border: '1px solid #ced4da', borderRadius: '6px', padding: '9px', fontSize: '12px', color: '#495057', cursor: 'pointer' }}
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

const secondaryBtnStyle = {
  background: '#ffffff',
  border: '1px solid #ced4da',
  borderRadius: '8px',
  padding: '7px 12px',
  fontSize: '12px',
  fontWeight: '600',
  color: '#343a40',
  cursor: 'pointer'
};

const inspectorLabelStyle = {
  display: 'block',
  fontSize: '10px',
  fontWeight: '700',
  color: '#0F766E',
  textTransform: 'uppercase',
  letterSpacing: '0.04em',
  marginBottom: '3px'
};

const inspectorInputStyle = {
  padding: '6px 9px',
  borderRadius: '8px',
  border: '1px solid #99F6E4',
  background: '#FFFFFF',
  fontSize: '12px',
  color: '#0F172A',
  outline: 'none'
};

const stepBtnStyle = {
  background: '#FFFFFF',
  border: '1px solid #99F6E4',
  color: '#0F766E',
  borderRadius: '7px',
  width: '28px',
  height: '28px',
  fontWeight: '700',
  cursor: 'pointer'
};
