/**
 * Institutional Feature Flags
 * Archived modules remain intact in source control and can be re-enabled
 * via build environment variables without rewriting UI or routing logic.
 */
export const FACULTY_PORTAL_ENABLED = import.meta.env.VITE_ENABLE_FACULTY_PORTAL === 'true';
