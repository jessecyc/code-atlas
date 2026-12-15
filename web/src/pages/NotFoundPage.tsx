import { Link, useLocation } from 'react-router-dom';
import { Compass } from 'lucide-react';
import { useDocumentTitle } from '../features/project/hooks';
import '../features/project/pages.css';

export function NotFoundPage() {
  useDocumentTitle('Page not found');
  const loc = useLocation();
  return (
    <div className="page ca-page narrow">
      <section className="hero card" aria-labelledby="nf-title">
        <div className="hero-mark" aria-hidden>
          <Compass size={28} />
        </div>
        <h1 id="nf-title">This page is not on the map</h1>
        <p className="muted">
          Nothing lives at <span className="mono">{loc.pathname}</span>. The link may be outdated, or the project may have been deleted.
        </p>
        <div className="row wrap" style={{ justifyContent: 'center', gap: 'var(--s-2)' }}>
          <Link to="/" className="btn primary">
            Go to your projects
          </Link>
          <Link to="/import" className="btn">
            Import a project
          </Link>
          <Link to="/help" className="btn ghost">
            Help
          </Link>
        </div>
      </section>
    </div>
  );
}
