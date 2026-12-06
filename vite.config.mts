import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { builtinModules } from 'node:module';
import { join } from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import viteZipPack from 'unplugin-zip-pack/vite';

const root = import.meta.dirname;
const outRoot = join(root, 'dist');
const external = ['electron', /^node:/, ...builtinModules];

function emitDistManifest(): Plugin {
  return {
    name: 'emit-dist-manifest',
    writeBundle() {
      const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
      delete pkg.devDependencies;
      delete pkg.scripts;
      delete pkg.type;
      delete pkg.pnpm;
      pkg.version = process.env.RELEASE_VERSION?.trim().replace(/^v/, '') || pkg.version;
      mkdirSync(outRoot, { recursive: true });
      writeFileSync(join(outRoot, 'package.json'), `${JSON.stringify(pkg, null, 2)}\n`);
      for (const file of ['LICENSE', 'README.md']) {
        copyFileSync(join(root, file), join(outRoot, file));
      }
    },
  };
}

export default defineConfig(({ mode }) => {
  const isRenderer = mode === 'renderer';
  const pkgName = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).name as string;

  return {
    root,
    plugins: isRenderer
      ? [
          emitDistManifest(),
          viteZipPack({
            in: outRoot,
            out: join(root, `${pkgName}.zip`),
          }),
        ]
      : [],
    build: {
      minify: true,
      emptyOutDir: true,
      ...(mode === 'main' && { target: 'node22' }),
      outDir: join(outRoot, mode),
      lib: {
        entry: join(root, 'src', mode, 'index.ts'),
        formats: [isRenderer ? 'iife' : 'cjs'],
        name: 'qwqntQimgBed',
        fileName: () => 'index.js',
      },
      rollupOptions: {
        external,
        output: { entryFileNames: 'index.js' },
      },
    },
  };
});
