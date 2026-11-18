// tsc does not copy .mjs files: copy the bundled llm-prices table into dist.
import { cpSync } from 'node:fs';
cpSync('src/vendor', 'dist/vendor', { recursive: true });
