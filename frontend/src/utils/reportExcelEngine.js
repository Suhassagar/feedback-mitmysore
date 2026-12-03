import * as XLSX from "xlsx";

// Auto-adjust column widths based on content length
const autoFitColumns = (worksheet, data) => {
  const colWidths = [];
  data.forEach((row) => {
    row.forEach((cell, colIndex) => {
      const cellLength = cell ? String(cell).length : 0;
      colWidths[colIndex] = Math.max(colWidths[colIndex] || 10, cellLength + 3);
    });
  });
  worksheet["!cols"] = colWidths.map((width) => ({ wch: Math.min(width, 50) }));
};

const getPerformanceCategory = (rating) => {
  const num = parseFloat(rating);
  if (isNaN(num)) return "N/A";
  if (num >= 4.5) return "Exemplary (A+)";
  if (num >= 4.0) return "Very Good (A)";
  if (num >= 3.5) return "Good (B+)";
  if (num >= 3.0) return "Satisfactory (B)";
  return "Needs Improvement (C)";
};

/**
 * Sanitizes a cell value for Excel / SheetJS to prevent Formula Injection (CWE-1236).
 * Prepends a single quote if string starts with formula triggers (=, +, -, @, tab, newline).
 */
export const sanitizeExcelCell = (val) => {
  if (val === null || val === undefined) return "";
  if (typeof val === 'number') return val;
  const str = String(val);
  if (/^[=+\-@\t\r]/.test(str)) {
    return "'" + str;
  }
  return str;
};

// Creates a worksheet with all cells defensively sanitized against formula injection
const createSafeSheet = (aoaData) => {
  const safeData = aoaData.map((row) => 
    row.map((cell) => sanitizeExcelCell(cell))
  );
  return XLSX.utils.aoa_to_sheet(safeData);
};

/**
 * OPTION 1: DEPARTMENT CONSOLIDATED EXCEL WORKBOOK
 * Exports Overview KPIs & Faculty-by-Faculty Performance Roster
 * (No Active Session info included)
 */
export const exportDepartmentConsolidatedExcel = ({
  deptName,
  dept_id,
  analytics = {},
  faculties = [],
  academicYear = "2025–2026"
}) => {
  const wb = XLSX.utils.book_new();
  const timestamp = new Date().toLocaleString("en-IN");

  // Sheet 1: Department Overview (Cleaned: No active sessions)
  const overviewData = [
    ["MAHARAJA INSTITUTE OF TECHNOLOGY MYSORE"],
    ["MITM ABHIPRAYA - CONSOLIDATED ACADEMIC FEEDBACK AUDIT REPORT"],
    [`DEPARTMENT OF ${(deptName || dept_id).toUpperCase()}`],
    ["Academic Year", academicYear],
    ["Generated On", timestamp],
    [],
    ["METRIC", "VALUE"],
    ["Department Overall Average Rating", `${analytics.avgRating || "0.00"} / 5.00`],
    ["Total Faculty Members Evaluated", faculties.length || 0],
    ["Total Student Feedback Submissions", analytics.totalSubmitted || 0],
    ["Total Registered Students", analytics.totalStudents || 0],
    ["Accreditation Audit Cycle", academicYear]
  ];

  const wsOverview = createSafeSheet(overviewData);
  autoFitColumns(wsOverview, overviewData);
  XLSX.utils.book_append_sheet(wb, wsOverview, "Department Overview");

  // Sheet 2: Faculty Roster (One-by-One)
  const rosterData = [
    ["#", "Faculty Name", "Designation", "Official Email", "Average Rating (/5.00)", "Performance Category"]
  ];

  faculties.forEach((f, idx) => {
    const rating = f.avgRating !== undefined && f.avgRating !== "N/A"
      ? parseFloat(f.avgRating).toFixed(2)
      : "N/A";
    rosterData.push([
      idx + 1,
      f.name || "Unknown Faculty",
      f.designation || "Faculty",
      f.email || "—",
      rating !== "N/A" ? parseFloat(rating) : "N/A",
      getPerformanceCategory(rating)
    ]);
  });

  const wsRoster = createSafeSheet(rosterData);
  autoFitColumns(wsRoster, rosterData);
  XLSX.utils.book_append_sheet(wb, wsRoster, "Faculty Performance");

  const safeDept = (deptName || dept_id).replace(/\s+/g, "_");
  XLSX.writeFile(wb, `MITM_Dept_Consolidated_${safeDept}.xlsx`);
};

/**
 * OPTION 2: INDIVIDUAL FACULTY PERFORMANCE APPRAISAL EXCEL WORKBOOK
 * Exports only that selected faculty's detailed outcomes:
 * Overview, Subject Ratings, and Parameter Breakdown.
 * (No Active Session info included)
 */
export const exportFacultyAppraisalExcel = ({
  facultyProfile = {},
  analytics = {},
  deptName = "Computer Science & Engineering",
  academicYear = "2025–2026"
}) => {
  const wb = XLSX.utils.book_new();
  const timestamp = new Date().toLocaleString("en-IN");
  const facultyName = facultyProfile.name || "Faculty Member";
  const overallRating = analytics.avgRating ? parseFloat(analytics.avgRating).toFixed(2) : "0.00";

  // Sheet 1: Profile & KPI Overview (Cleaned: No active sessions)
  const overviewData = [
    ["MAHARAJA INSTITUTE OF TECHNOLOGY MYSORE"],
    ["FACULTY ACADEMIC APPRAISAL REPORT"],
    ["Confidential Faculty Performance Audit"],
    ["Academic Year", academicYear],
    ["Generated On", timestamp],
    [],
    ["PARAMETER", "DETAILS"],
    ["Faculty Name", facultyName],
    ["Department", deptName || facultyProfile.dept_name || "N/A"],
    ["Designation", facultyProfile.designation || "Faculty Member"],
    ["Official Email", facultyProfile.email || "N/A"],
    ["Overall Average Rating", `${overallRating} / 5.00`],
    ["Performance Category", getPerformanceCategory(overallRating)],
    ["Total Student Evaluations", analytics.totalFeedback || 0],
    ["Audit Cycle", academicYear]
  ];

  const wsOverview = createSafeSheet(overviewData);
  autoFitColumns(wsOverview, overviewData);
  XLSX.utils.book_append_sheet(wb, wsOverview, "Appraisal Summary");

  // Sheet 2: Course Breakdown
  const courseData = [
    ["#", "Course Code", "Course Title", "Average Rating (/5.00)", "Performance Category"]
  ];

  (analytics.subjectData || []).forEach((sub, idx) => {
    const score = parseFloat(sub.avg_rating || 0).toFixed(2);
    courseData.push([
      idx + 1,
      sub.course_code || "—",
      sub.course_name || "Course Subject",
      parseFloat(score),
      getPerformanceCategory(score)
    ]);
  });

  const wsCourses = createSafeSheet(courseData);
  autoFitColumns(wsCourses, courseData);
  XLSX.utils.book_append_sheet(wb, wsCourses, "Course Ratings");

  // Sheet 3: Parameter Questions Breakdown
  const radarData = [
    ["#", "Accreditation Assessment Parameter", "Average Score (/5.00)", "Rating Grade"]
  ];

  (analytics.radarData || []).forEach((q, idx) => {
    const score = parseFloat(q.avg_rating || 0).toFixed(2);
    radarData.push([
      idx + 1,
      q.question || `Parameter ${idx + 1}`,
      parseFloat(score),
      getPerformanceCategory(score)
    ]);
  });

  const wsRadar = createSafeSheet(radarData);
  autoFitColumns(wsRadar, radarData);
  XLSX.utils.book_append_sheet(wb, wsRadar, "Parameter Breakdown");

  const safeName = facultyName.replace(/[^a-zA-Z0-9]/g, "_");
  XLSX.writeFile(wb, `MITM_Faculty_Appraisal_${safeName}.xlsx`);
};

/**
 * OPTION 3: CONSOLIDATED SESSION FEEDBACK EXCEL WORKBOOK (STANDARDIZED SECTION STACK)
 * Scoped strictly to session_id:
 * - Sheet 1: Faculty-by-Faculty Section Report (Criteria Averages Stacked Vertically)
 * - Sheet 2: Section Comparative Matrix (Sections vs Faculty)
 * - Sheet 3: Faculty Scorecards Summary
 * - Sheet 4: Session Overview & Turnout Metrics
 * - Sheet 5: 4-Cycle Semester Overview
 */
export const exportSessionConsolidatedExcel = ({
  session = {},
  turnout = {},
  sessionOverallRating = "0.00",
  faculties = [],
  sectionComparativeMatrix = [],
  academicYear = "2025–2026",
  cycleInfo = null
}) => {
  const wb = XLSX.utils.book_new();
  const timestamp = new Date().toLocaleString("en-IN");
  const isIndividualCycle = cycleInfo?.selected_cycle && cycleInfo.selected_cycle !== 'all';
  const totalCycles = parseInt(cycleInfo?.total_cycles || session?.total_cycles, 10) || 4;

  // Sheet 1: Faculty-by-Faculty Section-Wise Breakdown (Standardized Stack)
  const facultySectionRows = [
    ["MAHARAJA INSTITUTE OF TECHNOLOGY MYSORE"],
    [`DEPARTMENT OF ${(session.dept_name || session.dept_id || "ACADEMICS").toUpperCase()}`],
    [isIndividualCycle ? `SESSION FEEDBACK SECTION REPORT — CYCLE ${cycleInfo.selected_cycle}` : `CONSOLIDATED ${totalCycles}-CYCLE SESSION SECTION REPORT`],
    ["Session ID", `#${session.session_id}`],
    ["Target Class Cohort", `Semester ${session.sem} — Section ${session.section || "A"}`],
    ["Academic Year", session.academic_year || academicYear],
    ["Evaluation Stage", cycleInfo?.selected_cycle_name || `Cycle ${session.current_cycle || 1} of ${session.total_cycles || 4}`],
    ["Session Overall Mean", `${sessionOverallRating} / 5.00 (${getPerformanceCategory(sessionOverallRating)})`],
    ["Generated On", timestamp],
    [],
    [
      "#",
      "Faculty ID",
      "Faculty Name",
      "Designation",
      "Course Code",
      "Subject Title",
      "Accreditation Criteria / Section",
      "Question Scope",
      "Section Average (/5.00)",
      "Score %",
      "Benchmark Grade"
    ]
  ];

  let secRowCounter = 1;
  faculties.forEach((f) => {
    const sectionsList = f.sections || [];
    if (sectionsList.length === 0) {
      const fRating = parseFloat(f.avg_rating || 0);
      const fPct = f.score_percentage || ((fRating / 5) * 100).toFixed(1);
      facultySectionRows.push([
        secRowCounter++,
        f.faculty_id || "—",
        f.name || "Unknown",
        f.designation || "Faculty",
        f.course_code || "—",
        f.course_name || "—",
        "Overall Faculty Evaluation",
        "All",
        fRating,
        `${fPct}%`,
        f.performance_category || getPerformanceCategory(f.avg_rating)
      ]);
      return;
    }

    sectionsList.forEach((sec) => {
      const sRating = parseFloat(sec.avg_rating || 0);
      const sPct = sec.score_percentage || ((sRating / 5) * 100).toFixed(1);
      facultySectionRows.push([
        secRowCounter++,
        f.faculty_id || "—",
        f.name || "Unknown",
        f.designation || "Faculty",
        f.course_code || "—",
        f.course_name || "—",
        sec.heading || "General Section",
        sec.question_range || `${sec.questions_count || 0} Qs`,
        sRating,
        `${sPct}%`,
        sec.performance_category || getPerformanceCategory(sec.avg_rating)
      ]);
    });

    // Faculty Overall Summary Row directly after their sections
    const overallNum = parseFloat(f.avg_rating || 0);
    const overallPct = f.score_percentage || ((overallNum / 5) * 100).toFixed(1);
    facultySectionRows.push([
      "",
      f.faculty_id || "—",
      `${f.name || "Unknown"} (OVERALL)`,
      "",
      f.course_code || "—",
      f.course_name || "—",
      "OVERALL FACULTY AVERAGE",
      "All Sections",
      overallNum,
      `${overallPct}%`,
      f.performance_category || getPerformanceCategory(f.avg_rating)
    ]);
    facultySectionRows.push([]); // Blank visual separator before next faculty
  });

  const wsFacultySections = createSafeSheet(facultySectionRows);
  autoFitColumns(wsFacultySections, facultySectionRows);
  XLSX.utils.book_append_sheet(wb, wsFacultySections, "Faculty Section Report");

  // Sheet 2: Section Comparative Matrix (Vertical Criteria Rows vs Faculty Columns)
  if (sectionComparativeMatrix && sectionComparativeMatrix.length > 0) {
    const matrixHeader = [
      ["MAHARAJA INSTITUTE OF TECHNOLOGY MYSORE"],
      ["SECTION-WISE COMPARATIVE MATRIX (ALL FACULTY MEMBERS)"],
      [`Session #${session.session_id} • Semester ${session.sem} Section ${session.section || "A"}`],
      [],
      [
        "Sec#",
        "Accreditation Criteria / Section",
        "Scope",
        ...faculties.map(f => `${f.name} (${f.course_code})`),
        "Cohort Mean (/5.00)"
      ]
    ];

    const matrixData = [...matrixHeader];

    sectionComparativeMatrix.forEach((sec, idx) => {
      const row = [
        `S${sec.section_number || idx + 1}`,
        sec.section_heading || "General Section",
        sec.question_range || "—"
      ];

      faculties.forEach((f) => {
        const fs = (sec.faculty_scores || []).find(s => s.faculty_id === f.faculty_id && s.course_code === f.course_code);
        row.push(fs ? parseFloat(fs.avg_rating || 0) : 0);
      });

      row.push(parseFloat(sec.session_avg || 0));
      matrixData.push(row);
    });

    const wsMatrix = createSafeSheet(matrixData);
    autoFitColumns(wsMatrix, matrixData);
    XLSX.utils.book_append_sheet(wb, wsMatrix, "Section Comparative Matrix");
  }

  // Sheet 3: Faculty Scorecards Overview Summary
  const facultyData = [
    [
      "#",
      "Faculty ID",
      "Faculty Name",
      "Designation",
      "Official Email",
      "Course Code",
      "Subject Title",
      "Average Rating (/5.00)",
      "Score %",
      "Performance Grade",
      "Evaluated Responses",
      "Excellent (5)",
      "Good (4)",
      "Average (3)",
      "Poor (<=2)"
    ]
  ];

  faculties.forEach((f, idx) => {
    const ratingNum = parseFloat(f.avg_rating || 0);
    const pct = f.score_percentage || ((ratingNum / 5) * 100).toFixed(1);
    facultyData.push([
      idx + 1,
      f.faculty_id || "—",
      f.name || "Unknown",
      f.designation || "Faculty",
      f.email || "—",
      f.course_code || "—",
      f.course_name || "—",
      ratingNum,
      `${pct}%`,
      f.performance_category || getPerformanceCategory(f.avg_rating),
      f.feedbacks_count || turnout.completed_students || 0,
      f.distribution?.excellent || 0,
      f.distribution?.good || 0,
      f.distribution?.average || 0,
      f.distribution?.poor || 0
    ]);
  });

  const wsFaculty = createSafeSheet(facultyData);
  autoFitColumns(wsFaculty, facultyData);
  XLSX.utils.book_append_sheet(wb, wsFaculty, "Faculty Scorecards Summary");

  // Sheet 4: Session Overview & Turnout Metrics
  const overviewData = [
    ["MAHARAJA INSTITUTE OF TECHNOLOGY MYSORE"],
    [`DEPARTMENT OF ${(session.dept_name || session.dept_id || "ACADEMICS").toUpperCase()}`],
    ["SESSION FEEDBACK AUDIT & TURNOUT REPORT"],
    ["Session ID", `#${session.session_id}`],
    ["Target Class Cohort", `Semester ${session.sem} — Section ${session.section || "A"}`],
    ["Academic Cycle", session.academic_year || academicYear],
    ["Evaluation Stage", cycleInfo?.selected_cycle_name || `Cycle ${session.current_cycle || 1} of ${session.total_cycles || 4}`],
    ["Generated On", timestamp],
    [],
    ["AUDIT METRIC", "VALUE", "EVALUATION BENCHMARK"],
    ["Total Registered Students in Class", turnout.total_students || 0, "Class Enrolled Roster"],
    ["Total Student Submissions Completed", turnout.completed_students || 0, "Verified Submissions"],
    ["Student Feedback Turnout Rate (%)", `${turnout.turnout_percentage || 0}%`, turnout.turnout_percentage >= 75 ? "Optimal High Turnout (>=75%)" : "Active Turnout"],
    ["Pending / Non-Responding Students", turnout.pending_students || 0, "Awaiting Submission"],
    ["Session Overall Faculty Rating", `${sessionOverallRating || "0.00"} / 5.00`, getPerformanceCategory(sessionOverallRating)],
    ["Total Faculty Members Evaluated", faculties.length || 0, "Assigned Teachers in Session"]
  ];

  const wsOverview = createSafeSheet(overviewData);
  autoFitColumns(wsOverview, overviewData);
  XLSX.utils.book_append_sheet(wb, wsOverview, "Session Overview & Turnout");

  // Sheet 6: Dynamic Longitudinal Summary (if available)
  if (cycleInfo?.cycles_summary && cycleInfo.cycles_summary.length > 0) {
    const cycleOverviewData = [
      ["MAHARAJA INSTITUTE OF TECHNOLOGY MYSORE"],
      [`DEPARTMENT OF ${(session.dept_name || session.dept_id || "ACADEMICS").toUpperCase()}`],
      [`${totalCycles}-CYCLE LONGITUDINAL EVALUATION OVERVIEW`],
      ["Session ID", `#${session.session_id}`],
      ["Target Cohort", `Sem ${session.sem} — Sec ${session.section || "A"}`],
      ["Generated On", timestamp],
      [],
      ["Cycle Number", "Evaluation Stage", "Status", "Average Rating (/5.00)", "Total Student Submissions"],
      ...cycleInfo.cycles_summary.map(c => [
        `Cycle ${c.cycle}`,
        c.name,
        c.has_data ? "Recorded" : "Upcoming / Pending",
        c.has_data ? c.avg_rating : "—",
        c.has_data ? c.submissions_count : 0
      ])
    ];
    const wsCycles = createSafeSheet(cycleOverviewData);
    autoFitColumns(wsCycles, cycleOverviewData);
    XLSX.utils.book_append_sheet(wb, wsCycles, `${totalCycles}-Cycle Semester Overview`);
  }

  const safeSessionId = String(session.session_id || "Session").replace(/[^a-zA-Z0-9]/g, "_");
  const cycleTag = isIndividualCycle ? `_Cycle_${cycleInfo.selected_cycle}` : `_Consolidated_${totalCycles}Cycles`;
  XLSX.writeFile(wb, `MITM_Session_${safeSessionId}${cycleTag}_Detailed_Report.xlsx`);
};

/**
 * OPTION 4: STUDENT PARTICIPATION & DEFAULTER TRACKING EXCEL (.XLSX)
 * Exports filtered student roster (Not Submitted / Missing / Pending / Done / All)
 * with participation timestamps and cohort summary.
 */
export const exportStudentTrackingExcel = ({
  sessionMeta = {},
  cycleNumber = 1,
  cycleName = "Evaluation",
  filterLabel = "All Students",
  filterSlug = "All",
  students = [],
  summaryCounts = {}
}) => {
  const wb = XLSX.utils.book_new();
  const timestamp = new Date().toLocaleString("en-IN");
  const sessionId = sessionMeta.session_id || "N/A";
  const deptName = sessionMeta.dept_name || sessionMeta.dept_id || "Department";

  const totalCount = summaryCounts.total ?? students.length;
  const doneCount = summaryCounts.done ?? students.filter(s => s.status === 'done').length;
  const pendingCount = summaryCounts.pending ?? students.filter(s => s.status === 'pending').length;
  const missingCount = summaryCounts.missing ?? students.filter(s => s.status !== 'done' && s.status !== 'pending').length;
  const turnoutPct = totalCount > 0 ? ((doneCount / totalCount) * 100).toFixed(1) : "0.0";

  const formatTs = (ts) => {
    if (!ts) return "—";
    try {
      return new Date(ts).toLocaleString("en-IN");
    } catch {
      return "—";
    }
  };

  // Sheet 1: Student Tracking List
  const listData = [
    ["MAHARAJA INSTITUTE OF TECHNOLOGY MYSORE"],
    [`DEPARTMENT OF ${String(deptName).toUpperCase()}`],
    [`STUDENT PARTICIPATION TRACKING ROSTER — CYCLE ${cycleNumber} (${cycleName.toUpperCase()})`],
    ["Session ID", `#${sessionId}`],
    ["Target Cohort", `Semester ${sessionMeta.sem || "—"} — Section ${sessionMeta.section || "A"}`],
    ["Filter Scope", filterLabel],
    ["Cycle Turnout Rate", `${turnoutPct}% (${doneCount} of ${totalCount} Completed)`],
    ["Exported On", timestamp],
    [],
    [
      "#",
      "Student USN",
      "Student Name",
      "Official Email",
      "Semester",
      "Section",
      "Participation Status",
      "First Login Time",
      "Submitted Time"
    ]
  ];

  students.forEach((st, idx) => {
    const statusText = st.status === 'done'
      ? "DONE"
      : st.status === 'pending'
        ? "IN-PROGRESS (PENDING)"
        : "MISSING (NOT LOGGED IN)";
    listData.push([
      idx + 1,
      st.usn || "—",
      st.name || "Unknown Student",
      st.email || "—",
      st.sem || sessionMeta.sem || "—",
      st.section || sessionMeta.section || "A",
      statusText,
      formatTs(st.first_login_at),
      formatTs(st.completed_at)
    ]);
  });

  const wsList = createSafeSheet(listData);
  autoFitColumns(wsList, listData);
  XLSX.utils.book_append_sheet(wb, wsList, "Student Tracking List");

  // Sheet 2: Participation Summary
  const summaryData = [
    ["MAHARAJA INSTITUTE OF TECHNOLOGY MYSORE"],
    ["CYCLE PARTICIPATION SUMMARY"],
    ["Session ID", `#${sessionId}`],
    ["Cycle", `Cycle ${cycleNumber} (${cycleName})`],
    ["Export Filter Applied", filterLabel],
    [],
    ["METRIC", "COUNT", "PERCENTAGE"],
    ["Total Enrolled Students", totalCount, "100.0%"],
    ["Completed (Done)", doneCount, `${turnoutPct}%`],
    ["In-Progress (Pending)", pendingCount, totalCount > 0 ? `${((pendingCount / totalCount) * 100).toFixed(1)}%` : "0.0%"],
    ["Missing (Not Logged In)", missingCount, totalCount > 0 ? `${((missingCount / totalCount) * 100).toFixed(1)}%` : "0.0%"],
    ["Records Included in This Export", students.length, totalCount > 0 ? `${((students.length / totalCount) * 100).toFixed(1)}%` : "0.0%"]
  ];

  const wsSummary = createSafeSheet(summaryData);
  autoFitColumns(wsSummary, summaryData);
  XLSX.utils.book_append_sheet(wb, wsSummary, "Participation Summary");

  const safeSessionId = String(sessionId).replace(/[^a-zA-Z0-9]/g, "_");
  const safeFilterSlug = String(filterSlug).replace(/[^a-zA-Z0-9_]/g, "_");
  XLSX.writeFile(wb, `MITM_Tracking_${safeSessionId}_Cycle_${cycleNumber}_${safeFilterSlug}.xlsx`);
};
