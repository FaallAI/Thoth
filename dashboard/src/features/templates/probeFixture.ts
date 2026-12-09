// The probe clip the workshop previews: the same document and media the sandbox probe renders
// (packages/remotion-composition/probes/style-probe-v1). Vite serves the assets from the dashboard's
// own origin, so the workshop fetches them as blobs and hands the frame bytes, never a URL.
import type { EditDocumentV2 } from "@/api/control-plane";
import document from "../../../../packages/remotion-composition/probes/style-probe-v1/document.json";
import audio from "../../../../packages/remotion-composition/probes/style-probe-v1/assets/audio.wav?no-inline";
import image from "../../../../packages/remotion-composition/probes/style-probe-v1/assets/image.png?no-inline";
import landscape from "../../../../packages/remotion-composition/probes/style-probe-v1/assets/landscape.mp4?no-inline";
import video from "../../../../packages/remotion-composition/probes/style-probe-v1/assets/video.mp4?no-inline";

export const PROBE_DOCUMENT = document as unknown as EditDocumentV2;
export const PROBE_MEDIA_URLS: Record<string, string> = {
  asset_audio: audio,
  asset_image: image,
  asset_landscape: landscape,
  asset_video: video,
};
