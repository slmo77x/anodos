const { getDefaultConfig } = require('expo/metro-config');
const path = require('path');

const projectRoot = __dirname;
const monorepoRoot = path.resolve(projectRoot, '../..');

const config = getDefaultConfig(projectRoot);

config.watchFolders = [monorepoRoot];
if (process.env.ANODOS_LIVING_DISTRIBUTION === '1') config.maxWorkers = 2;
config.resolver.nodeModulesPaths = [
  path.resolve(projectRoot, 'node_modules'),
  path.resolve(monorepoRoot, 'node_modules'),
];
config.resolver.unstable_enablePackageExports = true;

// Resolve TypeScript ESM relative `.js` imports (e.g. `./recommender.js` -> `./recommender.ts`)
// inside shared monorepo packages cleanly across Android, iOS, and Web Metro builds.
const defaultResolveRequest = config.resolver.resolveRequest;
config.resolver.resolveRequest = (context, moduleName, platform) => {
  if (moduleName.startsWith('.') && moduleName.endsWith('.js')) {
    const tsCandidate = moduleName.slice(0, -3);
    try {
      return context.resolveRequest(context, tsCandidate, platform);
    } catch {
      // Fall through to standard resolution if an actual .js file exists
    }
  }
  if (defaultResolveRequest) {
    return defaultResolveRequest(context, moduleName, platform);
  }
  return context.resolveRequest(context, moduleName, platform);
};

module.exports = config;
