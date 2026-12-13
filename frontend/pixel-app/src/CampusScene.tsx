import { useEffect, useRef, useState, type CSSProperties } from "react";
import { BookOpen, ClipboardList, Files, Library, MessageSquare, Plus, Printer, ScanText, Users, Workflow } from "lucide-react";
import { campusImage, campusFloor } from "./campusMap";
import { campusAsset } from "./campusAssets";
import { campusRoles, campusRooms, roleKeys, roomKeys, type CampusRoom, type OfficeRole } from "./campusRegistry";
import type { D } from "./domain";
import { officeDistance, type OfficePoint } from "./officeWorld";
import { PixelPlayer, type OfficeTarget } from "./PixelPlayer";
import { CampusCourier } from "./CampusCourier";
import { liveWork } from "./campusWorkflow";

const icons: Record<string, typeof Plus> = {
  new: Plus, reception: Files, assistant: MessageSquare, archive: Library, documents: Files,
  board: ClipboardList, plan: ClipboardList, workspace: Workflow, team: Users,
  review: ScanText, quality: Workflow, report: BookOpen, export: Printer,
};
const stations = roomKeys.flatMap(room => campusRooms[room].stations.map(station => ({ ...station, room })));

function closestRoom(point: OfficePoint) {
  return roomKeys.reduce((closest, room) => officeDistance(point, campusRooms[room].arrival) <
    officeDistance(point, campusRooms[closest].arrival) ? room : closest);
}

export function CampusScene({ room, area, travel, projectId, project, reenact, follow, blocked, focused, onArea, onSelect, onDelivery, onExplore }: {
  room: CampusRoom;
  area: CampusRoom;
  travel: number;
  projectId: string | null;
  project: D | null;
  reenact: boolean;
  follow: boolean;
  blocked: boolean;
  focused?: OfficeRole;
  onArea: (area: CampusRoom) => void;
  onSelect: (target: string) => void;
  onDelivery: (projectId: string) => void;
  onExplore: () => void;
}) {
  const scene = useRef<HTMLDivElement>(null);
  const floor = useRef<HTMLDivElement>(null);
  const targets = useRef<OfficeTarget[]>([]);
  const position = useRef(campusRooms[room].arrival);
  const [walkTo, setWalkTo] = useState<OfficePoint | null>(null);
  const [visit, setVisit] = useState<OfficeRole>();
  const visitRef = useRef<OfficeRole | undefined>(undefined);
  const [cycle, setCycle] = useState(0);
  const [handoff, setHandoff] = useState<{ role: OfficeRole; text: string } | null>(null);
  const arrival = campusRooms[room].arrival;
  const nearConversation = !!focused && officeDistance(campusRoles[focused].position, position.current) < 5;
  const spawn = nearConversation || officeDistance(arrival, position.current) < 8 ? position.current : arrival;
  useEffect(() => {
    setWalkTo(null);
    visitRef.current = undefined;
    setVisit(undefined);
    position.current = spawn;
    onArea(room);
    const recenter = () => {
      if (scene.current && floor.current) {
        scene.current.scrollLeft = floor.current.offsetWidth * position.current[0] / 100 - scene.current.clientWidth / 2;
      }
    };
    recenter();
    window.addEventListener("resize", recenter);
    return () => window.removeEventListener("resize", recenter);
  }, [room, travel]);
  useEffect(() => {
    if (blocked) {
      setWalkTo(null);
      visitRef.current = undefined;
      setVisit(undefined);
    }
  }, [blocked]);
  useEffect(() => {
    if (blocked || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const timer = window.setInterval(() => {
      if (!document.hidden) setCycle(value => value + 1);
    }, 180);
    return () => clearInterval(timer);
  }, [blocked]);

  const working = liveWork(project);
  const residents = roleKeys.map((key, index) => {
    const role = campusRoles[key];
    const phase = (cycle + index * 7) % 105;
    const status = handoff?.role === key ? handoff.text : working.get(role.actor);
    const active = working.has(role.actor);
    const conversing = nearConversation && key === focused;
    const [x, y] = role.position;
    const route: OfficePoint = [x + 1.7, y + .35];
    const canRoam = campusFloor.walkable(route);
    const roaming = canRoam && !active && phase >= 55 && phase < 94;
    const stride = roaming ? Math.sin((phase - 55) / 39 * Math.PI) : 0;
    const place: OfficePoint = [x + stride * (route[0] - x), y + stride * (route[1] - y)];
    const facing = conversing ? Math.sign(position.current[0] - place[0]) || 1 : roaming && phase >= 75 ? -1 : 1;
    return { key, role, place, active, status, conversing, roaming: roaming && !conversing, facing,
      occupied: active || (!conversing && phase < 40) };
  });
  targets.current = [
    ...stations.map(({ id, entrance }) => ({ id, position: entrance })),
    ...residents.map(({ key, place }) => ({ id: "role:" + key, position: place })),
  ];

  function updatePosition(point: OfficePoint) {
    position.current = point;
    const closest = closestRoom(point);
    if (area !== closest && officeDistance(point, campusRooms[closest].arrival) < 9) onArea(closest);
    const viewport = scene.current;
    if (!floor.current || !viewport) return;
    const x = floor.current.offsetWidth * point[0] / 100;
    const margin = viewport.clientWidth * .23;
    if (x < viewport.scrollLeft + margin) viewport.scrollLeft = x - margin;
    if (x > viewport.scrollLeft + viewport.clientWidth - margin) {
      viewport.scrollLeft = x - viewport.clientWidth + margin;
    }
  }

  function finishVisit(arrived: boolean) {
    const key = visitRef.current;
    if (!key) return;
    visitRef.current = undefined;
    setVisit(undefined);
    if (arrived) {
      onArea(closestRoom(position.current));
      onSelect("role:" + key);
    }
  }

  function approach(key: OfficeRole) {
    onExplore();
    const point = campusRoles[key].position;
    if (officeDistance(position.current, point) <= 3) {
      setWalkTo(null);
      visitRef.current = key;
      finishVisit(true);
      return;
    }
    const [x, y] = point;
    const options: OfficePoint[] = [[x - 2.3, y + .5], [x + 2.3, y + .5], [x, y + 3.5], [x, y - 3.5]];
    const goal = options.filter(campusFloor.walkable)
      .sort((a, b) => officeDistance(position.current, a) - officeDistance(position.current, b))[0] || point;
    visitRef.current = key;
    setVisit(key);
    setWalkTo([goal[0], goal[1]]);
  }

  return <div className="campus-scene" data-room={room} ref={scene} aria-label="河畔研究所">
    <div className="campus-room-floor" ref={floor} data-free={!blocked} inert={blocked}
      style={{ backgroundImage: `url("${campusImage}")` }}
      onPointerDown={() => { if (follow) onExplore(); }}
      onClick={event => {
        if (blocked || event.target !== event.currentTarget || !event.detail) return;
        const bounds = event.currentTarget.getBoundingClientRect();
        const clicked: OfficePoint = [(event.clientX - bounds.left) / bounds.width * 100, (event.clientY - bounds.top) / bounds.height * 100];
        if (campusFloor.walkable(clicked)) {
          finishVisit(false);
          setWalkTo(clicked);
        }
      }}>
      {stations.map(({ id, name, marker, room: district }) => {
        const Icon = icons[id];
        return <button key={id} type="button" className="campus-station"
          style={{ left: marker[0] + "%", top: marker[1] + "%" }} data-nearby={area === district}
          onClick={() => { onArea(district); onSelect(id); }} aria-label={name}>
          <Icon size={15} aria-hidden="true" /><span className="campus-pin-name" aria-hidden="true">{name}</span>
        </button>;
      })}
      {residents.map(({ key, role, place, active, status, conversing, roaming, facing, occupied }) => (
        <button key={key} type="button" className="campus-resident" data-moving={roaming} data-working={active}
          data-occupied={occupied} data-district={role.room} aria-label={role.name} aria-pressed={conversing}
          style={{ left: place[0] + "%", top: place[1] + "%", zIndex: 2 + Math.round(place[1]),
            "--sprite": `url("${campusAsset(`campus/${key}.png`)}")`, "--direction": facing } as CSSProperties}
          onClick={() => approach(key)}>
          <span className="campus-sprite" aria-hidden="true" />
          {conversing
            ? <span className="campus-work-bubble campus-speech-dots campus-resident-speech" aria-hidden="true" />
            : status ? <span className="campus-work-bubble" aria-hidden="true">{status}</span>
              : <span className="campus-resident-name" aria-hidden="true">{role.name}</span>}
        </button>
      ))}
      <CampusCourier key={projectId || "empty"} project={project} reenact={reenact} playerPosition={position}
        onHandoff={setHandoff} onOpen={() => onSelect("clerk")} onDelivery={onDelivery}
        onMove={point => {
          if (follow && !blocked && floor.current && scene.current && scene.current.scrollWidth > scene.current.clientWidth) {
            scene.current.scrollLeft = floor.current.offsetWidth * point[0] / 100 - scene.current.clientWidth / 2;
          }
        }} />
      <PixelPlayer key={room + ":" + travel} blocked={blocked} targets={targets} onOpen={onSelect} walkTo={walkTo}
        map={campusFloor} spawn={spawn} onPosition={updatePosition} onWalkEnd={finishVisit}
        chatting={nearConversation} showDestination={!visit} interactionRadius={2.8} />
    </div>
  </div>;
}
