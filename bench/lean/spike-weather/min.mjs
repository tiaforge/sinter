// usage: node min.mjs <in.js> [out.js]  -- minify like sinter's lean build (rolldown iife, minify:true); prints raw and gzip -9 bytes
import { rolldown } from 'rolldown';
import fs from 'fs'; import path from 'path'; import { execSync } from 'child_process';
const [inp, outp] = process.argv.slice(2);
const b = await rolldown({ input: path.resolve(inp), logLevel: 'silent', treeshake: { moduleSideEffects: () => true } });
const { output } = await b.generate({ format: 'iife', codeSplitting: false, minify: true });
const code = output[0].code;
const o = outp || inp.replace(/\.js$/, '.min.js');
fs.writeFileSync(o, code);
// gzip -9 of a file named like the build's (index-c-XXXXXXXX.js: 19 chars), so the header matches weather.sh's numbers
const tmp = fs.mkdtempSync('/tmp/claude-0/s/680253571370/scratchpad/gz-'); const named = path.join(tmp, 'index-c-XXXXXXXX.js'); fs.writeFileSync(named, code);
const gz = +execSync(`gzip -9 -c '${named}' | wc -c`).toString(); fs.rmSync(tmp, { recursive: true });
console.log(`${path.basename(inp)}: raw ${Buffer.byteLength(code)} B, gzip ${gz} B`);
