import { useEffect, useRef, useState } from "react";

type ResearcherState = "idle" | "listening" | "thinking" | "speaking";

const positions = {
  idle: "0% 0%",
  blink: "50% 0%",
  speaking: "100% 0%",
  listening: "0% 100%",
  thinking: "50% 100%",
  greet: "100% 100%",
};

export function DigitalResearcher({ state, readMouth, greeting }: {
  state: ResearcherState;
  readMouth: () => number;
  greeting: number;
}) {
  const [mouthOpen, setMouthOpen] = useState(false);
  const [blink, setBlink] = useState(false);
  const [greet, setGreet] = useState(false);
  const [reducedMotion, setReducedMotion] = useState(false);
  const mouth = useRef(readMouth);

  useEffect(() => { mouth.current = readMouth; }, [readMouth]);
  useEffect(() => {
    const preference = window.matchMedia("(prefers-reduced-motion: reduce)");
    const sync = () => setReducedMotion(preference.matches);
    sync();
    preference.addEventListener("change", sync);
    return () => preference.removeEventListener("change", sync);
  }, []);

  useEffect(() => {
    setMouthOpen(false);
    if (state !== "speaking" || reducedMotion) return;
    const timer = window.setInterval(() => {
      const level = mouth.current();
      setMouthOpen(open => level > (open ? 0.07 : 0.14));
    }, 70);
    return () => window.clearInterval(timer);
  }, [state, reducedMotion]);

  useEffect(() => {
    setBlink(false);
    if (state !== "idle" || greet || reducedMotion) return;
    let reopen = 0;
    const timer = window.setInterval(() => {
      setBlink(true);
      reopen = window.setTimeout(() => setBlink(false), 150);
    }, 4600);
    return () => {
      window.clearInterval(timer);
      window.clearTimeout(reopen);
    };
  }, [state, greet, reducedMotion]);

  useEffect(() => {
    if (!greeting) return;
    setGreet(true);
    const timer = window.setTimeout(() => setGreet(false), 1600);
    return () => window.clearTimeout(timer);
  }, [greeting]);

  const pose = state === "speaking" ? (mouthOpen || reducedMotion ? "speaking" : "idle") :
    greet ? "greet" : state === "idle" && blink ? "blink" : state;

  return (
    <figure className="industry-digital-portrait" role="img"
      aria-label="穿着卷边裤、戴浅绿围巾的像素猫咪"
      data-renderer="2d" data-state={state} data-pose={pose}>
      <div className="industry-pixel-sprite" style={{ backgroundPosition: positions[pose] }} />
    </figure>
  );
}
