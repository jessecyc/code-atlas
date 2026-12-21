import { Navigate, Route, Routes, useLocation, useParams } from 'react-router-dom';
import { AppShell } from './layout/AppShell';
import { ProjectLayout } from './layout/ProjectLayout';
import { projectBase } from './lib/nav';
import { newAddress, OLD_PAGES, type OldPage } from './lib/oldAddresses';
import { LibraryPage } from './pages/LibraryPage';
import { ImportPage } from './pages/ImportPage';
import { ProjectHomePage } from './pages/ProjectHomePage';
import { DoorsPage } from './pages/DoorsPage';
import { FactsPage } from './pages/FactsPage';
import { MapPage } from './pages/MapPage';
import { CodePage } from './pages/CodePage';
import { LearnPage } from './pages/LearnPage';
import { ChangesPage } from './pages/ChangesPage';
import { ProjectSettingsPage } from './pages/ProjectSettingsPage';
import { SavedPage } from './pages/SavedPage';
import { SettingsPage } from './pages/SettingsPage';
import { HelpPage } from './pages/HelpPage';
import { NotFoundPage } from './pages/NotFoundPage';

/** A page of an earlier version: go to where its content is now, without leaving a step in the browser's history. */
function OldAddress({ page }: { page: OldPage }) {
  const { projectId = '' } = useParams();
  const { search, hash } = useLocation();
  return <Navigate replace to={newAddress(projectBase(projectId), page, search, hash)} />;
}

export function App() {
  return (
    <Routes>
      <Route element={<AppShell />}>
        <Route index element={<LibraryPage />} />
        <Route path="import" element={<ImportPage />} />
        <Route path="settings" element={<SettingsPage />} />
        <Route path="help" element={<HelpPage />} />
        <Route path="p/:projectId" element={<ProjectLayout />}>
          <Route index element={<ProjectHomePage />} />
          <Route path="explore" element={<MapPage />} />
          <Route path="flows" element={<DoorsPage />} />
          <Route path="flows/:flowId" element={<DoorsPage />} />
          <Route path="facts" element={<FactsPage />} />
          <Route path="code" element={<CodePage />} />
          <Route path="learn" element={<LearnPage />} />
          <Route path="changes" element={<ChangesPage />} />
          <Route path="saved" element={<SavedPage />} />
          <Route path="settings" element={<ProjectSettingsPage />} />
          {OLD_PAGES.map((page) => (
            <Route key={page} path={page} element={<OldAddress page={page} />} />
          ))}
        </Route>
        <Route path="*" element={<NotFoundPage />} />
      </Route>
    </Routes>
  );
}
