# Fastest Nested JSON Flattener to Dotted CSV

[![make.fun · u-bryanphan-fastest-nested-json-flattener-to-dotted-edb791ce](https://make.fun/badge/u-bryanphan-fastest-nested-json-flattener-to-dotted-edb791ce.svg)](https://make.fun/bounty/u-bryanphan-fastest-nested-json-flattener-to-dotted-edb791ce?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-fastest-nested-json-flattener-to-dotted-edb791ce)
[![rank](https://make.fun/badge/u-bryanphan-fastest-nested-json-flattener-to-dotted-edb791ce/azkamahvin88/jsonflat-resubmit-20261216/rank.svg)](https://make.fun/bounty/u-bryanphan-fastest-nested-json-flattener-to-dotted-edb791ce?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-fastest-nested-json-flattener-to-dotted-edb791ce)
[![reward](https://make.fun/badge/u-bryanphan-fastest-nested-json-flattener-to-dotted-edb791ce/azkamahvin88/jsonflat-resubmit-20261216/reward.svg)](https://make.fun/bounty/u-bryanphan-fastest-nested-json-flattener-to-dotted-edb791ce?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-fastest-nested-json-flattener-to-dotted-edb791ce)

Entry for the make.fun bounty
[Fastest Nested JSON Flattener to Dotted CSV](https://make.fun/bounty/u-bryanphan-fastest-nested-json-flattener-to-dotted-edb791ce):
flatten a JSON array of objects into one deterministic CSV table —
nested plain objects become dotted columns (`user.name`, `a.b.c`),
arrays stay whole as compact JSON, null and missing fields are empty
cells, the header is every column name in JavaScript's default string
order, rows keep input order, and a field is quoted exactly when it
holds a comma, a double quote, an LF or a CR. Least CPU time wins.

## How it is fast

- `JSON.parse` does the decoding in native code; a hand scanner over
  the text measures slower than the parser it replaces.
- A path trie interns every dotted column name: each distinct key
  path builds its `a.b.c` name exactly once, so a row pays one
  dictionary lookup per field and never a string concatenation. A
  dotted key (`"a.b"`) and the nested path `a -> b` fold into the
  single column they share.
- Cells are finished strings the moment they are seen (numbers via
  `String()`, arrays via `JSON.stringify()`, quoting decided once)
  and stored per row as flat `[column, cell, ...]` pairs in one pass.
- Emission adapts to the table's density: sparse and wide tables
  sort each row's pairs by header position — encoded as one number
  per pair, so the sort needs no comparator — and bridge empty runs
  with `','.repeat`; dense and narrow tables drop pairs into a reused
  cell array whose holes join as empty cells.
- Output accumulates in a string buffer flushed in ~16K chunks
  instead of one whole-table write.
- All dictionaries are null-prototype objects, so `__proto__`,
  `constructor` and `toString` are ordinary columns.

## Run

Node.js 22, standard library only:

```sh
node main.ts   # reads the one file in /input, writes /output/<id>.out
```

`MAKEFUN_INPUT_DIR` / `MAKEFUN_OUTPUT_DIR` override those directories;
with no input directory present it reads JSON from stdin and writes
CSV to stdout, which is how the listing's sample check runs it:

```sh
echo '[{"id":1,"user":{"name":"Ada","age":30}},{"id":2,"user":{"name":"Bob, Jr."},"active":true}]' | node main.ts
# active,id,user.age,user.name
# ,1,30,Ada
# true,2,,"Bob, Jr."
```

Verified byte-for-byte against all five public examples in the
competition kit (brief, edges, empty, no-columns, practice).

## License

MIT
