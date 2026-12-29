// Worked example: a least-recently-used (LRU) cache.
// simulate() is the real algorithm and records a frame for every step; draw() only shows what a frame says.
const REQUESTS = ['A', 'B', 'C', 'A', 'D', 'E', 'A', 'F', 'B', 'A'];

export default {
  title: 'How a <em>cache</em> decides what to forget',
  subtitle: 'A small fast memory keeps what was used last, and drops what has been left alone the longest.',
  kicker: 'Workshop · computing',
  pace: 1.6,
  controls: [
    { key: 'size', label: 'Places in the cache', min: 2, max: 6, step: 1, value: 3, hint: 'More places means fewer slow trips.' },
    { key: 'slow', label: 'Slow memory takes', min: 20, max: 200, step: 10, value: 100, format: (v) => `${v} ns` },
    { key: 'rule', label: 'What to drop', options: [{ value: 'lru', label: 'Longest unused' }, { value: 'fifo', label: 'First one in' }], value: 'lru' },
  ],
  presets: [{ name: 'Tiny', set: { size: 2 } }, { name: 'Roomy', set: { size: 5 } }],
  stages: [
    { name: 'A request arrives', nick: 'ask', color: 0, focus: ['app', 'cache', 'asks', 'ask'], text: 'The program asks for one item. The cache is checked first, because looking there is about a hundred times faster than going to the slow memory.' },
    { name: 'Hit: it is already there', nick: 'hit', color: 4, focus: ['cache', 'place', 'app', 'answer'], text: 'The item is found, so it goes straight back. It also moves to the front of the line, because it has just been used.' },
    { name: 'Miss: fetch it', nick: 'miss', color: 1, focus: ['memory', 'cache', 'place', 'fetch'], text: 'The item is missing, so it has to come from the slow memory. A copy is kept at the front, in case it is needed again soon.' },
    { name: 'Full: drop the last one', nick: 'drop', color: 2, focus: ['cache', 'place', 'memory'], text: 'There is no free place left, so the item at the far end has to go. With the usual rule that is the one nobody has used for the longest time, which makes it the safest one to forget.' },
  ],
  simulate(c) {
    const frames = [];
    let line = [], hits = 0, misses = 0, time = 0;
    const add = (stage, say, more = {}) => frames.push({ stage, say, line: [...line], hits, misses, time, ...more });
    REQUESTS.forEach((key, n) => {
      add(0, `Request ${n + 1}: the program asks for ${key}.`, { n, ask: key });
      if (line.includes(key)) {
        hits++; time += 1;
        if (c.rule === 'lru') line = [key, ...line.filter((k) => k !== key)];
        add(1, c.rule === 'lru' ? `${key} is there. It moves to the front.` : `${key} is there. It keeps its place in the line.`, { n, hit: key });
        return;
      }
      misses++; time += c.slow;
      if (line.length >= c.size) {
        const gone = line[line.length - 1];
        line = line.slice(0, -1);
        add(3, `No room for ${key}, so ${gone} is dropped.`, { n, gone });
      }
      line = [key, ...line];
      add(2, `${key} comes from the slow memory and takes the front place.`, { n, fetched: key });
    });
    return frames;
  },
  draw(D, f, c) {
    // the requests, with the present one lit
    D.row('asks', { x: 170, y: 60, w: 50, h: 42, gap: 8, label: 'Requests, in order', items: REQUESTS.map((k, i) => ({ text: k, state: i === f.n ? 'on' : i < f.n ? 'off' : '', tone: i === f.n ? 'blue' : 'plain' })) });
    D.box('app', { x: 110, y: 230, w: 130, h: 76, text: 'Program', sub: f.ask ? `needs ${f.ask}` : '', info: 'The program that needs data. It asks for one item at a time and has to wait until it arrives.' });
    const x0 = 330;
    D.area('cache', { x: x0 + (c.size - 1) * 38, y: 230, w: c.size * 76 + 24, h: 120, text: 'Cache: newest first', info: 'A small, very fast memory. It holds only a few items, so it must choose which ones are worth keeping.' });
    D.row('place', { x: x0, y: 240, w: 68, h: 60, gap: 8, slots: c.size, items: f.line.map((k) => ({ id: `item ${k}`, text: k, tone: k === f.hit ? 'green' : k === f.fetched ? 'amber' : 'plain', state: k === f.hit || k === f.fetched ? 'on' : '' })) });
    D.box('memory', { x: 440, y: 440, w: 240, h: 70, shape: 'db', text: 'Slow memory', sub: `${c.slow} ns each trip`, info: 'The big main memory. It holds everything, but every trip to it takes a long time.' });
    if (f.gone) D.box(`item ${f.gone}`, { x: x0 + c.size * 76 + 70, y: 330, w: 68, h: 60, text: f.gone, tone: 'red', state: 'on' });
    if (f.ask) { D.link('ask', { from: 'app', to: 'cache', tone: 'blue', state: 'on' }); D.send('ask dot', { from: 'app', to: 'cache', text: f.ask }); }
    if (f.hit) { D.link('answer', { from: 'cache', to: 'app', tone: 'green', state: 'on', text: '1 ns' }); D.send('answer dot', { from: 'cache', to: 'app', text: f.hit, tone: 'green' }); }
    if (f.fetched) { D.link('fetch', { from: 'memory', to: 'cache', tone: 'amber', state: 'on', text: `${c.slow} ns` }); D.send('fetch dot', { from: 'memory', to: 'cache', text: f.fetched, tone: 'amber' }); }
  },
  readouts: [
    { label: 'Found in the cache', value: (f) => `${f.hits} of ${f.hits + f.misses}` },
    { label: 'Hit rate', value: (f) => ({ text: f.hits + f.misses ? `${Math.round((100 * f.hits) / (f.hits + f.misses))} %` : '0 %', cls: f.hit ? 'good' : '' }) },
    { label: 'Total waiting', value: (f) => `${f.time} ns` },
  ],
  tasks: [
    { ask: 'Use the fewest places that still finds at least 4 of the 10 requests in the cache.', hint: 'Watch how often B is asked for, and when.', check: (c, frames) => c.size === 6 && frames[frames.length - 1].hits >= 4, why: 'Only with 6 places is B still there when it is asked for the second time.' },
    { ask: 'Keep 3 places, but make the cache do worse by changing one thing.', hint: 'A is asked for again and again.', check: (c, frames) => c.size === 3 && frames[frames.length - 1].hits < 3, why: 'Dropping the first one in throws out A, although A is the item used most.' },
  ],
  simplified: ['Real caches hold thousands of items and look one up in a single step, without searching the line.', 'Times are rounded: about 1 ns for a cache and 100 ns for main memory.'],
  facts: [{ label: 'Cache in a phone chip', value: '8 to 32 MB' }, { label: 'Cache lookup', value: 'about 1 ns' }, { label: 'Main memory', value: 'about 100 ns' }],
  quiz: [
    { q: 'Which item is dropped when an LRU cache is full?', options: ['The newest', 'The one unused for longest', 'The biggest'], answer: 1, why: 'What has not been used for a long time is the least likely to be needed next.' },
    { q: 'What happens to an item that is found in the cache?', options: ['It is deleted', 'It moves to the front', 'Nothing'], answer: 1, why: 'It was just used, so it goes to the safe end of the line.' },
    { q: 'Why is a miss so slow?', options: ['The data comes from the big slow memory', 'The cache is cleaned', 'The program restarts'], answer: 0, why: 'A trip to main memory takes about a hundred times longer.' },
  ],
};
