# Workshop circuit format (circuit.json)

A circuit is ONE JSON file. Workshop draws it as a clean schematic, simulates it live (real nodal analysis, like
SPICE: currents, voltages, capacitor charging, transistor and LED behaviour, logic levels), shows current as moving
dots and wires coloured by voltage, plays real sounds (buzzers, motors, relay clicks) and walks through it in stages
with a narrator. It also works out how to build
the same circuit on a real breadboard, with every hole and wire, from the net names alone. You only describe the parts, how they connect, where they sit, and the explanation.

## Top level

```json
{
  "title": "How a <em>transistor</em> switches an LED",     // <em> marks the accent words
  "subtitle": "one or two plain sentences: what it does and the key idea",
  "kicker": "Workshop · electronics · analog",               // or digital / analog + digital
  "logic": 5,                // logic-high voltage for gates/flip-flops/counters (default 5)
  "timescale": 1,            // simulated seconds per real second at 1x (0.001 for a 1 kHz circuit, 1 for blinkers)
  "components": [ ... ],
  "probes":   [ { "node": "out", "label": "Output voltage" } ],        // 1 to 3 nets drawn on the scope
  "readouts": [ { "label": "LED current", "of": "D1", "what": "current" } ],   // what: current | voltage | power | state | count
  "controls": [ { "id": "R2", "prop": "value", "label": "R2 (sets the speed)", "min": 4700, "max": 100000, "unit": "Ω" } ],
  "chapters": [ { "name": "Power on", "text": "2 to 3 plain sentences", "focus": ["B1", "SW1"], "set": { "SW1": true } } ],
  "facts":    [ { "label": "Gain", "value": "≈ 11" } ],
  "quiz":     [ { "q": "question", "options": ["a", "b", "c"], "answer": 1, "why": "one sentence" } ]
}
```

## Components

Every component: `id` (R1, C1, D1, Q1, U1, SW1, B1...), `type`, `pins` (net names, in the order below), `at` [x, y]
grid position, optional `rot` (0, 90, 180, 270), `name` (plain name shown on click) and `info` (1 to 2 sentences: what
it does in THIS circuit). Values are numbers or strings with SI prefixes: "470", "4.7k", "1M", "10u", "100n", "22p", "9V".

Nets are just names. Every pin with the same name is connected. Ground is the net `"gnd"` and is drawn as a ground
symbol at each pin, so you never draw ground wires and never add a ground component. Every circuit needs a supply
whose negative side is on `"gnd"`.

| type | pins (in this order) | value / extra fields |
|---|---|---|
| battery, dc | `+`, `-` | volts, e.g. "9V" |
| ac | `+`, `-` | amplitude volts; `freq` Hz; `offset` volts |
| clock | `out`, `gnd` | high volts; `freq` Hz; `duty` 0..1 (square wave) |
| resistor | `a`, `b` | ohms |
| pot | `a`, `wiper`, `b` | total ohms; `position` 0..1 (the user gets a slider) |
| capacitor | `+`, `-` | farads; `initial` volts |
| inductor | `a`, `b` | henries |
| diode, zener | `anode`, `cathode` | zener: breakdown volts |
| led | `anode`, `cathode` | `color`: red, green, yellow, blue, white, orange |
| switch | `a`, `b` | `closed` true/false (the user clicks it) |
| pushbutton | `a`, `b` | closed only while the user holds it |
| lamp | `a`, `b` | resistance ohms (default 60); `watts` rating |
| motor | `+`, `-` | winding ohms (default 15) — it spins and hums with its current |
| buzzer | `+`, `-` | ohms (default 150) — sounds while current flows |
| npn, pnp | `c`, `b`, `e` | `beta` (default 100) |
| nmos | `d`, `g`, `s` | `vth` (default 2 V) |
| opamp | `in+`, `in-`, `out` | `rails` [-12, 12] (output swings between them) |
| timer555 | `gnd`, `trig`, `out`, `reset`, `ctrl`, `thr`, `dis`, `vcc` | (the real 8 pins, in pin-number order) |
| and, or, nand, nor, xor, xnor | `a`, `b`, `out` | |
| not | `a`, `out` | |
| dff | `d`, `clk`, `q`, `qn` | rising-edge D flip-flop |
| counter | `clk`, `q0`, `q1`, `q2`, `q3` | 4-bit binary counter, counts on rising edges |
| sevenseg | `a`..`g` (7 pins), `com` | common cathode: each segment is an LED from its pin to com; add a resistor per segment |
| relay | `coil+`, `coil-`, `com`, `no` | `coil` ohms (default 100); contact closes above about 20 mA |

Gates, flip-flops and counters have no supply pins: they are powered internally at `logic` volts and their outputs
drive like a real chip through about 50 Ω. Give each LED a series resistor (330 Ω to 1 kΩ).

## Layout (important: it must look like a neat textbook schematic)

`at` is in grid units (1 unit = 40 px). Pins sit at fixed offsets from `at` (before rotation, x right, y down):

- two-pin parts (battery, resistor, capacitor, LED, diode, switch, lamp, motor, buzzer...): pins at [-1, 0] and [1, 0]
  (first pin on the left). `rot: 90` makes it vertical with the first pin on TOP; `rot: 270` puts the first pin at the bottom.
- pot: a [-1, 0], wiper [0, -1], b [1, 0]
- npn / pnp / nmos: c/d [0.5, -1] (top), b/g [-1, 0] (left), e/s [0.5, 1] (bottom)
- opamp: in+ [-1.5, 0.5], in- [-1.5, -0.5], out [1.5, 0]
- 2-input gates: a [-1.5, -0.5], b [-1.5, 0.5], out [1.5, 0]; not: a [-1.5, 0], out [1.5, 0]
- timer555: gnd [0, 2.5], trig [-2, 1], out [2, 0], reset [2, -1], ctrl [2, 1], thr [-2, 0], dis [-2, -1], vcc [0, -2.5]
- dff: d [-2, -1], clk [-2, 1], q [2, -1], qn [2, 1]
- counter: clk [-2, 0], q0..q3 [2, -1.5], [2, -0.5], [2, 0.5], [2, 1.5]
- sevenseg: a..g down the left side [-2, -1.5] .. [-2, 1.5], com [0, 2.5]
- relay: coil+ [-2, -0.5], coil- [-2, 0.5], com [2, -0.5], no [2, 0.5]

Wires are drawn automatically as right-angle lines between pins of the same net (shortest tree). So:
1. Flow left to right: supply on the far left (vertical battery, `rot: 90`, + on top), then the input, the active part,
   the output and the load on the right.
2. Put the supply rail (the net from the battery +) along the top (y about 1 to 2) and keep "gnd" pins at the bottom.
3. Line pins of the same net up on one row or one column when you can, so wires are straight.
4. Leave at least 3 units between neighbouring parts; never put two parts on the same `at`.
5. Typical size: x from 0 to about 18, y from 0 to about 10.

## Explanation

- 3 to 5 `chapters`, in the order things happen. Each names the parts it is about in `focus` (they are highlighted,
  the rest fade) and may `set` switches (true/false) or pots (0..1) so the circuit shows that stage.
- `name` and `info` on every component, written for the requested audience: what this part does here and why.
- `probes`: the nets whose voltage tells the story (capacitor voltage and output; input and output for amplifiers).
- `readouts`: the 2 to 4 numbers that matter (LED current, output state, gain, count).
- `controls`: 0 to 2 sliders on values worth playing with (prop "value" or "freq").
- `facts`: 3 to 5 short facts with real numbers; `quiz`: 3 questions.
- Choose `timescale` so the interesting thing happens about once a second: 1 for blinkers and RC timers of ~1 s,
  0.01 for a 50 Hz rectifier, 0.001 for a 1 kHz oscillator.

## Checked automatically

Workshop checks every circuit: valid JSON, known types, the right number of pins, a ground, unique ids and positions,
then runs the simulation. A failed check comes back to you with the exact problems; fix every one.
