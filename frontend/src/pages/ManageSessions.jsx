import { useState, useEffect, useRef } from "react";
import apiClient, { API_BASE_URL } from "../services/apiClient";
import { useParams } from "react-router-dom";
import { toast } from "react-hot-toast";
import { Plus, Activity, Trash2, Mail, Download, X, Archive, RotateCcw, ShieldAlert, FastForward, Layers, FileText, FileSpreadsheet, Search } from "lucide-react";
import { io } from "socket.io-client";
import PageTransition from "../components/PageTransition";
import { useSessions } from "../hooks/useSessions";
import { invalidateCache } from "../services/queryCache";
import useCopilotStore from "../store/useCopilotStore";
import ConfirmModal from "../components/ui/ConfirmModal";
import EmptyState from "../components/ui/EmptyState";
import SessionExportModal from "../components/SessionExportModal";
import { generateStudentTrackingPdf } from "../utils/reportPdfEngine";
import { exportStudentTrackingExcel } from "../utils/reportExcelEngine";
import { getCycleName } from "../utils/cycleLabels";

export default function ManageSessions() {
  const { dept_id } = useParams();

  // Consume sessions hook
  const { sessions, setSessions, loadSessions } = useSessions(dept_id);
  const sessionsRef = useRef(sessions);
  sessionsRef.current = sessions;

  // Tabs: "active" | "archived"
  const [activeTab, setActiveTab] = useState("active");
  const [archivedSessions, setArchivedSessions] = useState([]);
  const [loadingArchived, setLoadingArchived] = useState(false);

  // Local state for session management
  const [sessionId, setSessionId] = useState("");
  const [sem, setSem] = useState("");
  const [section, setSection] = useState("");
  const [sessionTotalCycles, setSessionTotalCycles] = useState(4);
  const [formErrors, setFormErrors] = useState({});
  const [sessionToDelete, setSessionToDelete] = useState(null); // Used for moving to archive
  const [isDeleting, setIsDeleting] = useState(false);
  const [sessionToPurge, setSessionToPurge] = useState(null); // Used for permanent purge
  const [purgeConfirmText, setPurgeConfirmText] = useState("");
  const [isPurging, setIsPurging] = useState(false);
  const togglingIdsRef = useRef(new Set());
  const [restoringSessionId, setRestoringSessionId] = useState(null);
  const [trackSessionId, setTrackSessionId] = useState(null);
  const [trackData, setTrackData] = useState([]);
  const [trackSessionMeta, setTrackSessionMeta] = useState(null);
  const [trackCurrentCycle, setTrackCurrentCycle] = useState(1);
  const [trackViewingCycle, setTrackViewingCycle] = useState(1);
  const [trackTotalCycles, setTrackTotalCycles] = useState(4);
  const [trackStatusFilter, setTrackStatusFilter] = useState("all"); // 'all' | 'not_submitted' | 'pending' | 'missing' | 'done'
  const [trackSearchQuery, setTrackSearchQuery] = useState("");
  const [isExportingTrack, setIsExportingTrack] = useState(null); // 'pdf' | 'excel' | null
  const [isTrackingLoading, setIsTrackingLoading] = useState(false);
  const trackSessionRef = useRef({ id: null, cycle: 1 });
  const [notifying, setNotifying] = useState(null);
  const [exportSessionId, setExportSessionId] = useState(null);
  const [sessionToAdvance, setSessionToAdvance] = useState(null);
  const [isAdvancing, setIsAdvancing] = useState(false);
  const [advanceConfirmText, setAdvanceConfirmText] = useState("");

  // Cycle Rollback State
  const [sessionToRevert, setSessionToRevert] = useState(null);
  const [revertPreview, setRevertPreview] = useState(null);
  const [isLoadingRevertPreview, setIsLoadingRevertPreview] = useState(false);
  const [isReverting, setIsReverting] = useState(false);
  const [revertReason, setRevertReason] = useState("");

  // Copilot Integration
  const { uiIntent, setUiIntent } = useCopilotStore();
  
  useEffect(() => {
    if (uiIntent && uiIntent.action === "create_session") {
      setSem(uiIntent.sem);
      setSection(uiIntent.section);
      if (!sessionId) {
        generateSessionId();
      }
      setUiIntent(null); // Clear intent after consuming
    }
  }, [uiIntent, sessionId, setUiIntent]);

  // Load archived sessions on demand
  const loadArchivedSessions = async () => {
    try {
      setLoadingArchived(true);
      const res = await apiClient.get('/sessions/archived', { withCredentials: true });
      setArchivedSessions(res.data || []);
    } catch (err) {
      toast.error("Failed to load archived sessions");
    } finally {
      setLoadingArchived(false);
    }
  };

  useEffect(() => {
    if (activeTab === "archived") {
      loadArchivedSessions();
    }
  }, [activeTab]);

  // Real-Time WebSocket Listener for Student Feedback Submissions & Status Changes
  useEffect(() => {
    if (!dept_id) return;
    const socket = io(API_BASE_URL, { withCredentials: true });
    socket.emit("register_dashboard", { dept_id });

    socket.on("NEW_FEEDBACK_RECEIVED", (data) => {
      if (!data?.dept_id || data.dept_id.toUpperCase() === String(dept_id).toUpperCase()) {
        loadSessions({ silent: true, force: true });
      }
      if (trackSessionRef.current?.id && (!data?.session_id || data.session_id === trackSessionRef.current.id)) {
        handleTrackSession(trackSessionRef.current.id, trackSessionRef.current.cycle);
      }
    });

    socket.on("STUDENT_PARTICIPATION_UPDATED", (data) => {
      if (trackSessionRef.current?.id && (!data?.session_id || data.session_id === trackSessionRef.current.id)) {
        handleTrackSession(trackSessionRef.current.id, trackSessionRef.current.cycle);
      }
    });

    socket.on("SESSION_STATUS_CHANGED", (data) => {
      if (!data?.dept_id || data.dept_id.toUpperCase() === String(dept_id).toUpperCase()) {
        if (data?.session_id && data?.status && data.status !== "archived") {
          const existsInList = sessionsRef.current.some((item) => item.session_id === data.session_id);
          if (existsInList) {
            setSessions((prev) =>
              prev.map((item) =>
                item.session_id === data.session_id ? { ...item, status: data.status } : item
              )
            );
          } else {
            loadSessions({ silent: true, force: true });
          }
        } else {
          loadSessions({ silent: true, force: true });
        }
        if (activeTab === "archived") loadArchivedSessions();
      }
    });

    socket.on("SESSION_CYCLE_ADVANCED", (data) => {
      if (!data?.dept_id || data.dept_id.toUpperCase() === String(dept_id).toUpperCase()) {
        if (data?.session_id && data?.new_cycle) {
          setSessions((prev) =>
            prev.map((item) =>
              item.session_id === data.session_id
                ? { ...item, current_cycle: data.new_cycle }
                : item
            )
          );
        }
        invalidateCache(`sessions:${String(dept_id).toUpperCase()}`);
        loadSessions({ silent: true, force: true });
      }
    });

    socket.on("SESSION_CYCLE_REVERTED", (data) => {
      if (!data?.dept_id || data.dept_id.toUpperCase() === String(dept_id).toUpperCase()) {
        if (data?.session_id && data?.to_cycle) {
          setSessions((prev) =>
            prev.map((item) =>
              item.session_id === data.session_id
                ? { ...item, current_cycle: data.to_cycle }
                : item
            )
          );
        }
        invalidateCache(`sessions:${String(dept_id).toUpperCase()}`);
        loadSessions({ silent: true, force: true });
      }
    });

    return () => {
      socket.disconnect();
    };
  }, [dept_id, loadSessions, setSessions, activeTab]);

  // Handlers
  const generateSessionId = () => {
    const id = "S" + Math.random().toString(36).substring(2, 8).toUpperCase();
    setSessionId(id);
    setFormErrors(prev => ({ ...prev, sessionId: "" }));
  };

  const validateForm = () => {
    const errors = {};
    if (!sessionId.trim()) errors.sessionId = "Session ID is required";
    if (!sem) {
      errors.sem = "Semester is required";
    } else if (parseInt(sem, 10) < 1 || parseInt(sem, 10) > 8) {
      errors.sem = "Sem must be 1-8";
    }
    if (!section.trim()) errors.section = "Section is required";
    setFormErrors(errors);
    return Object.keys(errors).length === 0;
  };

  const createSession = async () => {
    if (!validateForm()) {
      return toast.error("Please fill in all required fields highlighted in red");
    }
    try {
      await apiClient.post("/create-session", { 
        session_id: sessionId.trim(), 
        dept_id, 
        sem: parseInt(sem, 10), 
        section: section.trim().toUpperCase(),
        total_cycles: sessionTotalCycles
      }, { withCredentials: true });
      toast.success(`Session Created (${sessionTotalCycles} Cycles)`);
      setSessionId(""); setSem(""); setSection(""); setSessionTotalCycles(4);
      setFormErrors({});
      invalidateCache(`sessions:${String(dept_id).toUpperCase()}`);
      loadSessions({ force: true });
    } catch (err) { 
      toast.error(err.response?.data?.error || "Error creating session"); 
    }
  };

  // Toggle active <-> inactive with instant optimistic UI update
  const handleToggleStatus = async (s) => {
    if (togglingIdsRef.current.has(s.session_id)) return;
    togglingIdsRef.current.add(s.session_id);

    const previousStatus = s.status;
    const optimisticStatus = previousStatus === "active" ? "inactive" : "active";

    setSessions((prev) =>
      prev.map((item) =>
        item.session_id === s.session_id ? { ...item, status: optimisticStatus } : item
      )
    );

    try {
      const res = await apiClient.patch(`/sessions/${s.session_id}/toggle-status`, {}, { withCredentials: true });
      const confirmedStatus = res.data?.status || optimisticStatus;
      if (confirmedStatus !== optimisticStatus) {
        setSessions((prev) =>
          prev.map((item) =>
            item.session_id === s.session_id ? { ...item, status: confirmedStatus } : item
          )
        );
      }
      toast.success(`Session ${s.session_id} is now ${confirmedStatus.toUpperCase()}`);
    } catch (err) {
      setSessions((prev) =>
        prev.map((item) =>
          item.session_id === s.session_id ? { ...item, status: previousStatus } : item
        )
      );
      toast.error(err.response?.data?.error || "Failed to toggle status");
    } finally {
      togglingIdsRef.current.delete(s.session_id);
    }
  };

  // Move to Archive (Soft-delete: 100% data preserved)
  const confirmArchiveSession = async () => {
    if (!sessionToDelete) return;
    try {
      setIsDeleting(true);
      await apiClient.patch(`/sessions/${sessionToDelete}/archive`, {}, { withCredentials: true });
      toast.success("Session archived. All ratings and scorecards are preserved.");
      setSessionToDelete(null);
      invalidateCache(`sessions:${String(dept_id).toUpperCase()}`);
      loadSessions({ force: true });
      if (activeTab === "archived") loadArchivedSessions();
    } catch (err) { 
      toast.error(err.response?.data?.message || "Error archiving session"); 
    } finally {
      setIsDeleting(false);
    }
  };

  // Restore session from archive back to inactive
  const handleRestoreSession = async (session_id) => {
    try {
      setRestoringSessionId(session_id);
      await apiClient.patch(`/sessions/${session_id}/restore`, {}, { withCredentials: true });
      toast.success("Session restored to Inactive status.");
      loadArchivedSessions();
      invalidateCache(`sessions:${String(dept_id).toUpperCase()}`);
      loadSessions({ force: true });
    } catch (err) {
      toast.error(err.response?.data?.error || "Error restoring session");
    } finally {
      setRestoringSessionId(null);
    }
  };

  // Permanently purge archived session (Two-stage deletion with text verification)
  const confirmPurgeSession = async () => {
    if (!sessionToPurge) return;
    if (purgeConfirmText.trim().toUpperCase() !== sessionToPurge.toUpperCase()) {
      return toast.error(`Please type "${sessionToPurge}" exactly to confirm purge.`);
    }
    try {
      setIsPurging(true);
      await apiClient.delete(`/sessions/${sessionToPurge}/purge`, { withCredentials: true });
      toast.success("Session and all feedback permanently purged from archive.");
      setSessionToPurge(null);
      setPurgeConfirmText("");
      loadArchivedSessions();
    } catch (err) {
      toast.error(err.response?.data?.message || err.response?.data?.error || "Error purging session");
    } finally {
      setIsPurging(false);
    }
  };

  const handleTrackSession = async (session_id, cycle = null) => {
    const isNewSession = trackSessionRef.current.id !== session_id;
    try {
      setIsTrackingLoading(true);
      if (isNewSession) {
        setTrackStatusFilter("all");
        setTrackSearchQuery("");
      }
      const url = cycle ? `/track-session/${session_id}?cycle=${cycle}` : `/track-session/${session_id}`;
      const res = await apiClient.get(url, { withCredentials: true });
      const students = Array.isArray(res.data) ? res.data : (res.data.students || []);
      setTrackData(students);
      setTrackSessionId(session_id);
      setTrackSessionMeta(res.data.session_meta || null);
      const curC = res.data.current_cycle || 1;
      const viewC = res.data.viewing_cycle || cycle || curC;
      const totC = res.data.total_cycles || 4;
      setTrackCurrentCycle(curC);
      setTrackViewingCycle(viewC);
      setTrackTotalCycles(totC);
      trackSessionRef.current = { id: session_id, cycle: viewC };
    } catch(err) {
      toast.error("Error tracking session");
    } finally {
      setIsTrackingLoading(false);
    }
  };

  const closeTrackModal = () => {
    setTrackSessionId(null);
    setTrackSessionMeta(null);
    setTrackStatusFilter("all");
    setTrackSearchQuery("");
    trackSessionRef.current = { id: null, cycle: 1 };
  };

  const handleNotifyStudents = async (session_id) => {
    setNotifying(session_id);
    try {
      const res = await apiClient.post(`/sessions/${session_id}/notify`, {}, { withCredentials: true });
      toast.success(res.data.message || "Emails sent successfully!");
    } catch (err) {
      toast.error(err.response?.data?.error || "Failed to send emails.");
    } finally {
      setNotifying(null);
    }
  };

  const handleOpenAdvanceModal = (s) => {
    setSessionToAdvance(s);
    setAdvanceConfirmText("");
  };

  const handleAdvanceCycle = async () => {
    if (!sessionToAdvance) return;
    const targetSessionId = sessionToAdvance.session_id;
    const fallbackCycle = (sessionToAdvance.current_cycle || 1) + 1;
    try {
      setIsAdvancing(true);
      const res = await apiClient.patch(`/sessions/${targetSessionId}/advance-cycle`, {}, { withCredentials: true });
      const nextCycle = res.data?.current_cycle || fallbackCycle;
      const totalCycles = res.data?.total_cycles || sessionToAdvance.total_cycles;
      setSessions((prev) =>
        prev.map((item) =>
          item.session_id === targetSessionId
            ? { ...item, current_cycle: nextCycle, total_cycles: totalCycles, completed_students: 0, completed_students_current_cycle: 0, turnout_pct: 0 }
            : item
        )
      );
      toast.success(res.data.message || `Session advanced to Cycle ${nextCycle}`);
      setSessionToAdvance(null);
      setAdvanceConfirmText("");
      const cleanDept = String(dept_id || "").toUpperCase();
      invalidateCache(`sessions:${cleanDept}`);
      invalidateCache(`analytics:${cleanDept}`);
      loadSessions({ silent: true, force: true });
    } catch (err) {
      toast.error(err.response?.data?.error || "Failed to advance session cycle");
    } finally {
      setIsAdvancing(false);
    }
  };

  const handleOpenRevertModal = async (s) => {
    setSessionToRevert(s);
    setRevertPreview(null);
    setRevertReason("");
    setIsLoadingRevertPreview(true);
    try {
      const res = await apiClient.get(`/sessions/${s.session_id}/cycle-rollback-preview`, { withCredentials: true });
      setRevertPreview(res.data);
    } catch (err) {
      toast.error(err.response?.data?.error || "Failed to inspect cycle rollback preview");
    } finally {
      setIsLoadingRevertPreview(false);
    }
  };

  const handleRevertCycle = async () => {
    if (!sessionToRevert) return;
    const targetSessionId = sessionToRevert.session_id;
    try {
      setIsReverting(true);
      const res = await apiClient.patch(`/sessions/${targetSessionId}/revert-cycle`, {
        reason: revertReason.trim() || undefined
      }, { withCredentials: true });
      const prevCycle = res.data?.current_cycle || Math.max(1, (sessionToRevert.current_cycle || 1) - 1);
      setSessions((prev) =>
        prev.map((item) =>
          item.session_id === targetSessionId
            ? { ...item, current_cycle: prevCycle }
            : item
        )
      );
      toast.success(res.data.message || `Session rolled back to Cycle ${prevCycle}`);
      setSessionToRevert(null);
      setRevertPreview(null);
      setRevertReason("");
      const cleanDept = String(dept_id || "").toUpperCase();
      invalidateCache(`sessions:${cleanDept}`);
      invalidateCache(`analytics:${cleanDept}`);
      loadSessions({ silent: true, force: true });
    } catch (err) {
      toast.error(err.response?.data?.error || "Failed to revert session cycle");
    } finally {
      setIsReverting(false);
    }
  };

  return (
    <PageTransition>
      <div className="flex-col" style={{ width: "100%", animation: "fadeIn 0.3s" }}>
        
        {/* RESPONSIVE STYLES FOR SESSION MANAGEMENT */}
        <style>
          {`
            .session-form-card {
              padding: 24px;
              margin-bottom: 24px;
            }
            .session-form-grid {
              display: flex;
              flex-wrap: wrap;
              gap: 16px;
              align-items: flex-end;
              width: 100%;
            }
            .session-field-id {
              flex: 1 1 240px;
            }
            .session-field-semsec {
              display: flex;
              gap: 14px;
              flex: 1 1 240px;
            }
            .session-field-semsec > div {
              flex: 1;
            }
            .session-field-cycles {
              flex: 1 1 200px;
            }
            .session-field-submit {
              flex: 1 1 180px;
            }
            .session-submit-btn {
              padding: 10px 24px;
              height: 42px;
              width: 100%;
              background: var(--focus-ring);
              color: var(--primary);
              border: none;
              display: flex;
              align-items: center;
              justify-content: center;
              gap: 6px;
              font-weight: 600;
              font-size: 13.5px;
              white-space: nowrap;
            }
            .session-gen-btn {
              padding: 10px 16px;
              font-size: 13px;
              background: #f1f5f9;
              color: var(--navy);
              font-weight: 600;
              border-radius: var(--radius-btn);
            }

            .session-desktop-view {
              display: block;
            }
            .session-mobile-view {
              display: none;
            }

            .session-card-mobile {
              background: var(--card-bg);
              border: 1px solid var(--border-color);
              border-radius: 14px;
              padding: 16px;
              display: flex;
              flex-direction: column;
              gap: 12px;
              box-shadow: var(--shadow-soft);
              transition: transform 0.2s ease;
            }

            @media (max-width: 768px) {
              .session-form-card {
                padding: 16px 14px !important;
                margin-bottom: 16px !important;
              }
              .session-form-grid {
                display: flex !important;
                flex-direction: column !important;
                gap: 12px !important;
                align-items: stretch !important;
              }
              .session-field-id {
                width: 100% !important;
                flex: none !important;
              }
              .session-field-semsec {
                display: grid !important;
                grid-template-columns: 1fr 1fr !important;
                gap: 10px !important;
                width: 100% !important;
                flex: none !important;
              }
              .session-field-cycles {
                width: 100% !important;
                flex: none !important;
              }
              .session-field-submit {
                width: 100% !important;
                flex: none !important;
                margin-top: 4px;
              }
              .session-submit-btn {
                width: 100% !important;
                height: 42px !important;
              }

              .session-desktop-view {
                display: none !important;
              }
              .session-mobile-view {
                display: flex !important;
                flex-direction: column !important;
                gap: 10px !important;
              }
            }
          `}
        </style>

        {/* HEADER */}
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "16px", marginBottom: "20px", padding: "4px 0" }}>
          <div>
            <h2 className="title-large text-gradient" style={{ margin: 0 }}>Session Management</h2>
            <p style={{ color: "var(--text-secondary)", margin: "4px 0 0 0" }}>Create feedback sessions, toggle live access, and manage the long-term archive repository.</p>
          </div>
        </div>

        {/* TABS SWITCHER: ACTIVE SESSIONS VS ARCHIVED REPOSITORY */}
        <div style={{ display: "flex", gap: "10px", marginBottom: "20px", borderBottom: "1px solid var(--border-color)", paddingBottom: "12px" }}>
          <button 
            className="btn hoverable"
            style={{
              borderRadius: "20px",
              padding: "8px 18px",
              fontSize: "13px",
              fontWeight: "600",
              border: activeTab === 'active' ? "1px solid var(--primary)" : "1px solid var(--border-color)",
              background: activeTab === 'active' ? "var(--primary)" : "var(--card-bg)",
              color: activeTab === 'active' ? "#ffffff" : "var(--text-secondary)",
              transition: "all 0.2s ease",
              cursor: "pointer"
            }}
            onClick={() => setActiveTab('active')}
          >
            Active Sessions ({sessions.length})
          </button>
          <button 
            className="btn hoverable"
            style={{
              borderRadius: "20px",
              padding: "8px 18px",
              fontSize: "13px",
              fontWeight: "600",
              border: activeTab === 'archived' ? "1px solid #D97706" : "1px solid var(--border-color)",
              background: activeTab === 'archived' ? "#D97706" : "var(--card-bg)",
              color: activeTab === 'archived' ? "#ffffff" : "var(--text-secondary)",
              display: "flex",
              alignItems: "center",
              gap: "6px",
              transition: "all 0.2s ease",
              cursor: "pointer"
            }}
            onClick={() => setActiveTab('archived')}
          >
            <Archive size={14} /> Archived Repository ({archivedSessions.length})
          </button>
        </div>

        {/* ========================================================= */}
        {/* TAB 1: ACTIVE SESSIONS VIEW */}
        {/* ========================================================= */}
        {activeTab === "active" && (
          <>
            {/* INLINE CREATE SESSION PANEL */}
            <div className="card session-form-card">
              <div className="session-form-grid">
                
                {/* Session ID */}
                <div className="session-field-id flex-col gap-sm">
                  <label className="field-label" style={{ fontSize: "13px" }}>Session ID</label>
                  <div style={{ display: "flex", gap: "8px" }}>
                    <input 
                      type="text" 
                      className="form-input" 
                      style={{ 
                        padding: "10px", 
                        flex: 1,
                        borderColor: formErrors.sessionId ? "#EF4444" : undefined,
                        boxShadow: formErrors.sessionId ? "0 0 0 1px #EF4444" : undefined
                      }} 
                      placeholder="e.g. S4X92" 
                      value={sessionId} 
                      onChange={(e) => {
                        setSessionId(e.target.value);
                        if (formErrors.sessionId) setFormErrors(prev => ({ ...prev, sessionId: "" }));
                      }} 
                    />
                    <button className="btn session-gen-btn" onClick={generateSessionId}>Gen</button>
                  </div>
                  {formErrors.sessionId && (
                    <span style={{ fontSize: "11.5px", color: "#DC2626", fontWeight: "600" }}>
                      {formErrors.sessionId}
                    </span>
                  )}
                </div>

                {/* Sem & Sec Grouped */}
                <div className="session-field-semsec">
                  <div className="flex-col gap-sm">
                    <label className="field-label" style={{ fontSize: "13px" }}>Semester</label>
                    <input 
                      type="number" 
                      className="form-input" 
                      style={{ 
                        padding: "10px",
                        borderColor: formErrors.sem ? "#EF4444" : undefined,
                        boxShadow: formErrors.sem ? "0 0 0 1px #EF4444" : undefined
                      }} 
                      placeholder="1-8" 
                      value={sem} 
                      onChange={(e) => {
                        setSem(e.target.value);
                        if (formErrors.sem) setFormErrors(prev => ({ ...prev, sem: "" }));
                      }} 
                    />
                    {formErrors.sem && (
                      <span style={{ fontSize: "11.5px", color: "#DC2626", fontWeight: "600" }}>
                        {formErrors.sem}
                      </span>
                    )}
                  </div>
                  <div className="flex-col gap-sm">
                    <label className="field-label" style={{ fontSize: "13px" }}>Section</label>
                    <input 
                      type="text" 
                      className="form-input" 
                      style={{ 
                        padding: "10px",
                        borderColor: formErrors.section ? "#EF4444" : undefined,
                        boxShadow: formErrors.section ? "0 0 0 1px #EF4444" : undefined
                      }} 
                      placeholder="A/B/C" 
                      value={section} 
                      onChange={(e) => {
                        setSection(e.target.value.toUpperCase());
                        if (formErrors.section) setFormErrors(prev => ({ ...prev, section: "" }));
                      }} 
                    />
                    {formErrors.section && (
                      <span style={{ fontSize: "11.5px", color: "#DC2626", fontWeight: "600" }}>
                        {formErrors.section}
                      </span>
                    )}
                  </div>
                </div>

                {/* Evaluation Cycles Selector */}
                <div className="session-field-cycles flex-col gap-sm">
                  <label className="field-label" style={{ fontSize: "13px" }}>Evaluation Cycles</label>
                  <select
                    className="form-input"
                    style={{ padding: "10px", cursor: "pointer" }}
                    value={sessionTotalCycles}
                    onChange={(e) => setSessionTotalCycles(parseInt(e.target.value, 10))}
                  >
                    <option value={4}>4 Cycles (3 IAs + Exit)</option>
                    <option value={3}>3 Cycles (2 IAs + Exit)</option>
                    <option value={2}>2 Cycles (Mid + Exit)</option>
                  </select>
                </div>

                {/* Submit Button */}
                <div className="session-field-submit">
                  <button 
                    className="btn hoverable session-submit-btn" 
                    onClick={createSession}
                  >
                    <Plus size={16} strokeWidth={2.5} /> Create Session
                  </button>
                </div>
                
              </div>
            </div>
            
            {/* SESSIONS LIST */}
            {sessions.length === 0 ? (
              <EmptyState 
                icon={Activity}
                title="No Active Sessions Found"
                description="Create a new feedback session above to begin receiving and tracking student feedback."
                actionLabel="Generate Session ID"
                onAction={generateSessionId}
              />
            ) : (
              <>
                {/* 1. DESKTOP TABLE VIEW (Visible on >= 769px) */}
                <div className="session-desktop-view">
                  <div className="card" style={{ padding: "0", overflow: "hidden" }}>
                    <div className="table-responsive-wrapper">
                      <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "13px", textAlign: "left" }}>
                        <thead style={{ borderBottom: "2px solid var(--border-color)", backgroundColor: "var(--bg-light)" }}>
                          <tr>
                            <th style={{ padding: "12px 8px", paddingLeft: "16px", color: "var(--text-secondary)", fontWeight: "600", fontSize: "12px", textTransform: "uppercase", letterSpacing: "0.5px", whiteSpace: "nowrap" }}>Session ID</th>
                            <th style={{ padding: "12px 8px", color: "var(--text-secondary)", fontWeight: "600", fontSize: "12px", textTransform: "uppercase", letterSpacing: "0.5px", whiteSpace: "nowrap" }}>Sem/Sec</th>
                            <th style={{ padding: "12px 8px", color: "var(--text-secondary)", fontWeight: "600", fontSize: "12px", textTransform: "uppercase", letterSpacing: "0.5px", whiteSpace: "nowrap" }}>Evaluation Cycle</th>
                            <th style={{ padding: "12px 8px", color: "var(--text-secondary)", fontWeight: "600", fontSize: "12px", textTransform: "uppercase", letterSpacing: "0.5px", whiteSpace: "nowrap" }}>Live Status</th>
                            <th style={{ padding: "12px 8px", color: "var(--text-secondary)", fontWeight: "600", fontSize: "12px", textTransform: "uppercase", letterSpacing: "0.5px", whiteSpace: "nowrap" }}>Student Turnout</th>
                            <th style={{ padding: "12px 8px", paddingRight: "16px", color: "var(--text-secondary)", fontWeight: "600", fontSize: "12px", textTransform: "uppercase", letterSpacing: "0.5px", textAlign: "right", whiteSpace: "nowrap" }}>Actions</th>
                          </tr>
                        </thead>
                        <tbody>
                          {sessions.map((s) => {
                            const pct = parseFloat(s.turnout_pct || 0);
                            const turnoutColor = pct >= 75 ? "#166534" : pct >= 40 ? "#1E40AF" : "#92400E";
                            const turnoutBg = pct >= 75 ? "#DCFCE7" : pct >= 40 ? "#DBEAFE" : "#FEF3C7";
                            const barColor = pct >= 75 ? "#16A34A" : pct >= 40 ? "#2563EB" : "#D97706";
                            const isActive = s.status === 'active';
                            const currentCycle = parseInt(s.current_cycle, 10) || 1;
                            const totalCycles = parseInt(s.total_cycles, 10) || 4;
                            const hasMaxCycles = currentCycle >= totalCycles;
                            const canAdvance = isActive && !hasMaxCycles;
                            const canRevert = isActive && currentCycle > 1;

                            return (
                              <tr key={s.session_id} style={{ borderBottom: "1px solid var(--border-color)", transition: "background 0.2s" }} className="hoverable">
                                <td style={{ padding: "12px 8px", paddingLeft: "16px", fontWeight: "700", color: "var(--text-primary)", whiteSpace: "nowrap", fontFamily: "monospace", fontSize: "13px" }}>
                                  {s.session_id}
                                </td>
                                <td style={{ padding: "12px 8px", whiteSpace: "nowrap", fontWeight: "500" }}>
                                  Sem {s.sem} | Sec {s.section}
                                </td>
                                <td style={{ padding: "12px 8px", whiteSpace: "nowrap" }}>
                                  <div style={{ display: "flex", flexDirection: "column", gap: "2px" }}>
                                    <span style={{ 
                                      display: "inline-flex",
                                      alignItems: "center",
                                      gap: "4px",
                                      fontSize: "11px",
                                      fontWeight: "700",
                                      color: "#1D4ED8",
                                      background: "#EFF6FF",
                                      padding: "2px 8px",
                                      borderRadius: "10px",
                                      border: "1px solid #BFDBFE",
                                      width: "fit-content"
                                    }}>
                                      <Layers size={11} /> Cycle {s.current_cycle || 1} / {totalCycles}
                                    </span>
                                    <span style={{ fontSize: "10.5px", color: "var(--text-secondary)", fontWeight: "500", paddingLeft: "2px" }}>
                                      {getCycleName(s.current_cycle || 1, totalCycles)}
                                    </span>
                                  </div>
                                </td>
                                <td style={{ padding: "12px 8px", whiteSpace: "nowrap" }}>
                                  {/* Modern iOS-style Compact Toggle Switch */}
                                  <div style={{ display: "inline-flex", alignItems: "center", gap: "8px" }}>
                                    <button
                                      role="switch"
                                      aria-checked={isActive}
                                      onClick={() => handleToggleStatus(s)}
                                      style={{
                                        position: "relative",
                                        width: "36px",
                                        height: "20px",
                                        borderRadius: "999px",
                                        background: isActive ? "#16A34A" : "#CBD5E1",
                                        border: "none",
                                        cursor: "pointer",
                                        padding: "0",
                                        transition: "background 0.25s ease",
                                        outline: "none",
                                        display: "inline-block",
                                        flexShrink: 0
                                      }}
                                      title={isActive ? "Click to disable student feedback submissions (Set Inactive)" : "Click to open student feedback submissions (Set Active)"}
                                    >
                                      <span
                                        style={{
                                          position: "absolute",
                                          top: "2.5px",
                                          left: "2.5px",
                                          width: "15px",
                                          height: "15px",
                                          borderRadius: "50%",
                                          background: "#ffffff",
                                          boxShadow: "0 1px 3px rgba(0, 0, 0, 0.25)",
                                          transform: isActive ? "translateX(16px)" : "translateX(0px)",
                                          transition: "transform 0.25s cubic-bezier(0.4, 0, 0.2, 1)"
                                        }}
                                      />
                                    </button>
                                    <span style={{
                                      fontSize: "12px",
                                      fontWeight: "700",
                                      letterSpacing: "0.2px",
                                      color: isActive ? "#16A34A" : "#64748B",
                                      minWidth: "46px"
                                    }}>
                                      {isActive ? "Active" : "Inactive"}
                                    </span>
                                  </div>
                                </td>
                                <td style={{ padding: "12px 8px", minWidth: "115px", maxWidth: "135px" }}>
                                  <div style={{ display: "flex", flexDirection: "column", gap: "4px" }}>
                                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: "11.5px", fontWeight: "600" }}>
                                      <span style={{ color: "var(--text-primary)" }}>{s.completed_students || 0}/{s.total_students || 0}</span>
                                      <span style={{
                                        color: turnoutColor,
                                        background: turnoutBg,
                                        padding: "1px 6px",
                                        borderRadius: "6px",
                                        fontSize: "10.5px",
                                        fontWeight: "700"
                                      }}>
                                        {pct}%
                                      </span>
                                    </div>
                                    <div style={{ height: "5px", width: "100%", background: "#E2E8F0", borderRadius: "99px", overflow: "hidden" }}>
                                      <div style={{
                                        height: "100%",
                                        width: `${Math.min(pct, 100)}%`,
                                        background: barColor,
                                        borderRadius: "99px",
                                        transition: "width 0.4s ease"
                                      }} />
                                    </div>
                                  </div>
                                </td>
                                <td style={{ padding: "12px 8px", paddingRight: "16px", textAlign: "right", whiteSpace: "nowrap" }}>
                                  {/* All action buttons strictly aligned side by side */}
                                  <div style={{ display: "inline-flex", alignItems: "center", gap: "5px", justifyContent: "flex-end", flexWrap: "nowrap", whiteSpace: "nowrap" }}>
                                    {/* Next Cycle button: active blue when active, disabled color when inactive or completed */}
                                    <button
                                      className={canAdvance ? "btn hoverable" : "btn"}
                                      disabled={!canAdvance}
                                      onClick={() => canAdvance && handleOpenAdvanceModal(s)}
                                      style={{
                                        height: "31px",
                                        padding: "0 9px",
                                        fontSize: "12px",
                                        borderRadius: "6px",
                                        border: canAdvance ? "1px solid #93C5FD" : "1px solid #E2E8F0",
                                        background: canAdvance ? "#EFF6FF" : "#F8FAFC",
                                        color: canAdvance ? "#1D4ED8" : "#94A3B8",
                                        display: "inline-flex",
                                        alignItems: "center",
                                        gap: "4px",
                                        fontWeight: "600",
                                        cursor: canAdvance ? "pointer" : "not-allowed",
                                        opacity: canAdvance ? 1 : 0.65,
                                        transition: "all 0.2s ease",
                                        whiteSpace: "nowrap",
                                        flexShrink: 0
                                      }}
                                      title={
                                        !isActive 
                                          ? "Session is inactive. Activate session to advance evaluation cycle." 
                                          : hasMaxCycles 
                                            ? `Maximum cycles (${totalCycles}) reached` 
                                            : `Advance to Cycle ${currentCycle + 1} (${getCycleName(currentCycle + 1, totalCycles)})`
                                      }
                                    >
                                      <FastForward size={13} color={canAdvance ? "#1D4ED8" : "#94A3B8"} /> Next Cycle
                                    </button>
                                    {/* Revert Cycle button: active orange when active & currentCycle > 1 */}
                                    {currentCycle > 1 && (
                                      <button
                                        className={canRevert ? "btn hoverable" : "btn"}
                                        disabled={!canRevert}
                                        onClick={() => canRevert && handleOpenRevertModal(s)}
                                        style={{
                                          height: "31px",
                                          padding: "0 9px",
                                          fontSize: "12px",
                                          borderRadius: "6px",
                                          border: canRevert ? "1px solid #FED7AA" : "1px solid #E2E8F0",
                                          background: canRevert ? "#FFF7ED" : "#F8FAFC",
                                          color: canRevert ? "#C2410C" : "#94A3B8",
                                          display: "inline-flex",
                                          alignItems: "center",
                                          gap: "4px",
                                          fontWeight: "600",
                                          cursor: canRevert ? "pointer" : "not-allowed",
                                          opacity: canRevert ? 1 : 0.65,
                                          transition: "all 0.2s ease",
                                          whiteSpace: "nowrap",
                                          flexShrink: 0
                                        }}
                                        title={
                                          !isActive
                                            ? "Session is inactive. Activate session to revert evaluation cycle."
                                            : `Revert back to Cycle ${currentCycle - 1} (${getCycleName(currentCycle - 1, totalCycles)})`
                                        }
                                      >
                                        <RotateCcw size={12} color={canRevert ? "#C2410C" : "#94A3B8"} /> Revert
                                      </button>
                                    )}
                                    <button
                                      className="btn hoverable"
                                      style={{
                                        height: "31px",
                                        padding: "0 9px",
                                        fontSize: "12px",
                                        borderRadius: "6px",
                                        border: "1px solid var(--border-color)",
                                        background: "#ffffff",
                                        color: "#2563EB",
                                        display: "inline-flex",
                                        alignItems: "center",
                                        gap: "4px",
                                        fontWeight: "600",
                                        whiteSpace: "nowrap",
                                        flexShrink: 0
                                      }}
                                      onClick={() => setExportSessionId(s.session_id)}
                                      title="Export Session Feedback Report"
                                    >
                                      <Download size={13} /> Report
                                    </button>
                                    <button 
                                      className="btn hoverable" 
                                      style={{ 
                                        height: "31px", 
                                        padding: "0 9px", 
                                        fontSize: "12px", 
                                        borderRadius: "6px", 
                                        border: "1px solid var(--border-color)", 
                                        background: "#ffffff", 
                                        color: "var(--primary)", 
                                        display: "inline-flex", 
                                        alignItems: "center", 
                                        gap: "4px",
                                        fontWeight: "600",
                                        whiteSpace: "nowrap",
                                        flexShrink: 0
                                      }} 
                                      onClick={() => handleNotifyStudents(s.session_id)} 
                                      disabled={notifying === s.session_id}
                                      title="Notify students via Email"
                                    >
                                      <Mail size={13} /> {notifying === s.session_id ? 'Sending...' : 'Email'}
                                    </button>
                                    <button 
                                      className="btn btn-track hoverable" 
                                      style={{ 
                                        height: "31px", 
                                        padding: "0 9px", 
                                        fontSize: "12px", 
                                        borderRadius: "6px",
                                        display: "inline-flex",
                                        alignItems: "center",
                                        gap: "4px",
                                        fontWeight: "600",
                                        whiteSpace: "nowrap",
                                        flexShrink: 0
                                      }} 
                                      onClick={() => handleTrackSession(s.session_id)}
                                      title="Track Live Session Participation"
                                    >
                                      <Activity size={13} /> Track
                                    </button>
                                    {/* Safe Soft-Delete: Moves to Archive with Zero Data Loss */}
                                    <button 
                                      className="btn hoverable" 
                                      style={{ 
                                        height: "31px", 
                                        padding: "0 9px", 
                                        fontSize: "12px", 
                                        borderRadius: "6px", 
                                        border: "1px solid #FCD34D", 
                                        background: "#FFFBEB", 
                                        color: "#B45309", 
                                        display: "inline-flex", 
                                        alignItems: "center", 
                                        gap: "4px",
                                        fontWeight: "600",
                                        whiteSpace: "nowrap",
                                        flexShrink: 0
                                      }} 
                                      onClick={() => setSessionToDelete(s.session_id)} 
                                      aria-label="Archive Session"
                                      title="Archive session: Safely moves session to Archive repository with 100% data preservation."
                                    >
                                      <Archive size={13} /> Archive
                                    </button>
                                  </div>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </div>

                {/* 2. MOBILE CARD VIEW (Visible on < 768px - Touch-optimized Native Card Layout) */}
                <div className="session-mobile-view">
                  {sessions.map((s) => {
                    const pct = parseFloat(s.turnout_pct || 0);
                    const turnoutColor = pct >= 75 ? "#166534" : pct >= 40 ? "#1E40AF" : "#92400E";
                    const turnoutBg = pct >= 75 ? "#DCFCE7" : pct >= 40 ? "#DBEAFE" : "#FEF3C7";
                    const barColor = pct >= 75 ? "#16A34A" : pct >= 40 ? "#2563EB" : "#D97706";
                    const isActive = s.status === 'active';
                    const currentCycle = parseInt(s.current_cycle, 10) || 1;
                    const totalCycles = parseInt(s.total_cycles, 10) || 4;
                    const hasMaxCycles = currentCycle >= totalCycles;
                    const canAdvance = isActive && !hasMaxCycles;
                    const canRevert = isActive && currentCycle > 1;

                    return (
                      <div key={s.session_id} className="session-card-mobile hoverable">
                        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                          <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                            <span style={{ fontWeight: "700", fontSize: "15px", color: "var(--text-primary)", letterSpacing: "0.5px", fontFamily: "monospace" }}>
                              {s.session_id}
                            </span>
                            <span style={{ 
                              fontSize: "12px", 
                              color: "var(--text-secondary)", 
                              background: "var(--bg-light)", 
                              padding: "3px 8px", 
                              borderRadius: "6px",
                              fontWeight: "600",
                              border: "1px solid var(--border-color)"
                            }}>
                              Sem {s.sem} • Sec {s.section}
                            </span>
                          </div>
                          {/* Mobile Modern Toggle Switch */}
                          <div style={{ display: "inline-flex", alignItems: "center", gap: "8px" }}>
                            <button
                              role="switch"
                              aria-checked={isActive}
                              onClick={() => handleToggleStatus(s)}
                              style={{ 
                                position: "relative",
                                width: "38px", 
                                height: "20px", 
                                borderRadius: "999px",
                                background: isActive ? '#16A34A' : '#CBD5E1', 
                                border: "none",
                                cursor: "pointer",
                                padding: 0,
                                transition: "background 0.25s ease",
                                outline: "none",
                                display: "inline-block",
                                flexShrink: 0
                              }}
                              title={isActive ? "Set Inactive" : "Set Active"}
                            >
                              <span style={{
                                position: "absolute",
                                top: "2px",
                                left: "2px",
                                width: "16px",
                                height: "16px",
                                borderRadius: "50%",
                                background: "#ffffff",
                                boxShadow: "0 1px 3px rgba(0, 0, 0, 0.2)",
                                transform: isActive ? "translateX(18px)" : "translateX(0px)",
                                transition: "transform 0.25s cubic-bezier(0.4, 0, 0.2, 1)"
                              }} />
                            </button>
                            <span style={{ fontSize: "11px", fontWeight: "700", color: isActive ? "#16A34A" : "#64748B" }}>
                              {isActive ? "Active" : "Inactive"}
                            </span>
                          </div>
                        </div>

                        {/* Mobile Cycle Badge */}
                        <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
                          <span style={{ 
                            display: "inline-flex",
                            alignItems: "center",
                            gap: "4px",
                            fontSize: "11px", 
                            fontWeight: "700", 
                            color: "#1D4ED8", 
                            background: "#EFF6FF", 
                            padding: "2px 8px", 
                            borderRadius: "10px", 
                            border: "1px solid #BFDBFE" 
                          }}>
                            <Layers size={11} /> Cycle {s.current_cycle || 1}/{totalCycles} • {getCycleName(s.current_cycle || 1, totalCycles)}
                          </span>
                        </div>

                        {/* Turnout Progress Bar in Mobile */}
                        <div style={{ marginTop: "4px" }}>
                          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: "12px", fontWeight: "600", marginBottom: "4px" }}>
                            <span style={{ color: "var(--text-secondary)" }}>Turnout: {s.completed_students || 0}/{s.total_students || 0}</span>
                            <span style={{
                              color: turnoutColor,
                              background: turnoutBg,
                              padding: "1px 6px",
                              borderRadius: "6px",
                              fontSize: "11px"
                            }}>
                              {pct}%
                            </span>
                          </div>
                          <div style={{ height: "6px", width: "100%", background: "#E2E8F0", borderRadius: "99px", overflow: "hidden" }}>
                            <div style={{
                              height: "100%",
                              width: `${Math.min(pct, 100)}%`,
                              background: barColor,
                              borderRadius: "99px",
                              transition: "width 0.4s ease"
                            }} />
                          </div>
                        </div>

                        <div style={{ display: "flex", gap: "6px", width: "100%", marginTop: "2px" }}>
                          <button
                            className={canAdvance ? "btn hoverable" : "btn"}
                            disabled={!canAdvance}
                            onClick={() => canAdvance && handleOpenAdvanceModal(s)}
                            style={{
                              flex: 1,
                              height: "34px",
                              fontSize: "12px",
                              borderRadius: "8px",
                              border: canAdvance ? "1px solid #93C5FD" : "1px solid #E2E8F0",
                              background: canAdvance ? "#EFF6FF" : "#F8FAFC",
                              color: canAdvance ? "#1D4ED8" : "#94A3B8",
                              display: "flex",
                              alignItems: "center",
                              justifyContent: "center",
                              gap: "6px",
                              fontWeight: "600",
                              cursor: canAdvance ? "pointer" : "not-allowed",
                              opacity: canAdvance ? 1 : 0.65
                            }}
                            title={
                              !isActive 
                                ? "Activate session to advance evaluation cycle" 
                                : hasMaxCycles 
                                  ? `Maximum cycles (${totalCycles}) reached` 
                                  : `Advance to Cycle ${currentCycle + 1}`
                            }
                          >
                            <FastForward size={14} color={canAdvance ? "#1D4ED8" : "#94A3B8"} /> 
                            {hasMaxCycles ? `Max Cycles` : `Advance (C${currentCycle + 1})`}
                          </button>

                          {currentCycle > 1 && (
                            <button
                              className={canRevert ? "btn hoverable" : "btn"}
                              disabled={!canRevert}
                              onClick={() => canRevert && handleOpenRevertModal(s)}
                              style={{
                                height: "34px",
                                padding: "0 10px",
                                fontSize: "12px",
                                borderRadius: "8px",
                                border: canRevert ? "1px solid #FED7AA" : "1px solid #E2E8F0",
                                background: canRevert ? "#FFF7ED" : "#F8FAFC",
                                color: canRevert ? "#C2410C" : "#94A3B8",
                                display: "flex",
                                alignItems: "center",
                                justifyContent: "center",
                                gap: "4px",
                                fontWeight: "600",
                                cursor: canRevert ? "pointer" : "not-allowed",
                                opacity: canRevert ? 1 : 0.65,
                                flexShrink: 0
                              }}
                              title={
                                !isActive 
                                  ? "Activate session to revert evaluation cycle" 
                                  : `Revert to Cycle ${currentCycle - 1}`
                              }
                            >
                              <RotateCcw size={13} color={canRevert ? "#C2410C" : "#94A3B8"} /> Revert
                            </button>
                          )}
                        </div>

                        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(76px, 1fr))", gap: "6px", paddingTop: "8px", borderTop: "1px solid var(--border-color)" }}>
                          <button 
                            className="btn hoverable" 
                            style={{ 
                              height: "36px", 
                              padding: "0 4px", 
                              fontSize: "11.5px", 
                              borderRadius: "8px", 
                              border: "1px solid #CBD5E1", 
                              background: "#ffffff", 
                              color: "#2563EB", 
                              display: "flex", 
                              alignItems: "center", 
                              justifyContent: "center", 
                              gap: "3px",
                              fontWeight: "600"
                            }} 
                            onClick={() => setExportSessionId(s.session_id)}
                            title="Export Report"
                          >
                            <Download size={13} /> Report
                          </button>
                          <button 
                            className="btn hoverable" 
                            style={{ 
                              height: "36px", 
                              padding: "0 4px", 
                              fontSize: "11.5px", 
                              borderRadius: "8px", 
                              border: "1px solid var(--border-color)", 
                              background: "transparent", 
                              color: "var(--primary)", 
                              display: "flex", 
                              alignItems: "center", 
                              justifyContent: "center", 
                              gap: "3px",
                              fontWeight: "600"
                            }} 
                            onClick={() => handleNotifyStudents(s.session_id)} 
                            disabled={notifying === s.session_id}
                          >
                            <Mail size={13} /> {notifying === s.session_id ? '...' : 'Email'}
                          </button>
                          <button 
                            className="btn btn-track hoverable" 
                            style={{ 
                              height: "36px", 
                              padding: "0 4px", 
                              fontSize: "11.5px", 
                              borderRadius: "8px", 
                              display: "flex", 
                              alignItems: "center", 
                              justifyContent: "center", 
                              gap: "3px",
                              fontWeight: "600"
                            }} 
                            onClick={() => handleTrackSession(s.session_id)}
                          >
                            <Activity size={13} /> Track
                          </button>
                          <button 
                            className="btn hoverable" 
                            style={{ 
                              height: "36px", 
                              padding: "0 4px", 
                              fontSize: "11.5px", 
                              borderRadius: "8px", 
                              border: "1px solid #FCD34D",
                              background: "#FFFBEB",
                              color: "#B45309",
                              display: "flex", 
                              alignItems: "center", 
                              justifyContent: "center", 
                              gap: "3px",
                              fontWeight: "600"
                            }} 
                            onClick={() => setSessionToDelete(s.session_id)}
                            aria-label="Archive Session"
                          >
                            <Archive size={13} /> Archive
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </>
            )}
          </>
        )}

        {/* ========================================================= */}
        {/* TAB 2: ARCHIVED SESSIONS REPOSITORY VIEW */}
        {/* ========================================================= */}
        {activeTab === "archived" && (
          <div style={{ animation: "fadeIn 0.25s ease" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "16px", padding: "4px 0" }}>
              <div>
                <h3 style={{ margin: 0, fontSize: "17px", fontWeight: "600", color: "var(--text-primary)" }}>Archived Sessions Repository</h3>
                <p style={{ margin: "4px 0 0 0", color: "var(--text-secondary)", fontSize: "13px" }}>
                  All historical student evaluations, faculty scorecards, and reports remain 100% preserved. Archived sessions are closed to student submissions.
                </p>
              </div>
            </div>

            {loadingArchived ? (
              <div style={{ textAlign: "center", padding: "60px 0", color: "var(--text-secondary)" }}>
                Loading archived sessions...
              </div>
            ) : archivedSessions.length === 0 ? (
              <EmptyState 
                icon={Archive}
                title="No Archived Sessions"
                description="When you archive completed or retired feedback sessions, they will be safely preserved here with full analytical and report integrity."
              />
            ) : (
              <div className="card" style={{ padding: "0", overflow: "hidden" }}>
                <div className="table-responsive-wrapper">
                  <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "13px", textAlign: "left" }}>
                    <thead style={{ borderBottom: "2px solid var(--border-color)", backgroundColor: "var(--bg-light)" }}>
                      <tr>
                        <th style={{ padding: "12px 8px", paddingLeft: "16px", color: "var(--text-secondary)", fontWeight: "600", fontSize: "12px", textTransform: "uppercase", letterSpacing: "0.5px", whiteSpace: "nowrap" }}>Session ID</th>
                        <th style={{ padding: "12px 8px", color: "var(--text-secondary)", fontWeight: "600", fontSize: "12px", textTransform: "uppercase", letterSpacing: "0.5px", whiteSpace: "nowrap" }}>Sem/Sec</th>
                        <th style={{ padding: "12px 8px", color: "var(--text-secondary)", fontWeight: "600", fontSize: "12px", textTransform: "uppercase", letterSpacing: "0.5px", whiteSpace: "nowrap" }}>Final Turnout</th>
                        <th style={{ padding: "12px 8px", color: "var(--text-secondary)", fontWeight: "600", fontSize: "12px", textTransform: "uppercase", letterSpacing: "0.5px", whiteSpace: "nowrap" }}>Archived Date</th>
                        <th style={{ padding: "12px 8px", paddingRight: "16px", color: "var(--text-secondary)", fontWeight: "600", fontSize: "12px", textTransform: "uppercase", letterSpacing: "0.5px", textAlign: "right", whiteSpace: "nowrap" }}>Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {archivedSessions.map((s) => {
                        const pct = parseFloat(s.turnout_pct || 0);

                        return (
                          <tr key={s.session_id} style={{ borderBottom: "1px solid var(--border-color)" }} className="hoverable">
                            <td style={{ padding: "12px 8px", paddingLeft: "16px", fontWeight: "700", color: "var(--text-primary)", fontFamily: "monospace", fontSize: "13px" }}>{s.session_id}</td>
                            <td style={{ padding: "12px 8px", whiteSpace: "nowrap", fontWeight: "500" }}>Sem {s.sem} | Sec {s.section}</td>
                            <td style={{ padding: "12px 8px", whiteSpace: "nowrap" }}>
                              <span style={{ fontWeight: "600", color: "var(--text-primary)" }}>{s.completed_students || 0}/{s.total_students || 0}</span>
                              <span style={{ marginLeft: "6px", fontSize: "12px", color: "var(--text-secondary)" }}>({pct}%)</span>
                            </td>
                            <td style={{ padding: "12px 8px", color: "var(--text-secondary)", fontSize: "12px", whiteSpace: "nowrap" }}>
                              {s.archived_at || s.created_at || "Archived"}
                            </td>
                            <td style={{ padding: "12px 8px", paddingRight: "16px", textAlign: "right" }}>
                              <div style={{ display: "flex", gap: "5px", justifyContent: "flex-end", flexWrap: "nowrap" }}>
                                <button
                                  className="btn hoverable"
                                  style={{
                                    height: "31px",
                                    padding: "0 9px",
                                    fontSize: "12px",
                                    borderRadius: "6px",
                                    border: "1px solid var(--border-color)",
                                    background: "#ffffff",
                                    color: "#2563EB",
                                    display: "inline-flex",
                                    alignItems: "center",
                                    gap: "4px",
                                    fontWeight: "600",
                                    whiteSpace: "nowrap",
                                    flexShrink: 0
                                  }}
                                  onClick={() => setExportSessionId(s.session_id)}
                                  title="Export Session Feedback Report"
                                >
                                  <Download size={13} /> Report
                                </button>
                                <button
                                  className="btn hoverable"
                                  style={{
                                    height: "31px",
                                    padding: "0 9px",
                                    fontSize: "12px",
                                    borderRadius: "6px",
                                    border: "1px solid #86EFAC",
                                    background: "#F0FDF4",
                                    color: "#166534",
                                    display: "inline-flex",
                                    alignItems: "center",
                                    gap: "4px",
                                    fontWeight: "600",
                                    whiteSpace: "nowrap",
                                    flexShrink: 0
                                  }}
                                  onClick={() => handleRestoreSession(s.session_id)}
                                  disabled={restoringSessionId === s.session_id}
                                  title="Restore session to Inactive status"
                                >
                                  <RotateCcw size={13} /> {restoringSessionId === s.session_id ? "Restoring..." : "Restore"}
                                </button>
                                <button
                                  className="btn btn-delete hoverable"
                                  style={{ height: "31px", padding: "0 9px", fontSize: "12px", borderRadius: "6px", display: "inline-flex", alignItems: "center", gap: "4px", fontWeight: "600", whiteSpace: "nowrap", flexShrink: 0 }}
                                  onClick={() => { setSessionToPurge(s.session_id); setPurgeConfirmText(""); }}
                                  title="Permanently Purge from Database (Two-stage confirmation)"
                                >
                                  <Trash2 size={13} /> Purge
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>
        )}

        {/* TRACK SESSION MODAL (CYCLE-ISOLATED REAL-TIME TRACKING & EXPORT) */}
        {trackSessionId && (() => {
          const total = trackData.length;
          const doneCount = trackData.filter(s => s.status === 'done').length;
          const pendingCount = trackData.filter(s => s.status === 'pending').length;
          const missingCount = trackData.filter(s => s.status !== 'done' && s.status !== 'pending').length;
          const notSubmittedCount = pendingCount + missingCount;
          const pct = total > 0 ? ((doneCount / total) * 100).toFixed(1) : "0.0";

          const normalizedSearch = trackSearchQuery.trim().toLowerCase();
          const filteredTrackData = trackData.filter((s) => {
            if (trackStatusFilter === "done" && s.status !== "done") return false;
            if (trackStatusFilter === "pending" && s.status !== "pending") return false;
            if (trackStatusFilter === "missing" && (s.status === "done" || s.status === "pending")) return false;
            if (trackStatusFilter === "not_submitted" && s.status === "done") return false;

            if (normalizedSearch) {
              const usnMatch = String(s.usn || "").toLowerCase().includes(normalizedSearch);
              const nameMatch = String(s.name || "").toLowerCase().includes(normalizedSearch);
              const emailMatch = String(s.email || "").toLowerCase().includes(normalizedSearch);
              if (!usnMatch && !nameMatch && !emailMatch) return false;
            }
            return true;
          });

          const filterMetaMap = {
            all: { label: "All Students", slug: "All_Students" },
            not_submitted: { label: "Not Submitted (Missing + In-Progress)", slug: "Not_Submitted" },
            pending: { label: "In-Progress (Pending)", slug: "In_Progress" },
            missing: { label: "Missing (Not Logged In)", slug: "Missing" },
            done: { label: "Completed (Done)", slug: "Completed" }
          };
          const activeFilterMeta = filterMetaMap[trackStatusFilter] || filterMetaMap.all;

          const matchedSessionObj = [...sessions, ...archivedSessions].find(s => s.session_id === trackSessionId) || {};
          const resolvedSessionMeta = trackSessionMeta || {
            session_id: trackSessionId,
            dept_id: matchedSessionObj.dept_id || dept_id,
            dept_name: matchedSessionObj.dept_name || dept_id,
            sem: matchedSessionObj.sem || trackData[0]?.sem || "—",
            section: matchedSessionObj.section || trackData[0]?.section || "A"
          };

          const summaryCounts = { total, done: doneCount, pending: pendingCount, missing: missingCount };

          const handleExportTracking = async (format) => {
            if (filteredTrackData.length === 0) {
              toast.error("No students match the current filter to export.");
              return;
            }
            try {
              setIsExportingTrack(format);
              const payload = {
                sessionMeta: resolvedSessionMeta,
                cycleNumber: trackViewingCycle,
                cycleName: getCycleName(trackViewingCycle, trackTotalCycles),
                filterLabel: activeFilterMeta.label,
                filterSlug: activeFilterMeta.slug,
                students: filteredTrackData,
                summaryCounts
              };
              if (format === "pdf") {
                await generateStudentTrackingPdf(payload);
                toast.success(`Exported ${filteredTrackData.length} student(s) to PDF`);
              } else {
                exportStudentTrackingExcel(payload);
                toast.success(`Exported ${filteredTrackData.length} student(s) to Excel`);
              }
            } catch (err) {
              console.error("Tracking export error:", err);
              toast.error(`Failed to export tracking ${format.toUpperCase()}`);
            } finally {
              setIsExportingTrack(null);
            }
          };

          return (
          <div className="glass-modal-overlay" onClick={closeTrackModal}>
            <div 
              className="card glass-modal flex-col gap-md" 
              style={{ width: "100%", maxWidth: "840px", maxHeight: "90vh", borderRadius: "20px", display: "flex", flexDirection: "column", margin: "16px" }}
              onClick={(e) => e.stopPropagation()}
            >
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", borderBottom: "1px solid var(--border-color)", paddingBottom: "14px" }}>
                <div>
                  <h3 style={{ margin: 0, fontSize: "18px", fontWeight: "700" }}>Live Participation Tracking</h3>
                  <p style={{ margin: "4px 0 0 0", color: "var(--text-secondary)", fontSize: "13px" }}>
                    Session: <strong style={{ fontFamily: "monospace", color: "var(--text-primary)" }}>{trackSessionId}</strong> • Active Cycle: <strong style={{ color: "#1D4ED8" }}>Cycle {trackCurrentCycle} ({getCycleName(trackCurrentCycle, trackTotalCycles)})</strong>
                  </p>
                </div>
                <button 
                  onClick={closeTrackModal}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    width: "36px",
                    height: "36px",
                    borderRadius: "10px",
                    border: "1px solid var(--border-color, #E2E8F0)",
                    background: "var(--card-bg, #ffffff)",
                    color: "var(--text-secondary, #64748B)",
                    cursor: "pointer",
                    transition: "all 0.2s ease"
                  }}
                  aria-label="Close"
                  title="Close"
                >
                  <X size={18} />
                </button>
              </div>

              {/* Cycle Selector Pills (Preserves History per Cycle without Collision) */}
              <div style={{ display: "flex", alignItems: "center", gap: "8px", paddingBottom: "10px", borderBottom: "1px solid var(--border-color)", overflowX: "auto" }}>
                <span style={{ fontSize: "12px", fontWeight: "700", color: "var(--text-secondary)", marginRight: "4px", whiteSpace: "nowrap" }}>
                  View Cycle:
                </span>
                {Array.from({ length: trackTotalCycles || 4 }, (_, i) => i + 1).map((cNum) => {
                  const isSelected = trackViewingCycle === cNum;
                  const isCurrentActive = trackCurrentCycle === cNum;
                  const isPast = cNum < trackCurrentCycle;
                  const isFuture = cNum > trackCurrentCycle;

                  return (
                    <button
                      key={cNum}
                      type="button"
                      disabled={isFuture}
                      onClick={() => !isFuture && handleTrackSession(trackSessionId, cNum)}
                      style={{
                        padding: "5px 12px",
                        fontSize: "12px",
                        fontWeight: "600",
                        borderRadius: "8px",
                        border: isSelected ? "1.5px solid #2563EB" : "1px solid var(--border-color)",
                        background: isSelected ? "#EFF6FF" : isFuture ? "#F8FAFC" : "#ffffff",
                        color: isSelected ? "#1D4ED8" : isFuture ? "#94A3B8" : "var(--text-primary)",
                        cursor: isFuture ? "not-allowed" : "pointer",
                        opacity: isFuture ? 0.6 : 1,
                        display: "inline-flex",
                        alignItems: "center",
                        gap: "6px",
                        whiteSpace: "nowrap",
                        transition: "all 0.15s ease"
                      }}
                      title={
                        isFuture
                          ? `Cycle ${cNum} has not started yet`
                          : isCurrentActive
                            ? `Cycle ${cNum} (Currently Active - Real-Time Submissions)`
                            : `Cycle ${cNum} (Frozen Historical Data)`
                      }
                    >
                      <Layers size={13} color={isSelected ? "#1D4ED8" : isFuture ? "#94A3B8" : "#475569"} />
                      Cycle {cNum}
                      {isCurrentActive && (
                        <span style={{ fontSize: "10px", background: "#16A34A", color: "#ffffff", padding: "1px 6px", borderRadius: "99px", fontWeight: "700" }}>
                          Active
                        </span>
                      )}
                      {isPast && (
                        <span style={{ fontSize: "10px", background: "#E2E8F0", color: "#475569", padding: "1px 6px", borderRadius: "99px", fontWeight: "700" }}>
                          Frozen
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>

              {/* Real-time Participation Metric Breakdown */}
              {total > 0 && (
                <div style={{ display: "flex", gap: "10px", padding: "2px 0 6px 0", fontSize: "12px", flexWrap: "wrap", alignItems: "center" }}>
                  <span style={{ color: "#166534", fontWeight: "700", background: "#DCFCE7", padding: "3px 9px", borderRadius: "6px" }}>
                    ✓ Done: {doneCount}/{total} ({pct}%)
                  </span>
                  <span style={{ color: "#92400E", fontWeight: "700", background: "#FEF3C7", padding: "3px 9px", borderRadius: "6px" }}>
                    ⏳ In-Progress: {pendingCount}
                  </span>
                  <span style={{ color: "#991B1B", fontWeight: "700", background: "#FEE2E2", padding: "3px 9px", borderRadius: "6px" }}>
                    ✕ Missing: {missingCount}
                  </span>
                  {trackViewingCycle < trackCurrentCycle && (
                    <span style={{ color: "#475569", fontSize: "11.5px", fontStyle: "italic", marginLeft: "auto", display: "flex", alignItems: "center" }}>
                      🔒 Historical Cycle {trackViewingCycle} data permanently preserved
                    </span>
                  )}
                </div>
              )}

              {/* Status Filter Tabs + Search + Export Action Bar */}
              {total > 0 && (
                <div style={{
                  display: "flex",
                  flexDirection: "column",
                  gap: "10px",
                  padding: "10px 12px",
                  background: "#F8FAFC",
                  border: "1px solid #E2E8F0",
                  borderRadius: "12px"
                }}>
                  <div style={{ display: "flex", alignItems: "center", gap: "6px", flexWrap: "wrap" }}>
                    {[
                      { id: "all", label: `All (${total})` },
                      { id: "not_submitted", label: `Not Submitted (${notSubmittedCount})`, highlight: true },
                      { id: "pending", label: `In-Progress (${pendingCount})` },
                      { id: "missing", label: `Missing (${missingCount})` },
                      { id: "done", label: `Done (${doneCount})` }
                    ].map((tab) => {
                      const active = trackStatusFilter === tab.id;
                      return (
                        <button
                          key={tab.id}
                          type="button"
                          onClick={() => setTrackStatusFilter(tab.id)}
                          style={{
                            padding: "5px 10px",
                            fontSize: "11.5px",
                            fontWeight: active ? "700" : "600",
                            borderRadius: "7px",
                            border: active
                              ? (tab.highlight ? "1.5px solid #DC2626" : "1.5px solid #2563EB")
                              : "1px solid #E2E8F0",
                            background: active
                              ? (tab.highlight ? "#FEF2F2" : "#EFF6FF")
                              : "#ffffff",
                            color: active
                              ? (tab.highlight ? "#991B1B" : "#1D4ED8")
                              : "#475569",
                            cursor: "pointer",
                            transition: "all 0.15s ease"
                          }}
                        >
                          {tab.label}
                        </button>
                      );
                    })}
                  </div>

                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "10px", flexWrap: "wrap" }}>
                    <div style={{ position: "relative", flex: "1 1 200px", maxWidth: "290px" }}>
                      <Search size={14} color="#94A3B8" style={{ position: "absolute", left: "10px", top: "50%", transform: "translateY(-50%)" }} />
                      <input
                        type="text"
                        value={trackSearchQuery}
                        onChange={(e) => setTrackSearchQuery(e.target.value)}
                        placeholder="Search by USN or Name..."
                        style={{
                          width: "100%",
                          padding: "6px 10px 6px 30px",
                          fontSize: "12px",
                          borderRadius: "8px",
                          border: "1px solid #CBD5E1",
                          background: "#ffffff",
                          color: "#0F172A",
                          outline: "none"
                        }}
                      />
                    </div>

                    <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
                      <span style={{ fontSize: "11px", color: "#64748B", fontWeight: "500" }}>
                        Exporting {filteredTrackData.length} record(s):
                      </span>
                      <button
                        type="button"
                        disabled={isExportingTrack !== null || filteredTrackData.length === 0}
                        onClick={() => handleExportTracking("pdf")}
                        style={{
                          display: "inline-flex",
                          alignItems: "center",
                          gap: "5px",
                          padding: "6px 11px",
                          fontSize: "12px",
                          fontWeight: "600",
                          borderRadius: "8px",
                          border: "1px solid #FECACA",
                          background: "#FEF2F2",
                          color: "#B91C1C",
                          cursor: filteredTrackData.length === 0 || isExportingTrack ? "not-allowed" : "pointer",
                          opacity: filteredTrackData.length === 0 ? 0.5 : 1,
                          transition: "all 0.15s ease"
                        }}
                        title={`Export ${activeFilterMeta.label} to PDF`}
                      >
                        <FileText size={13} />
                        {isExportingTrack === "pdf" ? "Exporting..." : "Export PDF"}
                      </button>
                      <button
                        type="button"
                        disabled={isExportingTrack !== null || filteredTrackData.length === 0}
                        onClick={() => handleExportTracking("excel")}
                        style={{
                          display: "inline-flex",
                          alignItems: "center",
                          gap: "5px",
                          padding: "6px 11px",
                          fontSize: "12px",
                          fontWeight: "600",
                          borderRadius: "8px",
                          border: "1px solid #BBF7D0",
                          background: "#F0FDF4",
                          color: "#15803D",
                          cursor: filteredTrackData.length === 0 || isExportingTrack ? "not-allowed" : "pointer",
                          opacity: filteredTrackData.length === 0 ? 0.5 : 1,
                          transition: "all 0.15s ease"
                        }}
                        title={`Export ${activeFilterMeta.label} to Excel`}
                      >
                        <FileSpreadsheet size={13} />
                        {isExportingTrack === "excel" ? "Exporting..." : "Export Excel"}
                      </button>
                    </div>
                  </div>
                </div>
              )}
              
              <div style={{ overflowY: "auto", flexGrow: 1, paddingRight: "8px" }}>
                {isTrackingLoading ? (
                  <div style={{ padding: "40px", textAlign: "center", color: "var(--text-secondary)", fontSize: "13px" }}>
                    Loading Cycle {trackViewingCycle} participation data...
                  </div>
                ) : trackData.length === 0 ? (
                  <p style={{ color: "var(--text-secondary)", textAlign: "center", padding: "40px 0" }}>No expected students found. Did you upload the master list?</p>
                ) : filteredTrackData.length === 0 ? (
                  <p style={{ color: "var(--text-secondary)", textAlign: "center", padding: "32px 0", fontSize: "13px" }}>
                    No students match "{activeFilterMeta.label}"{normalizedSearch ? ` matching "${trackSearchQuery}"` : ""}.
                  </p>
                ) : (
                  <div style={{ overflowX: "auto", width: "100%", WebkitOverflowScrolling: "touch" }}>
                  <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "13.5px", textAlign: "left", minWidth: "320px" }}>
                    <thead style={{ position: "sticky", top: 0, backgroundColor: "#fff", zIndex: 1, boxShadow: "0 2px 4px rgba(0,0,0,0.02)" }}>
                      <tr>
                        <th style={{ padding: "10px 14px", color: "var(--text-secondary)", whiteSpace: "nowrap" }}>USN</th>
                        <th style={{ padding: "10px 14px", color: "var(--text-secondary)", whiteSpace: "nowrap" }}>Name & Email</th>
                        <th style={{ padding: "10px 14px", color: "var(--text-secondary)", textAlign: "right", whiteSpace: "nowrap" }}>Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {filteredTrackData.map((s) => {
                        let statusColor = "";
                        let statusText = s.status ? s.status.toUpperCase() : "MISSING";
                        let bg = "";
                        
                        if (s.status === 'done') {
                          statusColor = "#166534"; bg = "#DCFCE7";
                        } else if (s.status === 'pending') {
                          statusColor = "#92400E"; bg = "#FEF3C7";
                          statusText = "IN-PROGRESS";
                        } else {
                          statusColor = "#991B1B"; bg = "#FEE2E2";
                          statusText = "MISSING";
                        }
                        
                        return (
                          <tr key={s.usn} style={{ borderBottom: "1px solid var(--border-color)" }}>
                            <td style={{ padding: "10px 14px", fontWeight: "600", color: "var(--text-primary)", fontFamily: "monospace" }}>{s.usn}</td>
                            <td style={{ padding: "10px 14px" }}>
                              <div style={{ fontWeight: "600", color: "var(--text-primary)" }}>{s.name}</div>
                              {s.email && <div style={{ fontSize: "11.5px", color: "#64748B" }}>{s.email}</div>}
                            </td>
                            <td style={{ padding: "10px 14px", textAlign: "right" }}>
                              <span style={{ backgroundColor: bg, color: statusColor, padding: "4px 10px", borderRadius: "12px", fontSize: "11.5px", fontWeight: "700" }}>
                                {statusText}
                              </span>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                  </div>
                )}
              </div>
            </div>
          </div>
          );
        })()}

        {/* CONFIRMATION MODAL FOR SESSION ARCHIVE (SAFE SOFT-DELETE) */}
        <ConfirmModal
          isOpen={!!sessionToDelete}
          onClose={() => setSessionToDelete(null)}
          onConfirm={confirmArchiveSession}
          title="Archive Feedback Session"
          message={`Are you sure you want to move session "${sessionToDelete}" to the Archive?`}
          subtext="Zero data is deleted. All student evaluation ratings, faculty scorecards, and reports will be safely preserved in your Archive repository. Students will no longer be able to submit to this session."
          confirmText="Yes, Move to Archive"
          isDestructive={false}
          isLoading={isDeleting}
        />

        {/* CONFIRMATION MODAL FOR ADVANCING EVALUATION CYCLE (WITH TURNOUT ANOMALY GUARD) */}
        {sessionToAdvance && (() => {
          const advPct = parseFloat(sessionToAdvance.turnout_pct || 0);
          const isLowTurnout = advPct < 75;
          const isUnlocked = !isLowTurnout || (advanceConfirmText.trim().toUpperCase() === sessionToAdvance.session_id.toUpperCase());

          return (
            <ConfirmModal
              isOpen={!!sessionToAdvance}
              onClose={() => { setSessionToAdvance(null); setAdvanceConfirmText(""); }}
              onConfirm={handleAdvanceCycle}
              title={`Advance to Cycle ${(sessionToAdvance?.current_cycle || 1) + 1}`}
              message={`Are you sure you want to advance session "${sessionToAdvance?.session_id}" (Sem ${sessionToAdvance?.sem} Sec ${sessionToAdvance?.section}) to Cycle ${(sessionToAdvance?.current_cycle || 1) + 1} (${getCycleName((sessionToAdvance?.current_cycle || 1) + 1, sessionToAdvance?.total_cycles || 4)})?`}
              subtext={`Cycle ${sessionToAdvance?.current_cycle || 1} evaluation ratings and scorecards will be frozen. Registered students will be reset to submit feedback for Cycle ${(sessionToAdvance?.current_cycle || 1) + 1}.`}
              confirmText={`Yes, Advance to Cycle ${(sessionToAdvance?.current_cycle || 1) + 1}`}
              confirmDisabled={!isUnlocked}
              isDestructive={false}
              isLoading={isAdvancing}
            >
              {isLowTurnout && (
                <div style={{ marginTop: "14px", padding: "12px 14px", background: "#FFFBEB", border: "1px solid #FCD34D", borderRadius: "8px", textAlign: "left" }}>
                  <div style={{ display: "flex", alignItems: "center", gap: "8px", color: "#B45309", fontWeight: "700", fontSize: "13px", marginBottom: "6px" }}>
                    <ShieldAlert size={16} /> Turnout Anomaly Guard ({advPct}%)
                  </div>
                  <p style={{ margin: "0 0 10px 0", fontSize: "12px", color: "#78350F", lineHeight: "1.5" }}>
                    Current turnout is only <strong>{advPct}%</strong> ({sessionToAdvance.completed_students || 0}/{sessionToAdvance.total_students || 0} students). Advancing now will freeze Cycle {sessionToAdvance.current_cycle || 1} and prevent the remaining {Math.max(0, (sessionToAdvance.total_students || 0) - (sessionToAdvance.completed_students || 0))} students from submitting.
                  </p>
                  <label style={{ fontSize: "12px", color: "#78350F", display: "block", marginBottom: "6px", fontWeight: "600" }}>
                    To prevent accidental advance, type session ID <strong style={{ fontFamily: "monospace", color: "#B45309" }}>{sessionToAdvance.session_id}</strong>:
                  </label>
                  <input
                    type="text"
                    className="form-input"
                    placeholder={`Type "${sessionToAdvance.session_id}" to unlock`}
                    value={advanceConfirmText}
                    onChange={(e) => setAdvanceConfirmText(e.target.value)}
                    style={{
                      width: "100%",
                      padding: "8px 10px",
                      fontFamily: "monospace",
                      fontWeight: "600",
                      fontSize: "13px",
                      borderColor: isUnlocked ? "#16A34A" : "#FCD34D"
                    }}
                  />
                  <div style={{ marginTop: "6px", fontSize: "11px" }}>
                    {isUnlocked ? (
                      <span style={{ color: "#16A34A", fontWeight: "600" }}>✓ Session ID confirmed. Ready to advance.</span>
                    ) : (
                      <span style={{ color: "#92400E" }}>Exact session ID required to unlock advance button.</span>
                    )}
                  </div>
                </div>
              )}
            </ConfirmModal>
          );
        })()}

        {/* CONFIRMATION MODAL FOR REVERTING EVALUATION CYCLE (TIME-TRAVEL STATE MACHINE) */}
        {sessionToRevert && (
          <ConfirmModal
            isOpen={!!sessionToRevert}
            onClose={() => { setSessionToRevert(null); setRevertPreview(null); setRevertReason(""); }}
            onConfirm={handleRevertCycle}
            title={`Rollback to Cycle ${revertPreview?.previous_cycle || (sessionToRevert.current_cycle - 1)}`}
            message={`Are you sure you want to rollback session "${sessionToRevert.session_id}" from Cycle ${sessionToRevert.current_cycle} (${getCycleName(sessionToRevert.current_cycle, sessionToRevert.total_cycles || 4)}) back to Cycle ${revertPreview?.previous_cycle || (sessionToRevert.current_cycle - 1)} (${getCycleName(revertPreview?.previous_cycle || (sessionToRevert.current_cycle - 1), sessionToRevert.total_cycles || 4)})?`}
            subtext=""
            confirmText={`Confirm Rollback to Cycle ${revertPreview?.previous_cycle || (sessionToRevert.current_cycle - 1)}`}
            isDestructive={!revertPreview?.can_clean_revert}
            isLoading={isReverting || isLoadingRevertPreview}
          >
            <div style={{ marginTop: "12px", textAlign: "left" }}>
              {isLoadingRevertPreview ? (
                <div style={{ padding: "16px", textAlign: "center", color: "var(--text-secondary)", fontSize: "13px" }}>
                  Inspecting cycle state and active submissions...
                </div>
              ) : revertPreview ? (
                <>
                  {revertPreview.can_clean_revert ? (
                    <div style={{ padding: "12px 14px", background: "#F0FDF4", border: "1px solid #BBF7D0", borderRadius: "8px", marginBottom: "14px" }}>
                      <div style={{ display: "flex", alignItems: "center", gap: "6px", color: "#166534", fontWeight: "700", fontSize: "13px", marginBottom: "4px" }}>
                        ✓ Clean Time-Travel Rollback Available
                      </div>
                      <p style={{ margin: 0, fontSize: "12px", color: "#14532D", lineHeight: "1.5" }}>
                        Zero students have submitted evaluations for Cycle {revertPreview.current_cycle}. Reverting will instantly unfreeze Cycle {revertPreview.previous_cycle} and restore previous student completion flags with zero data impact.
                      </p>
                    </div>
                  ) : (
                    <div style={{ padding: "12px 14px", background: "#FFFBEB", border: "1px solid #FCD34D", borderRadius: "8px", marginBottom: "14px" }}>
                      <div style={{ display: "flex", alignItems: "center", gap: "6px", color: "#92400E", fontWeight: "700", fontSize: "13px", marginBottom: "4px" }}>
                        <ShieldAlert size={15} /> Active Submissions Detected ({revertPreview.current_cycle_submissions} submissions)
                      </div>
                      <p style={{ margin: 0, fontSize: "12px", color: "#78350F", lineHeight: "1.5" }}>
                        {revertPreview.current_cycle_submissions} student submission(s) have been received in Cycle {revertPreview.current_cycle}. Reverting will safely shelve these submissions in isolated storage and reactivate Cycle {revertPreview.previous_cycle}. If you advance back to Cycle {revertPreview.current_cycle} later, these shelved submissions will automatically re-integrate with zero data loss.
                      </p>
                    </div>
                  )}

                  <label style={{ fontSize: "12.5px", color: "var(--text-secondary)", display: "block", marginBottom: "6px", fontWeight: "500" }}>
                    Reason for rollback (optional, logged in audit trail):
                  </label>
                  <input
                    type="text"
                    className="form-input"
                    placeholder="e.g. Accidental advance, IA-1 feedback window extended"
                    value={revertReason}
                    onChange={(e) => setRevertReason(e.target.value)}
                    style={{ width: "100%", padding: "8px 12px", fontSize: "12.5px" }}
                  />
                </>
              ) : null}
            </div>
          </ConfirmModal>
        )}

        {/* CONFIRMATION MODAL FOR PERMANENT ARCHIVE PURGE (STAGE 2) */}
        {sessionToPurge && (
          <ConfirmModal
            isOpen={!!sessionToPurge}
            onClose={() => { setSessionToPurge(null); setPurgeConfirmText(""); }}
            onConfirm={confirmPurgeSession}
            title="Permanently Purge Archived Session"
            message={`Are you sure you want to permanently erase session "${sessionToPurge}"?`}
            subtext="CRITICAL WARNING: This will permanently wipe all raw feedback, scorecards, remarks, and AI data for this session. This action CANNOT be undone."
            confirmText="Permanently Purge All Data"
            confirmDisabled={purgeConfirmText.trim().toUpperCase() !== sessionToPurge.toUpperCase()}
            isDestructive={true}
            isLoading={isPurging}
          >
            <div style={{ marginTop: "12px", textAlign: "left" }}>
              <label style={{ fontSize: "12.5px", color: "var(--text-secondary)", display: "block", marginBottom: "6px", fontWeight: "500" }}>
                Type <strong style={{ color: "#DC2626", fontFamily: "monospace", fontSize: "13px" }}>{sessionToPurge}</strong> to confirm:
              </label>
              <input 
                type="text" 
                className="form-input" 
                autoFocus
                placeholder={`Type "${sessionToPurge}" to confirm`} 
                value={purgeConfirmText} 
                onChange={(e) => setPurgeConfirmText(e.target.value)} 
                style={{ 
                  width: "100%", 
                  padding: "10px 12px", 
                  fontFamily: "monospace",
                  fontWeight: "600",
                  letterSpacing: "0.5px",
                  borderColor: purgeConfirmText.trim().toUpperCase() === sessionToPurge.toUpperCase() ? "#16A34A" : undefined,
                  boxShadow: purgeConfirmText.trim().toUpperCase() === sessionToPurge.toUpperCase() ? "0 0 0 2px rgba(22, 163, 74, 0.2)" : undefined
                }}
              />
              <div style={{ marginTop: "6px", fontSize: "11.5px" }}>
                {purgeConfirmText.trim().toUpperCase() === sessionToPurge.toUpperCase() ? (
                  <span style={{ color: "#16A34A", fontWeight: "600" }}>✓ Session ID confirmed. Ready to purge.</span>
                ) : (
                  <span style={{ color: "#64748B" }}>Exact session ID required to unlock purge button.</span>
                )}
              </div>
            </div>
          </ConfirmModal>
        )}

        {/* SESSION CONSOLIDATED EXPORT MODAL */}
        <SessionExportModal
          isOpen={!!exportSessionId}
          onClose={() => setExportSessionId(null)}
          sessionId={exportSessionId}
        />

      </div>
    </PageTransition>
  );
}
