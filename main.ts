// Fastest Nested JSON Flattener to Dotted CSV
//
// Where the CPU goes, and what this program does about each part:
//   1. Decoding: JSON.parse in native code. A hand scanner over the
//      text was measured slower than the parser it replaces, so the
//      only hand-written part is the walk over the parsed tree.
//   2. Column names: a path trie interns every dotted name. Each
//      distinct key path builds its "a.b.c" name exactly once, so a
//      row never pays for string concatenation, only one dictionary
//      lookup per field. A dotted key ("a.b") and the nested path
//      a -> b are different trie nodes carrying the same name, and the
//      name -> column registry folds them into a single column.
//   3. Cells are finished strings the moment they are seen (numbers
//      via String(), arrays via JSON.stringify(), quoting decided
//      once, null as the empty cell) and stored per row as flat
//      [column, cell, column, cell, ...] pairs in one pass.
//   4. Emission picks its shape from the table's density. Sparse and
//      wide: sort each row's pairs by header position (encoded as
//      one number per pair, so the sort needs no comparator) and
//      bridge the empty runs with ','.repeat. Dense and narrow: drop
//      the pairs into a reused cell array whose holes join as empty
//      cells, so no per-row fill is ever paid.
//   5. Output accumulates in a string buffer flushed to the file in
//      ~16K chunks, instead of one whole-table write or a write
//      per row.
//
// Every dictionary is a null-prototype object, so keys named
// __proto__, constructor or toString are ordinary columns. The header
// sorts with JavaScript's default string order (UTF-16 code units),
// a field is quoted exactly when it holds a comma, a double quote, an
// LF or a CR (inner quotes doubled), and every line ends with one LF.

import { readdirSync, readFileSync, openSync, writeSync, closeSync } from 'node:fs';

const NEED_QUOTE = /[,"\n\r]/;

// Quote a field only where the rules require it; the common clean
// field costs one regex scan and passes through untouched.
function quoteField(s) {
  if (!NEED_QUOTE.test(s)) return s;
  return '"' + (s.indexOf('"') === -1 ? s : s.replace(/"/g, '""')) + '"';
}

// Column registry: dotted name -> discovery index, and the names.
const colIndex = Object.create(null);
const colNames = [];

// One trie node per distinct key path: its dotted name, its children
// by key, and its column index once some row holds a leaf there
// (-1 until then; a path that only ever holds objects, or an empty
// object, never becomes a column).
const root = { name: '', kids: Object.create(null), col: -1 };

// First leaf sighting of a path: register its name, folding a dotted
// key and the same nested path into the one column they share.
function register(node) {
  let col = colIndex[node.name];
  if (col === undefined) {
    col = colNames.length;
    colIndex[node.name] = col;
    colNames.push(node.name);
  }
  node.col = col;
  return col;
}

// Walk one object, appending [column, finishedCell] pairs for its
// leaves and recursing into nested plain objects. Arrays stay whole
// as compact JSON; an empty object appends nothing.
function flatten(obj, node, pairs) {
  const kids = node.kids;
  for (const key in obj) {
    const value = obj[key];
    let child = kids[key];
    if (child === undefined) {
      child = {
        name: node === root ? key : node.name + '.' + key,
        kids: Object.create(null),
        col: -1,
      };
      kids[key] = child;
    }
    const type = typeof value;
    if (type === 'string') {
      pairs.push(child.col < 0 ? register(child) : child.col, quoteField(value));
    } else if (type === 'number') {
      pairs.push(child.col < 0 ? register(child) : child.col, String(value));
    } else if (type === 'object') {
      if (value === null) {
        pairs.push(child.col < 0 ? register(child) : child.col, '');
      } else if (Array.isArray(value)) {
        pairs.push(child.col < 0 ? register(child) : child.col, quoteField(JSON.stringify(value)));
      } else {
        flatten(value, child, pairs);
      }
    } else {
      pairs.push(child.col < 0 ? register(child) : child.col, value ? 'true' : 'false');
    }
  }
}

function main() {
  const inDir = process.env.MAKEFUN_INPUT_DIR || '/input';
  const outDir = process.env.MAKEFUN_OUTPUT_DIR || '/output';

  let text;
  let outPath = null;
  let files = null;
  try {
    files = readdirSync(inDir);
  } catch {
    files = null;
  }
  if (files !== null && files.length > 0) {
    text = readFileSync(inDir + '/' + files[0], 'utf8');
    outPath = outDir + '/' + files[0].replace(/\.in$/, '.out');
    if (outPath === outDir + '/' + files[0]) outPath += '.out';
  } else {
    // The listing's sample check pipes stdin; grading mounts /input.
    text = readFileSync(0, 'utf8');
  }

  const rows = JSON.parse(text);
  const rowPairs = new Array(rows.length);
  let totalCells = 0;
  for (let r = 0; r < rows.length; r++) {
    const pairs = [];
    flatten(rows[r], root, pairs);
    rowPairs[r] = pairs;
    totalCells += pairs.length;
  }

  // Header order, and rank[discoveryIndex] = header position.
  const sorted = colNames.slice().sort();
  const nCols = sorted.length;
  const rank = new Int32Array(nCols);
  const headerCells = new Array(nCols);
  for (let p = 0; p < nCols; p++) {
    rank[colIndex[sorted[p]]] = p;
    headerCells[p] = quoteField(sorted[p]);
  }

  const fd = outPath === null ? 1 : openSync(outPath, 'w');
  let buf = headerCells.join(',') + '\n';
  if (buf.length >= 16384) {
    writeSync(fd, buf);
    buf = '';
  }

  const avgCells = rows.length > 0 ? totalCells / (2 * rows.length) : 0;
  if (nCols > avgCells * 3) {
    // Sparse: encode each pair as headerPosition * 2^20 + pairIndex
    // (a row of a 4 MiB input holds far fewer than 2^20 pairs) and
    // let the typed-array sort order them with no comparator calls.
    let enc = new Float64Array(256);
    for (let r = 0; r < rowPairs.length; r++) {
      const pairs = rowPairs[r];
      const n = pairs.length / 2;
      if (n > enc.length) enc = new Float64Array(n * 2);
      for (let i = 0; i < n; i++) enc[i] = rank[pairs[i * 2]] * 1048576 + i;
      const view = enc.subarray(0, n).sort();
      let prev = -1;
      for (let i = 0; i < n; i++) {
        const code = view[i];
        const pos = Math.floor(code / 1048576);
        buf += ','.repeat(prev < 0 ? pos : pos - prev) + pairs[(code - pos * 1048576) * 2 + 1];
        prev = pos;
      }
      buf += ','.repeat(prev < 0 ? nCols - 1 : nCols - 1 - prev) + '\n';
      if (buf.length >= 16384) {
        writeSync(fd, buf);
        buf = '';
      }
    }
  } else {
    // Dense: a reused cell array; holes are the empty cells, and the
    // placed positions are cleared again after each join.
    const cells = new Array(nCols);
    const placed = [];
    for (let r = 0; r < rowPairs.length; r++) {
      const pairs = rowPairs[r];
      for (let i = 0; i < pairs.length; i += 2) {
        const pos = rank[pairs[i]];
        cells[pos] = pairs[i + 1];
        placed.push(pos);
      }
      buf += cells.join(',') + '\n';
      for (let i = 0; i < placed.length; i++) cells[placed[i]] = undefined;
      placed.length = 0;
      if (buf.length >= 16384) {
        writeSync(fd, buf);
        buf = '';
      }
    }
  }
  if (buf.length > 0) writeSync(fd, buf);
  if (outPath !== null) closeSync(fd);
}

main();
