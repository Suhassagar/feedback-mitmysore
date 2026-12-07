import React from "react";
import { Flame, TrendingDown, TrendingUp, Minus, ArrowRight, CheckCircle2 } from "lucide-react";
import EmptyState from "./ui/EmptyState";

const getHeatStyle = (count) => {
  if (!count || count === 0) {
    return { bg: "#F8FAFC", border: "#E2E8F0", color: "#94A3B8" };
  }
  if (count <= 3) {
    return { bg: "#FFFBEB", border: "#FDE68A", color: "#B45309" };
  }
  if (count <= 7) {
    return { bg: "#FFEDD5", border: "#FDBA74", color: "#C2410C" };
  }
  return { bg: "#FEF2F2", border: "#FCA5A5", color: "#B91C1C" };
};

export default function RemarksFrictionMatrix({
  frictionMatrix = [],
  sectionHeadings = [],
  topDepartmentChips = [],
  onSelectFaculty,
  loading = false
}) {
  if (loading) {
    return (
      <div style={{ display: "flex", flexDirection: "column", gap: "16px" }}>
        <div className="skeleton" style={{ height: "86px", borderRadius: "16px" }} />
        <div className="skeleton" style={{ height: "260px", borderRadius: "16px" }} />
      </div>
    );
  }

  if (!frictionMatrix.length) {
    return (
      <EmptyState
        icon={CheckCircle2}
        title="No Section Friction Signals Recorded"
        description="Students only trigger section-level remarks when criteria scores are low. No section friction tags exist for this filter."
        compact
      />
    );
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "20px" }}>
      {/* Top Department-Wide Friction Chips Strip */}
      {topDepartmentChips.length > 0 && (
        <div
          className="card"
          style={{
            padding: "20px 24px",
            borderRadius: "16px",
            border: "1px solid #E2E8F0",
            background: "#fff"
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: "8px", marginBottom: "14px" }}>
            <Flame size={18} color="#D97706" />
            <h4 style={{ margin: 0, fontSize: "15px", fontWeight: "700", color: "var(--navy)" }}>
              Department-Wide Quick-Feedback Patterns
            </h4>
          </div>
          <div style={{ display: "flex", flexWrap: "wrap", gap: "10px" }}>
            {topDepartmentChips.map((chip) => (
              <span
                key={chip.label}
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: "8px",
                  padding: "7px 14px",
                  borderRadius: "999px",
                  fontSize: "13px",
                  fontWeight: "600",
                  background: "#FFFBEB",
                  color: "#92400E",
                  border: "1px solid #FDE68A"
                }}
              >
                <span>{chip.label}</span>
                <span
                  style={{
                    background: "#D97706",
                    color: "#fff",
                    borderRadius: "999px",
                    padding: "2px 8px",
                    fontSize: "11px",
                    fontWeight: "800"
                  }}
                >
                  ×{chip.count}
                </span>
              </span>
            ))}
          </div>
        </div>
      )}

      {/* Interactive Cross-Faculty Heatmap Table */}
      <div
        className="card"
        style={{
          borderRadius: "16px",
          border: "1px solid #E2E8F0",
          background: "#fff",
          overflow: "hidden"
        }}
      >
        <div
          style={{
            padding: "18px 24px",
            borderBottom: "1px solid #F1F5F9",
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            flexWrap: "wrap",
            gap: "12px"
          }}
        >
          <div>
            <h4 style={{ margin: 0, fontSize: "16px", fontWeight: "700", color: "var(--navy)" }}>
              Cross-Faculty Section Friction Matrix
            </h4>
            <p style={{ margin: "4px 0 0 0", fontSize: "12.5px", color: "var(--text-secondary)" }}>
              Click any faculty row to inspect detailed section comments, overall remarks, or generate a 1-on-1 AI mentoring brief.
            </p>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: "8px", fontSize: "11.5px", color: "#64748B", fontWeight: "600" }}>
            <span style={{ display: "inline-flex", alignItems: "center", gap: "4px" }}>
              <span style={{ width: "10px", height: "10px", borderRadius: "3px", background: "#FEF2F2", border: "1px solid #FCA5A5" }} /> High (8+)
            </span>
            <span style={{ display: "inline-flex", alignItems: "center", gap: "4px" }}>
              <span style={{ width: "10px", height: "10px", borderRadius: "3px", background: "#FFEDD5", border: "1px solid #FDBA74" }} /> Moderate (4–7)
            </span>
            <span style={{ display: "inline-flex", alignItems: "center", gap: "4px" }}>
              <span style={{ width: "10px", height: "10px", borderRadius: "3px", background: "#FFFBEB", border: "1px solid #FDE68A" }} /> Mild (1–3)
            </span>
          </div>
        </div>

        <div style={{ overflowX: "auto" }}>
          <table style={{ width: "100%", borderCollapse: "collapse", minWidth: "720px" }}>
            <thead>
              <tr style={{ background: "#F8FAFC", borderBottom: "1px solid #E2E8F0" }}>
                <th style={{ textAlign: "left", padding: "12px 16px", fontSize: "12px", fontWeight: "700", color: "#475569", textTransform: "uppercase", letterSpacing: "0.4px" }}>
                  Faculty & Courses
                </th>
                <th style={{ textAlign: "center", padding: "12px 12px", fontSize: "12px", fontWeight: "700", color: "#475569", textTransform: "uppercase" }}>
                  Total Signals
                </th>
                <th style={{ textAlign: "center", padding: "12px 12px", fontSize: "12px", fontWeight: "700", color: "#475569", textTransform: "uppercase" }}>
                  Cycle Shift
                </th>
                {sectionHeadings.map((heading) => (
                  <th
                    key={heading}
                    style={{
                      textAlign: "center",
                      padding: "12px 10px",
                      fontSize: "11.5px",
                      fontWeight: "700",
                      color: "#475569",
                      maxWidth: "160px"
                    }}
                  >
                    {heading}
                  </th>
                ))}
                <th style={{ padding: "12px 14px", width: "44px" }} />
              </tr>
            </thead>
            <tbody>
              {frictionMatrix.map((row) => {
                const shift = row.cycle_shift;
                return (
                  <tr
                    key={row.faculty_id}
                    onClick={() => onSelectFaculty && onSelectFaculty(row.faculty_id)}
                    style={{
                      borderBottom: "1px solid #F1F5F9",
                      cursor: onSelectFaculty ? "pointer" : "default",
                      transition: "background 0.15s"
                    }}
                    onMouseEnter={(e) => { e.currentTarget.style.background = "#F8FAFC"; }}
                    onMouseLeave={(e) => { e.currentTarget.style.background = "#fff"; }}
                  >
                    <td style={{ padding: "14px 16px", verticalAlign: "middle" }}>
                      <div style={{ fontWeight: "700", fontSize: "14px", color: "var(--navy)" }}>
                        {row.faculty_name}
                      </div>
                      <div style={{ display: "flex", flexWrap: "wrap", gap: "4px", marginTop: "4px" }}>
                        {row.courses.map((code) => (
                          <span
                            key={code}
                            style={{
                              fontSize: "11px",
                              fontWeight: "600",
                              padding: "2px 7px",
                              borderRadius: "6px",
                              background: "#EFF6FF",
                              color: "#1D4ED8"
                            }}
                          >
                            {code}
                          </span>
                        ))}
                      </div>
                    </td>

                    <td style={{ textAlign: "center", padding: "12px" }}>
                      <span
                        style={{
                          display: "inline-block",
                          padding: "4px 10px",
                          borderRadius: "999px",
                          fontSize: "12.5px",
                          fontWeight: "800",
                          background: "#0F172A",
                          color: "#fff"
                        }}
                      >
                        {row.total_signals}
                      </span>
                    </td>

                    <td style={{ textAlign: "center", padding: "12px" }}>
                      {!shift ? (
                        <span style={{ fontSize: "11.5px", color: "#94A3B8" }}>Single cycle</span>
                      ) : (
                        <div
                          style={{
                            display: "inline-flex",
                            alignItems: "center",
                            gap: "4px",
                            padding: "4px 9px",
                            borderRadius: "999px",
                            fontSize: "11.5px",
                            fontWeight: "700",
                            background:
                              shift.curr_count < shift.prev_count
                                ? "#ECFDF5"
                                : shift.curr_count > shift.prev_count
                                  ? "#FEF2F2"
                                  : "#F1F5F9",
                            color:
                              shift.curr_count < shift.prev_count
                                ? "#047857"
                                : shift.curr_count > shift.prev_count
                                  ? "#B91C1C"
                                  : "#475569"
                          }}
                          title={`Cycle ${shift.prev_cycle}: ${shift.prev_count} → Cycle ${shift.curr_cycle}: ${shift.curr_count}`}
                        >
                          {shift.curr_count < shift.prev_count ? (
                            <TrendingDown size={13} />
                          ) : shift.curr_count > shift.prev_count ? (
                            <TrendingUp size={13} />
                          ) : (
                            <Minus size={13} />
                          )}
                          <span>
                            C{shift.prev_cycle}:{shift.prev_count} → C{shift.curr_cycle}:{shift.curr_count}
                            {shift.delta_pct !== null ? ` (${shift.delta_pct > 0 ? '+' : ''}${shift.delta_pct}%)` : ''}
                          </span>
                        </div>
                      )}
                    </td>

                    {sectionHeadings.map((heading) => {
                      const cell = row.sections?.[heading];
                      const count = cell?.count || 0;
                      const heat = getHeatStyle(count);
                      return (
                        <td key={heading} style={{ textAlign: "center", padding: "10px 8px" }}>
                          <div
                            title={cell?.top_chip ? `Top trigger: ${cell.top_chip}` : "No signals"}
                            style={{
                              display: "inline-flex",
                              flexDirection: "column",
                              alignItems: "center",
                              justifyContent: "center",
                              minWidth: "52px",
                              padding: "6px 8px",
                              borderRadius: "10px",
                              background: heat.bg,
                              border: `1px solid ${heat.border}`,
                              color: heat.color
                            }}
                          >
                            <span style={{ fontSize: "13px", fontWeight: "800" }}>
                              {count > 0 ? count : "—"}
                            </span>
                          </div>
                        </td>
                      );
                    })}

                    <td style={{ textAlign: "center", padding: "12px 14px", color: "#64748B" }}>
                      {onSelectFaculty && <ArrowRight size={16} />}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
