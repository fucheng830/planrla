#!/usr/bin/env node
import { realpath } from 'node:fs/promises';
import { performance } from 'node:perf_hooks';
import { scanMarkdownTree } from '../server/utils/markdownTree.js';

const input = process.argv[2];
if (!input) { console.error('Usage: node scripts/benchmark-markdown-tree.mjs <project-directory>'); process.exit(2); }
const root = await realpath(input);
const start = performance.now();
const tree = await scanMarkdownTree(root, root, 0);
const elapsedMs = performance.now() - start;
const countFiles = (nodes) => nodes.reduce((count, node) => count + (node.type === 'file' ? 1 : countFiles(node.children ?? [])), 0);
const files = countFiles(tree);
const bytes = Buffer.byteLength(JSON.stringify(tree));
console.log(`scanMarkdownTree: ${elapsedMs.toFixed(0)} ms; ${files} files; ${(bytes / 1024 / 1024).toFixed(2)} MiB JSON`);
if (elapsedMs >= 3000) { console.error('Performance target missed: expected scan time < 3000 ms.'); process.exitCode = 1; }
