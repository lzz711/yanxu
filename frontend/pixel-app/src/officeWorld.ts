export type OfficePoint = readonly [number, number];
export type OfficeSpot = "reception" | "board" | "archive" | "team" | "report";

export const officeSpots: Record<OfficeSpot, { marker: OfficePoint; entrance: OfficePoint }> = {
  reception: { marker: [19, 74], entrance: [36, 75] },
  board: { marker: [51, 53], entrance: [51, 61] },
  archive: { marker: [21, 28], entrance: [24, 52] },
  team: { marker: [79, 17], entrance: [76, 51] },
  report: { marker: [81, 72], entrance: [74, 68] },
};

export const officeSpawn: OfficePoint = [50, 89];
const furniture = [
  [12, 18, 44, 47],
  [46, 17, 62, 36],
  [65, 18, 90, 45],
  [90, 17, 97, 48],
  [6, 61, 34, 88],
  [70, 73, 94, 87],
] as const;
const mapRatio = 1400 / 788;
const strideSpeed = 0.024;

export function officeDistance(a: OfficePoint, b: OfficePoint) {
  return Math.hypot(a[0] - b[0], (a[1] - b[1]) / mapRatio);
}

type FloorRect = readonly [number, number, number, number];
export type WalkMap = { walkable: (point: OfficePoint) => boolean; grid: Map<number, OfficePoint> };
const gridStep = 1;
const gridKey = ([x, y]: OfficePoint) => y * 100 + x;

export function createWalkMap([minX, minY, maxX, maxY]: FloorRect, obstacles: readonly FloorRect[] = [],
  includes?: (point: OfficePoint) => boolean): WalkMap {
  const walkable = ([x, y]: OfficePoint) => x >= minX && x <= maxX && y >= minY && y <= maxY &&
    (!includes || includes([x, y])) &&
    !obstacles.some(([left, top, right, bottom]) =>
      x > left - 1 && x < right + 1 && y > top - 1 && y < bottom + 1);
  const grid = new Map<number, OfficePoint>();
  for (let y = Math.ceil(minY / gridStep) * gridStep; y <= maxY; y += gridStep) {
    for (let x = Math.ceil(minX / gridStep) * gridStep; x <= maxX; x += gridStep) {
      const point: OfficePoint = [x, y];
      if (walkable(point)) grid.set(gridKey(point), point);
    }
  }
  return { walkable, grid };
}

const officeFloor = createWalkMap([6, 31, 95, 90], furniture);

function clearSegment([x, y]: OfficePoint, to: OfficePoint, map: WalkMap) {
  const dx = to[0] - x, dy = to[1] - y;
  const samples = Math.max(1, Math.ceil(Math.max(Math.abs(dx), Math.abs(dy)) / 0.1));
  for (let i = 1; i <= samples; i++) {
    if (!map.walkable([x + dx * i / samples, y + dy * i / samples])) return false;
  }
  return true;
}

const directions: OfficePoint[] = [[gridStep, 0], [-gridStep, 0], [0, gridStep], [0, -gridStep]];

function closestFloor(point: OfficePoint, map: WalkMap, reachable: (candidate: OfficePoint) => boolean) {
  let best: OfficePoint | undefined;
  let distance = Infinity;
  for (const candidate of map.grid.values()) {
    const delta = officeDistance(point, candidate);
    if (delta < distance && reachable(candidate)) {
      best = candidate;
      distance = delta;
    }
  }
  return best;
}

export function planOfficeWalk(start: OfficePoint, target: OfficePoint, map = officeFloor): OfficePoint[] {
  if (officeDistance(start, target) < 0.1) return [];
  if (clearSegment(start, target, map)) return [target];
  const startCell = closestFloor(start, map, point => clearSegment(start, point, map));
  const targetWalkable = map.walkable(target);
  const goalCell = closestFloor(target, map, point => !targetWalkable || clearSegment(point, target, map));
  if (!startCell || !goalCell) return [];

  const queue = [startCell];
  const visited = new Map<number, OfficePoint | null>([[gridKey(startCell), null]]);
  for (let cursor = 0; cursor < queue.length && !visited.has(gridKey(goalCell)); cursor++) {
    const cell = queue[cursor];
    for (const [dx, dy] of directions) {
      const key = gridKey([cell[0] + dx, cell[1] + dy]);
      const next = map.grid.get(key);
      if (!next || visited.has(key) || !clearSegment(cell, next, map)) continue;
      visited.set(key, cell);
      queue.push(next);
    }
  }
  if (!visited.has(gridKey(goalCell))) return [];

  const path: OfficePoint[] = [];
  for (let cell: OfficePoint | null = goalCell; cell; cell = visited.get(gridKey(cell)) ?? null) path.push(cell);
  path.reverse();
  if (targetWalkable) path.push(target);
  // Remove grid turns when a direct line stays on the floor.
  const corners: OfficePoint[] = [];
  let from = start;
  for (let i = 0; i < path.length;) {
    let end = path.length - 1;
    while (end > i && !clearSegment(from, path[end], map)) end--;
    from = path[end];
    corners.push(from);
    i = end + 1;
  }
  return corners;
}

export function followOfficeWalk(from: OfficePoint, to: OfficePoint, elapsedMs: number): OfficePoint {
  const distance = officeDistance(from, to);
  const step = strideSpeed * Math.min(elapsedMs, 40);
  if (distance <= step) return to;
  const progress = step / distance;
  return [from[0] + (to[0] - from[0]) * progress, from[1] + (to[1] - from[1]) * progress];
}

export function moveOfficePlayer(position: OfficePoint, dx: number, dy: number, elapsedMs: number, map = officeFloor): OfficePoint {
  if (!dx && !dy) return position;
  const scale = strideSpeed * Math.min(elapsedMs, 40) / Math.hypot(dx, dy);
  const [x, y] = position;
  const stepX: OfficePoint = [x + dx * scale, y];
  const [nextX] = map.walkable(stepX) ? stepX : position;
  const stepY: OfficePoint = [nextX, y + dy * scale * mapRatio];
  const nextY = map.walkable(stepY) ? stepY[1] : y;
  return nextX === x && nextY === y ? position : [nextX, nextY];
}
