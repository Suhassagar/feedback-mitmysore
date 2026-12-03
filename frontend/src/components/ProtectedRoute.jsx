import { Navigate } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import LoadingFallback from "./ui/LoadingFallback";

export default function ProtectedRoute({ children, allowedRoles }) {
  const { user, loading } = useAuth();

  if (loading) {
    return <LoadingFallback message="Verifying security credentials..." />;
  }

  if (!user) {
    return <Navigate to="/" replace />;
  }

  if (allowedRoles && !allowedRoles.includes(user.role)) {
    return <Navigate to="/" replace />;
  }

  return children;
}
