const { maskSensitivePii, sanitizePromptText } = require('./sanitizer');

const K_ANONYMITY_MIN_SUBMISSIONS = 3;

const QUICK_FEEDBACK_OPTIONS = [
  "Teaching pace too fast",
  "Explanations need more clarity",
  "Need more practical examples",
  "Syllabus coverage rushed",
  "More interactive discussions needed",
  "Additional study materials required"
];

const CHIP_CANONICAL_MAP = new Map(
  QUICK_FEEDBACK_OPTIONS.map((opt) => [opt.trim().toLowerCase(), opt])
);

const MONTH_NAMES = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/**
 * Masks accidental PII (USN, phone, email) and normalizes whitespace for safe display.
 * @param {string} text Raw student remark
 * @returns {string} Masked display-safe string
 */
function sanitizeRemarkForDisplay(text) {
  if (typeof text !== 'string') return '';
  return maskSensitivePii(text)
    .replace(/\r\n/g, '\n')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}

/**
 * Formats a timestamp into coarse Month YYYY granularity to prevent submission timing correlation.
 * @param {Date|string|null} dateValue Timestamp value
 * @returns {string} Coarse period label like "Dec 2026"
 */
function formatCoarsePeriod(dateValue) {
  if (!dateValue) return 'Current Term';
  const d = new Date(dateValue);
  if (Number.isNaN(d.getTime())) return 'Current Term';
  return `${MONTH_NAMES[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}

/**
 * Resolves human-readable cycle label matching frontend cycleLabels.js semantics.
 * @param {number} cycleNumber Cycle index (1-based)
 * @param {number} totalCycles Total cycles configured on the session
 * @returns {string} Readable cycle label
 */
function getCycleLabel(cycleNumber, totalCycles = 4) {
  const cycle = parseInt(cycleNumber, 10) || 1;
  const total = parseInt(totalCycles, 10) || 4;
  if (total === 2) {
    return cycle === 2 ? 'Semester-End Exit' : 'Mid-Term Diagnostic';
  }
  if (total === 3) {
    if (cycle === 1) return 'Post IA-1';
    if (cycle === 2) return 'Post IA-2';
    return 'Semester-End Exit';
  }
  if (cycle === 1) return 'Post IA-1';
  if (cycle === 2) return 'Post IA-2';
  if (cycle === 3) return 'Post IA-3';
  return 'Semester-End Exit';
}

/**
 * Classifies a section remark as either a standardized quick chip or custom written observation.
 * @param {string} text Section remark text
 * @returns {{ isChip: boolean, canonicalChip: string|null }}
 */
function classifySectionRemark(text) {
  const normalized = String(text || '').trim().toLowerCase();
  if (CHIP_CANONICAL_MAP.has(normalized)) {
    return { isChip: true, canonicalChip: CHIP_CANONICAL_MAP.get(normalized) };
  }
  return { isChip: false, canonicalChip: null };
}

/**
 * Checks whether a raw custom student remark passes cohort k-anonymity minimum submission threshold.
 * @param {string} sessionId Session identifier
 * @param {number} cycleNumber Cycle number
 * @param {Map<string, number>} submissionCountsMap Keyed by "SESSION::CYCLE"
 * @param {number} minThreshold Minimum submissions needed to reveal raw text
 * @returns {boolean}
 */
function passesKAnonymity(sessionId, cycleNumber, submissionCountsMap, minThreshold = K_ANONYMITY_MIN_SUBMISSIONS) {
  if (!submissionCountsMap || !(submissionCountsMap instanceof Map)) return true;
  const key = `${sessionId}::${parseInt(cycleNumber, 10) || 1}`;
  const count = submissionCountsMap.get(key) || 0;
  return count >= minThreshold;
}

/**
 * Builds coarse metadata + PII-safe remarks array for global_session_remarks or global_faculty_remarks.
 * @param {Array<Object>} rows Raw remark rows joined with session/course/faculty metadata
 * @param {Object} [options]
 * @param {Map<string, number>} [options.submissionCountsMap] Cohort submission counts per session+cycle
 * @param {number} [options.minThreshold] Minimum submission threshold for custom comments
 * @returns {{ items: Array<Object>, suppressedCount: number }}
 */
function formatQualitativeRemarks(rows = [], options = {}) {
  const { submissionCountsMap, minThreshold = K_ANONYMITY_MIN_SUBMISSIONS } = options;
  const items = [];
  let suppressedCount = 0;

  for (const row of rows) {
    const cleaned = sanitizeRemarkForDisplay(row.remark_text);
    if (!cleaned) continue;

    const cycleNumber = parseInt(row.cycle_number, 10) || 1;
    const totalCycles = parseInt(row.total_cycles, 10) || 4;

    if (!passesKAnonymity(row.session_id, cycleNumber, submissionCountsMap, minThreshold)) {
      suppressedCount += 1;
      continue;
    }

    items.push({
      id: row.id ?? row.remark_id,
      remark_id: row.remark_id ?? row.id,
      session_id: row.session_id,
      sem: row.sem ?? null,
      section: row.section ?? null,
      faculty_id: row.faculty_id ?? null,
      faculty_name: row.faculty_name ?? null,
      faculty_position: row.faculty_position ?? null,
      course_id: row.course_id ?? null,
      course_name: row.course_name ?? null,
      cycle_number: cycleNumber,
      cycle_label: getCycleLabel(cycleNumber, totalCycles),
      period: formatCoarsePeriod(row.created_at),
      remark_text: cleaned
    });
  }

  return { items, suppressedCount };
}

/**
 * Aggregates section-specific remarks into faculty+section chip frequencies, custom comments,
 * department-wide Friction Heatmap rows, and Cycle-over-Cycle shift metrics.
 * @param {Array<Object>} rows Raw global_section_remarks rows joined with metadata
 * @param {Object} [options]
 * @param {Map<string, number>} [options.submissionCountsMap]
 * @param {number} [options.minThreshold]
 * @returns {Object} Structured section analytics and matrix
 */
function aggregateSectionRemarks(rows = [], options = {}) {
  const { submissionCountsMap, minThreshold = K_ANONYMITY_MIN_SUBMISSIONS } = options;

  const sectionGroupMap = new Map();
  const facultyMatrixMap = new Map();
  const allSectionHeadings = new Set();
  const departmentChipTotals = new Map();
  let suppressedCustomCount = 0;

  for (const row of rows) {
    const cleaned = sanitizeRemarkForDisplay(row.remark_text);
    if (!cleaned) continue;

    const heading = String(row.section_heading || 'General Evaluation').trim();
    const cycleNumber = parseInt(row.cycle_number, 10) || 1;
    const totalCycles = parseInt(row.total_cycles, 10) || 4;
    const facultyId = row.faculty_id;
    const courseId = row.course_id || '';
    const { isChip, canonicalChip } = classifySectionRemark(cleaned);

    allSectionHeadings.add(heading);

    // 1. Update section card group keyed by faculty + course + heading
    const groupKey = `${facultyId}::${courseId}::${heading}`;
    if (!sectionGroupMap.has(groupKey)) {
      sectionGroupMap.set(groupKey, {
        faculty_id: facultyId,
        faculty_name: row.faculty_name || facultyId,
        faculty_position: row.faculty_position || null,
        course_id: courseId,
        course_name: row.course_name || courseId,
        section_heading: heading,
        session_ids: new Set(),
        cycles_seen: new Set(),
        chip_map: new Map(),
        custom_comments: [],
        suppressed_custom_count: 0,
        total_signals: 0
      });
    }
    const group = sectionGroupMap.get(groupKey);
    group.session_ids.add(row.session_id);
    group.cycles_seen.add(cycleNumber);
    group.total_signals += 1;

    if (isChip) {
      group.chip_map.set(canonicalChip, (group.chip_map.get(canonicalChip) || 0) + 1);
      departmentChipTotals.set(canonicalChip, (departmentChipTotals.get(canonicalChip) || 0) + 1);
    } else if (passesKAnonymity(row.session_id, cycleNumber, submissionCountsMap, minThreshold)) {
      group.custom_comments.push({
        id: row.id,
        session_id: row.session_id,
        sem: row.sem ?? null,
        section: row.section ?? null,
        cycle_number: cycleNumber,
        cycle_label: getCycleLabel(cycleNumber, totalCycles),
        period: formatCoarsePeriod(row.created_at),
        remark_text: cleaned
      });
    } else {
      group.suppressed_custom_count += 1;
      suppressedCustomCount += 1;
    }

    // 2. Update faculty-level Friction Heatmap row
    if (!facultyMatrixMap.has(facultyId)) {
      facultyMatrixMap.set(facultyId, {
        faculty_id: facultyId,
        faculty_name: row.faculty_name || facultyId,
        faculty_position: row.faculty_position || null,
        courses: new Set(),
        total_signals: 0,
        section_cells: new Map(), // heading -> { count, chips: Map }
        chip_totals: new Map(),
        cycle_totals: new Map()   // cycleNumber -> count
      });
    }
    const facEntry = facultyMatrixMap.get(facultyId);
    if (courseId) facEntry.courses.add(courseId);
    facEntry.total_signals += 1;
    facEntry.cycle_totals.set(cycleNumber, (facEntry.cycle_totals.get(cycleNumber) || 0) + 1);

    if (!facEntry.section_cells.has(heading)) {
      facEntry.section_cells.set(heading, { count: 0, chips: new Map() });
    }
    const cell = facEntry.section_cells.get(heading);
    cell.count += 1;

    if (isChip) {
      cell.chips.set(canonicalChip, (cell.chips.get(canonicalChip) || 0) + 1);
      facEntry.chip_totals.set(canonicalChip, (facEntry.chip_totals.get(canonicalChip) || 0) + 1);
    }
  }

  // Finalize section groups sorted by total_signals descending
  const sectionGroups = Array.from(sectionGroupMap.values())
    .map((g) => ({
      faculty_id: g.faculty_id,
      faculty_name: g.faculty_name,
      faculty_position: g.faculty_position,
      course_id: g.course_id,
      course_name: g.course_name,
      section_heading: g.section_heading,
      sessions: Array.from(g.session_ids),
      cycles: Array.from(g.cycles_seen).sort((a, b) => a - b),
      total_signals: g.total_signals,
      chip_counts: Array.from(g.chip_map.entries())
        .map(([label, count]) => ({ label, count }))
        .sort((a, b) => b.count - a.count),
      custom_comments: g.custom_comments,
      suppressed_custom_count: g.suppressed_custom_count
    }))
    .sort((a, b) => b.total_signals - a.total_signals);

  // Finalize Friction Matrix with Cycle-over-Cycle shift calculations
  const frictionMatrix = Array.from(facultyMatrixMap.values())
    .map((f) => {
      const sortedCycles = Array.from(f.cycle_totals.keys()).sort((a, b) => a - b);
      let cycleShift = null;
      if (sortedCycles.length >= 2) {
        const prevCycle = sortedCycles[sortedCycles.length - 2];
        const currCycle = sortedCycles[sortedCycles.length - 1];
        const prevCount = f.cycle_totals.get(prevCycle) || 0;
        const currCount = f.cycle_totals.get(currCycle) || 0;
        const deltaPct = prevCount > 0 ? Math.round(((currCount - prevCount) / prevCount) * 100) : null;
        cycleShift = {
          prev_cycle: prevCycle,
          curr_cycle: currCycle,
          prev_count: prevCount,
          curr_count: currCount,
          delta_pct: deltaPct
        };
      }

      const sectionsObj = {};
      for (const [heading, cell] of f.section_cells.entries()) {
        const topChipEntry = Array.from(cell.chips.entries()).sort((a, b) => b[1] - a[1])[0];
        sectionsObj[heading] = {
          count: cell.count,
          top_chip: topChipEntry ? topChipEntry[0] : null
        };
      }

      return {
        faculty_id: f.faculty_id,
        faculty_name: f.faculty_name,
        faculty_position: f.faculty_position,
        courses: Array.from(f.courses),
        total_signals: f.total_signals,
        sections: sectionsObj,
        top_chips: Array.from(f.chip_totals.entries())
          .map(([label, count]) => ({ label, count }))
          .sort((a, b) => b.count - a.count)
          .slice(0, 4),
        cycle_totals: Object.fromEntries(f.cycle_totals.entries()),
        cycle_shift: cycleShift
      };
    })
    .sort((a, b) => b.total_signals - a.total_signals);

  const topDepartmentChips = Array.from(departmentChipTotals.entries())
    .map(([label, count]) => ({ label, count }))
    .sort((a, b) => b.count - a.count);

  return {
    sectionGroups,
    frictionMatrix,
    sectionHeadings: Array.from(allSectionHeadings).sort(),
    topDepartmentChips,
    suppressedCustomCount
  };
}

/**
 * Formats multi-source student feedback into a safe prompt-sanitized digest capped to maxLines.
 * Used by AI synthesis for both Department Executive and 1-on-1 Faculty Mentoring Briefs.
 */
function buildAiPromptCorpus({
  mode = 'department',
  sessionRemarks = [],
  facultyRemarks = [],
  sectionRemarks = [],
  submissionCountsMap,
  minThreshold = K_ANONYMITY_MIN_SUBMISSIONS,
  maxLines = 50
}) {
  const lines = [];

  if (mode === 'faculty') {
    const { sectionGroups } = aggregateSectionRemarks(sectionRemarks, { submissionCountsMap, minThreshold });
    for (const grp of sectionGroups) {
      if (lines.length >= maxLines) break;
      const chipSummary = grp.chip_counts.map((c) => `${c.label} (x${c.count})`).join(', ');
      if (chipSummary) {
        lines.push(`[Section Friction - ${sanitizePromptText(grp.section_heading)} | ${grp.course_id}]: ${sanitizePromptText(chipSummary)}`);
      }
      for (const c of grp.custom_comments) {
        if (lines.length >= maxLines) break;
        lines.push(`[Section Note - ${sanitizePromptText(grp.section_heading)} | Cycle ${c.cycle_number}]: ${sanitizePromptText(maskSensitivePii(String(c.remark_text || '').substring(0, 400)))}`);
      }
    }
    for (const r of facultyRemarks) {
      if (lines.length >= maxLines) break;
      const text = sanitizePromptText(maskSensitivePii(String(r.remark_text || '').substring(0, 450)));
      if (text) {
        lines.push(`[Overall Faculty Comment | ${r.course_id || 'Course'} | Cycle ${r.cycle_number || 1}]: ${text}`);
      }
    }
  } else {
    const { topDepartmentChips, sectionGroups } = aggregateSectionRemarks(sectionRemarks, { submissionCountsMap, minThreshold });
    if (topDepartmentChips.length > 0) {
      lines.push(
        `[Top Department Section Friction Patterns]: ${topDepartmentChips
          .slice(0, 8)
          .map((c) => `${sanitizePromptText(c.label)} (x${c.count})`)
          .join('; ')}`
      );
    }
    for (const r of sessionRemarks) {
      if (lines.length >= maxLines) break;
      const text = sanitizePromptText(maskSensitivePii(String(r.remark_text || '').substring(0, 450)));
      if (text) lines.push(`[Institutional Remark | Cycle ${r.cycle_number || 1}]: ${text}`);
    }
    for (const r of facultyRemarks) {
      if (lines.length >= maxLines) break;
      const text = sanitizePromptText(maskSensitivePii(String(r.remark_text || '').substring(0, 400)));
      if (text) {
        const facTag = sanitizePromptText(r.faculty_name || r.faculty_id || 'Faculty');
        lines.push(`[Faculty Feedback - ${facTag} (${r.course_id || ''})]: ${text}`);
      }
    }
    for (const grp of sectionGroups) {
      for (const c of grp.custom_comments) {
        if (lines.length >= maxLines) break;
        lines.push(`[Section Observation - ${sanitizePromptText(grp.faculty_name)} | ${sanitizePromptText(grp.section_heading)}]: ${sanitizePromptText(maskSensitivePii(String(c.remark_text || '').substring(0, 350)))}`);
      }
    }
  }

  return lines.slice(0, maxLines);
}

module.exports = {
  K_ANONYMITY_MIN_SUBMISSIONS,
  QUICK_FEEDBACK_OPTIONS,
  sanitizeRemarkForDisplay,
  formatCoarsePeriod,
  getCycleLabel,
  classifySectionRemark,
  formatQualitativeRemarks,
  aggregateSectionRemarks,
  buildAiPromptCorpus
};
