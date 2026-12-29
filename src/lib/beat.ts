// A slow heartbeat for "working…" indicators. A CSS animation redraws the whole window at the screen's refresh rate
// (240 times a second on a gaming laptop) for as long as it runs, which costs more than the rest of the app together.
// This ticks 8 times a second, touches only the indicators, and does nothing when there are none or the window is hidden.
const BLINK = '.dot.building, .pulse, .typing', TURN = '.gear-spin, .mic-spin';
let n = 0;
setInterval(() => {
  if (document.hidden) return;
  n++;
  if (n % 4 === 0) document.querySelectorAll<HTMLElement>(BLINK).forEach((e) => e.classList.toggle('low', n % 8 === 0));
  document.querySelectorAll<HTMLElement>(TURN).forEach((e) => (e.style.transform = `rotate(${(n * (e.classList.contains('mic-spin') ? 45 : 7.5)) % 360}deg)`));
}, 125);
export {};
