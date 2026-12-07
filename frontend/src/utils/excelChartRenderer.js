/**
 * Offscreen 2x High-DPI HTML5 Canvas Chart Renderer for ExcelJS Workbooks.
 * Renders crisp anti-aliased PNG charts (bar rankings, horizontal 1–5 histograms,
 * cycle trajectories, and rating tier donuts) for native Excel embedding.
 */

const DPR = 2;
const FONT_FAMILY = "'Segoe UI', Inter, Roboto, Arial, sans-serif";

const SCALE_1_TO_5 = [
  { rating: 1, label: "1", color: "#3366CC" },
  { rating: 2, label: "2", color: "#DC3912" },
  { rating: 3, label: "3", color: "#FF9900" },
  { rating: 4, label: "4", color: "#109618" },
  { rating: 5, label: "5", color: "#990099" }
];

function createCanvas(width, height) {
  if (typeof document === "undefined") return null;
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(width * DPR);
  canvas.height = Math.round(height * DPR);
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  ctx.scale(DPR, DPR);
  return { canvas, ctx, width, height };
}

function drawCardFrame(ctx, width, height, title, subtitle) {
  ctx.fillStyle = "#FFFFFF";
  ctx.fillRect(0, 0, width, height);

  ctx.strokeStyle = "#CBD5E1";
  ctx.lineWidth = 1.5;
  ctx.strokeRect(0.75, 0.75, width - 1.5, height - 1.5);

  // Navy + Gold header bar
  ctx.fillStyle = "#0F172A";
  ctx.fillRect(0, 0, width, 44);
  ctx.fillStyle = "#D97706";
  ctx.fillRect(0, 42, width, 2.5);

  ctx.fillStyle = "#FFFFFF";
  ctx.font = `700 13.5px ${FONT_FAMILY}`;
  ctx.fillText(title || "Analytics Chart", 16, 22);

  if (subtitle) {
    ctx.fillStyle = "#CBD5E1";
    ctx.font = `500 11px ${FONT_FAMILY}`;
    ctx.fillText(subtitle, 16, 36);
  }
}

function getRatingColor(val) {
  if (val >= 4.5) return "#16A34A";
  if (val >= 4.0) return "#2563EB";
  if (val >= 3.5) return "#D97706";
  if (val >= 3.0) return "#64748B";
  return "#DC2626";
}

function truncateText(ctx, str, maxW) {
  const s = String(str || "");
  if (ctx.measureText(s).width <= maxW) return s;
  let out = s;
  while (out.length > 3 && ctx.measureText(out + "...").width > maxW) {
    out = out.slice(0, -1);
  }
  return out + "...";
}

function computeNiceAxisMax(rawMax) {
  if (rawMax <= 4) return 4;
  const rawStep = Math.ceil(rawMax / 4);
  const mag = Math.pow(10, Math.floor(Math.log10(rawStep)));
  const norm = rawStep / mag;
  let nice = 1;
  if (norm > 5) nice = 10;
  else if (norm > 2) nice = 5;
  else if (norm > 1) nice = 2;
  return nice * mag * 4;
}

/**
 * 1. Horizontal Comparison Bar Chart (0–5.00 scale with 3.50 Benchmark Marker)
 */
export function renderRankingBarChartPng({
  title = "Performance Comparison (0.00 – 5.00)",
  subtitle = "Threshold marker at 3.50",
  items = [],
  threshold = 3.5,
  width = 720
}) {
  const valid = items.filter((i) => i && i.value != null && !isNaN(Number(i.value)));
  if (valid.length === 0) return null;

  const rowH = 30;
  const topPad = 60;
  const bottomPad = 32;
  const height = Math.max(190, topPad + valid.length * rowH + bottomPad);
  const surface = createCanvas(width, height);
  if (!surface) return null;

  const { canvas, ctx } = surface;
  drawCardFrame(ctx, width, height, title, subtitle);

  const labelW = 215;
  const rightMargin = 62;
  const plotX = labelW;
  const plotW = width - labelW - rightMargin;
  const plotTop = topPad;
  const plotBottom = height - bottomPad;

  // Vertical gridlines 0..5
  for (let i = 0; i <= 5; i++) {
    const gx = plotX + (i / 5) * plotW;
    ctx.strokeStyle = "#E2E8F0";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(gx, plotTop);
    ctx.lineTo(gx, plotBottom);
    ctx.stroke();

    ctx.fillStyle = "#64748B";
    ctx.font = `600 10.5px ${FONT_FAMILY}`;
    ctx.textAlign = "center";
    ctx.fillText(i.toFixed(1), gx, plotBottom + 16);
  }

  // Dashed benchmark line
  const threshX = plotX + (threshold / 5) * plotW;
  ctx.save();
  ctx.strokeStyle = "#D97706";
  ctx.lineWidth = 1.5;
  ctx.setLineDash([4, 4]);
  ctx.beginPath();
  ctx.moveTo(threshX, plotTop - 4);
  ctx.lineTo(threshX, plotBottom + 2);
  ctx.stroke();
  ctx.restore();

  ctx.textAlign = "left";
  valid.forEach((item, idx) => {
    const val = Math.max(0, Math.min(5, parseFloat(item.value)));
    const y = plotTop + idx * rowH;

    // Label
    ctx.fillStyle = "#0F172A";
    ctx.font = `600 11.5px ${FONT_FAMILY}`;
    ctx.fillText(truncateText(ctx, item.label, labelW - 22), 14, y + 18);

    // Track
    ctx.fillStyle = "#F1F5F9";
    ctx.fillRect(plotX, y + 6, plotW, 15);

    // Colored bar
    const barW = (val / 5) * plotW;
    ctx.fillStyle = getRatingColor(val);
    ctx.fillRect(plotX, y + 6, Math.max(barW, 3), 15);

    // Score value
    ctx.fillStyle = "#0F172A";
    ctx.font = `700 11.5px ${FONT_FAMILY}`;
    ctx.fillText(val.toFixed(2), plotX + plotW + 8, y + 18);
  });

  return {
    base64: canvas.toDataURL("image/png"),
    width,
    height
  };
}

/**
 * 2. Horizontal 1–5 Grouped Rating Distribution Graph per Section
 */
export function renderHorizontal1to5SectionPng({
  title = "Section Rating Distribution (Scale 1–5)",
  subtitle = "Response count breakdown across accreditation sections",
  sections = [],
  overallMean = null,
  width = 720
}) {
  const withData = sections.filter((s) => (s.rating_distribution?.total || 0) > 0);
  if (withData.length === 0) return null;

  let rawMax = 0;
  let sumTotalCount = 0;
  let sumWeightedScore = 0;
  const starTotals = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };

  withData.forEach((sec) => {
    const d = sec.rating_distribution || {};
    SCALE_1_TO_5.forEach((s) => {
      const c = Number(d[s.rating] || 0);
      rawMax = Math.max(rawMax, c);
      starTotals[s.rating] += c;
      sumTotalCount += c;
      sumWeightedScore += c * s.rating;
    });
  });

  const computedOverall =
    overallMean != null && !isNaN(Number(overallMean)) && Number(overallMean) > 0
      ? Number(overallMean)
      : sumTotalCount > 0
        ? sumWeightedScore / sumTotalCount
        : 0;

  const axisMax = computeNiceAxisMax(rawMax);
  const clusterH = 60;
  const topPad = 70;
  const bottomAxisPad = 24;
  const overallStripH = 34;
  const height = Math.max(245, topPad + withData.length * clusterH + bottomAxisPad + overallStripH);
  const surface = createCanvas(width, height);
  if (!surface) return null;

  const { canvas, ctx } = surface;
  drawCardFrame(ctx, width, height, title, subtitle);

  // Legend row in top-right below navy header
  let legX = width - 255;
  ctx.fillStyle = "#475569";
  ctx.font = `700 10.5px ${FONT_FAMILY}`;
  ctx.fillText("Scale:", legX - 40, 58);
  SCALE_1_TO_5.forEach((item) => {
    ctx.fillStyle = item.color;
    ctx.fillRect(legX, 49, 10, 10);
    ctx.fillStyle = "#0F172A";
    ctx.font = `700 10.5px ${FONT_FAMILY}`;
    ctx.fillText(`${item.label}★`, legX + 14, 58);
    legX += 46;
  });

  const labelW = 205;
  const rightPad = 45;
  const plotX = labelW + 22;
  const plotW = width - plotX - rightPad;
  const plotTop = topPad;
  const plotBottom = height - bottomAxisPad - overallStripH;

  // Vertical gridlines
  for (let t = 0; t <= 4; t++) {
    const gx = plotX + (t / 4) * plotW;
    ctx.strokeStyle = "#E2E8F0";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(gx, plotTop);
    ctx.lineTo(gx, plotBottom);
    ctx.stroke();

    ctx.fillStyle = "#64748B";
    ctx.font = `600 10.5px ${FONT_FAMILY}`;
    ctx.textAlign = "center";
    ctx.fillText(String(Math.round((t / 4) * axisMax)), gx, plotBottom + 15);
  }
  ctx.textAlign = "left";

  withData.forEach((sec, idx) => {
    const y = plotTop + idx * clusterH;
    if (idx > 0) {
      ctx.strokeStyle = "#F1F5F9";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(14, y - 3);
      ctx.lineTo(width - 14, y - 3);
      ctx.stroke();
    }

    const d = sec.rating_distribution || {};
    const secTotal = Number(d.total || 0);
    const secWeighted =
      secTotal > 0
        ? (Number(d[1] || 0) * 1 +
            Number(d[2] || 0) * 2 +
            Number(d[3] || 0) * 3 +
            Number(d[4] || 0) * 4 +
            Number(d[5] || 0) * 5) /
          secTotal
        : 0;
    const secAvg =
      sec.avg_rating != null && !isNaN(Number(sec.avg_rating)) && Number(sec.avg_rating) > 0
        ? Number(sec.avg_rating)
        : secWeighted;
    const secPct = ((secAvg / 5) * 100).toFixed(1);

    ctx.fillStyle = "#0F172A";
    ctx.font = `700 11.5px ${FONT_FAMILY}`;
    ctx.fillText(truncateText(ctx, `${idx + 1}. ${sec.heading || sec.section_heading}`, labelW - 14), 14, y + 20);

    // Per-section Mean Score + % badge right beneath section title
    ctx.fillStyle = getRatingColor(secAvg);
    ctx.font = `700 10.5px ${FONT_FAMILY}`;
    ctx.fillText(`Mean: ${secAvg.toFixed(2)} / 5.00 (${secPct}%)`, 14, y + 36);

    if (sec.question_range) {
      ctx.fillStyle = "#64748B";
      ctx.font = `500 9.5px ${FONT_FAMILY}`;
      ctx.fillText(`${sec.question_range} • ${secTotal} resp`, 14, y + 49);
    }

    let barY = y + 3;
    SCALE_1_TO_5.forEach((series) => {
      const cnt = d[series.rating] || 0;
      const bw = axisMax > 0 ? (cnt / axisMax) * plotW : 0;

      ctx.fillStyle = "#64748B";
      ctx.font = `700 9.5px ${FONT_FAMILY}`;
      ctx.fillText(series.label, plotX - 13, barY + 7);

      ctx.fillStyle = "#F8FAFC";
      ctx.fillRect(plotX, barY, plotW, 7.5);

      if (cnt > 0) {
        ctx.fillStyle = series.color;
        ctx.fillRect(plotX, barY, Math.max(bw, 3), 7.5);
        ctx.fillStyle = "#1E293B";
        ctx.font = `700 9.5px ${FONT_FAMILY}`;
        ctx.fillText(String(cnt), plotX + Math.max(bw, 3) + 5, barY + 7);
      } else {
        ctx.fillStyle = "#94A3B8";
        ctx.font = `500 9px ${FONT_FAMILY}`;
        ctx.fillText("0", plotX + 4, barY + 7);
      }
      barY += 10;
    });
  });

  // Overall Average Summary Footer Strip directly below the graph
  const stripY = height - overallStripH + 2;
  ctx.fillStyle = "#0F172A";
  ctx.fillRect(0.75, stripY, width - 1.5, overallStripH - 2.75);
  ctx.fillStyle = "#D97706";
  ctx.fillRect(0.75, stripY, width - 1.5, 2);

  const overallPct = ((computedOverall / 5) * 100).toFixed(1);
  ctx.fillStyle = "#FCD34D";
  ctx.font = `700 11.5px ${FONT_FAMILY}`;
  ctx.textAlign = "left";
  ctx.fillText(
    `OVERALL AVERAGE: ${computedOverall.toFixed(2)} / 5.00 (${overallPct}%)`,
    14,
    stripY + 21
  );

  ctx.fillStyle = "#E2E8F0";
  ctx.font = `600 10.5px ${FONT_FAMILY}`;
  ctx.textAlign = "right";
  ctx.fillText(
    `Responses: ${sumTotalCount}   |   1★:${starTotals[1]}  2★:${starTotals[2]}  3★:${starTotals[3]}  4★:${starTotals[4]}  5★:${starTotals[5]}`,
    width - 14,
    stripY + 21
  );
  ctx.textAlign = "left";

  return {
    base64: canvas.toDataURL("image/png"),
    width,
    height
  };
}

/**
 * 2b. Section Averages + Overall Mean Bar Chart (0–5.00 scale with 3.50 Benchmark)
 */
export function renderSectionAveragesBarPng({
  title = "Section-Wise Averages vs Overall Mean",
  subtitle = "Mean rating comparison across accreditation sections (0.00 – 5.00)",
  sections = [],
  overallMean = null,
  threshold = 3.5,
  width = 680
}) {
  const validSections = sections
    .map((sec, idx) => ({
      label: `S${idx + 1}. ${sec.heading || sec.section_heading || "Section"}`,
      value: Number(sec.avg_rating || 0)
    }))
    .filter((s) => !isNaN(s.value) && s.value > 0);

  if (validSections.length === 0) return null;

  const computedOverall =
    overallMean != null && !isNaN(Number(overallMean)) && Number(overallMean) > 0
      ? Number(overallMean)
      : validSections.reduce((acc, s) => acc + s.value, 0) / validSections.length;

  const items = [
    ...validSections,
    { label: "OVERALL AVERAGE", value: computedOverall, isOverall: true }
  ];

  const rowH = 31;
  const topPad = 60;
  const bottomPad = 34;
  const height = Math.max(200, topPad + items.length * rowH + bottomPad);
  const surface = createCanvas(width, height);
  if (!surface) return null;

  const { canvas, ctx } = surface;
  drawCardFrame(ctx, width, height, title, subtitle);

  const labelW = 225;
  const rightMargin = 72;
  const plotX = labelW;
  const plotW = width - labelW - rightMargin;
  const plotTop = topPad;
  const plotBottom = height - bottomPad;

  for (let i = 0; i <= 5; i++) {
    const gx = plotX + (i / 5) * plotW;
    ctx.strokeStyle = "#E2E8F0";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(gx, plotTop);
    ctx.lineTo(gx, plotBottom);
    ctx.stroke();

    ctx.fillStyle = "#64748B";
    ctx.font = `600 10.5px ${FONT_FAMILY}`;
    ctx.textAlign = "center";
    ctx.fillText(i.toFixed(1), gx, plotBottom + 16);
  }

  // Benchmark dashed line
  const threshX = plotX + (threshold / 5) * plotW;
  ctx.save();
  ctx.strokeStyle = "#D97706";
  ctx.lineWidth = 1.5;
  ctx.setLineDash([4, 4]);
  ctx.beginPath();
  ctx.moveTo(threshX, plotTop - 4);
  ctx.lineTo(threshX, plotBottom + 2);
  ctx.stroke();
  ctx.restore();

  ctx.textAlign = "left";
  items.forEach((item, idx) => {
    const val = Math.max(0, Math.min(5, item.value));
    const y = plotTop + idx * rowH;

    if (item.isOverall) {
      ctx.fillStyle = "#FEF3C7";
      ctx.fillRect(8, y, width - 16, rowH - 3);
      ctx.strokeStyle = "#D97706";
      ctx.lineWidth = 1;
      ctx.strokeRect(8, y, width - 16, rowH - 3);
    }

    ctx.fillStyle = item.isOverall ? "#92400E" : "#0F172A";
    ctx.font = `${item.isOverall ? "800" : "600"} 11.5px ${FONT_FAMILY}`;
    ctx.fillText(truncateText(ctx, item.label, labelW - 22), 14, y + 18);

    ctx.fillStyle = "#F1F5F9";
    ctx.fillRect(plotX, y + 6, plotW, 15);

    const barW = (val / 5) * plotW;
    ctx.fillStyle = item.isOverall ? "#0F172A" : getRatingColor(val);
    ctx.fillRect(plotX, y + 6, Math.max(barW, 3), 15);

    ctx.fillStyle = item.isOverall ? "#92400E" : "#0F172A";
    ctx.font = `700 11px ${FONT_FAMILY}`;
    ctx.fillText(`${val.toFixed(2)}`, plotX + plotW + 8, y + 18);
  });

  return {
    base64: canvas.toDataURL("image/png"),
    width,
    height
  };
}

/**
 * 3. Multi-Cycle Progression Trajectory Line Chart (0–5 Scale)
 */
export function renderCycleTrajectoryLinePng({
  title = "Cycle-Over-Cycle Trajectory",
  subtitle = "Weighted mean progression across evaluation stages",
  points = [], // [{ label, value }]
  width = 580,
  height = 285
}) {
  const valid = points.filter((p) => p && p.value != null && !isNaN(Number(p.value)) && Number(p.value) > 0);
  if (valid.length === 0) return null;

  const surface = createCanvas(width, height);
  if (!surface) return null;
  const { canvas, ctx } = surface;
  drawCardFrame(ctx, width, height, title, subtitle);

  const plotX = 54;
  const plotY = 66;
  const plotW = width - 86;
  const plotH = height - 106;

  // Horizontal gridlines 0..5
  for (let i = 0; i <= 5; i++) {
    const gy = plotY + plotH - (i / 5) * plotH;
    ctx.strokeStyle = "#E2E8F0";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(plotX, gy);
    ctx.lineTo(plotX + plotW, gy);
    ctx.stroke();

    ctx.fillStyle = "#64748B";
    ctx.font = `600 10.5px ${FONT_FAMILY}`;
    ctx.textAlign = "right";
    ctx.fillText(i.toFixed(1), plotX - 8, gy + 4);
  }
  ctx.textAlign = "left";

  const coords = valid.map((p, idx) => {
    const x = valid.length === 1 ? plotX + plotW / 2 : plotX + (idx / (valid.length - 1)) * plotW;
    const val = Math.max(0, Math.min(5, parseFloat(p.value)));
    const y = plotY + plotH - (val / 5) * plotH;
    return { x, y, val, label: p.label };
  });

  // Shaded area
  if (coords.length >= 2) {
    const grad = ctx.createLinearGradient(0, plotY, 0, plotY + plotH);
    grad.addColorStop(0, "rgba(30, 58, 138, 0.20)");
    grad.addColorStop(1, "rgba(30, 58, 138, 0.01)");
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.moveTo(coords[0].x, plotY + plotH);
    coords.forEach((c) => ctx.lineTo(c.x, c.y));
    ctx.lineTo(coords[coords.length - 1].x, plotY + plotH);
    ctx.closePath();
    ctx.fill();

    // Line
    ctx.strokeStyle = "#1E3A8A";
    ctx.lineWidth = 3;
    ctx.beginPath();
    coords.forEach((c, idx) => (idx === 0 ? ctx.moveTo(c.x, c.y) : ctx.lineTo(c.x, c.y)));
    ctx.stroke();
  }

  // Nodes & labels
  coords.forEach((c) => {
    ctx.fillStyle = "#D97706";
    ctx.beginPath();
    ctx.arc(c.x, c.y, 6, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = "#FFFFFF";
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.fillStyle = "#0F172A";
    ctx.font = `800 11.5px ${FONT_FAMILY}`;
    ctx.textAlign = "center";
    ctx.fillText(c.val.toFixed(2), c.x, c.y - 12);

    ctx.fillStyle = "#475569";
    ctx.font = `600 10.5px ${FONT_FAMILY}`;
    ctx.fillText(truncateText(ctx, c.label, 95), c.x, plotY + plotH + 18);
  });

  return {
    base64: canvas.toDataURL("image/png"),
    width,
    height
  };
}

/**
 * 4. Rating Tier Distribution Donut & Breakdown Card
 */
export function renderTierBreakdownPng({
  title = "Evaluation Quality Tier Distribution",
  subtitle = "Breakdown by student rating tier",
  distribution = {},
  width = 560,
  height = 285
}) {
  const ex = Number(distribution.excellent) || 0;
  const gd = Number(distribution.good) || 0;
  const av = Number(distribution.average) || 0;
  const pr = Number(distribution.poor) || 0;
  const total = ex + gd + av + pr;
  if (total <= 0) return null;

  const surface = createCanvas(width, height);
  if (!surface) return null;
  const { canvas, ctx } = surface;
  drawCardFrame(ctx, width, height, title, subtitle);

  const slices = [
    { label: "Exemplary (4.5–5.0)", count: ex, color: "#16A34A" },
    { label: "Good (3.5–4.4)", count: gd, color: "#2563EB" },
    { label: "Average (2.5–3.4)", count: av, color: "#D97706" },
    { label: "Needs Imp. (<2.5)", count: pr, color: "#DC2626" }
  ];

  const cx = 135;
  const cy = 164;
  const outerR = 76;
  const innerR = 44;

  let startAngle = -Math.PI / 2;
  slices.forEach((s) => {
    if (s.count <= 0) return;
    const sweep = (s.count / total) * Math.PI * 2;
    ctx.fillStyle = s.color;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.arc(cx, cy, outerR, startAngle, startAngle + sweep);
    ctx.closePath();
    ctx.fill();
    startAngle += sweep;
  });

  // Donut inner cutout
  ctx.fillStyle = "#FFFFFF";
  ctx.beginPath();
  ctx.arc(cx, cy, innerR, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = "#0F172A";
  ctx.font = `800 16px ${FONT_FAMILY}`;
  ctx.textAlign = "center";
  ctx.fillText(String(total), cx, cy + 2);
  ctx.fillStyle = "#64748B";
  ctx.font = `600 9.5px ${FONT_FAMILY}`;
  ctx.fillText("RATINGS", cx, cy + 16);

  // Right legend with proportion bars
  let ly = 96;
  ctx.textAlign = "left";
  slices.forEach((s) => {
    const pct = ((s.count / total) * 100).toFixed(1);
    ctx.fillStyle = s.color;
    ctx.fillRect(250, ly, 12, 12);

    ctx.fillStyle = "#0F172A";
    ctx.font = `700 11.5px ${FONT_FAMILY}`;
    ctx.fillText(s.label, 270, ly + 10);

    ctx.fillStyle = "#475569";
    ctx.font = `700 11.5px ${FONT_FAMILY}`;
    ctx.textAlign = "right";
    ctx.fillText(`${s.count} (${pct}%)`, width - 22, ly + 10);
    ctx.textAlign = "left";

    // Mini progress bar
    ctx.fillStyle = "#F1F5F9";
    ctx.fillRect(250, ly + 18, width - 272, 6);
    ctx.fillStyle = s.color;
    ctx.fillRect(250, ly + 18, ((s.count / total) * (width - 272)), 6);

    ly += 42;
  });

  return {
    base64: canvas.toDataURL("image/png"),
    width,
    height
  };
}
