import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';

// Helper to load an image URL as Base64 for jsPDF
const getBase64Image = async (url) => {
  try {
    const res = await fetch(url);
    if (!res.ok) return null;
    const blob = await res.blob();
    return new Promise((resolve) => {
      const reader = new FileReader();
      reader.onloadend = () => resolve(reader.result);
      reader.onerror = () => resolve(null);
      reader.readAsDataURL(blob);
    });
  } catch (e) {
    console.warn("Logo could not be loaded for PDF", e);
    return null;
  }
};

// Formats performance grade based on 5-point rating scale
const getPerformanceCategory = (rating) => {
  const num = parseFloat(rating);
  if (isNaN(num)) return "N/A";
  if (num >= 4.5) return "Exemplary (A+)";
  if (num >= 4.0) return "Very Good (A)";
  if (num >= 3.5) return "Good (B+)";
  if (num >= 3.0) return "Satisfactory (B)";
  return "Needs Improvement (C)";
};

// Enhanced Header for MIT Mysore Official Documents
export const addCollegeHeader = async (doc, titleText, subtitleText) => {
  const pageWidth = doc.internal.pageSize.getWidth();

  // Top Accent Stripe (Deep Navy + Gold)
  doc.setFillColor(15, 23, 42); // #0F172A
  doc.rect(0, 0, pageWidth, 4, 'F');
  doc.setFillColor(217, 119, 6); // #D97706 Gold
  doc.rect(0, 3.2, pageWidth, 0.8, 'F');

  // Try loading logo
  const logoBase64 = await getBase64Image('/logo.jpeg');
  if (logoBase64) {
    try {
      doc.addImage(logoBase64, 'JPEG', 14, 8, 22, 22);
    } catch (e) {
      console.warn("Failed to insert logo image", e);
    }
  }

  // Institution Title
  doc.setFont("helvetica", "bold");
  doc.setFontSize(14.5);
  doc.setTextColor(15, 23, 42); // #0F172A
  doc.text("MAHARAJA INSTITUTE OF TECHNOLOGY MYSORE", 39, 15);

  // Accreditations Subtitle
  doc.setFont("helvetica", "normal");
  doc.setFontSize(7.8);
  doc.setTextColor(71, 85, 105); // #475569 Slate Grey
  doc.text("Affiliated to VTU Belagavi | Approved by AICTE, New Delhi | Accredited by NBA & NAAC", 39, 20);
  doc.text("An ISO 9001:2015 Certified Institution • Mandya / Mysore, Karnataka", 39, 24);

  // Document Title Text
  if (titleText) {
    doc.setFont("helvetica", "bold");
    doc.setFontSize(10.5);
    doc.setTextColor(15, 23, 42); // #0F172A Deep Slate / Charcoal
    doc.text(titleText.toUpperCase(), 39, 29.5);
  }

  if (subtitleText) {
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8);
    doc.setTextColor(100, 116, 139);
    doc.text(subtitleText, 39, 34);
  }

  // Dual-tone Accent Divider Line
  const lineY = subtitleText ? 37 : 33;
  doc.setDrawColor(30, 58, 138); // Royal Navy
  doc.setLineWidth(1.2);
  doc.line(14, lineY, pageWidth - 14, lineY);

  doc.setDrawColor(217, 119, 6); // Gold Accent
  doc.setLineWidth(0.4);
  doc.line(14, lineY + 1.2, pageWidth - 14, lineY + 1.2);

  return lineY + 5;
};

// Add standard footer with page numbers
export const addFooters = (
  doc,
  footerLeftText = "MITM ABHIPRAYA • Maharaja Institute of Technology Mysore • Official Academic Feedback Audit Record"
) => {
  const totalPages = doc.internal.getNumberOfPages();
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const timestamp = new Date().toLocaleString('en-IN', {
    day: '2-digit', month: 'short', year: 'numeric',
    hour: '2-digit', minute: '2-digit', hour12: true
  });

  for (let i = 1; i <= totalPages; i++) {
    doc.setPage(i);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(7.5);
    doc.setTextColor(148, 163, 184);

    doc.setDrawColor(226, 232, 240);
    doc.setLineWidth(0.3);
    doc.line(14, pageHeight - 12, pageWidth - 14, pageHeight - 12);

    doc.text(footerLeftText, 14, pageHeight - 7);
    doc.text(`Generated on: ${timestamp}  |  Page ${i} of ${totalPages}`, pageWidth - 14, pageHeight - 7, { align: "right" });
  }
};

/**
 * OPTION 1: DEPARTMENT CONSOLIDATED PDF REPORT
 * Exports Entire Department Average + Faculty One-by-One Table
 * (No Active Session references included)
 */
export const generateDepartmentConsolidatedPdf = async ({
  deptName,
  dept_id,
  analytics = {},
  faculties = [],
  exportSummary = null,
  includeGraphs = true,
  academicYear = "2025–2026"
}) => {
  const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const marginX = 14;
  const contentWidth = pageWidth - marginX * 2;
  const startY = await addCollegeHeader(
    doc,
    "CONSOLIDATED ACADEMIC EVALUATION REPORT"
  );

  const deptOverall = exportSummary?.department?.avg_rating ?? analytics.avgRating ?? "0.00";
  const deptSections = Array.isArray(exportSummary?.sectionSummary) ? exportSummary.sectionSummary : [];

  // 1. Department Summary Cards Box (Cleaned: No Faculty or Student counts)
  autoTable(doc, {
    startY: startY,
    head: [[
      "Department / Program",
      "Department Overall Rating",
      "Performance Benchmark",
      "Academic Evaluation Year"
    ]],
    body: [[
      `Dept. of ${deptName || dept_id}`,
      `${deptOverall} / 5.00`,
      getPerformanceCategory(deptOverall),
      academicYear
    ]],
    theme: "plain",
    styles: {
      fontSize: 9,
      cellPadding: 3,
      halign: "center",
      font: "helvetica",
      textColor: [15, 23, 42]
    },
    headStyles: {
      fillColor: [241, 245, 249],
      textColor: [71, 85, 105],
      fontStyle: "bold",
      fontSize: 8.5
    },
    bodyStyles: {
      fontSize: 10.5,
      fontStyle: "bold",
      textColor: [30, 58, 138]
    },
    tableLineColor: [203, 213, 225],
    tableLineWidth: 0.3,
    didParseCell: (data) => {
      if (data.section === "body" && (data.column.index === 1 || data.column.index === 2)) {
        const num = parseFloat(deptOverall);
        if (!isNaN(num) && num <= 3.0) {
          data.cell.styles.textColor = [220, 38, 38]; // Bold Red for < 3.0
          data.cell.styles.fontStyle = "bold";
        }
      }
    }
  });

  let nextAfterDeptSectionY = doc.lastAutoTable.finalY + 6;
  if (deptSections.length > 0) {
    nextAfterDeptSectionY = appendSectionSummaryAndGraphPdf(doc, {
      entityTitle: `Department Section-by-Section Criteria Averages (Dept. of ${deptName || dept_id})`,
      sections: deptSections.map((s) => ({
        heading: s.heading || s.section_heading,
        avg_rating: Number(s.avg_rating || 0).toFixed(2),
        score_percentage: s.score_percentage || ((Number(s.avg_rating || 0) / 5) * 100).toFixed(1),
        performance_category: s.performance_category || getPerformanceCategory(s.avg_rating),
        rating_distribution: s.rating_distribution
      })),
      overallRating: deptOverall,
      marginX,
      startY: nextAfterDeptSectionY,
      contentWidth,
      pageHeight,
      includeGraphs
    });
  }

  // Section Heading
  let tableStartY = nextAfterDeptSectionY;
  if (tableStartY > pageHeight - 36) {
    doc.addPage();
    tableStartY = 18;
  }
  doc.setFont("helvetica", "bold");
  doc.setFontSize(10.5);
  doc.setTextColor(15, 23, 42);
  doc.text("Faculty Performance Roster (One-by-One Evaluation)", 14, tableStartY);

  // 2. Faculty One-by-One Table
  const facultyRows = faculties.map((f, index) => {
    const rating = f.avgRating !== undefined && f.avgRating !== "N/A" 
      ? parseFloat(f.avgRating).toFixed(2) 
      : "N/A";
    return [
      index + 1,
      f.name || "Unknown Faculty",
      f.designation || "Faculty",
      f.email || "—",
      rating !== "N/A" ? `${rating} / 5.00` : "No Ratings Yet",
      getPerformanceCategory(rating)
    ];
  });

  autoTable(doc, {
    startY: tableStartY + 3,
    head: [["#", "Faculty Name", "Designation", "Official Email", "Average Rating", "Performance Category"]],
    body: facultyRows.length > 0 ? facultyRows : [["—", "No faculty registered in department", "—", "—", "—", "—"]],
    theme: "striped",
    styles: {
      fontSize: 8.5,
      cellPadding: 2.8,
      textColor: [30, 41, 59],
      font: "helvetica"
    },
    headStyles: {
      fillColor: [30, 58, 138], // Royal Navy
      textColor: [255, 255, 255],
      fontStyle: "bold",
      fontSize: 8.5
    },
    alternateRowStyles: {
      fillColor: [248, 250, 252]
    },
    columnStyles: {
      0: { halign: "center", cellWidth: 10 },
      1: { fontStyle: "bold" },
      4: { halign: "center", fontStyle: "bold", textColor: [30, 58, 138] },
      5: { halign: "center" }
    },
    didParseCell: (data) => {
      if (data.section === "body") {
        const ratingStr = String(data.row.raw[4] || "");
        const num = parseFloat(ratingStr);
        if (!isNaN(num) && num < 3.0) {
          if (data.column.index === 4 || data.column.index === 5) {
            data.cell.styles.textColor = [220, 38, 38]; // Bold Red for ratings below 3
            data.cell.styles.fontStyle = "bold";
          }
        }
      }
    }
  });

  // 3. Institutional Sign-off Block
  let finalY = doc.lastAutoTable.finalY + 18;
  if (finalY > pageHeight - 40) {
    doc.addPage();
    finalY = 30;
  }

  doc.setFont("helvetica", "normal");
  doc.setFontSize(8.5);
  doc.setTextColor(71, 85, 105);

  // Signature Dotted Lines
  const col1X = 20;
  const col2X = pageWidth - 65;

  doc.text("......................................................", col1X, finalY);
  doc.text("Head of Department (HOD)", col1X + 5, finalY + 5);
  doc.setFont("helvetica", "bold");
  doc.text(`Dept. of ${deptName || dept_id}`, col1X + 5, finalY + 9);

  doc.setFont("helvetica", "normal");
  doc.text("......................................................", col2X, finalY);
  doc.text("Principal / Academic Dean", col2X + 5, finalY + 5);
  doc.setFont("helvetica", "bold");
  doc.text("Maharaja Institute of Technology Mysore", col2X + 5, finalY + 9);

  // Add Footers to all pages
  addFooters(doc);

  // Save the PDF
  const filename = `MITM_Dept_Consolidated_Report_${(deptName || dept_id).replace(/\s+/g, '_')}.pdf`;
  doc.save(filename);
};

/**
 * OPTION 2: INDIVIDUAL FACULTY PERFORMANCE APPRAISAL PDF
 * Exports only that selected faculty's detailed outcomes:
 * Course breakdown, 5-Pillar Radar scores, qualitative student remarks & 3 signature blocks.
 * (No Active Session references included)
 */
export const generateFacultyAppraisalPdf = async ({
  facultyProfile = {},
  analytics = {},
  deptName = "Computer Science & Engineering",
  includeGraphs = true,
  academicYear = "2025–2026"
}) => {
  const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const marginX = 14;
  const contentWidth = pageWidth - marginX * 2;
  const facultyName = facultyProfile.name || "Faculty Member";
  const facSections = Array.isArray(analytics.sections) ? analytics.sections : [];

  const startY = await addCollegeHeader(
    doc,
    "FACULTY ACADEMIC APPRAISAL & EVALUATION REPORT"
  );

  // 1. Faculty Metadata Profile Card (No active session status)
  const overallRating = analytics.avgRating ? parseFloat(analytics.avgRating).toFixed(2) : "0.00";
  const grade = getPerformanceCategory(overallRating);

  autoTable(doc, {
    startY: startY,
    head: [["Faculty Profile Details", "Appraisal Summary"]],
    body: [
      [
        `Faculty Name: ${facultyName}\nDepartment: ${deptName || facultyProfile.dept_name || 'N/A'}\nDesignation: ${facultyProfile.designation || 'Faculty Member'}\nEmail: ${facultyProfile.email || 'N/A'}`,
        `Overall Score: ${overallRating} / 5.00\nPerformance Grade: ${grade}\nInstitutional Standing: Accredited\nAudit Cycle: Academic Year ${academicYear}`
      ]
    ],
    theme: "plain",
    styles: {
      fontSize: 8.5,
      cellPadding: 3.5,
      font: "helvetica",
      textColor: [15, 23, 42],
      lineColor: [226, 232, 240],
      lineWidth: 0.3
    },
    headStyles: {
      fillColor: [241, 245, 249],
      textColor: [30, 58, 138],
      fontStyle: "bold"
    },
    columnStyles: {
      1: { fontStyle: "bold", halign: "left" }
    }
  });

  // 1b. Section-by-Section Criteria Averages + Overall Average + Horizontal 1-5 Bar Graph Directly Below
  let afterSectionBlockY = doc.lastAutoTable.finalY + 6;
  if (facSections.length > 0) {
    afterSectionBlockY = appendSectionSummaryAndGraphPdf(doc, {
      entityTitle: `Section-by-Section Criteria Averages — ${facultyName}`,
      sections: facSections,
      overallRating,
      marginX,
      startY: afterSectionBlockY,
      contentWidth,
      pageHeight,
      includeGraphs
    });
  }

  // 2. Course-wise Performance Breakdown
  let subjectStartY = afterSectionBlockY;
  if (subjectStartY > pageHeight - 36) {
    doc.addPage();
    subjectStartY = 18;
  }
  doc.setFont("helvetica", "bold");
  doc.setFontSize(10);
  doc.setTextColor(15, 23, 42);
  doc.text("Course Evaluation & Subject-Wise Performance", 14, subjectStartY);

  const subjectRows = (analytics.subjectData || []).map((sub, idx) => {
    const score = parseFloat(sub.avg_rating || 0).toFixed(2);
    return [
      idx + 1,
      sub.course_code || "—",
      sub.course_name || "Course Subject",
      `${score} / 5.00`,
      getPerformanceCategory(score)
    ];
  });

  autoTable(doc, {
    startY: subjectStartY + 2.5,
    head: [["#", "Course Code", "Course Title", "Average Rating", "Performance Category"]],
    body: subjectRows.length > 0 ? subjectRows : [["—", "—", "No individual course feedback recorded yet", "—", "—"]],
    theme: "striped",
    styles: {
      fontSize: 8,
      cellPadding: 2.2,
      font: "helvetica",
      textColor: [30, 41, 59]
    },
    headStyles: {
      fillColor: [30, 58, 138],
      textColor: [255, 255, 255],
      fontStyle: "bold"
    },
    alternateRowStyles: {
      fillColor: [248, 250, 252]
    },
    columnStyles: {
      0: { halign: "center", cellWidth: 8 },
      3: { halign: "center", fontStyle: "bold", textColor: [30, 58, 138] },
      4: { halign: "center" }
    },
    didParseCell: (data) => {
      if (data.section === "body") {
        const scoreStr = String(data.row.raw[3] || "");
        const num = parseFloat(scoreStr);
        if (!isNaN(num) && num < 3.0) {
          if (data.column.index === 3 || data.column.index === 4) {
            data.cell.styles.textColor = [220, 38, 38]; // Bold Red for courses below 3
            data.cell.styles.fontStyle = "bold";
          }
        }
      }
    }
  });

  // 3. Teaching Quality Parameter Breakdown (Radar / Questions)
  const radarStartY = doc.lastAutoTable.finalY + 6;
  doc.setFont("helvetica", "bold");
  doc.setFontSize(10);
  doc.setTextColor(15, 23, 42);
  doc.text("Teaching Quality & Accreditation Parameter Breakdown (NBA / NAAC)", 14, radarStartY);

  const radarRows = (analytics.radarData || []).map((q, idx) => {
    const score = parseFloat(q.avg_rating || 0).toFixed(2);
    return [
      idx + 1,
      q.question || `Parameter ${idx + 1}`,
      `${score} / 5.00`,
      getPerformanceCategory(score)
    ];
  });

  autoTable(doc, {
    startY: radarStartY + 2.5,
    head: [["#", "Assessment Parameter / Question", "Score", "Rating Grade"]],
    body: radarRows.length > 0 ? radarRows : [["—", "General Pedagogical Evaluation", `${overallRating} / 5.00`, grade]],
    theme: "striped",
    styles: {
      fontSize: 8,
      cellPadding: 2.2,
      font: "helvetica",
      textColor: [30, 41, 59]
    },
    headStyles: {
      fillColor: [15, 23, 42],
      textColor: [255, 255, 255],
      fontStyle: "bold"
    },
    columnStyles: {
      0: { halign: "center", cellWidth: 8 },
      2: { halign: "center", fontStyle: "bold" },
      3: { halign: "center" }
    },
    didParseCell: (data) => {
      if (data.section === "body") {
        const scoreStr = String(data.row.raw[2] || "");
        const num = parseFloat(scoreStr);
        if (!isNaN(num) && num < 3.0) {
          if (data.column.index === 2 || data.column.index === 3) {
            data.cell.styles.textColor = [220, 38, 38]; // Bold Red for parameters below 3
            data.cell.styles.fontStyle = "bold";
          }
        }
      }
    }
  });

  // 4. Tripartite Formal Signature Blocks
  let finalY = doc.lastAutoTable.finalY + 18;
  if (finalY > pageHeight - 35) {
    doc.addPage();
    finalY = 30;
  }

  doc.setFont("helvetica", "normal");
  doc.setFontSize(8);
  doc.setTextColor(71, 85, 105);

  const s1 = 16;
  const s2 = (pageWidth / 2) - 25;
  const s3 = pageWidth - 65;

  doc.text("............................................", s1, finalY);
  doc.text("Faculty Signature", s1 + 4, finalY + 4.5);
  doc.setFont("helvetica", "bold");
  doc.text(facultyName, s1 + 4, finalY + 8.5);

  doc.setFont("helvetica", "normal");
  doc.text("............................................", s2, finalY);
  doc.text("Head of Department (HOD)", s2 + 2, finalY + 4.5);
  doc.setFont("helvetica", "bold");
  doc.text(`Dept. of ${deptName}`, s2 + 2, finalY + 8.5);

  doc.setFont("helvetica", "normal");
  doc.text("............................................", s3, finalY);
  doc.text("Principal / Academic Dean", s3 + 2, finalY + 4.5);
  doc.setFont("helvetica", "bold");
  doc.text("Maharaja Inst. of Technology", s3 + 2, finalY + 8.5);

  // Add Footers
  addFooters(doc);

  // Save the PDF
  const safeName = facultyName.replace(/[^a-zA-Z0-9]/g, '_');
  const filename = `MITM_Faculty_Appraisal_${safeName}.pdf`;
  doc.save(filename);
};

/**
 * OPTION 3: CONSOLIDATED SESSION FACULTY FEEDBACK REPORT (STANDARDIZED SECTION STACK)
 * Scoped strictly to session_id:
 * - Session Demographics & Student Participation Turnout (%)
 * - Faculty-by-Faculty Section-Wise Criteria Breakdown (Zero redundant question lists)
 * - Session Cohort Consolidated Benchmark Strip
 * - Formal Tripartite Institutional Signatures (Coordinator, HOD, Principal)
 */
export const generateSessionConsolidatedPdf = async ({
  session = {},
  turnout = {},
  sessionOverallRating = "0.00",
  faculties = [],
  questionBreakdown = [],
  academicYear = "2025–2026",
  cycleInfo = null,
  includeGraphs = true
}) => {
  const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const marginX = 14;
  const contentWidth = pageWidth - marginX * 2; // 182mm on A4

  const isIndividualCycle = cycleInfo?.selected_cycle && cycleInfo.selected_cycle !== 'all';
  const totalCycles = parseInt(cycleInfo?.total_cycles || session?.total_cycles, 10) || 4;
  const reportTitle = isIndividualCycle
    ? `SESSION FEEDBACK REPORT — CYCLE ${cycleInfo.selected_cycle}`
    : `CONSOLIDATED ${totalCycles}-CYCLE SESSION FEEDBACK REPORT`;
  const reportSubtitle = isIndividualCycle
    ? `${cycleInfo.selected_cycle_name} • Session #${session.session_id || "N/A"}`
    : `Academic Audit & Criteria Evaluation • Session #${session.session_id || "N/A"}`;

  const startY = await addCollegeHeader(
    doc,
    reportTitle,
    reportSubtitle
  );

  // 1. Session Metadata & Turnout Header Strip (Compact, single-table)
  autoTable(doc, {
    startY: startY,
    head: [[
      "Session ID",
      "Department / Program",
      "Target Cohort",
      "Academic Year",
      "Evaluation Stage",
      "Student Turnout",
      "Session Mean"
    ]],
    body: [[
      `#${session.session_id}`,
      `Dept. of ${session.dept_name || session.dept_id}`,
      `Sem ${session.sem} — Sec ${session.section || "A"}`,
      session.academic_year || academicYear,
      cycleInfo?.selected_cycle_name || `Cycle ${session.current_cycle || 1} of ${session.total_cycles || 4}`,
      `${turnout.turnout_percentage || 0}% (${turnout.completed_students || 0}/${turnout.total_students || 0})`,
      `${sessionOverallRating || "0.00"} / 5.00`
    ]],
    theme: "plain",
    styles: {
      fontSize: 7.5,
      cellPadding: 2.2,
      halign: "center",
      font: "helvetica",
      textColor: [15, 23, 42]
    },
    headStyles: {
      fillColor: [241, 245, 249],
      textColor: [71, 85, 105],
      fontStyle: "bold",
      fontSize: 7.2
    },
    bodyStyles: {
      fontSize: 8.2,
      fontStyle: "bold",
      textColor: [30, 58, 138]
    },
    tableLineColor: [203, 213, 225],
    tableLineWidth: 0.3,
    didParseCell: (data) => {
      if (data.section === "body" && data.column.index === 5) {
        data.cell.styles.textColor = [22, 101, 52]; // Green
      }
    }
  });

  // Helper to resolve grade badge colors
  const getGradeColor = (ratingNum) => {
    if (isNaN(ratingNum) || ratingNum <= 0) return [100, 116, 139];
    if (ratingNum >= 4.5) return [22, 163, 74];   // Green
    if (ratingNum >= 4.0) return [37, 99, 235];   // Royal Blue
    if (ratingNum >= 3.5) return [217, 119, 6];   // Amber
    if (ratingNum >= 3.0) return [100, 116, 139]; // Slate
    return [220, 38, 38];                         // Red
  };

  // Fallback section grouping if pre-computed sections are absent
  const resolveFacultySections = (f) => {
    if (f.sections && f.sections.length > 0) {
      return f.sections;
    }
    if (questionBreakdown && questionBreakdown.length > 0) {
      const grouped = new Map();
      questionBreakdown.forEach((qb, idx) => {
        const heading = qb.question_heading || "General Accreditation Criteria";
        if (!grouped.has(heading)) {
          grouped.set(heading, { heading, qNumbers: [] });
        }
        grouped.get(heading).qNumbers.push(qb.question_number || idx + 1);
      });
      const avg = f.avg_rating || "0.00";
      const pct = f.score_percentage || ((parseFloat(avg) / 5) * 100).toFixed(1);
      const grade = f.performance_category || getPerformanceCategory(avg);
      return Array.from(grouped.values()).map(g => ({
        heading: g.heading,
        question_range: g.qNumbers.length > 1 ? `Q${g.qNumbers[0]}–Q${g.qNumbers[g.qNumbers.length - 1]}` : `Q${g.qNumbers[0]}`,
        avg_rating: avg,
        score_percentage: pct,
        performance_category: grade
      }));
    }
    return [];
  };

  // 2. Faculty-by-Faculty Section-Wise Stacked Blocks
  let currentY = doc.lastAutoTable.finalY + 6;

  if (faculties.length === 0) {
    doc.setFont("helvetica", "italic");
    doc.setFontSize(9.5);
    doc.setTextColor(100, 116, 139);
    doc.text("No faculty feedback evaluations recorded for this session cohort yet.", marginX, currentY + 4);
    currentY += 14;
  }

  faculties.forEach((f, fIdx) => {
    const sections = resolveFacultySections(f);
    const estRows = Math.max(sections.length, 1);
    const estCardHeight = 11.5 + (estRows + 1) * 6.8 + 5;

    // Prevent splitting a faculty card across a page boundary
    if (fIdx > 0 && currentY + Math.min(estCardHeight, 70) > pageHeight - 18) {
      doc.addPage();
      currentY = 16;
    }

    const avgNum = parseFloat(f.avg_rating || 0);
    const overallScoreStr = f.avg_rating || "0.00";
    const pct = f.score_percentage || ((avgNum / 5) * 100).toFixed(1);
    const grade = f.performance_category || getPerformanceCategory(overallScoreStr);
    const submissionsCount = f.feedbacks_count || turnout.completed_students || 0;
    const gradeRgb = getGradeColor(avgNum);

    // Draw Executive Dark Faculty Banner
    const bannerHeight = 11;
    doc.setFillColor(15, 23, 42); // #0F172A
    doc.roundedRect(marginX, currentY, contentWidth, bannerHeight, 1.5, 1.5, 'F');

    // Index badge [1], [2], ...
    doc.setFillColor(30, 58, 138); // #1E3A8A
    doc.roundedRect(marginX + 2.5, currentY + 2.5, 6, 6, 1, 1, 'F');
    doc.setFont("helvetica", "bold");
    doc.setFontSize(8.5);
    doc.setTextColor(255, 255, 255);
    doc.text(String(fIdx + 1), marginX + 5.5, currentY + 6.7, { align: "center" });

    // Left: Faculty Name & Subject
    const textLeftX = marginX + 11;
    doc.setFont("helvetica", "bold");
    doc.setFontSize(9.5);
    doc.setTextColor(255, 255, 255);
    const nameLabel = f.name || "Faculty Member";
    doc.text(nameLabel, textLeftX, currentY + 4.7);

    doc.setFont("helvetica", "normal");
    doc.setFontSize(7.5);
    doc.setTextColor(203, 213, 225); // Slate-300
    const subjectLine = `${f.course_name || "Subject"} (${f.course_code || "—"})  •  ${f.designation || "Faculty"}  •  ${submissionsCount} Responses`;
    doc.text(subjectLine.substring(0, 68), textLeftX, currentY + 9);

    // Right: Grade Badge + Overall Score Pill
    const gradeBadgeWidth = 31;
    const gradeBadgeX = pageWidth - marginX - gradeBadgeWidth - 2;
    doc.setFillColor(gradeRgb[0], gradeRgb[1], gradeRgb[2]);
    doc.roundedRect(gradeBadgeX, currentY + 2.5, gradeBadgeWidth, 6, 1, 1, 'F');
    doc.setFont("helvetica", "bold");
    doc.setFontSize(7.2);
    doc.setTextColor(255, 255, 255);
    doc.text(grade, gradeBadgeX + gradeBadgeWidth / 2, currentY + 6.5, { align: "center" });

    // Overall Score Text Pill (to the left of grade badge)
    const scorePillWidth = 37;
    const scorePillX = gradeBadgeX - scorePillWidth - 2.5;
    doc.setFillColor(30, 41, 59); // #1E293B
    doc.roundedRect(scorePillX, currentY + 2.5, scorePillWidth, 6, 1, 1, 'F');
    doc.setFont("helvetica", "bold");
    doc.setFontSize(7.5);
    doc.setTextColor(248, 250, 252);
    doc.text(`${overallScoreStr} / 5.00 (${pct}%)`, scorePillX + scorePillWidth / 2, currentY + 6.5, { align: "center" });

    // Section-by-Section Criteria Sub-Table directly beneath the banner
    const sectionRows = sections.length > 0
      ? [
          ...sections.map((sec, sIdx) => {
            const sRating = sec.avg_rating || "0.00";
            const sNum = parseFloat(sRating);
            const sPct = sec.score_percentage || ((sNum / 5) * 100).toFixed(1);
            const sGrade = sec.performance_category || getPerformanceCategory(sRating);
            const qRangeLabel = sec.question_range ? ` (${sec.question_range})` : "";
            const headingLabel = `Section ${sIdx + 1}: ${sec.heading || "Criteria"}${qRangeLabel}`;
            return [
              headingLabel,
              `${sRating} / 5.00`,
              `${sPct}%`,
              sGrade
            ];
          }),
          ["OVERALL AVERAGE (ALL SECTIONS)", `${overallScoreStr} / 5.00`, `${pct}%`, grade]
        ]
      : [["No section evaluation scores recorded yet", "0.00 / 5.00", "0.0%", "N/A"]];

    autoTable(doc, {
      startY: currentY + bannerHeight,
      head: [["Accreditation Criteria / Section", "Section Avg", "Score %", "Benchmark Grade"]],
      body: sectionRows,
      theme: "striped",
      margin: { left: marginX, right: marginX },
      headStyles: {
        fillColor: [241, 245, 249],
        textColor: [71, 85, 105],
        fontStyle: "bold",
        fontSize: 7.2,
        cellPadding: 2
      },
      styles: {
        fontSize: 7.8,
        cellPadding: 2.1,
        font: "helvetica",
        textColor: [30, 41, 59],
        valign: "middle"
      },
      alternateRowStyles: {
        fillColor: [248, 250, 252]
      },
      tableLineColor: [203, 213, 225],
      tableLineWidth: 0.25,
      columnStyles: {
        0: { cellWidth: 94, fontStyle: "bold", textColor: [15, 23, 42] },
        1: { cellWidth: 30, halign: "center", fontStyle: "bold", textColor: [30, 58, 138] },
        2: { cellWidth: 22, halign: "center", fontStyle: "bold", textColor: [71, 85, 105] },
        3: { cellWidth: 36, halign: "center", fontStyle: "bold" }
      },
      didParseCell: (data) => {
        if (data.section === "head" && data.column.index >= 1) {
          data.cell.styles.halign = "center";
        }
        if (data.section === "body" && (data.column.index === 1 || data.column.index === 3)) {
          const valNum = parseFloat(data.row.raw[1]);
          if (!isNaN(valNum) && valNum > 0) {
            if (valNum >= 4.5) data.cell.styles.textColor = [22, 101, 52];       // Green
            else if (valNum >= 4.0) data.cell.styles.textColor = [29, 78, 216];  // Blue
            else if (valNum >= 3.5) data.cell.styles.textColor = [180, 83, 9];   // Amber
            else if (valNum < 3.0) data.cell.styles.textColor = [185, 28, 28];   // Red
          }
        }
        if (data.section === "body" && sections.length > 0 && data.row.index === sectionRows.length - 1) {
          data.cell.styles.fillColor = [254, 243, 199];
          data.cell.styles.textColor = [15, 23, 42];
          data.cell.styles.fontStyle = "bold";
        }
      }
    });

    currentY = doc.lastAutoTable.finalY + 5.5;

    // Horizontal 1–5 Rating Distribution Graph per Section (pure vector graphics)
    const hasHistogramData = sections.some((s) => (s.rating_distribution?.total || 0) > 0);
    if (includeGraphs && hasHistogramData) {
      currentY = drawFacultySectionRatingGraph(doc, {
        facultyName: nameLabel,
        sections,
        marginX,
        startY: currentY,
        contentWidth,
        pageHeight
      });
    }
  });

  // 3. Session Cohort Consolidated Benchmark Strip
  if (currentY + 18 > pageHeight - 36) {
    doc.addPage();
    currentY = 18;
  }

  doc.setFillColor(239, 246, 255); // #EFF6FF
  doc.setDrawColor(191, 219, 254); // #BFDBFE
  doc.setLineWidth(0.4);
  doc.roundedRect(marginX, currentY, contentWidth, 10, 1.5, 1.5, 'FD');

  doc.setFont("helvetica", "bold");
  doc.setFontSize(8.2);
  doc.setTextColor(30, 58, 138);
  doc.text("SESSION COHORT CONSOLIDATED BENCHMARK", marginX + 4, currentY + 6.2);

  const cohortGrade = getPerformanceCategory(sessionOverallRating);
  const summaryRight = `Class Mean: ${sessionOverallRating || "0.00"} / 5.00 (${cohortGrade})   |   Turnout: ${turnout.turnout_percentage || 0}%   |   NBA / NAAC Record`;
  doc.setFontSize(8);
  doc.text(summaryRight, pageWidth - marginX - 4, currentY + 6.2, { align: "right" });

  // 4. Formal Tripartite Verification Signatures Block
  let finalY = currentY + 24;
  if (finalY > pageHeight - 25) {
    doc.addPage();
    finalY = 30;
  }

  doc.setFont("helvetica", "normal");
  doc.setFontSize(8);
  doc.setTextColor(71, 85, 105);

  const s1 = 16;
  const s2 = (pageWidth / 2) - 24;
  const s3 = pageWidth - 68;
  const deptLabel = `Dept. of ${session.dept_name || session.dept_id || "Academics"}`;

  doc.text("............................................", s1, finalY);
  doc.text("Feedback Coordinator", s1 + 4, finalY + 4.5);
  doc.setFont("helvetica", "bold");
  doc.text(deptLabel.substring(0, 32), s1 + 4, finalY + 8.5);

  doc.setFont("helvetica", "normal");
  doc.text("............................................", s2, finalY);
  doc.text("Head of Department (HOD)", s2 + 2, finalY + 4.5);
  doc.setFont("helvetica", "bold");
  doc.text(deptLabel.substring(0, 32), s2 + 2, finalY + 8.5);

  doc.setFont("helvetica", "normal");
  doc.text("............................................", s3, finalY);
  doc.text("Principal / Academic Dean", s3 + 2, finalY + 4.5);
  doc.setFont("helvetica", "bold");
  doc.text("Maharaja Inst. of Technology Mysore", s3 + 2, finalY + 8.5);

  // Add Footers
  addFooters(doc);

  // Save the PDF
  const safeSessionId = String(session.session_id || "Session").replace(/[^a-zA-Z0-9]/g, '_');
  const cycleTag = isIndividualCycle ? `_Cycle_${cycleInfo.selected_cycle}` : `_Consolidated_${totalCycles}Cycles`;
  const filename = `MITM_Session_${safeSessionId}${cycleTag}_Report.pdf`;
  doc.save(filename);
};

// Rating 1–5 Series Colors (aligned to standard grouped feedback histogram palette)
const RATING_SCALE_SERIES = [
  { rating: 1, label: '1', rgb: [51, 102, 204] },  // Royal Blue
  { rating: 2, label: '2', rgb: [220, 57, 18] },   // Red
  { rating: 3, label: '3', rgb: [255, 153, 0] },   // Amber / Orange
  { rating: 4, label: '4', rgb: [16, 150, 24] },   // Green
  { rating: 5, label: '5', rgb: [153, 0, 153] }    // Purple
];

function computeNiceAxisMax(rawMax) {
  if (rawMax <= 4) return 4;
  const rawStep = Math.ceil(rawMax / 4);
  const magnitude = Math.pow(10, Math.floor(Math.log10(rawStep)));
  const norm = rawStep / magnitude;
  let niceNorm = 1;
  if (norm > 5) niceNorm = 10;
  else if (norm > 2) niceNorm = 5;
  else if (norm > 1) niceNorm = 2;
  return niceNorm * magnitude * 4;
}

function drawGraphBoxHeader(doc, { title, x, y, width }) {
  const headerH = 6.5;
  doc.setFillColor(241, 245, 249);
  doc.setDrawColor(203, 213, 225);
  doc.setLineWidth(0.25);
  doc.rect(x, y, width, headerH, 'FD');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.1);
  doc.setTextColor(15, 23, 42);
  doc.text(title, x + 3, y + 4.3);

  // Right-aligned 1..5 Color Legend
  let legX = x + width - 56;
  doc.setFontSize(6.6);
  doc.setTextColor(71, 85, 105);
  doc.text('Scale:', legX - 10, y + 4.3);
  RATING_SCALE_SERIES.forEach((item) => {
    doc.setFillColor(item.rgb[0], item.rgb[1], item.rgb[2]);
    doc.rect(legX, y + 2, 2.6, 2.6, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(30, 41, 59);
    doc.text(item.label, legX + 3.4, y + 4.3);
    legX += 10.6;
  });

  return y + headerH;
}

/**
 * Draws a crisp horizontal 1–5 grouped bar histogram across all sections for one faculty.
 */
function drawFacultySectionRatingGraph(doc, { facultyName, sections, marginX, startY, contentWidth, pageHeight }) {
  const sectionsWithData = sections.filter((s) => (s.rating_distribution?.total || 0) > 0);
  if (sectionsWithData.length === 0) return startY;

  let rawMax = 0;
  sectionsWithData.forEach((sec) => {
    const dist = sec.rating_distribution || {};
    RATING_SCALE_SERIES.forEach((s) => {
      rawMax = Math.max(rawMax, dist[s.rating] || 0);
    });
  });

  const axisMax = computeNiceAxisMax(rawMax);
  const labelWidth = 48;
  const rightCountMargin = 10;
  const plotX = marginX + labelWidth + 4;
  const plotWidth = contentWidth - labelWidth - rightCountMargin - 6;
  const clusterH = 12.6;
  const barH = 1.75;
  const barGap = 0.42;

  let y = startY;
  const minInitialSpace = 6.5 + clusterH + 6;
  if (y + minInitialSpace > pageHeight - 16) {
    doc.addPage();
    y = 16;
  }

  let boxTopY = y;
  y = drawGraphBoxHeader(doc, {
    title: 'SECTION RATING DISTRIBUTION (1–5 RESPONSE COUNTS)',
    x: marginX,
    y,
    width: contentWidth
  });

  const drawVerticalGridAndBorder = (segmentTopY, segmentBottomY) => {
    doc.setDrawColor(226, 232, 240);
    doc.setLineWidth(0.2);
    for (let t = 0; t <= 4; t++) {
      const gx = plotX + (t / 4) * plotWidth;
      doc.line(gx, segmentTopY, gx, segmentBottomY);
    }
    doc.setDrawColor(203, 213, 225);
    doc.setLineWidth(0.25);
    doc.rect(marginX, segmentTopY, contentWidth, segmentBottomY - segmentTopY, 'S');
  };

  let segmentStartY = y;

  sectionsWithData.forEach((sec, idx) => {
    if (y + clusterH + 6 > pageHeight - 16) {
      drawVerticalGridAndBorder(segmentStartY, y);
      doc.addPage();
      y = 16;
      boxTopY = y;
      y = drawGraphBoxHeader(doc, {
        title: `${facultyName} — RATING DISTRIBUTION (CONT.)`,
        x: marginX,
        y,
        width: contentWidth
      });
      segmentStartY = y;
    }

    // Subtle horizontal separator between sections
    if (y > segmentStartY) {
      doc.setDrawColor(241, 245, 249);
      doc.setLineWidth(0.25);
      doc.line(marginX, y, marginX + contentWidth, y);
    }

    // Left Section Label + Inline Section Mean Score
    const secLabel = `${idx + 1}. ${sec.heading || sec.section_heading || 'Section'}`;
    const qRange = sec.question_range ? ` (${sec.question_range})` : '';
    const secMeanStr = sec.avg_rating && Number(sec.avg_rating) > 0
      ? `Mean: ${Number(sec.avg_rating).toFixed(2)} / 5.00`
      : '';
    const wrappedLabel = doc.splitTextToSize(`${secLabel}${qRange}`, labelWidth - 2).slice(0, 2);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(6.8);
    doc.setTextColor(15, 23, 42);
    doc.text(wrappedLabel, marginX + 3, y + 4.3);
    if (secMeanStr) {
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(6.2);
      doc.setTextColor(30, 58, 138);
      doc.text(secMeanStr, marginX + 3, y + (wrappedLabel.length > 1 ? 10.6 : 8.6));
    }

    // Horizontal Bars (1 -> 5 top to bottom)
    const dist = sec.rating_distribution || {};
    let barY = y + 1.1;
    RATING_SCALE_SERIES.forEach((series) => {
      const count = dist[series.rating] || 0;
      const barW = axisMax > 0 ? (count / axisMax) * plotWidth : 0;

      // Subtle track line
      doc.setFillColor(248, 250, 252);
      doc.rect(plotX, barY, plotWidth, barH, 'F');

      // Rating tick label (1..5) right beside bar start
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(5.8);
      doc.setTextColor(100, 116, 139);
      doc.text(series.label, plotX - 3.2, barY + 1.5);

      if (count > 0) {
        doc.setFillColor(series.rgb[0], series.rgb[1], series.rgb[2]);
        doc.rect(plotX, barY, Math.max(barW, 0.8), barH, 'F');
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(6);
        doc.setTextColor(30, 41, 59);
        doc.text(String(count), plotX + Math.max(barW, 0.8) + 1.2, barY + 1.55);
      } else {
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(5.5);
        doc.setTextColor(148, 163, 184);
        doc.text('0', plotX + 1.2, barY + 1.5);
      }

      barY += barH + barGap;
    });

    y += clusterH;
  });

  drawVerticalGridAndBorder(segmentStartY, y);

  // Bottom Axis Tick Strip
  doc.setFillColor(248, 250, 252);
  doc.setDrawColor(203, 213, 225);
  doc.setLineWidth(0.25);
  doc.rect(marginX, y, contentWidth, 4.6, 'FD');

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(6.3);
  doc.setTextColor(100, 116, 139);
  doc.text('Responses / Count', marginX + 3, y + 3.2);
  for (let t = 0; t <= 4; t++) {
    const val = Math.round((t / 4) * axisMax);
    const gx = plotX + (t / 4) * plotWidth;
    const align = t === 0 ? 'left' : t === 4 ? 'right' : 'center';
    doc.text(String(val), gx, y + 3.2, { align });
  }

  void boxTopY;
  return y + 9;
}

/**
 * Shared PDF-Parity Helper for Department & Individual Faculty PDFs:
 * Renders Section Averages Table + Highlighted OVERALL AVERAGE Summary Row + Horizontal 1-5 Bar Graph directly below.
 */
function appendSectionSummaryAndGraphPdf(
  doc,
  {
    entityTitle,
    sections = [],
    overallRating = "0.00",
    marginX = 14,
    startY = 50,
    contentWidth = 182,
    pageHeight = 297,
    includeGraphs = true
  }
) {
  let y = startY;
  if (y + 38 > pageHeight - 20) {
    doc.addPage();
    y = 18;
  }

  doc.setFont("helvetica", "bold");
  doc.setFontSize(10);
  doc.setTextColor(15, 23, 42);
  doc.text(entityTitle, marginX, y);

  const overallNum = parseFloat(overallRating || 0);
  const overallStr = !isNaN(overallNum) ? overallNum.toFixed(2) : "0.00";
  const overallPct = !isNaN(overallNum) ? ((overallNum / 5) * 100).toFixed(1) : "0.0";
  const totalResp = sections.reduce((sum, s) => sum + (s.rating_distribution?.total || 0), 0);

  const rows = sections.map((sec, sIdx) => {
    const sRating = Number(sec.avg_rating || 0).toFixed(2);
    const sPct = sec.score_percentage || ((Number(sRating) / 5) * 100).toFixed(1);
    const sGrade = sec.performance_category || getPerformanceCategory(sRating);
    const sResp = sec.rating_distribution?.total || 0;
    return [
      `Section ${sIdx + 1}: ${sec.heading || sec.section_heading || "Criteria"}`,
      String(sResp),
      `${sRating} / 5.00`,
      `${sPct}%`,
      sGrade
    ];
  });

  rows.push([
    "OVERALL AVERAGE (ALL SECTIONS)",
    String(totalResp),
    `${overallStr} / 5.00`,
    `${overallPct}%`,
    getPerformanceCategory(overallStr)
  ]);

  autoTable(doc, {
    startY: y + 2.5,
    head: [["Accreditation Criteria / Section", "Responses", "Section Avg", "Score %", "Benchmark Grade"]],
    body: rows,
    theme: "striped",
    margin: { left: marginX, right: marginX },
    headStyles: {
      fillColor: [30, 58, 138],
      textColor: [255, 255, 255],
      fontStyle: "bold",
      fontSize: 7.5,
      cellPadding: 2.2
    },
    styles: {
      fontSize: 7.8,
      cellPadding: 2.1,
      font: "helvetica",
      textColor: [30, 41, 59],
      valign: "middle"
    },
    columnStyles: {
      0: { cellWidth: 82, fontStyle: "bold" },
      1: { cellWidth: 20, halign: "center" },
      2: { cellWidth: 26, halign: "center", fontStyle: "bold", textColor: [30, 58, 138] },
      3: { cellWidth: 20, halign: "center", fontStyle: "bold" },
      4: { cellWidth: 34, halign: "center", fontStyle: "bold" }
    },
    didParseCell: (data) => {
      if (data.section === "head" && data.column.index >= 1) {
        data.cell.styles.halign = "center";
      }
      if (data.section === "body" && data.row.index === rows.length - 1) {
        data.cell.styles.fillColor = [254, 243, 199]; // Highlighted Amber Summary Row
        data.cell.styles.textColor = [15, 23, 42];
        data.cell.styles.fontStyle = "bold";
      }
    }
  });

  let nextY = doc.lastAutoTable.finalY + 5;
  const hasHistogramData = sections.some((s) => (s.rating_distribution?.total || 0) > 0);
  if (includeGraphs && hasHistogramData) {
    nextY = drawFacultySectionRatingGraph(doc, {
      facultyName: entityTitle,
      sections,
      marginX,
      startY: nextY,
      contentWidth,
      pageHeight
    });
  }

  return nextY;
}

/**
 * OPTION 4: STUDENT PARTICIPATION & DEFAULTER TRACKING PDF
 * Exports filtered student participation roster (e.g., Not Submitted / Missing / Pending / All)
 * Strictly preserves student anonymity (status & timestamps only; zero ratings).
 */
export const generateStudentTrackingPdf = async ({
  sessionMeta = {},
  cycleNumber = 1,
  cycleName = "Evaluation",
  filterLabel = "All Students",
  filterSlug = "All",
  students = [],
  summaryCounts = {}
}) => {
  const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const marginX = 14;

  const sessionId = sessionMeta.session_id || "N/A";
  const deptName = sessionMeta.dept_name || sessionMeta.dept_id || "Department";
  const cohortText = `Sem ${sessionMeta.sem || "—"} — Sec ${sessionMeta.section || "A"}`;

  const startY = await addCollegeHeader(
    doc,
    `STUDENT PARTICIPATION TRACKING ROSTER — CYCLE ${cycleNumber}`,
    `${cycleName} • Session #${sessionId} • Scope: ${filterLabel}`
  );

  // 1. Tracking Metadata Strip
  const totalCount = summaryCounts.total ?? students.length;
  const doneCount = summaryCounts.done ?? students.filter(s => s.status === 'done').length;
  const pendingCount = summaryCounts.pending ?? students.filter(s => s.status === 'pending').length;
  const missingCount = summaryCounts.missing ?? students.filter(s => s.status !== 'done' && s.status !== 'pending').length;
  const turnoutPct = totalCount > 0 ? ((doneCount / totalCount) * 100).toFixed(1) : "0.0";

  autoTable(doc, {
    startY: startY,
    head: [["Session ID", "Department / Program", "Target Cohort", "Evaluation Cycle", "Export Scope", "Cycle Turnout"]],
    body: [[
      `#${sessionId}`,
      `Dept. of ${deptName}`,
      cohortText,
      `Cycle ${cycleNumber} (${cycleName})`,
      filterLabel,
      `${turnoutPct}% (${doneCount}/${totalCount})`
    ]],
    theme: "plain",
    styles: { fontSize: 7.5, cellPadding: 2.2, halign: "center", font: "helvetica", textColor: [15, 23, 42] },
    headStyles: { fillColor: [241, 245, 249], textColor: [71, 85, 105], fontStyle: "bold", fontSize: 7.2 },
    bodyStyles: { fontSize: 8, fontStyle: "bold", textColor: [30, 58, 138] },
    tableLineColor: [203, 213, 225],
    tableLineWidth: 0.3
  });

  // 2. Status Summary Strip
  const bannerY = doc.lastAutoTable.finalY + 3.5;
  doc.setFillColor(248, 250, 252);
  doc.setDrawColor(226, 232, 240);
  doc.setLineWidth(0.3);
  doc.roundedRect(marginX, bannerY, pageWidth - marginX * 2, 8.5, 1.2, 1.2, 'FD');

  doc.setFont("helvetica", "bold");
  doc.setFontSize(7.8);
  doc.setTextColor(15, 23, 42);
  doc.text(`Showing ${students.length} Student(s)`, marginX + 3.5, bannerY + 5.5);

  doc.setTextColor(22, 101, 52);
  doc.text(`Done: ${doneCount}`, marginX + 55, bannerY + 5.5);
  doc.setTextColor(146, 64, 14);
  doc.text(`In-Progress: ${pendingCount}`, marginX + 82, bannerY + 5.5);
  doc.setTextColor(153, 27, 27);
  doc.text(`Missing: ${missingCount}`, marginX + 120, bannerY + 5.5);
  doc.setTextColor(71, 85, 105);
  doc.text(`Total Enrolled: ${totalCount}`, pageWidth - marginX - 3.5, bannerY + 5.5, { align: "right" });

  // 3. Student Roster Table
  const formatTimestamp = (ts) => {
    if (!ts) return "—";
    try {
      return new Date(ts).toLocaleString('en-IN', {
        day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', hour12: true
      });
    } catch {
      return "—";
    }
  };

  const rows = students.length > 0
    ? students.map((st, idx) => {
        const statusLabel = st.status === 'done'
          ? 'DONE'
          : st.status === 'pending'
            ? 'IN-PROGRESS'
            : 'MISSING';
        const activityTime = st.status === 'done'
          ? formatTimestamp(st.completed_at)
          : st.status === 'pending'
            ? `Opened: ${formatTimestamp(st.first_login_at)}`
            : 'Not Logged In';
        return [
          idx + 1,
          st.usn || "—",
          st.name || "Unknown Student",
          st.email || "—",
          statusLabel,
          activityTime
        ];
      })
    : [["—", "—", `No students match "${filterLabel}" for Cycle ${cycleNumber}`, "—", "—", "—"]];

  autoTable(doc, {
    startY: bannerY + 11.5,
    head: [["#", "Student USN", "Student Name", "Official Email", "Status", "Last Activity"]],
    body: rows,
    theme: "striped",
    margin: { left: marginX, right: marginX },
    headStyles: {
      fillColor: [15, 23, 42],
      textColor: [255, 255, 255],
      fontStyle: "bold",
      fontSize: 7.8
    },
    styles: {
      fontSize: 7.8,
      cellPadding: 2.3,
      font: "helvetica",
      textColor: [30, 41, 59],
      valign: "middle"
    },
    alternateRowStyles: {
      fillColor: [248, 250, 252]
    },
    columnStyles: {
      0: { halign: "center", cellWidth: 9, fontStyle: "bold" },
      1: { cellWidth: 28, fontStyle: "bold", textColor: [15, 23, 42] },
      2: { cellWidth: 42 },
      3: { cellWidth: 47, textColor: [71, 85, 105], fontSize: 7.2 },
      4: { cellWidth: 24, halign: "center", fontStyle: "bold" },
      5: { cellWidth: 32, halign: "center", fontSize: 7.2, textColor: [71, 85, 105] }
    },
    didParseCell: (data) => {
      if (data.section === "head" && (data.column.index === 0 || data.column.index >= 4)) {
        data.cell.styles.halign = "center";
      }
      if (data.section === "body" && data.column.index === 4) {
        const val = String(data.cell.raw || "");
        if (val === "DONE") data.cell.styles.textColor = [22, 101, 52];
        else if (val === "IN-PROGRESS") data.cell.styles.textColor = [180, 83, 9];
        else if (val === "MISSING") data.cell.styles.textColor = [185, 28, 28];
      }
    }
  });

  // 4. Coordinator & HOD Signatures
  let finalY = doc.lastAutoTable.finalY + 18;
  if (finalY > pageHeight - 25) {
    doc.addPage();
    finalY = 30;
  }

  doc.setFont("helvetica", "normal");
  doc.setFontSize(8);
  doc.setTextColor(71, 85, 105);

  const sigLeft = 20;
  const sigRight = pageWidth - 70;
  const deptLabel = `Dept. of ${deptName}`;

  doc.text("....................................................", sigLeft, finalY);
  doc.text("Feedback Coordinator / Class Proctor", sigLeft + 2, finalY + 4.5);
  doc.setFont("helvetica", "bold");
  doc.text(deptLabel.substring(0, 34), sigLeft + 2, finalY + 8.5);

  doc.setFont("helvetica", "normal");
  doc.text("....................................................", sigRight, finalY);
  doc.text("Head of Department (HOD)", sigRight + 4, finalY + 4.5);
  doc.setFont("helvetica", "bold");
  doc.text(deptLabel.substring(0, 34), sigRight + 4, finalY + 8.5);

  addFooters(doc);

  const safeSessionId = String(sessionId).replace(/[^a-zA-Z0-9]/g, '_');
  const safeFilterSlug = String(filterSlug).replace(/[^a-zA-Z0-9_]/g, '_');
  doc.save(`MITM_Tracking_${safeSessionId}_Cycle_${cycleNumber}_${safeFilterSlug}.pdf`);
};
