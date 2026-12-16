// What the Assets page and the Library tab in Studio both know about the workspace's assets.
import { AudioLines, Film, ImageIcon, Library, Music, type LucideIcon } from "lucide-react";

import type { LibraryKind, WorkspaceAsset } from "@/api/control-plane";
import type { MessageKey } from "@/lib/i18n";

export const LIBRARY_KINDS: { kind: LibraryKind | "all"; label: MessageKey; icon: LucideIcon }[] = [
  { kind: "all", label: "library.kind.all", icon: Library },
  { kind: "sfx", label: "library.kind.sfx", icon: AudioLines },
  { kind: "clip", label: "library.kind.clip", icon: Film },
  { kind: "backsound", label: "library.kind.backsound", icon: Music },
  { kind: "image", label: "library.kind.image", icon: ImageIcon },
];

/** Every text a search looks in: the name and the labels. */
export function searchable(asset: WorkspaceAsset): string {
  const values = Object.values(asset.labels ?? {}).flatMap((value) => (Array.isArray(value) ? value : [value]));
  return [asset.name, ...values.filter((value) => typeof value === "string")].join(" ").toLowerCase();
}

export const mediaKind = (kind: LibraryKind) => (kind === "image" ? "image" : kind === "clip" ? "video" : "audio");
