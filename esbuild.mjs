import esbuild from 'esbuild';

const shared = { bundle: true, sourcemap: true, logLevel: 'info' };

await esbuild.build({
  ...shared,
  entryPoints: ['src/extension.ts'],
  platform: 'node',
  format: 'cjs',
  target: ['node18'],
  outfile: 'dist/extension.js',
  external: ['vscode'],
});

await esbuild.build({
  ...shared,
  entryPoints: ['src/ui/webview/index.tsx'],
  platform: 'browser',
  format: 'iife',
  target: ['es2020'],
  jsx: 'automatic',
  jsxImportSource: 'preact',
  outfile: 'dist/webview.js',
  loader: { '.css': 'css' },
});
