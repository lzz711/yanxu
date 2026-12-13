import { BoxGeometry, CapsuleGeometry, Group, Mesh, MeshStandardMaterial, SphereGeometry, TorusGeometry } from "three";

export function createResearcherRig() {
  const root = new Group();
  const head = new Group();
  head.position.set(0, 1.11, 0);
  root.add(head);
  const sphere = new SphereGeometry(1, 32, 20);
  const box = new BoxGeometry();
  const capsule = new CapsuleGeometry(0.5, 1, 8, 16);
  const fur = new MeshStandardMaterial({ color: "#b58152", roughness: 0.92 });
  const muzzle = new MeshStandardMaterial({ color: "#d2a77a", roughness: 0.95 });
  const inside = new MeshStandardMaterial({ color: "#99594e", roughness: 0.95 });
  const dark = new MeshStandardMaterial({ color: "#2a201a", roughness: 0.63 });
  const jacket = new MeshStandardMaterial({ color: "#355065", roughness: 0.85 });
  const cream = new MeshStandardMaterial({ color: "#f2e9db", roughness: 0.8 });
  const brass = new MeshStandardMaterial({ color: "#c4ab73", roughness: 0.55, metalness: 0.28 });

  function form(parent: Group, material: MeshStandardMaterial, x: number, y: number, z: number,
    sx: number, sy: number, sz: number, geometry = sphere as SphereGeometry | CapsuleGeometry | BoxGeometry) {
    const mesh = new Mesh(geometry, material);
    mesh.position.set(x, y, z);
    mesh.scale.set(sx, sy, sz);
    parent.add(mesh);
    return mesh;
  }

  // Seated body and folded jacket with a brass attachment.
  form(root, jacket, 0, 0.6, 0, 0.62, 0.59, 0.44);
  form(root, cream, 0, 0.85, 0.398, 0.28, 0.31, 0.07);
  form(root, jacket, -0.2, 0.92, 0.457, 0.22, 0.32, 0.046, box).rotation.z = 0.39;
  form(root, jacket, 0.2, 0.92, 0.457, 0.22, 0.32, 0.046, box).rotation.z = -0.39;
  form(root, brass, 0.345, 0.78, 0.431, 0.055, 0.055, 0.019);
  for (const side of [-1, 1]) {
    form(root, jacket, side * 0.51, 0.49, 0.17, 0.27, 0.37, 0.25, capsule).rotation.z = side * 0.38;
    form(root, fur, side * 0.43, 0.26, 0.48, 0.22, 0.16, 0.23);
  }

  form(head, fur, 0, 0.43, 0, 0.55, 0.49, 0.48);
  form(head, muzzle, 0, 0.245, 0.36, 0.42, 0.26, 0.36);
  const mouth = form(head, dark, 0, 0.125, 0.68, 0.135, 0.023, 0.033);
  form(head, dark, 0, 0.317, 0.705, 0.147, 0.062, 0.057);
  const eyes = [-1, 1].map(side => {
    form(head, fur, side * 0.387, 0.815, -0.02, 0.107, 0.138, 0.087).rotation.z = side * -0.21;
    form(head, inside, side * 0.398, 0.836, 0.046, 0.058, 0.081, 0.031).rotation.z = side * -0.21;
    const eye = form(head, dark, side * 0.301, 0.477, 0.372, 0.061, 0.084, 0.05);
    form(head, cream, side * 0.29, 0.503, 0.416, 0.018, 0.02, 0.009);
    return eye;
  });
  const glasses = new TorusGeometry(0.118, 0.009, 10, 30);
  for (const side of [-1, 1]) {
    const rim = new Mesh(glasses, brass);
    rim.position.set(side * 0.294, 0.468, 0.443);
    rim.rotation.y = side * -0.13;
    head.add(rim);
  }
  form(head, brass, 0, 0.457, 0.553, 0.17, 0.016, 0.017, box);

  return {
    root, head,
    setFace(open: number, blink: number) {
      mouth.scale.y = 0.025 + 0.083 * open;
      mouth.position.y = 0.125 - open * 0.024;
      for (const eye of eyes) eye.scale.y = 0.084 * (1 - 0.92 * blink);
    },
    dispose() {
      for (const geometry of [sphere, box, capsule, glasses]) geometry.dispose();
      for (const material of [fur, muzzle, dark, inside, jacket, cream, brass]) material.dispose();
    },
  };
}
