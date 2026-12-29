# Workshop diagram format

You are writing ONE file, `diagram.js`, that the Workshop runtime turns into an interactive explainer of an **idea**: an
algorithm, a data structure, a protocol, a system, a piece of maths or economics. The runtime already provides the page, the
drawing, the gliding from step to step, play / pause / step / scrub, the stage captions, the narration, the controls, the
challenges, the quiz, zoom, light and dark themes. **You write a small simulation and say how one step of it looks.**

No HTML, no CSS, no SVG, no imports, no timers. Helper functions and constants above `export default` are fine.

```js
export default {
  title: 'How a <em>cache</em> decides what to forget',   // one phrase in <em> is highlighted
  subtitle: 'One plain sentence: the answer in short.',
  kicker: 'Workshop · computing',
  pace: 1.6,             // seconds per step at 1x (1.2 to 2.5; longer when the "say" lines are long)
  controls: [            // 1 to 3 things to change. Every one must visibly change the outcome.
    { key: 'size', label: 'Places in the cache', min: 2, max: 6, step: 1, value: 3, unit: '', hint: 'One line.' },   // or format: (v, c) => `${v} ms` (c = all settings)
    { key: 'rule', label: 'What to drop', options: [{ value: 'lru', label: 'Longest unused' }, { value: 'fifo', label: 'First one in' }], value: 'lru' },
  ],
  presets: [{ name: 'Tiny', set: { size: 2 } }],   // optional, 2 or 3 interesting settings
  stages: [              // 3 to 6 kinds of moment in the process. They may repeat (compare, swap, compare, swap...).
    { name: 'A request arrives', color: 0, focus: ['app', 'cache'], text: '2 or 3 plain sentences: what happens and WHY. This text is read aloud.' },
    // color: 0 blue, 1 amber, 2 red, 3 grey, 4 green, 5 purple. focus: ids to light up; the rest is dimmed while this stage lasts.
  ],
  simulate(c) {          // c = the controls, e.g. c.size. The REAL process. Returns every step, in order.
    const frames = [];
    frames.push({ stage: 0, say: 'The program asks for A.', line: ['B', 'C'], ask: 'A', hits: 0 });   // stage and say, plus whatever draw and readouts need
    return frames;
  },
  draw(D, f, c) {        // draws ONE frame f, from scratch
    D.box('app', { x: 110, y: 230, text: 'Program', info: 'One or two sentences, shown when it is clicked.' });
  },
  readouts: [{ label: 'Hit rate', value: (f, c, frames) => `${f.hits} of 10` }],   // 2 to 4. May return { text, cls: 'good' | 'hot' | 'on' }
  tasks: [               // 1 or 2 challenges, solved by moving the controls
    { ask: 'Find the fewest places that still give 4 hits.', hint: 'Watch when B is asked for.', check: (c, frames) => c.size === 6 && frames.at(-1).hits >= 4, why: 'Shown when solved.' },
  ],
  simplified: ['What this diagram leaves out or rounds off.'],       // 1 to 3 honest lines
  facts: [{ label: 'Cache lookup', value: 'about 1 ns' }],           // 3 or 4, short
  quiz: [{ q: 'Question?', options: ['A', 'B', 'C'], answer: 1, why: 'One sentence.' }],   // 3 to 5
};
```

## The golden rules

1. **Simulate it, never act it out.** `simulate` runs the real rules on a small, concrete example and records what happened. Never
   write down results by hand, and never force the "right" answer (`if (result !== expected) result = expected`). If the maths does not come out,
   the rules or the example are wrong: choose numbers for which it really works, and limit a control (or use `options`) to valid values.
2. **Copy the state into each frame** (`[...list]`, `{ ...map }`). A frame that shares an array with a later one shows the future.
3. **Same id = same thing.** The page glides a shape from its place in the last frame to its place in this one. Give things that move
   (numbers being sorted, items in a queue, messages) an id of their own and draw them where they are now. Two things may have the same
   text, so number them: `card 3`, not `7`.
4. **Show the mechanism, not a flow chart.** An order is a row, a size is a bar, a table is a grid, a change over time is a graph, a
   message travels. Boxes joined by arrows are only for things that really are connected.
5. **One thing per step.** Each frame changes one thing and its `say` line (under 110 letters) tells exactly that: "7 is bigger than 3, so they swap."
   8 to 40 frames is right; include the surprising case.
6. **Quiet colours.** Nearly everything is `plain`. A tone means something (green = found, red = dropped) and always the same thing.
   `state: 'on'` only for what matters in this step, `state: 'off'` for what is done or out of play.
7. **Pure functions.** The same settings give the same frames: no `Math.random()`, no clock, no variables kept outside. Need chance? Use a
   small seeded generator, such as `let s = 7; const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;` inside `simulate`.
8. **Be honest.** Use real rules and realistic numbers. If you are not sure of a fact, leave it out. Say what you simplified.
9. Write for a curious 14-year-old unless the audience says otherwise. Plain words, no em dashes.

## Drawing: `D`

A flat sheet, about **900 wide and 480 high**, x to the right, y DOWN. The page scales it to fit, so keep to that size and fill it: too
wide and the text gets small. **x, y is always the CENTRE** of a shape (for a row or grid: the centre of its FIRST cell).
Every call needs an id that is unique within the frame.

| Call | What it draws |
| --- | --- |
| `D.box(id, { x, y, w: 130, h: 58, text, sub, shape })` | a box with text and a smaller second line. `shape`: `box pill circle db diamond` (db = storage cylinder) |
| `D.row(id, { x, y, items, w: 64, h: 56, gap: 8, slots, label, dir })` | cells side by side: a list, queue, stack (`dir: 'y'`) or strip of memory. `slots: n` shows n empty places. Next cell is `w + gap` further |
| `D.grid(id, { x, y, cells: [[...], ...], w: 56, h: 44, rows: [...], cols: [...] })` | a table or matrix, with row and column names. A cell's `heat` (0 to 1) fills it with its tone |
| `D.bars(id, { x, y, w: 420, h: 200, values, max })` | bars on a line. values: numbers or `{ id, v, text, label, tone, state }`. Set `max` so the scale stays put |
| `D.plot(id, { x, y, w: 420, h: 220, series, xLabel, yLabel, xRange, yRange, mark })` | a graph. series: `[{ name, tone, dashed, points: [[x, y], ...] }]`. `mark: [x, y]` is a dot at the present state |
| `D.link(id, { from, to, text, bend, dashed, arrow })` | an arrow between two ids (or `[x, y]` points). `bend: 40` curves it. A link that would cross a box is bent round it for you. `arrow: false` or `'both'` |
| `D.send(id, { from, to, text, bend })` | a dot with a short text that travels from one to the other during this step: messages, data, money |
| `D.area(id, { x, y, w, h, text })` | a tinted region behind other things, title in its top left corner (leave 30 free there) |
| `D.text(id, { x, y, text, size: 16, align })` | words on the sheet. `align`: `start middle end` |

All of them take `tone` (`plain blue amber red green purple grey`), `state` (`'on'`, `'off'`), `info` (makes it clickable) and `name`
(its title when clicked). Items of a row and cells of a grid are a value, or `{ id, text, sub, tone, state, info }`; `null` leaves the place empty.

Links and sends start and end at the edge of a box, row item, bar or area. A row or grid itself is not one: link to one of its items
(`'list.0'`, or the id you gave it), or put a `D.area` behind it and link to that. Both ends must be drawn in the same frame.

- Text has to fit: about 9 px per letter at normal size; it wraps and shrinks a little. Put explanations in `say`, not in boxes.
- An area holds its contents completely: for boxes from x = a to x = b, its x is (a + b) / 2 and its w is b - a + 40. Leave room for arrows to get round boxes.
- Nothing may lie on top of something else. Work out the places with numbers: a row of n cells is `n * (w + gap)` wide.
- A marker for cell i of a row (a pointer, a label) gets the cell's own x: `row.x + i * (w + gap)`, with the same numbers as the row. Do not add w / 2: x is a centre already.
- Never write a result into a text by hand ("in just 3 steps"): count it in the simulation, or say it without the number.
- At most about 20 numbered cells fit in one row (a cell with a number needs 34 or more). So let the controls go no further than what can be drawn: a list of 7 to 16 teaches better than one of 60.
- Leave a gap of 70 or more between boxes joined by a link that has text.
- Let the layout follow the controls: when `c.size` grows, everything after it moves along.
- An item that leaves goes to its own place first (a "dropped" corner, for one step), then is no longer drawn.
- A graph is often the best answer to "what if": compute the whole curve in `simulate` and move `mark` along it.

## Checked automatically

Workshop runs `simulate`, `draw`, `readouts` and `tasks` for many settings of the controls and sends you every problem: crashes, endless
loops, `NaN` or `undefined` on the screen, text that does not fit, shapes on top of each other, areas that cut through a box, arrows through a box, a drawing larger than the sheet, links to something that is not drawn, stages that
never happen with the starting settings, controls that change nothing, tasks that are solved from the start or cannot be solved at all.
Then an expert who did not write it reads the file and every step, and looks for faked results, wrong facts, texts that are not true for
every setting, and tasks that give their own answer away ("set A to 11 and B to 5"). A good task names a goal, not the settings.
Trace the whole example in your head, with the smallest and the largest value of every control, before you answer.
