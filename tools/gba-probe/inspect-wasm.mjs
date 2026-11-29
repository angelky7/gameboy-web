// Inspect a .wasm module's exports/imports without instantiating it.
//   node build/gba-probe/inspect.mjs [path]
import fs from 'node:fs';

const file = process.argv[2] || 'build/gba-probe/boya_wasm_bg.wasm';
const buf = fs.readFileSync(file);
const mod = new WebAssembly.Module(buf);

const exports_ = WebAssembly.Module.exports(mod);
console.log(`file: ${file} (${buf.length} bytes)`);
console.log(`exports: ${exports_.length}`);
for (const e of exports_) console.log(`  ${e.kind.padEnd(8)} ${e.name}`);

const imports = WebAssembly.Module.imports(mod);
console.log(`imports: ${imports.length}`);
const byModule = {};
for (const i of imports) {
  (byModule[i.module] ||= []).push(`${i.kind}:${i.name}`);
}
for (const [name, list] of Object.entries(byModule)) {
  console.log(`  from ${name}: ${list.length}`);
  for (const item of list.slice(0, 12)) console.log(`    ${item}`);
}