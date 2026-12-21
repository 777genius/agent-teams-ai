// React DevTools must register before any module initializes react-dom.
if (import.meta.env.DEV && import.meta.env.VITE_AGENT_TEAMS_REACT_DEBUG === '1') {
  await import('react-devtools-cdt-mcp/register');
}

await import('./main');
