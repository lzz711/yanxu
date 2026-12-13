import { createWalkMap, type OfficePoint } from "./officeWorld";
import { campusAsset } from "./campusAssets";

export const campusImage = campusAsset("campus/riverside.webp");

// Calibrated against the original 1672 × 941 map. Coordinates mark the feet of a sprite.
export function onMap(x: number, y: number): OfficePoint {
  return [x / 1672 * 100, y / 941 * 100];
}

const paths: readonly (readonly OfficePoint[])[] = [
  // Reception court and stone bridge
  [[227, 885], [275, 875], [351, 822], [392, 810], [472, 807], [554, 836], [600, 906], [527, 920], [233, 920]],
  [[399, 827], [399, 755], [431, 689], [474, 643], [524, 608], [563, 592],
    [585, 613], [540, 644], [499, 680], [474, 732], [473, 829]],
  // Archive forecourt and the paved link to the conservatory
  [[337, 539], [387, 526], [470, 535], [496, 508], [555, 511], [614, 493], [644, 524],
    [608, 561], [586, 602], [531, 626], [492, 575], [406, 555], [345, 556]],
  [[560, 568], [615, 558], [622, 600], [664, 614], [744, 629], [780, 649],
    [760, 675], [697, 649], [647, 644], [608, 632], [561, 616]],
  // Conservatory forecourt (around the tables) and the main stair
  [[752, 643], [809, 645], [825, 665], [921, 672], [940, 626], [1078, 619],
    [1119, 602], [1170, 607], [1202, 644], [1183, 680], [1108, 704], [880, 700], [777, 678]],
  [[1117, 612], [1120, 577], [1143, 537], [1155, 494], [1146, 469],
    [1222, 471], [1236, 495], [1227, 540], [1207, 574], [1184, 623]],
  // Research terrace, with a walkway between the door, benches and instruments
  [[1122, 449], [1154, 438], [1224, 447], [1286, 460], [1351, 458], [1428, 450],
    [1450, 445], [1500, 470], [1554, 482], [1631, 470], [1631, 486], [1560, 503],
    [1478, 484], [1420, 476], [1351, 483], [1272, 475], [1234, 499], [1163, 493], [1133, 474]],
  // Winding uphill lane
  [[552, 532], [583, 506], [635, 483], [679, 450], [732, 405], [774, 368],
    [778, 353], [749, 332], [705, 320], [639, 304], [564, 284], [517, 279],
    [479, 257], [482, 234], [518, 241], [548, 257], [579, 261], [643, 276],
    [710, 289], [764, 307], [815, 335], [846, 367], [830, 389], [779, 422],
    [726, 467], [675, 511], [624, 535], [585, 555]],
  // Clock garden and reading terrace
  [[630, 289], [640, 267], [694, 253], [748, 251], [792, 258], [819, 274],
    [842, 280], [882, 278], [913, 292], [897, 306], [837, 304], [799, 295], [737, 282], [689, 283], [659, 300]],
  [[234, 223], [290, 211], [350, 216], [406, 221], [479, 220], [514, 212],
    [539, 218], [528, 237], [511, 258], [475, 257], [452, 245], [349, 245], [276, 237], [231, 239]],
];

function insidePath([x, y]: OfficePoint, path: readonly OfficePoint[]) {
  let inside = false;
  for (let i = 0, j = path.length - 1; i < path.length; j = i++) {
    const [ax, ay] = path[i];
    const [bx, by] = path[j];
    if ((ay > y) !== (by > y) && x < (bx - ax) * (y - ay) / (by - ay) + ax) inside = !inside;
  }
  return inside;
}

export const campusFloor = createWalkMap([12, 20, 98, 98], [], ([x, y]) =>
  paths.some(path => insidePath([x / 100 * 1672, y / 100 * 941], path)));
