// Shared TEST-only Windows native toolchain discovery and build selection.
export const windowsBuildDiscoveryKeys = Object.freeze([
  'programdata', 'allusersprofile', 'systemdrive', 'vsinstalldir', 'vcinstalldir',
  'vctoolsinstalldir', 'vctoolsversion', 'visualstudioversion', 'windowssdkdir',
  'windowssdkversion', 'windowssdkbinpath', 'windowssdkverbinpath', 'windowssdklibversion',
  'universalcrtsdkdir', 'ucrtversion', 'include', 'lib', 'libpath',
  'vs170comntools', 'vs180comntools', 'vscmd_arg_host_arch', 'vscmd_arg_tgt_arch',
  'cmake_generator',
]);

export const windowsNativeToolchainKeys = Object.freeze([
  ...windowsBuildDiscoveryKeys,
  'programfiles', 'programfiles(x86)', 'programw6432', 'commonprogramfiles',
  'commonprogramfiles(x86)', 'commonprogramw6432', 'psmodulepath',
]);

export function windowsNativeToolchainEnvironment(inherited = process.env) {
  const allowed = new Set(windowsNativeToolchainKeys);
  return Object.fromEntries(Object.entries(inherited).filter(([key]) => allowed.has(key.toLowerCase())));
}
