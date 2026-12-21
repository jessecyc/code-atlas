/** Saving a setting. What depends on it (can AI be used, what did it cost) is asked again. */
import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { AppSettings, LearnerProfile, ProfilePatch, SettingsPatch } from '@codeatlas/shared';
import { api, putJson } from '../../lib/api';
import { refreshAi } from '../ai/aiState';

export function useSaveSettings() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (patch: SettingsPatch) => putJson<AppSettings>(api.settings(), patch),
    onSuccess: (settings, patch) => {
      qc.setQueryData(['settings'], settings);
      if (patch.ai) refreshAi(qc);
    },
  });
}

export function useSaveProfile() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (patch: ProfilePatch) => putJson<LearnerProfile>(api.profile(), patch),
    onSuccess: (profile) => qc.setQueryData(['profile'], profile),
  });
}
