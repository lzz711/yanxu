import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { BookOpen, ScrollText } from "lucide-react";
import { campusFloor, onMap } from "./campusMap";
import { campusRoles, type OfficeRole } from "./campusRegistry";
import { commissionSteps } from "./campusWorkflow";
import type { D } from "./domain";
import { officeDistance, planOfficeWalk, type OfficePoint } from "./officeWorld";
import { makePigeonFlight, pigeonPoseAt, type PigeonPose } from "./pigeonFlight";

const counter = onMap(337, 891);
const perch = onMap(297, 869);

function beside(point: OfficePoint): OfficePoint {
  const [x, y] = point;
  const choices: OfficePoint[] = [[x - 2.7, y + 1.5], [x + 2.7, y + 1.2], [x - 2.4, y - .3], [x + 2.4, y]];
  return choices.find(campusFloor.walkable) ?? point;
}

export function CampusCourier({ project, reenact, playerPosition, onMove, onHandoff, onOpen, onDelivery }: {
  project: D | null;
  reenact: boolean;
  playerPosition: { current: OfficePoint };
  onMove: (point: OfficePoint) => void;
  onHandoff: (handoff: { role: OfficeRole; text: string } | null) => void;
  onOpen: () => void;
  onDelivery: (projectId: string) => void;
}) {
  const [finished, setFinished] = useState<Set<string>>(() => new Set());
  const [pose, setPose] = useState({ point: counter, facing: 1, moving: false });
  const position = useRef(counter);
  const initialBird: PigeonPose = { point: perch, facing: 1, frame: 0, lift: 0, phase: "perched" };
  const [bird, setBird] = useState(initialBird);
  const birdPosition = useRef(initialBird);
  const move = useRef(onMove);
  move.current = onMove;
  const steps = useMemo(() => reenact ? commissionSteps(project) : [], [project, reenact]);
  const active = ["queued", "running", "pausing"].includes(project?.status || "");
  const finalStep = steps.find(step => step.kind === "deliver");
  // Once the result is ready, skip queued scenes from earlier research stages.
  const next = finalStep ? (!finished.has(finalStep.id) ? finalStep : undefined) :
    active ? steps.find(step => !finished.has(step.id)) : undefined;
  const delivered = finished.has("deliver");
  const carryingMail = next?.kind === "dispatch" || next?.kind === "collect";

  useEffect(() => {
    if (!next) return;
    const step = next;
    const target = beside(step.role ? campusRoles[step.role].position : playerPosition.current);
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const airborne = step.kind === "dispatch" || step.kind === "collect";
    const flight = airborne ? makePigeonFlight(
      birdPosition.current.point, target, birdPosition.current.facing, reduced,
    ) : null;
    const walkDelay = flight?.duration || 0;
    const start = step.kind === "deliver" ? beside(target) : position.current;
    const path = airborne ? [start] : [start, ...planOfficeWalk(start, target, campusFloor)];
    const distances = path.slice(1).map((point, index) => officeDistance(path[index], point));
    const distance = distances.reduce((sum, leg) => sum + leg, 0);
    const walkTime = !reduced && distance > 0 ? Math.min(600, Math.max(350, distance * 34)) : 0;
    const travelTime = walkDelay + walkTime;
    let frame = 0;
    let birdLanded = false;
    let arrived = false;
    const begin = performance.now();
    const projectId = project?.id;
    if (step.kind === "deliver") {
      setBird(initialBird);
      birdPosition.current = initialBird;
      present(start, false);
    }

    function present(point: OfficePoint, moving: boolean) {
      const facing = Math.sign(point[0] - position.current[0]);
      position.current = point;
      setPose(previous => ({ point, facing: facing || previous.facing, moving }));
      move.current(point);
    }

    function tick(now: number) {
      const elapsed = now - begin;
      if (flight && !birdLanded) {
        const flightPose = pigeonPoseAt(flight, elapsed);
        birdPosition.current = flightPose;
        setBird(flightPose);
        move.current(flightPose.point);
        birdLanded = flightPose.phase === "perched";
      }
      if (!airborne && elapsed >= walkDelay && elapsed < travelTime) {
        let x = distance * (elapsed - walkDelay) / walkTime;
        let leg = 0;
        while (leg < distances.length - 1 && x > distances[leg]) x -= distances[leg++];
        const [ax, ay] = path[leg], [bx, by] = path[leg + 1];
        const fraction = distances[leg] ? x / distances[leg] : 1;
        present([ax + (bx - ax) * fraction, ay + (by - ay) * fraction], true);
      } else if (elapsed >= travelTime && !arrived) {
        arrived = true;
        if (!airborne) present(reduced ? target : path.at(-1) ?? target, false);
        if (step.role) onHandoff({ role: step.role, text: {
          dispatch: "收到委托", collect: "交出笔记", assemble: "整理成册", deliver: "",
        }[step.kind] });
      }
      if (elapsed >= travelTime + (reduced ? 0 : step.kind === "deliver" ? 180 : 420)) {
        setFinished(previous => new Set(previous).add(step.id));
        if (step.kind === "deliver" && projectId) onDelivery(projectId);
      } else frame = requestAnimationFrame(tick);
    }

    frame = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(frame);
      onHandoff(null);
    };
  }, [next?.id, onHandoff, onDelivery, playerPosition]);

  const Icon = next?.kind === "deliver" || delivered ? BookOpen : ScrollText;
  const accepted = reenact && ["queued", "running"].includes(project?.status || "") && !steps.length;
  const showClerkStatus = (!carryingMail && !!next) || accepted;
  const birdStatus = carryingMail ? next?.label : "";
  return <>
    <div className="campus-pigeon" aria-hidden="true" data-flight={bird.phase} data-frame={bird.frame}
      style={{
        left: bird.point[0] + "%", top: bird.point[1] + "%",
        zIndex: bird.phase === "perched" ? 4 + Math.round(bird.point[1]) : 106,
        "--pigeon-direction": bird.facing,
        "--pigeon-lift": bird.lift + "cqw",
        "--pigeon-shadow": Math.max(.12, .56 - bird.lift * .095),
        "--pigeon-frame-x": bird.frame % 4 * 100 / 3 + "%",
        "--pigeon-frame-y": Math.floor(bird.frame / 4) * 100 / 3 + "%",
      } as CSSProperties}>
      <span className="campus-pigeon-shadow" />
      <span className="campus-pigeon-body">
        {birdStatus && <span className="campus-work-bubble"><ScrollText size={13} />{birdStatus}</span>}
        <span className="campus-pigeon-sprite" data-idle={!birdStatus && bird.phase === "perched"} />
      </span>
    </div>
    <button type="button" className="campus-resident campus-courier" aria-label="接待员"
    data-moving={!!next && pose.moving} data-courier={next?.kind || (delivered ? "delivered" : "idle")}
    style={{ left: pose.point[0] + "%", top: pose.point[1] + "%", zIndex: next || delivered ? 108 : 3 + Math.round(pose.point[1]),
      "--direction": pose.facing } as CSSProperties} onClick={onOpen}>
    <span className="campus-courier-sprite" aria-hidden="true" />
    {showClerkStatus && <span className="campus-work-bubble"><Icon size={13} aria-hidden="true" />
      {next?.label || "已接下委托"}</span>}
    {!showClerkStatus && <span className="campus-resident-name" aria-hidden="true">接待员</span>}
    </button>
  </>;
}
