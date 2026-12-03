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
const addCollegeHeader = async (doc, titleText, subtitleText) => {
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
const addFooters = (doc) => {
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

    doc.text("MITM ABHIPRAYA • Maharaja Institute of Technology Mysore • Official Academic Feedback Audit Record", 14, pageHeight - 7);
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
  academicYear = "2025–2026"
}) => {
  const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
  const startY = await addCollegeHeader(
    doc,
    "CONSOLIDATED ACADEMIC EVALUATION REPORT"
  );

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
      `${analytics.avgRating || "0.00"} / 5.00`,
      getPerformanceCategory(analytics.avgRating),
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
        const num = parseFloat(analytics.avgRating);
        if (!isNaN(num) && num <= 3.0) {
          data.cell.styles.textColor = [220, 38, 38]; // Bold Red for < 3.0
          data.cell.styles.fontStyle = "bold";
        }
      }
    }
  });

  // Section Heading
  const tableStartY = doc.lastAutoTable.finalY + 6;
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
  if (finalY > doc.internal.pageSize.getHeight() - 40) {
    doc.addPage();
    finalY = 30;
  }

  const pageWidth = doc.internal.pageSize.getWidth();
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
  academicYear = "2025–2026"
}) => {
  const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
  const facultyName = facultyProfile.name || "Faculty Member";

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

  // 2. Course-wise Performance Breakdown
  const subjectStartY = doc.lastAutoTable.finalY + 6;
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
  if (finalY > doc.internal.pageSize.getHeight() - 35) {
    doc.addPage();
    finalY = 30;
  }

  const pageWidth = doc.internal.pageSize.getWidth();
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
  cycleInfo = null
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
      ? sections.map((sec, sIdx) => {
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
        })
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
      }
    });

    currentY = doc.lastAutoTable.finalY + 5.5;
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
