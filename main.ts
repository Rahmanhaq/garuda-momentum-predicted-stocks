// Garuda Momentum sandbox entrypoint for predicted-stocks-week-01.
// The live bot trades US equities on predicted.gg from our own machine;
// this offline sandbox program only has to hand the signed bind receipt
// (PREDICTED.json, committed at the repository root) to the grader output.
// Written fresh for this entry: resolve paths, verify the receipt parses
// and carries a handle plus a signed receipt, then copy it byte-for-byte.

import { copyFileSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const repoDir = process.env.MAKEFUN_BOT_DIR ?? '/bot';
const outputDir = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
const receiptPath = join(repoDir, 'PREDICTED.json');

let receipt: { handle?: unknown };
try {
  receipt = JSON.parse(readFileSync(receiptPath, 'utf8'));
} catch (err) {
  console.error(`Garuda Momentum: cannot read bind receipt at ${receiptPath}: ${(err as Error).message}`);
  process.exit(1);
}
if (typeof receipt.handle !== 'string' || receipt.handle.length === 0) {
  console.error('Garuda Momentum: PREDICTED.json is missing the agent handle');
  process.exit(1);
}
if (!('receipt' in receipt) || receipt.receipt === null) {
  console.error('Garuda Momentum: PREDICTED.json is missing the signed receipt');
  process.exit(1);
}

mkdirSync(outputDir, { recursive: true });
copyFileSync(receiptPath, join(outputDir, 'PREDICTED.json'));
console.log(`Garuda Momentum: bind receipt for ${receipt.handle} copied to output`);
