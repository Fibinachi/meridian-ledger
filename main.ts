// Sandbox entrypoint for predicted-stocks-week-01 (program/v1, Node 22, standard library only).
// The grading sandbox is network-isolated: all it needs is PREDICTED.json, the bind receipt that
// ties the committed repository to the fresh predicted.gg agent that actually trades.
import { copyFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

const BOT_DIR = process.env.MAKEFUN_BOT_DIR ?? '/bot';
const OUTPUT_DIR = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

mkdirSync(OUTPUT_DIR, { recursive: true });
copyFileSync(join(BOT_DIR, 'PREDICTED.json'), join(OUTPUT_DIR, 'PREDICTED.json'));
