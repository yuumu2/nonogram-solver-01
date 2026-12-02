import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const FILLED = 1;
const EMPTY = 2;
const COUNT_LIMIT = 1_000_000_000;

function solve(width: number, height: number, clues: number[][]): Int8Array {
  const lineCount = width + height;
  const stride = Math.max(width, height) + 2;
  const plans = new Map<string, { blocks: number[], latest: number[] }>();
  const lines = clues.map((blocks, line) => {
    const row = line < height;
    const length = row ? width : height;
    const key = length + ':' + blocks.join(',');
    let plan = plans.get(key);
    if (!plan) {
      let start = length + 1;
      const latest = Array<number>(blocks.length);
      for (let b = blocks.length - 1; b >= 0; b--) {
        start -= blocks[b] + 1;
        latest[b] = start;
      }
      plan = { blocks, latest };
      plans.set(key, plan);
    }
    return {
      ...plan,
      cells: Int32Array.from({ length }, (_, p) => row ? line * width + p : p * width + line - height),
      crosses: Int32Array.from({ length }, (_, p) => row ? height + p : p),
    };
  });

  const board = new Int8Array(width * height);
  let best = board.slice();
  let bestDepth = 0;
  const trail: number[] = [];
  // Keep an exact cache key for each row and column under assignment and rollback.
  const pattern = Buffer.alloc(lineCount * stride);
  const caches = lines.map(() => new Map<string, number[]>());
  const counts = new Int32Array(lineCount);
  const ways = new Int32Array(stride * stride);
  const reachable = new Uint8Array(ways.length);
  const values = new Int8Array(stride);
  const nextEmpty = new Int32Array(stride);
  const mayBeEmpty = new Uint8Array(stride);
  const fillRanges = new Int32Array(stride);
  const queue = new Int32Array(lineCount);
  const queued = new Uint8Array(lineCount);
  let head = 0;
  let tail = 0;
  let pending = 0;
  let work = 0;
  const side = stride - 2;
  // One unit per DFS node, propagated line, or weighted line pass.
  // v2 rebalance: mediums had 40 work/cell versus ~57 for larges, and one stress puzzle needed 2.49x its 80,000 cap, so the medium cap is now 150,000. Search and guidance remain as in v1.
  const cap = side <= 30 ? 20_000 : side <= 50 ? 150_000 : 240_000;

  function enqueue(line: number) {
    if (queued[line]) return;
    queued[line] = 1;
    queue[tail] = line;
    tail = (tail + 1) % lineCount;
    pending++;
  }

  function setCell(cell: number, value: number) {
    board[cell] = value;
    const row = Math.floor(cell / width);
    const col = cell % width;
    pattern[row * stride + col] = value;
    pattern[(height + col) * stride + row] = value;
  }

  function assign(cell: number, value: number) {
    setCell(cell, value);
    trail.push(cell);
  }

  function solveLine(line: number): boolean {
    const { cells, crosses } = lines[line];
    const n = cells.length;
    const offsetInPattern = line * stride;
    const key = pattern.toString('latin1', offsetInPattern, offsetInPattern + n);
    const cache = caches[line];
    let result = cache.get(key);
    if (!result) {
      result = analyzeLine(line);
      if (cache.size >= 2048) cache.clear();
      cache.set(key, result);
    }
    counts[line] = result[0];
    for (let i = 1; i < result.length; i++) {
      const p = result[i] >> 1;
      assign(cells[p], (result[i] & 1) + 1);
      enqueue(crosses[p]);
    }
    return counts[line] !== 0;
  }

  function analyzeLine(line: number): number[] {
    const { blocks, latest, cells } = lines[line];
    const n = cells.length;
    const m = blocks.length;
    const base = m * stride;
    values[n] = 0;
    nextEmpty[n] = n;
    ways[base + n] = 1;
    for (let p = n - 1; p >= 0; p--) {
      const value = values[p] = board[cells[p]];
      nextEmpty[p] = value === EMPTY ? p : nextEmpty[p + 1];
      ways[base + p] = value === FILLED ? 0 : ways[base + p + 1];
    }
    // Each state either skips an empty cell or starts the next block here.
    for (let b = m - 1; b >= 0; b--) {
      const offset = b * stride;
      const length = blocks[b];
      ways[offset + latest[b] + 1] = 0;
      for (let p = latest[b]; p >= 0; p--) {
        const end = p + length;
        const next = end === n ? n : end + 1;
        let count = values[p] === FILLED ? 0 : ways[offset + p + 1];
        if (nextEmpty[p] >= end && values[end] !== FILLED) {
          count += ways[offset + stride + next];
        }
        ways[offset + p] = Math.min(count, COUNT_LIMIT);
      }
    }
    const result = [ways[0]];
    if (!ways[0]) return result;

    reachable.fill(0, 0, base + n + 1);
    mayBeEmpty.fill(0, 0, n);
    fillRanges.fill(0, 0, n + 1);
    reachable[0] = 1;
    // Walk only transitions that lie on a complete placement.
    for (let b = 0; b < m; b++) {
      const offset = b * stride;
      const length = blocks[b];
      for (let p = 0; p <= latest[b]; p++) {
        if (!reachable[offset + p]) continue;
        if (values[p] !== FILLED && ways[offset + p + 1]) {
          mayBeEmpty[p] = reachable[offset + p + 1] = 1;
        }
        const end = p + length;
        const next = end === n ? n : end + 1;
        if (nextEmpty[p] >= end && values[end] !== FILLED && ways[offset + stride + next]) {
          reachable[offset + stride + next] = 1;
          mayBeEmpty[end] = 1;
          fillRanges[p]++;
          fillRanges[end]--;
        }
      }
    }
    let trailing = 0;
    let fills = 0;
    for (let p = 0; p < n; p++) {
      trailing |= reachable[base + p];
      fills += fillRanges[p];
      if (!values[p] && (!fills || !(trailing || mayBeEmpty[p]))) {
        result.push(2 * p + Number(!fills));
      }
    }
    return result;
  }

  function propagate(): boolean {
    while (pending && work < cap) {
      const line = queue[head];
      head = (head + 1) % lineCount;
      pending--;
      queued[line] = 0;
      work++;
      if (!solveLine(line)) return false;
    }
    if (pending) return false;
    if (trail.length > bestDepth) {
      bestDepth = trail.length;
      best = board.slice();
    }
    return true;
  }

  function undo(mark: number) {
    while (trail.length > mark) setCell(trail.pop()!, 0);
    queued.fill(0);
    head = tail = pending = 0;
  }

  function guess(cell: number, value: number) {
    assign(cell, value);
    enqueue(Math.floor(cell / width));
    enqueue(height + cell % width);
  }

  const messages = new Float64Array(lineCount * stride);
  const weights = new Float64Array(stride * stride);
  const prefixes = new Float64Array(weights.length);
  const filledWeight = new Float64Array(stride);
  const emptyWeight = new Float64Array(stride);
  const products = new Float64Array(stride);
  const signed = new Float64Array(stride);
  const evidence = new Float64Array(board.length);

  // Exchange damped log odds between crossing lines. These weights order
  // probes and guesses; only the exact line solver can force an assignment.
  function estimate() {
    messages.fill(0);
    for (let round = 0; round < 8 && work < cap; round++) {
      for (let line = 0; line < lineCount && work < cap; line++) {
        const { blocks, latest, cells, crosses } = lines[line];
        const n = cells.length;
        const m = blocks.length;
        const base = m * stride;
        const message = line * stride;
        const crossPosition = line < height ? line : line - height;
        let unknown = false;
        values[n] = 0;
        nextEmpty[n] = n;
        emptyWeight[n] = 1;
        weights[base + n] = 1;
        for (let p = n - 1; p >= 0; p--) {
          const value = values[p] = board[cells[p]];
          unknown ||= !value;
          const incoming = messages[crosses[p] * stride + crossPosition];
          const probability = 1 / (1 + Math.exp(-incoming));
          filledWeight[p] = value ? 1 : probability;
          emptyWeight[p] = value ? 1 : 1 - probability;
          nextEmpty[p] = value === EMPTY ? p : nextEmpty[p + 1];
          weights[base + p] = value === FILLED ? 0 : emptyWeight[p] * weights[base + p + 1];
        }
        if (!unknown) continue;
        work++;
        products[0] = 1;
        for (let p = 0; p < n; p++) products[p + 1] = products[p] * filledWeight[p];
        for (let b = m - 1; b >= 0; b--) {
          const offset = b * stride;
          const length = blocks[b];
          weights[offset + latest[b] + 1] = 0;
          for (let p = latest[b]; p >= 0; p--) {
            const end = p + length;
            const next = end === n ? n : end + 1;
            let count = values[p] === FILLED ? 0 : emptyWeight[p] * weights[offset + p + 1];
            if (nextEmpty[p] >= end && values[end] !== FILLED) {
              count += products[end] / products[p] * emptyWeight[end] * weights[offset + stride + next];
            }
            weights[offset + p] = count;
          }
        }
        prefixes.fill(0, 0, base + n + 1);
        signed.fill(0, 0, n + 1);
        prefixes[0] = 1;
        for (let b = 0; b < m; b++) {
          const offset = b * stride;
          const length = blocks[b];
          for (let p = 0; p <= latest[b]; p++) {
            const prefix = prefixes[offset + p];
            if (!prefix) continue;
            if (values[p] !== FILLED && weights[offset + p + 1]) {
              prefixes[offset + p + 1] += prefix * emptyWeight[p];
            }
            const end = p + length;
            const next = end === n ? n : end + 1;
            if (nextEmpty[p] >= end && values[end] !== FILLED && weights[offset + stride + next]) {
              const extended = prefix * products[end] / products[p] * emptyWeight[end];
              prefixes[offset + stride + next] += extended;
              const contribution = extended * weights[offset + stride + next];
              signed[p] += contribution;
              signed[end] -= contribution;
            }
          }
        }
        let filled = 0;
        for (let p = 0; p < n; p++) {
          filled += signed[p];
          if (values[p]) continue;
          const probability = Math.max(1e-9, Math.min(1 - 1e-9, filled / weights[0]));
          const incoming = messages[crosses[p] * stride + crossPosition];
          const outgoing = Math.log(probability / (1 - probability)) - incoming;
          messages[message + p] = 0.5 * messages[message + p] + 0.5 * Math.max(-6, Math.min(6, outgoing));
        }
      }
    }
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        evidence[y * width + x] = messages[y * stride + x] + messages[(height + x) * stride + y];
      }
    }
  }

  // A negative result means deductions were made (-1) or they conflicted (-2).
  // Otherwise the low bit encodes the preferred value for the chosen cell.
  function probe(guide: Float64Array): number {
    const candidates: number[] = [];
    for (let cell = 0; cell < board.length; cell++) {
      if (board[cell]) continue;
      const priority = Math.abs(guide[cell]);
      let rank = candidates.length;
      while (rank && priority > Math.abs(guide[candidates[rank - 1]])) rank--;
      if (rank < 4) {
        candidates.splice(rank, 0, cell);
        if (candidates.length > 4) candidates.pop();
      }
    }
    const forced = new Int8Array(board.length);
    let selected = -1;
    const initialDepth = trail.length;
    for (const cell of candidates) {
      if (board[cell] || work >= cap) continue;
      const mark = trail.length;
      const savedCounts = counts.slice();
      guess(cell, FILLED);
      const filled = propagate();
      for (let j = mark; j < trail.length; j++) forced[trail[j]] = board[trail[j]];
      undo(mark);
      counts.set(savedCounts);
      if (work >= cap) break;
      if (!filled) {
        guess(cell, EMPTY);
      } else {
        guess(cell, EMPTY);
        const empty = propagate();
        const common: [number, number][] = [];
        for (let j = mark; j < trail.length; j++) {
          const changed = trail[j];
          if (forced[changed] === board[changed]) common.push([changed, board[changed]]);
        }
        undo(mark);
        counts.set(savedCounts);
        if (work >= cap) break;
        if (!empty) {
          guess(cell, FILLED);
        } else {
          for (const [changed, value] of common) guess(changed, value);
          if (selected < 0) selected = 2 * cell + Number(guide[cell] < 0);
        }
      }
      forced.fill(0);
      if (pending && !propagate()) return -2;
      if (trail.length === board.length) break;
    }
    if (trail.length > initialDepth) return -1;
    return selected;
  }

  function search(guide?: Float64Array, guideDepth = -100): boolean {
    if (trail.length === board.length) return true;
    if (work >= cap) return false;
    work++;
    let cell = -1;
    while (side > 30 && cell < 0 && work < cap) {
      if (!guide || trail.length - guideDepth >= 80) {
        estimate();
        guide = evidence.slice();
        guideDepth = trail.length;
      }
      cell = probe(guide);
      if (cell === -2) return false;
      if (trail.length === board.length) return true;
    }
    if (work >= cap) return false;
    if (cell < 0) {
      let line = -1;
      for (let i = 0; i < lineCount; i++) {
        if (counts[i] > 1 && (line < 0 || counts[i] < counts[line])) line = i;
      }
      cell = 2 * lines[line].cells.find(index => board[index] === 0)!;
    }
    const mark = trail.length;
    const savedCounts = counts.slice();
    const first = (cell & 1) + 1;
    for (let attempt = 0; attempt < 2 && work < cap; attempt++) {
      guess(cell >> 1, attempt ? 3 - first : first);
      if (propagate() && search(guide, guideDepth)) return true;
      undo(mark);
      counts.set(savedCounts);
    }
    return false;
  }

  for (let i = 0; i < Math.max(width, height); i++) {
    if (i < height) enqueue(i);
    if (i < width) enqueue(height + i);
  }
  return propagate() && search() ? board : best;
}

const input = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const output = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

for (const id of readdirSync(input, { withFileTypes: true }).filter(entry => entry.isDirectory()).map(entry => entry.name).sort()) {
  const [dimensions, ...clueLines] = readFileSync(join(input, id, 'puzzle.txt'), 'utf8').trim().split(/\r?\n/);
  const [width, height] = dimensions.split(/\s+/).map(Number);
  const clues = clueLines.map(line => line.trim() === '0' ? [] : line.trim().split(/\s+/).map(Number));
  const board = solve(width, height, clues);
  const rows = Array.from({ length: height }, (_, row) => {
    let text = '';
    for (let col = 0; col < width; col++) text += board[row * width + col] === FILLED ? '#' : '.';
    return text;
  });
  mkdirSync(join(output, id), { recursive: true });
  writeFileSync(join(output, id, 'solution.txt'), rows.join('\n') + '\n');
}
