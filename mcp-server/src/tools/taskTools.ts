import { sourceMessageAttachments } from '../types/messageAttachments.js';
import type { FastMCP } from 'fastmcp';
import { z } from 'zod';

import { agentBlocks, getController } from '../controller';
import { assertConfiguredTeam } from '../utils/teamConfig';
import {
  buildCreateTaskPayload,
  resolveTaskCreationActor,
  resolveSourceGroupChatId,
  assertTaskGroupAssociation,
} from '../utils/taskCreationPayload';
import { jsonTextContent, taskWriteResult, slimTask } from '../utils/format';
import { taskRefSchema } from '../utils/schemas';
import {
  CANONICAL_TASK_UUID_PATTERN,
  createTaskWithOptionalIdempotency,
  resolveMessageTaskCommandId,
  resolveOptionalTaskCreateCommandId,
} from '../utils/taskCreationIdempotency';
import { buildCommentCompletionInstruction } from './taskCommentInstruction';

/** stripAgentBlocks from canonical agentBlocks module — single source of truth for the tag format. */
const stripAgentBlocksFn = (text: string): string => agentBlocks.stripAgentBlocks(text);

const toolContextSchema = {
  teamName: z.string().min(1),
  claudeDir: z.string().min(1).optional(),
};

const ALWAYS_LOAD_META = {
  'anthropic/alwaysLoad': true,
} as const;

const relationshipTypeSchema = z.enum(['blocked-by', 'blocks', 'related']);
const inventoryTaskStatusSchema = z.enum(['pending', 'in_progress', 'completed']);
const reviewStateSchema = z.enum(['none', 'review', 'needsFix', 'reviewed', 'approved']);
const inventoryKanbanColumnSchema = z.enum(['review', 'approved']);
const taskMutationActorSchema = z
  .string()
  .min(1)
  .describe('Your configured teammate name. Required for ownership and lifecycle enforcement.');
const DEFAULT_TASK_LIST_LIMIT = 50;
const MAX_TASK_LIST_LIMIT = 200;

function normalizeTaskListLimit(limit: number | undefined): number {
  if (limit == null) {
    return DEFAULT_TASK_LIST_LIMIT;
  }
  return Math.min(Math.max(1, Math.floor(limit)), MAX_TASK_LIST_LIMIT);
}

/** Allowed message source types for task_create_from_message provenance. Fail closed — only explicit user-originated sources. */
const USER_ORIGINATED_SOURCES = new Set(['user_sent']);

export function registerTaskTools(server: Pick<FastMCP, 'addTool'>) {
  server.addTool({
    name: 'task_create',
    description:
      "Create a team task. For task intents from a group user message, prefer task_create_from_message with the original messageId; otherwise pass the known groupChatId explicitly when applicable. Raw/headless calls do not inject a user actor or auto-start: owner without createdBy/from/startImmediately creates a pending task with no recorded actor, and assigning it to the lead suppresses the lead's self-notification. Tasks you create yourself (including as lead) pass createdBy with your own configured name. Use createdBy: 'user' only when acting for the user; for an immediate user-origin assignment add startImmediately: true. Always provide a stable idempotencyKey (or commandId UUID) and reuse it only when retrying the exact same request after timeout or response loss. Use a new key for every distinct task intent.",
    parameters: z.object({
      ...toolContextSchema,
      subject: z.string().min(1),
      groupChatId: z
        .uuid()
        .optional()
        .describe(
          'Optional same-team active group context. For a new associated task provide your configured non-user createdBy/from actor; association does not grant membership.'
        ),
      description: z.string().optional(),
      owner: z
        .string()
        .optional()
        .describe('Configured teammate to assign. An owner alone does not auto-start the task.'),
      createdBy: z
        .string()
        .optional()
        .describe(
          "Explicit creation actor and assignment-notification sender: your configured name. Use 'user' only when acting for the user."
        ),
      from: z
        .string()
        .optional()
        .describe('Legacy actor/sender alternative, used only when createdBy is omitted.'),
      blockedBy: z.array(z.string().min(1)).optional(),
      related: z.array(z.string().min(1)).optional(),
      prompt: z.string().optional(),
      descriptionTaskRefs: z.array(taskRefSchema).optional(),
      promptTaskRefs: z.array(taskRefSchema).optional(),
      startImmediately: z
        .boolean()
        .optional()
        .describe(
          'Opt in to in_progress when an owner is present. Omitted/false stays pending; blocked tasks stay pending.'
        ),
      commandId: z
        .string()
        .regex(CANONICAL_TASK_UUID_PATTERN, 'Must be a canonical task UUID (version 1-5)')
        .optional()
        .describe('Stable UUID for retrying the same task creation request.'),
      idempotencyKey: z
        .string()
        .trim()
        .min(1)
        .max(256)
        .optional()
        .describe('Stable retry key. Opaque keys are deterministically mapped to a command UUID.'),
    }),
    execute: async ({
      teamName,
      claudeDir,
      subject,
      groupChatId,
      description,
      owner,
      createdBy,
      from,
      blockedBy,
      related,
      prompt,
      descriptionTaskRefs,
      promptTaskRefs,
      startImmediately,
      commandId,
      idempotencyKey,
    }) => {
      assertConfiguredTeam(teamName, claudeDir);
      const controller = getController(teamName, claudeDir);
      const { taskBoard } = controller;
      const taskActor = resolveTaskCreationActor({ teamName, claudeDir, createdBy, from });
      const payload = buildCreateTaskPayload({
        subject,
        groupChatId,
        description,
        owner,
        ...taskActor,
        blockedBy,
        related,
        prompt,
        descriptionTaskRefs,
        promptTaskRefs,
        startImmediately,
      });
      const resolvedCommandId = resolveOptionalTaskCreateCommandId({
        teamName,
        commandId,
        idempotencyKey,
      });
      return await Promise.resolve(
        jsonTextContent(
          await createTaskWithOptionalIdempotency({
            taskBoard,
            teamName,
            operation: 'task.create',
            payload,
            commandId: resolvedCommandId,
            ...(groupChatId !== undefined
              ? {
                  admitCreate: () =>
                    assertTaskGroupAssociation({
                      teamName,
                      claudeDir,
                      groupChatId,
                      taskActor,
                      controller,
                    }),
                }
              : {}),
          })
        )
      );
    },
  });

  /*
   * task_create_from_message — creates a task from an exact persisted user message.
   *
   * This is NOT a heuristic "current context" resolver. It requires an exact messageId
   * that points to a persisted row in sentMessages.json or an inbox file.
   * Must reject relay copies, non-user sources, and ambiguous matches.
   * Must not auto-generate subject or infer importState from attachments.
   */
  server.addTool({
    name: 'task_create_from_message',
    description:
      'Create a task from a persisted user message. Always provide a stable requestKey for this exact task intent and reuse the same messageId + requestKey only on retry. Use a different requestKey to create another legitimate task from the same message. Original canonical user group messages infer groupChatId; new associated tasks require your configured non-user createdBy actor.',
    parameters: z.object({
      ...toolContextSchema,
      messageId: z.string().min(1),
      subject: z.string().min(1),
      groupChatId: z
        .uuid()
        .optional()
        .describe(
          'Optional same-team active group context. For a new associated task provide your configured non-user createdBy actor; association does not grant membership.'
        ),
      description: z.string().optional(),
      owner: z.string().optional(),
      createdBy: z.string().optional(),
      blockedBy: z.array(z.string().min(1)).optional(),
      related: z.array(z.string().min(1)).optional(),
      prompt: z.string().optional(),
      descriptionTaskRefs: z.array(taskRefSchema).optional(),
      promptTaskRefs: z.array(taskRefSchema).optional(),
      startImmediately: z.boolean().optional(),
      requestKey: z
        .string()
        .trim()
        .min(1)
        .max(256)
        .optional()
        .describe(
          'Stable discriminator for this task intent within the exact messageId. Reuse it only when retrying the same task creation request.'
        ),
    }),
    execute: async ({
      teamName,
      claudeDir,
      messageId,
      subject,
      groupChatId,
      description,
      owner,
      createdBy,
      blockedBy,
      related,
      prompt,
      descriptionTaskRefs,
      promptTaskRefs,
      startImmediately,
      requestKey,
    }) => {
      assertConfiguredTeam(teamName, claudeDir);
      const controller = getController(teamName, claudeDir);
      const { taskBoard } = controller;

      // 1. Lookup message by exact messageId
      let message: Record<string, unknown>;
      try {
        ({ message } = controller.messages.lookupMessage(messageId));
      } catch (error) {
        if (error instanceof Error && error.message.startsWith('Message not found:')) {
          throw new Error(
            `${error.message}. task_create_from_message only works with the explicit User MessageId shown in the relay prompt for a user_sent message. Do not use teammate inbox ids or guessed ids.`
          );
        }
        throw error;
      }

      // 2. Reject if message source is not user-originated
      const source = typeof message.source === 'string' ? message.source : '';
      if (!USER_ORIGINATED_SOURCES.has(source)) {
        throw new Error(
          `Message source "${source}" is not user-originated. task_create_from_message only accepts explicit user_sent messages from the relay prompt. For teammate, system, or cross-team messages, use task_create instead.`
        );
      }

      const associatedGroupChatId = resolveSourceGroupChatId(message, groupChatId);

      // 4. Build sanitized source snapshot
      const rawText = typeof message.text === 'string' ? message.text : '';
      const sanitizedText = stripAgentBlocksFn(rawText);

      const sourceMessage: Record<string, unknown> = {
        text: sanitizedText,
        from: typeof message.from === 'string' ? message.from : 'unknown',
        timestamp: typeof message.timestamp === 'string' ? message.timestamp : '',
        ...(source ? { source } : {}),
      };

      const attachments = sourceMessageAttachments(message);
      if (attachments.length) sourceMessage.attachments = attachments;
      const fileReferenceIds = sourceMessageAttachments({
        fileReferences: message.fileReferences,
      }).map((item) => item.id);
      if (fileReferenceIds.length) sourceMessage.fileReferenceIds = fileReferenceIds;

      // 5. Forward into canonical create-task path
      const taskActor = resolveTaskCreationActor({ teamName, claudeDir, createdBy });
      const payload = buildCreateTaskPayload({
        subject,
        groupChatId: associatedGroupChatId,
        description,
        owner,
        ...taskActor,
        blockedBy,
        related,
        prompt,
        descriptionTaskRefs,
        promptTaskRefs,
        startImmediately,
        sourceMessageId: messageId,
        sourceMessage,
      });
      const commandId = resolveMessageTaskCommandId({ teamName, messageId, requestKey });
      return await Promise.resolve(
        jsonTextContent(
          await createTaskWithOptionalIdempotency({
            taskBoard,
            teamName,
            operation: 'task.create_from_message',
            payload,
            commandId,
            ...(associatedGroupChatId !== undefined
              ? {
                  admitCreate: () =>
                    assertTaskGroupAssociation({
                      teamName,
                      claudeDir,
                      groupChatId: associatedGroupChatId,
                      taskActor,
                      controller,
                    }),
                }
              : {}),
          })
        )
      );
    },
  });

  server.addTool({
    name: 'task_get',
    description:
      'Get a task by id. Response includes:\n' +
      '- groupChatId: optional group context; fetch group_chat_list before proactive sends; association does not grant membership\n' +
      '- sourceMessage.attachments: from original user message (filePath = absolute path to file on disk, use Read tool to view)\n' +
      '- attachments: files attached to the task (filePath = absolute path, use Read tool to view)\n' +
      '- comments[].attachments: files on comments (filePath = absolute path, use Read tool to view)',
    parameters: z.object({
      ...toolContextSchema,
      taskId: z.string().min(1),
    }),
    execute: async ({ teamName, claudeDir, taskId }) => {
      assertConfiguredTeam(teamName, claudeDir);
      return await Promise.resolve(
        jsonTextContent(getController(teamName, claudeDir).taskBoard.getTask(taskId))
      );
    },
  });

  server.addTool({
    name: 'task_get_comment',
    description:
      'Get a single task comment by id. Returns the comment object and minimal task context (id, displayId, subject, status, owner).',
    parameters: z.object({
      ...toolContextSchema,
      taskId: z.string().min(1),
      commentId: z.string().min(1),
    }),
    execute: async ({ teamName, claudeDir, taskId, commentId }) => {
      assertConfiguredTeam(teamName, claudeDir);
      return await Promise.resolve(
        jsonTextContent(
          getController(teamName, claudeDir).taskBoard.getTaskComment(taskId, commentId)
        )
      );
    },
  });

  server.addTool({
    name: 'task_list',
    description:
      'List compact active task inventory/search rows for a team. Deleted tasks are excluded. Use it to browse, filter, and drill into inventory, not as a primary working queue. Defaults to 50 rows and caps at 200 rows; use filters or a smaller limit to narrow results. Supports stable conjunctive filters for owner, active status, reviewState, review overlay column, and task relationships.',
    parameters: z.object({
      ...toolContextSchema,
      owner: z.string().min(1).optional(),
      status: inventoryTaskStatusSchema.optional(),
      reviewState: reviewStateSchema.optional(),
      kanbanColumn: inventoryKanbanColumnSchema.optional(),
      relatedTo: z.string().min(1).optional(),
      blockedBy: z.string().min(1).optional(),
      limit: z.number().int().positive().optional(),
    }),
    execute: async ({
      teamName,
      claudeDir,
      owner,
      status,
      reviewState,
      kanbanColumn,
      relatedTo,
      blockedBy,
      limit,
    }) => {
      assertConfiguredTeam(teamName, claudeDir);
      return await Promise.resolve(
        jsonTextContent(
          getController(teamName, claudeDir).taskBoard.listTaskInventory({
            ...(owner ? { owner } : {}),
            ...(status ? { status } : {}),
            ...(reviewState ? { reviewState } : {}),
            ...(kanbanColumn ? { kanbanColumn } : {}),
            ...(relatedTo ? { relatedTo } : {}),
            ...(blockedBy ? { blockedBy } : {}),
            limit: normalizeTaskListLimit(limit),
          })
        )
      );
    },
  });

  server.addTool({
    name: 'task_set_status',
    description:
      'Set task work status. Open dependencies prevent in_progress/completed. Execution transitions require the current owner; lead override is limited to administrative transitions.',
    parameters: z.object({
      ...toolContextSchema,
      taskId: z.string().min(1),
      status: z.enum(['pending', 'in_progress', 'completed', 'deleted']),
      actor: taskMutationActorSchema,
    }),
    execute: async ({ teamName, claudeDir, taskId, status, actor }) => {
      assertConfiguredTeam(teamName, claudeDir);
      return await Promise.resolve(
        jsonTextContent(
          slimTask(
            getController(teamName, claudeDir).taskBoard.setTaskStatus(
              taskId,
              status,
              actor
            ) as Record<string, unknown>
          )
        )
      );
    },
  });

  server.addTool({
    name: 'task_restore',
    description:
      'Restore a deleted task back to pending work state as its current owner or the team lead',
    parameters: z.object({
      ...toolContextSchema,
      taskId: z.string().min(1),
      actor: taskMutationActorSchema,
    }),
    execute: async ({ teamName, claudeDir, taskId, actor }) => {
      assertConfiguredTeam(teamName, claudeDir);
      return await Promise.resolve(
        jsonTextContent(
          slimTask(
            getController(teamName, claudeDir).taskBoard.restoreTask(taskId, actor) as Record<
              string,
              unknown
            >
          )
        )
      );
    },
  });

  server.addTool({
    name: 'task_start',
    description:
      'Mark task as in progress. Only the current owner may start it. Open dependencies prevent starting.',
    parameters: z.object({
      ...toolContextSchema,
      taskId: z.string().min(1),
      actor: taskMutationActorSchema,
    }),
    execute: async ({ teamName, claudeDir, taskId, actor }) => {
      assertConfiguredTeam(teamName, claudeDir);
      return await Promise.resolve(
        jsonTextContent(
          slimTask(
            getController(teamName, claudeDir).taskBoard.startTask(taskId, actor) as Record<
              string,
              unknown
            >
          )
        )
      );
    },
  });

  server.addTool({
    name: 'task_complete',
    description:
      'Mark task as completed. Only the current owner may complete it. Open dependencies prevent completion.',
    parameters: z.object({
      ...toolContextSchema,
      taskId: z.string().min(1),
      actor: taskMutationActorSchema,
    }),
    execute: async ({ teamName, claudeDir, taskId, actor }) => {
      assertConfiguredTeam(teamName, claudeDir);
      return await Promise.resolve(
        jsonTextContent(
          slimTask(
            getController(teamName, claudeDir).taskBoard.completeTask(taskId, actor) as Record<
              string,
              unknown
            >
          )
        )
      );
    },
  });

  server.addTool({
    name: 'task_set_owner',
    description:
      'Assign, reassign, or clear task owner. Lead may reassign any task; current owner may hand off; other members may only self-claim an unassigned task.',
    parameters: z.object({
      ...toolContextSchema,
      taskId: z.string().min(1),
      owner: z.string().nullable(),
      actor: taskMutationActorSchema,
    }),
    execute: async ({ teamName, claudeDir, taskId, owner, actor }) => {
      assertConfiguredTeam(teamName, claudeDir);
      return await Promise.resolve(
        jsonTextContent(
          slimTask(
            getController(teamName, claudeDir).taskBoard.setTaskOwner(
              taskId,
              owner,
              actor
            ) as Record<string, unknown>
          )
        )
      );
    },
  });

  server.addTool({
    name: 'task_add_comment',
    description:
      'Add task comment. from is required and must be your configured teammate name; user/system are reserved for app-owned writes.',
    parameters: z.object({
      ...toolContextSchema,
      taskId: z.string().min(1),
      text: z.string().min(1),
      from: z.string().min(1),
      taskRefs: z.array(taskRefSchema).optional(),
    }),
    execute: async ({ teamName, claudeDir, taskId, text, from, taskRefs }) => {
      assertConfiguredTeam(teamName, claudeDir);
      const result = getController(teamName, claudeDir).taskBoard.addTaskComment(taskId, {
        text,
        ...(from ? { from } : {}),
        ...(taskRefs?.length ? { taskRefs } : {}),
      }) as Record<string, unknown>;
      const payload = taskWriteResult(result);
      const protocolInstruction = buildCommentCompletionInstruction(payload);
      return await Promise.resolve(
        jsonTextContent(protocolInstruction ? { ...payload, protocolInstruction } : payload)
      );
    },
  });

  server.addTool({
    name: 'task_attach_file',
    description:
      'Attach a file to a task. Returns attachment metadata with filePath for future access via Read tool.',
    parameters: z.object({
      ...toolContextSchema,
      taskId: z.string().min(1),
      filePath: z.string().min(1),
      mode: z.enum(['copy', 'link']).optional(),
      filename: z.string().optional(),
      mimeType: z.string().optional(),
      noFallback: z.boolean().optional(),
    }),
    execute: async ({
      teamName,
      claudeDir,
      taskId,
      filePath,
      mode,
      filename,
      mimeType,
      noFallback,
    }) => {
      assertConfiguredTeam(teamName, claudeDir);
      return await Promise.resolve(
        jsonTextContent(
          taskWriteResult(
            getController(teamName, claudeDir).taskBoard.attachTaskFile(taskId, {
              file: filePath,
              ...(mode ? { mode } : {}),
              ...(filename ? { filename } : {}),
              ...(mimeType ? { 'mime-type': mimeType } : {}),
              ...(noFallback ? { 'no-fallback': true } : {}),
            }) as Record<string, unknown>
          )
        )
      );
    },
  });

  server.addTool({
    name: 'task_attach_comment_file',
    description:
      'Attach a file to a task comment. Returns attachment metadata with filePath for future access via Read tool.',
    parameters: z.object({
      ...toolContextSchema,
      taskId: z.string().min(1),
      commentId: z.string().min(1),
      filePath: z.string().min(1),
      mode: z.enum(['copy', 'link']).optional(),
      filename: z.string().optional(),
      mimeType: z.string().optional(),
      noFallback: z.boolean().optional(),
    }),
    execute: async ({
      teamName,
      claudeDir,
      taskId,
      commentId,
      filePath,
      mode,
      filename,
      mimeType,
      noFallback,
    }) => {
      assertConfiguredTeam(teamName, claudeDir);
      return await Promise.resolve(
        jsonTextContent(
          taskWriteResult(
            getController(teamName, claudeDir).taskBoard.attachCommentFile(taskId, commentId, {
              file: filePath,
              ...(mode ? { mode } : {}),
              ...(filename ? { filename } : {}),
              ...(mimeType ? { 'mime-type': mimeType } : {}),
              ...(noFallback ? { 'no-fallback': true } : {}),
            }) as Record<string, unknown>
          )
        )
      );
    },
  });

  server.addTool({
    name: 'task_set_clarification',
    description:
      'Set or clear task clarification state. The team lead can provide a questionSet with value user to display one or more questions in Attention. Use replaceRequestId to explicitly open a new round for the same questions or replace an open round.',
    parameters: z.object({
      ...toolContextSchema,
      taskId: z.string().min(1),
      value: z.enum(['lead', 'user', 'clear']),
      questionSet: z
        .object({
          from: z.string().trim().min(1).max(128),
          purpose: z.string().trim().max(400).optional(),
          replaceRequestId: z.uuid().optional(),
          questions: z
            .array(
              z.object({
                prompt: z.string().trim().min(1).max(400),
                required: z.boolean().optional(),
              })
            )
            .min(1)
            .max(12),
        })
        .optional(),
    }),
    execute: async ({ teamName, claudeDir, taskId, value, questionSet }) => {
      assertConfiguredTeam(teamName, claudeDir);
      return await Promise.resolve(
        jsonTextContent(
          slimTask(
            getController(teamName, claudeDir).taskBoard.setNeedsClarification(
              taskId,
              value === 'clear' ? null : value,
              questionSet
            ) as Record<string, unknown>
          )
        )
      );
    },
  });

  server.addTool({
    name: 'task_link',
    description: 'Link tasks by blockedBy, blocks, or related relationship',
    parameters: z.object({
      ...toolContextSchema,
      taskId: z.string().min(1),
      targetId: z.string().min(1),
      relationship: relationshipTypeSchema,
    }),
    execute: async ({ teamName, claudeDir, taskId, targetId, relationship }) => {
      assertConfiguredTeam(teamName, claudeDir);
      return await Promise.resolve(
        jsonTextContent(
          slimTask(
            getController(teamName, claudeDir).taskBoard.linkTask(
              taskId,
              targetId,
              relationship
            ) as Record<string, unknown>
          )
        )
      );
    },
  });

  server.addTool({
    name: 'task_unlink',
    description: 'Remove task relationship link',
    parameters: z.object({
      ...toolContextSchema,
      taskId: z.string().min(1),
      targetId: z.string().min(1),
      relationship: relationshipTypeSchema,
    }),
    execute: async ({ teamName, claudeDir, taskId, targetId, relationship }) => {
      assertConfiguredTeam(teamName, claudeDir);
      return await Promise.resolve(
        jsonTextContent(
          slimTask(
            getController(teamName, claudeDir).taskBoard.unlinkTask(
              taskId,
              targetId,
              relationship
            ) as Record<string, unknown>
          )
        )
      );
    },
  });

  server.addTool({
    name: 'member_briefing',
    description: 'Get bootstrap briefing for a team member',
    _meta: ALWAYS_LOAD_META,
    parameters: z.object({
      ...toolContextSchema,
      memberName: z.string().min(1),
      runtimeProvider: z.enum(['native', 'opencode', 'codex']).optional(),
      includeActiveProcesses: z.boolean().optional(),
    }),
    execute: async ({
      teamName,
      claudeDir,
      memberName,
      runtimeProvider,
      includeActiveProcesses,
    }) => {
      assertConfiguredTeam(teamName, claudeDir);
      return {
        content: [
          {
            type: 'text' as const,
            text: await getController(teamName, claudeDir).taskBoard.memberBriefing(memberName, {
              ...(runtimeProvider ? { runtimeProvider } : {}),
              ...(includeActiveProcesses !== undefined ? { includeActiveProcesses } : {}),
            }),
          },
        ],
      };
    },
  });

  server.addTool({
    name: 'task_briefing',
    description: 'Get formatted task briefing for a member',
    parameters: z.object({
      ...toolContextSchema,
      memberName: z.string().min(1),
    }),
    execute: async ({ teamName, claudeDir, memberName }) => {
      assertConfiguredTeam(teamName, claudeDir);
      return {
        content: [
          {
            type: 'text' as const,
            text: await getController(teamName, claudeDir).taskBoard.taskBriefing(memberName),
          },
        ],
      };
    },
  });
}
