import { useState, useEffect, useMemo, useCallback } from "react";
import { useParams } from "react-router-dom";
import apiClient from "../services/apiClient";
import { fetchWithCache, getCachedData, invalidateCache } from "../services/queryCache";
import { useDebounce } from "../hooks/useDebounce";
import PaginationControls from "../components/ui/PaginationControls";
import { toast } from "react-hot-toast";
import PageTransition from "../components/PageTransition";
import { 
  ArrowLeft, Upload, Trash2, Plus, Search, Mail, 
  Users, Filter, GraduationCap, X, Edit2, History, RotateCcw, Award, ArrowUpRight
} from "lucide-react";
import BulkUploadModal from "../components/BulkUploadModal";
import EditStudentModal from "../components/EditStudentModal";
import PromoteStudentsModal from "../components/PromoteStudentsModal";
import { useDepartmentName } from "../hooks/useDepartmentName";
import ConfirmModal from "../components/ui/ConfirmModal";
import EmptyState from "../components/ui/EmptyState";

const PAGE_SIZE = 15;

function ManageStudents() {
  const { dept_id } = useParams();
  const deptName = useDepartmentName(dept_id);
  const cleanDept = String(dept_id || "").toUpperCase();

  const [students, setStudents] = useState([]);
  const [loading, setLoading] = useState(true);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [totalCount, setTotalCount] = useState(0);
  const [summary, setSummary] = useState({
    semCounts: {},
    sectionsBySem: {},
    sections: [],
    activeTotal: 0,
    graduatedTotal: 0
  });
  const [showBulkModal, setShowBulkModal] = useState(false);
  
  // Single student form states
  const [newStudentUsn, setNewStudentUsn] = useState("");
  const [newStudentName, setNewStudentName] = useState("");
  const [newStudentEmail, setNewStudentEmail] = useState("");
  const [newStudentSection, setNewStudentSection] = useState("");
  const [formErrors, setFormErrors] = useState({});
  
  // Destructive Action Modal State (UIUX-008)
  const [deleteTarget, setDeleteTarget] = useState(null); // { type: 'single', usn, name } | { type: 'bulk', count }
  const [isDeleting, setIsDeleting] = useState(false);

  // Edit Student Modal State
  const [editingStudent, setEditingStudent] = useState(null);

  // Promotion, Alumni & History States
  const [graduatedStudents, setGraduatedStudents] = useState([]);
  const [loadingAlumni, setLoadingAlumni] = useState(false);
  const [alumniPage, setAlumniPage] = useState(1);
  const [alumniTotalPages, setAlumniTotalPages] = useState(1);
  const [alumniTotalCount, setAlumniTotalCount] = useState(0);
  const [showAlumniView, setShowAlumniView] = useState(false);
  const [alumniSearch, setAlumniSearch] = useState("");
  const debouncedAlumniSearch = useDebounce(alumniSearch, 350);
  const [promoteModalConfig, setPromoteModalConfig] = useState(null);
  const [showPromotionHistory, setShowPromotionHistory] = useState(false);
  const [promotionHistory, setPromotionHistory] = useState([]);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [revertTarget, setRevertTarget] = useState(null);
  const [isReverting, setIsReverting] = useState(false);

  // Navigation & filtering states
  const [selectedSem, setSelectedSem] = useState(null);
  const [selectedStudents, setSelectedStudents] = useState([]);
  const [searchTerm, setSearchTerm] = useState("");
  const debouncedSearchTerm = useDebounce(searchTerm, 350);
  const [selectedSectionFilter, setSelectedSectionFilter] = useState("all");

  const invalidateDeptStudentCaches = useCallback(() => {
    invalidateCache(`students:${cleanDept}:`);
    invalidateCache(`analytics:${cleanDept}`);
    invalidateCache("admin:");
  }, [cleanDept]);

  // Reset cross-page selection, page, and filters when changing semester
  useEffect(() => {
    setSelectedStudents([]);
    setSearchTerm("");
    setSelectedSectionFilter("all");
    setPage(1);
    setFormErrors({});
  }, [selectedSem]);

  useEffect(() => {
    setPage(1);
  }, [selectedSectionFilter, debouncedSearchTerm]);

  useEffect(() => {
    setAlumniPage(1);
  }, [debouncedAlumniSearch, showAlumniView]);

  const fetchStudents = useCallback(async (force = false) => {
    if (showAlumniView) return;
    const params = new URLSearchParams();
    params.append("enrollment_status", "active");
    params.append("page", selectedSem ? page : 1);
    params.append("limit", PAGE_SIZE);
    params.append("include_summary", "true");
    if (selectedSem) params.append("sem", selectedSem);
    if (selectedSem && selectedSectionFilter !== "all") params.append("section", selectedSectionFilter);
    if (selectedSem && debouncedSearchTerm.trim()) params.append("search", debouncedSearchTerm.trim());

    const queryStr = params.toString();
    const cacheKey = `students:${cleanDept}:${queryStr}`;

    try {
      if (force || !getCachedData(cacheKey)) {
        setLoading(true);
      }
      const payload = await fetchWithCache(
        cacheKey,
        async () => {
          const res = await apiClient.get(`/students/${dept_id}?${queryStr}`, { withCredentials: true });
          return res.data;
        },
        { force }
      );

      if (payload?.data) {
        setStudents(payload.data);
        setTotalPages(payload.pagination?.totalPages || 1);
        setTotalCount(payload.pagination?.total || 0);
        if (payload.summary) {
          setSummary(payload.summary);
        }
      } else if (Array.isArray(payload)) {
        setStudents(payload);
        setTotalPages(1);
        setTotalCount(payload.length);
      }
    } catch (err) {
      console.error(err);
      toast.error("Failed to load students");
    } finally {
      setLoading(false);
    }
  }, [dept_id, cleanDept, showAlumniView, selectedSem, page, selectedSectionFilter, debouncedSearchTerm]);

  const fetchGraduatedStudents = useCallback(async (force = false) => {
    if (!showAlumniView) return;
    const params = new URLSearchParams();
    params.append("enrollment_status", "graduated");
    params.append("page", alumniPage);
    params.append("limit", PAGE_SIZE);
    if (debouncedAlumniSearch.trim()) params.append("search", debouncedAlumniSearch.trim());

    const queryStr = params.toString();
    const cacheKey = `students:${cleanDept}:${queryStr}`;

    try {
      if (force || !getCachedData(cacheKey)) {
        setLoadingAlumni(true);
      }
      const payload = await fetchWithCache(
        cacheKey,
        async () => {
          const res = await apiClient.get(`/students/${dept_id}?${queryStr}`, { withCredentials: true });
          return res.data;
        },
        { force }
      );
      if (payload?.data) {
        setGraduatedStudents(payload.data);
        setAlumniTotalPages(payload.pagination?.totalPages || 1);
        setAlumniTotalCount(payload.pagination?.total || 0);
      } else if (Array.isArray(payload)) {
        setGraduatedStudents(payload);
        setAlumniTotalPages(1);
        setAlumniTotalCount(payload.length);
      }
    } catch (err) {
      console.error(err);
      toast.error("Failed to load graduated alumni");
    } finally {
      setLoadingAlumni(false);
    }
  }, [dept_id, cleanDept, showAlumniView, alumniPage, debouncedAlumniSearch]);

  useEffect(() => {
    fetchStudents();
  }, [fetchStudents]);

  useEffect(() => {
    fetchGraduatedStudents();
  }, [fetchGraduatedStudents]);

  const openPromotionHistory = async () => {
    setShowPromotionHistory(true);
    try {
      setLoadingHistory(true);
      const res = await apiClient.get(`/students/promotions/${dept_id}`, { withCredentials: true });
      setPromotionHistory(Array.isArray(res.data) ? res.data : []);
    } catch {
      toast.error("Failed to load promotion history");
    } finally {
      setLoadingHistory(false);
    }
  };

  const confirmRevertPromotion = async () => {
    if (!revertTarget) return;
    try {
      setIsReverting(true);
      const res = await apiClient.post(
        `/students/promotions/${revertTarget.promotion_id}/revert`,
        {},
        { withCredentials: true }
      );
      toast.success(res.data?.message || "Promotion reverted successfully");
      setRevertTarget(null);
      invalidateDeptStudentCaches();
      fetchStudents(true);
      if (showPromotionHistory) {
        const histRes = await apiClient.get(`/students/promotions/${dept_id}`, { withCredentials: true });
        setPromotionHistory(Array.isArray(histRes.data) ? histRes.data : []);
      }
    } catch (err) {
      toast.error(err.response?.data?.error || "Failed to revert promotion");
    } finally {
      setIsReverting(false);
    }
  };

  const validateStudentForm = () => {
    const errors = {};
    if (!newStudentUsn.trim()) errors.usn = "USN is required";
    if (!newStudentSection.trim()) errors.section = "Section is required";
    if (!newStudentName.trim()) errors.name = "Full name is required";
    setFormErrors(errors);
    return Object.keys(errors).length === 0;
  };

  const handleAddSingleStudent = async () => {
    if (!validateStudentForm()) {
      return toast.error("Please fill in the required fields highlighted in red");
    }
    
    try {
      const payload = {
        dept_id,
        students: [{
          usn: newStudentUsn.trim().toUpperCase(),
          name: newStudentName.trim(),
          email: (newStudentEmail && newStudentEmail.trim()) ? newStudentEmail.trim().toLowerCase() : null,
          sem: parseInt(selectedSem, 10),
          section: newStudentSection.trim().toUpperCase(),
          dept_id
        }]
      };
      
      try {
        await apiClient.post(`/students/bulk`, payload, { withCredentials: true });
      } catch (err) {
        await apiClient.post(`/upload-students`, payload, { withCredentials: true });
      }

      toast.success("Student added successfully");
      setNewStudentUsn("");
      setNewStudentName("");
      setNewStudentEmail("");
      setNewStudentSection("");
      setFormErrors({});
      invalidateDeptStudentCaches();
      fetchStudents(true);
    } catch (err) {
      console.error(err);
      toast.error(err.response?.data?.error || "Error adding student");
    }
  };

  const semTotalCount = useMemo(() => {
    if (!selectedSem) return 0;
    return Number(summary.semCounts?.[selectedSem] ?? totalCount ?? 0);
  }, [selectedSem, summary.semCounts, totalCount]);

  // Available sections from lightweight backend summary
  const availableSections = useMemo(() => {
    if (!selectedSem) return [];
    return summary.sectionsBySem?.[selectedSem] || summary.sections || [];
  }, [selectedSem, summary.sectionsBySem, summary.sections]);

  // Current 15 visible rows from server pagination
  const filteredStudents = students;

  // Option B: Toggle Select All strictly on the visible 15 rows while preserving selections on other pages
  const allVisibleSelected = useMemo(() => {
    return filteredStudents.length > 0 && filteredStudents.every(s => selectedStudents.includes(s.usn));
  }, [filteredStudents, selectedStudents]);

  const handleSelectAll = (e) => {
    const visibleUsns = filteredStudents.map(s => s.usn);
    if (e.target.checked) {
      setSelectedStudents(prev => Array.from(new Set([...prev, ...visibleUsns])));
    } else {
      const visibleSet = new Set(visibleUsns);
      setSelectedStudents(prev => prev.filter(id => !visibleSet.has(id)));
    }
  };

  const handleSelectStudent = (usn) => {
    setSelectedStudents(prev => 
      prev.includes(usn) ? prev.filter(id => id !== usn) : [...prev, usn]
    );
  };

  const executeDelete = async () => {
    if (!deleteTarget) return;
    try {
      setIsDeleting(true);
      if (deleteTarget.type === 'single') {
        await apiClient.delete(`/students/${encodeURIComponent(deleteTarget.usn)}`, { withCredentials: true });
        toast.success(`Student ${deleteTarget.usn} deleted successfully`);
        setSelectedStudents(prev => prev.filter(id => id !== deleteTarget.usn));
      } else if (deleteTarget.type === 'bulk') {
        await apiClient.post(`/students/bulk-delete`, { usns: selectedStudents }, { withCredentials: true });
        toast.success(`${selectedStudents.length} students deleted successfully`);
        setSelectedStudents([]);
      }
      setDeleteTarget(null);
      invalidateDeptStudentCaches();
      fetchStudents(true);
    } catch (err) {
      console.error(err);
      toast.error(err.response?.data?.error || "Error deleting student(s)");
    } finally {
      setIsDeleting(false);
    }
  };

  return (
    <PageTransition>
      <div className="manage-students-container">
        
        {/* Scoped Responsive CSS */}
        <style>
          {`
            .manage-students-container {
              width: 100%;
              display: flex;
              flex-direction: column;
              gap: 16px;
              animation: fadeIn 0.3s ease;
            }

            .sem-grid-container {
              display: grid;
              grid-template-columns: repeat(4, 1fr);
              gap: 16px;
              width: 100%;
            }
            .sem-card-item {
              padding: 22px 16px;
              cursor: pointer;
              display: flex;
              flex-direction: column;
              align-items: center;
              gap: 10px;
              text-align: center;
            }

            .student-form-card {
              padding: 18px 20px;
            }
            .student-form-grid {
              display: flex;
              gap: 14px;
              align-items: flex-end;
              flex-wrap: wrap;
              width: 100%;
            }
            .student-form-actions {
              display: flex;
              gap: 10px;
            }

            .search-controls-wrapper {
              display: flex;
              justify-content: space-between;
              align-items: center;
              gap: 12px;
              flex-wrap: wrap;
            }
            .student-search-box {
              position: relative;
              width: 100%;
              max-width: 360px;
              display: flex;
              align-items: center;
              height: 38px;
            }
            .student-search-box input {
              width: 100%;
              height: 38px;
              padding: 8px 36px 8px 38px;
              border-radius: 20px;
              border: 1px solid var(--border-color);
              background: var(--bg-light);
              font-size: 13.5px;
              color: var(--text-primary);
              transition: all 0.2s ease;
              box-sizing: border-box;
            }
            .student-search-box input:focus {
              outline: none;
              border-color: var(--primary);
              box-shadow: 0 0 0 3px rgba(37, 99, 235, 0.15);
              background: #FFFFFF;
            }
            .student-search-box .student-search-icon {
              position: absolute;
              left: 14px;
              top: 50%;
              transform: translateY(-50%);
              color: var(--text-secondary);
              pointer-events: none;
            }
            .student-search-box .student-search-clear {
              position: absolute;
              right: 12px;
              top: 50%;
              transform: translateY(-50%);
              background: none;
              border: none;
              padding: 0;
              margin: 0;
              color: var(--text-secondary);
              cursor: pointer;
              display: flex;
              align-items: center;
              justify-content: center;
            }
            .student-search-box .student-search-clear:hover {
              color: var(--text-primary);
            }
            .filter-pills-scroll {
              display: flex;
              align-items: center;
              gap: 8px;
              overflow-x: auto;
              max-width: 100%;
              padding-bottom: 2px;
              -webkit-overflow-scrolling: touch;
              scrollbar-width: none;
            }
            .filter-pills-scroll::-webkit-scrollbar {
              display: none;
            }
            .filter-pill {
              padding: 6px 14px;
              border-radius: var(--radius-badge);
              font-size: 13px;
              font-weight: 600;
              cursor: pointer;
              border: 1px solid var(--border-color);
              background: var(--card-bg);
              color: var(--text-secondary);
              transition: all 0.2s;
              white-space: nowrap;
              flex-shrink: 0;
            }
            .filter-pill.active {
              background: var(--primary);
              color: #ffffff;
              border-color: var(--primary);
            }

            .student-desktop-view {
              display: block;
            }
            .student-mobile-view {
              display: none;
            }

            .student-card-item {
              background: var(--card-bg);
              border: 1px solid var(--border-color);
              border-radius: 12px;
              padding: 12px 14px;
              transition: all 0.2s ease;
              display: flex;
              align-items: center;
              justify-content: space-between;
              gap: 10px;
            }
            .student-card-item.selected {
              border-color: var(--primary);
              background-color: rgba(37, 99, 235, 0.05);
            }

            @media (max-width: 900px) {
              .sem-grid-container {
                grid-template-columns: repeat(2, 1fr);
                gap: 12px;
              }
            }

            @media (max-width: 768px) {
              .manage-students-container {
                gap: 12px !important;
              }
              .page-main-header {
                margin-bottom: 8px !important;
              }
              .page-main-title {
                font-size: 20px !important;
                margin-bottom: 2px !important;
              }
              .page-main-subtitle {
                font-size: 13px !important;
              }
              .breadcrumb-nav {
                margin-bottom: 6px !important;
                font-size: 13px !important;
              }

              .sem-grid-container {
                grid-template-columns: repeat(2, 1fr) !important;
                gap: 10px !important;
              }
              .sem-card-item {
                padding: 16px 10px !important;
                gap: 8px !important;
              }
              .sem-card-icon {
                width: 38px !important;
                height: 38px !important;
                border-radius: 10px !important;
              }
              .sem-card-title {
                font-size: 15px !important;
              }

              .student-form-card {
                padding: 14px !important;
              }
              .student-form-grid {
                display: grid !important;
                grid-template-columns: 2fr 1fr !important;
                gap: 10px !important;
              }
              .col-usn {
                grid-column: 1 / 2;
              }
              .col-section {
                grid-column: 2 / 3;
              }
              .col-name {
                grid-column: 1 / 3;
              }
              .col-email {
                grid-column: 1 / 3;
              }
              .student-form-actions {
                grid-column: 1 / 3;
                display: grid !important;
                grid-template-columns: 1fr 1fr !important;
                gap: 8px !important;
                margin-top: 4px;
              }
              .student-form-actions button {
                width: 100% !important;
                justify-content: center !important;
                padding: 8px 12px !important;
                font-size: 13px !important;
                height: 38px !important;
              }

              .search-controls-wrapper {
                flex-direction: column !important;
                align-items: stretch !important;
                gap: 10px !important;
              }
              .student-search-box {
                max-width: 100% !important;
                width: 100% !important;
                flex: none !important;
              }
              .header-search {
                max-width: 100% !important;
                width: 100% !important;
              }

              .student-desktop-view {
                display: none !important;
              }
              .student-mobile-view {
                display: flex !important;
                flex-direction: column;
                gap: 8px !important;
                padding: 10px !important;
              }
            }
          `}
        </style>

        {/* BREADCRUMB NAVIGATION (When inside a semester or alumni view) */}
        {(selectedSem || showAlumniView) && (
          <div className="breadcrumb-nav" style={{ display: "flex", alignItems: "center", gap: "8px", marginBottom: "8px" }}>
            <span 
              onClick={() => {
                setSelectedSem(null);
                setShowAlumniView(false);
              }} 
              style={{ 
                display: "flex", 
                alignItems: "center", 
                gap: "5px", 
                color: "var(--text-secondary)", 
                fontSize: "13px", 
                fontWeight: "600", 
                cursor: "pointer",
                transition: "color 0.2s" 
              }}
              onMouseEnter={(e) => e.currentTarget.style.color = 'var(--primary)'}
              onMouseLeave={(e) => e.currentTarget.style.color = 'var(--text-secondary)'}
            >
              <ArrowLeft size={14} /> Student Roster
            </span>
            <span style={{ color: "var(--border-color)", fontSize: "13px" }}>/</span>
            <span style={{ fontSize: "13px", fontWeight: "700", color: "var(--text-primary)" }}>
              {showAlumniView ? "Graduated / Alumni" : `Semester ${selectedSem}`}
            </span>
          </div>
        )}

        {/* HEADER SECTION */}
        <div className="page-main-header" style={{ marginBottom: "16px", display: "flex", justifyContent: "space-between", alignItems: "flex-start", flexWrap: "wrap", gap: "12px" }}>
          <div>
            <h2 className="title-large text-gradient page-main-title" style={{ margin: "0 0 4px 0" }}>
              {showAlumniView
                ? "Graduated / Alumni Students"
                : selectedSem
                  ? `Semester ${selectedSem} Students`
                  : "Student Roster"}
            </h2>
            <p className="page-main-subtitle" style={{ color: "var(--text-secondary)", margin: 0 }}>
              {showAlumniView
                ? `Department of ${deptName || dept_id} • Completed cohorts whose feedback history is preserved.`
                : selectedSem 
                  ? `Department of ${deptName || dept_id} • Manage enrolled students and section assignments.` 
                  : `Department of ${deptName || dept_id} • Select a semester to view, manage, or promote students.`}
            </p>
          </div>

          {!showAlumniView && (
            <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
              {!selectedSem && (
                <>
                  <button
                    type="button"
                    className="btn hoverable"
                    onClick={openPromotionHistory}
                    style={{
                      display: "inline-flex",
                      alignItems: "center",
                      gap: "6px",
                      height: "38px",
                      padding: "0 14px",
                      background: "var(--card-bg)",
                      border: "1px solid var(--border-color)",
                      color: "var(--text-primary)",
                      fontWeight: "600",
                      fontSize: "13px"
                    }}
                  >
                    <History size={15} /> Promotion History
                  </button>
                  <button
                    type="button"
                    className="btn btn-primary hoverable"
                    onClick={() => setPromoteModalConfig({ initialSem: null, selectedUsns: [] })}
                    style={{
                      display: "inline-flex",
                      alignItems: "center",
                      gap: "6px",
                      height: "38px",
                      padding: "0 16px",
                      fontWeight: "600",
                      fontSize: "13px"
                    }}
                  >
                    <ArrowUpRight size={16} /> Promote Semester
                  </button>
                </>
              )}
              {selectedSem && semTotalCount > 0 && (
                <button
                  type="button"
                  className="btn btn-primary hoverable"
                  onClick={() => setPromoteModalConfig({ initialSem: parseInt(selectedSem, 10), selectedUsns: [] })}
                  style={{
                    display: "inline-flex",
                    alignItems: "center",
                    gap: "6px",
                    height: "38px",
                    padding: "0 16px",
                    fontWeight: "600",
                    fontSize: "13px"
                  }}
                >
                  <ArrowUpRight size={16} /> Promote Sem {selectedSem}
                </button>
              )}
            </div>
          )}
        </div>

        {/* ALUMNI / GRADUATED DIRECTORY VIEW */}
        {!selectedSem && showAlumniView && (
          <div style={{ display: "flex", flexDirection: "column", gap: "14px" }}>
            <div className="student-search-box">
              <Search size={16} className="student-search-icon" />
              <input
                type="text"
                placeholder="Search alumni by USN, Name, or Email..."
                value={alumniSearch}
                onChange={(e) => setAlumniSearch(e.target.value)}
              />
              {alumniSearch && (
                <button
                  type="button"
                  className="student-search-clear"
                  onClick={() => setAlumniSearch("")}
                  aria-label="Clear alumni search"
                >
                  <X size={15} />
                </button>
              )}
            </div>

            <div className="card" style={{ padding: 0, overflow: "hidden" }}>
              {loadingAlumni ? (
                <div className="skeleton" style={{ height: "180px", width: "100%" }} />
              ) : graduatedStudents.length === 0 ? (
                <EmptyState
                  icon={Award}
                  title="No Graduated Alumni Yet"
                  description="When final-semester students are promoted to Graduated / Alumni, they appear here while preserving all historical feedback records."
                />
              ) : (
                  <>
                  <div className="table-responsive-wrapper">
                  <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "14px", textAlign: "left" }}>
                    <thead>
                      <tr style={{ backgroundColor: "var(--hover-bg)", borderBottom: "1px solid var(--border-color)" }}>
                        <th style={{ padding: "12px 16px", color: "var(--text-secondary)", fontSize: "12px", fontWeight: "700", textTransform: "uppercase" }}>USN</th>
                        <th style={{ padding: "12px 16px", color: "var(--text-secondary)", fontSize: "12px", fontWeight: "700", textTransform: "uppercase" }}>Name</th>
                        <th style={{ padding: "12px 16px", color: "var(--text-secondary)", fontSize: "12px", fontWeight: "700", textTransform: "uppercase" }}>Last Sem / Sec</th>
                        <th style={{ padding: "12px 16px", color: "var(--text-secondary)", fontSize: "12px", fontWeight: "700", textTransform: "uppercase" }}>Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {graduatedStudents.map((st, idx, arr) => (
                          <tr
                            key={st.usn}
                            style={{ borderBottom: idx === arr.length - 1 ? "none" : "1px solid var(--border-color)" }}
                          >
                            <td style={{ padding: "12px 16px", fontFamily: "monospace", fontWeight: "600" }}>{st.usn}</td>
                            <td style={{ padding: "12px 16px", fontWeight: "600" }}>{st.name}</td>
                            <td style={{ padding: "12px 16px", color: "var(--text-secondary)" }}>
                              Sem {st.sem} • Sec {st.section}
                            </td>
                            <td style={{ padding: "12px 16px" }}>
                              <span style={{ background: "rgba(37, 99, 235, 0.1)", color: "var(--primary)", padding: "3px 10px", borderRadius: "999px", fontSize: "12px", fontWeight: "700" }}>
                                Graduated
                              </span>
                            </td>
                          </tr>
                        ))}
                    </tbody>
                  </table>
                </div>
                <PaginationControls
                  page={alumniPage}
                  totalPages={alumniTotalPages}
                  totalItems={alumniTotalCount}
                  pageSize={PAGE_SIZE}
                  itemLabel="alumni"
                  loading={loadingAlumni}
                  onPageChange={setAlumniPage}
                />
                </>
              )}
            </div>
          </div>
        )}

        {/* SEMESTER GRID VIEW (When no semester is selected) */}
        {!selectedSem && !showAlumniView && (
          <>
            <div className="sem-grid-container">
              {[1, 2, 3, 4, 5, 6, 7, 8].map(sem => {
                const count = Number(summary.semCounts?.[sem] || 0);
                return (
                  <div 
                    key={sem} 
                    className="card hoverable sem-card-item" 
                    onClick={() => setSelectedSem(sem)}
                  >
                    <div className="sem-card-icon" style={{ 
                      width: "44px", 
                      height: "44px", 
                      borderRadius: "12px", 
                      background: count > 0 ? "rgba(37, 99, 235, 0.1)" : "var(--hover-bg)", 
                      display: "flex", 
                      alignItems: "center", 
                      justifyContent: "center",
                      color: count > 0 ? "var(--primary)" : "var(--text-secondary)"
                    }}>
                      <GraduationCap size={22} />
                    </div>
                    <div>
                      <h3 className="sem-card-title" style={{ margin: "0 0 4px 0", fontSize: "17px", fontWeight: "700", color: "var(--text-primary)" }}>
                        Semester {sem}
                      </h3>
                      <span style={{ 
                        display: "inline-block",
                        fontSize: "12px", 
                        fontWeight: "600",
                        color: count > 0 ? "var(--primary)" : "var(--text-secondary)", 
                        backgroundColor: count > 0 ? "rgba(37, 99, 235, 0.08)" : "var(--hover-bg)", 
                        padding: "2px 10px", 
                        borderRadius: "var(--radius-badge)"
                      }}>
                        {count} Students
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* GRADUATED / ALUMNI SUMMARY BAR */}
            <div
              className="card hoverable"
              onClick={() => setShowAlumniView(true)}
              style={{
                padding: "14px 18px",
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                flexWrap: "wrap",
                gap: "12px",
                cursor: "pointer"
              }}
            >
              <div style={{ display: "flex", alignItems: "center", gap: "12px" }}>
                <div
                  style={{
                    width: "40px",
                    height: "40px",
                    borderRadius: "10px",
                    background: "rgba(37, 99, 235, 0.1)",
                    color: "var(--primary)",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center"
                  }}
                >
                  <Award size={20} />
                </div>
                <div>
                  <div style={{ fontSize: "15px", fontWeight: "700", color: "var(--text-primary)" }}>
                    Graduated / Alumni Directory
                  </div>
                  <div style={{ fontSize: "12.5px", color: "var(--text-secondary)" }}>
                    Preserved records of graduated cohorts ({summary.graduatedTotal || 0} alumni student{(summary.graduatedTotal || 0) === 1 ? "" : "s"})
                  </div>
                </div>
              </div>
              <span style={{ fontSize: "13px", fontWeight: "700", color: "var(--primary)" }}>
                View Alumni →
              </span>
            </div>
          </>
        )}

        {/* ROSTER VIEW (When semester is selected) */}
        {selectedSem && (
          <>
            {/* INLINE ADD STUDENT PANEL */}
            <div className="card student-form-card">
              <div className="student-form-grid">
                <div className="col-usn flex-col gap-sm" style={{ flex: "1 1 130px", minWidth: "120px" }}>
                  <label className="field-label" style={{ fontSize: "12px" }}>USN *</label>
                  <input 
                    type="text" 
                    className="form-input" 
                    style={{ 
                      padding: "8px 12px", 
                      fontSize: "13px",
                      borderColor: formErrors.usn ? "#EF4444" : undefined,
                      boxShadow: formErrors.usn ? "0 0 0 1px #EF4444" : undefined
                    }} 
                    placeholder="e.g. 4MH21CS001" 
                    value={newStudentUsn} 
                    onChange={(e) => {
                      setNewStudentUsn(e.target.value.toUpperCase());
                      if (formErrors.usn) setFormErrors(prev => ({ ...prev, usn: "" }));
                    }} 
                  />
                  {formErrors.usn && (
                    <span style={{ fontSize: "11px", color: "#DC2626", fontWeight: "600" }}>{formErrors.usn}</span>
                  )}
                </div>

                <div className="col-section flex-col gap-sm" style={{ flex: "0 1 90px", minWidth: "70px" }}>
                  <label className="field-label" style={{ fontSize: "12px" }}>Section *</label>
                  <input 
                    type="text" 
                    className="form-input" 
                    style={{ 
                      padding: "8px 12px", 
                      fontSize: "13px",
                      borderColor: formErrors.section ? "#EF4444" : undefined,
                      boxShadow: formErrors.section ? "0 0 0 1px #EF4444" : undefined
                    }} 
                    placeholder="A, B..." 
                    value={newStudentSection} 
                    onChange={(e) => {
                      setNewStudentSection(e.target.value.toUpperCase());
                      if (formErrors.section) setFormErrors(prev => ({ ...prev, section: "" }));
                    }} 
                  />
                  {formErrors.section && (
                    <span style={{ fontSize: "11px", color: "#DC2626", fontWeight: "600" }}>{formErrors.section}</span>
                  )}
                </div>
                
                <div className="col-name flex-col gap-sm" style={{ flex: "2 1 170px", minWidth: "150px" }}>
                  <label className="field-label" style={{ fontSize: "12px" }}>Full Name *</label>
                  <input 
                    type="text" 
                    className="form-input" 
                    style={{ 
                      padding: "8px 12px", 
                      fontSize: "13px",
                      borderColor: formErrors.name ? "#EF4444" : undefined,
                      boxShadow: formErrors.name ? "0 0 0 1px #EF4444" : undefined
                    }} 
                    placeholder="e.g. Rahul Sharma" 
                    value={newStudentName} 
                    onChange={(e) => {
                      setNewStudentName(e.target.value);
                      if (formErrors.name) setFormErrors(prev => ({ ...prev, name: "" }));
                    }} 
                  />
                  {formErrors.name && (
                    <span style={{ fontSize: "11px", color: "#DC2626", fontWeight: "600" }}>{formErrors.name}</span>
                  )}
                </div>

                <div className="col-email flex-col gap-sm" style={{ flex: "2 1 180px", minWidth: "160px" }}>
                  <label className="field-label" style={{ fontSize: "12px" }}>Email (Optional)</label>
                  <input 
                    type="email" 
                    className="form-input" 
                    style={{ padding: "8px 12px", fontSize: "13px" }} 
                    placeholder="student@example.com (optional)" 
                    value={newStudentEmail} 
                    onChange={(e) => setNewStudentEmail(e.target.value)} 
                  />
                </div>

                <div className="student-form-actions">
                  <button 
                    className="btn" 
                    style={{ 
                      padding: "8px 16px", 
                      whiteSpace: "nowrap", 
                      height: "38px", 
                      border: "1px solid var(--border-color)", 
                      background: "transparent", 
                      color: "var(--text-primary)", 
                      display: "flex", 
                      alignItems: "center", 
                      gap: "6px",
                      fontSize: "13px"
                    }} 
                    onClick={() => setShowBulkModal(true)}
                  >
                    <Upload size={15} /> Bulk Excel
                  </button>
                  <button 
                    className="btn hoverable" 
                    style={{ 
                      padding: "8px 20px", 
                      height: "38px", 
                      background: "var(--focus-ring)", 
                      color: "var(--primary)", 
                      border: "none", 
                      display: "flex", 
                      alignItems: "center", 
                      justifyContent: "center", 
                      gap: "6px", 
                      fontWeight: "600",
                      whiteSpace: "nowrap",
                      fontSize: "13px"
                    }} 
                    onClick={handleAddSingleStudent}
                  >
                    <Plus size={15} strokeWidth={2.5} /> Add Student
                  </button>
                </div>
              </div>
            </div>

            {/* SEARCH & FILTERS CONTROLS BAR */}
            <div className="search-controls-wrapper">
              {/* Search Bar */}
              <div className="student-search-box">
                <Search size={16} className="student-search-icon" />
                <input 
                  type="text" 
                  placeholder="Search by USN, Name, or Email..." 
                  value={searchTerm} 
                  onChange={(e) => setSearchTerm(e.target.value)} 
                />
                {searchTerm && (
                  <button 
                    type="button" 
                    className="student-search-clear" 
                    onClick={() => setSearchTerm("")}
                    aria-label="Clear search"
                  >
                    <X size={15} />
                  </button>
                )}
              </div>

              {/* Section Filter Pills */}
              <div className="filter-pills-scroll">
                <span style={{ fontSize: "12px", fontWeight: "600", color: "var(--text-secondary)", display: "flex", alignItems: "center", gap: "4px", flexShrink: 0 }}>
                  <Filter size={13} /> Section:
                </span>
                <button 
                  className={`filter-pill ${selectedSectionFilter === "all" ? "active" : ""}`}
                  onClick={() => setSelectedSectionFilter("all")}
                >
                  All ({semTotalCount})
                </button>
                {availableSections.map(sec => (
                    <button 
                      key={sec}
                      className={`filter-pill ${selectedSectionFilter === sec ? "active" : ""}`}
                      onClick={() => setSelectedSectionFilter(sec)}
                    >
                      Sec {sec}
                    </button>
                ))}
              </div>
            </div>

            {/* BATCH ACTION BAR (When items are checked) */}
            {selectedStudents.length > 0 && (
              <div style={{ 
                display: "flex", 
                justifyContent: "space-between", 
                alignItems: "center", 
                gap: "10px", 
                padding: "10px 16px", 
                borderRadius: "var(--radius-btn)", 
                background: "#EFF6FF", 
                border: "1px solid #BFDBFE",
                flexWrap: "wrap"
              }}>
                <span style={{ fontSize: "13px", fontWeight: "600", color: "var(--primary)" }}>
                  {selectedStudents.length} student{selectedStudents.length > 1 ? "s" : ""} selected
                </span>
                <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
                  <button 
                    className="btn" 
                    style={{ padding: "5px 12px", fontSize: "12px", background: "white", border: "1px solid #BFDBFE", color: "var(--text-secondary)" }}
                    onClick={() => setSelectedStudents([])}
                  >
                    Clear
                  </button>
                  <button
                    className="btn btn-primary"
                    style={{ padding: "5px 14px", fontSize: "12px", display: "flex", alignItems: "center", gap: "6px" }}
                    onClick={() => setPromoteModalConfig({ initialSem: parseInt(selectedSem, 10), selectedUsns: selectedStudents })}
                  >
                    <ArrowUpRight size={14} /> Promote Selected
                  </button>
                  <button 
                    className="btn btn-delete" 
                    style={{ padding: "5px 14px", fontSize: "12px", display: "flex", alignItems: "center", gap: "6px" }}
                    onClick={() => setDeleteTarget({ type: 'bulk', count: selectedStudents.length })}
                  >
                    <Trash2 size={14} /> Delete Selected
                  </button>
                </div>
              </div>
            )}

            {/* LIST / CARDS CONTAINER */}
            <div className="card" style={{ padding: "0", overflow: "hidden" }}>
              
              {loading ? (
                <div className="skeleton" style={{ height: "220px", width: "100%" }}></div>
              ) : filteredStudents.length === 0 ? (
                <EmptyState 
                  icon={Users}
                  title="No Students Found"
                  description={
                    searchTerm || selectedSectionFilter !== "all" 
                      ? "No students match your active filters. Try searching by another name or USN." 
                      : `No registered students in Semester ${selectedSem}. Add them using the form above or bulk import via Excel.`
                  }
                  actionLabel="Bulk Excel Import"
                  onAction={() => setShowBulkModal(true)}
                />
              ) : (
                <>
                  {/* 1. DESKTOP TABLE VIEW (Visible on >= 768px) */}
                  <div className="student-desktop-view table-responsive-wrapper">
                    <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "14px", textAlign: "left" }}>
                      <thead>
                        <tr style={{ backgroundColor: "var(--hover-bg)", borderBottom: "1px solid var(--border-color)" }}>
                          <th style={{ padding: "12px 16px", width: "40px" }}>
                            <input 
                              type="checkbox" 
                              style={{ cursor: "pointer", width: "16px", height: "16px", accentColor: "var(--primary)" }}
                              checked={allVisibleSelected}
                              onChange={handleSelectAll}
                            />
                          </th>
                          <th style={{ padding: "12px 16px", color: "var(--text-secondary)", fontSize: "12px", fontWeight: "700", textTransform: "uppercase" }}>USN</th>
                          <th style={{ padding: "12px 16px", color: "var(--text-secondary)", fontSize: "12px", fontWeight: "700", textTransform: "uppercase" }}>Name</th>
                          <th style={{ padding: "12px 16px", color: "var(--text-secondary)", fontSize: "12px", fontWeight: "700", textTransform: "uppercase" }}>Section</th>
                          <th style={{ padding: "12px 16px", color: "var(--text-secondary)", fontSize: "12px", fontWeight: "700", textTransform: "uppercase" }}>Email</th>
                          <th style={{ padding: "12px 16px", color: "var(--text-secondary)", fontSize: "12px", fontWeight: "700", textTransform: "uppercase", textAlign: "right" }}>Action</th>
                        </tr>
                      </thead>
                      <tbody>
                        {filteredStudents.map((s, idx) => {
                          const isSelected = selectedStudents.includes(s.usn);
                          return (
                            <tr 
                              key={s.usn} 
                              style={{ 
                                borderBottom: idx === filteredStudents.length - 1 ? "none" : "1px solid var(--border-color)", 
                                backgroundColor: isSelected ? "rgba(37, 99, 235, 0.05)" : "transparent",
                                transition: "background-color 0.15s ease"
                              }}
                              className="hoverable"
                            >
                              <td style={{ padding: "12px 16px" }}>
                                <input 
                                  type="checkbox" 
                                  style={{ cursor: "pointer", width: "16px", height: "16px", accentColor: "var(--primary)" }}
                                  checked={isSelected}
                                  onChange={() => handleSelectStudent(s.usn)}
                                />
                              </td>
                              <td style={{ padding: "12px 16px" }}>
                                <span style={{ background: "var(--hover-bg)", color: "var(--text-primary)", padding: "3px 8px", borderRadius: "6px", fontSize: "13px", fontWeight: "600", fontFamily: "monospace", border: "1px solid var(--border-color)" }}>
                                  {s.usn}
                                </span>
                              </td>
                              <td style={{ padding: "12px 16px", fontWeight: "600", color: "var(--text-primary)" }}>{s.name}</td>
                              <td style={{ padding: "12px 16px" }}>
                                <span style={{ background: "rgba(22, 163, 74, 0.1)", color: "var(--success)", padding: "2px 8px", borderRadius: "var(--radius-badge)", fontSize: "12px", fontWeight: "700" }}>
                                  Sec {s.section}
                                </span>
                              </td>
                              <td style={{ padding: "12px 16px", color: "var(--text-secondary)", fontSize: "13px" }}>
                                {s.email ? (
                                  <span style={{ color: "var(--primary)", fontWeight: "500" }}>{s.email}</span>
                                ) : (
                                  <span style={{ color: "var(--text-secondary)", fontStyle: "italic", fontSize: "12px", opacity: 0.6 }}>—</span>
                                )}
                              </td>
                              <td style={{ padding: "12px 16px", textAlign: "right" }}>
                                <div style={{ display: "inline-flex", alignItems: "center", gap: "6px" }}>
                                  <button 
                                    className="btn" 
                                    style={{ 
                                      padding: "6px", 
                                      height: "30px", 
                                      width: "30px", 
                                      display: "inline-flex", 
                                      alignItems: "center", 
                                      justifyContent: "center", 
                                      borderRadius: "6px",
                                      border: "1px solid var(--border-color)",
                                      background: "#FFFFFF",
                                      color: "var(--primary)"
                                    }} 
                                    onClick={() => setEditingStudent(s)} 
                                    title="Edit Student Info"
                                    aria-label={`Edit student ${s.name}`}
                                  >
                                    <Edit2 size={13} />
                                  </button>
                                  <button 
                                    className="btn btn-delete" 
                                    style={{ padding: "6px", height: "30px", width: "30px", display: "inline-flex", alignItems: "center", justifyContent: "center", borderRadius: "6px" }} 
                                    onClick={() => setDeleteTarget({ type: 'single', usn: s.usn, name: s.name })} 
                                    title="Delete Student"
                                    aria-label={`Delete student ${s.name}`}
                                  >
                                    <Trash2 size={14} />
                                  </button>
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>

                  {/* 2. MOBILE CARD VIEW (Visible on < 768px - Compact Native-App Design) */}
                  <div className="student-mobile-view">
                    
                    {/* Mobile Select All Bar */}
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "4px 4px 8px 4px", borderBottom: "1px solid var(--border-color)", marginBottom: "4px" }}>
                      <label style={{ display: "flex", alignItems: "center", gap: "6px", fontSize: "13px", fontWeight: "600", color: "var(--text-secondary)", cursor: "pointer" }}>
                        <input 
                          type="checkbox" 
                          style={{ width: "16px", height: "16px", accentColor: "var(--primary)" }}
                          checked={allVisibleSelected}
                          onChange={handleSelectAll}
                        />
                        Select All ({filteredStudents.length})
                      </label>
                      <span style={{ fontSize: "12px", color: "var(--text-secondary)" }}>
                        {totalCount} total
                      </span>
                    </div>

                    {filteredStudents.map((s) => {
                      const isSelected = selectedStudents.includes(s.usn);
                      return (
                        <div 
                          key={s.usn}
                          className={`student-card-item ${isSelected ? "selected" : ""}`}
                          onClick={(e) => {
                            if (e.target.closest('.delete-action-btn')) return;
                            handleSelectStudent(s.usn);
                          }}
                        >
                          {/* Left: Checkbox */}
                          <input 
                            type="checkbox" 
                            style={{ width: "18px", height: "18px", accentColor: "var(--primary)", cursor: "pointer", flexShrink: 0 }}
                            checked={isSelected}
                            onChange={() => handleSelectStudent(s.usn)}
                            onClick={(e) => e.stopPropagation()}
                          />

                          {/* Center: Student Info */}
                          <div style={{ flex: 1, minWidth: 0 }}>
                            <div style={{ display: "flex", alignItems: "center", gap: "6px", flexWrap: "wrap", marginBottom: "2px" }}>
                              <span style={{ fontSize: "14px", fontWeight: "700", color: "var(--text-primary)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                                {s.name}
                              </span>
                              <span style={{ background: "rgba(22, 163, 74, 0.1)", color: "var(--success)", padding: "1px 6px", borderRadius: "var(--radius-badge)", fontSize: "11px", fontWeight: "700" }}>
                                Sec {s.section}
                              </span>
                            </div>
                            <div style={{ display: "flex", alignItems: "center", gap: "6px", fontSize: "12px", color: "var(--text-secondary)" }}>
                              <span style={{ fontFamily: "monospace", fontWeight: "600", color: "var(--text-primary)" }}>{s.usn}</span>
                              {s.email && (
                                <>
                                  <span style={{ opacity: 0.5 }}>•</span>
                                  <span style={{ whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", maxWidth: "160px" }}>{s.email}</span>
                                </>
                              )}
                            </div>
                          </div>

                          {/* Right: Actions */}
                          <div style={{ display: "flex", alignItems: "center", gap: "6px", flexShrink: 0 }}>
                            <button 
                              className="btn edit-action-btn"
                              style={{ 
                                padding: "6px", 
                                height: "32px", 
                                width: "32px", 
                                display: "flex", 
                                alignItems: "center", 
                                justifyContent: "center", 
                                borderRadius: "6px",
                                border: "1px solid var(--border-color)",
                                background: "#FFFFFF",
                                color: "var(--primary)"
                              }}
                              onClick={(e) => {
                                e.stopPropagation();
                                setEditingStudent(s);
                              }}
                              title="Edit Student Info"
                              aria-label={`Edit student ${s.name}`}
                            >
                              <Edit2 size={14} />
                            </button>
                            <button 
                              className="btn btn-delete delete-action-btn"
                              style={{ padding: "6px", height: "32px", width: "32px", display: "flex", alignItems: "center", justifyContent: "center", borderRadius: "6px" }}
                              onClick={(e) => {
                                e.stopPropagation();
                                setDeleteTarget({ type: 'single', usn: s.usn, name: s.name });
                              }}
                              title="Delete Student"
                              aria-label={`Delete student ${s.name}`}
                            >
                              <Trash2 size={14} />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                  <PaginationControls
                    page={page}
                    totalPages={totalPages}
                    totalItems={totalCount}
                    pageSize={PAGE_SIZE}
                    itemLabel="students"
                    loading={loading}
                    onPageChange={setPage}
                  />
                </>
              )}
            </div>
          </>
        )}
      </div>

      {/* CONFIRMATION MODAL FOR DELETING STUDENTS (UIUX-008) */}
      <ConfirmModal
        isOpen={!!deleteTarget}
        onClose={() => setDeleteTarget(null)}
        onConfirm={executeDelete}
        title={deleteTarget?.type === 'bulk' ? "Delete Selected Students" : "Delete Student"}
        message={
          deleteTarget?.type === 'bulk' 
            ? `Are you sure you want to permanently delete all ${deleteTarget.count} selected students?` 
            : `Are you sure you want to delete student ${deleteTarget?.name ? `${deleteTarget.name} (${deleteTarget.usn})` : deleteTarget?.usn}?`
        }
        subtext="This action cannot be undone. Enrolled records and pending evaluation entries for these student(s) will be permanently deleted."
        confirmText={deleteTarget?.type === 'bulk' ? "Delete All Selected" : "Yes, Delete Student"}
        isDestructive={true}
        isLoading={isDeleting}
      />

      {showBulkModal && (
        <BulkUploadModal 
          type="students" 
          dept_id={dept_id} 
          selectedSem={selectedSem}
          onClose={() => setShowBulkModal(false)}
          onSuccess={() => {
            setShowBulkModal(false);
            invalidateDeptStudentCaches();
            fetchStudents(true);
          }} 
        />
      )}

      {editingStudent && (
        <EditStudentModal
          isOpen={Boolean(editingStudent)}
          student={editingStudent}
          dept_id={dept_id}
          onClose={() => setEditingStudent(null)}
          onUpdated={(updated) => {
            setStudents(prev => prev.map(s => {
              if (s.usn === editingStudent.usn || s.usn === updated.usn) {
                return { ...s, ...updated };
              }
              return s;
            }));
            invalidateDeptStudentCaches();
          }}
        />
      )}

      {promoteModalConfig && (
        <PromoteStudentsModal
          isOpen={Boolean(promoteModalConfig)}
          dept_id={dept_id}
          students={students}
          summary={summary}
          initialSem={promoteModalConfig.initialSem}
          selectedUsns={promoteModalConfig.selectedUsns}
          onClose={() => setPromoteModalConfig(null)}
          onSuccess={() => {
            setSelectedStudents([]);
            invalidateDeptStudentCaches();
            fetchStudents(true);
          }}
        />
      )}

      {/* PROMOTION HISTORY & UNDO MODAL */}
      {showPromotionHistory && (
        <div
          style={{
            position: "fixed",
            inset: 0,
            zIndex: 1150,
            backgroundColor: "rgba(15, 23, 42, 0.55)",
            backdropFilter: "blur(4px)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            padding: "16px"
          }}
          onClick={() => setShowPromotionHistory(false)}
        >
          <div
            className="card"
            style={{ width: "100%", maxWidth: "660px", maxHeight: "85vh", display: "flex", flexDirection: "column", padding: 0, overflow: "hidden" }}
            onClick={(e) => e.stopPropagation()}
          >
            <div style={{ padding: "16px 20px", borderBottom: "1px solid var(--border-color)", display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <div>
                <h3 style={{ margin: 0, fontSize: "16px", fontWeight: "700" }}>Semester Promotion History</h3>
                <p style={{ margin: 0, fontSize: "12px", color: "var(--text-secondary)" }}>
                  Undo a recent promotion batch if students were moved by mistake
                </p>
              </div>
              <button
                onClick={() => setShowPromotionHistory(false)}
                style={{ background: "transparent", border: "none", cursor: "pointer", color: "var(--text-secondary)" }}
                aria-label="Close history modal"
              >
                <X size={20} />
              </button>
            </div>

            <div style={{ padding: "16px 20px", overflowY: "auto", flex: 1 }}>
              {loadingHistory ? (
                <div className="skeleton" style={{ height: "160px", width: "100%" }} />
              ) : promotionHistory.length === 0 ? (
                <EmptyState
                  icon={History}
                  title="No Promotion Batches Yet"
                  description="Completed semester promotions will appear here with an option to safely undo if needed."
                />
              ) : (
                <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
                  {promotionHistory.map((item) => {
                    const isReverted = Boolean(item.reverted_at);
                    return (
                      <div
                        key={item.promotion_id}
                        style={{
                          padding: "12px 14px",
                          borderRadius: "10px",
                          border: "1px solid var(--border-color)",
                          display: "flex",
                          justifyContent: "space-between",
                          alignItems: "center",
                          gap: "12px",
                          flexWrap: "wrap",
                          opacity: isReverted ? 0.65 : 1
                        }}
                      >
                        <div>
                          <div style={{ fontSize: "13.5px", fontWeight: "700", color: "var(--text-primary)" }}>
                            {item.summary_label}
                          </div>
                          <div style={{ fontSize: "12px", color: "var(--text-secondary)", marginTop: "2px" }}>
                            {new Date(item.created_at).toLocaleString()} • By {item.promoted_by || "Coordinator"}
                          </div>
                        </div>
                        {isReverted ? (
                          <span style={{ fontSize: "11.5px", fontWeight: "700", color: "var(--text-secondary)", background: "var(--hover-bg)", padding: "4px 10px", borderRadius: "999px" }}>
                            Reverted
                          </span>
                        ) : (
                          <button
                            type="button"
                            className="btn"
                            onClick={() => setRevertTarget(item)}
                            style={{
                              display: "inline-flex",
                              alignItems: "center",
                              gap: "5px",
                              padding: "6px 12px",
                              fontSize: "12px",
                              background: "#FEF2F2",
                              color: "#DC2626",
                              border: "1px solid #FECACA",
                              fontWeight: "600"
                            }}
                          >
                            <RotateCcw size={13} /> Undo
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* CONFIRM UNDO PROMOTION MODAL */}
      <ConfirmModal
        isOpen={Boolean(revertTarget)}
        onClose={() => setRevertTarget(null)}
        onConfirm={confirmRevertPromotion}
        title="Undo Student Promotion"
        message={`Revert "${revertTarget?.summary_label || ""}"?`}
        subtext="All students in this batch will be restored to their previous semester, section, and enrollment status."
        confirmText="Yes, Undo Promotion"
        isDestructive={true}
        isLoading={isReverting}
      />
    </PageTransition>
  );
}

export default ManageStudents;
