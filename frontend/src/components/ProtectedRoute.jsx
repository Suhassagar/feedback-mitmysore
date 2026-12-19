import { Navigate } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import LoadingFallback from "./ui/LoadingFallback";
import { FACULTY_PORTAL_ENABLED } from "../config/features";

export default function ProtectedRoute({ children, allowedRoles }) {
  const { user, loading } = useAuth();

  if (loading) {
    return <LoadingFallback message="Verifying security credentials..." />;
  }

  if (!user) {
    return <Navigate to="/" replace />;
  }

  if (!FACULTY_PORTAL_ENABLED && user.role === "faculty") {
    return <Navigate to="/" replace />;
  }

  if (allowedRoles && !allowedRoles.includes(user.role)) {
    if (user.role === "admin") return <Navigate to="/admin-dashboard" replace />;
    if (user.role === "department" && user.dept_id) return <Navigate to={`/department-dashboard/${user.dept_id}`} replace />;
    if (user.role === "faculty") return <Navigate to="/faculty-dashboard" replace />;
    return <Navigate to="/" replace />;
  }

  return children;
}
