import { Link } from "react-router";
import { EmptyState } from "../components/Status";
import { useDocumentTitle } from "../hooks/useDocumentTitle";

export function NotFoundPage() {
  useDocumentTitle("Page not found");
  return (
    <div className="page">
      <EmptyState title="Page not found" level={1}>
        <Link to="/">See all matches</Link>
      </EmptyState>
    </div>
  );
}
