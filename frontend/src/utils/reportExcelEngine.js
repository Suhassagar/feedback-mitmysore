import * as XLSX from "xlsx";
import ExcelJS from "exceljs";
import {
  renderRankingBarChartPng,
  renderHorizontal1to5SectionPng,
  renderSectionAveragesBarPng,
  renderCycleTrajectoryLinePng,
  renderTierBreakdownPng
} from "./excelChartRenderer.js";

/**
 * Shared Enterprise Excel Reporting Engine (v2.0 - ExcelJS + Canvas Visual Analytics)
 * Institutional Format for Maharaja Institute of Technology Mysore (MITM)
 *
 * Exports:
 *  - sanitizeExcelCell (reused across CSV/Excel helpers incl. qualitativeExportEngine.js)
 *  - exportDepartmentConsolidatedExcel (Async ExcelJS + Graphs + Live Formulas)
 *  - exportFacultyAppraisalExcel (Async ExcelJS + Cycle Trajectory + Graphs + Live Formulas)
 *  - exportSessionConsolidatedExcel (Async ExcelJS + Per-Faculty 1-5 Section Graphs + Live Formulas)
 *  - exportStudentTrackingExcel (Roster tracking export preserved intact)
 */

// ---------------------------------------------------------------------------
// 1. CWE-1236 Formula-Injection Defense & Text Helpers
// ---------------------------------------------------------------------------

/**
 * Neutralize spreadsheet formula-injection payloads (CWE-1236) on untrusted strings.
 * Prefixes leading '=', '+', '-', '@', '\t', or '\r' characters with a single quote.
 */
export const sanitizeExcelCell = (val) => {
  if (val === null || val === undefined) return "";
  if (typeof val !== "string") return val;
  if (/^[=+\-@\t\r]/.test(val)) {
    return `'${val}`;
  }
  return val;
};

const safeText = (val, fallback = "—") => {
  if (val === null || val === undefined || val === "") return fallback;
  return sanitizeExcelCell(String(val));
};

const toNum = (val, fallback = 0) => {
  const n = Number(val);
  return Number.isFinite(n) ? n : fallback;
};

const safeFileSlug = (val) =>
  String(val || "Report").replace(/[^a-zA-Z0-9_-]/g, "_").replace(/_+/g, "_");

const safeSheetName = (wb, rawName) => {
  const cleaned = String(rawName || "Sheet")
    .replace(/[\\/?*[\]:]/g, " ")
    .trim()
    .slice(0, 31) || "Sheet";
  let candidate = cleaned;
  let counter = 2;
  while (wb.getWorksheet(candidate)) {
    const suffix = ` (${counter})`;
    candidate = `${cleaned.slice(0, 31 - suffix.length)}${suffix}`;
    counter += 1;
  }
  return candidate;
};

const colLetter = (index1Based) => {
  let n = index1Based;
  let out = "";
  while (n > 0) {
    const rem = (n - 1) % 26;
    out = String.fromCharCode(65 + rem) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
};

// ---------------------------------------------------------------------------
// 2. Shared ExcelJS Theme Palette, Styling & Branding Helpers
// ---------------------------------------------------------------------------

const THEME = {
  navyFill: { type: "pattern", pattern: "solid", fgColor: { argb: "FF0F172A" } },
  subNavyFill: { type: "pattern", pattern: "solid", fgColor: { argb: "FF1E293B" } },
  royalFill: { type: "pattern", pattern: "solid", fgColor: { argb: "FF1E3A8A" } },
  slateFill: { type: "pattern", pattern: "solid", fgColor: { argb: "FFF8FAFC" } },
  zebraFill: { type: "pattern", pattern: "solid", fgColor: { argb: "FFF1F5F9" } },
  whiteFill: { type: "pattern", pattern: "solid", fgColor: { argb: "FFFFFFFF" } },
  summaryFill: { type: "pattern", pattern: "solid", fgColor: { argb: "FFFEF3C7" } },
  goldBorderBottom: {
    top: { style: "thin", color: { argb: "FFCBD5E1" } },
    bottom: { style: "medium", color: { argb: "FFD97706" } },
    left: { style: "thin", color: { argb: "FFCBD5E1" } },
    right: { style: "thin", color: { argb: "FFCBD5E1" } }
  },
  cellBorder: {
    top: { style: "thin", color: { argb: "FFE2E8F0" } },
    bottom: { style: "thin", color: { argb: "FFE2E8F0" } },
    left: { style: "thin", color: { argb: "FFE2E8F0" } },
    right: { style: "thin", color: { argb: "FFE2E8F0" } }
  },
  headerBorder: {
    top: { style: "thin", color: { argb: "FF1E293B" } },
    bottom: { style: "medium", color: { argb: "FFD97706" } },
    left: { style: "thin", color: { argb: "FF334155" } },
    right: { style: "thin", color: { argb: "FF334155" } }
  }
};

function getScoreAppearance(rawScore) {
  const score = Number(rawScore);
  if (!Number.isFinite(score) || score <= 0) {
    return { fillArgb: "FFF8FAFC", fontArgb: "FF94A3B8", label: "No Data" };
  }
  if (score >= 4.5) {
    return { fillArgb: "FFDCFCE7", fontArgb: "FF166534", label: "Exemplary" };
  }
  if (score >= 4.0) {
    return { fillArgb: "FFDBEAFE", fontArgb: "FF1E40AF", label: "Very Good" };
  }
  if (score >= 3.5) {
    return { fillArgb: "FFFEF3C7", fontArgb: "FF92400E", label: "Satisfactory" };
  }
  if (score >= 3.0) {
    return { fillArgb: "FFF1F5F9", fontArgb: "FF475569", label: "Monitor" };
  }
  return { fillArgb: "FFFEE2E2", fontArgb: "FF991B1B", label: "Action Needed" };
}

function arrayBufferToBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

async function fetchLogoImageId(wb) {
  if (typeof fetch === "undefined") return null;
  try {
    const res = await fetch("/logo.jpeg");
    if (!res.ok) return null;
    const buf = await res.arrayBuffer();
    const base64 = arrayBufferToBase64(buf);
    return wb.addImage({ base64, extension: "jpeg" });
  } catch {
    return null;
  }
}

async function createMitmWorkbook() {
  const wb = new ExcelJS.Workbook();
  wb.creator = "MITM Abhipraya IQAC Portal";
  wb.lastModifiedBy = "MITM Abhipraya Analytics";
  wb.created = new Date();
  wb.modified = new Date();
  const logoId = await fetchLogoImageId(wb);
  return { wb, logoId };
}

function addSheetBanner(ws, logoId, { title, subtitle, metaPairs = [], colCount = 8 }) {
  const lastCol = colLetter(Math.max(4, colCount));

  // Row 1: College Name (Navy bar)
  ws.mergeCells(`A1:${lastCol}1`);
  const r1 = ws.getRow(1);
  r1.height = 28;
  const c1 = ws.getCell("A1");
  c1.value = "      MAHARAJA INSTITUTE OF TECHNOLOGY MYSORE";
  c1.fill = THEME.navyFill;
  c1.font = { name: "Calibri", size: 14, bold: true, color: { argb: "FFFFFFFF" } };
  c1.alignment = { vertical: "middle", horizontal: "center" };

  // Row 2: Report Title (Deep slate bar)
  ws.mergeCells(`A2:${lastCol}2`);
  const r2 = ws.getRow(2);
  r2.height = 21;
  const c2 = ws.getCell("A2");
  c2.value = `      ${String(title || "INSTITUTIONAL REPORT").toUpperCase()}`;
  c2.fill = THEME.subNavyFill;
  c2.font = { name: "Calibri", size: 11, bold: true, color: { argb: "FFFCD34D" } };
  c2.alignment = { vertical: "middle", horizontal: "center" };

  // Row 3: Subtitle & Gold accent separator
  ws.mergeCells(`A3:${lastCol}3`);
  const r3 = ws.getRow(3);
  r3.height = 19;
  const c3 = ws.getCell("A3");
  c3.value = safeText(subtitle, "IQAC Accredited Feedback Analytics");
  c3.fill = THEME.slateFill;
  c3.font = { name: "Calibri", size: 10, bold: true, color: { argb: "FF334155" } };
  c3.alignment = { vertical: "middle", horizontal: "center" };
  c3.border = THEME.goldBorderBottom;

  if (logoId !== null) {
    ws.addImage(logoId, {
      tl: { col: 0.1, row: 0.1 },
      br: { col: 0.55, row: 2.4 },
      editAs: "oneCell"
    });
  }

  let rowIdx = 4;
  if (metaPairs.length > 0) {
    ws.getRow(rowIdx).height = 8;
    rowIdx += 1;

    metaPairs.forEach(([k, v]) => {
      const row = ws.getRow(rowIdx);
      row.height = 18;
      const kCell = row.getCell(1);
      kCell.value = safeText(k);
      kCell.font = { name: "Calibri", size: 10, bold: true, color: { argb: "FF475569" } };
      kCell.fill = THEME.slateFill;
      kCell.border = THEME.cellBorder;

      const valEndCol = colLetter(Math.min(colCount, 4));
      ws.mergeCells(`B${rowIdx}:${valEndCol}${rowIdx}`);
      const vCell = row.getCell(2);
      if (typeof v === "number") {
        vCell.value = v;
        vCell.numFmt = "0.00";
      } else {
        vCell.value = safeText(v);
      }
      vCell.font = { name: "Calibri", size: 10, bold: true, color: { argb: "FF0F172A" } };
      vCell.fill = THEME.whiteFill;
      vCell.border = THEME.cellBorder;
      vCell.alignment = { vertical: "middle", horizontal: "left" };

      for (let c = 2; c <= Math.min(colCount, 4); c += 1) {
        row.getCell(c).border = THEME.cellBorder;
      }
      rowIdx += 1;
    });
  }

  ws.getRow(rowIdx).height = 10;
  return rowIdx + 1;
}

function addSectionSubBanner(ws, rowIdx, title, colCount, fill = THEME.royalFill) {
  const lastCol = colLetter(colCount);
  ws.mergeCells(`A${rowIdx}:${lastCol}${rowIdx}`);
  const row = ws.getRow(rowIdx);
  row.height = 22;
  const cell = row.getCell(1);
  cell.value = safeText(title);
  cell.fill = fill;
  cell.font = { name: "Calibri", size: 10.5, bold: true, color: { argb: "FFFFFFFF" } };
  cell.alignment = { vertical: "middle", horizontal: "left", indent: 1 };
  return rowIdx + 1;
}

function styleHeaderRow(row, colCount, fill = THEME.navyFill) {
  row.height = 24;
  for (let c = 1; c <= colCount; c += 1) {
    const cell = row.getCell(c);
    cell.fill = fill;
    cell.font = { name: "Calibri", size: 10, bold: true, color: { argb: "FFFFFFFF" } };
    cell.alignment = { vertical: "middle", horizontal: "center", wrapText: true };
    cell.border = THEME.headerBorder;
  }
}

function styleDataRow(
  row,
  rowNumberIndex,
  colCount,
  {
    intCols = [],
    scoreCols = [],
    pctCols = [],
    deltaCols = [],
    centerCols = [],
    boldCols = []
  } = {}
) {
  row.height = 20;
  const baseFill = rowNumberIndex % 2 === 1 ? THEME.slateFill : THEME.whiteFill;

  for (let c = 1; c <= colCount; c += 1) {
    const cell = row.getCell(c);
    cell.fill = baseFill;
    cell.border = THEME.cellBorder;
    cell.font = {
      name: "Calibri",
      size: 10,
      bold: boldCols.includes(c),
      color: { argb: "FF0F172A" }
    };
    cell.alignment = {
      vertical: "middle",
      horizontal: centerCols.includes(c) || intCols.includes(c) || scoreCols.includes(c) || pctCols.includes(c) || deltaCols.includes(c)
        ? "center"
        : "left",
      wrapText: true
    };

    if (intCols.includes(c)) {
      cell.numFmt = "#,##0";
    } else if (pctCols.includes(c)) {
      cell.numFmt = "0.0%";
    } else if (deltaCols.includes(c)) {
      cell.numFmt = "+0.00;-0.00;0.00";
      const val = typeof cell.value === "object" && cell.value?.result !== undefined
        ? Number(cell.value.result)
        : Number(cell.value);
      if (Number.isFinite(val) && val > 0) {
        cell.font = { name: "Calibri", size: 10, bold: true, color: { argb: "FF166534" } };
      } else if (Number.isFinite(val) && val < 0) {
        cell.font = { name: "Calibri", size: 10, bold: true, color: { argb: "FF991B1B" } };
      }
    } else if (scoreCols.includes(c)) {
      cell.numFmt = "0.00";
      const rawVal =
        typeof cell.value === "object" && cell.value?.result !== undefined
          ? cell.value.result
          : cell.value;
      if (rawVal !== "" && rawVal !== null && rawVal !== undefined && !isNaN(Number(rawVal))) {
        const appearance = getScoreAppearance(rawVal);
        cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: appearance.fillArgb } };
        cell.font = { name: "Calibri", size: 10, bold: true, color: { argb: appearance.fontArgb } };
      }
    }
  }
}

function styleSummaryRow(
  row,
  colCount,
  { intCols = [], scoreCols = [], pctCols = [], centerCols = [] } = {}
) {
  row.height = 22;
  for (let c = 1; c <= colCount; c += 1) {
    const cell = row.getCell(c);
    cell.fill = THEME.summaryFill;
    cell.border = THEME.goldBorderBottom;
    cell.font = { name: "Calibri", size: 10, bold: true, color: { argb: "FF0F172A" } };
    cell.alignment = {
      vertical: "middle",
      horizontal: centerCols.includes(c) || intCols.includes(c) || scoreCols.includes(c) || pctCols.includes(c)
        ? "center"
        : "left"
    };
    if (intCols.includes(c)) cell.numFmt = "#,##0";
    if (scoreCols.includes(c)) cell.numFmt = "0.00";
    if (pctCols.includes(c)) cell.numFmt = "0.0%";
  }
}

function embedChartPng(
  wb,
  ws,
  chartResult,
  { col = 0.15, row = 1, scale = 0.72, colSpan = null } = {}
) {
  if (!chartResult || !chartResult.base64) return 0;
  const cleanB64 = chartResult.base64.replace(/^data:image\/\w+;base64,/, "");
  const imgId = wb.addImage({ base64: cleanB64, extension: "png" });
  const w = Math.round(chartResult.width * scale);
  const h = Math.round(chartResult.height * scale);

  // Use explicit twoCellAnchor (tl + br) with deterministic row heights (18pt = 24px)
  // so charts render reliably across Microsoft Excel, WPS, LibreOffice, and Google Sheets.
  const ROW_PX = 24;
  const rowSpan = Math.max(8, Math.ceil(h / ROW_PX));
  const targetColSpan = colSpan || Math.max(2.6, +(w / 115).toFixed(2));
  const startRowInt = Math.max(1, Math.floor(row));
  for (let rr = startRowInt; rr <= startRowInt + rowSpan + 1; rr += 1) {
    const rObj = ws.getRow(rr);
    if (!rObj.height || rObj.height < 18) {
      rObj.height = 18;
    }
  }

  ws.addImage(imgId, {
    tl: { col, row },
    br: { col: col + targetColSpan, row: row + rowSpan },
    editAs: "oneCell"
  });
  return rowSpan + 2;
}

function autoFitSheetColumns(ws, colCount, colOverrides = {}) {
  const widths = new Array(colCount).fill(10);

  ws.eachRow({ includeEmpty: false }, (row) => {
    for (let c = 1; c <= colCount; c += 1) {
      const cell = row.getCell(c);
      if (cell.isMerged && c > 1) continue;
      if (cell.isMerged && c === 1) continue; // skip banner merged rows
      const val =
        cell.value && typeof cell.value === "object"
          ? cell.value.formula
            ? "100.00"
            : cell.value.text || ""
          : String(cell.value ?? "");
      const lineLen = val
        .split("\n")
        .reduce((mx, line) => Math.max(mx, line.length), 0);
      widths[c - 1] = Math.max(widths[c - 1], Math.min(44, lineLen + 3));
    }
  });

  for (let c = 1; c <= colCount; c += 1) {
    const colObj = ws.getColumn(c);
    colObj.width = colOverrides[c] || Math.max(10, widths[c - 1]);
  }
}

function finalizeSheet(
  ws,
  { colCount, freezeRow = null, autoFilter = null, landscape = true, colOverrides = {} }
) {
  autoFitSheetColumns(ws, colCount, colOverrides);
  if (freezeRow) {
    ws.views = [{ state: "frozen", ySplit: freezeRow, showGridLines: true }];
  } else {
    ws.views = [{ showGridLines: true }];
  }
  if (autoFilter) {
    ws.autoFilter = autoFilter;
  }
  ws.pageSetup = {
    orientation: landscape ? "landscape" : "portrait",
    paperSize: 9, // A4
    fitToPage: true,
    fitToWidth: 1,
    fitToHeight: 0
  };
}

async function downloadWorkbook(wb, filename) {
  const buffer = await wb.xlsx.writeBuffer();
  const blob = new Blob([buffer], {
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

function aggregateTierDistributionFromFaculties(faculties = []) {
  const dist = { excellent: 0, good: 0, average: 0, poor: 0 };
  let counted = false;

  faculties.forEach((f) => {
    const fd = f.rating_distribution || f.distribution;
    if (fd && (fd.excellent || fd.good || fd.average || fd.poor)) {
      dist.excellent += toNum(fd.excellent);
      dist.good += toNum(fd.good);
      dist.average += toNum(fd.average);
      dist.poor += toNum(fd.poor);
      counted = true;
    } else if (Array.isArray(f.sections) && f.sections.length > 0) {
      f.sections.forEach((s) => {
        const sd = s.rating_distribution || {};
        dist.excellent += toNum(sd[5]);
        dist.good += toNum(sd[4]);
        dist.average += toNum(sd[3]);
        dist.poor += toNum(sd[1]) + toNum(sd[2]);
        if ((sd.total || 0) > 0) counted = true;
      });
    } else {
      const avg = parseFloat(f.avg_rating ?? f.avgRating);
      if (!isNaN(avg) && avg > 0) {
        if (avg >= 4.5) dist.excellent += 1;
        else if (avg >= 3.5) dist.good += 1;
        else if (avg >= 2.5) dist.average += 1;
        else dist.poor += 1;
        counted = true;
      }
    }
  });

  return counted ? dist : null;
}

function aggregateSectionsAcrossItems(faculties = []) {
  const map = new Map();
  faculties.forEach((f) => {
    (f.sections || []).forEach((s) => {
      const heading = s.heading || s.section_heading || "General Feedback";
      if (!map.has(heading)) {
        map.set(heading, { heading, 1: 0, 2: 0, 3: 0, 4: 0, 5: 0, total: 0, weightedSum: 0 });
      }
      const acc = map.get(heading);
      const d = s.rating_distribution || {};
      const r1 = toNum(d[1], 0);
      const r2 = toNum(d[2], 0);
      const r3 = toNum(d[3], 0);
      const r4 = toNum(d[4], 0);
      const r5 = toNum(d[5], 0);
      const cnt = toNum(d.total, 0) || r1 + r2 + r3 + r4 + r5;
      acc[1] += r1;
      acc[2] += r2;
      acc[3] += r3;
      acc[4] += r4;
      acc[5] += r5;
      acc.total += cnt;
      acc.weightedSum += r1 * 1 + r2 * 2 + r3 * 3 + r4 * 4 + r5 * 5;
    });
  });

  return Array.from(map.values()).map((acc) => {
    const avg = acc.total > 0 ? acc.weightedSum / acc.total : 0;
    return {
      heading: acc.heading,
      section_heading: acc.heading,
      avg_rating: avg.toFixed(2),
      rating_distribution: {
        1: acc[1],
        2: acc[2],
        3: acc[3],
        4: acc[4],
        5: acc[5],
        total: acc.total
      }
    };
  });
}

/**
 * Shared PDF-Parity Block:
 * Dark Banner -> Section Averages & 1-5 Counts Table -> Highlighted OVERALL AVERAGE Row -> Bar Graphs Below
 */
function appendSectionStackWithChartBlock(
  wb,
  ws,
  startRow,
  {
    bannerTitle,
    overallMean = null,
    sections = [],
    chartTitle = "Section-Wise Rating Distribution (1–5)",
    chartSubtitle = "Section averages & response breakdown",
    includeCharts = true,
    colCount = 11
  }
) {
  let rowIdx = addSectionSubBanner(ws, startRow, bannerTitle, colCount);

  const tblHdr = ws.getRow(rowIdx);
  tblHdr.values = [
    "Section",
    "Accreditation Criteria / Section",
    "1★",
    "2★",
    "3★",
    "4★",
    "5★",
    "Responses",
    "Section Mean",
    "Score %",
    "Grade"
  ];
  styleHeaderRow(tblHdr, colCount, THEME.subNavyFill);
  rowIdx += 1;

  const blkStart = rowIdx;
  if (!Array.isArray(sections) || sections.length === 0) {
    const emptyRow = ws.getRow(rowIdx);
    emptyRow.values = ["—", "No section distribution recorded", 0, 0, 0, 0, 0, 0, 0, 0, "No Data"];
    styleDataRow(emptyRow, 0, colCount, {
      centerCols: [1, 11],
      intCols: [3, 4, 5, 6, 7, 8],
      scoreCols: [9],
      pctCols: [10]
    });
    rowIdx += 1;
  } else {
    sections.forEach((sec, sIdx) => {
      const dist = sec.rating_distribution || {};
      const r1 = toNum(dist[1], 0);
      const r2 = toNum(dist[2], 0);
      const r3 = toNum(dist[3], 0);
      const r4 = toNum(dist[4], 0);
      const r5 = toNum(dist[5], 0);
      const cnt = toNum(dist.total, 0) || r1 + r2 + r3 + r4 + r5;
      const secAvg =
        toNum(sec.avg_rating, 0) > 0
          ? toNum(sec.avg_rating, 0)
          : cnt > 0
            ? (r1 * 1 + r2 * 2 + r3 * 3 + r4 * 4 + r5 * 5) / cnt
            : 0;
      const row = ws.getRow(rowIdx);
      row.values = [
        `S${sIdx + 1}`,
        safeText(sec.heading || sec.section_heading, `Section ${sIdx + 1}`),
        r1,
        r2,
        r3,
        r4,
        r5,
        { formula: `SUM(C${rowIdx}:G${rowIdx})`, result: cnt },
        cnt > 0
          ? {
              formula: `IFERROR((C${rowIdx}*1+D${rowIdx}*2+E${rowIdx}*3+F${rowIdx}*4+G${rowIdx}*5)/H${rowIdx}, 0)`,
              result: Number(secAvg.toFixed(2))
            }
          : secAvg > 0
            ? Number(secAvg.toFixed(2))
            : null,
        secAvg > 0
          ? { formula: `IFERROR(I${rowIdx}/5, 0)`, result: Number((secAvg / 5).toFixed(4)) }
          : 0,
        getScoreAppearance(secAvg).label
      ];
      styleDataRow(row, sIdx, colCount, {
        centerCols: [1, 11],
        intCols: [3, 4, 5, 6, 7, 8],
        scoreCols: [9],
        pctCols: [10],
        boldCols: [2]
      });
      rowIdx += 1;
    });
  }
  const blkEnd = Math.max(blkStart, rowIdx - 1);

  const validOverall =
    overallMean !== null && overallMean !== undefined && !isNaN(Number(overallMean)) && Number(overallMean) > 0
      ? Number(overallMean)
      : sections.length > 0
        ? sections.reduce((sum, s) => sum + toNum(s.avg_rating, 0), 0) / sections.length
        : 0;

  const totRow = ws.getRow(rowIdx);
  totRow.values = [
    "—",
    "OVERALL AVERAGE (ALL SECTIONS)",
    { formula: `SUM(C${blkStart}:C${blkEnd})` },
    { formula: `SUM(D${blkStart}:D${blkEnd})` },
    { formula: `SUM(E${blkStart}:E${blkEnd})` },
    { formula: `SUM(F${blkStart}:F${blkEnd})` },
    { formula: `SUM(G${blkStart}:G${blkEnd})` },
    { formula: `SUM(H${blkStart}:H${blkEnd})` },
    {
      formula: `IFERROR(AVERAGE(I${blkStart}:I${blkEnd}), 0)`,
      result: Number(validOverall.toFixed(2))
    },
    { formula: `IFERROR(I${rowIdx}/5, 0)`, result: Number((validOverall / 5).toFixed(4)) },
    getScoreAppearance(validOverall).label
  ];
  styleSummaryRow(totRow, colCount, {
    centerCols: [1, 11],
    intCols: [3, 4, 5, 6, 7, 8],
    scoreCols: [9],
    pctCols: [10]
  });
  rowIdx += 1;

  if (includeCharts && sections.length > 0) {
    const histPng = renderHorizontal1to5SectionPng({
      title: chartTitle,
      subtitle: chartSubtitle,
      sections,
      overallMean: validOverall,
      width: 720
    });
    const avgBarPng = renderSectionAveragesBarPng({
      title: "Section Averages vs Overall Mean",
      subtitle: "Section-level comparison & 3.50 benchmark",
      sections,
      overallMean: validOverall,
      threshold: 3.5,
      width: 640
    });

    const chartRow = rowIdx;
    const span1 = histPng
      ? embedChartPng(wb, ws, histPng, {
          col: 0.1,
          row: chartRow,
          scale: 0.7,
          colSpan: avgBarPng ? 5.6 : 7.5
        })
      : 0;
    const span2 = avgBarPng
      ? embedChartPng(wb, ws, avgBarPng, {
          col: histPng ? 5.85 : 0.1,
          row: chartRow,
          scale: 0.7,
          colSpan: 5.0
        })
      : 0;
    if (span1 > 0 || span2 > 0) {
      rowIdx = chartRow + Math.max(span1, span2);
    }
  }

  return rowIdx + 1;
}

// ---------------------------------------------------------------------------
// 3. Report 1: Department Consolidated Excel (Multi-Sheet + Graphs + Formulas)
// ---------------------------------------------------------------------------

export const exportDepartmentConsolidatedExcel = async ({
  deptName,
  dept_id,
  analytics = {},
  faculties = [],
  exportSummary = null,
  includeCharts = true,
  academicYear = "2025–2026"
}) => {
  const { wb, logoId } = await createMitmWorkbook();
  const timestamp = new Date().toLocaleString("en-IN");

  const summaryDept = exportSummary?.department || {};
  const resolvedDeptName = summaryDept.dept_name || deptName || dept_id || "Department";
  const resolvedOverall = toNum(summaryDept.avg_rating ?? analytics.avgRating, 0);
  const resolvedTotalRatings = toNum(summaryDept.total_ratings ?? analytics.totalRatings, 0);
  const resolvedFacultyRows =
    Array.isArray(exportSummary?.facultySummary) && exportSummary.facultySummary.length > 0
      ? exportSummary.facultySummary
      : faculties.map((f) => ({
          faculty_id: f.faculty_id,
          name: f.name,
          designation: f.designation || f.position || "Faculty",
          email: f.email || "—",
          subjects_count: f.subjects_count ?? 0,
          avg_rating: toNum(f.avg_rating ?? f.avgRating, 0),
          total_feedback: toNum(f.total_feedback ?? f.totalRatings, 0),
          c1: f.c1 ?? null,
          c2: f.c2 ?? null,
          c3: f.c3 ?? null,
          c4: f.c4 ?? null,
          net_delta: f.net_delta ?? null
        }));

  const sortedFaculty = [...resolvedFacultyRows].sort(
    (a, b) => toNum(b.avg_rating, 0) - toNum(a.avg_rating, 0)
  );
  const tierDist = exportSummary?.tierDistribution || aggregateTierDistributionFromFaculties(resolvedFacultyRows);
  const courseAllocations = exportSummary?.courseAllocations || [];
  const sectionSummary = exportSummary?.sectionSummary || [];

  // ---- Sheet 1: Department Executive ----
  const wsExec = wb.addWorksheet(safeSheetName(wb, "Department Executive"));
  const turnoutStr =
    summaryDept.total_students > 0
      ? `${summaryDept.completed_students}/${summaryDept.total_students} (${summaryDept.turnout_percentage}%)`
      : "Per-Session Active";

  let rIdx = addSheetBanner(wsExec, logoId, {
    title: "DEPARTMENT CONSOLIDATED FEEDBACK EXECUTIVE AUDIT",
    subtitle: `Department of ${resolvedDeptName} | Academic Year: ${academicYear}`,
    metaPairs: [
      ["Department Code / Name", `${dept_id || "DEPT"} — ${resolvedDeptName}`],
      ["Overall Departmental Mean", resolvedOverall > 0 ? resolvedOverall : "N/A"],
      ["Total Student Responses", resolvedTotalRatings],
      ["Evaluated / Total Faculty", `${summaryDept.evaluated_faculty_count ?? sortedFaculty.filter((f) => toNum(f.avg_rating) > 0).length} / ${summaryDept.total_faculty_count ?? sortedFaculty.length}`],
      ["Student Turnout (Active)", turnoutStr],
      ["Evaluation Sessions", `Active: ${summaryDept.active_sessions ?? analytics.activeSessions ?? 0} | Ended: ${summaryDept.ended_sessions ?? 0}`],
      ["Report Generated On", timestamp]
    ],
    colCount: 11
  });

  // PDF-Parity Block on Sheet 1: Department Section Averages + Overall + Bar Graphs directly below
  if (sectionSummary.length > 0) {
    rIdx = appendSectionStackWithChartBlock(wb, wsExec, rIdx, {
      bannerTitle: `DEPARTMENT SECTION-BY-SECTION CRITERIA AVERAGES & DISTRIBUTION (${resolvedDeptName.toUpperCase()})`,
      overallMean: resolvedOverall,
      sections: sectionSummary.map((s) => ({
        heading: s.section_heading,
        avg_rating: s.avg_rating,
        rating_distribution: s.rating_distribution
      })),
      chartTitle: `${resolvedDeptName} — Section Rating Distribution (1–5)`,
      chartSubtitle: `Department Overall Mean: ${resolvedOverall.toFixed(2)} / 5.00 | Scale 1–5 Response Breakdown`,
      includeCharts,
      colCount: 11
    });
  }

  // Embed Visual Faculty Standing & Tier Charts
  if (includeCharts) {
    const rankingChart =
      sortedFaculty.length > 0
        ? renderRankingBarChartPng({
            title: `${resolvedDeptName} — Faculty Standing`,
            subtitle: `Performance Comparison vs 3.50 IQAC Benchmark (${academicYear})`,
            items: sortedFaculty.map((f) => ({
              label: f.name || f.faculty_id,
              value: toNum(f.avg_rating, 0)
            })),
            threshold: 3.5,
            width: 680
          })
        : null;

    const tierChart = tierDist
      ? renderTierBreakdownPng({
          title: "Department Rating Quality Distribution",
          subtitle: "Student evaluation responses grouped by score band",
          distribution: tierDist,
          width: 540,
          height: 280
        })
      : null;

    if (rankingChart || tierChart) {
      rIdx = addSectionSubBanner(wsExec, rIdx, "FACULTY STANDING & RATING QUALITY OVERVIEW", 11);
      const chartRow = rIdx;
      const span1 = rankingChart
        ? embedChartPng(wb, wsExec, rankingChart, {
            col: 0.1,
            row: chartRow,
            scale: 0.72,
            colSpan: 5.5
          })
        : 0;
      const span2 = tierChart
        ? embedChartPng(wb, wsExec, tierChart, {
            col: rankingChart ? 5.75 : 0.1,
            row: chartRow,
            scale: 0.72,
            colSpan: 4.8
          })
        : 0;
      rIdx = chartRow + Math.max(span1, span2) + 1;
    }
  }

  rIdx = addSectionSubBanner(wsExec, rIdx, "DEPARTMENT FACULTY PERFORMANCE RANKING", 7);
  const execHeader = wsExec.getRow(rIdx);
  execHeader.values = [
    "Rank",
    "Faculty Name",
    "Designation",
    "Subjects",
    "Responses",
    "Overall Mean",
    "Accreditation Tier"
  ];
  styleHeaderRow(execHeader, 7);
  const execHeaderRow = rIdx;
  rIdx += 1;

  const execDataStart = rIdx;
  if (sortedFaculty.length === 0) {
    const emptyRow = wsExec.getRow(rIdx);
    emptyRow.values = ["—", "No faculty evaluation data found", "—", 0, 0, 0, "No Data"];
    styleDataRow(emptyRow, 0, 7, { centerCols: [1, 7], intCols: [4, 5], scoreCols: [6] });
    rIdx += 1;
  } else {
    sortedFaculty.forEach((f, idx) => {
      const avg = toNum(f.avg_rating, 0);
      const row = wsExec.getRow(rIdx);
      row.values = [
        idx + 1,
        safeText(f.name, "Unknown"),
        safeText(f.designation, "Faculty"),
        toNum(f.subjects_count, 0),
        toNum(f.total_feedback, 0),
        avg > 0 ? avg : null,
        getScoreAppearance(avg).label
      ];
      styleDataRow(row, idx, 7, {
        centerCols: [1, 7],
        intCols: [4, 5],
        scoreCols: [6],
        boldCols: [2]
      });
      rIdx += 1;
    });
  }
  const execDataEnd = rIdx - 1;

  if (sortedFaculty.length > 0) {
    const totRow = wsExec.getRow(rIdx);
    totRow.values = [
      "—",
      "DEPARTMENT CONSOLIDATED AVERAGE / TOTAL",
      `${sortedFaculty.length} Faculty`,
      { formula: `SUM(D${execDataStart}:D${execDataEnd})` },
      { formula: `SUM(E${execDataStart}:E${execDataEnd})` },
      { formula: `IFERROR(AVERAGE(F${execDataStart}:F${execDataEnd}), 0)` },
      getScoreAppearance(resolvedOverall).label
    ];
    styleSummaryRow(totRow, 7, { centerCols: [1, 7], intCols: [4, 5], scoreCols: [6] });
    rIdx += 2;
  }

  finalizeSheet(wsExec, {
    colCount: 11,
    freezeRow: execHeaderRow,
    autoFilter: { from: `A${execHeaderRow}`, to: `G${execDataEnd}` },
    colOverrides: { 1: 12, 2: 34, 3: 18, 4: 10, 5: 10, 6: 12, 7: 14, 8: 12, 9: 14, 10: 11, 11: 15 }
  });

  // ---- Sheet 2: Faculty Section Profiles (Per-Faculty Section Averages + Overall + Bar Graph Below) ----
  const facultiesWithSections = sortedFaculty.filter((f) => Array.isArray(f.sections) && f.sections.length > 0);
  if (facultiesWithSections.length > 0) {
    const wsFacSec = wb.addWorksheet(safeSheetName(wb, "Faculty Section Profiles"));
    let fsIdx = addSheetBanner(wsFacSec, logoId, {
      title: "FACULTY SECTION-BY-SECTION PROFILES & BAR GRAPHS",
      subtitle: `${resolvedDeptName} | Individual Section Averages, Overall Mean & 1–5 Distribution`,
      colCount: 11
    });

    facultiesWithSections.forEach((f, idx) => {
      const fMean = toNum(f.avg_rating, 0);
      fsIdx = appendSectionStackWithChartBlock(wb, wsFacSec, fsIdx, {
        bannerTitle: `${idx + 1}. ${f.name} (${f.designation || "Faculty"}) — Responses: ${toNum(f.total_feedback, 0)} | Overall Mean: ${fMean.toFixed(2)} / 5.00`,
        overallMean: fMean,
        sections: f.sections,
        chartTitle: `${f.name} — Section Rating Distribution (1–5)`,
        chartSubtitle: `${f.designation || "Faculty"} | Overall Mean: ${fMean.toFixed(2)} / 5.00 (${getScoreAppearance(fMean).label})`,
        includeCharts,
        colCount: 11
      });
    });

    finalizeSheet(wsFacSec, {
      colCount: 11,
      colOverrides: { 1: 9, 2: 38, 3: 8, 4: 8, 5: 8, 6: 8, 7: 8, 8: 12, 9: 14, 10: 11, 11: 15 }
    });
  }

  // ---- Sheet 2: Faculty Roster & Cycles ----
  const wsRoster = wb.addWorksheet(safeSheetName(wb, "Faculty Roster & Cycles"));
  let rrIdx = addSheetBanner(wsRoster, logoId, {
    title: "FACULTY CYCLE-BY-CYCLE PERFORMANCE ROSTER",
    subtitle: `${resolvedDeptName} | Multi-Cycle Evaluation Matrix (C1 – C4)`,
    colCount: 12
  });

  const rosterHeader = wsRoster.getRow(rrIdx);
  rosterHeader.values = [
    "#",
    "Faculty ID",
    "Faculty Name",
    "Designation",
    "Subjects",
    "Total Feedback",
    "Cycle 1",
    "Cycle 2",
    "Cycle 3",
    "Cycle 4",
    "Weighted Mean",
    "Net Delta"
  ];
  styleHeaderRow(rosterHeader, 12);
  const rosterHeaderRow = rrIdx;
  rrIdx += 1;

  const rosterStart = rrIdx;
  sortedFaculty.forEach((f, idx) => {
    const row = wsRoster.getRow(rrIdx);
    const hasC1 = f.c1 !== null && f.c1 !== undefined && Number(f.c1) > 0;
    const hasC2 = f.c2 !== null && f.c2 !== undefined && Number(f.c2) > 0;
    const hasC3 = f.c3 !== null && f.c3 !== undefined && Number(f.c3) > 0;
    const hasC4 = f.c4 !== null && f.c4 !== undefined && Number(f.c4) > 0;
    const avg = toNum(f.avg_rating, 0);

    row.values = [
      idx + 1,
      safeText(f.faculty_id),
      safeText(f.name),
      safeText(f.designation, "Faculty"),
      toNum(f.subjects_count, 0),
      toNum(f.total_feedback, 0),
      hasC1 ? toNum(f.c1) : null,
      hasC2 ? toNum(f.c2) : null,
      hasC3 ? toNum(f.c3) : null,
      hasC4 ? toNum(f.c4) : null,
      avg > 0 ? avg : null,
      f.net_delta !== null && f.net_delta !== undefined ? toNum(f.net_delta) : 0
    ];
    styleDataRow(row, idx, 12, {
      centerCols: [1, 2],
      intCols: [5, 6],
      scoreCols: [7, 8, 9, 10, 11],
      deltaCols: [12],
      boldCols: [3]
    });
    rrIdx += 1;
  });
  const rosterEnd = Math.max(rosterStart, rrIdx - 1);

  if (sortedFaculty.length > 0) {
    const sumRow = wsRoster.getRow(rrIdx);
    sumRow.values = [
      "—",
      "—",
      "DEPARTMENT CYCLE AVERAGES",
      `${sortedFaculty.length} Faculty`,
      { formula: `SUM(E${rosterStart}:E${rosterEnd})` },
      { formula: `SUM(F${rosterStart}:F${rosterEnd})` },
      { formula: `IFERROR(AVERAGE(G${rosterStart}:G${rosterEnd}), 0)` },
      { formula: `IFERROR(AVERAGE(H${rosterStart}:H${rosterEnd}), 0)` },
      { formula: `IFERROR(AVERAGE(I${rosterStart}:I${rosterEnd}), 0)` },
      { formula: `IFERROR(AVERAGE(J${rosterStart}:J${rosterEnd}), 0)` },
      { formula: `IFERROR(AVERAGE(K${rosterStart}:K${rosterEnd}), 0)` },
      { formula: `IFERROR(AVERAGE(L${rosterStart}:L${rosterEnd}), 0)` }
    ];
    styleSummaryRow(sumRow, 12, { centerCols: [1, 2], intCols: [5, 6], scoreCols: [7, 8, 9, 10, 11, 12] });
  }

  finalizeSheet(wsRoster, {
    colCount: 12,
    freezeRow: rosterHeaderRow,
    autoFilter: sortedFaculty.length > 0 ? { from: `A${rosterHeaderRow}`, to: `L${rosterEnd}` } : null,
    colOverrides: { 1: 6, 2: 14, 3: 28, 4: 20, 5: 10, 6: 15, 7: 11, 8: 11, 9: 11, 10: 11, 11: 15, 12: 12 }
  });

  // ---- Sheet 3: Course & Cohort Breakdown ----
  const wsCourse = wb.addWorksheet(safeSheetName(wb, "Course & Cohort Breakdown"));
  let crIdx = addSheetBanner(wsCourse, logoId, {
    title: "COURSE & COHORT FEEDBACK ALLOCATION BREAKDOWN",
    subtitle: `${resolvedDeptName} | Course-Level Performance Summary`,
    colCount: 9
  });

  const courseHeader = wsCourse.getRow(crIdx);
  courseHeader.values = [
    "#",
    "Faculty Name",
    "Course Code",
    "Course Name",
    "Semester",
    "Section",
    "Responses",
    "Mean Rating",
    "Status"
  ];
  styleHeaderRow(courseHeader, 9);
  const courseHeaderRow = crIdx;
  crIdx += 1;

  const courseStart = crIdx;
  if (courseAllocations.length === 0) {
    const emptyRow = wsCourse.getRow(crIdx);
    emptyRow.values = ["—", "No course-level allocation ratings available", "—", "—", "—", "—", 0, 0, "No Data"];
    styleDataRow(emptyRow, 0, 9, { centerCols: [1, 3, 5, 6, 9], intCols: [7], scoreCols: [8] });
    crIdx += 1;
  } else {
    courseAllocations.forEach((c, idx) => {
      const avg = toNum(c.avg_rating, 0);
      const row = wsCourse.getRow(crIdx);
      row.values = [
        idx + 1,
        safeText(c.faculty_name, "Unknown"),
        safeText(c.course_code),
        safeText(c.course_name),
        safeText(c.sem),
        safeText(c.section),
        toNum(c.ratings_count, 0),
        avg > 0 ? avg : null,
        getScoreAppearance(avg).label
      ];
      styleDataRow(row, idx, 9, {
        centerCols: [1, 3, 5, 6, 9],
        intCols: [7],
        scoreCols: [8],
        boldCols: [2]
      });
      crIdx += 1;
    });
  }
  const courseEnd = Math.max(courseStart, crIdx - 1);

  if (courseAllocations.length > 0) {
    const totRow = wsCourse.getRow(crIdx);
    totRow.values = [
      "—",
      "COURSE TOTAL / AVERAGE",
      `${courseAllocations.length} Courses`,
      "—",
      "—",
      "—",
      { formula: `SUM(G${courseStart}:G${courseEnd})` },
      { formula: `IFERROR(AVERAGE(H${courseStart}:H${courseEnd}), 0)` },
      "—"
    ];
    styleSummaryRow(totRow, 9, { centerCols: [1, 3, 5, 6, 9], intCols: [7], scoreCols: [8] });
  }

  finalizeSheet(wsCourse, {
    colCount: 9,
    freezeRow: courseHeaderRow,
    autoFilter: courseAllocations.length > 0 ? { from: `A${courseHeaderRow}`, to: `I${courseEnd}` } : null,
    colOverrides: { 1: 6, 2: 26, 3: 14, 4: 34, 5: 10, 6: 10, 7: 12, 8: 14, 9: 16 }
  });

  // ---- Sheet 4: Section Criteria Summary ----
  const wsSec = wb.addWorksheet(safeSheetName(wb, "Section Criteria Summary"));
  let srIdx = addSheetBanner(wsSec, logoId, {
    title: "DEPARTMENT SECTION CRITERIA & 1–5 DISTRIBUTION",
    subtitle: `${resolvedDeptName} | Aggregated Scale 1–5 Response Histogram`,
    colCount: 9
  });

  const secHeader = wsSec.getRow(srIdx);
  secHeader.values = [
    "#",
    "Accreditation Section",
    "1★ Count",
    "2★ Count",
    "3★ Count",
    "4★ Count",
    "5★ Count",
    "Total Responses",
    "Weighted Mean"
  ];
  styleHeaderRow(secHeader, 9);
  const secHeaderRow = srIdx;
  srIdx += 1;

  const secStart = srIdx;
  if (sectionSummary.length === 0) {
    const emptyRow = wsSec.getRow(srIdx);
    emptyRow.values = ["—", "No section criteria distribution recorded yet", 0, 0, 0, 0, 0, 0, 0];
    styleDataRow(emptyRow, 0, 9, { centerCols: [1], intCols: [3, 4, 5, 6, 7, 8], scoreCols: [9] });
    srIdx += 1;
  } else {
    sectionSummary.forEach((sec, idx) => {
      const dist = sec.rating_distribution || {};
      const rNum = srIdx;
      const avgVal = toNum(sec.avg_rating, 0);
      const row = wsSec.getRow(rNum);
      row.values = [
        idx + 1,
        safeText(sec.section_heading, "General Section"),
        toNum(dist[1], 0),
        toNum(dist[2], 0),
        toNum(dist[3], 0),
        toNum(dist[4], 0),
        toNum(dist[5], 0),
        { formula: `SUM(C${rNum}:G${rNum})` },
        {
          formula: `IFERROR((C${rNum}*1+D${rNum}*2+E${rNum}*3+F${rNum}*4+G${rNum}*5)/H${rNum}, 0)`,
          result: avgVal
        }
      ];
      styleDataRow(row, idx, 9, {
        centerCols: [1],
        intCols: [3, 4, 5, 6, 7, 8],
        scoreCols: [9],
        boldCols: [2]
      });
      srIdx += 1;
    });
  }
  const secEnd = Math.max(secStart, srIdx - 1);

  if (sectionSummary.length > 0) {
    const sumRow = wsSec.getRow(srIdx);
    sumRow.values = [
      "—",
      "ALL SECTIONS AGGREGATED",
      { formula: `SUM(C${secStart}:C${secEnd})` },
      { formula: `SUM(D${secStart}:D${secEnd})` },
      { formula: `SUM(E${secStart}:E${secEnd})` },
      { formula: `SUM(F${secStart}:F${secEnd})` },
      { formula: `SUM(G${secStart}:G${secEnd})` },
      { formula: `SUM(H${secStart}:H${secEnd})` },
      { formula: `IFERROR(AVERAGE(I${secStart}:I${secEnd}), 0)` }
    ];
    styleSummaryRow(sumRow, 9, { centerCols: [1], intCols: [3, 4, 5, 6, 7, 8], scoreCols: [9] });
    srIdx += 2;

    if (includeCharts) {
      const histPng = renderHorizontal1to5SectionPng({
        title: `${resolvedDeptName} — Section Rating Distribution (1–5)`,
        subtitle: "Aggregated departmental response counts across feedback parameters",
        sections: sectionSummary.map((s) => ({
          heading: s.section_heading,
          rating_distribution: s.rating_distribution
        })),
        width: 720
      });
      if (histPng) {
        embedChartPng(wb, wsSec, histPng, { col: 0.15, row: srIdx, scale: 0.74, colSpan: 7.2 });
      }
    }
  }

  finalizeSheet(wsSec, {
    colCount: 9,
    freezeRow: secHeaderRow,
    colOverrides: { 1: 6, 2: 36, 3: 11, 4: 11, 5: 11, 6: 11, 7: 11, 8: 16, 9: 15 }
  });

  await downloadWorkbook(wb, `MITM_Department_Audit_${safeFileSlug(dept_id || resolvedDeptName)}.xlsx`);
};

// ---------------------------------------------------------------------------
// 4. Report 2: Individual Faculty Appraisal Excel (Cycle Trajectory + Graphs)
// ---------------------------------------------------------------------------

export const exportFacultyAppraisalExcel = async ({
  facultyProfile = {},
  analytics = {},
  cycleTrends = null,
  assignedSubjects = null,
  deptName = "Computer Science & Engineering",
  includeCharts = true,
  academicYear = "2025–2026"
}) => {
  const { wb, logoId } = await createMitmWorkbook();
  const timestamp = new Date().toLocaleString("en-IN");

  const facName = facultyProfile.name || "Faculty Member";
  const facId = facultyProfile.faculty_id || "—";
  const facDesignation = facultyProfile.designation || facultyProfile.position || "Faculty";
  const resolvedDept = facultyProfile.dept_name || deptName || "Department";
  const overallAvg = toNum(
    cycleTrends?.summary?.overall_avg ?? analytics.overall_avg ?? analytics.avgRating,
    0
  );
  const totalRatings = toNum(
    cycleTrends?.summary?.total_feedback ?? analytics.totalFeedback ?? analytics.total_feedback ?? analytics.totalRatings,
    0
  );
  const ratingDist = analytics.rating_distribution || analytics.distribution || null;

  const subjectRows = Array.isArray(analytics.subjectData) && analytics.subjectData.length > 0
    ? analytics.subjectData
    : Array.isArray(analytics.subject_breakdown)
      ? analytics.subject_breakdown
      : [];
  const paramRows = Array.isArray(analytics.radarData) && analytics.radarData.length > 0
    ? analytics.radarData
    : Array.isArray(analytics.parameter_breakdown)
      ? analytics.parameter_breakdown
      : [];
  const facSections = Array.isArray(analytics.sections) ? analytics.sections : [];
  const resolvedAssigned = Array.isArray(assignedSubjects) && assignedSubjects.length > 0
    ? assignedSubjects
    : Array.isArray(analytics.assignedSubjects)
      ? analytics.assignedSubjects
      : [];
  const cyclesList = Array.isArray(cycleTrends?.cycles) ? cycleTrends.cycles : [];
  const questionMatrix = Array.isArray(cycleTrends?.questions) && cycleTrends.questions.length > 0
    ? cycleTrends.questions
    : Array.isArray(cycleTrends?.question_matrix)
      ? cycleTrends.question_matrix
      : [];

  // Merge resolvedAssigned subjects that do not yet appear in subjectRows
  const mergedCourses = subjectRows.map((s) => ({
    course_code: s.subject_code || s.course_code || "—",
    course_name: s.subject_name || s.course_name || "—",
    sem: s.sem || "—",
    section: s.section || "—",
    ratings_count: toNum(s.total_feedback ?? s.ratings_count ?? s.totalRatings, 0),
    avg_rating: toNum(s.avg_rating ?? s.avgRating, 0),
    evaluated: true
  }));

  resolvedAssigned.forEach((as) => {
      const code = as.course_code || as.subject_code;
      const sem = as.sem || "—";
      const sec = as.section || "—";
      const exists = mergedCourses.some(
        (m) =>
          String(m.course_code).toUpperCase() === String(code).toUpperCase() &&
          (m.sem === "—" || String(m.sem) === String(sem)) &&
          (m.section === "—" || String(m.section) === String(sec))
      );
      if (!exists) {
        mergedCourses.push({
          course_code: code || "—",
          course_name: as.course_name || as.subject_name || "—",
          sem,
          section: sec,
          ratings_count: 0,
          avg_rating: 0,
          evaluated: false
        });
      }
    });

  // ---- Sheet 1: Appraisal Dashboard ----
  const wsDash = wb.addWorksheet(safeSheetName(wb, "Appraisal Dashboard"));
  let rIdx = addSheetBanner(wsDash, logoId, {
    title: "INDIVIDUAL FACULTY PERFORMANCE APPRAISAL DOSSIER",
    subtitle: `Department of ${resolvedDept} | Academic Year: ${academicYear}`,
    metaPairs: [
      ["Faculty Name", facName],
      ["Designation & ID", `${facDesignation} | ID: ${facId}`],
      ["Official Email", facultyProfile.email || "—"],
      ["Overall Weighted Rating", overallAvg > 0 ? overallAvg : "N/A"],
      ["Accreditation Standing", getScoreAppearance(overallAvg).label],
      ["Verified Student Responses", totalRatings],
      ["Appraisal Generated On", timestamp]
    ],
    colCount: 11
  });

  // PDF-Parity Block: Section-by-Section Criteria Averages + Overall Average Row + Bar Graphs directly below
  if (facSections.length > 0) {
    rIdx = appendSectionStackWithChartBlock(wb, wsDash, rIdx, {
      bannerTitle: `SECTION-BY-SECTION CRITERIA AVERAGES & DISTRIBUTION — ${facName.toUpperCase()}`,
      overallMean: overallAvg,
      sections: facSections,
      chartTitle: `${facName} — Section Rating Distribution (1–5)`,
      chartSubtitle: `Department of ${resolvedDept} | Overall Mean: ${overallAvg.toFixed(2)} / 5.00`,
      includeCharts,
      colCount: 11
    });
  }

  // Embed Cycle Trajectory + Tier Breakdown + Subject Bar Charts above Course Summary table
  if (includeCharts) {
    const cyclePoints = cyclesList
      .filter((c) => c.has_data && toNum(c.avg_rating) > 0)
      .map((c) => ({ label: `C${c.cycle}: ${c.name || ""}`, value: toNum(c.avg_rating) }));

    const trajChart =
      cyclePoints.length > 0
        ? renderCycleTrajectoryLinePng({
            title: `${facName} — Cycle Progression`,
            subtitle: "Mean score across completed evaluation cycles",
            points: cyclePoints,
            width: 560,
            height: 270
          })
        : null;

    const tierChart = ratingDist
      ? renderTierBreakdownPng({
          title: "Rating Quality Distribution",
          subtitle: "Student responses by satisfaction tier",
          distribution: ratingDist,
          width: 540,
          height: 270
        })
      : null;

    const subjBar =
      mergedCourses.filter((c) => c.avg_rating > 0).length > 0
        ? renderRankingBarChartPng({
            title: "Subject-Wise Performance vs Benchmark",
            subtitle: "Course comparison against 3.50 threshold",
            items: mergedCourses
              .filter((c) => c.avg_rating > 0)
              .map((c) => ({ label: `${c.course_code}: ${c.course_name}`, value: c.avg_rating })),
            threshold: 3.5,
            width: 680
          })
        : null;

    if (trajChart || tierChart || subjBar) {
      rIdx = addSectionSubBanner(wsDash, rIdx, "CYCLE TRAJECTORY & SUBJECT STANDING GRAPHS", 11);
      let chartRow = rIdx;
      const spanA = trajChart
        ? embedChartPng(wb, wsDash, trajChart, { col: 0.1, row: chartRow, scale: 0.72, colSpan: 5.2 })
        : 0;
      const spanB = tierChart
        ? embedChartPng(wb, wsDash, tierChart, {
            col: trajChart ? 5.5 : 0.1,
            row: chartRow,
            scale: 0.72,
            colSpan: 5.0
          })
        : 0;
      if (spanA > 0 || spanB > 0) {
        chartRow += Math.max(spanA, spanB) + 1;
      }

      if (subjBar) {
        const spanC = embedChartPng(wb, wsDash, subjBar, {
          col: 0.1,
          row: chartRow,
          scale: 0.74,
          colSpan: 6.5
        });
        chartRow += spanC + 1;
      }
      rIdx = chartRow + 1;
    }
  }

  rIdx = addSectionSubBanner(wsDash, rIdx, "COURSE PERFORMANCE SUMMARY", 7);
  const dashCourseHdr = wsDash.getRow(rIdx);
  dashCourseHdr.values = ["#", "Course Code", "Course Title", "Sem / Sec", "Responses", "Mean Rating", "Status"];
  styleHeaderRow(dashCourseHdr, 7);
  const dashHdrRow = rIdx;
  rIdx += 1;

  const dashStart = rIdx;
  if (mergedCourses.length === 0) {
    const emptyRow = wsDash.getRow(rIdx);
    emptyRow.values = ["—", "—", "No course evaluation records found", "—", 0, 0, "Pending"];
    styleDataRow(emptyRow, 0, 7, { centerCols: [1, 2, 4, 7], intCols: [5], scoreCols: [6] });
    rIdx += 1;
  } else {
    mergedCourses.forEach((c, idx) => {
      const row = wsDash.getRow(rIdx);
      row.values = [
        idx + 1,
        safeText(c.course_code),
        safeText(c.course_name),
        c.sem !== "—" ? `S${c.sem}-${c.section}` : "All Cohorts",
        c.ratings_count,
        c.avg_rating > 0 ? c.avg_rating : null,
        c.avg_rating > 0 ? getScoreAppearance(c.avg_rating).label : "Pending"
      ];
      styleDataRow(row, idx, 7, {
        centerCols: [1, 2, 4, 7],
        intCols: [5],
        scoreCols: [6],
        boldCols: [3]
      });
      rIdx += 1;
    });
  }
  const dashEnd = Math.max(dashStart, rIdx - 1);

  if (mergedCourses.length > 0) {
    const totRow = wsDash.getRow(rIdx);
    totRow.values = [
      "—",
      "—",
      "COURSE PORTFOLIO TOTAL / AVERAGE",
      `${mergedCourses.length} Courses`,
      { formula: `SUM(E${dashStart}:E${dashEnd})` },
      { formula: `IFERROR(AVERAGE(F${dashStart}:F${dashEnd}), 0)` },
      getScoreAppearance(overallAvg).label
    ];
    styleSummaryRow(totRow, 7, { centerCols: [1, 2, 4, 7], intCols: [5], scoreCols: [6] });
    rIdx += 2;
  }

  // Formal Sign-Off Block
  rIdx = addSectionSubBanner(wsDash, rIdx, "OFFICIAL APPRAISAL VERIFICATION & SIGNATURES", 7);
  const sigLabels = wsDash.getRow(rIdx);
  sigLabels.height = 30;
  wsDash.mergeCells(`A${rIdx}:B${rIdx}`);
  wsDash.mergeCells(`C${rIdx}:D${rIdx}`);
  wsDash.mergeCells(`E${rIdx}:G${rIdx}`);
  sigLabels.getCell(1).value = "Faculty Signature: ______________________";
  sigLabels.getCell(3).value = "HOD Seal & Signature: ______________________";
  sigLabels.getCell(5).value = "Principal / IQAC Director: ______________________";
  for (let c = 1; c <= 7; c += 1) {
    const cell = sigLabels.getCell(c);
    cell.fill = THEME.slateFill;
    cell.border = THEME.cellBorder;
    cell.font = { name: "Calibri", size: 9.5, bold: true, color: { argb: "FF334155" } };
    cell.alignment = { vertical: "bottom", horizontal: "left" };
  }

  finalizeSheet(wsDash, {
    colCount: 11,
    freezeRow: dashHdrRow,
    colOverrides: { 1: 12, 2: 34, 3: 24, 4: 12, 5: 12, 6: 13, 7: 14, 8: 12, 9: 14, 10: 11, 11: 15 }
  });

  // ---- Sheet 2: Cycle-Wise Progression ----
  const wsCycles = wb.addWorksheet(safeSheetName(wb, "Cycle-Wise Progression"));
  let cyIdx = addSheetBanner(wsCycles, logoId, {
    title: "FACULTY CYCLE-OVER-CYCLE PROGRESSION & QUESTION MATRIX",
    subtitle: `${facName} (${facDesignation}) | Department of ${resolvedDept}`,
    colCount: 9
  });

  cyIdx = addSectionSubBanner(wsCycles, cyIdx, "EVALUATION CYCLE SUMMARY", 9);
  const cyHdr = wsCycles.getRow(cyIdx);
  cyHdr.values = ["Cycle", "Cycle Stage Name", "Collection Status", "Responses", "Cycle Mean", "Delta vs Prior", "Trend", "Benchmark", "Remarks"];
  styleHeaderRow(cyHdr, 9);
  const cyHdrRow = cyIdx;
  cyIdx += 1;

  const cyStart = cyIdx;
  if (cyclesList.length === 0) {
    const emptyRow = wsCycles.getRow(cyIdx);
    emptyRow.values = ["—", "No multi-cycle summary available", "Pending", 0, 0, 0, "—", "—", "—"];
    styleDataRow(emptyRow, 0, 9, { centerCols: [1, 3, 7, 8], intCols: [4], scoreCols: [5], deltaCols: [6] });
    cyIdx += 1;
  } else {
    cyclesList.forEach((c, idx) => {
      const avg = toNum(c.avg_rating, 0);
      const prevRow = idx > 0 ? cyIdx - 1 : null;
      const row = wsCycles.getRow(cyIdx);
      row.values = [
        `C${c.cycle}`,
        safeText(c.name, `Cycle ${c.cycle}`),
        c.has_data ? "Evaluated" : "No Data Yet",
        toNum(c.total_feedback, 0),
        c.has_data && avg > 0 ? avg : null,
        c.has_data && avg > 0 && prevRow
          ? { formula: `IF(AND(ISNUMBER(E${cyIdx}), ISNUMBER(E${prevRow})), E${cyIdx}-E${prevRow}, 0)` }
          : 0,
        c.has_data && avg > 0 ? (idx === 0 ? "Baseline" : "Tracked") : "—",
        avg >= 3.5 ? "Meets Benchmark" : avg > 0 ? "Below 3.50" : "—",
        c.has_data ? "Verified Responses" : "Awaiting Session"
      ];
      styleDataRow(row, idx, 9, {
        centerCols: [1, 3, 7, 8],
        intCols: [4],
        scoreCols: [5],
        deltaCols: [6],
        boldCols: [2]
      });
      cyIdx += 1;
    });
  }
  const cyEnd = Math.max(cyStart, cyIdx - 1);

  if (cyclesList.length > 0) {
    const sumRow = wsCycles.getRow(cyIdx);
    sumRow.values = [
      "—",
      "ALL CYCLES CONSOLIDATED",
      `${cyclesList.filter((c) => c.has_data).length} Active`,
      { formula: `SUM(D${cyStart}:D${cyEnd})` },
      { formula: `IFERROR(AVERAGE(E${cyStart}:E${cyEnd}), 0)` },
      toNum(cycleTrends?.summary?.net_improvement ?? cycleTrends?.summary?.net_delta, 0),
      "—",
      getScoreAppearance(overallAvg).label,
      "—"
    ];
    styleSummaryRow(sumRow, 9, { centerCols: [1, 3, 7, 8], intCols: [4], scoreCols: [5, 6] });
    cyIdx += 2;
  }

  // Question Matrix across C1..C4
  if (questionMatrix.length > 0) {
    cyIdx = addSectionSubBanner(wsCycles, cyIdx, "QUESTION-BY-QUESTION CYCLE MATRIX (C1 – C4)", 9);
    const qmHdr = wsCycles.getRow(cyIdx);
    qmHdr.values = ["#", "Section", "Evaluation Question", "Cycle 1", "Cycle 2", "Cycle 3", "Cycle 4", "Row Mean", "Net Delta"];
    styleHeaderRow(qmHdr, 9);
    cyIdx += 1;

    const qmStart = cyIdx;
    questionMatrix.forEach((q, idx) => {
      const c1 = q.c1_avg ?? q.c1 ?? q.cycles?.[1] ?? null;
      const c2 = q.c2_avg ?? q.c2 ?? q.cycles?.[2] ?? null;
      const c3 = q.c3_avg ?? q.c3 ?? q.cycles?.[3] ?? null;
      const c4 = q.c4_avg ?? q.c4 ?? q.cycles?.[4] ?? null;
      const isPos = (v) => v !== null && v !== "-" && Number(v) > 0;
      const row = wsCycles.getRow(cyIdx);
      row.values = [
        idx + 1,
        safeText(q.section_heading, "Parameter"),
        safeText(q.question_text || q.question),
        isPos(c1) ? toNum(c1) : null,
        isPos(c2) ? toNum(c2) : null,
        isPos(c3) ? toNum(c3) : null,
        isPos(c4) ? toNum(c4) : null,
        { formula: `IFERROR(AVERAGE(D${cyIdx}:G${cyIdx}), 0)` },
        toNum(q.delta, 0)
      ];
      styleDataRow(row, idx, 9, {
        centerCols: [1],
        scoreCols: [4, 5, 6, 7, 8],
        deltaCols: [9],
        boldCols: [2]
      });
      cyIdx += 1;
    });
    const qmEnd = Math.max(qmStart, cyIdx - 1);
    const qmTot = wsCycles.getRow(cyIdx);
    qmTot.values = [
      "—",
      "—",
      "QUESTION MATRIX AVERAGE",
      { formula: `IFERROR(AVERAGE(D${qmStart}:D${qmEnd}), 0)` },
      { formula: `IFERROR(AVERAGE(E${qmStart}:E${qmEnd}), 0)` },
      { formula: `IFERROR(AVERAGE(F${qmStart}:F${qmEnd}), 0)` },
      { formula: `IFERROR(AVERAGE(G${qmStart}:G${qmEnd}), 0)` },
      { formula: `IFERROR(AVERAGE(H${qmStart}:H${qmEnd}), 0)` },
      { formula: `IFERROR(AVERAGE(I${qmStart}:I${qmEnd}), 0)` }
    ];
    styleSummaryRow(qmTot, 9, { centerCols: [1], scoreCols: [4, 5, 6, 7, 8, 9] });
  }

  finalizeSheet(wsCycles, {
    colCount: 9,
    freezeRow: cyHdrRow,
    colOverrides: { 1: 8, 2: 24, 3: 38, 4: 11, 5: 11, 6: 12, 7: 12, 8: 14, 9: 15 }
  });

  // ---- Sheet 3: Courses & Cohorts ----
  const wsCourses = wb.addWorksheet(safeSheetName(wb, "Courses & Cohorts"));
  let fcIdx = addSheetBanner(wsCourses, logoId, {
    title: "FACULTY ALLOCATED COURSES & COHORT RATINGS",
    subtitle: `${facName} | Complete Teaching Assignment Audit`,
    colCount: 8
  });

  const fcHdr = wsCourses.getRow(fcIdx);
  fcHdr.values = ["#", "Course Code", "Course Title", "Semester", "Section", "Responses", "Mean Rating", "Status"];
  styleHeaderRow(fcHdr, 8);
  const fcHdrRow = fcIdx;
  fcIdx += 1;

  const fcStart = fcIdx;
  if (mergedCourses.length === 0) {
    const emptyRow = wsCourses.getRow(fcIdx);
    emptyRow.values = ["—", "—", "No courses allocated", "—", "—", 0, 0, "No Data"];
    styleDataRow(emptyRow, 0, 8, { centerCols: [1, 2, 4, 5, 8], intCols: [6], scoreCols: [7] });
    fcIdx += 1;
  } else {
    mergedCourses.forEach((c, idx) => {
      const row = wsCourses.getRow(fcIdx);
      row.values = [
        idx + 1,
        safeText(c.course_code),
        safeText(c.course_name),
        safeText(c.sem),
        safeText(c.section),
        c.ratings_count,
        c.avg_rating > 0 ? c.avg_rating : null,
        c.avg_rating > 0 ? getScoreAppearance(c.avg_rating).label : "Pending Evaluation"
      ];
      styleDataRow(row, idx, 8, {
        centerCols: [1, 2, 4, 5, 8],
        intCols: [6],
        scoreCols: [7],
        boldCols: [3]
      });
      fcIdx += 1;
    });
  }
  const fcEnd = Math.max(fcStart, fcIdx - 1);

  if (mergedCourses.length > 0) {
    const sumRow = wsCourses.getRow(fcIdx);
    sumRow.values = [
      "—",
      "—",
      "CONSOLIDATED COURSE SUMMARY",
      "—",
      "—",
      { formula: `SUM(F${fcStart}:F${fcEnd})` },
      { formula: `IFERROR(AVERAGE(G${fcStart}:G${fcEnd}), 0)` },
      getScoreAppearance(overallAvg).label
    ];
    styleSummaryRow(sumRow, 8, { centerCols: [1, 2, 4, 5, 8], intCols: [6], scoreCols: [7] });
  }

  finalizeSheet(wsCourses, {
    colCount: 8,
    freezeRow: fcHdrRow,
    autoFilter: mergedCourses.length > 0 ? { from: `A${fcHdrRow}`, to: `H${fcEnd}` } : null,
    colOverrides: { 1: 6, 2: 14, 3: 34, 4: 11, 5: 11, 6: 13, 7: 14, 8: 18 }
  });

  // ---- Sheet 4: Parameter Breakdown ----
  const wsParam = wb.addWorksheet(safeSheetName(wb, "Parameter Breakdown"));
  let prIdx = addSheetBanner(wsParam, logoId, {
    title: "QUESTION-BY-QUESTION EVALUATION PARAMETERS",
    subtitle: `${facName} | Teaching Effectiveness Attainment`,
    colCount: 7
  });

  const prHdr = wsParam.getRow(prIdx);
  prHdr.values = [
    "#",
    "Accreditation Section",
    "Evaluation Parameter / Question",
    "Responses",
    "Mean Rating (5.00)",
    "Attainment (%)",
    "Benchmark Status"
  ];
  styleHeaderRow(prHdr, 7);
  const prHdrRow = prIdx;
  prIdx += 1;

  const prStart = prIdx;
  if (paramRows.length === 0) {
    const emptyRow = wsParam.getRow(prIdx);
    emptyRow.values = ["—", "—", "No question-level feedback metrics recorded", 0, 0, 0, "No Data"];
    styleDataRow(emptyRow, 0, 7, { centerCols: [1, 7], intCols: [4], scoreCols: [5], pctCols: [6] });
    prIdx += 1;
  } else {
    paramRows.forEach((p, idx) => {
      const avg = toNum(p.avg_rating, 0);
      const row = wsParam.getRow(prIdx);
      row.values = [
        idx + 1,
        safeText(p.section_heading, "Feedback Parameter"),
        safeText(p.question || p.question_text),
        toNum(p.count ?? p.responses, 0),
        avg > 0 ? avg : null,
        avg > 0 ? { formula: `IFERROR(E${prIdx}/5, 0)` } : 0,
        getScoreAppearance(avg).label
      ];
      styleDataRow(row, idx, 7, {
        centerCols: [1, 7],
        intCols: [4],
        scoreCols: [5],
        pctCols: [6],
        boldCols: [2]
      });
      prIdx += 1;
    });
  }
  const prEnd = Math.max(prStart, prIdx - 1);

  if (paramRows.length > 0) {
    const sumRow = wsParam.getRow(prIdx);
    sumRow.values = [
      "—",
      "—",
      "PARAMETER GRAND AVERAGE",
      { formula: `SUM(D${prStart}:D${prEnd})` },
      { formula: `IFERROR(AVERAGE(E${prStart}:E${prEnd}), 0)` },
      { formula: `IFERROR(E${prIdx}/5, 0)` },
      getScoreAppearance(overallAvg).label
    ];
    styleSummaryRow(sumRow, 7, { centerCols: [1, 7], intCols: [4], scoreCols: [5], pctCols: [6] });
  }

  finalizeSheet(wsParam, {
    colCount: 7,
    freezeRow: prHdrRow,
    autoFilter: paramRows.length > 0 ? { from: `A${prHdrRow}`, to: `G${prEnd}` } : null,
    colOverrides: { 1: 6, 2: 24, 3: 44, 4: 12, 5: 16, 6: 15, 7: 16 }
  });

  await downloadWorkbook(wb, `MITM_Faculty_Appraisal_${safeFileSlug(facName)}.xlsx`);
};

// ---------------------------------------------------------------------------
// 5. Report 3: Session Consolidated / Cycle Excel (Graphs + 1-5 Section Stack)
// ---------------------------------------------------------------------------

export const exportSessionConsolidatedExcel = async ({
  session = {},
  turnout = {},
  sessionOverallRating = "0.00",
  faculties = [],
  questionBreakdown = [],
  sectionComparativeMatrix = [],
  includeCharts = true,
  academicYear = "2025–2026",
  cycleInfo = null
}) => {
  const { wb, logoId } = await createMitmWorkbook();
  const timestamp = new Date().toLocaleString("en-IN");

  const deptName = session.dept_name || session.dept_id || "Computer Science & Engineering";
  const sessionId = session.session_id || "N/A";
  const cohortLabel = `Semester ${session.sem || "—"} — Section ${session.section || "A"}`;
  const cycleLabel = cycleInfo
    ? cycleInfo.selected_cycle_name ||
      (cycleInfo.cycle_number ? `Cycle ${cycleInfo.cycle_number}: ${cycleInfo.cycle_name || "Evaluation"}` : "Full Session Consolidated")
    : session.cycle_name || "Full Session Consolidated";
  const overallMean = toNum(sessionOverallRating, 0);
  const completedCount = toNum(turnout.completed, 0);
  const totalEnrolled = toNum(turnout.total_enrolled, 0);
  const turnoutPct = totalEnrolled > 0 ? (completedCount / totalEnrolled) * 100 : 0;

  const sortedFaculties = [...faculties].sort(
    (a, b) => toNum(b.avg_rating, 0) - toNum(a.avg_rating, 0)
  );
  const tierDist = aggregateTierDistributionFromFaculties(faculties);
  const sessionSections = aggregateSectionsAcrossItems(faculties);

  // ---- Sheet 1: Executive Dashboard ----
  const wsExec = wb.addWorksheet(safeSheetName(wb, "Executive Dashboard"));
  let rIdx = addSheetBanner(wsExec, logoId, {
    title: "CONSOLIDATED FEEDBACK EVALUATION AUDIT — SESSION REPORT",
    subtitle: `Department of ${deptName} | ${cohortLabel} | Academic Year: ${academicYear}`,
    metaPairs: [
      ["Session ID", `#${sessionId}`],
      ["Target Cohort", cohortLabel],
      ["Evaluation Cycle Scope", cycleLabel],
      ["Overall Session Mean Rating", overallMean > 0 ? overallMean : "N/A"],
      ["Accreditation Standing", getScoreAppearance(overallMean).label],
      ["Student Turnout Rate", `${completedCount} / ${totalEnrolled} (${turnoutPct.toFixed(1)}%)`],
      ["Faculties Evaluated", sortedFaculties.length],
      ["Report Generated On", timestamp]
    ],
    colCount: 11
  });

  // PDF-Parity Block on Session Sheet 1: Session Section Averages + Overall Average + Dual Bar Graphs below
  if (sessionSections.length > 0) {
    rIdx = appendSectionStackWithChartBlock(wb, wsExec, rIdx, {
      bannerTitle: `SESSION SECTION-BY-SECTION CRITERIA AVERAGES & DISTRIBUTION (${cohortLabel.toUpperCase()})`,
      overallMean,
      sections: sessionSections,
      chartTitle: `Session #${sessionId} — Section Rating Distribution (1–5)`,
      chartSubtitle: `${cohortLabel} (${cycleLabel}) | Session Overall Mean: ${overallMean.toFixed(2)} / 5.00`,
      includeCharts,
      colCount: 11
    });
  }

  // Embed Executive Ranking Bar Chart + Tier Distribution Donut right above Faculty Table on Sheet 1
  if (includeCharts && sortedFaculties.length > 0) {
    const barChart = renderRankingBarChartPng({
      title: `Session #${sessionId} — Faculty Comparative Standing`,
      subtitle: `${cohortLabel} (${cycleLabel}) | Threshold: 3.50`,
      items: sortedFaculties.map((f) => ({
        label: `${f.name || "Faculty"} (${f.course_code || f.subject_code || ""})`,
        value: toNum(f.avg_rating, 0)
      })),
      threshold: 3.5,
      width: 680
    });

    const tierChart = tierDist
      ? renderTierBreakdownPng({
          title: "Session Rating Quality Breakdown",
          subtitle: "Aggregated 1–5 star proportions across all responses",
          distribution: tierDist,
          width: 540,
          height: 280
        })
      : null;

    if (barChart || tierChart) {
      rIdx = addSectionSubBanner(wsExec, rIdx, "FACULTY STANDING & RATING QUALITY OVERVIEW", 11);
      const chartRow = rIdx;
      const span1 = barChart
        ? embedChartPng(wb, wsExec, barChart, { col: 0.1, row: chartRow, scale: 0.72, colSpan: 5.5 })
        : 0;
      const span2 = tierChart
        ? embedChartPng(wb, wsExec, tierChart, {
            col: barChart ? 5.75 : 0.1,
            row: chartRow,
            scale: 0.72,
            colSpan: 4.8
          })
        : 0;
      rIdx = chartRow + Math.max(span1, span2) + 1;
    }
  }

  rIdx = addSectionSubBanner(wsExec, rIdx, "SESSION FACULTY STANDING OVERVIEW", 7);
  const execHdr = wsExec.getRow(rIdx);
  execHdr.values = [
    "Rank",
    "Faculty Name",
    "Designation",
    "Subject Evaluated",
    "Total Ratings",
    "Mean Rating",
    "Benchmark Tier"
  ];
  styleHeaderRow(execHdr, 7);
  const execHdrRow = rIdx;
  rIdx += 1;

  const execStart = rIdx;
  if (sortedFaculties.length === 0) {
    const emptyRow = wsExec.getRow(rIdx);
    emptyRow.values = ["—", "No faculty responses recorded in this cycle/session", "—", "—", 0, 0, "No Data"];
    styleDataRow(emptyRow, 0, 7, { centerCols: [1, 7], intCols: [5], scoreCols: [6] });
    rIdx += 1;
  } else {
    sortedFaculties.forEach((f, idx) => {
      const avg = toNum(f.avg_rating, 0);
      const code = f.course_code || f.subject_code || "—";
      const cname = f.course_name || f.subject_name || "";
      const row = wsExec.getRow(rIdx);
      row.values = [
        idx + 1,
        safeText(f.name, "Unknown"),
        safeText(f.designation || f.position, "Faculty"),
        safeText(`${code} ${cname}`.trim()),
        toNum(f.total_feedback, 0),
        avg > 0 ? avg : null,
        getScoreAppearance(avg).label
      ];
      styleDataRow(row, idx, 7, {
        centerCols: [1, 7],
        intCols: [5],
        scoreCols: [6],
        boldCols: [2]
      });
      rIdx += 1;
    });
  }
  const execEnd = Math.max(execStart, rIdx - 1);

  if (sortedFaculties.length > 0) {
    const totRow = wsExec.getRow(rIdx);
    totRow.values = [
      "—",
      "SESSION CONSOLIDATED AVERAGE",
      `${sortedFaculties.length} Evaluations`,
      cohortLabel,
      { formula: `SUM(E${execStart}:E${execEnd})` },
      { formula: `IFERROR(AVERAGE(F${execStart}:F${execEnd}), 0)` },
      getScoreAppearance(overallMean).label
    ];
    styleSummaryRow(totRow, 7, { centerCols: [1, 7], intCols: [5], scoreCols: [6] });
    rIdx += 2;
  }

  finalizeSheet(wsExec, {
    colCount: 11,
    freezeRow: execHdrRow,
    autoFilter: sortedFaculties.length > 0 ? { from: `A${execHdrRow}`, to: `G${execEnd}` } : null,
    colOverrides: { 1: 12, 2: 34, 3: 18, 4: 26, 5: 12, 6: 13, 7: 15, 8: 12, 9: 14, 10: 11, 11: 15 }
  });

  // ---- Sheet 2: Faculty Section Stack (PDF-Parity: Per-Faculty Sections + Overall Row + Graphs Below) ----
  const wsStack = wb.addWorksheet(safeSheetName(wb, "Faculty Section Stack"));
  let stIdx = addSheetBanner(wsStack, logoId, {
    title: "PER-FACULTY SECTION RATING STACK (1★ – 5★ DISTRIBUTION)",
    subtitle: `Session #${sessionId} | ${cohortLabel} | ${cycleLabel}`,
    colCount: 11
  });

  const firstHeaderRow = stIdx;
  if (sortedFaculties.length === 0) {
    const emptyRow = wsStack.getRow(stIdx);
    emptyRow.values = ["No faculty section data found for this session."];
    stIdx += 1;
  } else {
    sortedFaculties.forEach((f, fIdx) => {
      const code = f.course_code || f.subject_code || "—";
      const cname = f.course_name || f.subject_name || "";
      const facMean = toNum(f.avg_rating, 0);
      const secList = Array.isArray(f.sections) ? f.sections : [];
      stIdx = appendSectionStackWithChartBlock(wb, wsStack, stIdx, {
        bannerTitle: `${fIdx + 1}. ${f.name || "Faculty"} — ${code} ${cname} | Responses: ${toNum(f.total_feedback, 0)} | Overall Mean: ${facMean.toFixed(2)} / 5.00`,
        overallMean: facMean,
        sections: secList,
        chartTitle: `${f.name || "Faculty"} (${code}) — 1–5 Distribution`,
        chartSubtitle: `${cname} | Overall Mean: ${facMean.toFixed(2)} / 5.00 (${getScoreAppearance(facMean).label})`,
        includeCharts,
        colCount: 11
      });
    });
  }

  finalizeSheet(wsStack, {
    colCount: 11,
    freezeRow: firstHeaderRow > 1 ? firstHeaderRow - 1 : null,
    colOverrides: { 1: 9, 2: 38, 3: 8, 4: 8, 5: 8, 6: 8, 7: 8, 8: 12, 9: 14, 10: 11, 11: 15 }
  });

  // ---- Sheet 3: Section Comparative Matrix ----
  const matrixCols = Math.max(4, 3 + sortedFaculties.length);
  const wsMatrix = wb.addWorksheet(safeSheetName(wb, "Section Comparative Matrix"));
  let mxIdx = addSheetBanner(wsMatrix, logoId, {
    title: "SECTION-WISE COMPARATIVE MATRIX ACROSS COHORT FACULTIES",
    subtitle: `Session #${sessionId} | ${cohortLabel} | Heat-Mapped Score Comparison`,
    colCount: matrixCols
  });

  const mxHdr = wsMatrix.getRow(mxIdx);
  mxHdr.values = [
    "#",
    "Accreditation Criteria / Section",
    ...sortedFaculties.map((f) => safeText(`${f.name || "Faculty"} (${f.course_code || f.subject_code || ""})`)),
    "Cohort Section Mean"
  ];
  styleHeaderRow(mxHdr, matrixCols);
  const mxHdrRow = mxIdx;
  mxIdx += 1;

  // Build matrix rows from sectionComparativeMatrix or derive from faculties[].sections
  const matrixRows =
    Array.isArray(sectionComparativeMatrix) && sectionComparativeMatrix.length > 0
      ? sectionComparativeMatrix
      : (() => {
          const map = new Map();
          sortedFaculties.forEach((f) => {
            (f.sections || []).forEach((s) => {
              const key = s.heading || s.section_heading || "General Section";
              if (!map.has(key)) map.set(key, { heading: key, scoresByKey: {} });
              const fKey = `${f.faculty_id}_${f.course_code || f.subject_code || ""}`;
              map.get(key).scoresByKey[fKey] = toNum(s.avg_rating, 0);
            });
          });
          return Array.from(map.values());
        })();

  const mxStart = mxIdx;
  const lastFacColLtr = colLetter(2 + sortedFaculties.length);
  if (matrixRows.length === 0) {
    const emptyRow = wsMatrix.getRow(mxIdx);
    emptyRow.values = ["—", "No section matrix rows recorded", ...sortedFaculties.map(() => 0), 0];
    styleDataRow(emptyRow, 0, matrixCols, {
      centerCols: [1],
      scoreCols: Array.from({ length: sortedFaculties.length + 1 }, (_, i) => i + 3)
    });
    mxIdx += 1;
  } else {
    matrixRows.forEach((secRow, idx) => {
      const values = [idx + 1, safeText(secRow.heading || secRow.section_heading, "Section")];
      sortedFaculties.forEach((f) => {
        const fCode = f.course_code || f.subject_code || "";
        const fKey = `${f.faculty_id}_${fCode}`;
        const arrayMatch = Array.isArray(secRow.faculty_scores)
          ? secRow.faculty_scores.find(
              (s) =>
                String(s.faculty_id) === String(f.faculty_id) &&
                (!fCode || !s.course_code || String(s.course_code) === String(fCode))
            )?.avg_rating
          : null;
        const raw =
          arrayMatch ??
          secRow.scores?.[fKey] ??
          secRow.scoresByKey?.[fKey] ??
          secRow.facultyScores?.[f.faculty_id] ??
          f.sections?.find((fs) => (fs.heading || fs.section_heading) === (secRow.heading || secRow.section_heading))?.avg_rating ??
          null;
        values.push(raw !== null && Number(raw) > 0 ? toNum(raw) : null);
      });
      values.push(
        sortedFaculties.length > 0
          ? { formula: `IFERROR(AVERAGE(C${mxIdx}:${lastFacColLtr}${mxIdx}), 0)` }
          : 0
      );

      const row = wsMatrix.getRow(mxIdx);
      row.values = values;
      styleDataRow(row, idx, matrixCols, {
        centerCols: [1],
        scoreCols: Array.from({ length: sortedFaculties.length + 1 }, (_, i) => i + 3),
        boldCols: [2]
      });
      mxIdx += 1;
    });
  }
  const mxEnd = Math.max(mxStart, mxIdx - 1);

  if (matrixRows.length > 0 && sortedFaculties.length > 0) {
    const sumValues = ["—", "FACULTY OVERALL COLUMN AVERAGE"];
    for (let i = 0; i <= sortedFaculties.length; i += 1) {
      const colLtr = colLetter(3 + i);
      sumValues.push({ formula: `IFERROR(AVERAGE(${colLtr}${mxStart}:${colLtr}${mxEnd}), 0)` });
    }
    const totRow = wsMatrix.getRow(mxIdx);
    totRow.values = sumValues;
    styleSummaryRow(totRow, matrixCols, {
      centerCols: [1],
      scoreCols: Array.from({ length: sortedFaculties.length + 1 }, (_, i) => i + 3)
    });
  }

  finalizeSheet(wsMatrix, {
    colCount: matrixCols,
    freezeRow: mxHdrRow,
    colOverrides: { 1: 6, 2: 36, [matrixCols]: 18 }
  });

  // ---- Sheet 4: Faculty Scorecards ----
  const wsCards = wb.addWorksheet(safeSheetName(wb, "Faculty Scorecards"));
  let scIdx = addSheetBanner(wsCards, logoId, {
    title: "FACULTY EVALUATION SCORECARDS & BENCHMARK STANDING",
    subtitle: `Session #${sessionId} | ${cohortLabel}`,
    colCount: 9
  });

  const scHdr = wsCards.getRow(scIdx);
  scHdr.values = [
    "#",
    "Faculty ID",
    "Faculty Name",
    "Designation",
    "Subject Code",
    "Subject Title",
    "Total Ratings",
    "Mean Score",
    "Status"
  ];
  styleHeaderRow(scHdr, 9);
  const scHdrRow = scIdx;
  scIdx += 1;

  const scStart = scIdx;
  if (sortedFaculties.length === 0) {
    const emptyRow = wsCards.getRow(scIdx);
    emptyRow.values = ["—", "—", "No faculty scorecards", "—", "—", "—", 0, 0, "No Data"];
    styleDataRow(emptyRow, 0, 9, { centerCols: [1, 2, 5, 9], intCols: [7], scoreCols: [8] });
    scIdx += 1;
  } else {
    sortedFaculties.forEach((f, idx) => {
      const avg = toNum(f.avg_rating, 0);
      const row = wsCards.getRow(scIdx);
      row.values = [
        idx + 1,
        safeText(f.faculty_id),
        safeText(f.name),
        safeText(f.designation || f.position, "Faculty"),
        safeText(f.course_code || f.subject_code),
        safeText(f.course_name || f.subject_name),
        toNum(f.total_feedback, 0),
        avg > 0 ? avg : null,
        getScoreAppearance(avg).label
      ];
      styleDataRow(row, idx, 9, {
        centerCols: [1, 2, 5, 9],
        intCols: [7],
        scoreCols: [8],
        boldCols: [3]
      });
      scIdx += 1;
    });
  }
  const scEnd = Math.max(scStart, scIdx - 1);

  if (sortedFaculties.length > 0) {
    const totRow = wsCards.getRow(scIdx);
    totRow.values = [
      "—",
      "—",
      "CONSOLIDATED SCORECARD TOTAL / AVERAGE",
      "—",
      "—",
      `${sortedFaculties.length} Subjects`,
      { formula: `SUM(G${scStart}:G${scEnd})` },
      { formula: `IFERROR(AVERAGE(H${scStart}:H${scEnd}), 0)` },
      getScoreAppearance(overallMean).label
    ];
    styleSummaryRow(totRow, 9, { centerCols: [1, 2, 5, 9], intCols: [7], scoreCols: [8] });
  }

  finalizeSheet(wsCards, {
    colCount: 9,
    freezeRow: scHdrRow,
    autoFilter: sortedFaculties.length > 0 ? { from: `A${scHdrRow}`, to: `I${scEnd}` } : null,
    colOverrides: { 1: 6, 2: 14, 3: 26, 4: 18, 5: 14, 6: 30, 7: 13, 8: 13, 9: 16 }
  });

  // ---- Sheet 5: Granular Questions ----
  const wsQ = wb.addWorksheet(safeSheetName(wb, "Granular Questions"));
  let qIdx = addSheetBanner(wsQ, logoId, {
    title: "GRANULAR QUESTION-BY-QUESTION FEEDBACK BREAKDOWN",
    subtitle: `Session #${sessionId} | ${cohortLabel}`,
    colCount: 8
  });

  const qHdr = wsQ.getRow(qIdx);
  qHdr.values = [
    "Q#",
    "Section / Criteria",
    "Feedback Question Text",
    "Subject Code",
    "Faculty Name",
    "Responses",
    "Mean Rating",
    "Status"
  ];
  styleHeaderRow(qHdr, 8);
  const qHdrRow = qIdx;
  qIdx += 1;

  const qStart = qIdx;
  if (questionBreakdown.length === 0) {
    const emptyRow = wsQ.getRow(qIdx);
    emptyRow.values = ["—", "—", "No question breakdown metrics recorded", "—", "—", 0, 0, "No Data"];
    styleDataRow(emptyRow, 0, 8, { centerCols: [1, 4, 8], intCols: [6], scoreCols: [7] });
    qIdx += 1;
  } else {
    questionBreakdown.forEach((q, idx) => {
      const avg = toNum(q.avg_rating, 0);
      const row = wsQ.getRow(qIdx);
      row.values = [
        idx + 1,
        safeText(q.section_heading, "General"),
        safeText(q.question_text || q.question),
        safeText(q.course_code || q.subject_code),
        safeText(q.faculty_name),
        toNum(q.total_responses ?? q.count, 0),
        avg > 0 ? avg : null,
        getScoreAppearance(avg).label
      ];
      styleDataRow(row, idx, 8, {
        centerCols: [1, 4, 8],
        intCols: [6],
        scoreCols: [7],
        boldCols: [2]
      });
      qIdx += 1;
    });
  }
  const qEnd = Math.max(qStart, qIdx - 1);

  if (questionBreakdown.length > 0) {
    const totRow = wsQ.getRow(qIdx);
    totRow.values = [
      "—",
      "—",
      "SESSION QUESTION GRAND AVERAGE",
      "—",
      "—",
      { formula: `SUM(F${qStart}:F${qEnd})` },
      { formula: `IFERROR(AVERAGE(G${qStart}:G${qEnd}), 0)` },
      getScoreAppearance(overallMean).label
    ];
    styleSummaryRow(totRow, 8, { centerCols: [1, 4, 8], intCols: [6], scoreCols: [7] });
  }

  finalizeSheet(wsQ, {
    colCount: 8,
    freezeRow: qHdrRow,
    autoFilter: questionBreakdown.length > 0 ? { from: `A${qHdrRow}`, to: `H${qEnd}` } : null,
    colOverrides: { 1: 6, 2: 24, 3: 42, 4: 14, 5: 24, 6: 12, 7: 13, 8: 16 }
  });

  // ---- Sheet 6: Turnout & Cycle History ----
  const wsTurnout = wb.addWorksheet(safeSheetName(wb, "Turnout & Cycle History"));
  let trIdx = addSheetBanner(wsTurnout, logoId, {
    title: "SESSION PARTICIPATION TURNOUT & CYCLE METADATA",
    subtitle: `Session #${sessionId} | ${cohortLabel}`,
    colCount: 5
  });

  const trHdr = wsTurnout.getRow(trIdx);
  trHdr.values = ["Metric Category", "Participation Indicator", "Count / Value", "Share (%)", "Audit Notes"];
  styleHeaderRow(trHdr, 5);
  const trHdrRow = trIdx;
  trIdx += 1;

  const pendingVal = toNum(turnout.pending, 0);
  const missingVal = Math.max(0, totalEnrolled - completedCount - pendingVal);
  const turnoutRows = [
    ["Cohort Strength", "Total Enrolled Students", totalEnrolled, 1, "Roster base for this session"],
    ["Completion", "Submitted & Verified Responses", completedCount, totalEnrolled > 0 ? { formula: `IFERROR(C${trIdx + 1}/C${trIdx}, 0)` } : 0, "Included in ratings analytics"],
    ["In Progress", "Pending / Logged-in Incomplete", pendingVal, totalEnrolled > 0 ? { formula: `IFERROR(C${trIdx + 2}/C${trIdx}, 0)` } : 0, "Requires student follow-up"],
    ["Absent / Unstarted", "Missing (Not Logged In)", missingVal, totalEnrolled > 0 ? { formula: `IFERROR(C${trIdx + 3}/C${trIdx}, 0)` } : 0, "No portal login recorded"]
  ];

  turnoutRows.forEach((tr, idx) => {
    const row = wsTurnout.getRow(trIdx);
    row.values = tr;
    styleDataRow(row, idx, 5, { centerCols: [1], intCols: [3], pctCols: [4], boldCols: [2] });
    trIdx += 1;
  });

  finalizeSheet(wsTurnout, {
    colCount: 5,
    freezeRow: trHdrRow,
    colOverrides: { 1: 18, 2: 32, 3: 16, 4: 14, 5: 32 }
  });

  await downloadWorkbook(
    wb,
    `MITM_Session_${safeFileSlug(sessionId)}_Consolidated_Report.xlsx`
  );
};

// ---------------------------------------------------------------------------
// 6. Report 4: Student Participation Roster Export (Preserved Intact)
// ---------------------------------------------------------------------------

const createSafeSheet = (aoaData) => {
  const sanitized = aoaData.map((row) => row.map(sanitizeExcelCell));
  return XLSX.utils.aoa_to_sheet(sanitized);
};

const autoFitColumns = (ws, aoaData) => {
  if (!aoaData || aoaData.length === 0) return;
  const colWidths = [];
  aoaData.forEach((row) => {
    row.forEach((cell, i) => {
      const len = cell !== null && cell !== undefined ? String(cell).length : 0;
      colWidths[i] = Math.min(50, Math.max(colWidths[i] || 10, len + 4));
    });
  });
  ws["!cols"] = colWidths.map((w) => ({ wch: w }));
};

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
