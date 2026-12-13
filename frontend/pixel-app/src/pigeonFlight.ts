import { officeDistance, type OfficePoint } from "./officeWorld";

export type PigeonPose = {
  point: OfficePoint;
  facing: number;
  frame: number;
  lift: number;
  phase: "perched" | "takeoff" | "flap" | "glide" | "landing";
};

export function makePigeonFlight(start: OfficePoint, target: OfficePoint, previousFacing: number, reduced: boolean) {
  const distance = officeDistance(start, target);
  const facing = Math.sign(target[0] - start[0]) || previousFacing;
  const duration = reduced || distance < .4 ? 0 : Math.min(1650, 810 + distance * 17);
  const peak = Math.min(4.1, 1.3 + distance * .063);
  return { start, target, facing, distance, duration, peak };
}

export function pigeonPoseAt(flight: ReturnType<typeof makePigeonFlight>, elapsed: number): PigeonPose {
  if (elapsed >= flight.duration) {
    return { point: flight.target, frame: 0, lift: 0, facing: flight.facing, phase: "perched" };
  }
  const progress = Math.max(0, elapsed / flight.duration);
  const t = progress * progress * (3 - 2 * progress);
  const arc = Math.sin(Math.PI * t);
  const [x, y] = flight.start;
  const [targetX, targetY] = flight.target;
  const point: OfficePoint = [x + (targetX - x) * t, y + (targetY - y) * t - Math.min(3.2, flight.distance * .07) * arc];
  const lift = flight.peak * Math.sin(Math.PI * progress) ** 1.1;
  const remaining = flight.duration - elapsed;
  const pose = { point, lift, facing: flight.facing };
  if (elapsed < 200) return { ...pose, phase: "takeoff", frame: 3 + Math.min(2, Math.floor(elapsed / 67)) };
  if (remaining <= 255) return { ...pose, phase: "landing", frame: 13 + Math.min(2, Math.floor((255 - remaining) / 85)) };
  if (flight.distance >= 25 && progress > .48 && progress < .68) return { ...pose, phase: "glide", frame: 12 };
  return { ...pose, phase: "flap", frame: 4 + Math.floor((elapsed - 200) / 54) % 8 };
}
