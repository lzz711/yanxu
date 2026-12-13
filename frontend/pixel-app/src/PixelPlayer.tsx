import { useEffect, useRef, useState, type CSSProperties, type RefObject } from "react";
import { followOfficeWalk, moveOfficePlayer, officeDistance, officeSpawn, planOfficeWalk, type OfficePoint, type WalkMap } from "./officeWorld";

export type OfficeTarget = { id: string; position: OfficePoint };
const vectors: Record<string, OfficePoint> = {
  w: [0, -1], arrowup: [0, -1],
  s: [0, 1], arrowdown: [0, 1],
  a: [-1, 0], arrowleft: [-1, 0],
  d: [1, 0], arrowright: [1, 0],
};

export function PixelPlayer({ blocked, targets, onOpen, walkTo, map, spawn = officeSpawn, onPosition, onWalkEnd, chatting, showDestination, interactionRadius = 7 }: {
  blocked: boolean;
  targets: RefObject<OfficeTarget[]>;
  onOpen: (id: string) => void;
  walkTo: OfficePoint | null;
  map?: WalkMap;
  spawn?: OfficePoint;
  onPosition?: (point: OfficePoint) => void;
  onWalkEnd?: (arrived: boolean) => void;
  chatting?: boolean;
  showDestination: boolean;
  interactionRadius?: number;
}) {
  const [motion, setMotion] = useState({ position: spawn, facing: 1, moving: false });
  const [destination, setDestination] = useState<OfficePoint | null>(null);
  const route = useRef<OfficePoint[]>([]);
  const lastMotion = useRef(motion);
  const onOpenRef = useRef(onOpen);
  onOpenRef.current = onOpen;
  const onPositionRef = useRef(onPosition);
  onPositionRef.current = onPosition;
  const walkEnd = useRef(onWalkEnd);
  walkEnd.current = onWalkEnd;

  useEffect(() => {
    route.current = !blocked && walkTo ? planOfficeWalk(lastMotion.current.position, walkTo, map) : [];
    setDestination(route.current.at(-1) ?? null);
    if (!blocked && walkTo && !route.current.length) walkEnd.current?.(officeDistance(lastMotion.current.position, walkTo) < .1);
  }, [walkTo, blocked, map]);

  useEffect(() => {
    if (blocked) return;
    const pressed = new Set<string>();
    let frame = 0, lastTime = 0;
    const closest = () => {
      let result: OfficeTarget | null = null, radius = interactionRadius;
      for (const target of targets.current) {
        const distance = officeDistance(lastMotion.current.position, target.position);
        if (distance < radius) {
          result = target;
          radius = distance;
        }
      }
      return result;
    };
    const tick = (time: number) => {
      const elapsed = lastTime ? time - lastTime : 16;
      lastTime = time;
      const active = [...pressed].map(key => vectors[key]);
      const dx = Math.sign(active.reduce((sum, direction) => sum + direction[0], 0));
      const dy = Math.sign(active.reduce((sum, direction) => sum + direction[1], 0));
      const previous = lastMotion.current;
      const waypoint = route.current[0];
      const next = waypoint ? followOfficeWalk(previous.position, waypoint, elapsed) :
        moveOfficePlayer(previous.position, dx, dy, elapsed, map);
      if (waypoint && next === waypoint) {
        route.current.shift();
        if (route.current.length === 0) setDestination(null);
      }
      const moved = next[0] !== previous.position[0] || next[1] !== previous.position[1];
      const facing = Math.sign(next[0] - previous.position[0]) || previous.facing;
      if (moved || moved !== previous.moving || facing !== previous.facing) {
        lastMotion.current = { position: next, facing, moving: moved };
        setMotion(lastMotion.current);
        if (moved) onPositionRef.current?.(next);
      }
      if (waypoint && next === waypoint && !route.current.length) walkEnd.current?.(true);
      frame = requestAnimationFrame(tick);
    };
    const down = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey ||
          (event.target instanceof HTMLElement &&
            (event.target.matches("input, textarea, select") || event.target.isContentEditable))) return;
      const key = event.key.toLowerCase();
      if (vectors[key]) {
        event.preventDefault();
        if (route.current.length) walkEnd.current?.(false);
        route.current = [];
        setDestination(null);
        pressed.add(key);
      } else if (key === "e" && !event.repeat) {
        const target = closest();
        if (target) onOpenRef.current(target.id);
      }
    };
    const up = (event: KeyboardEvent) => pressed.delete(event.key.toLowerCase());
    const clear = () => {
      pressed.clear();
      if (route.current.length) walkEnd.current?.(false);
      route.current = [];
      setDestination(null);
      lastTime = 0;
    };
    frame = requestAnimationFrame(tick);
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    window.addEventListener("blur", clear);
    document.addEventListener("visibilitychange", clear);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
      window.removeEventListener("blur", clear);
      document.removeEventListener("visibilitychange", clear);
    };
  }, [blocked, targets, map, interactionRadius]);

  return <>
    {!blocked && showDestination && destination && <span className="pixel-walk-target" aria-hidden="true"
      style={{ left: destination[0] + "%", top: destination[1] + "%" }} />}
    <div className="pixel-player" data-moving={!blocked && motion.moving}
      data-position={motion.position.map(value => value.toFixed(2)).join(",")}
      style={{ left: `${motion.position[0]}%`, top: `${motion.position[1]}%`,
        zIndex: 2 + Math.round(motion.position[1]), "--facing": motion.facing } as CSSProperties}>
      <span className="pixel-player-sprite" aria-hidden="true" />
      <span className="pixel-player-label">你</span>
      {chatting && <span className="campus-work-bubble campus-speech-dots campus-player-speech" aria-hidden="true" />}
    </div>
  </>;
}
