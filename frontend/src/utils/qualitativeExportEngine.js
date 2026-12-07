import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import * as XLSX from 'xlsx';
import { sanitizeExcelCell } from './reportExcelEngine';
import { addCollegeHeader, addFooters } from './reportPdfEngine';

const createSafeSheet = (aoaData) => {
  const safeData = aoaData.map((row) => row.map((cell) => sanitizeExcelCell(cell)));
  return XLSX.utils.aoa_to_sheet(safeData);
};

const autoFitColumns = (worksheet, data) => {
  const colWidths = [];
  data.forEach((row) => {
    row.forEach((cell, colIndex) => {
      const cellLength = cell ? String(cell).length : 0;
      colWidths[colIndex] = Math.max(colWidths[colIndex] || 10, cellLength + 3);
    });
  });
  worksheet['!cols'] = colWidths.map((width) => ({ wch: Math.min(width, 55) }));
};

const stripMarkdownForPdf = (md) => {
  if (!md || typeof md !== 'string') return '';
  return md
    .replace(/###\s*/g, '\n')
    .replace(/\*\*(.*?)\*\*/g, '$1')
    .replace(/__(.*?)__/g, '$1')
    .replace(/^\s*[-*]\s+/gm, '• ')
    .replace(/[^\x20-\x7E\n•—–\-]/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
};

const ensurePageSpace = (doc, yPos, needed = 40) => {
  const pageHeight = doc.internal.pageSize.getHeight();
  if (yPos > pageHeight - needed) {
    doc.addPage();
    return 16;
  }
  return yPos;
};

/**
 * Merges frictionMatrix, sectionRemarks, and facultyRemarks by faculty_id
 * so every evaluated faculty member gets a unified Session-Theme stacked card.
 */
function buildUnifiedFacultyBlocks({ frictionMatrix = [], sectionRemarks = [], facultyRemarks = [] }) {
  const blockMap = new Map();

  const ensureEntry = (facultyId, facultyName) => {
    if (!blockMap.has(facultyId)) {
      blockMap.set(facultyId, {
        faculty_id: facultyId,
        faculty_name: facultyName || facultyId,
        courses: new Set(),
        total_signals: 0,
        cycle_shift: null,
        sections: [],
        overallRemarks: []
      });
    }
    return blockMap.get(facultyId);
  };

  frictionMatrix.forEach((m) => {
    const entry = ensureEntry(m.faculty_id, m.faculty_name);
    (m.courses || []).forEach((c) => entry.courses.add(c));
    entry.total_signals = m.total_signals || 0;
    entry.cycle_shift = m.cycle_shift || null;
  });

  sectionRemarks.forEach((grp) => {
    const entry = ensureEntry(grp.faculty_id, grp.faculty_name);
    if (grp.course_id) entry.courses.add(grp.course_id);
    entry.sections.push(grp);
    if (entry.total_signals === 0) {
      entry.total_signals += grp.total_signals || 0;
    }
  });

  facultyRemarks.forEach((r) => {
    const entry = ensureEntry(r.faculty_id, r.faculty_name);
    if (r.course_id) entry.courses.add(r.course_id);
    entry.overallRemarks.push(r);
  });

  return Array.from(blockMap.values()).map((b) => ({
    ...b,
    courses: Array.from(b.courses)
  }));
}

/**
 * Generates a confidential Qualitative Remarks PDF styled with the official MIT Mysore Session Report Theme
 * across Department-Based, Session-Based, or Particular Faculty-Based scopes.
 */
export const generateScopedRemarkReportPdf = async ({
  scopeType = 'department',
  deptName,
  dept_id,
  sessionMeta = null,
  facultyName = '',
  facultyId = 'all',
  selectedSession = 'all',
  selectedCycle = 'all',
  topDepartmentChips = [],
  frictionMatrix = [],
  sectionRemarks = [],
  facultyRemarks = [],
  institutionalRemarks = [],
  aiSummary = null
}) => {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const marginX = 14;
  const contentWidth = pageWidth - marginX * 2; // 182mm on A4

  const resolvedScope =
    scopeType === 'faculty' || (facultyId && facultyId !== 'all' && scopeType !== 'session' && scopeType !== 'department')
      ? 'faculty'
      : scopeType === 'session'
        ? 'session'
        : 'department';

  const reportTitle =
    resolvedScope === 'faculty'
      ? 'QUALITATIVE REMARKS & MENTORING REPORT • FACULTY SCOPE'
      : resolvedScope === 'session'
        ? 'QUALITATIVE REMARKS & MENTORING REPORT • SESSION SCOPE'
        : 'QUALITATIVE REMARKS & MENTORING REPORT • DEPARTMENT SCOPE';

  const cycleLabel = selectedCycle === 'all' ? 'All Cycles (Consolidated)' : `Cycle ${selectedCycle}`;
  const scopeSubtitle =
    resolvedScope === 'faculty'
      ? `Confidential 1-on-1 HOD Mentoring Dossier • ${facultyName || facultyId}`
      : resolvedScope === 'session'
        ? `Confidential Session Qualitative Analysis • Session #${selectedSession}`
        : `Consolidated Department Qualitative Record • Dept. of ${deptName || dept_id}`;

  // 1. Official MIT Mysore Dual-Tone College Header
  const startY = await addCollegeHeader(doc, reportTitle, scopeSubtitle);

  const sectionSignalsCount = sectionRemarks.reduce((sum, g) => sum + (g.total_signals || 0), 0);
  const scopeCell =
    resolvedScope === 'faculty'
      ? `${facultyName || facultyId} (${facultyId})`
      : resolvedScope === 'session'
        ? `#${selectedSession} (Sem ${sessionMeta?.sem ?? '-'} Sec ${sessionMeta?.section ?? '-'})`
        : 'Dept. Consolidated';

  const signalSummaryCell = `${sectionSignalsCount} Section Signals • ${facultyRemarks.length} Remarks`;

  // 2. Compact 4-Column Metadata Summary Strip (matching Session Report Theme)
  autoTable(doc, {
    startY,
    head: [['REPORT SCOPE', 'DEPARTMENT / PROGRAM', 'EVALUATION STAGE', 'QUALITATIVE SIGNALS']],
    body: [[
      scopeCell,
      `Dept. of ${deptName || dept_id}`,
      cycleLabel,
      signalSummaryCell
    ]],
    theme: 'plain',
    margin: { left: marginX, right: marginX },
    styles: {
      fontSize: 7.5,
      cellPadding: 2.3,
      halign: 'center',
      font: 'helvetica',
      textColor: [15, 23, 42]
    },
    headStyles: {
      fillColor: [241, 245, 249],
      textColor: [71, 85, 105],
      fontStyle: 'bold',
      fontSize: 7.1
    },
    bodyStyles: {
      fontSize: 8.1,
      fontStyle: 'bold',
      textColor: [30, 58, 138]
    },
    tableLineColor: [203, 213, 225],
    tableLineWidth: 0.3,
    didParseCell: (data) => {
      if (data.section === 'body' && data.column.index === 3) {
        data.cell.styles.textColor = [180, 83, 9];
      }
    }
  });

  // 3. Faculty-by-Faculty Executive Dark Navy Stacked Cards
  let currentY = doc.lastAutoTable.finalY + 6;
  const facultyBlocks = buildUnifiedFacultyBlocks({ frictionMatrix, sectionRemarks, facultyRemarks });

  if (facultyBlocks.length === 0 && institutionalRemarks.length === 0) {
    doc.setFont('helvetica', 'italic');
    doc.setFontSize(9.5);
    doc.setTextColor(100, 116, 139);
    doc.text('No qualitative student remarks recorded for the selected scope.', marginX, currentY + 4);
    currentY += 12;
  }

  facultyBlocks.forEach((f, fIdx) => {
    const estRows = Math.max(f.sections.length, 1);
    const estHeight = 12 + (estRows + 1) * 7 + (f.overallRemarks.length > 0 ? 18 : 0);

    if (fIdx > 0 && currentY + Math.min(estHeight, 68) > pageHeight - 20) {
      doc.addPage();
      currentY = 16;
    }

    // Executive Dark Navy Faculty Banner
    const bannerHeight = 11;
    doc.setFillColor(15, 23, 42); // #0F172A
    doc.roundedRect(marginX, currentY, contentWidth, bannerHeight, 1.5, 1.5, 'F');

    // Index badge [1], [2], ...
    doc.setFillColor(30, 58, 138); // #1E3A8A
    doc.roundedRect(marginX + 2.5, currentY + 2.5, 6, 6, 1, 1, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.setTextColor(255, 255, 255);
    doc.text(String(fIdx + 1), marginX + 5.5, currentY + 6.7, { align: 'center' });

    // Left: Faculty Name & Courses
    const textLeftX = marginX + 11;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.5);
    doc.setTextColor(255, 255, 255);
    doc.text(String(f.faculty_name || f.faculty_id), textLeftX, currentY + 4.7);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.4);
    doc.setTextColor(203, 213, 225);
    const courseLine = `Courses: ${f.courses.join(', ') || 'General'}  •  ${f.overallRemarks.length} Overall Comment${f.overallRemarks.length === 1 ? '' : 's'}`;
    doc.text(courseLine.substring(0, 68), textLeftX, currentY + 9);

    // Right Pill 1: Cycle Progression / Status Pill
    let shiftLabel = 'Qualitative Audit';
    let shiftRgb = [30, 58, 138]; // Royal Navy
    if (f.cycle_shift) {
      const s = f.cycle_shift;
      const pctStr = s.delta_pct !== null ? ` (${s.delta_pct > 0 ? '+' : ''}${s.delta_pct}%)` : '';
      shiftLabel = `C${s.prev_cycle}->C${s.curr_cycle}${pctStr}`;
      if (s.curr_count < s.prev_count) shiftRgb = [22, 163, 74];      // Green Improved
      else if (s.curr_count > s.prev_count) shiftRgb = [217, 119, 6]; // Amber Needs Focus
    }

    const shiftWidth = 34;
    const shiftX = pageWidth - marginX - shiftWidth - 2;
    doc.setFillColor(shiftRgb[0], shiftRgb[1], shiftRgb[2]);
    doc.roundedRect(shiftX, currentY + 2.5, shiftWidth, 6, 1, 1, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.1);
    doc.setTextColor(255, 255, 255);
    doc.text(shiftLabel, shiftX + shiftWidth / 2, currentY + 6.5, { align: 'center' });

    // Right Pill 2: Signals Count Pill
    const sigWidth = 24;
    const sigX = shiftX - sigWidth - 2.5;
    doc.setFillColor(30, 41, 59); // #1E293B
    doc.roundedRect(sigX, currentY + 2.5, sigWidth, 6, 1, 1, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.2);
    doc.setTextColor(248, 250, 252);
    doc.text(`${f.total_signals} Signals`, sigX + sigWidth / 2, currentY + 6.5, { align: 'center' });

    let blockY = currentY + bannerHeight;

    // Section Criteria & Chips Sub-Table
    if (f.sections.length > 0) {
      const secRows = f.sections.map((grp, sIdx) => {
        const chipsStr =
          (grp.chip_counts || []).map((c) => `${c.label} (x${c.count})`).join('\n') || 'Custom notes only';
        const customStr =
          (grp.custom_comments || []).map((c) => `[C${c.cycle_number}] ${c.remark_text}`).join('\n') || '—';
        return [
          `${sIdx + 1}. ${grp.section_heading} (${grp.course_id || '-'})`,
          chipsStr,
          customStr,
          String(grp.total_signals || 0)
        ];
      });

      autoTable(doc, {
        startY: blockY,
        head: [['SECTION CRITERIA', 'RECURRING CHIPS', 'WRITTEN OBSERVATIONS', 'SIGNALS']],
        body: secRows,
        theme: 'striped',
        margin: { left: marginX, right: marginX },
        headStyles: {
          fillColor: [241, 245, 249],
          textColor: [71, 85, 105],
          fontStyle: 'bold',
          fontSize: 7.1,
          cellPadding: 2
        },
        styles: {
          fontSize: 7.7,
          cellPadding: 2.1,
          font: 'helvetica',
          textColor: [30, 41, 59],
          valign: 'middle'
        },
        alternateRowStyles: { fillColor: [248, 250, 252] },
        tableLineColor: [203, 213, 225],
        tableLineWidth: 0.25,
        columnStyles: {
          0: { cellWidth: 48, fontStyle: 'bold', textColor: [15, 23, 42] },
          1: { cellWidth: 52, textColor: [146, 64, 14], fontStyle: 'bold' },
          2: { cellWidth: 66 },
          3: { cellWidth: 16, halign: 'center', fontStyle: 'bold', textColor: [30, 58, 138] }
        },
        didParseCell: (data) => {
          if (data.section === 'head' && data.column.index === 3) {
            data.cell.styles.halign = 'center';
          }
        }
      });

      blockY = doc.lastAutoTable.finalY;
    }

    // Overall Student Remarks Sub-Table (PII-Masked)
    if (f.overallRemarks.length > 0) {
      const facRemRows = f.overallRemarks.map((r) => [
        `${r.course_id || '-'} • ${r.cycle_label} (${r.period})`,
        `"${r.remark_text}"`
      ]);

      autoTable(doc, {
        startY: blockY,
        head: [['OVERALL STUDENT REMARKS (PII-MASKED)', 'OBSERVATION']],
        body: facRemRows,
        theme: 'plain',
        margin: { left: marginX, right: marginX },
        headStyles: {
          fillColor: [248, 250, 252],
          textColor: [30, 58, 138],
          fontStyle: 'bold',
          fontSize: 7.1,
          cellPadding: 1.8
        },
        styles: {
          fontSize: 7.7,
          cellPadding: 2,
          font: 'helvetica',
          textColor: [51, 65, 85]
        },
        tableLineColor: [203, 213, 225],
        tableLineWidth: 0.25,
        columnStyles: {
          0: { cellWidth: 52, fontStyle: 'bold', textColor: [71, 85, 105] },
          1: { cellWidth: 130, fontStyle: 'italic' }
        }
      });

      blockY = doc.lastAutoTable.finalY;
    }

    currentY = blockY + 5.5;
  });

  // 4. Institutional / Classroom Observations (Department & Session scopes only)
  if (resolvedScope !== 'faculty' && institutionalRemarks.length > 0) {
    currentY = ensurePageSpace(doc, currentY, 36);

    doc.setFillColor(15, 23, 42);
    doc.roundedRect(marginX, currentY, contentWidth, 9, 1.5, 1.5, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.8);
    doc.setTextColor(255, 255, 255);
    doc.text('INSTITUTIONAL & CLASSROOM OBSERVATIONS', marginX + 4, currentY + 5.8);

    const instRows = institutionalRemarks.map((r, i) => [
      `#${i + 1}`,
      `${r.session_id} (Sem ${r.sem ?? '-'} Sec ${r.section ?? '-'})`,
      `${r.cycle_label || `Cycle ${r.cycle_number || 1}`} • ${r.period || 'Term'}`,
      `"${r.remark_text}"`
    ]);

    autoTable(doc, {
      startY: currentY + 9,
      head: [['#', 'SESSION / CLASS', 'CYCLE & PERIOD', 'ANONYMOUS OBSERVATION']],
      body: instRows,
      theme: 'striped',
      margin: { left: marginX, right: marginX },
      headStyles: {
        fillColor: [241, 245, 249],
        textColor: [71, 85, 105],
        fontStyle: 'bold',
        fontSize: 7.1,
        cellPadding: 2
      },
      styles: {
        fontSize: 7.8,
        cellPadding: 2.1,
        font: 'helvetica',
        textColor: [30, 41, 59]
      },
      alternateRowStyles: { fillColor: [248, 250, 252] },
      tableLineColor: [203, 213, 225],
      tableLineWidth: 0.25,
      columnStyles: {
        0: { cellWidth: 10, halign: 'center', fontStyle: 'bold' },
        1: { cellWidth: 40, fontStyle: 'bold', textColor: [15, 23, 42] },
        2: { cellWidth: 36 },
        3: { cellWidth: 96, fontStyle: 'italic' }
      }
    });

    currentY = doc.lastAutoTable.finalY + 6;
  }

  // 5. Qualitative Cohort Highlights Strip + Optional AI Synthesis (Session Theme #EFF6FF Box)
  if (topDepartmentChips.length > 0 || aiSummary) {
    currentY = ensurePageSpace(doc, currentY, 32);

    doc.setFillColor(239, 246, 255); // #EFF6FF
    doc.setDrawColor(191, 219, 254); // #BFDBFE
    doc.setLineWidth(0.4);
    doc.roundedRect(marginX, currentY, contentWidth, 10.5, 1.5, 1.5, 'FD');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.2);
    doc.setTextColor(30, 58, 138);
    doc.text('QUALITATIVE COHORT HIGHLIGHTS', marginX + 4, currentY + 6.5);

    const chipsSummary =
      topDepartmentChips.length > 0
        ? topDepartmentChips.slice(0, 4).map((c) => `${c.label} (x${c.count})`).join('  |  ')
        : 'PII-Masked Institutional Qualitative Record';
    doc.setFontSize(7.5);
    doc.setTextColor(71, 85, 105);
    doc.text(chipsSummary.substring(0, 82), pageWidth - marginX - 4, currentY + 6.5, { align: 'right' });

    currentY += 14;

    if (aiSummary) {
      const cleanAi = stripMarkdownForPdf(aiSummary);
      const lines = doc.splitTextToSize(cleanAi, contentWidth - 8);

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8.2);
      doc.setTextColor(15, 23, 42);
      doc.text('AI Synthesis & Mentoring Brief:', marginX, currentY);
      currentY += 4.5;

      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8);
      doc.setTextColor(51, 65, 85);
      for (const line of lines) {
        if (currentY > pageHeight - 24) {
          doc.addPage();
          currentY = 16;
        }
        doc.text(line, marginX + 2, currentY);
        currentY += 4;
      }
      currentY += 4;
    }
  }

  // 6. Formal Signatures Block (Coordinator & HOD matching approved preview)
  let finalY = currentY + 14;
  if (finalY > pageHeight - 25) {
    doc.addPage();
    finalY = 26;
  }

  const deptLabel = `Dept. of ${deptName || dept_id || 'Academics'}`;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(71, 85, 105);

  const s1 = 22;
  const s2 = pageWidth - 78;

  doc.text('............................................', s1, finalY);
  doc.text('Feedback Coordinator', s1 + 4, finalY + 4.5);
  doc.setFont('helvetica', 'bold');
  doc.text(deptLabel.substring(0, 34), s1 + 4, finalY + 8.5);

  doc.setFont('helvetica', 'normal');
  doc.text('............................................', s2, finalY);
  doc.text('Head of Department (HOD)', s2 + 2, finalY + 4.5);
  doc.setFont('helvetica', 'bold');
  doc.text(deptLabel.substring(0, 34), s2 + 2, finalY + 8.5);

  // 7. Standardized Institutional Footer
  addFooters(
    doc,
    'MITM ABHIPRAYA • Maharaja Institute of Technology Mysore • Confidential Qualitative Record'
  );

  const fileTag =
    resolvedScope === 'faculty'
      ? `Faculty_${facultyId}`
      : resolvedScope === 'session'
        ? `Session_${selectedSession}`
        : `Department_${dept_id || 'DEPT'}`;
  const cleanFileTag = String(fileTag).replace(/[^a-zA-Z0-9_-]/g, '_');
  doc.save(`Remark_Report_${cleanFileTag}.pdf`);
};

/**
 * Exports multi-sheet Qualitative Remarks Excel workbook tailored to Department, Session, or Particular Faculty scope.
 * Sanitizes every cell against Excel formula injection (CWE-1236).
 */
export const exportScopedQualitativeExcel = ({
  scopeType = 'department',
  deptName,
  dept_id,
  facultyName = '',
  facultyId = 'all',
  selectedSession = 'all',
  selectedCycle = 'all',
  frictionMatrix = [],
  sectionRemarks = [],
  facultyRemarks = [],
  institutionalRemarks = []
}) => {
  const wb = XLSX.utils.book_new();
  const resolvedScope =
    scopeType === 'faculty' || (facultyId && facultyId !== 'all' && scopeType !== 'session' && scopeType !== 'department')
      ? 'faculty'
      : scopeType === 'session'
        ? 'session'
        : 'department';

  const scopeTitle =
    resolvedScope === 'faculty'
      ? `Faculty: ${facultyName || facultyId} (${facultyId})`
      : resolvedScope === 'session'
        ? `Session: ${selectedSession}`
        : 'Entire Department';

  // Sheet 1: Summary / Matrix
  const matrixAoA = [
    ['MAHARAJA INSTITUTE OF TECHNOLOGY MYSORE — CONFIDENTIAL QUALITATIVE WORKBOOK'],
    [`Department: ${deptName || dept_id}`, `Report Scope: ${scopeTitle}`, `Cycle Filter: ${selectedCycle}`],
    [],
    ['Faculty ID', 'Faculty Name', 'Courses', 'Total Section Signals', 'Cycle Shift', 'Top Recurring Chips']
  ];
  frictionMatrix.forEach((row) => {
    const shiftStr = row.cycle_shift
      ? `C${row.cycle_shift.prev_cycle}:${row.cycle_shift.prev_count} -> C${row.cycle_shift.curr_cycle}:${row.cycle_shift.curr_count}`
      : 'Single Cycle';
    const topChipsStr = (row.top_chips || []).map((c) => `${c.label} (x${c.count})`).join('; ');
    matrixAoA.push([
      row.faculty_id,
      row.faculty_name,
      (row.courses || []).join(', '),
      row.total_signals,
      shiftStr,
      topChipsStr || '-'
    ]);
  });
  const wsMatrix = createSafeSheet(matrixAoA);
  autoFitColumns(wsMatrix, matrixAoA);
  XLSX.utils.book_append_sheet(wb, wsMatrix, resolvedScope === 'faculty' ? 'Faculty Overview' : 'Friction Matrix');

  // Sheet 2: Section Signals
  const secAoA = [
    ['Faculty', 'Course', 'Section Heading', 'Total Signals', 'Quick Chips Summary', 'Custom Observations']
  ];
  sectionRemarks.forEach((grp) => {
    const chipsStr = (grp.chip_counts || []).map((c) => `${c.label} (x${c.count})`).join('; ');
    const customStr = (grp.custom_comments || []).map((c) => `[${c.cycle_label} | ${c.period}] ${c.remark_text}`).join(' | ');
    secAoA.push([
      grp.faculty_name || grp.faculty_id,
      grp.course_id,
      grp.section_heading,
      grp.total_signals,
      chipsStr || '-',
      customStr || '-'
    ]);
  });
  const wsSec = createSafeSheet(secAoA);
  autoFitColumns(wsSec, secAoA);
  XLSX.utils.book_append_sheet(wb, wsSec, 'Section Signals');

  // Sheet 3: Faculty Overall Remarks
  const facAoA = [
    ['Session', 'Cycle', 'Period', 'Sem', 'Section', 'Faculty', 'Course', 'PII-Masked Remark']
  ];
  facultyRemarks.forEach((r) => {
    facAoA.push([
      r.session_id,
      r.cycle_label,
      r.period,
      r.sem ?? '-',
      r.section ?? '-',
      r.faculty_name || r.faculty_id,
      r.course_id,
      r.remark_text
    ]);
  });
  const wsFac = createSafeSheet(facAoA);
  autoFitColumns(wsFac, facAoA);
  XLSX.utils.book_append_sheet(wb, wsFac, 'Faculty Remarks');

  // Sheet 4: Institutional Remarks (omitted in single-faculty mentoring mode)
  if (resolvedScope !== 'faculty') {
    const instAoA = [
      ['Session', 'Cycle', 'Period', 'Sem', 'Section', 'PII-Masked Institutional Remark']
    ];
    institutionalRemarks.forEach((r) => {
      instAoA.push([
        r.session_id,
        r.cycle_label || `Cycle ${r.cycle_number || 1}`,
        r.period || '-',
        r.sem ?? '-',
        r.section ?? '-',
        r.remark_text
      ]);
    });
    const wsInst = createSafeSheet(instAoA);
    autoFitColumns(wsInst, instAoA);
    XLSX.utils.book_append_sheet(wb, wsInst, 'Institutional Remarks');
  }

  const fileTag =
    resolvedScope === 'faculty'
      ? `Faculty_${facultyId}`
      : resolvedScope === 'session'
        ? `Session_${selectedSession}`
        : `Department_${dept_id || 'DEPT'}`;
  const cleanFileTag = String(fileTag).replace(/[^a-zA-Z0-9_-]/g, '_');
  XLSX.writeFile(wb, `Qualitative_Remarks_${cleanFileTag}.xlsx`);
};

// Backward-compatible aliases
export const generateConfidentialFacultyMentoringPdf = generateScopedRemarkReportPdf;
export const exportQualitativeExcelWorkbook = exportScopedQualitativeExcel;
