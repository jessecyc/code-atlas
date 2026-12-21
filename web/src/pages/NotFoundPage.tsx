/** An address that leads nowhere. */
import { Link, useLocation } from 'react-router-dom';
import { PageHead } from '../components/ui';
import { useDocumentTitle } from '../features/project/hooks';
import { Breakable } from '../features/flow/Breakable';

export function NotFoundPage() {
  useDocumentTitle('Page not found');
  const { pathname } = useLocation();
  return (
    <div className="ui-page">
      <PageHead
        title="There is no page here"
        lede={
          <>
            Nothing was found at{' '}
            <span className="ui-place">
              <Breakable text={pathname} path />
            </span>
            . The link may be old, or its project was deleted.
          </>
        }
      />
      <div className="ui-actions">
        <Link to="/" className="btn primary">
          Your projects
        </Link>
        <Link to="/help" className="btn">
          Help
        </Link>
      </div>
    </div>
  );
}
