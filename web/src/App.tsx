import { Route, Routes } from 'react-router-dom';
import { AppShell } from './layout/AppShell';
import { ProjectLayout } from './layout/ProjectLayout';
import { LibraryPage } from './pages/LibraryPage';
import { ImportPage } from './pages/ImportPage';
import { ProjectHomePage } from './pages/ProjectHomePage';
import { ExplorerPage } from './pages/ExplorerPage';
import { FlowLabPage } from './pages/FlowLabPage';
import { CodePage } from './pages/CodePage';
import { KnowledgePage } from './pages/KnowledgePage';
import { LearnPage } from './pages/LearnPage';
import { CoveragePage } from './pages/CoveragePage';
import { ChangesPage } from './pages/ChangesPage';
import { WorkspacePage } from './pages/WorkspacePage';
import { SettingsPage } from './pages/SettingsPage';
import { HelpPage } from './pages/HelpPage';
import { NotFoundPage } from './pages/NotFoundPage';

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
          <Route path="explore" element={<ExplorerPage />} />
          <Route path="flows" element={<FlowLabPage />} />
          <Route path="flows/:flowId" element={<FlowLabPage />} />
          <Route path="code" element={<CodePage />} />
          <Route path="knowledge" element={<KnowledgePage />} />
          <Route path="learn" element={<LearnPage />} />
          <Route path="coverage" element={<CoveragePage />} />
          <Route path="changes" element={<ChangesPage />} />
          <Route path="workspace" element={<WorkspacePage />} />
        </Route>
        <Route path="*" element={<NotFoundPage />} />
      </Route>
    </Routes>
  );
}
