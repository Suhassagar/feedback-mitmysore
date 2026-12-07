import { useState, useEffect, useMemo } from "react";
import apiClient from "../services/apiClient";
import { useParams } from "react-router-dom";
import { toast } from "react-hot-toast";
import {
  MessageSquare,
  Sparkles,
  Filter,
  Clock,
  Flame,
  Layers,
  Users,
  Building2,
  FileDown,
  Search,
  RefreshCw,
  X
} from "lucide-react";
import ReactMarkdown from "react-markdown";
import { sanitizeUrl } from "../utils/urlSanitizer";
import PageTransition from "../components/PageTransition";
import { useSessions } from "../hooks/useSessions";
import { useDepartmentName } from "../hooks/useDepartmentName";
import { getCycleName } from "../utils/cycleLabels";
import EmptyState from "../components/ui/EmptyState";
import RemarksFrictionMatrix from "../components/RemarksFrictionMatrix";
import FacultyQualitativeCard from "../components/FacultyQualitativeCard";
import RemarkReportModal from "../components/RemarkReportModal";

export default function DepartmentRemarks() {
  const { dept_id } = useParams();
  const { sessions } = useSessions(dept_id);
  const deptName = useDepartmentName(dept_id);

  const [remarks, setRemarks] = useState([]);
  const [facultyRemarks, setFacultyRemarks] = useState([]);
  const [sectionRemarks, setSectionRemarks] = useState([]);
  const [frictionMatrix, setFrictionMatrix] = useState([]);
  const [sectionHeadings, setSectionHeadings] = useState([]);
  const [topDepartmentChips, setTopDepartmentChips] = useState([]);
  const [facultyRoster, setFacultyRoster] = useState([]);
  const [privacySummary, setPrivacySummary] = useState(null);

  const [aiSummary, setAiSummary] = useState(null);
  const [aiModeLabel, setAiModeLabel] = useState(null);
  const [loading, setLoading] = useState(true);
  const [analyzing, setAnalyzing] = useState(false);

  const [selectedSession, setSelectedSession] = useState("all");
  const [selectedCycle, setSelectedCycle] = useState("all");
  const [selectedFaculty, setSelectedFaculty] = useState("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [activeTab, setActiveTab] = useState("matrix"); // "matrix" | "section" | "faculty" | "institutional"
  const [modalSession, setModalSession] = useState(null);
  const [showReportModal, setShowReportModal] = useState(false);

  useEffect(() => {
    fetchRemarks();
  }, [selectedSession, selectedCycle, selectedFaculty, dept_id]);

  const fetchRemarks = async () => {
    setLoading(true);
    try {
      const res = await apiClient.get(`/department/remarks/${dept_id}`, {
        params: {
          session_id: selectedSession,
          cycle: selectedCycle,
          faculty_id: selectedFaculty
        },
        withCredentials: true
      });
      setRemarks(res.data.remarks || []);
      setFacultyRemarks(res.data.facultyRemarks || []);
      setSectionRemarks(res.data.sectionRemarks || []);
      setFrictionMatrix(res.data.frictionMatrix || []);
      setSectionHeadings(res.data.sectionHeadings || []);
      setTopDepartmentChips(res.data.topDepartmentChips || []);
      setFacultyRoster(res.data.facultyRoster || []);
      setPrivacySummary(res.data.privacySummary || null);
      setAiSummary(res.data.ai_summary || null);
      setAiModeLabel(null);
    } catch (err) {
      toast.error("Failed to load qualitative remarks");
    } finally {
      setLoading(false);
    }
  };

  const resolvedTotalCycles = useMemo(() => {
    if (selectedSession !== "all") {
      const match = sessions.find((s) => s.session_id === selectedSession);
      return match?.total_cycles || 4;
    }
    const maxCycles = sessions.reduce((acc, s) => Math.max(acc, s.total_cycles || 4), 2);
    return sessions.length ? maxCycles : 4;
  }, [sessions, selectedSession]);

  const cycleOptions = useMemo(() => {
    return Array.from({ length: resolvedTotalCycles }, (_, idx) => idx + 1);
  }, [resolvedTotalCycles]);

  const selectedFacultyObj = useMemo(() => {
    if (selectedFaculty === "all") return null;
    return facultyRoster.find((f) => f.faculty_id === selectedFaculty) || { faculty_id: selectedFaculty, faculty_name: selectedFaculty };
  }, [selectedFaculty, facultyRoster]);

  const normalizedQuery = searchQuery.trim().toLowerCase();

  const filteredInstitutionalRemarks = useMemo(() => {
    if (!normalizedQuery) return remarks;
    return remarks.filter(
      (r) =>
        String(r.remark_text || "").toLowerCase().includes(normalizedQuery) ||
        String(r.session_id || "").toLowerCase().includes(normalizedQuery)
    );
  }, [remarks, normalizedQuery]);

  const filteredFacultyRemarks = useMemo(() => {
    if (!normalizedQuery) return facultyRemarks;
    return facultyRemarks.filter(
      (r) =>
        String(r.remark_text || "").toLowerCase().includes(normalizedQuery) ||
        String(r.faculty_name || "").toLowerCase().includes(normalizedQuery) ||
        String(r.course_id || "").toLowerCase().includes(normalizedQuery)
    );
  }, [facultyRemarks, normalizedQuery]);

  const filteredSectionRemarks = useMemo(() => {
    if (!normalizedQuery) return sectionRemarks;
    return sectionRemarks.filter(
      (grp) =>
        String(grp.section_heading || "").toLowerCase().includes(normalizedQuery) ||
        String(grp.faculty_name || "").toLowerCase().includes(normalizedQuery) ||
        String(grp.course_id || "").toLowerCase().includes(normalizedQuery) ||
        (grp.chip_counts || []).some((c) => c.label.toLowerCase().includes(normalizedQuery)) ||
        (grp.custom_comments || []).some((c) => String(c.remark_text || "").toLowerCase().includes(normalizedQuery))
    );
  }, [sectionRemarks, normalizedQuery]);

  const filteredMatrix = useMemo(() => {
    if (!normalizedQuery) return frictionMatrix;
    return frictionMatrix.filter(
      (row) =>
        String(row.faculty_name || "").toLowerCase().includes(normalizedQuery) ||
        (row.courses || []).some((c) => c.toLowerCase().includes(normalizedQuery)) ||
        (row.top_chips || []).some((c) => c.label.toLowerCase().includes(normalizedQuery))
    );
  }, [frictionMatrix, normalizedQuery]);

  const totalAnalyzableCount =
    remarks.length + facultyRemarks.length + sectionRemarks.reduce((s, g) => s + (g.total_signals || 0), 0);

  const handleGenerateSummary = async () => {
    setAnalyzing(true);
    const isFacultyMode = selectedFaculty !== "all";
    try {
      const res = await apiClient.post(
        "/department/remarks/analyze",
        {
          dept_id,
          session_id: selectedSession,
          cycle: selectedCycle,
          faculty_id: selectedFaculty,
          mode: isFacultyMode ? "faculty" : "department"
        },
        { withCredentials: true }
      );
      setAiSummary(res.data.ai_summary);
      setAiModeLabel(res.data.mode === "faculty" ? "1-on-1 Confidential Mentoring Brief" : "Holistic Department Executive Synthesis");
      toast.success(isFacultyMode ? "Faculty mentoring brief generated!" : "Executive AI analysis complete!");
    } catch (err) {
      toast.error(err.response?.data?.error || "Failed to generate AI summary.");
    } finally {
      setAnalyzing(false);
    }
  };

  const handleDrillFaculty = (facId) => {
    setSelectedFaculty(facId);
    setActiveTab("section");
  };

  const groupedInstitutional = filteredInstitutionalRemarks.reduce((acc, r) => {
    if (!acc[r.session_id]) {
      acc[r.session_id] = {
        session_id: r.session_id,
        sem: r.sem || "N/A",
        section: r.section || "N/A",
        comments: []
      };
    }
    acc[r.session_id].comments.push(r);
    return acc;
  }, {});
  const sessionList = Object.values(groupedInstitutional);

  const tabs = [
    { id: "matrix", label: "Friction Matrix", icon: Flame, count: filteredMatrix.length },
    { id: "section", label: "Section Signals", icon: Layers, count: filteredSectionRemarks.length },
    { id: "faculty", label: "Faculty Remarks", icon: Users, count: filteredFacultyRemarks.length },
    { id: "institutional", label: "Institutional", icon: Building2, count: filteredInstitutionalRemarks.length }
  ];

  return (
    <PageTransition>
      <div style={{ animation: "fadeIn 0.3s ease-out" }}>
        <style>
          {`
            @media (max-width: 600px) {
              .remarks-summary-header { padding: 20px 16px !important; }
              .remarks-summary-body { padding: 20px 16px !important; }
              .remarks-controls-wrap { width: 100% !important; }
              .remarks-controls-wrap select, .remarks-controls-wrap input { width: 100% !important; }
            }
          `}
        </style>

        {/* Header & Confidential Qualitative Exports */}
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", flexWrap: "wrap", gap: "16px", marginBottom: "24px", padding: "10px 0" }}>
          <div>
            <div style={{ display: "flex", alignItems: "center", gap: "10px", marginBottom: "8px" }}>
              <div style={{ background: "var(--focus-ring)", padding: "10px", borderRadius: "10px" }}>
                <MessageSquare size={24} color="var(--primary)" />
              </div>
              <h1 style={{ fontSize: "28px", fontWeight: "800", color: "var(--text-primary)", margin: 0, letterSpacing: "-0.5px" }}>
                Qualitative Remarks & AI Hub
              </h1>
            </div>
            <p style={{ color: "var(--text-secondary)", fontSize: "14.5px", margin: 0, fontWeight: "500" }}>
              Confidential HOD diagnostic hub for section-level triggers, overall faculty comments, and cycle mentoring briefs.
            </p>
          </div>

          <div style={{ display: "flex", alignItems: "center", gap: "10px", flexWrap: "wrap" }}>
            <button
              className="btn hoverable"
              onClick={() => setShowReportModal(true)}
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: "8px",
                padding: "11px 18px",
                borderRadius: "10px",
                background: "#0F172A",
                color: "#fff",
                fontWeight: "700",
                fontSize: "13.5px",
                border: "none",
                cursor: "pointer"
              }}
              title="Open Remark Report Builder (Department, Session, or Particular Faculty)"
            >
              <FileDown size={17} /> Generate Remark Report
            </button>
          </div>
        </div>

        {/* Scope, Faculty, Search & Cycle Filters */}
        <div
          className="card"
          style={{
            padding: "16px 20px",
            borderRadius: "16px",
            border: "1px solid #E2E8F0",
            background: "#fff",
            marginBottom: "24px",
            display: "flex",
            flexDirection: "column",
            gap: "14px"
          }}
        >
          <div className="remarks-controls-wrap" style={{ display: "flex", alignItems: "center", gap: "12px", flexWrap: "wrap" }}>
            <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
              <Filter size={15} color="#64748B" />
              <select
                className="form-input hoverable"
                value={selectedSession}
                onChange={(e) => {
                  setSelectedSession(e.target.value);
                  setSelectedCycle("all");
                }}
                style={{ width: "215px", padding: "9px 12px", background: "#fff", cursor: "pointer", fontSize: "13.5px" }}
              >
                <option value="all">All Department Sessions</option>
                {sessions.map((s) => (
                  <option key={s.session_id} value={s.session_id}>
                    {s.session_id} — Sem {s.sem} Sec {s.section}
                  </option>
                ))}
              </select>
            </div>

            <select
              className="form-input hoverable"
              value={selectedFaculty}
              onChange={(e) => setSelectedFaculty(e.target.value)}
              style={{ width: "215px", padding: "9px 12px", background: "#fff", cursor: "pointer", fontSize: "13.5px" }}
            >
              <option value="all">All Faculty Members</option>
              {facultyRoster.map((f) => (
                <option key={f.faculty_id} value={f.faculty_id}>
                  {f.faculty_name} ({f.faculty_id})
                </option>
              ))}
            </select>

            <div style={{ position: "relative", flex: "1 1 200px", minWidth: "180px" }}>
              <Search size={15} color="#94A3B8" style={{ position: "absolute", left: "12px", top: "50%", transform: "translateY(-50%)" }} />
              <input
                type="text"
                className="form-input"
                placeholder="Search faculty, section, chip or keyword..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                style={{ width: "100%", padding: "9px 32px 9px 34px", fontSize: "13.5px" }}
              />
              {searchQuery && (
                <button
                  onClick={() => setSearchQuery("")}
                  style={{ position: "absolute", right: "10px", top: "50%", transform: "translateY(-50%)", background: "none", border: "none", cursor: "pointer", color: "#94A3B8" }}
                >
                  <X size={14} />
                </button>
              )}
            </div>
          </div>

          {/* Evaluation Cycle Pills */}
          <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
            <span style={{ fontSize: "12px", fontWeight: "700", color: "#64748B", textTransform: "uppercase", marginRight: "4px" }}>
              Cycle:
            </span>
            <button
              onClick={() => setSelectedCycle("all")}
              style={{
                padding: "6px 13px",
                borderRadius: "999px",
                fontSize: "12.5px",
                fontWeight: "700",
                cursor: "pointer",
                border: selectedCycle === "all" ? "1px solid var(--navy)" : "1px solid #CBD5E1",
                background: selectedCycle === "all" ? "var(--navy)" : "#F8FAFC",
                color: selectedCycle === "all" ? "#fff" : "#475569"
              }}
            >
              All Cycles
            </button>
            {cycleOptions.map((c) => {
              const active = String(selectedCycle) === String(c);
              return (
                <button
                  key={c}
                  onClick={() => setSelectedCycle(String(c))}
                  style={{
                    padding: "6px 13px",
                    borderRadius: "999px",
                    fontSize: "12.5px",
                    fontWeight: "700",
                    cursor: "pointer",
                    border: active ? "1px solid var(--primary)" : "1px solid #CBD5E1",
                    background: active ? "var(--primary)" : "#F8FAFC",
                    color: active ? "#fff" : "#475569"
                  }}
                >
                  C{c}: {getCycleName(c, resolvedTotalCycles)}
                </button>
              );
            })}
          </div>
        </div>

        {/* Dual-Mode AI Intelligence Card */}
        <div className="card" style={{ marginBottom: "28px", border: "1px solid #E2E8F0", borderRadius: "20px", overflow: "hidden", boxShadow: "0 10px 30px rgba(0,0,0,0.03)" }}>
          <div className="remarks-summary-header" style={{ background: "linear-gradient(135deg, #0F172A 0%, #1E293B 100%)", padding: "22px 28px", display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "16px" }}>
            <div style={{ display: "flex", alignItems: "center", gap: "14px", color: "white" }}>
              <div style={{ background: "rgba(255,255,255,0.14)", padding: "10px", borderRadius: "10px" }}>
                <Sparkles size={22} color="var(--gold)" />
              </div>
              <div>
                <h2 style={{ margin: "0 0 3px 0", fontSize: "18.5px", fontWeight: "700", color: "#ffffff" }}>
                  {selectedFaculty !== "all"
                    ? `1-on-1 AI Mentoring Brief: ${selectedFacultyObj?.faculty_name}`
                    : selectedSession === "all"
                      ? "Holistic Department Qualitative Synthesis"
                      : `Session Qualitative Synthesis: ${selectedSession}`}
                </h2>
                <p style={{ margin: 0, fontSize: "12.5px", color: "#CBD5E1", fontWeight: "500" }}>
                  {aiModeLabel || "Synthesizes PII-masked section friction tags, faculty comments, and institutional remarks"}
                </p>
              </div>
            </div>

            {totalAnalyzableCount > 0 && (
              <button
                className="btn hoverable"
                onClick={handleGenerateSummary}
                disabled={analyzing}
                style={{
                  padding: "11px 20px",
                  fontSize: "13.5px",
                  fontWeight: "700",
                  display: "flex",
                  alignItems: "center",
                  gap: "8px",
                  background: "var(--gold)",
                  color: "var(--navy)",
                  border: "none",
                  borderRadius: "10px",
                  cursor: "pointer"
                }}
              >
                {analyzing ? (
                  <>
                    <RefreshCw size={16} className="spin" /> Analyzing...
                  </>
                ) : (
                  <>
                    <Sparkles size={16} />
                    {aiSummary
                      ? "Regenerate AI Brief"
                      : selectedFaculty !== "all"
                        ? "Generate Mentoring Brief"
                        : "Generate AI Report"}
                  </>
                )}
              </button>
            )}
          </div>

          <div className="remarks-summary-body" style={{ padding: "28px", background: "#fff" }}>
            {!aiSummary ? (
              <EmptyState
                icon={Sparkles}
                title={totalAnalyzableCount === 0 ? "No eligible signals to analyze" : "AI Synthesis Ready"}
                description={
                  totalAnalyzableCount === 0
                    ? "Student section chips, faculty comments, or institutional remarks must exist in this filter scope."
                    : selectedFaculty !== "all"
                      ? `Generate a private 1-on-1 mentoring brief for ${selectedFacultyObj?.faculty_name} grounded in student section triggers and overall remarks.`
                      : "Click 'Generate AI Report' above to synthesize recurring section friction themes, strengths, and recommendations."
                }
                actionText={totalAnalyzableCount > 0 ? (selectedFaculty !== "all" ? "Generate Mentoring Brief" : "Generate AI Report") : undefined}
                onAction={totalAnalyzableCount > 0 ? handleGenerateSummary : undefined}
                compact
              />
            ) : (
              <div className="markdown-body" style={{ color: "#334155", lineHeight: "1.75", fontSize: "14.5px" }}>
                <ReactMarkdown
                  components={{
                    h3: ({ node, ...props }) => <h3 style={{ color: "var(--navy)", fontSize: "1.15rem", fontWeight: "800", marginTop: "18px", marginBottom: "10px", borderBottom: "2px solid #F1F5F9", paddingBottom: "6px" }} {...props} />,
                    strong: ({ node, ...props }) => <strong style={{ color: "var(--navy)", fontWeight: "700" }} {...props} />,
                    ul: ({ node, ...props }) => <ul style={{ paddingLeft: "22px", margin: "10px 0 18px 0" }} {...props} />,
                    li: ({ node, ...props }) => <li style={{ marginBottom: "8px", paddingLeft: "4px" }} {...props} />,
                    a: ({ node, href, children, ...props }) => (
                      <a href={sanitizeUrl(href)} target="_blank" rel="noopener noreferrer" style={{ color: "var(--primary)", textDecoration: "underline" }} {...props}>
                        {children}
                      </a>
                    )
                  }}
                >
                  {aiSummary}
                </ReactMarkdown>
              </div>
            )}
          </div>
        </div>

        {/* 4-View Navigation Tabs */}
        <div style={{ display: "flex", gap: "10px", flexWrap: "wrap", marginBottom: "20px", borderBottom: "2px solid #E2E8F0", paddingBottom: "12px" }}>
          {tabs.map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                onClick={() => setActiveTab(tab.id)}
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: "8px",
                  padding: "10px 16px",
                  borderRadius: "10px",
                  fontSize: "13.5px",
                  fontWeight: "700",
                  cursor: "pointer",
                  border: active ? "1px solid var(--navy)" : "1px solid #E2E8F0",
                  background: active ? "var(--navy)" : "#fff",
                  color: active ? "#fff" : "#475569",
                  transition: "all 0.15s"
                }}
              >
                <Icon size={16} />
                <span>{tab.label}</span>
                <span
                  style={{
                    fontSize: "11.5px",
                    fontWeight: "800",
                    padding: "2px 8px",
                    borderRadius: "999px",
                    background: active ? "rgba(255,255,255,0.2)" : "#F1F5F9",
                    color: active ? "#fff" : "#334155"
                  }}
                >
                  {tab.count}
                </span>
              </button>
            );
          })}
        </div>

        {/* Active View Content */}
        {activeTab === "matrix" && (
          <RemarksFrictionMatrix
            frictionMatrix={filteredMatrix}
            sectionHeadings={sectionHeadings}
            topDepartmentChips={topDepartmentChips}
            onSelectFaculty={handleDrillFaculty}
            loading={loading}
          />
        )}

        {activeTab === "section" && (
          <FacultyQualitativeCard
            mode="section"
            sectionRemarks={filteredSectionRemarks}
            privacySummary={privacySummary}
            loading={loading}
          />
        )}

        {activeTab === "faculty" && (
          <FacultyQualitativeCard
            mode="faculty"
            facultyRemarks={filteredFacultyRemarks}
            privacySummary={privacySummary}
            loading={loading}
          />
        )}

        {activeTab === "institutional" && (
          <div>
            {loading ? (
              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(280px, 1fr))", gap: "20px" }}>
                {[1, 2, 3].map((i) => (
                  <div key={i} className="skeleton" style={{ height: "140px", borderRadius: "16px" }} />
                ))}
              </div>
            ) : filteredInstitutionalRemarks.length === 0 ? (
              <EmptyState
                icon={MessageSquare}
                title="No Institutional Remarks Found"
                description="No department-level student comments match this session or cycle filter."
                compact
              />
            ) : (
              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(280px, 1fr))", gap: "20px" }}>
                {sessionList.map((session) => (
                  <div
                    key={session.session_id}
                    className="card hoverable"
                    onClick={() => setModalSession(session)}
                    style={{ border: "1px solid #E2E8F0", borderRadius: "16px", padding: "20px", display: "flex", flexDirection: "column", gap: "16px", background: "#fff", cursor: "pointer", transition: "all 0.2s" }}
                  >
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start" }}>
                      <div style={{ background: "rgba(30, 58, 138, 0.08)", padding: "12px", borderRadius: "12px", color: "var(--navy)" }}>
                        <MessageSquare size={24} />
                      </div>
                      <span style={{ fontSize: "12px", fontWeight: "700", color: "var(--primary)", background: "rgba(59, 130, 246, 0.1)", padding: "6px 12px", borderRadius: "20px" }}>
                        {session.comments.length} Remarks
                      </span>
                    </div>
                    <div>
                      <h4 style={{ margin: "0 0 6px 0", fontSize: "18px", fontWeight: "700", color: "var(--text-primary)" }}>
                        Session {session.session_id}
                      </h4>
                      <div style={{ fontSize: "14px", color: "var(--text-secondary)", fontWeight: "500", display: "flex", gap: "8px", alignItems: "center" }}>
                        <span>Sem {session.sem}</span>
                        <span style={{ width: "4px", height: "4px", borderRadius: "50%", background: "#CBD5E1" }} />
                        <span>Sec {session.section}</span>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Institutional Remarks Modal */}
      {modalSession && (
        <div className="glass-modal-overlay">
          <div className="card glass-modal flex-col gap-md" style={{ width: "100%", maxWidth: "700px", maxHeight: "85vh", borderRadius: "20px", display: "flex", flexDirection: "column" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", borderBottom: "1px solid var(--border-color)", paddingBottom: "16px" }}>
              <div>
                <h3 style={{ margin: 0, fontSize: "20px", fontWeight: "700", color: "var(--text-primary)" }}>
                  Session {modalSession.session_id}
                </h3>
                <p style={{ margin: "4px 0 0 0", color: "var(--text-secondary)", fontSize: "14px", fontWeight: "500" }}>
                  Semester {modalSession.sem} • Section {modalSession.section}
                </p>
              </div>
              <button
                className="btn hoverable"
                style={{ padding: "8px 16px", background: "#F1F5F9", color: "#475569", fontWeight: "600", border: "none", borderRadius: "8px" }}
                onClick={() => setModalSession(null)}
              >
                Close
              </button>
            </div>

            <div style={{ overflowY: "auto", flexGrow: 1, paddingRight: "8px", display: "flex", flexDirection: "column", gap: "16px", padding: "8px 0" }}>
              {modalSession.comments.length === 0 ? (
                <EmptyState
                  icon={MessageSquare}
                  title="No Comments Available"
                  description="No institutional comments were provided for this session."
                  compact
                />
              ) : (
                modalSession.comments.map((r, i) => (
                  <div key={r.remark_id || i} style={{ background: "#F8FAFC", padding: "20px", borderRadius: "12px", border: "1px solid #E2E8F0" }}>
                    <div style={{ display: "flex", justifyContent: "space-between", marginBottom: "12px", gap: "8px", flexWrap: "wrap" }}>
                      <span style={{ fontSize: "13px", fontWeight: "700", color: "var(--navy)" }}>
                        Anonymous #{i + 1} • {r.cycle_label || `Cycle ${r.cycle_number || 1}`}
                      </span>
                      <span style={{ fontSize: "12px", color: "var(--slate)", display: "flex", alignItems: "center", gap: "4px", fontWeight: "500" }}>
                        <Clock size={12} /> {r.period || "Current Term"}
                      </span>
                    </div>
                    <p style={{ margin: 0, color: "#334155", fontSize: "15px", lineHeight: "1.6", fontStyle: "italic" }}>
                      "{r.remark_text}"
                    </p>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      <RemarkReportModal
        isOpen={showReportModal}
        onClose={() => setShowReportModal(false)}
        dept_id={dept_id}
        deptName={deptName}
        sessions={sessions}
        facultyRoster={facultyRoster}
        initialSession={selectedSession}
        initialFaculty={selectedFaculty}
        initialCycle={selectedCycle}
        currentAiSummary={aiSummary}
      />
    </PageTransition>
  );
}
