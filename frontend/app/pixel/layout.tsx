import { StudioDocument } from "../StudioDocument";

export default function Layout({ children }: { children: React.ReactNode }) {
  return <StudioDocument pixel>{children}</StudioDocument>;
}
