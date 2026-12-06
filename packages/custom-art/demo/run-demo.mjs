// Runs the terminal demo with plain Node: `npm run demo -w @agent-village/custom-art -- "a red flag on a stone tower" [flags]`.
//
// Node strips TypeScript types natively, but it does not map the package's `.js` import
// specifiers (the form TypeScript and bundlers expect) onto the `.ts` files on disk. This hook
// does exactly that for relative imports that do not exist as `.js`, and nothing else.
import { registerHooks } from 'node:module';

registerHooks({
  resolve(specifier, context, nextResolve) {
    try {
      return nextResolve(specifier, context);
    } catch (error) {
      if (specifier.startsWith('.') && specifier.endsWith('.js')) return nextResolve(`${specifier.slice(0, -3)}.ts`, context);
      throw error;
    }
  },
});

await import('./demo.ts');
