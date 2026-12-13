import { useEffect, useRef } from "react";
import {
  Box3, DirectionalLight, Group, HemisphereLight, Mesh, MeshBasicMaterial,
  OrthographicCamera, Scene, SphereGeometry, Vector3, WebGLRenderer, type Object3D,
} from "three";
import type { VRM } from "@pixiv/three-vrm";

export type ResearcherState = "idle" | "listening" | "thinking" | "speaking";
export const maxAvatarBytes = 32 * 1024 * 1024;

function checkModel(data: ArrayBuffer) {
  if (data.byteLength < 20 || data.byteLength > maxAvatarBytes) throw new Error("Invalid model size");
  const view = new DataView(data);
  const size = view.getUint32(12, true);
  if (view.getUint32(0, true) !== 0x46546c67 || view.getUint32(4, true) !== 2 ||
    view.getUint32(8, true) !== data.byteLength || view.getUint32(16, true) !== 0x4e4f534a ||
    size > data.byteLength - 20) throw new Error("Invalid VRM container");
  const model = JSON.parse(new TextDecoder().decode(new Uint8Array(data, 20, size)).trim());
  for (const item of [...(model.buffers || []), ...(model.images || [])])
    if (item?.uri && !String(item.uri).startsWith("data:")) throw new Error("External model asset");
  return !!(model.extensions?.VRM || model.extensions?.VRMC_vrm);
}

type Props = {
  state: ResearcherState;
  readMouth: () => number;
  model: File | string;
  greeting: number;
  onReady: () => void;
  onUnavailable: () => void;
  onModelResult: (ok: boolean) => void;
};

type Stage = {
  renderer: WebGLRenderer;
  scene: Scene;
  camera: OrthographicCamera;
  root: Group;
  vrm: VRM | null;
  propAvatar: { head: Object3D | null; express: (mouth: number, blink: number, nod: number) => void } | null;
  disposeModel: (() => void) | null;
};

function glbControls(model: Group) {
  let head: Object3D | null = null;
  const expressions: { weights: number[]; index: number; channel: "mouth" | "blink" | "happy" }[] = [];
  model.traverse(node => {
    if (!head && node.type === "Bone" && /(?:^|[:_])head$/i.test(node.name)) head = node;
    if (!(node instanceof Mesh) || !node.morphTargetDictionary || !node.morphTargetInfluences) return;
    const weights = node.morphTargetInfluences;
    for (const [name, index] of Object.entries(node.morphTargetDictionary)) {
      const channel = name.toLowerCase().replace(/[^a-z]/g, "");
      if (["aa", "visemeaa", "jawopen", "mouthopen"].includes(channel)) expressions.push({ weights, index, channel: "mouth" });
      if (["blink", "eyeblink", "eyeblinkleft", "eyeblinkright"].includes(channel)) expressions.push({ weights, index, channel: "blink" });
      if (["happy", "smile", "mouthsmileleft", "mouthsmileright"].includes(channel)) expressions.push({ weights, index, channel: "happy" });
    }
  });
  return {
    head,
    express(mouth: number, blink: number, happy: number) {
      const values = { mouth, blink, happy };
      for (const entry of expressions) entry.weights[entry.index] = values[entry.channel];
    },
  };
}

export default function ResearcherStage(props: Props) {
  const surface = useRef<HTMLDivElement>(null);
  const input = useRef(props);
  const stage = useRef<Stage | null>(null);
  useEffect(() => { input.current = props; }, [props]);

  useEffect(() => {
    const host = surface.current;
    if (!host) return;
    let renderer: WebGLRenderer;
    try {
      renderer = new WebGLRenderer({ antialias: true, alpha: true });
    } catch {
      input.current.onUnavailable();
      return;
    }
    renderer.domElement.setAttribute("aria-hidden", "true");
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    host.appendChild(renderer.domElement);
    const camera = new OrthographicCamera(-1.24, 1.24, 1.24, -1.24, 0.1, 20);
    camera.position.set(0.19, 1.65, 5);
    camera.lookAt(0, 1.07, 0);
    const scene = new Scene();
    const root = new Group();
    const fill = new HemisphereLight("#fff6e7", "#9a7356", 2);
    const key = new DirectionalLight("#ffe9cb", 2.2);
    key.position.set(3, 5, 4);
    const rim = new DirectionalLight("#e4edff", 1.15);
    rim.position.set(-3, 3, -4);
    const floor = new Mesh(
      new SphereGeometry(1, 32, 16),
      new MeshBasicMaterial({ color: "#a27a52", transparent: true, opacity: 0.11 }),
    );
    floor.scale.set(0.83, 0.05, 0.5);
    floor.position.y = 0.03;
    scene.add(fill, key, rim, floor, root);
    const current: Stage = { scene, camera, renderer, root, vrm: null, propAvatar: null, disposeModel: null };
    stage.current = current;
    const resize = () => {
      renderer.setSize(host.clientWidth || 1, host.clientHeight || 1, false);
    };
    const observer = new ResizeObserver(resize);
    observer.observe(host);
    resize();
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    const contextLost = (event: Event) => {
      event.preventDefault();
      input.current.onUnavailable();
    };
    renderer.domElement.addEventListener("webglcontextlost", contextLost);
    let previous = 0, frame = 0, opened = 0, lastGreeting = input.current.greeting;
    let greetingStart = -Infinity, gaze = 0, viewAngle = 0;
    let drag: { id: number; x: number; angle: number } | null = null;
    const beginTurn = (event: PointerEvent) => {
      if (!current.propAvatar || event.button !== 0) return;
      drag = { id: event.pointerId, x: event.clientX, angle: viewAngle };
      host.setPointerCapture(event.pointerId);
    };
    const endTurn = () => { drag = null; };
    const pointAt = (event: PointerEvent) => {
      const rect = host.getBoundingClientRect();
      if (drag?.id === event.pointerId) {
        viewAngle = drag.angle + (event.clientX - drag.x) / Math.max(rect.width, 1) * Math.PI * 1.6;
        return;
      }
      gaze = ((event.clientX - rect.left) / Math.max(rect.width, 1) - 0.5) * 0.33;
    };
    const resetGaze = () => { gaze = 0; };
    host.addEventListener("pointermove", pointAt);
    host.addEventListener("pointerleave", resetGaze);
    host.addEventListener("pointerdown", beginTurn);
    host.addEventListener("lostpointercapture", endTurn);
    function tick(now: number) {
      const elapsed = now * 0.001;
      const delta = Math.min((now - (previous || now)) * 0.001, 0.05);
      previous = now;
      const { state, readMouth, greeting } = input.current;
      if (lastGreeting !== greeting) {
        lastGreeting = greeting;
        greetingStart = elapsed;
        viewAngle = 0;
      }
      const greetingAge = elapsed - greetingStart;
      const nod = greetingAge < 0.65 ? Math.sin(Math.PI * greetingAge / 0.65) : 0;
      const blink = Math.max(0, 1 - Math.abs((elapsed % 5.3) - 4.06) / 0.09);
      const mouth = state === "speaking" ? Math.max(0, Math.min(1, readMouth() || 0)) : 0;
      opened = state === "speaking" ? opened + (mouth - opened) * Math.min(delta * 17, 1) : 0;
      root.rotation.y += (viewAngle + (motion.matches || drag ? 0 : gaze) - root.rotation.y) * Math.min(delta * 8, 1);
      const tilt = state === "listening" ? -0.09 : state === "thinking" ? 0.05 : 0;
      const face = current.vrm?.humanoid.getNormalizedBoneNode("head") ||
        current.propAvatar?.head || root;
      if (face !== root) root.rotation.x = root.rotation.z = 0;
      face.rotation.x += ((motion.matches ? 0 : tilt + 0.20 * nod + 0.026 * Math.sin(elapsed * 1.9)) - face.rotation.x) * Math.min(delta * 7, 1);
      face.rotation.z = motion.matches ? 0 : (state === "thinking" ? -0.08 : 0.014 * Math.sin(elapsed * 1.25));
      root.position.y = motion.matches || !current.propAvatar ? 0 :
        Math.sin(elapsed * 2.2) * 0.014 + nod * 0.035;
      if (current.vrm) {
        const expressions = current.vrm.expressionManager;
        expressions?.setValue("aa", opened);
        expressions?.setValue("blink", motion.matches ? 0 : blink);
        expressions?.setValue("happy", motion.matches ? 0 : 0.5 * nod);
        current.vrm.update(delta);
      } else if (current.propAvatar) {
        current.propAvatar.express(opened, motion.matches ? 0 : blink, motion.matches ? 0 : 0.5 * nod);
      }
      renderer.render(scene, camera);
      frame = requestAnimationFrame(tick);
    }
    frame = requestAnimationFrame(tick);
    return () => {
      stage.current = null;
      cancelAnimationFrame(frame);
      observer.disconnect();
      host.removeEventListener("pointermove", pointAt);
      host.removeEventListener("pointerleave", resetGaze);
      host.removeEventListener("pointerdown", beginTurn);
      host.removeEventListener("lostpointercapture", endTurn);
      renderer.domElement.removeEventListener("webglcontextlost", contextLost);
      current.disposeModel?.();
      floor.geometry.dispose();
      floor.material.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
      renderer.domElement.remove();
    };
  }, []);

  useEffect(() => {
    const current = stage.current;
    if (!current) return;
    const dropModel = () => {
      current.disposeModel?.();
      current.disposeModel = null;
      current.vrm = null;
      current.propAvatar = null;
    };
    let stale = false;
    const load = async (source: File | string) => {
      const data = typeof source === "string"
        ? await fetch(source).then(response => {
            if (!response.ok) throw new Error("Missing built-in model");
            return response.arrayBuffer();
          })
        : await source.arrayBuffer();
      if (stale) return;
      const isVrm = checkModel(data);
      if (source instanceof File && /\.vrm$/i.test(source.name) && !isVrm) throw new Error("Missing VRM extension");
      const [{ GLTFLoader }, { VRMLoaderPlugin, VRMUtils }] = await Promise.all([
        import("three/addons/loaders/GLTFLoader.js"), import("@pixiv/three-vrm"),
      ]);
      if (stale) return;
      const loader = new GLTFLoader();
      if (isVrm) loader.register(parser => new VRMLoaderPlugin(parser));
      const { scene, userData } = await loader.parseAsync(data, "");
      const vrm = userData.vrm as VRM | undefined;
      if (stale || (isVrm && !vrm)) {
        VRMUtils.deepDispose(scene);
        if (!stale) input.current.onModelResult(false);
        return;
      }
      if (vrm) {
        VRMUtils.rotateVRM0(vrm);
        vrm.update(0);
      }
      const avatar = vrm?.scene || scene;
      const bounds = new Box3().setFromObject(avatar);
      const size = bounds.getSize(new Vector3());
      const height = size.y;
      if (!Number.isFinite(height) || height < 0.03) {
        VRMUtils.deepDispose(scene);
        input.current.onModelResult(false);
        return;
      }
      const center = bounds.getCenter(new Vector3());
      const scale = vrm ? 3.05 / height : 2.08 / Math.max(height, size.x);
      avatar.scale.multiplyScalar(scale);
      avatar.position.set(-center.x * scale, 2.14 - bounds.max.y * scale, -center.z * scale);
      // Bring the hands down from the import pose without an external motion file.
      const left = vrm?.humanoid.getNormalizedBoneNode("leftUpperArm");
      const right = vrm?.humanoid.getNormalizedBoneNode("rightUpperArm");
      if (left) left.rotation.z = -1.12;
      if (right) right.rotation.z = 1.12;
      dropModel();
      current.vrm = vrm ?? null;
      current.propAvatar = vrm ? null : glbControls(scene);
      current.disposeModel = () => {
        current.root.remove(avatar);
        VRMUtils.deepDispose(avatar);
      };
      current.root.add(avatar);
      input.current.onReady();
      input.current.onModelResult(true);
    };
    void load(props.model).catch(() => {
      if (!stale) input.current.onModelResult(false);
    });
    return () => { stale = true; };
  }, [props.model]);
  return <div ref={surface} className="industry-researcher-canvas" />;
}
