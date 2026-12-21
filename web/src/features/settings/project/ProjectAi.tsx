/** May AI be used for this project, and the texts it has written here. */
import type { Project } from '@codeatlas/shared';
import { ErrorState, Skeleton } from '../../../components/ui';
import { errorMessage } from '../../../lib/api';
import { useProjectParams, useSettings } from '../../../lib/hooks';
import { AiSlotButton, AiSlotView } from '../../ai/AiSlot';
import { aiIsOn, useAiState, useDeleteAiTexts } from '../../ai/aiState';
import { useAiSetup } from '../../ai/setupStore';
import { useAllowAi } from '../AiProjects';
import { ConfirmButton } from '../ConfirmButton';
import { Setting, SettingList, SwitchSetting } from '../Setting';

export function ProjectAi({ project }: { project: Project }) {
  const settings = useSettings();
  const allow = useAllowAi();
  const setUp = useAiSetup((s) => s.open);
  if (!settings.data) return <Skeleton lines={2} label="Loading" />;
  const on = aiIsOn(settings.data);
  // a permission that was given stays visible, so that it can be taken back although AI is off
  if (!on && !project.aiConsent) {
    return (
      <AiSlotView
        gives="AI is not set up"
        note="It could write a summary of this project, explain its parts and answer your questions."
        action={<AiSlotButton onClick={() => setUp({ projectId: project.id })}>Set up AI</AiSlotButton>}
      />
    );
  }
  return (
    <>
      <SettingList label="AI in this project">
        <SwitchSetting
          title={`Use AI for ${project.name}`}
          note={
            project.aiConsent
              ? `Parts of its code may be sent to Anthropic${on ? '' : ' once AI is on again'}. Files that were left closed, and passwords and keys that were found, are never sent.`
              : settings.data.ai.maxCallsPerAnalysis > 0
                ? 'Nothing of this project is sent to Anthropic. When you allow it, its summary is written once, paid with your key.'
                : 'Nothing of this project is sent to Anthropic.'
          }
          on={project.aiConsent}
          busy={allow.isPending}
          onChange={(next) => allow.mutate({ projectId: project.id, allow: next })}
        />
        <WrittenTexts project={project} />
      </SettingList>
      {allow.error ? <ErrorState title="It could not be changed" {...errorMessage(allow.error)} /> : null}
    </>
  );
}

/** Texts stay when the code changes or AI is turned off; only this button deletes them. */
function WrittenTexts({ project }: { project: Project }) {
  const { id: projectId } = project;
  const { rev } = useProjectParams();
  const state = useAiState(projectId, rev);
  const remove = useDeleteAiTexts(projectId);
  if (!project.aiConsent && !state.data?.sections.some((s) => s.content !== null)) return null;
  return (
    <Setting
      title="Texts written by AI"
      note="They were paid for and stay until you delete them. The explanations you asked for are deleted with them; your questions and their answers are kept."
      control={
        <ConfirmButton question="Delete all texts written by AI?" confirm="Delete them" keep="Keep them" busy={remove.isPending} onConfirm={() => remove.mutate()}>
          Delete them
        </ConfirmButton>
      }
    >
      {remove.error ? <ErrorState title="They could not be deleted" {...errorMessage(remove.error)} /> : null}
    </Setting>
  );
}
