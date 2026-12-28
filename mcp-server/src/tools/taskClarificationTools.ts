import type { FastMCP } from 'fastmcp';
import { z } from 'zod';
import { getController } from '../controller';
import { jsonTextContent, slimTask } from '../utils/format';
import { assertConfiguredTeam } from '../utils/teamConfig';

const toolContextSchema = { teamName: z.string().min(1), claudeDir: z.string().min(1).optional() };

export function registerTaskClarificationTools(server: Pick<FastMCP, 'addTool'>): void {
  server.addTool({
    name: 'task_set_clarification',
    description:
      'Set or clear task clarification state. The team lead can provide a questionSet with value user to display one or more questions in Attention. Use replaceRequestId to explicitly open a new round for the same questions or replace an open round.',
    parameters: z.object({
      ...toolContextSchema,
      taskId: z.string().min(1),
      value: z.enum(['lead', 'user', 'clear']),
      expected: z
        .object({
          requestId: z.uuid(),
          revision: z.number().int().nonnegative(),
          actor: z.string().trim().min(1).max(128).optional(),
        })
        .optional(),
      questionSet: z
        .object({
          from: z.string().trim().min(1).max(128),
          purpose: z.string().trim().max(400).optional(),
          replaceRequestId: z.uuid().optional(),
          expectedRevision: z.number().int().nonnegative().optional(),
          questions: z
            .array(
              z.object({
                prompt: z.string().trim().min(1).max(400),
                required: z.boolean().optional(),
                blocksProgress: z.boolean().optional(),
                requiresHumanDecision: z.boolean().optional().describe('Defaults to true. Set false only when the agent may resolve this question without the user choosing or approving.'),
                mode: z.enum(['single', 'multiple']).optional(),
                options: z
                  .array(
                    z.object({
                      id: z.string().trim().min(1).max(128),
                      label: z.string().trim().min(1).max(120),
                      description: z.string().trim().max(400).optional(),
                    })
                  )
                  .min(2)
                  .max(8)
                  .optional(),
              })
            )
            .min(1)
            .max(12),
        })
        .optional(),
    }),
    execute: async ({ teamName, claudeDir, taskId, value, questionSet, expected }) => {
      assertConfiguredTeam(teamName, claudeDir);
      const task = (await Promise.resolve(
        getController(teamName, claudeDir).taskBoard.setNeedsClarification(
          taskId,
          value === 'clear' ? null : value,
          questionSet,
          expected
        )
      )) as Record<string, unknown>;
      return jsonTextContent({
        ...slimTask(task),
        ...(questionSet ? { clarificationQuestionSet: task.clarificationQuestionSet } : {}),
      });
    },
  });

  server.addTool({
    name: 'task_update_clarification_question',
    description:
      'Mark one task clarification question as being investigated or record an agent resolution. Read task_get before acting. Only the lead or task owner can act. An agent may resolve only questions explicitly marked requiresHumanDecision: false.',
    parameters: z.object({
      ...toolContextSchema,
      taskId: z.string().min(1),
      requestId: z.uuid(),
      questionId: z.string().min(1),
      revision: z.number().int().nonnegative(),
      actor: z.string().trim().min(1).max(128),
      action: z.enum(['investigate', 'resolve']),
      text: z.string().trim().min(1).max(2000).optional(),
    }),
    execute: async ({ teamName, claudeDir, taskId, ...input }) => {
      assertConfiguredTeam(teamName, claudeDir);
      const task = (await Promise.resolve(
        getController(teamName, claudeDir).taskBoard.updateClarificationQuestion(taskId, input)
      )) as Record<string, unknown>;
      return jsonTextContent({
        taskId: task.id,
        clarificationQuestionSet: task.clarificationQuestionSet,
      });
    },
  });

}
