const controller = require('./controller.js');
const mcpToolCatalog = require('./mcpToolCatalog.js');

module.exports = {
  ...controller,
  createAppRoutingClient: require('./internal/appRoutingClient.js').createAppRoutingClient,
  getDesktopMcpBackendOwner: require('./internal/desktopControlBinding.js').getDesktopMcpBackendOwner,
  buildTaskCommentForwardNotificationText: require('./internal/taskCommentNotification.js').buildTaskCommentForwardNotificationText,
  validateKanbanSafetyState: require('./internal/kanbanStore.js').validateSafetyState,
  ...mcpToolCatalog,
};
