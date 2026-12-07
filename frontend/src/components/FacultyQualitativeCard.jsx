import React from "react";
import { Layers, MessageSquare, ShieldAlert, Tag, BookOpen } from "lucide-react";
import EmptyState from "./ui/EmptyState";

/**
 * Shared qualitative display cards for Section-Specific Signals & Faculty Overall Remarks.
 * Used cleanly in both DepartmentRemarks hub and HOD FacultyProfile view.
 */
export default function FacultyQualitativeCard({
  mode = "both", // "section" | "faculty" | "both"
  sectionRemarks = [],
  facultyRemarks = [],
  privacySummary = null,
  showFacultyHeader = true,
  loading = false
}) {
  if (loading) {
    return (
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(320px, 1fr))", gap: "16px" }}>
        {[1, 2, 3].map((i) => (
          <div key={i} className="skeleton" style={{ height: "160px", borderRadius: "16px" }} />
        ))}
      </div>
    );
  }

  const showSection = mode === "section" || mode === "both";
  const showFaculty = mode === "faculty" || mode === "both";

  const hasSuppressed = (privacySummary?.totalSuppressed || 0) > 0;
  const nothingToShow =
    (!showSection || sectionRemarks.length === 0) &&
    (!showFaculty || facultyRemarks.length === 0);

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "20px" }}>
      {hasSuppressed && (
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: "12px",
            padding: "12px 16px",
            borderRadius: "12px",
            background: "#F8FAFC",
            border: "1px solid #CBD5E1",
            color: "#334155",
            fontSize: "13px",
            fontWeight: "500"
          }}
        >
          <ShieldAlert size={18} color="#475569" style={{ flexShrink: 0 }} />
          <span>
            <strong>k-Anonymity Privacy Guard Active:</strong>{" "}
            {privacySummary.totalSuppressed} custom written observation
            {privacySummary.totalSuppressed === 1 ? " is" : "s are"} currently shielded because cohort submissions in that cycle are below {privacySummary.minThreshold || 3}. Aggregated quick-feedback chips remain visible.
          </span>
        </div>
      )}

      {nothingToShow && (
        <EmptyState
          icon={MessageSquare}
          title={
            mode === "section"
              ? "No Section-Specific Signals"
              : mode === "faculty"
                ? "No Overall Faculty Remarks"
                : "No Faculty or Section Remarks"
          }
          description="No qualitative student entries match the current session, cycle, or faculty filter."
          compact
        />
      )}

      {/* SECTION-WISE REMARKS & QUICK CHIPS */}
      {showSection && sectionRemarks.length > 0 && (
        <div style={{ display: "flex", flexDirection: "column", gap: "16px" }}>
          {mode === "both" && (
            <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
              <Layers size={18} color="var(--primary)" />
              <h4 style={{ margin: 0, fontSize: "15.5px", fontWeight: "700", color: "var(--navy)" }}>
                Section-Specific Friction Signals ({sectionRemarks.length})
              </h4>
            </div>
          )}

          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(340px, 1fr))", gap: "16px" }}>
            {sectionRemarks.map((grp, idx) => {
              const maxChipCount = Math.max(1, ...(grp.chip_counts || []).map((c) => c.count));
              return (
                <div
                  key={`${grp.faculty_id}-${grp.course_id}-${grp.section_heading}-${idx}`}
                  className="card"
                  style={{
                    padding: "20px",
                    borderRadius: "16px",
                    border: "1px solid #E2E8F0",
                    background: "#fff",
                    display: "flex",
                    flexDirection: "column",
                    gap: "14px"
                  }}
                >
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: "12px" }}>
                    <div>
                      {showFacultyHeader && (
                        <div style={{ fontSize: "12.5px", fontWeight: "700", color: "var(--primary)", marginBottom: "2px" }}>
                          {grp.faculty_name} • {grp.course_id}
                        </div>
                      )}
                      {!showFacultyHeader && grp.course_id && (
                        <div style={{ fontSize: "12px", fontWeight: "700", color: "var(--primary)", marginBottom: "2px" }}>
                          {grp.course_id} {grp.course_name ? `— ${grp.course_name}` : ""}
                        </div>
                      )}
                      <h5 style={{ margin: 0, fontSize: "15px", fontWeight: "800", color: "var(--navy)" }}>
                        {grp.section_heading}
                      </h5>
                    </div>
                    <span
                      style={{
                        background: "#FEF3C7",
                        color: "#92400E",
                        fontSize: "12px",
                        fontWeight: "800",
                        padding: "4px 10px",
                        borderRadius: "999px",
                        flexShrink: 0
                      }}
                    >
                      {grp.total_signals} signal{grp.total_signals === 1 ? "" : "s"}
                    </span>
                  </div>

                  {/* Standardized Chip Frequencies */}
                  {grp.chip_counts && grp.chip_counts.length > 0 && (
                    <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
                      {grp.chip_counts.map((chip) => {
                        const pct = Math.round((chip.count / maxChipCount) * 100);
                        return (
                          <div key={chip.label} style={{ display: "flex", flexDirection: "column", gap: "4px" }}>
                            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: "12.5px" }}>
                              <span style={{ display: "flex", alignItems: "center", gap: "6px", color: "#334155", fontWeight: "600" }}>
                                <Tag size={12} color="#D97706" />
                                {chip.label}
                              </span>
                              <span style={{ fontWeight: "800", color: "#B45309" }}>×{chip.count}</span>
                            </div>
                            <div style={{ height: "6px", borderRadius: "999px", background: "#F1F5F9", overflow: "hidden" }}>
                              <div style={{ width: `${pct}%`, height: "100%", background: "linear-gradient(90deg, #F59E0B, #D97706)", borderRadius: "999px" }} />
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {/* Custom Section Observations */}
                  {grp.custom_comments && grp.custom_comments.length > 0 && (
                    <div style={{ display: "flex", flexDirection: "column", gap: "8px", borderTop: "1px solid #F1F5F9", paddingTop: "12px" }}>
                      <div style={{ fontSize: "11.5px", fontWeight: "700", color: "#64748B", textTransform: "uppercase", letterSpacing: "0.4px" }}>
                        Written Observations
                      </div>
                      {grp.custom_comments.map((c, cIdx) => (
                        <div
                          key={c.id || cIdx}
                          style={{
                            padding: "10px 12px",
                            borderRadius: "10px",
                            background: "#F8FAFC",
                            border: "1px solid #E2E8F0"
                          }}
                        >
                          <div style={{ fontSize: "11px", color: "#64748B", fontWeight: "600", marginBottom: "4px" }}>
                            {c.cycle_label} • Sem {c.sem ?? "-"} Sec {c.section ?? "-"} • {c.period}
                          </div>
                          <p style={{ margin: 0, fontSize: "13px", color: "#1E293B", lineHeight: "1.5" }}>
                            "{c.remark_text}"
                          </p>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* OVERALL FACULTY REMARKS */}
      {showFaculty && facultyRemarks.length > 0 && (
        <div style={{ display: "flex", flexDirection: "column", gap: "14px" }}>
          {mode === "both" && (
            <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
              <BookOpen size={18} color="var(--primary)" />
              <h4 style={{ margin: 0, fontSize: "15.5px", fontWeight: "700", color: "var(--navy)" }}>
                Overall Faculty Remarks ({facultyRemarks.length})
              </h4>
            </div>
          )}

          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(320px, 1fr))", gap: "14px" }}>
            {facultyRemarks.map((r, idx) => (
              <div
                key={r.id || idx}
                style={{
                  padding: "18px",
                  borderRadius: "14px",
                  background: "#fff",
                  border: "1px solid #E2E8F0",
                  display: "flex",
                  flexDirection: "column",
                  gap: "10px"
                }}
              >
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: "8px" }}>
                  <div>
                    {showFacultyHeader && (
                      <div style={{ fontSize: "14px", fontWeight: "800", color: "var(--navy)" }}>
                        {r.faculty_name || r.faculty_id}
                      </div>
                    )}
                    <div style={{ fontSize: "12px", fontWeight: "600", color: "var(--primary)" }}>
                      {r.course_id} {r.course_name ? `• ${r.course_name}` : ""}
                    </div>
                  </div>
                  <span
                    style={{
                      fontSize: "11px",
                      fontWeight: "700",
                      padding: "3px 9px",
                      borderRadius: "999px",
                      background: "#EFF6FF",
                      color: "#1E40AF",
                      flexShrink: 0
                    }}
                  >
                    {r.cycle_label}
                  </span>
                </div>

                <p style={{ margin: 0, fontSize: "13.5px", color: "#334155", lineHeight: "1.6", fontStyle: "italic" }}>
                  "{r.remark_text}"
                </p>

                <div style={{ fontSize: "11.5px", color: "#64748B", fontWeight: "500" }}>
                  Sem {r.sem ?? "-"} Sec {r.section ?? "-"} • {r.period} • Session {r.session_id}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
