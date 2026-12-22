import { Navigate, Route, Routes, useLocation, useParams } from 'react-router-dom';
import { AppShell } from './layout/AppShell';
import { ProjectLayout } from './layout/ProjectLayout';
import { projectBase } from './lib/nav';
import { newAddress, OLD_PAGES, type OldPage } from './lib/oldAddresses';
import { LibraryPage } from './pages/LibraryPage';
import { ImportPage } from './pages/ImportPage';
import { ArchitecturePage } from './pages/ArchitecturePage';
import { FeaturesPage } from './pages/FeaturesPage';
import { FilesPage } from './pages/FilesPage';
import { DataPage } from './pages/DataPage';
import { CodePage } from './pages/CodePage';
import { ProjectSettingsPage } from './pages/ProjectSettingsPage';
import { SettingsPage } from './pages/SettingsPage';
import { HelpPage } from './pages/HelpPage';
import { NotFoundPage } from './pages/NotFoundPage';

/** A page of an earlier version: go to where its content is now, without leaving a step in the browser's history. */
function OldAddress({ page }: { page: OldPage }) {
  const { projectId = '' } = useParams();
  const { search } = useLocation();
  return <Navigate replace to={newAddress(projectBase(projectId), page, search)} />;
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
          <Route index element={<ArchitecturePage />} />
          <Route path="features" element={<FeaturesPage />} />
          <Route path="files" element={<FilesPage />} />
          <Route path="data" element={<DataPage />} />
          <Route path="flows/:flowId" element={<OldAddress page="flows" />} />
          <Route path="code" element={<CodePage />} />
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
