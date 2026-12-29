// Worked example: a single-cylinder four-stroke petrol engine.
// One cycle (t = 0..1) is two crank turns (720 degrees). Every position comes from t only.

export default {
  title: 'How a <em>four-stroke engine</em> turns fuel into motion',
  subtitle: 'One cylinder, two crank turns per cycle: suck, squeeze, bang, blow.',
  kicker: 'Workshop · engines',
  duration: 8,
  revs: 2,        // crank turns per cycle
  slower: 26,     // shown this many times slower than the real rpm
  chapters: [
    { name: 'Intake', nick: 'suck', from: 0.0, to: 0.25, color: 0, text: 'The piston slides down and the intake valve is open, so the falling pressure pulls a mix of air and fuel into the cylinder.' },
    { name: 'Compression', nick: 'squeeze', from: 0.25, to: 0.5, color: 1, text: 'Both valves close. The piston rises and squeezes the mixture into a tenth of its volume, which heats it and makes it burn hard.' },
    { name: 'Power', nick: 'bang', from: 0.5, to: 0.75, color: 2, text: 'The spark plug fires. The burning gas expands and shoves the piston down, and the connecting rod turns that push into crankshaft rotation.' },
    { name: 'Exhaust', nick: 'blow', from: 0.75, to: 1.0, color: 3, text: 'The exhaust valve opens and the rising piston pushes the spent gas out. The flywheel carries the crank round to start again.' },
  ],
  facts: [
    { label: 'Cycle', value: '720° of crank' },
    { label: 'Power strokes', value: '1 per 2 turns' },
    { label: 'Compression ratio', value: '≈ 10 : 1' },
    { label: 'Camshaft speed', value: '½ crank speed' },
  ],
  controls: [
    { key: 'throttle', label: 'Throttle', min: 0, max: 1, step: 0.01, value: 0.3, format: (v) => `${Math.round(v * 100)} %`, hint: 'More throttle, more fuel, faster cycles.' },
  ],
  quiz: [
    { q: 'How many crankshaft turns does one full four-stroke cycle take?', options: ['One', 'Two', 'Four'], answer: 1, why: 'Each stroke is half a turn, and there are four strokes: 720 degrees.' },
    { q: 'Which stroke actually pushes the crankshaft round?', options: ['Intake', 'Compression', 'Power', 'Exhaust'], answer: 2, why: 'Only the power stroke adds energy. The flywheel carries the other three.' },
    { q: 'Why does the camshaft turn at half the crank speed?', options: ['To save fuel', 'Each valve opens once per two crank turns', 'It is cheaper to build'], answer: 1, why: 'Each valve opens once per cycle, and a cycle is two crank turns.' },
  ],
  camera: { position: [5.2, 3.6, 7.4], target: [0, 1.55, 0] },

  build(S) {
    const { THREE, M, part, group, cyl, box, pipe, gear, spring, extrude, flow, tint, D2R, sliderCrank, bump, inside } = S;
    const R = 0.45, L = 1.4;                 // crank radius, rod length
    const HEAD = 2.45;                       // underside of the cylinder head
    const PISTON_H = 0.6, PIN_OFF = 0.12;    // piston height, wrist pin below piston centre

    // --- crankcase + cylinder (see-through) ---
    part(box(1.9, 1.5, 1.5), S.translucent(0x64748b, 0.08), { name: 'Crankcase', info: 'The housing that holds the crankshaft bearings and the oil.', position: [0, -0.05, 0], explode: [0, -0.5, 0] });
    part(pipe(0.66, 0.565, 1.6), M.glass, { name: 'Cylinder', info: 'The bore the piston slides in. Shown as glass so you can see inside.', position: [0, HEAD - 0.8, 0], label: true });

    // --- crankshaft ---
    const crank = group({ name: 'Crankshaft', info: 'Turns the up-and-down motion of the piston into rotation. The webs carry counterweights that balance the piston.', explode: [0, -0.45, 0.25] });
    part(cyl(0.13, 1.6).rotateX(Math.PI / 2), M.steel, { parent: crank });
    for (const z of [-0.2, 0.2]) {
      part(extrude([[-0.2, 0.6], [0.2, 0.6], [0.42, -0.1], [0.3, -0.42], [-0.3, -0.42], [-0.42, -0.1]], 0.1), M.dark, { parent: crank, position: [0, 0, z] });
    }
    part(cyl(0.1, 0.5).rotateX(Math.PI / 2), M.alloy, { parent: crank, position: [0, R, 0] });

    // --- flywheel ---
    const fly = part(gear(1.05, 72, 0.14, { hole: 0.13, spokes: 5, toothDepth: 0.05 }), M.iron, { name: 'Flywheel', info: 'A heavy wheel that stores energy from the power stroke and keeps the crank turning through the other three strokes.', position: [0, 0, -0.95], explode: [0, 0, -0.6] });

    // --- connecting rod ---
    const rod = group({ name: 'Connecting rod', info: 'Links the piston to the crank pin. It swings side to side as the crank turns.', explode: [0.5, 0, 0.35] });
    part(box(0.14, L, 0.12).translate(0, L / 2, 0), M.alloy, { parent: rod });
    part(cyl(0.17, 0.16).rotateX(Math.PI / 2), M.alloy, { parent: rod });
    part(cyl(0.12, 0.14).rotateX(Math.PI / 2), M.alloy, { parent: rod, position: [0, L, 0] });

    // --- piston ---
    const piston = group({ name: 'Piston', info: 'Slides up and down the cylinder. Rings around it seal the gas above from the crankcase below.', explode: [0, 0.35, 0] });
    part(cyl(0.55, PISTON_H), M.alloy, { parent: piston });
    for (const y of [0.18, 0.08, -0.02]) part(new THREE.TorusGeometry(0.552, 0.012, 6, 48).rotateX(Math.PI / 2), M.dark, { parent: piston, position: [0, y, 0], edges: false });
    part(cyl(0.07, 0.9).rotateX(Math.PI / 2), M.steel, { parent: piston, position: [0, -PIN_OFF, 0] });

    // --- gas in the chamber ---
    const gasMat = S.translucent(0x3b82f6, 0.35);
    const gas = part(cyl(0.548, 1, 40), gasMat, { edges: false });

    // --- cylinder head ---
    part(box(1.7, 0.55, 1.4), S.translucent(0x94a3b8, 0.1), { name: 'Cylinder head', info: 'Closes the top of the cylinder and holds the valves and the spark plug.', position: [0, HEAD + 0.275, 0], explode: [0, 0.9, 0] });

    // --- valves, springs, cams ---
    const valves = [];
    for (const [x, name, info, offset] of [
      [-0.27, 'Intake valve', 'Opens to let the air and fuel mixture in during the intake stroke.', 45],
      [0.27, 'Exhaust valve', 'Opens to let the burnt gas out during the exhaust stroke.', 315],
    ]) {
      const v = group({ name, info, explode: [x * 1.6, 1.2, 0] });
      part(cyl(0.035, 1.0).translate(0, 0.5, 0), M.steel, { parent: v });
      part(cyl(0.17, 0.05, 32, 0.12), M.alloy, { parent: v });
      v.position.set(x, HEAD, 0);
      const sp = part(spring(0.09, 7, 0.012), M.copper, { name: 'Valve spring', info: 'Snaps the valve shut again once the cam lobe has passed.', position: [x, HEAD + 0.55, 0], label: false, edges: false, explode: [x * 1.6, 1.2, 0] });
      const cam = part(extrude([[0, -0.36], [0.13, -0.27], [0.2, -0.08], [0.2, 0.08], [0.12, 0.17], [0, 0.2], [-0.12, 0.17], [-0.2, 0.08], [-0.2, -0.08], [-0.13, -0.27]], 0.14), M.steel, { name: x < 0 ? 'Intake cam' : 'Exhaust cam', info: 'An egg-shaped lobe on the camshaft. Its bump pushes the valve open once every two crank turns.', position: [x, HEAD + 1.2, 0], explode: [x * 1.6, 1.6, 0] });
      valves.push({ v, sp, cam, offset: offset * D2R });
    }
    part(cyl(0.06, 1.3).rotateZ(Math.PI / 2), M.steel, { name: 'Camshaft', info: 'Driven by a belt from the crankshaft at half its speed, so each valve opens once per cycle.', position: [0, HEAD + 1.2, -0.12], explode: [0, 1.6, 0] });

    // --- spark plug ---
    const plug = group({ name: 'Spark plug', info: 'Makes a spark across its tip at the end of compression, which lights the mixture.', explode: [0, 1.0, 0.4] });
    part(cyl(0.07, 0.4), M.plastic, { parent: plug, position: [0, 0.35, 0] });
    part(cyl(0.05, 0.2), M.steel, { parent: plug, position: [0, 0.08, 0] });
    plug.position.set(0, HEAD, 0.28);
    const spark = new THREE.Mesh(new THREE.SphereGeometry(0.16, 16, 12), new THREE.MeshBasicMaterial({ color: 0xffe08a, transparent: true, opacity: 0.9 }));
    spark.position.set(0, HEAD - 0.05, 0.28);
    S.root.add(spark);

    // --- flows ---
    const inFlow = flow([[-1.8, HEAD + 0.75, 0], [-0.9, HEAD + 0.55, 0], [-0.3, HEAD + 0.2, 0], [-0.25, HEAD - 0.3, 0]], { color: 0x60a5fa, count: 60, size: 0.05, spread: 0.06 });
    const outFlow = flow([[0.25, HEAD - 0.3, 0], [0.3, HEAD + 0.2, 0], [0.9, HEAD + 0.55, 0], [1.8, HEAD + 0.75, 0]], { color: 0x94a3b8, count: 60, size: 0.05, spread: 0.06 });
    part(S.tube([[-1.9, HEAD + 0.78, 0], [-0.9, HEAD + 0.58, 0], [-0.35, HEAD + 0.3, 0]], 0.15), M.glass, { name: 'Intake port', info: 'The passage the air and fuel mixture flows through to reach the intake valve.', edges: false });
    part(S.tube([[0.35, HEAD + 0.3, 0], [0.9, HEAD + 0.58, 0], [1.9, HEAD + 0.78, 0]], 0.15), M.glass, { name: 'Exhaust port', info: 'Carries the burnt gas away to the exhaust pipe.', edges: false });

    const HUE = [0x3b82f6, 0xf59e0b, 0xef4444, 0x94a3b8];
    const col = new THREE.Color();

    // --- sound: a recorded single-cylinder engine at this engine's real speed, plus the valves at the moment they move ---
    const engine = S.sound.engine('single');

    return {
      rate: (s) => 0.5 + s.controls.throttle * 1.8,
      update(t, s) {
        const a = t * 4 * Math.PI;                       // crank angle, 0 at top dead centre
        crank.rotation.z = -a;
        fly.rotation.z = -a;
        const pinX = R * Math.sin(a), pinY = R * Math.cos(a);
        const wristY = sliderCrank(a, R, L);
        rod.position.set(pinX, pinY, 0);
        rod.rotation.z = Math.atan2(pinX, wristY - pinY);
        piston.position.set(0, wristY + PIN_OFF, 0);

        const crown = wristY + PIN_OFF + PISTON_H / 2;
        gas.scale.y = Math.max(0.01, HEAD - crown);
        gas.position.y = (HEAD + crown) / 2;
        const ph = Math.min(3, Math.floor(t * 4));
        const k = (t * 4) % 1;
        col.set(HUE[ph]);
        if (ph === 2) col.lerp(new THREE.Color(0x94a3b8), k * 0.8);  // burning gas cools as it expands
        if (ph === 1) col.lerp(new THREE.Color(0xf59e0b), 0.3 + k * 0.7);
        gasMat.color.copy(col);
        gasMat.opacity = ph === 3 ? 0.25 * (1 - k * 0.6) : 0.35;
        tint(M.alloy, ph === 2 ? 0.25 * (1 - k) : 0);    // piston and rod warm briefly on the power stroke

        const lift = [0.15 * bump(t, 0.975, 0.275), 0.15 * bump(t, 0.725, 0.025)];
        valves.forEach(({ v, sp, cam, offset }, i) => {
          v.position.y = HEAD - lift[i];
          sp.scale.y = 0.4 - lift[i];                     // spring squeezes as the valve opens
          cam.rotation.z = -(a / 2) + offset;
        });

        const sparkOn = inside(t, 0.495, 0.53);
        spark.visible = sparkOn;
        spark.scale.setScalar(sparkOn ? 0.6 + Math.random() * 0.8 : 0.01);

        const thr = s.controls.throttle;
        engine.set({ rpm: 550 + 1250 * thr ** 1.3, load: 0.15 + thr * 0.85 });
        if (s.crossed(0.975)) S.sound.play('tick', { gain: 0.18, pan: -0.3 });        // intake valve lifts off its seat
        if (s.crossed(0.275)) S.sound.play('clack', { gain: 0.14, pan: -0.3 });       // intake valve snaps shut
        if (s.crossed(0.725)) S.sound.play('tick', { gain: 0.18, pan: 0.3 });         // exhaust valve opens
        if (s.crossed(0.025)) S.sound.play('clack', { gain: 0.14, pan: 0.3 });        // exhaust valve shuts

        inFlow.visible = lift[0] > 0.01;
        outFlow.visible = lift[1] > 0.01;
        inFlow.advance(s.dtCycle * 3 * (lift[0] / 0.15));
        outFlow.advance(s.dtCycle * 3 * (lift[1] / 0.15));
      },
      readouts: [
        { label: 'Crank angle', value: (t) => `${Math.round(t * 720)}°` },
        { label: 'Stroke', value: (t) => ['Intake', 'Compression', 'Power', 'Exhaust'][Math.min(3, Math.floor(t * 4))] },
        { label: 'Intake valve', value: (t) => (bump(t, 0.975, 0.275) > 0.05 ? { text: 'open', cls: 'on' } : 'closed') },
        { label: 'Exhaust valve', value: (t) => (bump(t, 0.725, 0.025) > 0.05 ? { text: 'open', cls: 'on' } : 'closed') },
        { label: 'Cylinder pressure', value: (t) => {
          const ph = Math.min(3, Math.floor(t * 4)), k = (t * 4) % 1;
          const bar = [0.9, 1 + 17 * k ** 2.2, 60 * (1 - k) ** 1.8 + 3, 1.2][ph];
          return ph === 2 && k < 0.3 ? { text: `${bar.toFixed(0)} bar`, cls: 'hot' } : `${bar.toFixed(1)} bar`;
        } },
      ],
    };
  },
};
