import {
  DISAGREE_CLARIFICATION_CHANNEL,
  SAVE_CLARIFICATION_ANSWERS_CHANNEL,
  USER_ATTENTION_CHANNEL,
} from '@features/user-attention/contracts';
import { validateTeamName } from '@main/services/team/TeamIdentifierValidation';

import { validateClarificationAnswers } from './validateClarificationAnswers';

import type { UserAttentionFeatureFacade } from '../../composition/createUserAttentionFeature';
import type { IpcMain } from 'electron';

export function registerUserAttentionIpc(
  ipcMain: IpcMain,
  feature: UserAttentionFeatureFacade
): void {
  ipcMain.handle(USER_ATTENTION_CHANNEL, (_event, teamName?: unknown) => {
    if (teamName === undefined) return feature.getUserAttentionSnapshot();
    const validated = validateTeamName(teamName);
    if (!validated.valid) throw new Error('Invalid attention team name');
    return feature.getUserAttentionSnapshot(validated.value);
  });
  ipcMain.handle(DISAGREE_CLARIFICATION_CHANNEL, (_event, value: unknown) => {
    if (!feature.disagreeClarification || !value || typeof value !== 'object')
      throw new Error('Clarification disagreement unavailable');
    const input = value as Record<string, unknown>;
    const checked = validateClarificationAnswers({
      ...input,
      revision: 0,
      answers: [{ questionId: input.questionId, text: input.text }],
    });
    const answer = checked.answers[0];
    if (typeof answer.text !== 'string' || !answer.text.trim())
      throw new Error('Disagreement cannot be empty');
    return feature.disagreeClarification({
      contextId: checked.contextId,
      teamName: checked.teamName,
      taskId: checked.taskId,
      requestId: checked.requestId,
      questionId: answer.questionId,
      text: answer.text,
    });
  });
  ipcMain.handle(SAVE_CLARIFICATION_ANSWERS_CHANNEL, (_event, value: unknown) => {
    if (!feature.saveClarificationAnswers) throw new Error('Question sets are unavailable');
    return feature.saveClarificationAnswers(validateClarificationAnswers(value));
  });
}

export function removeUserAttentionIpc(ipcMain: IpcMain): void {
  ipcMain.removeHandler(USER_ATTENTION_CHANNEL);
  ipcMain.removeHandler(DISAGREE_CLARIFICATION_CHANNEL);
  ipcMain.removeHandler(SAVE_CLARIFICATION_ANSWERS_CHANNEL);
}
