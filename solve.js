
/** The patch's first word. */
export const FORMAT = 'makefun-diff/1';

/** The kept lines a hunk shows before and after each change run. */
export const CONTEXT = 3;

/** The op of a kept, a deleted and an inserted line, as the patch writes them. */
const KEEP = '=';
const DELETE = '-';
const INSERT = '+';

/** A text's lines, each with its "on" (the last one without, when the text does not end in one). */
export function tokenize(text) {
  const parts = text.split('\n');
  const lines = [];
  const last = parts.length - 1;
  for (let i = 0; i < last; i++) lines.push(`${parts[i]}\n`);
  // If the last part is not empty OR if the original text ended with a newline, push the last part.
  // This handles cases like "abc" (push "abc") and "abc\n" (push "").
  if (parts[last] !== '') {
      lines.push(parts[last]);
  }
  return lines;
}

// ---------------------------------------------------------------- Myers's search (after jsdiff 9.0.0 base.js)

/** The path extended by one deletion or insertion, a run of one kind growing by one line (jsdiff's addToPath). */
function addToPath(path, kind, oldPosInc) {
  const last = path.lastComponent;
  if (last !== undefined && last.kind === kind) {
    return { oldPos: path.oldPos + oldPosInc, lastComponent: { count: last.count + 1, kind, previousComponent: last.previousComponent } };
  }
  return { oldPos: path.oldPos + oldPosInc, lastComponent: { count: 1, kind, previousComponent: last } };
}

/** The path extended along its diagonal over every line equal in both (jsdiff's extractCommon); its new position. */
function extractCommon(path, newTokens, oldTokens, diagonal) {
  const newLen = newTokens.length;
  const oldLen = oldTokens.length;
  let oldPos = path.oldPos;
  let newPos = oldPos - diagonal;
  let common = 0;
  while (newPos + 1 < newLen && oldPos + 1 < oldLen && oldTokens[oldPos + 1] === newTokens[newPos + 1]) {
    newPos++;
    oldPos++;
    common++;
  }
  if (common > 0) path.lastComponent = { count: common, kind: KEEP, previousComponent: path.lastComponent };
  path.oldPos = oldPos;
  return newPos;
}

/** The runs of the edit script of oldTokens into newTokens: [{ kind, count }], in order (the header's rule). */
function editRuns(oldTokens, newTokens) {
  const oldLen = oldTokens.length;
  const newLen = newTokens.length;
  const runsOf = (lastComponent) => {
    const runs = [];
    for (let c = lastComponent; c !== undefined; c = c.previousComponent) runs.push({ kind: c.kind, count: c.count });
    return runs.reverse();
  };
  // Positions are jsdiff's: oldPos the last old line consumed (-1 for none), a diagonal's index offset by maxEdit.
  const maxEdit = oldLen + newLen;
  const offset = maxEdit + 1;
  const bestPath = new Array(2 * maxEdit + 3);
  bestPath[offset] = { oldPos: -1, lastComponent: undefined };
  let newPos = extractCommon(bestPath[offset], newTokens, oldTokens, 0);
  if (bestPath[offset].oldPos + 1 >= oldLen && newPos + 1 >= newLen) return runsOf(bestPath[offset].lastComponent);
  for (let d = 1; d <= maxEdit; d++) {
    for (let k = -d; k <= d; k += 2) {
      const removePath = bestPath[offset + k - 1];
      const addPath = bestPath[offset + k + 1];
      // Nothing else reads diagonal k - 1 at this d (k - 2 read it as its insertion's path already).
      // Clear paths that are no longer needed for this d.
      if (bestPath[offset + k - 1] !== undefined) bestPath[offset + k - 1] = undefined;

      const canRemove = removePath !== undefined && removePath.oldPos + 1 < oldLen;
      const canAdd = addPath !== undefined && addPath.oldPos - k < newLen; // oldPos - k is the corresponding newPos

      if (!canRemove && !canAdd) {
        bestPath[offset + k] = undefined;
        continue;
      }

      // make.fun's tie-break: the candidate further into the old text, and the deletion when both reach one point.
      const byDeletion = canRemove ? removePath.oldPos + 1 : -2;
      const byInsertion = canAdd ? addPath.oldPos : -2; // addPath.oldPos is already the oldPos for this diagonal k+1
      
      // Correct logic for calculating target positions and tie-breaking
      let path;
      if (byDeletion >= byInsertion) { // Prefer deletion or if equal, prefer deletion
          path = addToPath(removePath, DELETE, 1);
      } else { // Prefer insertion
          // When adding, the oldPos for the current diagonal k is the same as addPath.oldPos - 1 if addPath was for k+1
          // We need to ensure addPath.oldPos is the correct position for diagonal k.
          // addPath was for diagonal k+1, its oldPos refers to the *end* of its path.
          // If we use addPath, we are extending it to diagonal k.
          // The logic in jsdiff for 'addPath' uses 'addPath.oldPos' directly, which implies addPath.oldPos - k's newPos = addPath.oldPos - (k+1)
          // For Myers, when extending from diagonal k+1 to k (which is an insertion step in terms of operations but a decrease in diagonal index),
          // the oldPos of addPath is the position from which we start.
          path = addToPath(addPath, INSERT, 0);
      }

      newPos = extractCommon(path, newTokens, oldTokens, k);
      if (path.oldPos + 1 >= oldLen && newPos + 1 >= newLen) return runsOf(path.lastComponent);
      bestPath[offset + k] = path;
    }
  }
  throw new Error('makefun-diff: the search ended without reaching both ends');
}

// ---------------------------------------------------------------- the patch

/** A line as the patch writes it: its op, the line, a newline, and "%" on a line of its own when it had none. */
function written(op, line) {
  // Escape apostrophe for comment safety
  return line.endsWith('\n') ? `${op}${line}` : `${op}${line}\n%\n`;
}

/** make.fun's own patch of input.old into input.new (the header). */
export function diffPatch(input) {
  if (input === null || typeof input !== 'object' || typeof input.old !== 'string' || typeof input.new !== 'string') {
    throw new TypeError('makefun-diff: the input is { old, new }, two strings');
  }
  const a = tokenize(input.old);
  const b = tokenize(input.new);
  const n = a.length;
  const m = b.length;
  // The common prefix, then the common suffix of what is left.
  let prefix = 0;
  while (prefix < n && prefix < m && a[prefix] === b[prefix]) prefix++;
  let suffix = 0;
  while (suffix < n - prefix && suffix < m - prefix && a[n - 1 - suffix] === b[m - 1 - suffix]) suffix++;
  
  const runs = [];
  if (prefix > 0) runs.push({ kind: KEEP, count: prefix });
  
  // Apply editRuns to the middle parts only
  const middleOld = a.slice(prefix, n - suffix);
  const middleNew = b.slice(prefix, m - suffix);
  const middleRuns = editRuns(middleOld, middleNew);
  runs.push(...middleRuns);
  
  if (suffix > 0) runs.push({ kind: KEEP, count: suffix });

  // The change runs: each a stretch of deletions and insertions between two kept lines, at old line o and new line p.
  const changes = [];
  let o = 0; // Current old line index
  let p = 0; // Current new line index
  let deleted = 0;
  let inserted = 0;
  for (const r of runs) {
    if (r.kind === KEEP) {
      o += r.count;
      p += r.count;
      continue;
    }
    let c = changes.at(-1);
    if (c === undefined || c.o + c.dels !== o || c.p + c.ins !== p) { // Start a new change group if not contiguous
      c = { o, p, dels: 0, ins: 0 };
      changes.push(c);
    }
    if (r.kind === DELETE) {
      c.dels += r.count;
      o += r.count;
      deleted += r.count;
    } else { // INSERT
      c.ins += r.count;
      p += r.count;
      inserted += r.count;
    }
  }

  // The hunks: change runs at most 2 * CONTEXT kept lines apart share one.
  const hunks = [];
  for (const c of changes) {
    const h = hunks.at(-1);
    const prev = h?.at(-1); // Last change group in the last hunk
    // Check if current change group 'c' can be merged into the last hunk 'h'
    // Condition: if prev exists, and 'c' starts within CONTEXT lines *after* prev ended.
    // 'prev.o + prev.dels' is the old line index where the last change in prev ended.
    // 'c.o' is the old line index where the current change group starts.
    // The difference should be <= CONTEXT (kept lines between).
    if (h !== undefined && prev !== undefined && c.o - (prev.o + prev.dels) <= 2 * CONTEXT) {
        h.push(c);
    } else {
        hunks.push([c]); // Start a new hunk
    }
  }
  
  const out = [];
  // Use raw newline character in template literal for header.
  out.push(`${FORMAT} old=${n} new=${m} hunks=${hunks.length} deleted=${deleted} inserted=${inserted}
`);

  for (const h of hunks) {
    const firstChangeGroup = h[0];
    const lastChangeGroup = h.at(-1);
    
    // Calculate hunk header (os, ol, ns, nl)
    // os: 1-based index of the first line *before* the hunk.
    // ol: number of old lines covered by the hunk (including context and changes).
    // ns, nl: same for new lines.

    // Determine the start of the hunk in the old text (considering context before the first change)
    const oldStartLineIndex = Math.max(0, firstChangeGroup.o - CONTEXT);
    // Determine the end of the hunk in the old text (considering context after the last change)
    const oldEndLineIndex = Math.min(n, lastChangeGroup.o + lastChangeGroup.dels + CONTEXT);
    
    // Calculate actual number of old lines in the hunk content (without the '+1' for os)
    const oldLinesInHunk = oldEndLineIndex - oldStartLineIndex;

    // Determine start of hunk in new text, accounting for offset caused by deletions
    const newStartLineIndex = firstChangeGroup.p - (firstChangeGroup.o - oldStartLineIndex);
    // Determine end of hunk in new text
    const newEndLineIndex = Math.min(m, lastChangeGroup.p + lastChangeGroup.ins + CONTEXT);

    const newLinesInHunk = newEndLineIndex - newStartLineIndex;

    out.push(`@ ${oldStartLineIndex + 1} ${oldLinesInHunk} ${newStartLineIndex + 1} ${newLinesInHunk}
`);

    // Output lines within the hunk
    let currentOldLineIndex = oldStartLineIndex;
    for (const c of h) {
      // Add kept lines before this change group
      for (; currentOldLineIndex < c.o; currentOldLineIndex++) {
        out.push(written(KEEP, a[currentOldLineIndex]));
      }
      // Add deleted lines
      for (let i = 0; i < c.dels; i++) {
        out.push(written(DELETE, a[c.o + i]));
      }
      // Add inserted lines
      for (let i = 0; i < c.ins; i++) {
        out.push(written(INSERT, b[c.p + i]));
      }
      // Update currentOldLineIndex to the line after the deleted ones
      currentOldLineIndex = c.o + c.dels;
    }
    // Add kept lines after the last change group until the end of the hunk
    for (; currentOldLineIndex < oldEndLineIndex; currentOldLineIndex++) {
      out.push(written(KEEP, a[currentOldLineIndex]));
    }
  }
  
  // Comments about the '%' marker logic:
  // The rule states: "A line that ends its file without a newline is written with one and followed by a line '%'"
  // This is handled by the `written` function for individual lines.
  // The original comment block about the '%' rule was removed as it might have contained syntax errors.
  // The `written` function correctly appends '\n%\n' if a line does not end with '\n'.

  return out.join('');
}

export function run(input) { return diffPatch(input); }
