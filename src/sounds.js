// sounds.js - the ringing of a call, made with Web Audio, so there is no sound file.
let playing = null;

// "incoming" is a clear double tone, "outgoing" the quiet tone one knows from a phone.
export function startRinging(kind) {
  stopRinging();
  const audio = new AudioContext();
  const [tones, every, volume] = kind === "incoming" ? [[660, 880], 2000, 0.15] : [[425], 4000, 0.05];
  const ring = () => tones.forEach((frequency, i) => {
    const tone = audio.createOscillator();
    const gain = audio.createGain();
    const start = audio.currentTime + i * 0.35;
    const length = kind === "incoming" ? 0.3 : 1;
    tone.frequency.value = frequency;
    gain.gain.setValueAtTime(0, start);
    gain.gain.linearRampToValueAtTime(volume, start + 0.03);
    gain.gain.setValueAtTime(volume, start + length - 0.05);
    gain.gain.linearRampToValueAtTime(0, start + length);
    tone.connect(gain).connect(audio.destination);
    tone.start(start);
    tone.stop(start + length);
  });
  ring();
  playing = { audio, timer: setInterval(ring, every) };
}

export function stopRinging() {
  if (!playing) return;
  clearInterval(playing.timer);
  playing.audio.close();
  playing = null;
}
