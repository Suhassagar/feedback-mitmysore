import { Check } from "lucide-react";
import { getCycleName } from "../../utils/cycleLabels";

/**
 * Compact multi-cycle progress stepper (C1 - C4) for desktop table cells and mobile cards.
 */
export default function CycleStepper({
  session,
  currentCycle = 1,
  totalCycles = 4,
  isActive = false
}) {
  const cur = parseInt(currentCycle, 10) || 1;
  const tot = parseInt(totalCycles, 10) || 4;
  const cycles = Array.from({ length: tot }, (_, i) => i + 1);

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "4px" }}>
      <div style={{ display: "inline-flex", alignItems: "center", gap: "3px" }}>
        {cycles.map((c, idx) => {
          const isDone = c < cur;
          const isCurrent = c === cur;
          const cycleTitle = getCycleName(c, tot);
          const endedCol = session?.[`cycle_${c}_ended_at`];
          const statusLabel = isDone
            ? `Completed${endedCol ? ` (${String(endedCol).slice(0, 10)})` : ""}`
            : isCurrent
              ? (isActive ? "Active Cycle" : "Current Cycle (Paused)")
              : "Upcoming";

          const pillStyle = isDone
            ? {
                background: "#DCFCE7",
                border: "1px solid #86EFAC",
                color: "#166534"
              }
            : isCurrent
              ? isActive
                ? {
                    background: "#EFF6FF",
                    border: "1px solid #60A5FA",
                    color: "#1D4ED8",
                    boxShadow: "0 0 0 2px rgba(37, 99, 235, 0.14)"
                  }
                : {
                    background: "#F1F5F9",
                    border: "1px solid #CBD5E1",
                    color: "#334155"
                  }
              : {
                  background: "#F8FAFC",
                  border: "1px solid #E2E8F0",
                  color: "#94A3B8"
                };

          return (
            <span key={c} style={{ display: "inline-flex", alignItems: "center", gap: "3px" }}>
              <span
                title={`Cycle ${c}: ${cycleTitle} — ${statusLabel}`}
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  justifyContent: "center",
                  gap: "2px",
                  height: "21px",
                  minWidth: "26px",
                  padding: "0 6px",
                  borderRadius: "6px",
                  fontSize: "10.5px",
                  fontWeight: "700",
                  lineHeight: 1,
                  whiteSpace: "nowrap",
                  ...pillStyle
                }}
              >
                {isDone && <Check size={10} strokeWidth={3} />}
                C{c}
              </span>
              {idx < cycles.length - 1 && (
                <span
                  aria-hidden="true"
                  style={{
                    width: "7px",
                    height: "2px",
                    borderRadius: "2px",
                    background: isDone ? "#4ADE80" : "#CBD5E1",
                    flexShrink: 0
                  }}
                />
              )}
            </span>
          );
        })}
      </div>
      <span style={{ fontSize: "11px", color: "var(--text-secondary)", fontWeight: "500", paddingLeft: "1px" }}>
        {getCycleName(cur, tot)} &bull; Cycle {cur} of {tot}
      </span>
    </div>
  );
}
