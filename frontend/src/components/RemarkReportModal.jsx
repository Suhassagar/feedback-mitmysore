import React, { useState, useEffect, useMemo } from "react";
import { toast } from "react-hot-toast";
import {
  Building2,
  Calendar,
  UserCheck,
  FileText,
  FileSpreadsheet,
  Sparkles,
  X,
  Loader2,
  AlertCircle,
  RefreshCw
} from "lucide-react";
import apiClient from "../services/apiClient";
import { getCycleName } from "../utils/cycleLabels";
import {
  generateScopedRemarkReportPdf,
  exportScopedQualitativeExcel
} from "../utils/qualitativeExportEngine";

export default function RemarkReportModal({
  isOpen,
  onClose,
  dept_id,
  deptName,
  sessions = [],
  facultyRoster = [],
  initialSession = "all",
  initialFaculty = "all",
  initialCycle = "all",
  currentAiSummary = null
}) {
  const [scopeType, setScopeType] = useState("department"); // "department" | "session" | "faculty"
  const [targetSession, setTargetSession] = useState("all");
  const [targetFaculty, setTargetFaculty] = useState("all");
  const [targetCycle, setTargetCycle] = useState("all");
  const [includeAi, setIncludeAi] = useState(true);

  const [loadingData, setLoadingData] = useState(false);
  const [generatingAi, setGeneratingAi] = useState(false);
  const [downloadingPdf, setDownloadingPdf] = useState(false);
  const [scopedData, setScopedData] = useState(null);
  const [modalAiSummary, setModalAiSummary] = useState(null);

  // Sync defaults when modal opens
  useEffect(() => {
    if (!isOpen) return;
    if (initialFaculty && initialFaculty !== "all") {
      setScopeType("faculty");
      setTargetFaculty(initialFaculty);
      setTargetSession(initialSession || "all");
    } else if (initialSession && initialSession !== "all") {
      setScopeType("session");
      setTargetSession(initialSession);
      setTargetFaculty("all");
    } else {
      setScopeType("department");
      setTargetSession(sessions[0]?.session_id || "all");
      setTargetFaculty(facultyRoster[0]?.faculty_id || "all");
    }
    setTargetCycle(initialCycle || "all");
    setIncludeAi(true);
    setModalAiSummary(null);
  }, [isOpen, initialSession, initialFaculty, initialCycle, sessions, facultyRoster]);

  const effectiveSessionParam =
    scopeType === "department"
      ? "all"
      : scopeType === "session"
        ? targetSession
        : targetSession || "all";

  const effectiveFacultyParam =
    scopeType === "faculty" ? targetFaculty : "all";

  const isSelectionComplete =
    (scopeType === "department") ||
    (scopeType === "session" && targetSession && targetSession !== "all") ||
    (scopeType === "faculty" && targetFaculty && targetFaculty !== "all");

  // Fetch fresh complete scoped data whenever modal scope parameters change
  useEffect(() => {
    if (!isOpen || !dept_id || !isSelectionComplete) {
      setScopedData(null);
      return;
    }

    let active = true;
    setLoadingData(true);
    setModalAiSummary(null);

    apiClient
      .get(`/department/remarks/${dept_id}`, {
        params: {
          session_id: effectiveSessionParam,
          cycle: targetCycle,
          faculty_id: effectiveFacultyParam
        },
        withCredentials: true
      })
      .then((res) => {
        if (!active) return;
        setScopedData(res.data);
        if (res.data?.ai_summary) {
          setModalAiSummary(res.data.ai_summary);
        } else if (
          currentAiSummary &&
          effectiveSessionParam === initialSession &&
          effectiveFacultyParam === initialFaculty &&
          targetCycle === initialCycle
        ) {
          setModalAiSummary(currentAiSummary);
        }
      })
      .catch(() => {
        if (active) toast.error("Failed to fetch scoped remark data.");
      })
      .finally(() => {
        if (active) setLoadingData(false);
      });

    return () => {
      active = false;
    };
  }, [
    isOpen,
    dept_id,
    scopeType,
    effectiveSessionParam,
    effectiveFacultyParam,
    targetCycle,
    isSelectionComplete
  ]);

  const resolvedTotalCycles = useMemo(() => {
    if (effectiveSessionParam !== "all") {
      const s = sessions.find((item) => item.session_id === effectiveSessionParam);
      return s?.total_cycles || 4;
    }
    return sessions.reduce((max, s) => Math.max(max, s.total_cycles || 4), 2) || 4;
  }, [sessions, effectiveSessionParam]);

  const cycleOptions = useMemo(
    () => Array.from({ length: resolvedTotalCycles }, (_, i) => i + 1),
    [resolvedTotalCycles]
  );

  if (!isOpen) return null;

  const sectionRemarks = scopedData?.sectionRemarks || [];
  const facultyRemarks = scopedData?.facultyRemarks || [];
  const institutionalRemarks = scopedData?.remarks || [];
  const frictionMatrix = scopedData?.frictionMatrix || [];
  const topDepartmentChips = scopedData?.topDepartmentChips || [];

  const sectionSignalsCount = sectionRemarks.reduce((sum, g) => sum + (g.total_signals || 0), 0);
  const totalRecords =
    sectionSignalsCount +
    facultyRemarks.length +
    (scopeType === "faculty" ? 0 : institutionalRemarks.length);

  const selectedFacultyObj = facultyRoster.find((f) => f.faculty_id === targetFaculty);
  const selectedSessionObj = sessions.find((s) => s.session_id === targetSession);

  const handleGenerateInlineAi = async () => {
    if (!isSelectionComplete || totalRecords === 0) return;
    setGeneratingAi(true);
    try {
      const res = await apiClient.post(
        "/department/remarks/analyze",
        {
          dept_id,
          session_id: effectiveSessionParam,
          cycle: targetCycle,
          faculty_id: effectiveFacultyParam,
          mode: scopeType === "faculty" ? "faculty" : "department"
        },
        { withCredentials: true }
      );
      setModalAiSummary(res.data.ai_summary);
      toast.success("AI synthesis attached to report!");
    } catch (err) {
      toast.error(err.response?.data?.error || "Could not generate AI summary.");
    } finally {
      setGeneratingAi(false);
    }
  };

  const handleDownloadPdf = async () => {
    if (!isSelectionComplete || totalRecords === 0 || downloadingPdf) return;
    setDownloadingPdf(true);
    try {
      await generateScopedRemarkReportPdf({
        scopeType,
        deptName,
        dept_id,
        sessionMeta: selectedSessionObj || null,
        facultyName: selectedFacultyObj?.faculty_name || targetFaculty,
        facultyId: effectiveFacultyParam,
        selectedSession: effectiveSessionParam,
        selectedCycle: targetCycle,
        topDepartmentChips,
        frictionMatrix,
        sectionRemarks,
        facultyRemarks,
        institutionalRemarks,
        aiSummary: includeAi ? modalAiSummary : null
      });
      toast.success("Scoped Remark Report PDF downloaded.");
    } catch (err) {
      toast.error("Failed to generate Remark Report PDF.");
    } finally {
      setDownloadingPdf(false);
    }
  };

  const handleDownloadExcel = () => {
    if (!isSelectionComplete || totalRecords === 0) return;
    exportScopedQualitativeExcel({
      scopeType,
      deptName,
      dept_id,
      facultyName: selectedFacultyObj?.faculty_name || targetFaculty,
      facultyId: effectiveFacultyParam,
      selectedSession: effectiveSessionParam,
      selectedCycle: targetCycle,
      frictionMatrix,
      sectionRemarks,
      facultyRemarks,
      institutionalRemarks
    });
    toast.success("Scoped Qualitative Excel workbook downloaded.");
  };

  const scopeCards = [
    {
      id: "department",
      title: "Department-Based",
      desc: "Entire department across all sessions & faculty",
      icon: Building2
    },
    {
      id: "session",
      title: "Session-Based",
      desc: "Specific class session (Sem & Section)",
      icon: Calendar
    },
    {
      id: "faculty",
      title: "Particular Faculty",
      desc: "1-on-1 confidential mentoring dossier",
      icon: UserCheck
    }
  ];

  return (
    <div className="glass-modal-overlay" style={{ zIndex: 1200 }}>
      <div
        className="card glass-modal"
        style={{
          width: "100%",
          maxWidth: "680px",
          maxHeight: "90vh",
          overflowY: "auto",
          borderRadius: "20px",
          padding: "28px",
          background: "#fff",
          display: "flex",
          flexDirection: "column",
          gap: "20px"
        }}
      >
        {/* Header */}
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", borderBottom: "1px solid #E2E8F0", paddingBottom: "16px" }}>
          <div>
            <h3 style={{ margin: 0, fontSize: "20px", fontWeight: "800", color: "var(--navy)" }}>
              Generate Qualitative Remark Report
            </h3>
            <p style={{ margin: "4px 0 0 0", fontSize: "13px", color: "var(--text-secondary)" }}>
              Choose report scope independently of quantitative NBA/Principal session reports.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            style={{
              background: "#F1F5F9",
              border: "none",
              borderRadius: "8px",
              padding: "8px",
              cursor: "pointer",
              color: "#475569"
            }}
            aria-label="Close report modal"
          >
            <X size={18} />
          </button>
        </div>

        {/* Step 1: 3 Scope Cards */}
        <div>
          <label style={{ display: "block", fontSize: "12px", fontWeight: "700", color: "#475569", textTransform: "uppercase", letterSpacing: "0.4px", marginBottom: "10px" }}>
            1. Select Report Scope
          </label>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(175px, 1fr))", gap: "12px" }}>
            {scopeCards.map((card) => {
              const Icon = card.icon;
              const active = scopeType === card.id;
              return (
                <button
                  key={card.id}
                  type="button"
                  onClick={() => setScopeType(card.id)}
                  style={{
                    textAlign: "left",
                    padding: "14px",
                    borderRadius: "12px",
                    cursor: "pointer",
                    border: active ? "2px solid var(--navy)" : "1px solid #E2E8F0",
                    background: active ? "#EFF6FF" : "#F8FAFC",
                    display: "flex",
                    flexDirection: "column",
                    gap: "6px",
                    transition: "all 0.15s"
                  }}
                >
                  <Icon size={20} color={active ? "var(--navy)" : "#64748B"} />
                  <div style={{ fontSize: "14px", fontWeight: "800", color: active ? "var(--navy)" : "#1E293B" }}>
                    {card.title}
                  </div>
                  <div style={{ fontSize: "11.5px", color: "#64748B", lineHeight: "1.4" }}>
                    {card.desc}
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {/* Step 2: Scope Parameters */}
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: "14px" }}>
          {scopeType === "session" && (
            <div>
              <label style={{ display: "block", fontSize: "12.5px", fontWeight: "700", color: "#334155", marginBottom: "6px" }}>
                Target Class Session *
              </label>
              <select
                className="form-input"
                value={targetSession}
                onChange={(e) => setTargetSession(e.target.value)}
                style={{ width: "100%", padding: "10px", background: "#fff" }}
              >
                <option value="all">-- Choose a Session --</option>
                {sessions.map((s) => (
                  <option key={s.session_id} value={s.session_id}>
                    {s.session_id} — Sem {s.sem} Sec {s.section}
                  </option>
                ))}
              </select>
            </div>
          )}

          {scopeType === "faculty" && (
            <>
              <div>
                <label style={{ display: "block", fontSize: "12.5px", fontWeight: "700", color: "#334155", marginBottom: "6px" }}>
                  Target Faculty Member *
                </label>
                <select
                  className="form-input"
                  value={targetFaculty}
                  onChange={(e) => setTargetFaculty(e.target.value)}
                  style={{ width: "100%", padding: "10px", background: "#fff" }}
                >
                  <option value="all">-- Choose a Faculty --</option>
                  {facultyRoster.map((f) => (
                    <option key={f.faculty_id} value={f.faculty_id}>
                      {f.faculty_name} ({f.faculty_id})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label style={{ display: "block", fontSize: "12.5px", fontWeight: "700", color: "#334155", marginBottom: "6px" }}>
                  Session Filter (Optional)
                </label>
                <select
                  className="form-input"
                  value={targetSession}
                  onChange={(e) => setTargetSession(e.target.value)}
                  style={{ width: "100%", padding: "10px", background: "#fff" }}
                >
                  <option value="all">All Assigned Sessions</option>
                  {sessions.map((s) => (
                    <option key={s.session_id} value={s.session_id}>
                      {s.session_id} — Sem {s.sem} Sec {s.section}
                    </option>
                  ))}
                </select>
              </div>
            </>
          )}

          <div>
            <label style={{ display: "block", fontSize: "12.5px", fontWeight: "700", color: "#334155", marginBottom: "6px" }}>
              Evaluation Cycle
            </label>
            <select
              className="form-input"
              value={targetCycle}
              onChange={(e) => setTargetCycle(e.target.value)}
              style={{ width: "100%", padding: "10px", background: "#fff" }}
            >
              <option value="all">All Cycles (Consolidated)</option>
              {cycleOptions.map((c) => (
                <option key={c} value={String(c)}>
                  Cycle {c}: {getCycleName(c, resolvedTotalCycles)}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Step 3: Live Data Preview & AI Attachment */}
        <div
          style={{
            padding: "16px",
            borderRadius: "12px",
            background: "#F8FAFC",
            border: "1px solid #E2E8F0",
            display: "flex",
            flexDirection: "column",
            gap: "12px"
          }}
        >
          {!isSelectionComplete ? (
            <div style={{ display: "flex", alignItems: "center", gap: "8px", fontSize: "13px", color: "#B45309", fontWeight: "600" }}>
              <AlertCircle size={16} /> Please select a {scopeType === "session" ? "session" : "faculty member"} above to preview records.
            </div>
          ) : loadingData ? (
            <div style={{ display: "flex", alignItems: "center", gap: "8px", fontSize: "13px", color: "#475569", fontWeight: "600" }}>
              <Loader2 size={16} className="spin" /> Loading scoped qualitative signals...
            </div>
          ) : (
            <>
              <div style={{ display: "flex", flexWrap: "wrap", gap: "10px", alignItems: "center", justifyContent: "space-between" }}>
                <span style={{ fontSize: "12.5px", fontWeight: "700", color: "var(--navy)" }}>
                  Scoped Records Ready:
                </span>
                <div style={{ display: "flex", flexWrap: "wrap", gap: "8px", fontSize: "12px", fontWeight: "700" }}>
                  <span style={{ padding: "3px 10px", borderRadius: "999px", background: "#FEF3C7", color: "#92400E" }}>
                    {sectionSignalsCount} Section Signals
                  </span>
                  <span style={{ padding: "3px 10px", borderRadius: "999px", background: "#DBEAFE", color: "#1E40AF" }}>
                    {facultyRemarks.length} Faculty Remarks
                  </span>
                  {scopeType !== "faculty" && (
                    <span style={{ padding: "3px 10px", borderRadius: "999px", background: "#E2E8F0", color: "#334155" }}>
                      {institutionalRemarks.length} Institutional
                    </span>
                  )}
                </div>
              </div>

              {totalRecords > 0 && (
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "10px", borderTop: "1px solid #E2E8F0", paddingTop: "10px" }}>
                  <label style={{ display: "flex", alignItems: "center", gap: "8px", fontSize: "13px", fontWeight: "600", color: "#334155", cursor: "pointer" }}>
                    <input
                      type="checkbox"
                      checked={includeAi}
                      onChange={(e) => setIncludeAi(e.target.checked)}
                    />
                    <span>Include AI Qualitative Summary in PDF</span>
                    {modalAiSummary && (
                      <span style={{ fontSize: "11px", color: "#047857", background: "#ECFDF5", padding: "2px 7px", borderRadius: "6px" }}>
                        Ready
                      </span>
                    )}
                  </label>

                  {includeAi && !modalAiSummary && (
                    <button
                      type="button"
                      onClick={handleGenerateInlineAi}
                      disabled={generatingAi}
                      style={{
                        display: "inline-flex",
                        alignItems: "center",
                        gap: "6px",
                        padding: "6px 12px",
                        borderRadius: "8px",
                        border: "none",
                        background: "var(--gold)",
                        color: "var(--navy)",
                        fontWeight: "700",
                        fontSize: "12px",
                        cursor: "pointer"
                      }}
                    >
                      {generatingAi ? <RefreshCw size={13} className="spin" /> : <Sparkles size={13} />}
                      {generatingAi ? "Synthesizing..." : "Generate & Attach AI Brief"}
                    </button>
                  )}
                </div>
              )}
            </>
          )}
        </div>

        {/* Footer Actions */}
        <div style={{ display: "flex", justifyContent: "flex-end", gap: "12px", flexWrap: "wrap", borderTop: "1px solid #E2E8F0", paddingTop: "16px" }}>
          <button
            type="button"
            className="btn hoverable"
            onClick={onClose}
            style={{ padding: "10px 18px", borderRadius: "10px", background: "#F1F5F9", color: "#475569", border: "none", fontWeight: "600", cursor: "pointer" }}
          >
            Cancel
          </button>
          <button
            type="button"
            className="btn hoverable"
            onClick={handleDownloadExcel}
            disabled={!isSelectionComplete || loadingData || totalRecords === 0}
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: "8px",
              padding: "10px 18px",
              borderRadius: "10px",
              background: "#ECFDF5",
              color: "#047857",
              border: "1px solid #A7F3D0",
              fontWeight: "700",
              cursor: !isSelectionComplete || loadingData || totalRecords === 0 ? "not-allowed" : "pointer",
              opacity: !isSelectionComplete || loadingData || totalRecords === 0 ? 0.55 : 1
            }}
          >
            <FileSpreadsheet size={16} /> Download Excel
          </button>
          <button
            type="button"
            className="btn hoverable"
            onClick={handleDownloadPdf}
            disabled={!isSelectionComplete || loadingData || totalRecords === 0 || downloadingPdf}
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: "8px",
              padding: "10px 18px",
              borderRadius: "10px",
              background: "#0F172A",
              color: "#fff",
              border: "none",
              fontWeight: "700",
              cursor: !isSelectionComplete || loadingData || totalRecords === 0 || downloadingPdf ? "not-allowed" : "pointer",
              opacity: !isSelectionComplete || loadingData || totalRecords === 0 || downloadingPdf ? 0.55 : 1
            }}
          >
            {downloadingPdf ? <Loader2 size={16} className="spin" /> : <FileText size={16} />}
            {downloadingPdf ? "Generating..." : "Download PDF"}
          </button>
        </div>
      </div>
    </div>
  );
}
