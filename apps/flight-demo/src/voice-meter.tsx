import { useEffect, useRef, useState, type CSSProperties } from "react";

export function VoiceMeter(props: { active: boolean; stream: MediaStream | null }) {
  const levels = useMicrophoneLevels(props.stream, props.active);
  return <div className="demo-voice-meter" aria-hidden="true">{levels.map((level, index) => <span key={index} style={{ "--voice-level": level.toFixed(3) } as CSSProperties} />)}</div>;
}

function useMicrophoneLevels(stream: MediaStream | null, active: boolean) {
  const animationRef = useRef<number | null>(null);
  const [levels, setLevels] = useState(idleVoiceLevels);
  useEffect(() => {
    if (!stream || !active || window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      setLevels(idleVoiceLevels());
      return;
    }
    const context = new window.AudioContext();
    const analyser = context.createAnalyser();
    analyser.fftSize = 256;
    analyser.smoothingTimeConstant = 0.76;
    const source = context.createMediaStreamSource(stream);
    source.connect(analyser);
    const data = new Uint8Array(analyser.frequencyBinCount);
    let disposed = false;
    let lastRenderAt = 0;
    const readLevel = () => {
      analyser.getByteTimeDomainData(data);
      let sum = 0;
      for (const sample of data) sum += ((sample - 128) / 128) ** 2;
      const nextLevel = Math.min(1, Math.max(0.08, Math.sqrt(sum / data.length) * 5.6));
      const now = performance.now();
      if (now - lastRenderAt >= 50) {
        lastRenderAt = now;
        setLevels((current) => current.map((value, index) => (value * 0.58) + (Math.min(1, nextLevel * (0.78 + ((index % 4) * 0.08)) + 0.05) * 0.42)));
      }
      if (!disposed) animationRef.current = window.requestAnimationFrame(readLevel);
    };
    void context.resume().catch(() => undefined);
    readLevel();
    return () => {
      disposed = true;
      if (animationRef.current !== null) window.cancelAnimationFrame(animationRef.current);
      source.disconnect();
      analyser.disconnect();
      void context.close();
    };
  }, [active, stream]);
  return levels;
}

function idleVoiceLevels() {
  return [0.2, 0.34, 0.48, 0.66, 0.86, 0.72, 0.54, 0.38, 0.24, 0.4, 0.58, 0.32];
}
