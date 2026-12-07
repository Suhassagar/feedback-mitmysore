import { useState, useEffect } from "react";
import apiClient from "../../../services/apiClient";
import { ResponsiveContainer, BarChart, Bar, XAxis, YAxis, Tooltip, CartesianGrid, LineChart, Line } from "recharts";
import { 
  Shield, Star, BookOpen, MessageSquare, Plus, Edit, Trash2, Calendar, ArrowLeft, TrendingUp, Layers, FileSpreadsheet, Loader2 
} from "lucide-react";
import { toast } from "react-hot-toast";

import AssignSubjectModal from "./AssignSubjectModal";
import ViewSubjectsModal from "./ViewSubjectsModal";
import FacultyAnalyticsChart from "./FacultyAnalyticsChart";
import EditFacultyModal from "./EditFacultyModal";
import FacultyChatModal from "./FacultyChatModal";
import OverallAnalyticsModal from "./OverallAnalyticsModal";
import { useDepartmentName } from "../../../hooks/useDepartmentName";
import ConfirmModal from "../../../components/ui/ConfirmModal";
import EmptyState from "../../../components/ui/EmptyState";
import FacultyAvatar from "../../../components/ui/FacultyAvatar";
import FacultyQualitativeCard from "../../../components/FacultyQualitativeCard";
import { exportFacultyAppraisalExcel } from "../../../utils/reportExcelEngine";

export default function FacultyProfile({ 
  selectedFaculty, 
  setSelectedFaculty, 
  dept_id, 
  handleDeleteFaculty, 
  loadFaculties 
}) {
  const deptName = useDepartmentName(dept_id);
  const [assignedSubjects, setAssignedSubjects] = useState([]);
  const [facultyAnalytics, setFacultyAnalytics] = useState(null);
  const [facultyNotes, setFacultyNotes] = useState([]);
  const [qualitativeFeedback, setQualitativeFeedback] = useState({ sectionRemarks: [], facultyRemarks: [], privacySummary: null });
  const [cycleTrends, setCycleTrends] = useState(null);
  const [selectedCycle, setSelectedCycle] = useState("all");
  const [isLoadingData, setIsLoadingData] = useState(false);
  const [subjectToRemove, setSubjectToRemove] = useState(null);
  
  const [showAddNoteModal, setShowAddNoteModal] = useState(false);
  const [newNoteText, setNewNoteText] = useState("");
  const [editFaculty, setEditFaculty] = useState(null);
  const [expandedGraphId, setExpandedGraphId] = useState(null);
  const [graphData, setGraphData] = useState([]);
  const [showAssignModal, setShowAssignModal] = useState(false);
  const [departmentCourses, setDepartmentCourses] = useState([]);
  const [assignForm, setAssignForm] = useState({ courseCode: "", sem: "", section: "" });
  const [showViewSubjectsModal, setShowViewSubjectsModal] = useState(false);
  const [showOverallAnalyticsModal, setShowOverallAnalyticsModal] = useState(false);
  const [exportingExcel, setExportingExcel] = useState(false);

  useEffect(() => {
    setSelectedCycle("all");
    setExpandedGraphId(null);
  }, [selectedFaculty?.faculty_id]);

  useEffect(() => {
    if (selectedFaculty) {
      loadFacultyData();
    }
  }, [selectedFaculty?.faculty_id, selectedCycle]);

  const loadFacultyData = async () => {
    setIsLoadingData(true);
    setAssignedSubjects([]);
    setFacultyAnalytics(null);
    setFacultyNotes([]);
    setQualitativeFeedback({ sectionRemarks: [], facultyRemarks: [], privacySummary: null });
    const targetDeptId = dept_id || selectedFaculty.dept_id;
    const cycleSuffix = selectedCycle !== "all" ? `&cycle=${encodeURIComponent(selectedCycle)}` : "";
    const cycleQueryOnly = selectedCycle !== "all" ? `?cycle=${encodeURIComponent(selectedCycle)}` : "";
    try {
      const [res, analyticsRes, trendsRes, notesRes, remarksRes] = await Promise.all([
        apiClient.get(`/faculty/assigned/${encodeURIComponent(selectedFaculty.faculty_id)}?dept=${targetDeptId}${cycleSuffix}`, { withCredentials: true }),
        apiClient.get(`/faculty-analytics/${encodeURIComponent(selectedFaculty.faculty_id)}${cycleQueryOnly}`, { withCredentials: true }),
        apiClient.get(`/faculty-analytics/${encodeURIComponent(selectedFaculty.faculty_id)}/cycle-trends`, { withCredentials: true }).catch(() => ({ data: null })),
        apiClient.get(`/department/notes/${encodeURIComponent(selectedFaculty.faculty_id)}`, { withCredentials: true }),
        targetDeptId
          ? apiClient.get(`/department/remarks/${encodeURIComponent(targetDeptId)}`, {
              params: { faculty_id: selectedFaculty.faculty_id, cycle: selectedCycle },
              withCredentials: true
            }).catch(() => ({ data: {} }))
          : Promise.resolve({ data: {} })
      ]);
      setAssignedSubjects(res.data);
      setFacultyAnalytics(analyticsRes.data);
      setCycleTrends(trendsRes.data);
      setFacultyNotes(notesRes.data);
      setQualitativeFeedback({
        sectionRemarks: remarksRes.data?.sectionRemarks || [],
        facultyRemarks: remarksRes.data?.facultyRemarks || [],
        privacySummary: remarksRes.data?.privacySummary || null
      });
    } catch (err) { 
      toast.error(`Load Error: ${err.message}`); 
    } finally {
      setIsLoadingData(false);
    }
  };

  const handleQuickExportExcel = async () => {
    if (!selectedFaculty) return;
    try {
      setExportingExcel(true);
      await exportFacultyAppraisalExcel({
        facultyProfile: {
          ...selectedFaculty,
          ...(facultyAnalytics?.profile || {}),
          designation: selectedFaculty.position || facultyAnalytics?.profile?.designation || "Faculty",
          dept_name: deptName || selectedFaculty.dept_id
        },
        analytics: facultyAnalytics || {},
        cycleTrends,
        assignedSubjects,
        deptName: deptName || selectedFaculty.dept_id,
        includeCharts: true
      });
      toast.success(`Appraisal Excel for ${selectedFaculty.name} downloaded`);
    } catch (err) {
      console.error("Quick faculty Excel export error:", err);
      toast.error("Failed to generate faculty appraisal Excel");
    } finally {
      setExportingExcel(false);
    }
  };

  const handleRemoveAssignedSubject = (course_code, sem, section) => {
    setSubjectToRemove({ course_code, sem, section });
  };

  const confirmRemoveSubject = async () => {
    if (!subjectToRemove) return;
    try {
      const code = typeof subjectToRemove === 'object' ? subjectToRemove.course_code : subjectToRemove;
      const sem = typeof subjectToRemove === 'object' ? subjectToRemove.sem : null;
      const sec = typeof subjectToRemove === 'object' ? subjectToRemove.section : null;
      let url = `/faculty/assigned/${encodeURIComponent(selectedFaculty.faculty_id)}/${encodeURIComponent(code)}?dept=${encodeURIComponent(dept_id)}`;
      if (sem != null && sec) {
        url += `&sem=${encodeURIComponent(sem)}&section=${encodeURIComponent(sec)}`;
      }
      await apiClient.delete(url, { withCredentials: true });
      toast.success("Assigned subject removed");
      setSubjectToRemove(null);
      loadFacultyData();
    } catch (err) {
      toast.error("Error removing assigned subject");
    }
  };

  const handleAddNote = async () => {
    if (!newNoteText.trim()) return;
    try {
      await apiClient.post(`/department/notes`, {
        faculty_id: selectedFaculty.faculty_id,
        note_text: newNoteText
      }, { withCredentials: true });
      setNewNoteText("");
      const notesRes = await apiClient.get(`/department/notes/${encodeURIComponent(selectedFaculty.faculty_id)}`, { withCredentials: true });
      setFacultyNotes(notesRes.data);
    } catch (err) {
      toast.error("Failed to add note");
    }
  };

  const handleUpdateFaculty = async (updatedData = null) => {
    const target = updatedData || editFaculty;
    if (!target) return;
    try {
      await apiClient.put(`/faculty/${encodeURIComponent(target.faculty_id)}`, {
        name: target.name,
        email: target.email,
        position: target.position,
        dob: target.dob,
        profile_picture_url: target.profile_picture_url
      }, { withCredentials: true });
      
      setSelectedFaculty(target);
      setEditFaculty(null);
      if (loadFaculties) loadFaculties();
      toast.success("Faculty updated successfully!");
    } catch (err) {
      console.error("Error updating faculty:", err);
      toast.error(err.response?.data?.message || "Error updating faculty");
    }
  };

  const fetchDepartmentCourses = async () => {
    try {
      const res = await apiClient.get(`/courses/by-dept/${dept_id}`, { withCredentials: true });
      setDepartmentCourses(res.data);
    } catch (err) { console.error("Error fetching courses", err); }
  };

  const handleToggleGraph = async (course_id, course_code, sem, section) => {
    const graphKey = sem && section ? `${course_code}_${sem}_${section}` : course_code;
    if (expandedGraphId === graphKey) {
      setExpandedGraphId(null);
      return;
    }
    setExpandedGraphId(graphKey);
    setGraphData([]);
    try {
      let url = `/feedback/questions_avg/${encodeURIComponent(selectedFaculty.faculty_id)}/${encodeURIComponent(course_code)}?dept_id=${encodeURIComponent(dept_id)}`;
      if (sem && section) {
        url += `&sem=${encodeURIComponent(sem)}&section=${encodeURIComponent(section)}`;
      }
      if (selectedCycle !== "all") {
        url += `&cycle=${encodeURIComponent(selectedCycle)}`;
      }
      const res = await apiClient.get(url, { withCredentials: true });
      const formattedData = res.data.map(item => ({
        name: `Q${item.question_id}`,
        rating: parseFloat(item.avg_rating),
        question_text: item.question_text,
        question_heading: item.question_heading || "General Feedback"
      }));
      setGraphData(formattedData);
    } catch (err) {
      toast.error("Error loading graph data");
      setExpandedGraphId(null);
    }
  };

  const handleAssignSubmit = async (e) => {
    e.preventDefault();
    try {
      const res = await apiClient.post("/assign-subject", {
        faculty_id: selectedFaculty.faculty_id,
        dept_id,
        course_code: assignForm.courseCode,
        sem: assignForm.sem,
        section: assignForm.section,
      }, { withCredentials: true });
      if (res.data.success) {
        toast.success("Subject assigned successfully");
        setShowAssignModal(false);
        setAssignForm({ courseCode: "", sem: "", section: "" });
        loadFacultyData();
      } else {
        toast.error(res.data?.message || "Assignment failed");
      }
    } catch (err) {
      toast.error(err.response?.data?.message || err.response?.data?.error || "Error assigning subject");
    }
  };

  const liveAvgNum = parseFloat(facultyAnalytics?.avgRating);
  const hasLiveAvg = (facultyAnalytics?.totalFeedback || 0) > 0 && !isNaN(liveAvgNum) && liveAvgNum > 0;
  const displayAvgRating = facultyAnalytics
    ? (hasLiveAvg ? liveAvgNum.toFixed(2) : "N/A")
    : (selectedCycle === "all" && selectedFaculty?.avgRating ? selectedFaculty.avgRating : "...");
  const configuredCyclesCount = cycleTrends?.configuredTotalCycles || 4;
  const visibleCycles = (cycleTrends?.cycles || []).slice(0, configuredCyclesCount);
  const activeCycleMeta = selectedCycle !== "all" ? visibleCycles.find((c) => String(c.cycle) === String(selectedCycle)) : null;

  return (
    <div className="flex-col gap-md" style={{ width: "100%", animation: "fadeIn 0.3s" }}>
      <style>
        {`
          @media (max-width: 640px) {
            .faculty-profile-header-card {
              padding: 20px 16px !important;
              flex-direction: column !important;
              align-items: stretch !important;
            }
            .faculty-header-actions {
              position: static !important;
              align-self: flex-end;
              margin-bottom: 8px;
            }
            .faculty-profile-main {
              flex-direction: column !important;
              align-items: center !important;
              text-align: center !important;
              gap: 16px !important;
            }
            .faculty-badges-wrap {
              justify-content: center !important;
            }
            .faculty-profile-name {
              font-size: 22px !important;
            }
            .faculty-assigned-card {
              padding: 20px 16px !important;
            }
            .faculty-subject-item {
              flex-direction: column !important;
              align-items: flex-start !important;
              gap: 12px !important;
            }
            .faculty-subject-item > div:last-child {
              width: 100%;
              justify-content: flex-end;
            }
          }
        `}
      </style>
      <div style={{ display: "flex", alignItems: "center", gap: "8px", marginBottom: "4px" }}>
        <span 
          onClick={() => setSelectedFaculty(null)} 
          style={{ display: "flex", alignItems: "center", gap: "4px", color: "var(--text-secondary)", fontSize: "13px", fontWeight: "600", cursor: "pointer" }}
          onMouseEnter={(e) => e.currentTarget.style.color = 'var(--primary)'}
          onMouseLeave={(e) => e.currentTarget.style.color = 'var(--text-secondary)'}
        >
          <ArrowLeft size={14} /> Faculty Roster
        </span>
        <span style={{ color: "var(--border-color)" }}>/</span>
        <span style={{ fontSize: "13px", fontWeight: "700", color: "var(--text-primary)" }}>Profile Dashboard</span>
      </div>

      <div className="dash-grid-2-1" style={{ alignItems: "flex-start" }}>
        <div className="flex-col" style={{ gap: "24px" }}>
          
          <div className="card faculty-profile-header-card" style={{ padding: "32px", display: "flex", alignItems: "center", borderRadius: "16px", background: "linear-gradient(to right, #ffffff, #f8fafc)", position: "relative" }}>
            <div className="faculty-header-actions" style={{ position: "absolute", top: "16px", right: "16px", display: "flex", alignItems: "center", gap: "8px" }}>
              <button
                type="button"
                className="btn"
                title="Export Individual Appraisal Excel Workbook (with Graphs)"
                disabled={exportingExcel || isLoadingData}
                onClick={handleQuickExportExcel}
                style={{
                  height: "34px",
                  padding: "0 12px",
                  borderRadius: "999px",
                  display: "inline-flex",
                  alignItems: "center",
                  gap: "6px",
                  border: "1px solid #BBF7D0",
                  background: "#F0FDF4",
                  color: "#15803D",
                  fontSize: "12.5px",
                  fontWeight: "700",
                  cursor: exportingExcel || isLoadingData ? "not-allowed" : "pointer",
                  transition: "all 0.15s ease"
                }}
              >
                {exportingExcel ? <Loader2 size={14} className="spinner" /> : <FileSpreadsheet size={14} />}
                <span>{exportingExcel ? "Exporting..." : "Export Excel"}</span>
              </button>
              <button 
                className="btn" 
                title="Edit Profile"
                style={{ width: "36px", height: "36px", borderRadius: "50%", padding: 0, display: "flex", alignItems: "center", justifyContent: "center", border: "1px solid transparent", background: "transparent", color: "var(--text-secondary)", transition: "all 0.2s" }} 
                onMouseEnter={(e) => { e.currentTarget.style.background = "#f1f5f9"; e.currentTarget.style.color = "var(--primary)"; }}
                onMouseLeave={(e) => { e.currentTarget.style.background = "transparent"; e.currentTarget.style.color = "var(--text-secondary)"; }}
                onClick={() => setEditFaculty(selectedFaculty)}
              >
                <Edit size={16} />
              </button>
              <button 
                className="btn" 
                title="Remove Faculty"
                style={{ width: "36px", height: "36px", borderRadius: "50%", padding: 0, display: "flex", alignItems: "center", justifyContent: "center", border: "1px solid transparent", background: "transparent", color: "var(--text-secondary)", transition: "all 0.2s" }} 
                onMouseEnter={(e) => { e.currentTarget.style.background = "rgba(239, 68, 68, 0.1)"; e.currentTarget.style.color = "var(--red)"; }} 
                onMouseLeave={(e) => { e.currentTarget.style.background = "transparent"; e.currentTarget.style.color = "var(--text-secondary)"; }} 
                onClick={() => { handleDeleteFaculty(selectedFaculty.faculty_id); setSelectedFaculty(null); }}
              >
                <Trash2 size={16} />
              </button>
            </div>

            <div className="faculty-profile-main" style={{ display: "flex", alignItems: "center", gap: "24px" }}>
              <div style={{ position: "relative", width: "100px", height: "100px", flexShrink: 0, borderRadius: "50%", background: "#fff", padding: "4px", boxShadow: "0 8px 24px var(--focus-ring)", display: "flex", alignItems: "center", justifyContent: "center" }}>
                <FacultyAvatar 
                  name={selectedFaculty.name}
                  photoUrl={selectedFaculty.profile_picture_url || facultyAnalytics?.profile?.profile_picture_url}
                  size={92}
                  showBadge={true}
                />
              </div>

              <div>
                <h2 className="faculty-profile-name" style={{ margin: "0 0 8px 0", fontSize: "28px", fontWeight: "800", color: "var(--text-primary)" }}>{selectedFaculty.name}</h2>
                <div className="faculty-badges-wrap" style={{ display: "flex", gap: "12px", alignItems: "center", flexWrap: "wrap" }}>
                  <span style={{ background: "#F3E8FF", color: "#7E22CE", padding: "4px 12px", borderRadius: "6px", fontSize: "13px", fontWeight: "600" }}>
                    {selectedFaculty.position || "None"}
                  </span>
                  <span style={{ background: "var(--bg-light)", border: "1px solid var(--border-color)", color: "var(--primary)", padding: "4px 12px", borderRadius: "6px", fontSize: "13px", fontWeight: "600" }}>
                    <Shield size={12} style={{ display: "inline", marginRight: "4px" }} /> ID: {selectedFaculty.faculty_id}
                  </span>
                  <span style={{ color: "var(--text-secondary)", fontSize: "14px", fontWeight: "500", display: "flex", alignItems: "center", gap: "4px" }}>
                    <MessageSquare size={14} /> {selectedFaculty.email}
                  </span>
                </div>
              </div>
            </div>
          </div>

          {/* Cycle Filter Bar */}
          <div className="card" style={{ padding: "14px 20px", borderRadius: "14px", display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "12px" }}>
            <div style={{ display: "flex", alignItems: "center", gap: "8px", fontSize: "13px", fontWeight: "700", color: "var(--navy)" }}>
              <Layers size={16} color="var(--primary)" />
              <span>Evaluation Cycle Filter:</span>
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
              <button
                type="button"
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
                All Cycles {cycleTrends?.summary?.overall_avg > 0 ? `(${Number(cycleTrends.summary.overall_avg).toFixed(2)})` : ""}
              </button>
              {visibleCycles.map((c) => {
                const active = String(selectedCycle) === String(c.cycle);
                return (
                  <button
                    key={c.cycle}
                    type="button"
                    onClick={() => setSelectedCycle(String(c.cycle))}
                    style={{
                      padding: "6px 13px",
                      borderRadius: "999px",
                      fontSize: "12.5px",
                      fontWeight: "700",
                      cursor: "pointer",
                      border: active ? "1px solid var(--primary)" : "1px solid #CBD5E1",
                      background: active ? "var(--primary)" : "#F8FAFC",
                      color: active ? "#fff" : "#475569",
                      display: "inline-flex",
                      alignItems: "center",
                      gap: "6px"
                    }}
                  >
                    <span>C{c.cycle}: {c.name}</span>
                    {c.has_data && (
                      <span style={{
                        fontSize: "11px",
                        padding: "1px 6px",
                        borderRadius: "999px",
                        background: active ? "rgba(255,255,255,0.2)" : "#E2E8F0",
                        color: active ? "#fff" : "#0F172A"
                      }}>
                        {Number(c.avg_rating).toFixed(2)}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="dash-grid-4">
            <div 
              className="card flex-col hoverable" 
              style={{ padding: "16px", gap: "12px", borderRadius: "16px", cursor: "pointer" }}
              onClick={() => setShowOverallAnalyticsModal(true)}
            >
              <div style={{ background: "var(--focus-ring)", width: "36px", height: "36px", borderRadius: "10px", display: "flex", alignItems: "center", justifyContent: "center" }}>
                <Star size={18} color="var(--primary)" />
              </div>
              <div>
                <div style={{ fontSize: "12px", color: "var(--text-secondary)", fontWeight: "600", marginBottom: "4px" }}>
                  {activeCycleMeta ? `${activeCycleMeta.name} Rating` : "Average Rating"}
                </div>
                <div style={{ display: "flex", alignItems: "baseline", gap: "6px", justifyContent: "space-between" }}>
                  <div style={{ display: "flex", alignItems: "baseline", gap: "6px" }}>
                    <div style={{ fontSize: "22px", fontWeight: "800", color: "var(--text-primary)", lineHeight: "1" }}>{displayAvgRating}</div>
                    {displayAvgRating !== "N/A" && displayAvgRating !== "..." && (
                      <div style={{ fontSize: "12px", color: "var(--text-secondary)", fontWeight: "500" }}>/ 5</div>
                    )}
                  </div>
                  <div style={{ fontSize: "11px", color: "var(--primary)", fontWeight: "600" }}>View Breakdown →</div>
                </div>
              </div>
            </div>

            <div className="card flex-col hoverable" style={{ padding: "16px", gap: "12px", borderRadius: "16px" }}>
              <div style={{ background: "rgba(16, 185, 129, 0.1)", width: "36px", height: "36px", borderRadius: "10px", display: "flex", alignItems: "center", justifyContent: "center" }}>
                <BookOpen size={18} color="#10B981" />
              </div>
              <div>
                <div style={{ fontSize: "12px", color: "var(--text-secondary)", fontWeight: "600", marginBottom: "4px" }}>Assigned Subjects</div>
                <div style={{ display: "flex", alignItems: "baseline", gap: "6px", justifyContent: "space-between" }}>
                  <div style={{ fontSize: "22px", fontWeight: "800", color: "var(--text-primary)", lineHeight: "1" }}>{assignedSubjects.length}</div>
                  <div style={{ fontSize: "11px", color: "var(--primary)", fontWeight: "600", cursor: "pointer" }} onClick={() => setShowViewSubjectsModal(true)}>View subjects →</div>
                </div>
              </div>
            </div>

            <div 
              className="card flex-col hoverable" 
              style={{ padding: "16px", gap: "12px", borderRadius: "16px", cursor: "pointer" }}
              onClick={() => setShowAddNoteModal(true)}
            >
              <div style={{ background: "rgba(59, 130, 246, 0.1)", width: "36px", height: "36px", borderRadius: "10px", display: "flex", alignItems: "center", justifyContent: "center" }}>
                <MessageSquare size={18} color="#3B82F6" />
              </div>
              <div>
                <div style={{ fontSize: "12px", color: "#3B82F6", fontWeight: "700", marginBottom: "4px" }}>Quick Action</div>
                <div style={{ display: "flex", alignItems: "baseline", gap: "6px", justifyContent: "space-between" }}>
                  <div style={{ fontSize: "16px", fontWeight: "800", color: "var(--text-primary)", lineHeight: "1" }}>Message Faculty</div>
                </div>
              </div>
            </div>

            <div 
              className="card flex-col hoverable" 
              style={{ padding: "16px", gap: "12px", borderRadius: "16px", cursor: "pointer" }}
              onClick={() => { setShowAssignModal(true); fetchDepartmentCourses(); }}
            >
              <div style={{ background: "var(--bg-light)", width: "36px", height: "36px", borderRadius: "10px", display: "flex", alignItems: "center", justifyContent: "center" }}>
                <Plus size={18} color="var(--primary)" />
              </div>
              <div>
                <div style={{ fontSize: "12px", color: "var(--primary)", fontWeight: "700", marginBottom: "4px" }}>Quick Action</div>
                <div style={{ display: "flex", alignItems: "baseline", gap: "6px", justifyContent: "space-between" }}>
                  <div style={{ fontSize: "16px", fontWeight: "800", color: "var(--text-primary)", lineHeight: "1" }}>Assign Subject</div>
                </div>
              </div>
            </div>
          </div>

          {/* Cycle-Wise Rating Progression Card */}
          {visibleCycles.length > 0 && (
            <div className="card" style={{ padding: "24px", borderRadius: "16px" }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "10px", marginBottom: "18px" }}>
                <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
                  <TrendingUp size={18} color="var(--primary)" />
                  <div>
                    <h3 style={{ margin: 0, fontSize: "17px", fontWeight: "700" }}>Cycle-Wise Rating Progression</h3>
                    <p style={{ margin: "2px 0 0 0", color: "var(--text-secondary)", fontSize: "12.5px" }}>
                      Click any cycle card to filter subject, question, and qualitative analytics by cycle.
                    </p>
                  </div>
                </div>
                {cycleTrends?.summary?.active_cycles_count >= 2 && (
                  <span style={{
                    padding: "4px 10px",
                    borderRadius: "999px",
                    fontSize: "12px",
                    fontWeight: "700",
                    background: cycleTrends.summary.net_improvement >= 0 ? "#ECFDF5" : "#FEF2F2",
                    color: cycleTrends.summary.net_improvement >= 0 ? "#047857" : "#B91C1C"
                  }}>
                    Net Change: {cycleTrends.summary.net_improvement >= 0 ? "+" : ""}{cycleTrends.summary.net_improvement}
                  </span>
                )}
              </div>

              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: "12px", marginBottom: (cycleTrends?.trendline || []).length >= 2 ? "18px" : "0" }}>
                {visibleCycles.map((c, idx, arr) => {
                  const isActive = String(selectedCycle) === String(c.cycle);
                  const prevActive = arr.slice(0, idx).reverse().find((p) => p.has_data);
                  const delta = c.has_data && prevActive ? Number((c.avg_rating - prevActive.avg_rating).toFixed(2)) : null;

                  return (
                    <div
                      key={c.cycle}
                      onClick={() => setSelectedCycle(isActive ? "all" : String(c.cycle))}
                      style={{
                        padding: "14px",
                        borderRadius: "12px",
                        border: isActive ? "2px solid var(--primary)" : "1px solid #E2E8F0",
                        background: isActive ? "#EFF6FF" : "#F8FAFC",
                        cursor: "pointer",
                        transition: "all 0.15s"
                      }}
                    >
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "6px" }}>
                        <span style={{ fontSize: "11px", fontWeight: "800", color: "#475569", textTransform: "uppercase" }}>
                          Cycle {c.cycle}
                        </span>
                        {delta !== null && (
                          <span style={{
                            fontSize: "10.5px",
                            fontWeight: "800",
                            padding: "2px 6px",
                            borderRadius: "999px",
                            background: delta >= 0 ? "#DCFCE7" : "#FEE2E2",
                            color: delta >= 0 ? "#166534" : "#B91C1C"
                          }}>
                            {delta >= 0 ? "+" : ""}{delta}
                          </span>
                        )}
                      </div>
                      <div style={{ fontSize: "12.5px", fontWeight: "700", color: "var(--navy)", marginBottom: "6px" }}>{c.name}</div>
                      <div style={{ fontSize: "20px", fontWeight: "800", color: c.has_data ? "var(--text-primary)" : "#94A3B8" }}>
                        {c.has_data ? `${Number(c.avg_rating).toFixed(2)} / 5` : "N/A"}
                      </div>
                      <div style={{ fontSize: "11px", color: "#64748B", marginTop: "3px" }}>
                        {c.total_feedback} rating{c.total_feedback === 1 ? "" : "s"}
                      </div>
                    </div>
                  );
                })}
              </div>

              {(cycleTrends?.trendline || []).length >= 2 && (
                <div style={{ width: "100%", height: "160px" }}>
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart data={cycleTrends.trendline} margin={{ top: 10, right: 20, left: -15, bottom: 0 }}>
                      <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#E2E8F0" />
                      <XAxis dataKey="cycle" axisLine={false} tickLine={false} tick={{ fontSize: 12, fill: "#64748B" }} />
                      <YAxis domain={[0, 5]} axisLine={false} tickLine={false} tick={{ fontSize: 12, fill: "#64748B" }} />
                      <Tooltip
                        contentStyle={{ borderRadius: "8px", border: "none", boxShadow: "0 4px 6px -1px rgba(0,0,0,0.1)" }}
                        formatter={(val) => [`${Number(val).toFixed(2)} / 5.00`, "Cycle Avg"]}
                      />
                      <Line type="monotone" dataKey="rating" stroke="#1E3A8A" strokeWidth={3} dot={{ r: 5, fill: "#D97706", stroke: "#fff", strokeWidth: 2 }} activeDot={{ r: 7 }} />
                    </LineChart>
                  </ResponsiveContainer>
                </div>
              )}
            </div>
          )}

          <div className="card faculty-assigned-card" style={{ padding: "32px", borderRadius: "16px" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "24px" }}>
              <div>
                <h3 style={{ margin: 0, fontSize: "18px", fontWeight: "700" }}>Assigned Subject Feedback</h3>
                <p style={{ margin: "4px 0 0 0", color: "var(--text-secondary)", fontSize: "13px" }}>Individual question-wise feedback for assigned subjects.</p>
              </div>
            </div>

            {assignedSubjects.some(s => s.avg_rating != null && parseFloat(s.avg_rating) > 0) && (
              <div style={{ width: "100%", height: "200px", marginBottom: "24px" }}>
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={assignedSubjects.filter(s => s.avg_rating != null && parseFloat(s.avg_rating) > 0)} margin={{ top: 10, right: 10, left: -20, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#E2E8F0" />
                    <XAxis dataKey="course_code" axisLine={false} tickLine={false} tick={{ fontSize: 12, fill: "#64748B" }} dy={10} />
                    <YAxis domain={[0, 5]} axisLine={false} tickLine={false} tick={{ fontSize: 12, fill: "#64748B" }} />
                    <Tooltip 
                      cursor={{ fill: '#F1F5F9' }}
                      contentStyle={{ borderRadius: '8px', border: 'none', boxShadow: '0 4px 6px -1px rgba(0, 0, 0, 0.1)' }}
                      itemStyle={{ color: '#0F172A', fontWeight: 600 }}
                      formatter={(value) => [parseFloat(value).toFixed(2), 'Average Rating']}
                    />
                    <Bar dataKey="avg_rating" fill="#0F172A" radius={[4, 4, 0, 0]} barSize={40} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}
            
            {isLoadingData ? (
              <div className="flex-col" style={{ gap: "12px" }}>
                {[1, 2].map((i) => (
                  <div key={i} className="skeleton" style={{ height: "68px", borderRadius: "12px", width: "100%" }} />
                ))}
              </div>
            ) : assignedSubjects.length === 0 ? (
              <EmptyState
                icon={BookOpen}
                title="No Subjects Assigned"
                description="This faculty member does not have any active course allocations for this department."
                actionText="Assign Subject"
                onAction={() => { setShowAssignModal(true); fetchDepartmentCourses(); }}
                compact
              />
            ) : (
              <div className="flex-col" style={{ gap: "12px" }}>
                {assignedSubjects.map((sub, idx) => {
                  const subRatingNum = parseFloat(sub.avg_rating);
                  const hasSubRating = sub.avg_rating != null && !isNaN(subRatingNum) && subRatingNum > 0;
                  return (
                  <div key={idx} className="flex-col" style={{ border: "1px solid var(--border-color)", background: "#fff", borderRadius: "12px", overflow: "hidden" }}>
                    <div 
                      className={`hoverable faculty-subject-item ${hasSubRating ? 'clickable-card' : ''}`} 
                      style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "16px 20px", position: "relative", cursor: hasSubRating ? "pointer" : "default" }}
                      onClick={() => {
                        if (hasSubRating) handleToggleGraph(sub.course_id, sub.course_code, sub.sem, sub.section);
                      }}
                    >
                      <div style={{ position: "absolute", left: 0, top: 0, bottom: 0, width: "4px", background: "var(--primary)" }}></div>
                      
                      <div style={{ display: "flex", alignItems: "center", gap: "16px" }}>
                        <div style={{ background: "var(--focus-ring)", padding: "10px", borderRadius: "8px" }}>
                          <BookOpen size={18} color="var(--primary)" />
                        </div>
                        <div>
                          <h4 style={{ margin: "0 0 4px 0", fontSize: "16px", color: "var(--text-primary)", fontWeight: "700" }}>{sub.course_name}</h4>
                          <div style={{ display: "flex", gap: "12px", fontSize: "12px", color: "var(--text-secondary)", fontWeight: "500" }}>
                            <span style={{ color: "var(--primary)", fontWeight: "700" }}>{sub.course_code}</span>
                            <span>•</span>
                            <span>Sem {sub.sem}</span>
                            <span>•</span>
                            <span>Sec {sub.section}</span>
                          </div>
                        </div>
                      </div>

                      <div style={{ display: "flex", alignItems: "center", gap: "24px" }}>
                        <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
                          <Star size={18} color="#F59E0B" fill={hasSubRating ? "#F59E0B" : "none"} />
                          <span style={{ fontSize: "16px", fontWeight: "800", color: hasSubRating ? "var(--text-primary)" : "#94A3B8" }}>
                            {hasSubRating ? subRatingNum.toFixed(2) : "N/A"}
                          </span>
                        </div>
                      </div>
                    </div>
                  </div>
                  );
                })}
              </div>
            )}
          </div>

          <div className="card" style={{ padding: "32px", borderRadius: "16px", marginTop: "24px" }}>
            <div style={{ marginBottom: "20px" }}>
              <h3 style={{ margin: 0, fontSize: "18px", fontWeight: "700" }}>Qualitative Student Feedback (HOD Only)</h3>
              <p style={{ margin: "4px 0 0 0", color: "var(--text-secondary)", fontSize: "13px" }}>
                PII-masked section triggers and overall student observations across evaluation cycles.
              </p>
            </div>
            <FacultyQualitativeCard
              mode="both"
              showFacultyHeader={false}
              sectionRemarks={qualitativeFeedback.sectionRemarks}
              facultyRemarks={qualitativeFeedback.facultyRemarks}
              privacySummary={qualitativeFeedback.privacySummary}
              loading={isLoadingData}
            />
          </div>
        </div>

        <div className="flex-col" style={{ gap: "24px" }}>
          <div className="card" style={{ padding: "24px", borderRadius: "16px" }}>
            <h3 style={{ margin: "0 0 20px 0", fontSize: "18px", color: '#0F172A', fontWeight: "700" }}>Faculty Information</h3>
            <div className="flex-col" style={{ gap: "20px", fontSize: "14px" }}>
              <div style={{ display: "flex", justifyContent: "space-between", gap: "16px" }}>
                <span style={{ color: "#64748B", flexShrink: 0 }}>Faculty ID</span>
                <span style={{ fontWeight: "600", color: "#0F172A", textAlign: "right", wordBreak: "break-word" }}>{selectedFaculty.faculty_id}</span>
              </div>
              <div style={{ display: "flex", justifyContent: "space-between", gap: "16px" }}>
                <span style={{ color: "#64748B", flexShrink: 0 }}>Email</span>
                <span style={{ fontWeight: "600", color: "#0F172A", textAlign: "right", wordBreak: "break-word" }}>{selectedFaculty.email}</span>
              </div>
              <div style={{ display: "flex", justifyContent: "space-between", gap: "16px" }}>
                <span style={{ color: "#64748B", flexShrink: 0 }}>Department</span>
                <span style={{ fontWeight: "600", color: "#0F172A", textAlign: "right", wordBreak: "break-word" }}>{facultyAnalytics?.profile?.dept_name || deptName || dept_id}</span>
              </div>
              <div style={{ display: "flex", justifyContent: "space-between", gap: "16px" }}>
                <span style={{ color: "#64748B", flexShrink: 0 }}>Designation</span>
                <span style={{ fontWeight: "600", color: "#0F172A", textAlign: "right", wordBreak: "break-word" }}>{selectedFaculty.position || "None"}</span>
              </div>
              <div style={{ display: "flex", justifyContent: "space-between", gap: "16px" }}>
                <span style={{ color: "#64748B", flexShrink: 0 }}>Date of Birth</span>
                <span style={{ fontWeight: "600", color: "#0F172A", textAlign: "right" }}>
                  {selectedFaculty.dob ? new Date(selectedFaculty.dob).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : "Not Provided"}
                </span>
              </div>
              <div style={{ display: "flex", justifyContent: "space-between", gap: "16px" }}>
                <span style={{ color: "#64748B", flexShrink: 0 }}>Joining Date</span>
                <span style={{ fontWeight: "600", color: "#0F172A", textAlign: "right" }}>
                  {selectedFaculty.joining_date ? new Date(selectedFaculty.joining_date).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : "Not Provided"}
                </span>
              </div>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginTop: "4px" }}>
                <span style={{ color: "#64748B", flexShrink: 0 }}>Status</span>
                <span style={{ background: "#ECFDF5", color: "#10B981", padding: "6px 12px", borderRadius: "6px", fontWeight: "700", fontSize: "12px" }}>Active</span>
              </div>
            </div>
          </div>

          <div className="card" style={{ padding: "24px", borderRadius: "16px" }}>
            <h3 style={{ margin: "0 0 20px 0", fontSize: "16px", fontWeight: "700" }}>Performance Snapshot</h3>
            <div style={{ display: "flex", alignItems: "center", gap: "24px", marginBottom: "24px" }}>
              <div style={{ width: "80px", height: "80px", borderRadius: "50%", border: "8px solid #f1f5f9", borderTopColor: "#10B981", borderRightColor: "var(--primary)" }}></div>
              <div className="flex-col" style={{ gap: "8px", fontSize: "12px", flex: 1 }}>
                <div style={{ display: "flex", justifyContent: "space-between" }}><span style={{ display: "flex", alignItems: "center", gap: "6px" }}><div style={{ width: "8px", height: "8px", borderRadius: "50%", background: "#10B981" }}></div> Excellent</span> <b>{facultyAnalytics && facultyAnalytics.totalFeedback ? Math.round(((facultyAnalytics.distribution?.excellent || 0) / facultyAnalytics.totalFeedback) * 100) : 0}%</b></div>
                <div style={{ display: "flex", justifyContent: "space-between" }}><span style={{ display: "flex", alignItems: "center", gap: "6px" }}><div style={{ width: "8px", height: "8px", borderRadius: "50%", background: "var(--primary)" }}></div> Good</span> <b>{facultyAnalytics && facultyAnalytics.totalFeedback ? Math.round(((facultyAnalytics.distribution?.good || 0) / facultyAnalytics.totalFeedback) * 100) : 0}%</b></div>
                <div style={{ display: "flex", justifyContent: "space-between" }}><span style={{ display: "flex", alignItems: "center", gap: "6px" }}><div style={{ width: "8px", height: "8px", borderRadius: "50%", background: "#F59E0B" }}></div> Average</span> <b>{facultyAnalytics && facultyAnalytics.totalFeedback ? Math.round(((facultyAnalytics.distribution?.average || 0) / facultyAnalytics.totalFeedback) * 100) : 0}%</b></div>
                <div style={{ display: "flex", justifyContent: "space-between" }}><span style={{ display: "flex", alignItems: "center", gap: "6px" }}><div style={{ width: "8px", height: "8px", borderRadius: "50%", background: "#EF4444" }}></div> Poor</span> <b>{facultyAnalytics && facultyAnalytics.totalFeedback ? Math.round(((facultyAnalytics.distribution?.poor || 0) / facultyAnalytics.totalFeedback) * 100) : 0}%</b></div>
              </div>
            </div>
          </div>

          <div className="card" style={{ padding: "24px", borderRadius: "16px" }}>
            <h3 style={{ margin: "0 0 20px 0", fontSize: "16px", fontWeight: "700" }}>Recent Activity</h3>
            <div className="flex-col" style={{ gap: "20px" }}>
              <div style={{ display: "flex", gap: "16px" }}>
                <div style={{ background: "var(--focus-ring)", width: "32px", height: "32px", borderRadius: "50%", display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}><Calendar size={14} color="var(--primary)" /></div>
                <div>
                  <div style={{ fontSize: "14px", fontWeight: "600", color: "var(--text-primary)" }}>
                    {facultyAnalytics?.activeSessionsCount > 0 ? `${facultyAnalytics.activeSessionsCount} active sessions` : 'No active sessions'}
                  </div>
                  <div style={{ fontSize: "12px", color: "var(--text-secondary)" }}>
                    {facultyAnalytics?.activeSessionsCount > 0 ? 'Feedback sessions are currently running' : 'No feedback sessions are currently running'}
                  </div>
                </div>
              </div>
              <div style={{ display: "flex", gap: "16px" }}>
                <div style={{ background: "rgba(16, 185, 129, 0.1)", width: "32px", height: "32px", borderRadius: "50%", display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}><BookOpen size={14} color="#10B981" /></div>
                <div>
                  <div style={{ fontSize: "14px", fontWeight: "600", color: "var(--text-primary)" }}>Subjects assigned</div>
                  <div style={{ fontSize: "12px", color: "var(--text-secondary)" }}>{assignedSubjects.length} subjects assigned</div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
      
      <AssignSubjectModal 
        selectedFaculty={selectedFaculty}
        showAssignModal={showAssignModal}
        setShowAssignModal={setShowAssignModal}
        departmentCourses={departmentCourses}
        assignForm={assignForm}
        setAssignForm={setAssignForm}
        handleAssignSubmit={handleAssignSubmit}
      />
      
      <ViewSubjectsModal
        selectedFaculty={selectedFaculty}
        showViewSubjectsModal={showViewSubjectsModal}
        setShowViewSubjectsModal={setShowViewSubjectsModal}
        assignedSubjects={assignedSubjects}
        handleRemoveAssignedSubject={handleRemoveAssignedSubject}
      />

      <FacultyAnalyticsChart 
        expandedGraphId={expandedGraphId}
        setExpandedGraphId={setExpandedGraphId}
        graphData={graphData}
        selectedCycle={selectedCycle}
      />

      <EditFacultyModal
        editFaculty={editFaculty}
        setEditFaculty={setEditFaculty}
        handleUpdateFaculty={handleUpdateFaculty}
      />

      <FacultyChatModal 
        showAddNoteModal={showAddNoteModal}
        setShowAddNoteModal={setShowAddNoteModal}
        selectedFaculty={selectedFaculty}
        facultyNotes={facultyNotes}
        newNoteText={newNoteText}
        setNewNoteText={setNewNoteText}
        handleAddNote={handleAddNote}
      />

      <OverallAnalyticsModal 
        showOverallAnalyticsModal={showOverallAnalyticsModal}
        setShowOverallAnalyticsModal={setShowOverallAnalyticsModal}
        selectedFaculty={selectedFaculty}
        facultyAnalytics={facultyAnalytics}
        selectedCycle={selectedCycle}
      />

      <ConfirmModal
        isOpen={!!subjectToRemove}
        title="Remove Assigned Subject"
        message={`Are you sure you want to unassign subject ${subjectToRemove} from ${selectedFaculty?.name}?`}
        confirmText="Remove Subject"
        isDestructive={true}
        onConfirm={confirmRemoveSubject}
        onClose={() => setSubjectToRemove(null)}
      />

    </div>
  );
}
