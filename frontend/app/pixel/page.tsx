"use client";

import dynamic from "next/dynamic";

// The existing project links, drafts and active session depend on browser state.
const Studio = dynamic(() => import("../../pixel-app/src/main"), {
  ssr: false,
  loading: () => <p role="status">正在载入像素研究所…</p>,
});

export default function Page() {
  return <Studio />;
}
