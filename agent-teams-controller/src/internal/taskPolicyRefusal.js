/**
 * A deliberate, caller-facing task-board refusal. Its message explains how to correct the
 * command and never carries storage paths; hosts may show only errors with this code.
 */
const TASK_POLICY_REFUSAL_CODE = 'TASK_POLICY_REFUSAL';

class TaskPolicyRefusal extends Error {
  constructor(message) {
    super(message);
    this.code = TASK_POLICY_REFUSAL_CODE;
  }
}

module.exports = { TaskPolicyRefusal, TASK_POLICY_REFUSAL_CODE };
