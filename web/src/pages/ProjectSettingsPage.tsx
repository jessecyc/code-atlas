/** Settings of one project: its name, AI, files to skip, its versions, and deleting it. */
import { PageHead, Section } from '../components/ui';
import { DeleteProject } from '../features/settings/project/DeleteProject';
import { FilesToSkip } from '../features/settings/project/FilesToSkip';
import { ProjectAi } from '../features/settings/project/ProjectAi';
import { ProjectName } from '../features/settings/project/ProjectName';
import { Versions } from '../features/settings/project/Versions';
import { useProject, useProjectParams } from '../lib/hooks';
import '../features/settings/settings.css';

export function ProjectSettingsPage() {
  const { projectId } = useProjectParams();
  // the frame around this page is only there once the project is loaded (layout/ProjectLayout.tsx)
  const { data } = useProject(projectId);
  if (!data) return null;
  const { project, revisions } = data;
  return (
    <div className="ui-page ui-narrow">
      <PageHead title="Project settings" lede={`Only for ${project.name}.`} />
      <Section title="Name" note="Only used in CodeAtlas. Nothing in the project changes.">
        <ProjectName project={project} />
      </Section>
      <Section title="AI">
        <ProjectAi project={project} />
      </Section>
      <Section title="Files to skip" note="Downloaded libraries, build results and files that usually hold passwords are always left closed.">
        <FilesToSkip key={project.id} project={project} />
      </Section>
      <Section title="Versions" note="Every time the project has changed and is read again, the version before is kept.">
        <Versions projectId={project.id} versions={revisions} />
      </Section>
      <Section title="Delete this project">
        <DeleteProject project={project} />
      </Section>
    </div>
  );
}
