# Workshop model API

You are writing ONE file, `model.js`, that the Workshop runtime turns into an interactive 3D explainer page.
The runtime already provides: the 3D scene, lights, orbit camera, auto-framing, play/pause, speed buttons,
a timeline you can scrub, stage (chapter) stepping, numbered labels with leader lines, click-a-part info,
exploded view, one-part isolation, vertical and horizontal section cuts, X-ray, a narrated tour, a Sound button,
light and dark themes and a quiz. **You only describe the machine, and the sounds it makes.**

Do not write HTML, CSS, imports or a renderer. `model.js` has **no import statements**: everything comes in through `S`.

```js
export default {
  title: 'How a <em>mechanical keyboard switch</em> works',   // one phrase in <em> is highlighted
  subtitle: 'One or two plain sentences under the title.',
  kicker: 'Workshop · electronics',          // small caps line above the title
  duration: 8,          // seconds per cycle at 1x, which is how every page starts: slow enough to follow (6 to 12)
  revs: 2,              // engines only: crank turns per cycle (four-stroke 2, two-stroke 1)
  slower: 45,           // engines only: how many times slower than its real rpm it is shown (45; 26 for slow engines under 2500 rpm)
  cyclic: true,         // false = a one-shot process that plays 0 -> 1 and stops
  chapters: [           // the stages of ONE cycle, t from 0 to 1. Cover the whole cycle, no gaps.
    { name: 'Rest', nick: 'idle', from: 0.0, to: 0.2, color: 0, text: '2 or 3 plain sentences: what moves, what it does, why it matters.' },
    // color: 0 blue, 1 amber, 2 red, 3 grey, 4 green, 5 purple (or a '#hex' string)
  ],
  facts: [{ label: 'Travel to actuation', value: '2 mm' }],        // 3 to 6 short facts
  controls: [{ key: 'force', label: 'Finger force', min: 0, max: 1, step: 0.01, value: 0.5,
               format: (v) => `${Math.round(v * 100)} %`, hint: 'One line.' }],   // optional sliders, read as s.controls.force
  quiz: [{ q: 'Question?', options: ['A', 'B', 'C'], answer: 1, why: 'One sentence.' }],     // 3 to 5 questions
  camera: { position: [5, 3.5, 7], target: [0, 1, 0], zoom: 1 },   // position = viewing DIRECTION only; distance is auto-fitted

  build(S) {
    // create every part here, ONCE. Then return the animation.
    return {
      update(t, s) {
        /* place every moving part for cycle position t (0..1). Called every frame. */
        if (s.crossed(0.5)) S.sound.play('clunk', { gain: 0.8 });   // a sound at the exact moment it happens
      },
      readouts: [{ label: 'Stem travel', value: (t, s) => `${(t * 4).toFixed(1)} mm` }],  // 3 to 5 live values
      rate: (s) => 1,   // speed multiplier from the controls. A throttle/power/speed control must change it a LOT: about 0.35 at the
                        // bottom to 3 at the top, e.g. 0.35 + 2.6 * s.controls.throttle ** 1.5. (An engine also turns in step with the rpm
                        // you give S.sound.engine, see Sound.)
    };
  },
};
```

## The golden rules

1. **Everything moves from `t`.** In `update(t, s)` compute each part's position/rotation/scale from `t` (0..1) only,
   with closed-form maths. Never keep your own timers or `Date.now()`. Scrubbing, stepping and slow motion then just work.
   Set positions absolutely every frame (`obj.position.y = ...`, not `+=`).
2. **Particles and accumulating things use `s.dtCycle`** (how far t moved this frame, can be negative): `flow.advance(s.dtCycle * 3)`.
3. **Show the inside.** Casings and housings use `M.glass` or `S.translucent(color, 0.08..0.2)` so the working parts are visible.
4. **Real behaviour.** Use the real mechanism and real order of events. Simplify numbers, never the logic.
5. **Name the parts people should learn**: 8 to 16 parts with `name` and a one-sentence `info`. Small helper pieces get no name.
6. **Exploded view:** give named parts an `explode: [x, y, z]` direction (roughly unit length, pointing away from the centre) so the Explode slider pulls the assembly apart sensibly. Parts without one move straight out from the middle.
7. **Real sound, from the machine itself.** The page plays recordings of real machines. Any combustion engine uses
   `S.sound.engine(type)`, never a string of `bang`s. Every other sound comes from an event in `update`, never from a timer: when the spark
   fires, when a valve hits its seat, when a key bottoms out, when a gear tooth meshes. Use `s.crossed(p)` to catch the frame
   where the cycle passes position `p`, and loops whose pitch and volume follow the machine (turbo speed, motor rpm, airflow).
   Then the sound follows slow motion, scrubbing and the controls by itself.
8. **Calm and clear.** A few strong colours for state (heat, pressure, flow), neutral metals for the rest. Flows: 30 to 60
   dots, not clouds. One thing changing at a time is easier to follow than everything flashing at once.
9. **Scale:** build the machine about 2 to 5 units across, centred near the origin, +Y up. The camera fits itself.
10. Write for a curious 14-year-old. Plain words, no em dashes.

## S: the kit

| Name | What it is |
| --- | --- |
| `S.THREE` | three.js r169 (use for anything not below, e.g. `new S.THREE.Mesh`, `S.THREE.Color`, `S.THREE.Shape`) |
| `S.root` | the group everything is added to (parts are added automatically) |
| `S.part(geometry, material, opts)` | a solid with ink edges. Returns the `Mesh` |
| `S.group(opts)` | a `Group`; put several parts in it with `opts.parent` and move it as one |
| opts | `{ name, info, explode:[x,y,z], parent, position:[x,y,z], rotation:[x,y,z], label:false, edges:false }` |

`name` makes a part clickable and labelled. `parent` puts it inside a group (its position is then relative to the group).
A named group makes all its children select as one part.

**Geometry** (all centred at the origin unless noted):

| Call | Shape |
| --- | --- |
| `S.box(w, h, d)` | box |
| `S.cyl(r, h, seg?, rBottom?)` | cylinder along Y (`rBottom` makes a cone frustum). Use `.rotateX(Math.PI/2)` for an axis along Z, `.rotateZ(Math.PI/2)` for X |
| `S.sphere(r)`, `S.cone(r, h)`, `S.torus(r, tube)` | the usual (torus lies in the XY plane) |
| `S.pipe(rOuter, rInner, h)` | hollow tube along Y (cylinder liners, bushings, barrels) |
| `S.tube([[x,y,z], ...], r)` | bent tube through points (hoses, wires, ports) |
| `S.gear(r, teeth, thickness, { toothDepth, hole, spokes })` | spur gear in the XY plane, axis Z. Mesh two gears: centres r1 + r2 apart, speeds inverse to teeth |
| `S.spring(r, turns, wire)` | coil spring from y = 0 to y = 1. Set `mesh.scale.y = length` to compress it |
| `S.extrude([[x,y], ...], depth, { bevel })` | flat profile extruded along Z (cams, levers, brackets, links) |
| `S.lathe([[radius, y], ...])` | turned shape around Y (bottles, nozzles, valve heads, bulbs) |

Geometry methods chain: `S.cyl(0.1, 2).rotateZ(Math.PI / 2).translate(1, 0, 0)`.

**Materials** `S.M.<name>`: `steel alloy dark iron brass copper gold rubber plastic glass accent red orange yellow green blue purple tissue`.
Make more with `S.mat(0xhex, { metalness, roughness, opacity })`, `S.plastic(0xhex)`, `S.translucent(0xhex, opacity)`.
Materials are shared: if you change a colour in `update`, give that part its own material first.
`S.tint(material, k, toHex?)` lerps a material from its base colour toward red (or `toHex`) by k (0..1): heat, pressure, charge.

**Flows** `const f = S.flow([[x,y,z], ...], { color, count, size, spread })`: dots moving along a path (air, fuel, water, blood, current).
In `update`: `f.advance(s.dtCycle * speed)` and `f.visible = bool`.

**Sound** (silent in the checker, real in the page; the user turns it on with the Sound button):

```js
// a running engine: recordings of a real one, pitched to the rpm you give. Create ONCE in build, set every frame.
const engine = S.sound.engine('v6');        // v6 v8 v10 v12 i3 i4 i6 boxer single twin diesel rotary
engine.set({ rpm: 750 + 4650 * throttle ** 1.5, load: 0.1 + 0.9 * throttle });   // rpm = the REAL engine speed, from the throttle:
                                            // a light foot stays near idle. load 0..1 = how hard it pulls. The page itself makes
                                            // revs climb and fall smoothly and slows the sound with the speed buttons: do not.
                                            // The page also turns the crank in step with this rpm, sound on or off: call it every frame.
// one-shots, at the moment the event happens:
if (s.crossed(0.5)) S.sound.play('click', { gain: 0.6, pitch: 1, pan: 0 });
// kinds: click switch button thock clack tick ratchet chime relay hiss whoosh bang pop clunk chuff spark buzz beep
// loops: create ONCE in build, set every frame in update:
const turbo = S.sound.loop('whine');                       // kinds: whine (turbine) motor whir fan air steam hum rumble buzz
turbo.set({ gain: 0.6 * boost, pitch: 0.6 + turboSpeed });  // gain 0..1, pitch around 1 = its normal sound
```
`s.crossed(p)` is true on the one frame the cycle moves past position `p` (0..1, going forward). A turbo is
`engine('i4')` at gain 0.6 plus a `whine` loop whose pitch follows the turbo speed. `bang` is for single explosions.
A keyswitch: `click` at actuation, `thock` at bottom-out, `clack` on the way back up. A watch: `tick` on every escapement release.

**Maths:** `S.D2R` (degrees to radians), `S.mod`, `S.clamp`, `S.clamp01`, `S.mix(a, b, k)`, `S.smooth(e0, e1, x)`,
`S.inside(t, a, b)` (t in [a, b) on the 0..1 cycle, wraps when b < a), `S.within(t, a, b)` (0..1 progress through [a, b)),
`S.bump(t, a, b)` (smooth 0 -> 1 -> 0 hump across [a, b], 0 outside: valve lifts, presses, pulses),
`S.sliderCrank(angle, crankR, rodL)` (piston distance from crank centre), `S.v3(x, y, z)`.

## A good model has

- 3 to 6 chapters that together cover t = 0..1, each with a one-word `nick` and 2 to 3 sentences of `text`.
- 8 to 16 named parts with `info` and `explode` directions; casings see-through.
- Visible cause and effect: things that move, flows that show what travels where, colour that shows state (heat, pressure, charge, open/closed).
- 3 to 5 readouts that change with t (angles, distances, pressures, states like open/closed; return `{ text, cls: 'on' }` for blue or `cls: 'hot'` for red).
- 3 to 5 facts and 3 to 5 quiz questions.
- The sounds the real thing makes, each tied to its event (see Sound).
- Optional controls only when they change something visible (via `s.controls.<key>` in `update`, or `rate`).

## Checked automatically

Workshop builds the model with the real kit in Node and runs `update` across the whole cycle (the checker), and sends
you any problems to fix. It cannot see the picture, so get the geometry maths right: parts that should touch must touch
at both ends of their travel, and nothing may float.
