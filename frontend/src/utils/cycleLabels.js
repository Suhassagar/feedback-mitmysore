/**
 * Resolves human-readable cycle names dynamically based on the configured total cycles (2, 3, or 4).
 * Ensures the final cycle is always labeled "Semester-End Exit" regardless of total_cycles.
 */
export function getCycleNamesMap(totalCycles = 4, detailed = false) {
  const total = parseInt(totalCycles, 10) || 4;

  if (total === 2) {
    return detailed
      ? { 1: "Mid-Term (Diagnostic)", 2: "Semester-End Exit Appraisal" }
      : { 1: "Mid-Term Diagnostic", 2: "Semester-End Exit" };
  }

  if (total === 3) {
    return detailed
      ? { 1: "Post IA-1 (Diagnostic)", 2: "Post IA-2 (Mid-Term)", 3: "Semester-End Exit Appraisal" }
      : { 1: "Post IA-1", 2: "Post IA-2", 3: "Semester-End Exit" };
  }

  return detailed
    ? {
        1: "Post IA-1 (Diagnostic)",
        2: "Post IA-2 (Mid-Term)",
        3: "Post IA-3 (Pre-Final)",
        4: "Semester-End Exit Appraisal"
      }
    : {
        1: "Post IA-1",
        2: "Post IA-2",
        3: "Post IA-3",
        4: "Semester-End Exit"
      };
}

export function getCycleName(cycleNumber, totalCycles = 4, detailed = false) {
  const map = getCycleNamesMap(totalCycles, detailed);
  return map[parseInt(cycleNumber, 10)] || "Evaluation";
}
