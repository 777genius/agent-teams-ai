import path from 'node:path';

export const TEST_CONTEXT_ID = 'TEST-pr-monitor-isolated-context';

/** Test-bundle registration only; the real registry, IPC, epoch and authorization remain intact. */
export function contextFixturePlugin(root: string): string {
  const registration = `
  const prMonitorTestContext = new ServiceContext({
    id: ${JSON.stringify(TEST_CONTEXT_ID)}, type: 'local',
    fsProvider: new LocalFileSystemProvider(),
    projectsDir: ${JSON.stringify(path.join(root, 'projects'))},
    todosDir: ${JSON.stringify(path.join(root, 'todos'))},
  });
  contextRegistry.registerContext(prMonitorTestContext);
  prMonitorTestContext.startCacheOnly();`;
  return `{name:'pr-monitor-test-context-registration',enforce:'pre',transform(source,id){
    if(!id.replaceAll('\\\\','/').endsWith('/src/main/index.ts'))return;
    const marker='contextRegistry.registerContext(localContext);';
    if(source.split(marker).length!==2)throw new Error('Test-context registration marker changed');
    return source.replace(marker,marker+${JSON.stringify(registration)});
  }}`;
}
