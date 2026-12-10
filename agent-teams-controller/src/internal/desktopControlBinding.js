const path = require('path');

function mismatch(detail) {
  const error = new Error(`APP_CONTEXT_MISMATCH: ${detail}`);
  error.code = 'APP_CONTEXT_MISMATCH';
  return error;
}

function assertConnectionContext(value) {
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    typeof value.appInstanceId !== 'string' ||
    !value.appInstanceId.trim() ||
    typeof value.dataRootFingerprint !== 'string' ||
    !value.dataRootFingerprint.trim() ||
    !Number.isSafeInteger(value.connectionGeneration) ||
    value.connectionGeneration < 1
  ) {
    throw mismatch(
      'expectedContext must contain appInstanceId, dataRootFingerprint and connectionGeneration'
    );
  }
  return Object.freeze({
    appInstanceId: value.appInstanceId,
    dataRootFingerprint: value.dataRootFingerprint,
    connectionGeneration: value.connectionGeneration,
  });
}

function readBinding() {
  const controlUrl = process.env.AGENT_TEAMS_BOUND_CONTROL_URL;
  const rawContext = process.env.AGENT_TEAMS_BOUND_CONTEXT_JSON;
  const backendOwner = process.env.AGENT_TEAMS_MCP_BACKEND_OWNER;
  const bridge = process.env.AGENT_TEAMS_MCP_BRIDGE_TOKEN;
  if (controlUrl === undefined && rawContext === undefined) {
    if (backendOwner !== undefined || bridge !== undefined)
      throw mismatch('private backend owner requires the original desktop binding');
    return null;
  }
  try {
    const url = new URL(controlUrl);
    const claudeDir = process.env.AGENT_TEAMS_MCP_CLAUDE_DIR;
    if (
      url.protocol !== 'http:' ||
      !['127.0.0.1', '[::1]', 'localhost'].includes(url.hostname) ||
      !url.port ||
      url.username ||
      url.password ||
      url.pathname !== '/' ||
      url.search ||
      url.hash ||
      controlUrl !== url.origin ||
      !claudeDir ||
      !path.isAbsolute(claudeDir)
    ) {
      throw mismatch('invalid desktop control binding');
    }
    const context = assertConnectionContext(JSON.parse(rawContext));
    if (backendOwner !== undefined && backendOwner !== 'host' && backendOwner !== 'legacy')
      throw mismatch('invalid captured desktop backend owner');
    if (
      (bridge !== undefined && (!/^[\w-]{43}$/.test(bridge) || backendOwner !== 'host')) ||
      (backendOwner === 'host' && bridge === undefined)
    )
      throw mismatch('invalid private desktop bridge');
    return Object.freeze({
      controlUrl,
      claudeDir: path.resolve(claudeDir),
      context,
      backendOwner,
      headers: Object.freeze({
        'x-agent-teams-app-context': JSON.stringify(context),
        ...(bridge ? { 'x-agent-teams-mcp-bridge': bridge } : {}),
      }),
    });
  } catch (error) {
    if (error.code === 'APP_CONTEXT_MISMATCH') throw error;
    throw mismatch('invalid desktop control binding');
  }
}

// Capture once: later env changes cannot retarget an app-owned child.
const binding = readBinding();

function boundControllerOptions(options = {}) {
  if (!binding) return options;
  if (
    options.claudeDir !== undefined &&
    (typeof options.claudeDir !== 'string' || path.resolve(options.claudeDir) !== binding.claudeDir)
  ) {
    throw mismatch('claudeDir differs from desktop binding');
  }
  return { ...options, claudeDir: binding.claudeDir };
}

function boundControlBaseUrls(context, flags = {}) {
  if (!binding) return null;
  boundControllerOptions(context);
  for (const field of ['controlUrl', 'control-url']) {
    if (flags[field] !== undefined && flags[field] !== binding.controlUrl) {
      throw mismatch('controlUrl differs from desktop binding');
    }
  }
  return [binding.controlUrl];
}

function boundRequestOptions(baseUrl) {
  if (!binding) return {};
  if (baseUrl !== binding.controlUrl) throw mismatch('request URL differs from desktop binding');
  return { headers: binding.headers, redirect: 'error' };
}

function assertConnectionExpectation(flags) {
  const expected = assertConnectionContext(flags.expectedContext);
  if (binding && Object.keys(expected).some((key) => expected[key] !== binding.context[key])) {
    throw mismatch('expectedContext differs from desktop binding');
  }
}

function assertManagementExpectation(flags) {
  const expected = assertConnectionContext(flags.expectedContext);
  if (binding && Object.keys(expected).some((key) => expected[key] !== binding.context[key])) {
    throw mismatch('expectedContext differs from desktop binding');
  }
  if (typeof flags.expectedRevision !== 'string' || !flags.expectedRevision.trim()) {
    throw new Error('expectedRevision from a fresh team_get is required');
  }
}

function assertDraftExpectation(flags) {
  if (flags.runtimeSelectionVersion === undefined) return;
  if (flags.runtimeSelectionVersion !== 1) throw new Error('UNSUPPORTED_RUNTIME_SELECTION_VERSION');
  const expected = assertConnectionContext(flags.expectedContext);
  if (binding && Object.keys(expected).some((key) => expected[key] !== binding.context[key])) {
    throw mismatch('expectedContext differs from desktop binding');
  }
}

module.exports = {
  boundControllerOptions,
  boundControlBaseUrls,
  boundRequestOptions,
  assertDraftExpectation,
  assertConnectionExpectation,
  assertManagementExpectation,
  isDesktopBound: () => binding !== null,
  hasDesktopMcpBridge: () => Boolean(binding?.headers['x-agent-teams-mcp-bridge']),
  getDesktopMcpBackendOwner: () => binding?.backendOwner,
};
