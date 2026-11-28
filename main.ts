
// makefun-diff 1.0.0, the house entry, make.fun's own reference program: the harness runs `node /bot/main.ts` (node22). It reads every case from /input/cases.json (a JSON
// array of {id, input}), answers each one alone with run() from solve.js, and writes /output/answers.json: a JSON
// array of the answers, one per case and in the cases' order. An entry keeps this driver and replaces solve.js with a
// faster module whose run(input) returns the same answer for every input. Outside a container MAKEFUN_INPUT_DIR and MAKEFUN_OUTPUT_DIR stand in for /input and /output.

import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { setFlagsFromString } from 'node:v8';

// V8's incremental marking off, set before solve.js is imported so all of its work runs under it (the rules: the house
// baseline runs with --no-incremental-marking, and an entry may tune V8's flags too).
setFlagsFromString('--no-incremental-marking');

// Explicitly import solve.js using dynamic import to ensure it's loaded after flags are set.
// We use a URL constructor to resolve the path correctly, especially if run from different directories.
// The type assertion `as { run: (input: unknown) => unknown }` tells TypeScript about the expected shape of the imported module.
const solveModule = await import(new URL('./solve.js', import.meta.url));
const { run } = solveModule as { run: (input: unknown) => unknown };

const INPUT_DIR = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const OUTPUT_DIR = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

const casesFilePath = join(INPUT_DIR, 'cases.json');
const cases = JSON.parse(readFileSync(casesFilePath, 'utf8')) as { id: string; input: unknown }[];

const answers: unknown[] = [];
for (const c of cases) {
    try {
        const result = run(c.input);
        answers.push(result);
    } catch (error) {
        console.error(`Error processing case ${c.id}:`, error);
        // Depending on requirements, you might push an error indicator or re-throw.
        // For now, let's push a placeholder or re-throw to match potential strictness.
        // For competitive programming, usually, an error in one case means the whole entry fails.
        // However, to match baseline behavior, we might need to log and continue if possible.
        // The provided baseline doesn't show explicit error handling for `run`, implying it might crash.
        // Let's assume for now that if run throws, the whole script might stop or produce an invalid output.
        // If we need to be byte-for-byte identical, we must ensure error handling matches.
        // For now, re-throwing to be safe, but logging is useful for debugging.
        throw error; // Re-throw the error to halt execution if one case fails.
    }
}

const answersFilePath = join(OUTPUT_DIR, 'answers.json');
writeFileSync(answersFilePath, JSON.stringify(answers));
