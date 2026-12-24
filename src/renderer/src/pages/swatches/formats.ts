import {
  Code,
  Cube,
  FileHtml,
  FileText,
  ImageSquare,
  SquaresFour,
  TreeStructure,
  type Icon,
} from "@phosphor-icons/react";
import type { Swatch } from "@shared/swatches";

export type FilterFormat = "all" | Swatch["format"];
export type SortOrder = "updated" | "name" | "created";

type FormatInfo = { label: string; icon: Icon; cover: string };

export const FORMAT: Record<Swatch["format"], FormatInfo> = {
  html: {
    label: "Page",
    icon: FileHtml,
    cover: "from-panel via-elev to-crimson/15",
  },
  react: {
    label: "App",
    icon: Code,
    cover: "from-panel via-elev to-info/15",
  },
  mermaid: {
    label: "Diagram",
    icon: TreeStructure,
    cover: "from-elev via-panel to-ok/15",
  },
  "3d": {
    label: "3D model",
    icon: Cube,
    cover: "from-panel via-elev to-series-7/20",
  },
  markdown: { label: "Document", icon: FileText, cover: "from-elev to-panel" },
  svg: {
    label: "Image",
    icon: ImageSquare,
    cover: "from-[#25262c] via-[#35323a] to-[#292a30]",
  },
  mockup: {
    label: "Mockup",
    icon: SquaresFour,
    cover: "from-elev via-panel to-crimson/10",
  },
};

export const FORMAT_FILTERS: { value: FilterFormat; label: string }[] = [
  { value: "all", label: "All" },
  { value: "html", label: "Pages" },
  { value: "react", label: "Apps" },
  { value: "mermaid", label: "Diagrams" },
  { value: "3d", label: "3D" },
  { value: "markdown", label: "Documents" },
  { value: "svg", label: "Images" },
  { value: "mockup", label: "Mockups" },
];
