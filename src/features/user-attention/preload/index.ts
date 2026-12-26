import {
  SAVE_CLARIFICATION_ANSWERS_CHANNEL,
  USER_ATTENTION_CHANNEL,
  type UserAttentionApi,
} from '@features/user-attention/contracts';
import { ipcRenderer } from 'electron';

export function createUserAttentionBridge(): UserAttentionApi {
  return {
    getUserAttentionSnapshot: (teamName) => ipcRenderer.invoke(USER_ATTENTION_CHANNEL, teamName),
    saveClarificationAnswers: (request) =>
      ipcRenderer.invoke(SAVE_CLARIFICATION_ANSWERS_CHANNEL, request),
  };
}
