import { existsSync } from 'node:fs';
import { registerHooks } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

function resolveWithTs(absBase) {
  if (existsSync(absBase)) return pathToFileURL(absBase).href;
  for (const ext of ['.ts', '.tsx', '.mjs', '.js']) {
    if (existsSync(absBase + ext)) return pathToFileURL(absBase + ext).href;
  }
  if (absBase.endsWith('.js')) {
    const asTs = absBase.slice(0, -3) + '.ts';
    if (existsSync(asTs)) return pathToFileURL(asTs).href;
  }
  return null;
}

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.startsWith('@server/')) {
      const target = resolveWithTs(path.join(rootDir, 'server', specifier.slice('@server/'.length)));
      if (target) return { url: target, shortCircuit: true };
    }
    if (specifier.startsWith('@/')) {
      const target = resolveWithTs(path.join(rootDir, 'src', specifier.slice('@/'.length)));
      if (target) return { url: target, shortCircuit: true };
    }
    if (specifier.startsWith('.') && specifier.endsWith('.js') && context.parentURL?.includes('/server/')) {
      try {
        return nextResolve(specifier, context);
      } catch {
        return nextResolve(specifier.slice(0, -3) + '.ts', context);
      }
    }
    return nextResolve(specifier, context);
  },
});
