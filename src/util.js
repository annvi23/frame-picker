// ffmpeg 顯示的影格率只有兩位小數，還原成精確值，長片的影格編號才不會偏移
function exactFps(f) {
  const base = Math.round(f);
  const ntsc = (base * 1000) / 1001;
  return Math.abs(f - ntsc) < 0.006 && Math.abs(f - base) > 0.006 ? ntsc : f;
}

function parseProbe(log) {
  const line = log.split('\n').find((l) => /Stream #.*Video:/.test(l) && !/attached pic/.test(l));
  if (!line) return null;
  const size = /, (\d{2,5})x(\d{2,5})/.exec(line);
  const fps = /([\d.]+)(k?) fps/.exec(line) || /([\d.]+)(k?) tbr/.exec(line);
  const dur = /Duration: (\d+):(\d+):([\d.]+)/.exec(log);
  if (!size) return null;
  return {
    width: +size[1],
    height: +size[2],
    fps: exactFps(fps ? +fps[1] * (fps[2] ? 1000 : 1) : 30) || 30,
    duration: dur ? +dur[1] * 3600 + +dur[2] * 60 + +dur[3] : 0,
    codec: /Video: (\w+)/.exec(line)[1],
    colorTagged: /bt709|bt2020|smpte170m|bt470/.test(line),
  };
}

const p = (n, l = 2) => String(n).padStart(l, '0');
function fileClock(time) {
  const ms = Math.round(time * 1000);
  return `${p(Math.floor(ms / 3600000))}-${p(Math.floor(ms / 60000) % 60)}-${p(Math.floor(ms / 1000) % 60)}.${p(ms % 1000, 3)}`;
}
const buildName = ({ video, frame, time }) => `${video}_${fileClock(time)}_F${p(frame, 6)}`;
const buildGifName = ({ video, from, to, fps }) => `${video}_${fileClock(from / fps)}_${fileClock(to / fps)}`;

module.exports = { parseProbe, exactFps, buildName, buildGifName };
