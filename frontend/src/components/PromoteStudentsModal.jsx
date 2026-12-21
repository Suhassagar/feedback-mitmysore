import { useState, useEffect, useMemo } from "react";
import apiClient from "../services/apiClient";
import { toast } from "react-hot-toast";
import {
  X, ArrowRight, GraduationCap, AlertTriangle, CheckCircle2,
  Search, Layers, Users, Archive, Loader2, ArrowLeft
} from "lucide-react";

const SECTION_LETTERS = ["A", "B", "C", "D", "E", "F", "G", "H"];

export default function PromoteStudentsModal({
  isOpen,
  dept_id,
  students = [],
  summary = null,
  initialSem = null,
  selectedUsns = [],
  onClose,
  onSuccess
}) {
  const hasSelected = Array.isArray(selectedUsns) && selectedUsns.length > 0;

  const [step, setStep] = useState(1); // 1 = Configure, 2 = Dry-Run Preview & Exclusions
  const [mode, setMode] = useState(hasSelected ? "selected" : "single");

  // Single / Selected config
  const [fromSem, setFromSem] = useState(initialSem || 1);
  const [toSem, setToSem] = useState(
    (initialSem || 1) === 8 ? "graduated" : Math.min(8, (initialSem || 1) + 1)
  );
  const [sourceSectionFilter, setSourceSectionFilter] = useState("ALL");
  const [sectionStrategy, setSectionStrategy] = useState("keep"); // 'keep' | 'override' | 'map'
  const [targetSection, setTargetSection] = useState("A");
  const [sectionMap, setSectionMap] = useState({});

  // Batch rollover config: enabled source sems { [sem]: boolean }
  const [batchEnabledSems, setBatchEnabledSems] = useState({});

  // Step 2: Preview state
  const [isLoadingPreview, setIsLoadingPreview] = useState(false);
  const [previewData, setPreviewData] = useState(null);
  const [excludedUsns, setExcludedUsns] = useState(new Set());
  const [previewSearch, setPreviewSearch] = useState("");
  const [autoArchiveSessions, setAutoArchiveSessions] = useState(false);
  const [allowTargetMerge, setAllowTargetMerge] = useState(false);
  const [isExecuting, setIsExecuting] = useState(false);

  // Semester counts from lightweight server summary (or active students prop fallback)
  const semStats = useMemo(() => {
    const counts = {};
    const secsBySem = {};
    for (let i = 1; i <= 8; i++) {
      counts[i] = 0;
      secsBySem[i] = new Set();
    }
    if (summary && summary.semCounts) {
      for (let i = 1; i <= 8; i++) {
        counts[i] = Number(summary.semCounts[i] || 0);
        const list = summary.sectionsBySem?.[i] || [];
        list.forEach((sec) => secsBySem[i].add(sec));
      }
      return { counts, secsBySem };
    }
    for (const st of students) {
      const s = parseInt(st.sem, 10);
      if (s >= 1 && s <= 8) {
        counts[s] = (counts[s] || 0) + 1;
        if (st.section) {
          secsBySem[s].add(String(st.section).trim().toUpperCase());
        }
      }
    }
    return { counts, secsBySem };
  }, [students, summary]);

  // Reset modal state on open
  useEffect(() => {
    if (!isOpen) return;
    const defaultSem = initialSem || [1, 2, 3, 4, 5, 6, 7, 8].find((s) => semStats.counts[s] > 0) || 1;
    setStep(1);
    setMode(hasSelected ? "selected" : "single");
    setFromSem(defaultSem);
    setToSem(defaultSem === 8 ? "graduated" : Math.min(8, defaultSem + 1));
    setSourceSectionFilter("ALL");
    setSectionStrategy("keep");
    setTargetSection("A");
    setSectionMap({});
    setPreviewData(null);
    setExcludedUsns(new Set());
    setPreviewSearch("");
    setAutoArchiveSessions(false);
    setAllowTargetMerge(false);

    const initialBatch = {};
    for (let s = 1; s <= 8; s++) {
      initialBatch[s] = semStats.counts[s] > 0;
    }
    setBatchEnabledSems(initialBatch);
  }, [isOpen, initialSem, hasSelected, semStats.counts]);

  // Keep valid default destination when fromSem changes
  const handleFromSemChange = (nextFrom) => {
    const parsed = parseInt(nextFrom, 10);
    setFromSem(parsed);
    setToSem(parsed === 8 ? "graduated" : Math.min(8, parsed + 1));
    setSourceSectionFilter("ALL");
    setSectionMap({});
  };

  if (!isOpen) return null;

  const activeSectionsForFromSem = Array.from(semStats.secsBySem[fromSem] || []).sort();

  const buildMappingsPayload = () => {
    if (mode === "batch") {
      const list = [];
      for (let s = 8; s >= 1; s--) {
        if (batchEnabledSems[s] && semStats.counts[s] > 0) {
          list.push({
            from_sem: s,
            to_sem: s === 8 ? "graduated" : s + 1,
            section_strategy: "keep"
          });
        }
      }
      return list;
    }

    const mapping = {
      from_sem: fromSem,
      to_sem: toSem,
      section_strategy: toSem === "graduated" ? "keep" : sectionStrategy
    };
    if (mode === "single" && sourceSectionFilter !== "ALL") {
      mapping.source_sections = [sourceSectionFilter];
    }
    if (sectionStrategy === "override" && toSem !== "graduated") {
      mapping.target_section = targetSection;
    }
    if (sectionStrategy === "map" && toSem !== "graduated") {
      const resolvedMap = {};
      for (const sec of activeSectionsForFromSem) {
        resolvedMap[sec] = sectionMap[sec] || sec;
      }
      mapping.section_map = resolvedMap;
    }
    return [mapping];
  };

  const handlePreview = async () => {
    const mappings = buildMappingsPayload();
    if (mappings.length === 0) {
      return toast.error("Please select at least one semester with active students to promote.");
    }

    try {
      setIsLoadingPreview(true);
      const res = await apiClient.post(
        "/students/promote/preview",
        {
          dept_id,
          mappings,
          include_usns: mode === "selected" ? selectedUsns : undefined
        },
        { withCredentials: true }
      );
      setPreviewData(res.data);
      setExcludedUsns(new Set());
      setPreviewSearch("");
      setAutoArchiveSessions(false);
      setAllowTargetMerge(false);
      setStep(2);
    } catch (err) {
      toast.error(err.response?.data?.error || "Failed to load promotion preview");
    } finally {
      setIsLoadingPreview(false);
    }
  };

  const toggleExcludeUsn = (usn) => {
    setExcludedUsns((prev) => {
      const next = new Set(prev);
      if (next.has(usn)) {
        next.delete(usn);
      } else {
        next.add(usn);
      }
      return next;
    });
  };

  const filteredPreviewRows = (previewData?.students_preview || []).filter((row) => {
    const term = previewSearch.trim().toLowerCase();
    if (!term) return true;
    return (
      row.usn.toLowerCase().includes(term) ||
      (row.name && row.name.toLowerCase().includes(term))
    );
  });

  const activeSelectedRows = (previewData?.students_preview || []).filter(
    (r) => !excludedUsns.has(r.usn)
  );
  const finalPromoteCount = activeSelectedRows.filter((r) => r.action === "promote").length;
  const finalGraduateCount = activeSelectedRows.filter((r) => r.action === "graduate").length;
  const finalTotalCount = activeSelectedRows.length;

  const hasBlockers = (previewData?.active_session_blockers?.length || 0) > 0;
  const hasCollisions = (previewData?.target_collisions?.length || 0) > 0;
  const canExecute =
    finalTotalCount > 0 &&
    (!hasBlockers || autoArchiveSessions) &&
    (!hasCollisions || allowTargetMerge) &&
    !isExecuting;

  const handleExecutePromotion = async () => {
    if (!canExecute) return;
    const mappings = buildMappingsPayload();
    try {
      setIsExecuting(true);
      const res = await apiClient.post(
        "/students/promote",
        {
          dept_id,
          mode,
          mappings,
          include_usns: mode === "selected" ? selectedUsns : undefined,
          exclude_usns: Array.from(excludedUsns),
          auto_archive_sessions: autoArchiveSessions,
          allow_target_merge: allowTargetMerge
        },
        { withCredentials: true }
      );
      toast.success(res.data?.message || "Students promoted successfully!");
      onSuccess?.(res.data);
      onClose();
    } catch (err) {
      toast.error(err.response?.data?.error || "Failed to promote students");
    } finally {
      setIsExecuting(false);
    }
  };

  return (
    <div
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 1200,
        backgroundColor: "rgba(15, 23, 42, 0.58)",
        backdropFilter: "blur(4px)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: "16px"
      }}
      onClick={onClose}
    >
      <div
        className="card"
        style={{
          width: "100%",
          maxWidth: "740px",
          maxHeight: "90vh",
          display: "flex",
          flexDirection: "column",
          overflow: "hidden",
          padding: 0,
          boxShadow: "0 20px 50px rgba(0, 0, 0, 0.25)"
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div
          style={{
            padding: "16px 20px",
            borderBottom: "1px solid var(--border-color)",
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            gap: "12px"
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
            <div
              style={{
                width: "36px",
                height: "36px",
                borderRadius: "10px",
                background: "rgba(37, 99, 235, 0.12)",
                color: "var(--primary)",
                display: "flex",
                alignItems: "center",
                justifyContent: "center"
              }}
            >
              <GraduationCap size={20} />
            </div>
            <div>
              <h3 style={{ margin: 0, fontSize: "16px", fontWeight: "700", color: "var(--text-primary)" }}>
                Promote Students to Next Semester
              </h3>
              <p style={{ margin: 0, fontSize: "12px", color: "var(--text-secondary)" }}>
                {step === 1
                  ? "Step 1 of 2 • Configure semester transition & sections"
                  : "Step 2 of 2 • Dry-run preview, session check & hold-back exclusions"}
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            style={{
              background: "transparent",
              border: "none",
              cursor: "pointer",
              color: "var(--text-secondary)",
              padding: "4px"
            }}
            aria-label="Close promotion modal"
          >
            <X size={20} />
          </button>
        </div>

        {/* Scrollable Body */}
        <div style={{ padding: "18px 20px", overflowY: "auto", flex: 1, display: "flex", flexDirection: "column", gap: "16px" }}>
          {step === 1 && (
            <>
              {/* Mode Tabs */}
              <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
                <button
                  type="button"
                  onClick={() => setMode("single")}
                  className={`filter-pill ${mode === "single" ? "active" : ""}`}
                  style={{ display: "inline-flex", alignItems: "center", gap: "6px" }}
                >
                  <GraduationCap size={14} /> Single Semester
                </button>
                {hasSelected && (
                  <button
                    type="button"
                    onClick={() => setMode("selected")}
                    className={`filter-pill ${mode === "selected" ? "active" : ""}`}
                    style={{ display: "inline-flex", alignItems: "center", gap: "6px" }}
                  >
                    <Users size={14} /> Selected Only ({selectedUsns.length})
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setMode("batch")}
                  className={`filter-pill ${mode === "batch" ? "active" : ""}`}
                  style={{ display: "inline-flex", alignItems: "center", gap: "6px" }}
                >
                  <Layers size={14} /> Batch Rollover (Promote All)
                </button>
              </div>

              {/* Single / Selected Configuration */}
              {mode !== "batch" ? (
                <div style={{ display: "flex", flexDirection: "column", gap: "14px" }}>
                  <div
                    style={{
                      display: "grid",
                      gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))",
                      gap: "12px",
                      background: "var(--hover-bg)",
                      padding: "14px",
                      borderRadius: "10px",
                      border: "1px solid var(--border-color)"
                    }}
                  >
                    <div className="flex-col gap-sm">
                      <label className="field-label" style={{ fontSize: "12px" }}>Source Semester</label>
                      <select
                        className="form-input"
                        value={fromSem}
                        disabled={mode === "selected"}
                        onChange={(e) => handleFromSemChange(e.target.value)}
                      >
                        {[1, 2, 3, 4, 5, 6, 7, 8].map((s) => (
                          <option key={s} value={s}>
                            Semester {s} ({semStats.counts[s] || 0} students)
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="flex-col gap-sm">
                      <label className="field-label" style={{ fontSize: "12px" }}>Promote To</label>
                      <select
                        className="form-input"
                        value={toSem}
                        onChange={(e) => setToSem(e.target.value === "graduated" ? "graduated" : parseInt(e.target.value, 10))}
                      >
                        {[2, 3, 4, 5, 6, 7, 8]
                          .filter((s) => s !== fromSem)
                          .map((s) => (
                            <option key={s} value={s}>
                              Semester {s} {semStats.counts[s] > 0 ? `(${semStats.counts[s]} existing)` : "(Empty)"}
                            </option>
                          ))}
                        <option value="graduated">Graduated / Alumni (Finish Sem {fromSem})</option>
                      </select>
                    </div>

                    {mode === "single" && (
                      <div className="flex-col gap-sm">
                        <label className="field-label" style={{ fontSize: "12px" }}>Section Filter</label>
                        <select
                          className="form-input"
                          value={sourceSectionFilter}
                          onChange={(e) => setSourceSectionFilter(e.target.value)}
                        >
                          <option value="ALL">All Sections ({semStats.counts[fromSem] || 0})</option>
                          {activeSectionsForFromSem.map((sec) => (
                            <option key={sec} value={sec}>
                              Section {sec}
                            </option>
                          ))}
                        </select>
                      </div>
                    )}
                  </div>

                  {/* Section Strategy (only when promoting to Sem 2-8) */}
                  {toSem !== "graduated" && (
                    <div
                      style={{
                        padding: "14px",
                        borderRadius: "10px",
                        border: "1px solid var(--border-color)",
                        display: "flex",
                        flexDirection: "column",
                        gap: "10px"
                      }}
                    >
                      <label className="field-label" style={{ fontSize: "12px", margin: 0 }}>
                        Section Assignment in Semester {toSem}
                      </label>
                      <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
                        <button
                          type="button"
                          onClick={() => setSectionStrategy("keep")}
                          className={`filter-pill ${sectionStrategy === "keep" ? "active" : ""}`}
                        >
                          Keep Current Sections (A → A)
                        </button>
                        <button
                          type="button"
                          onClick={() => setSectionStrategy("override")}
                          className={`filter-pill ${sectionStrategy === "override" ? "active" : ""}`}
                        >
                          Assign Single Section
                        </button>
                        {activeSectionsForFromSem.length > 0 && mode === "single" && sourceSectionFilter === "ALL" && (
                          <button
                            type="button"
                            onClick={() => setSectionStrategy("map")}
                            className={`filter-pill ${sectionStrategy === "map" ? "active" : ""}`}
                          >
                            Custom Section Map
                          </button>
                        )}
                      </div>

                      {sectionStrategy === "override" && (
                        <div style={{ display: "flex", alignItems: "center", gap: "10px", marginTop: "4px" }}>
                          <span style={{ fontSize: "13px", color: "var(--text-secondary)" }}>Target Section:</span>
                          <select
                            className="form-input"
                            style={{ width: "110px", padding: "6px 10px" }}
                            value={targetSection}
                            onChange={(e) => setTargetSection(e.target.value)}
                          >
                            {SECTION_LETTERS.map((l) => (
                              <option key={l} value={l}>Sec {l}</option>
                            ))}
                          </select>
                        </div>
                      )}

                      {sectionStrategy === "map" && (
                        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(140px, 1fr))", gap: "8px", marginTop: "4px" }}>
                          {activeSectionsForFromSem.map((sec) => (
                            <div
                              key={sec}
                              style={{
                                display: "flex",
                                alignItems: "center",
                                justifyContent: "space-between",
                                gap: "6px",
                                padding: "6px 10px",
                                background: "var(--hover-bg)",
                                borderRadius: "8px"
                              }}
                            >
                              <span style={{ fontSize: "12.5px", fontWeight: "700" }}>Sec {sec} →</span>
                              <select
                                className="form-input"
                                style={{ width: "76px", padding: "4px 6px", fontSize: "12.5px" }}
                                value={sectionMap[sec] || sec}
                                onChange={(e) => setSectionMap((prev) => ({ ...prev, [sec]: e.target.value }))}
                              >
                                {SECTION_LETTERS.map((l) => (
                                  <option key={l} value={l}>{l}</option>
                                ))}
                              </select>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              ) : (
                /* Batch Rollover Table (Descending 8 -> 1) */
                <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
                  <div
                    style={{
                      fontSize: "12.5px",
                      color: "var(--text-secondary)",
                      background: "rgba(37, 99, 235, 0.06)",
                      border: "1px solid rgba(37, 99, 235, 0.2)",
                      padding: "10px 12px",
                      borderRadius: "8px"
                    }}
                  >
                    Batch Rollover automatically promotes from <strong>highest semester down (8 → 1)</strong> inside one atomic transaction so cohorts never overlap or jump two semesters.
                  </div>

                  <div style={{ border: "1px solid var(--border-color)", borderRadius: "10px", overflow: "hidden" }}>
                    {[8, 7, 6, 5, 4, 3, 2, 1].map((sem, idx) => {
                      const count = semStats.counts[sem] || 0;
                      const isChecked = Boolean(batchEnabledSems[sem]) && count > 0;
                      return (
                        <label
                          key={sem}
                          style={{
                            display: "flex",
                            alignItems: "center",
                            justifyContent: "space-between",
                            padding: "10px 14px",
                            borderBottom: idx === 7 ? "none" : "1px solid var(--border-color)",
                            cursor: count > 0 ? "pointer" : "not-allowed",
                            opacity: count > 0 ? 1 : 0.5,
                            background: isChecked ? "rgba(37, 99, 235, 0.04)" : "transparent"
                          }}
                        >
                          <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
                            <input
                              type="checkbox"
                              disabled={count === 0}
                              checked={isChecked}
                              onChange={() =>
                                setBatchEnabledSems((prev) => ({ ...prev, [sem]: !prev[sem] }))
                              }
                              style={{ width: "16px", height: "16px", accentColor: "var(--primary)" }}
                            />
                            <span style={{ fontWeight: "700", fontSize: "13.5px" }}>Semester {sem}</span>
                            <ArrowRight size={14} color="#64748B" />
                            <span
                              style={{
                                fontWeight: "700",
                                fontSize: "13px",
                                color: sem === 8 ? "var(--primary)" : "#16A34A"
                              }}
                            >
                              {sem === 8 ? "Graduated / Alumni" : `Semester ${sem + 1}`}
                            </span>
                          </div>
                          <span style={{ fontSize: "12px", fontWeight: "600", color: "var(--text-secondary)" }}>
                            {count} student{count === 1 ? "" : "s"}
                          </span>
                        </label>
                      );
                    })}
                  </div>
                </div>
              )}

              <div style={{ fontSize: "12px", color: "var(--text-secondary)", lineHeight: 1.5 }}>
                All historical feedback ratings, faculty scorecards, remarks, and archived session turnout records stay 100% preserved. Students promote regardless of past feedback completion, and you can uncheck detained students on the next screen.
              </div>
            </>
          )}

          {step === 2 && previewData && (
            <>
              {/* Summary Pills */}
              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(140px, 1fr))", gap: "10px" }}>
                <div style={{ padding: "10px 12px", borderRadius: "10px", background: "rgba(22, 163, 74, 0.08)", border: "1px solid rgba(22, 163, 74, 0.25)" }}>
                  <div style={{ fontSize: "11px", fontWeight: "700", color: "#15803D", textTransform: "uppercase" }}>Promoting</div>
                  <div style={{ fontSize: "20px", fontWeight: "800", color: "#166534" }}>{finalPromoteCount}</div>
                </div>
                <div style={{ padding: "10px 12px", borderRadius: "10px", background: "rgba(37, 99, 235, 0.08)", border: "1px solid rgba(37, 99, 235, 0.25)" }}>
                  <div style={{ fontSize: "11px", fontWeight: "700", color: "#1D4ED8", textTransform: "uppercase" }}>Graduating (Alumni)</div>
                  <div style={{ fontSize: "20px", fontWeight: "800", color: "#1E40AF" }}>{finalGraduateCount}</div>
                </div>
                <div style={{ padding: "10px 12px", borderRadius: "10px", background: "var(--hover-bg)", border: "1px solid var(--border-color)" }}>
                  <div style={{ fontSize: "11px", fontWeight: "700", color: "var(--text-secondary)", textTransform: "uppercase" }}>Held Back (Unchecked)</div>
                  <div style={{ fontSize: "20px", fontWeight: "800", color: "var(--text-primary)" }}>{excludedUsns.size}</div>
                </div>
              </div>

              {/* Active Session Blocker / Auto-Archive Option */}
              {(hasBlockers || previewData.archivable_sessions_count > 0) && (
                <div
                  style={{
                    padding: "12px 14px",
                    borderRadius: "10px",
                    background: hasBlockers ? "#FFFBEB" : "var(--hover-bg)",
                    border: `1px solid ${hasBlockers ? "#F59E0B" : "var(--border-color)"}`,
                    display: "flex",
                    flexDirection: "column",
                    gap: "8px"
                  }}
                >
                  {hasBlockers ? (
                    <div style={{ display: "flex", alignItems: "flex-start", gap: "8px", color: "#92400E", fontSize: "12.5px" }}>
                      <AlertTriangle size={16} style={{ flexShrink: 0, marginTop: "2px" }} />
                      <div>
                        <strong>Active feedback session(s) open in promoted cohort:</strong>{" "}
                        {previewData.active_session_blockers
                          .map((b) => `${b.session_id} (Sem ${b.sem} Sec ${b.section})`)
                          .join(", ")}
                        . Promotion is blocked unless archived first.
                      </div>
                    </div>
                  ) : (
                    <div style={{ display: "flex", alignItems: "center", gap: "8px", color: "var(--text-secondary)", fontSize: "12.5px" }}>
                      <Archive size={15} />
                      <span>
                        {previewData.archivable_sessions_count} inactive/ended session(s) exist in the source semester(s).
                      </span>
                    </div>
                  )}

                  <label style={{ display: "flex", alignItems: "center", gap: "8px", cursor: "pointer", fontSize: "12.5px", fontWeight: "600", color: "#1E293B" }}>
                    <input
                      type="checkbox"
                      checked={autoArchiveSessions}
                      onChange={(e) => setAutoArchiveSessions(e.target.checked)}
                      style={{ width: "16px", height: "16px", accentColor: "var(--primary)" }}
                    />
                    <span>
                      Auto-Archive all {previewData.archivable_sessions_count} unarchived session(s) in promoted cohorts (soft-archive only — preserves 100% of ratings & reports)
                    </span>
                  </label>
                </div>
              )}

              {/* Target Collision Warning */}
              {hasCollisions && (
                <div
                  style={{
                    padding: "12px 14px",
                    borderRadius: "10px",
                    background: "#FEF2F2",
                    border: "1px solid #FCA5A5",
                    display: "flex",
                    flexDirection: "column",
                    gap: "8px"
                  }}
                >
                  <div style={{ display: "flex", alignItems: "flex-start", gap: "8px", color: "#991B1B", fontSize: "12.5px" }}>
                    <AlertTriangle size={16} style={{ flexShrink: 0, marginTop: "2px" }} />
                    <div>
                      <strong>Destination semester already has students:</strong>{" "}
                      {previewData.target_collisions
                        .map((c) => `Sem ${c.to_sem} (${c.existing_count} active)`)
                        .join(", ")}
                      . Consider promoting higher semesters first or using Batch Rollover.
                    </div>
                  </div>
                  <label style={{ display: "flex", alignItems: "center", gap: "8px", cursor: "pointer", fontSize: "12.5px", fontWeight: "600", color: "#7F1D1D" }}>
                    <input
                      type="checkbox"
                      checked={allowTargetMerge}
                      onChange={(e) => setAllowTargetMerge(e.target.checked)}
                      style={{ width: "16px", height: "16px", accentColor: "#DC2626" }}
                    />
                    <span>Allow merging promoted students into existing destination semester(s)</span>
                  </label>
                </div>
              )}

              {/* Student Hold-Back Exclusion Checklist */}
              <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "8px" }}>
                  <span style={{ fontSize: "12.5px", fontWeight: "700", color: "var(--text-primary)" }}>
                    Verify Students (Uncheck any detained / held-back students)
                  </span>
                  <div style={{ position: "relative", width: "220px", maxWidth: "100%" }}>
                    <Search size={14} style={{ position: "absolute", left: "10px", top: "50%", transform: "translateY(-50%)", color: "var(--text-secondary)" }} />
                    <input
                      type="text"
                      className="form-input"
                      placeholder="Filter USN or Name..."
                      value={previewSearch}
                      onChange={(e) => setPreviewSearch(e.target.value)}
                      style={{ padding: "6px 10px 6px 30px", fontSize: "12.5px", width: "100%" }}
                    />
                  </div>
                </div>

                <div
                  style={{
                    maxHeight: "230px",
                    overflowY: "auto",
                    border: "1px solid var(--border-color)",
                    borderRadius: "10px"
                  }}
                >
                  {filteredPreviewRows.length === 0 ? (
                    <div style={{ padding: "24px", textAlign: "center", fontSize: "13px", color: "var(--text-secondary)" }}>
                      No matching students in preview.
                    </div>
                  ) : (
                    filteredPreviewRows.map((row, idx) => {
                      const isIncluded = !excludedUsns.has(row.usn);
                      return (
                        <label
                          key={row.usn}
                          style={{
                            display: "flex",
                            alignItems: "center",
                            justifyContent: "space-between",
                            gap: "10px",
                            padding: "8px 12px",
                            borderBottom: idx === filteredPreviewRows.length - 1 ? "none" : "1px solid var(--border-color)",
                            cursor: "pointer",
                            background: isIncluded ? "transparent" : "rgba(239, 68, 68, 0.04)",
                            opacity: isIncluded ? 1 : 0.65
                          }}
                        >
                          <div style={{ display: "flex", alignItems: "center", gap: "10px", minWidth: 0 }}>
                            <input
                              type="checkbox"
                              checked={isIncluded}
                              onChange={() => toggleExcludeUsn(row.usn)}
                              style={{ width: "15px", height: "15px", accentColor: "var(--primary)", flexShrink: 0 }}
                            />
                            <div style={{ minWidth: 0 }}>
                              <div style={{ fontSize: "13px", fontWeight: "600", color: "var(--text-primary)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                                {row.name}
                              </div>
                              <div style={{ fontSize: "11.5px", color: "var(--text-secondary)", fontFamily: "monospace" }}>
                                {row.usn}
                              </div>
                            </div>
                          </div>
                          <div style={{ display: "flex", alignItems: "center", gap: "6px", flexShrink: 0, fontSize: "11.5px", fontWeight: "700" }}>
                            <span style={{ color: "var(--text-secondary)" }}>
                              Sem {row.from_sem} ({row.from_section})
                            </span>
                            <ArrowRight size={12} color="#64748B" />
                            <span style={{ color: row.action === "graduate" ? "var(--primary)" : "#16A34A" }}>
                              {row.action === "graduate" ? "Alumni" : `Sem ${row.to_sem} (${row.to_section})`}
                            </span>
                          </div>
                        </label>
                      );
                    })
                  )}
                </div>
              </div>
            </>
          )}
        </div>

        {/* Footer */}
        <div
          style={{
            padding: "14px 20px",
            borderTop: "1px solid var(--border-color)",
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            gap: "10px",
            background: "var(--hover-bg)"
          }}
        >
          {step === 2 ? (
            <button
              type="button"
              className="btn"
              onClick={() => setStep(1)}
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: "6px",
                background: "#ffffff",
                border: "1px solid var(--border-color)",
                color: "var(--text-primary)",
                padding: "8px 14px"
              }}
            >
              <ArrowLeft size={15} /> Back
            </button>
          ) : (
            <div />
          )}

          <div style={{ display: "flex", gap: "10px" }}>
            <button
              type="button"
              className="btn"
              onClick={onClose}
              style={{
                background: "#ffffff",
                border: "1px solid var(--border-color)",
                color: "var(--text-secondary)",
                padding: "8px 16px"
              }}
            >
              Cancel
            </button>

            {step === 1 ? (
              <button
                type="button"
                className="btn btn-primary hoverable"
                onClick={handlePreview}
                disabled={isLoadingPreview}
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: "6px",
                  padding: "8px 18px"
                }}
              >
                {isLoadingPreview ? <Loader2 size={15} className="animate-spin" /> : <ArrowRight size={15} />}
                <span>{isLoadingPreview ? "Generating Preview..." : "Preview Promotion"}</span>
              </button>
            ) : (
              <button
                type="button"
                className="btn btn-primary hoverable"
                onClick={handleExecutePromotion}
                disabled={!canExecute}
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: "6px",
                  padding: "8px 18px",
                  opacity: canExecute ? 1 : 0.55,
                  cursor: canExecute ? "pointer" : "not-allowed"
                }}
              >
                {isExecuting ? <Loader2 size={15} className="animate-spin" /> : <CheckCircle2 size={15} />}
                <span>
                  {isExecuting
                    ? "Promoting..."
                    : `Confirm & Promote (${finalTotalCount})`}
                </span>
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
