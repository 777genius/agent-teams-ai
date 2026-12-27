const {
  boundControllerOptions,
  isDesktopBound,
  hasDesktopMcpBridge,
  getDesktopMcpBackendOwner,
} = require('./desktopControlBinding.js');
const { getClaudeDir } = require('./runtimeHelpers.js');
const { getBoardTarget, invokeBoardTool } = require('./appRouting.js');

/** Opaque Host handles are transport selectors, never filesystem team directories. */
function createAppRoutingClient(options) {
  const captured = boundControllerOptions(options);
  if (
    typeof captured.teamName !== 'string' ||
    !captured.teamName ||
    captured.teamName.length > 4096 ||
    captured.teamName.includes('\0')
  ) {
    throw new Error('Invalid board team selector');
  }
  const context = Object.freeze({
    teamName: captured.teamName,
    claudeDir: getClaudeDir({ claudeDir: captured.claudeDir }),
  });
  return Object.freeze({
    desktopBound: isDesktopBound(),
    mcpBridgeBound: hasDesktopMcpBridge(),
    backendOwner: getDesktopMcpBackendOwner(),
    getBoardTarget: (projectPath) => getBoardTarget(context, projectPath),
    invokeBoardTool: (input) => invokeBoardTool(context, input),
  });
}

module.exports = { createAppRoutingClient };
